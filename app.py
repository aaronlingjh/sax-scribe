"""Sax Scribe backend: audio/video/YouTube -> monophonic note list (concert pitch) + media streaming."""
import mimetypes, os, shutil, subprocess, tempfile, threading, uuid
from pathlib import Path

import imageio_ffmpeg
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
MAX_SECONDS = int(os.environ.get("MAX_SECONDS", "300"))
MEDIA_DIR = Path(tempfile.gettempdir()) / "sax_scribe_media"
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
app = FastAPI()
JOBS: dict = {}
JOB_ORDER: list[str] = []


def _cuda_available() -> bool:
    try:
        import torch
        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _cleanup_old_media(keep: int = 10):
    while len(JOB_ORDER) > keep:
        old = JOB_ORDER.pop(0)
        shutil.rmtree(MEDIA_DIR / old, ignore_errors=True)
        if old in JOBS:
            JOBS[old].pop("media_path", None)


def to_wav(src: str, dst: str):
    subprocess.run([FFMPEG, "-y", "-i", src, "-t", str(MAX_SECONDS), "-ac", "1",
                    "-ar", "22050", dst], check=True, capture_output=True)


def download(url: str, folder: str) -> str:
    import yt_dlp
    # Prefer mp4 video+audio up to 720p so the browser can play video in sync; fallback to bestaudio.
    for fmt in ("best[height<=720][ext=mp4]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
                "bestaudio/best"):
        try:
            opts = {
                "format": fmt,
                "outtmpl": f"{folder}/dl.%(ext)s",
                "noplaylist": True,
                "quiet": True,
                "merge_output_format": "mp4",
                "ffmpeg_location": FFMPEG,
            }
            with yt_dlp.YoutubeDL(opts) as y:
                info = y.extract_info(url, download=True)
                p = Path(y.prepare_filename(info))
                if p.exists():
                    return str(p)
                mp4 = p.with_suffix(".mp4")
                if mp4.exists():
                    return str(mp4)
                for f in Path(folder).glob("dl.*"):
                    return str(f)
        except Exception:
            if fmt == "bestaudio/best":
                raise
    raise RuntimeError("Download failed")


def _media_kind(path: str) -> str:
    ext = Path(path).suffix.lower()
    if ext in {".mp4", ".webm", ".mov", ".m4v", ".mkv", ".ogv"}:
        return "video"
    mime, _ = mimetypes.guess_type(path)
    if mime and mime.startswith("video/"):
        return "video"
    return "audio"


def mono_cleanup(events):
    """events: (start, end, pitch, amp). Keep a single melodic line, no overlaps."""
    events = sorted(events, key=lambda e: e[0])
    out = []
    for s, e, p, a in events:
        if e - s < 0.06:
            continue
        if out and s < out[-1][1]:
            ps, pe, pp, pa = out[-1]
            if a > pa * 1.1 and s - ps > 0.05:
                out[-1] = (ps, s, pp, pa)  # cut previous short
            elif pe >= e:
                continue
            else:
                s = pe
                if e - s < 0.06:
                    continue
        out.append((s, e, p, a))
    return [(s, e, p) for s, e, p, _ in out if e - s >= 0.06]


MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


def analyze(wav):
    """Tempo, key (Krumhansl-Schmuckler), duration, and a rough chord per bar."""
    import numpy as np, librosa
    y, sr = librosa.load(wav, sr=22050)
    duration = float(len(y) / sr)
    tempo, beats = librosa.beat.beat_track(y=y, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0]) or 100.0
    while bpm < 70:
        bpm *= 2
    while bpm > 180:
        bpm /= 2
    hop = 512
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop)
    prof = chroma.mean(axis=1)
    best = (-2, 0, "major")
    for t in range(12):
        for mode, tpl in (("major", MAJ), ("minor", MIN)):
            c = np.corrcoef(prof, np.roll(tpl, t))[0, 1]
            if c > best[0]:
                best = (c, t, mode)
    _, tonic, mode = best
    quals = [("maj", [0, 4, 7]), ("min", [0, 3, 7]), ("dom", [0, 4, 7, 10])]
    tpls = []
    for q, iv in quals:
        for r in range(12):
            v = np.zeros(12)
            v[[(r + i) % 12 for i in iv]] = 1
            tpls.append((r, q, v / np.linalg.norm(v)))
    times = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=hop)
    bar = 4 * 60.0 / bpm
    t0 = float(librosa.frames_to_time(beats[0], sr=sr, hop_length=hop)) if len(beats) else 0.0
    chords, k = [], 0
    while t0 + k * bar < times[-1] and k < 64:
        m = (times >= t0 + k * bar) & (times < t0 + (k + 1) * bar)
        if m.sum() > 4:
            c = chroma[:, m].mean(axis=1)
            c = c / (np.linalg.norm(c) + 1e-9)
            r, q, _ = max(tpls, key=lambda x: float(c @ x[2]) - (0.04 if x[1] == "dom" else 0))
            chords.append({"root": int(r), "q": q})
        k += 1
    return {
        "bpm": int(round(bpm)),
        "duration": round(duration, 2),
        "key": {"tonic": int(tonic), "mode": mode},
        "chords": chords,
    }


def separate(src, tmp, stem):
    """Split with Demucs (auto CUDA if available); return path of the requested stem."""
    import sys
    hi = f"{tmp}/hi.wav"
    subprocess.run([FFMPEG, "-y", "-i", src, "-t", str(MAX_SECONDS), "-ac", "2", "-ar", "44100", hi],
                   check=True, capture_output=True)
    dev = "cuda" if _cuda_available() else "cpu"
    subprocess.run([sys.executable, "-m", "demucs", "-n", "htdemucs", "-d", dev, "--segment", "7",
                    "-o", f"{tmp}/sep", hi], check=True, capture_output=True)
    return f"{tmp}/sep/htdemucs/hi/{stem}.wav"


_SS = {}


def sheetsage(wav):
    """SheetSage2-Refined heads (no decoder): melody notes + key + tempo. Auto CUDA/CPU, weights CC BY-NC."""
    import numpy as np
    from sheetsage2_refined.melody import HeadMelody
    from sheetsage2_refined.keys import HeadKeys
    if not _SS:
        _SS["m"], _SS["k"] = HeadMelody.load(), HeadKeys.load()
    mel = _SS["m"].transcribe(wav)["notes"]
    kr = _SS["k"].transcribe(wav)
    notes = sorted(((n["start"], n["end"], n["pitch"], 80) for n in mel), key=lambda e: e[0])
    out = {"notes": mono_cleanup(notes)}
    names = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6,
             "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}
    try:
        tonic, mode = kr["keys"][0]["key"].split(":")
        out["key"] = {"tonic": names[tonic], "mode": "minor" if mode.startswith(("minor", "aeolian", "dorian", "phrygian")) else "major"}
    except Exception:
        pass
    b = kr.get("beats") or []
    if len(b) > 4:
        bpm = 60 / float(np.median(np.diff(b)))
        while bpm < 70: bpm *= 2
        while bpm > 180: bpm /= 2
        out["bpm"] = int(round(bpm))
    return out


def run(job_id, path, url, stem="other", engine="basic"):
    job = JOBS[job_id]
    tmp = tempfile.mkdtemp()
    media_dir = MEDIA_DIR / job_id
    media_dir.mkdir(parents=True, exist_ok=True)
    try:
        if url:
            job["status"] = "downloading"
            try:
                path = download(url, str(media_dir))
            except Exception:
                raise RuntimeError("YouTube 拒绝了服务器下载（常见）。请把视频/音频文件上传，或在本地电脑运行。")
        # Keep media file for synchronized playback
        media_path = Path(path)
        if media_path.parent != media_dir:
            dst_media = media_dir / f"media{media_path.suffix or '.bin'}"
            shutil.copy2(media_path, dst_media)
            media_path = dst_media
        job["media_path"] = str(media_path)
        media_info = {"media_url": f"/api/media/{job_id}", "media_type": _media_kind(str(media_path))}

        job["status"] = "converting"
        wav = f"{tmp}/a.wav"
        to_wav(str(media_path), wav)
        src = wav
        if engine == "sheetsage":
            job["status"] = "sheetsage"
            ss = sheetsage(wav)
            job["status"] = "analyzing key"
            analysis = analyze(wav)
            analysis.update({k: v for k, v in ss.items() if k != "notes"})
            job["result"] = {
                **analysis,
                **media_info,
                "engine": "sheetsage",
                "notes": [{"s": round(a, 3), "e": round(b, 3), "p": int(p)} for a, b, p in ss["notes"]],
            }
            job["status"] = "done"
            return
        if stem in ("other", "vocals"):
            job["status"] = "separating"
            src = separate(str(media_path), tmp, stem)
        job["status"] = "transcribing"
        from basic_pitch.inference import predict
        _, midi, _ = predict(src, minimum_note_length=80, minimum_frequency=100,
                             maximum_frequency=1500, melodia_trick=True)
        ev = [(n.start, n.end, n.pitch, n.velocity) for i in midi.instruments for n in i.notes]
        notes = mono_cleanup(ev)
        job["status"] = "analyzing key"
        analysis = analyze(wav)
        job["result"] = {
            **analysis,
            **media_info,
            "engine": "basic",
            "notes": [{"s": round(s, 3), "e": round(e, 3), "p": int(p)} for s, e, p in notes],
        }
        job["status"] = "done"
    except Exception as ex:  # noqa
        job["status"], job["error"] = "error", str(ex)[:300]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@app.get("/api/info")
def info():
    return {"cuda": _cuda_available()}


@app.post("/api/transcribe")
async def transcribe(
    file: UploadFile | None = File(None),
    url: str = Form(""),
    stem: str = Form("other"),
    engine: str = Form("basic"),
):
    if not file and not url.strip():
        raise HTTPException(400, "Provide a file or a link")
    jid = uuid.uuid4().hex
    JOB_ORDER.append(jid)
    _cleanup_old_media()
    path = None
    if file:
        media_dir = MEDIA_DIR / jid
        media_dir.mkdir(parents=True, exist_ok=True)
        ext = Path(file.filename or "audio.bin").suffix or ".bin"
        path = str(media_dir / f"media{ext}")
        with open(path, "wb") as f:
            shutil.copyfileobj(file.file, f)
    JOBS[jid] = {"status": "queued"}
    threading.Thread(target=run, args=(jid, path, url.strip() or None, stem, engine), daemon=True).start()
    return {"id": jid}


@app.get("/api/jobs/{jid}")
def job(jid: str):
    if jid not in JOBS:
        raise HTTPException(404)
    j = JOBS[jid]
    return {k: v for k, v in j.items() if k != "media_path"}


@app.get("/api/media/{jid}")
def media(jid: str):
    if jid not in JOBS or "media_path" not in JOBS[jid]:
        raise HTTPException(404)
    p = Path(JOBS[jid]["media_path"])
    if not p.exists():
        raise HTTPException(404)
    mime, _ = mimetypes.guess_type(str(p))
    return FileResponse(str(p), media_type=mime or "application/octet-stream")


app.mount("/", StaticFiles(directory="static", html=True), name="static")

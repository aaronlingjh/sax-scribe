"""Sax Scribe backend: audio/video/YouTube -> monophonic note list (concert pitch)."""
import os, shutil, subprocess, tempfile, threading, uuid
from pathlib import Path

import imageio_ffmpeg
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
MAX_SECONDS = int(os.environ.get("MAX_SECONDS", "300"))
app = FastAPI()
JOBS: dict = {}


def to_wav(src: str, dst: str):
    subprocess.run([FFMPEG, "-y", "-i", src, "-t", str(MAX_SECONDS), "-ac", "1",
                    "-ar", "22050", dst], check=True, capture_output=True)


def download(url: str, folder: str) -> str:
    import yt_dlp
    opts = {"format": "bestaudio/best", "outtmpl": f"{folder}/dl.%(ext)s",
            "noplaylist": True, "quiet": True, "ffmpeg_location": FFMPEG}
    with yt_dlp.YoutubeDL(opts) as y:
        info = y.extract_info(url, download=True)
        return y.prepare_filename(info)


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
    """Tempo, key (Krumhansl-Schmuckler) and a rough chord per bar."""
    import numpy as np, librosa
    y, sr = librosa.load(wav, sr=22050)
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
    # chord templates: (quality, intervals)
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
    return {"bpm": int(round(bpm)), "key": {"tonic": int(tonic), "mode": mode}, "chords": chords}


def separate(src, tmp, stem):
    """Split with Demucs; return path of the requested stem (other = violin/instruments)."""
    import sys
    hi = f"{tmp}/hi.wav"
    subprocess.run([FFMPEG, "-y", "-i", src, "-t", str(MAX_SECONDS), "-ac", "2", "-ar", "44100", hi],
                   check=True, capture_output=True)
    subprocess.run([sys.executable, "-m", "demucs", "-n", "htdemucs", "-d", "cpu", "--segment", "7",
                    "-o", f"{tmp}/sep", hi], check=True, capture_output=True)
    return f"{tmp}/sep/htdemucs/hi/{stem}.wav"


_SS = {}


def sheetsage(wav):
    """SheetSage2-Refined heads (no decoder): melody notes + key + tempo. CPU ok, weights CC BY-NC."""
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
    try:
        if url:
            job["status"] = "downloading"
            try:
                path = download(url, tmp)
            except Exception:
                raise RuntimeError("YouTube \u62d2\u7edd\u4e86\u670d\u52a1\u5668\u4e0b\u8f7d\uff08\u5e38\u89c1\uff09\u3002\u8bf7\u628a\u89c6\u9891/\u97f3\u9891\u6587\u4ef6\u4e0a\u4f20\u3002")
        job["status"] = "converting"
        wav = f"{tmp}/a.wav"
        to_wav(path, wav)
        src = wav
        if engine == "sheetsage":
            job["status"] = "sheetsage"
            ss = sheetsage(wav)
            job["status"] = "analyzing key"
            analysis = analyze(wav)
            analysis.update({k: v for k, v in ss.items() if k != "notes"})
            job["result"] = {**analysis, "engine": "sheetsage",
                             "notes": [{"s": round(a, 3), "e": round(b, 3), "p": int(p)} for a, b, p in ss["notes"]]}
            job["status"] = "done"
            return
        if stem in ("other", "vocals"):
            job["status"] = "separating"
            src = separate(path, tmp, stem)
        job["status"] = "transcribing"
        from basic_pitch.inference import predict
        _, midi, _ = predict(src, minimum_note_length=80, minimum_frequency=100,
                             maximum_frequency=1500, melodia_trick=True)
        ev = [(n.start, n.end, n.pitch, n.velocity) for i in midi.instruments for n in i.notes]
        notes = mono_cleanup(ev)
        job["status"] = "analyzing key"
        analysis = analyze(wav)
        job["result"] = {**analysis,
                         "notes": [{"s": round(s, 3), "e": round(e, 3), "p": int(p)} for s, e, p in notes]}
        job["status"] = "done"
    except Exception as ex:  # noqa
        job["status"], job["error"] = "error", str(ex)[:300]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@app.post("/api/transcribe")
async def transcribe(file: UploadFile | None = File(None), url: str = Form(""), stem: str = Form("other"), engine: str = Form("basic")):
    if not file and not url.strip():
        raise HTTPException(400, "Provide a file or a link")
    path = None
    if file:
        d = tempfile.mkdtemp()
        path = f"{d}/{uuid.uuid4().hex}{Path(file.filename or 'x').suffix}"
        with open(path, "wb") as f:
            shutil.copyfileobj(file.file, f)
    jid = uuid.uuid4().hex
    JOBS[jid] = {"status": "queued"}
    threading.Thread(target=run, args=(jid, path, url.strip() or None, stem, engine), daemon=True).start()
    return {"id": jid}


@app.get("/api/jobs/{jid}")
def job(jid: str):
    if jid not in JOBS:
        raise HTTPException(404)
    return JOBS[jid]


app.mount("/", StaticFiles(directory="static", html=True), name="static")

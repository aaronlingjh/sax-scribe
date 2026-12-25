/* Sax Scribe frontend. Internal pitches are "concert, original key"; written = concert + sax offset + shift. */
const $ = s => document.querySelector(s);
const SAX = { alto: 9, tenor: 14, soprano: 2, bari: 21 };
const NS = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const NF = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
const PER_PAGE = 16;
const S = {
  key: { tonic: 0, mode: 'major' }, target: 0, bpm: 100,
  notes: null, songChords: null, solo: null, soloChords: null,
  tab: 'trans', page: 0, mediaUrl: null, mediaType: null,
  rendering: false, lastSyncedNoteIdx: -1
};

/* ---------- hardware badge ---------- */
fetch('/api/info').then(r => r.json()).then(d => {
  const b = $('#hw-badge');
  if (d.cuda) { b.textContent = 'GPU (CUDA) 加速'; b.classList.add('gpu'); }
  else { b.textContent = 'CPU 模式'; }
}).catch(() => { $('#hw-badge').textContent = '本地模式'; });

/* ---------- theory ---------- */
const Q = {
  maj:{sc:[0,2,4,5,7,9,11],ct:[0,4,7],sfx:'',kind:'major',lab:'Ionian 大调音阶',tip:'稳：停在 1、3、5 音'},
  maj7:{sc:[0,2,4,5,7,9,11],ct:[0,4,7,11],sfx:'maj7',kind:'major-seventh',lab:'Ionian 大调音阶',tip:'强拍落在 3 或 7 音，第 4 音别久留'},
  min:{sc:[0,2,3,5,7,8,10],ct:[0,3,7],sfx:'m',kind:'minor',lab:'Aeolian 自然小调',tip:'小三和弦：先用小调五声最安全'},
  m7:{sc:[0,2,3,5,7,9,10],ct:[0,3,7,10],sfx:'m7',kind:'minor-seventh',lab:'Dorian 多利亚',tip:'吹出 6 音的亮色 (Dorian 特色)'},
  dom:{sc:[0,2,4,5,7,9,10],ct:[0,4,7,10],sfx:'7',kind:'dominant',lab:'Mixolydian',tip:'7 音(降七)是灵魂，可加蓝调音'},
  domb9:{sc:[0,1,4,5,7,8,10],ct:[0,4,7,10],sfx:'7b9',kind:'dominant',lab:'Phrygian dominant',tip:'紧张和弦：用降 2、降 6 制造张力，再解决'},
  m7b5:{sc:[0,1,3,5,6,8,10],ct:[0,3,6,10],sfx:'m7b5',kind:'half-diminished',lab:'Locrian',tip:'半减：多用和弦音琶音'}
};
const BLUES = [0,3,5,6,7,10];
const PROG = {
  major:{
    pop:[[0,'maj'],[7,'maj'],[9,'min'],[5,'maj']],
    rock:[[0,'maj'],[10,'dom'],[5,'maj'],[0,'maj']],
    blues:[[0,'dom'],[5,'dom'],[0,'dom'],[0,'dom'],[5,'dom'],[5,'dom'],[0,'dom'],[0,'dom'],[7,'dom'],[5,'dom'],[0,'dom'],[7,'dom']],
    jazz:[[2,'m7'],[7,'dom'],[0,'maj7'],[9,'dom']],
    funk:[[0,'dom'],[5,'dom'],[0,'dom'],[7,'dom']],
    bossa:[[0,'maj7'],[9,'m7'],[2,'m7'],[7,'dom']],
    ballad:[[0,'maj'],[4,'min'],[5,'maj'],[7,'dom']]
  },
  minor:{
    pop:[[0,'min'],[8,'maj'],[3,'maj'],[10,'maj']],
    rock:[[0,'min'],[10,'maj'],[8,'maj'],[10,'maj']],
    blues:[[0,'m7'],[5,'m7'],[0,'m7'],[0,'m7'],[5,'m7'],[5,'m7'],[0,'m7'],[0,'m7'],[8,'dom'],[7,'dom'],[0,'m7'],[7,'dom']],
    jazz:[[2,'m7b5'],[7,'domb9'],[0,'m7'],[0,'m7']],
    funk:[[0,'m7'],[5,'m7'],[0,'m7'],[7,'dom']],
    bossa:[[0,'m7'],[5,'m7'],[2,'m7b5'],[7,'domb9']],
    ballad:[[0,'min'],[8,'maj'],[3,'maj'],[7,'domb9']]
  }
};
const fifthsOf = (t, mode) => { const m = mode === 'minor' ? (t + 3) % 12 : t; return ((m * 7 + 6) % 12) - 6; };
const mod = (a, n = 12) => ((a % n) + n) % n;
const shift = () => { const d = mod(S.target - S.key.tonic); return d > 6 ? d - 12 : d; };
const tr = () => SAX[$('#sax').value] + shift();
const flatsFor = (t, mode) => fifthsOf(mod(t), mode) < 0;
const nm = (pc, fl) => (fl ? NF : NS)[mod(pc)];
function writtenKey() { const t = mod(S.key.tonic + tr()); return { t, mode: S.key.mode, fifths: fifthsOf(t, S.key.mode) }; }
function mkChord(off, q, genre) {
  const root = mod(S.key.tonic + off), d = Q[q];
  return { root, q, off, sc: genre === 'blues' ? BLUES : d.sc, scLab: genre === 'blues' ? 'Blues scale 蓝调音阶' : d.lab, ct: d.ct, tip: d.tip, sfx: d.sfx, kind: d.kind };
}
function progression(bars) {
  const g = $('#genre').value;
  if ($('#csrc') && $('#csrc').value === 'song' && S.songChords && S.songChords.length) {
    const map = { maj:'maj', min:'m7', dom:'dom' };
    return Array.from({ length: bars }, (_, i) => {
      const c = S.songChords[i % Math.min(S.songChords.length, 8)];
      return mkChord(mod(c.root - S.key.tonic), map[c.q], g);
    });
  }
  const p = PROG[S.key.mode][g];
  return Array.from({ length: bars }, (_, i) => mkChord(p[i % p.length][0], p[i % p.length][1], g));
}

/* ---------- solo generator (concert pitch, original key) ---------- */
const RH = {
  pop:[[4,4,4,4],[4,2,2,4,4],[6,2,4,4],[2,2,4,8],[4,4,8],[8,4,4],[3,3,2,4,4],[2,2,2,2,8]],
  ballad:[[8,8],[12,4],[6,2,8],[4,4,8],[16]],
  jazz:[[2,2,2,2,2,2,2,2],[4,2,2,2,2,4],[2,2,2,2,4,4],[3,1,2,2,2,2,4],[2,2,4,2,2,4],[-2,2,2,2,2,2,4]],
  blues:[[4,2,2,4,4],[3,1,4,2,2,4],[2,2,4,8],[6,2,2,2,4],[8,2,2,4],[-4,4,2,2,4]],
  funk:[[2,2,-2,2,2,-2,2,2],[1,1,2,-2,2,1,1,2,4],[3,3,2,3,3,2],[2,1,1,2,2,-2,2,2,2]],
  bossa:[[4,2,2,4,2,2],[6,2,2,2,4],[2,2,4,2,2,4],[4,4,2,2,4]],
  rock:[[4,4,4,4],[2,2,4,4,4],[8,4,2,2],[6,2,6,2],[4,2,2,8]]
};
const ENDR = [[8,8],[4,4,8],[12,4],[6,2,8]];
const pick = a => a[Math.floor(Math.random() * a.length)];
function genSolo(bars) {
  const g = $('#genre').value, chords = progression(bars);
  const rhythms = [];
  for (let i = 0; i < bars; i++) {
    let r;
    if (i === bars - 1) r = [8, 8];
    else if (i % 4 === 3) r = pick(ENDR);
    else if (i % 4 === 2 && rhythms[i - 2]) r = rhythms[i - 2];
    else r = pick(RH[g] || RH.pop);
    if (r.reduce((a, b) => a + Math.abs(b), 0) !== 16) r = [4, 4, 4, 4];
    rhythms.push(r);
  }
  const lo = 55, hi = 79;
  let cur = 66 + (S.key.tonic - 6), dir = 1, out = [], t = 0;
  cur = Math.max(lo + 3, Math.min(hi - 3, cur));
  chords.forEach((c, bi) => {
    const scale = [], cts = [];
    for (let m = lo; m <= hi; m++) { const rel = mod(m - c.root); if (c.sc.includes(rel)) scale.push(m); if (c.ct.includes(rel)) cts.push(m); }
    const near = (arr, p) => arr.reduce((b, x) => Math.abs(x - p) < Math.abs(b - p) ? x : b, arr[0]);
    let step = 0;
    rhythms[bi].forEach(d => {
      const len = Math.abs(d);
      if (d > 0) {
        let p;
        const strong = step === 0 || (step % 4 === 0 && len >= 4);
        if (bi === bars - 1 && step === 0) { const tn = []; for (let m = lo; m <= hi; m++) if (mod(m - S.key.tonic) === 0) tn.push(m); p = near(tn, cur); }
        else if (strong) { const s = cts.slice().sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur)); p = Math.random() < .7 ? s[0] : s[1] || s[0]; }
        else {
          if (Math.random() < .3) dir = -dir;
          if (cur >= hi - 2) dir = -1; if (cur <= lo + 2) dir = 1;
          let idx = scale.indexOf(near(scale, cur));
          const jump = Math.random() < .15 ? 2 : 1;
          idx = Math.max(0, Math.min(scale.length - 1, idx + dir * jump)); p = scale[idx];
        }
        cur = p; out.push({ st: t + step, d: len, p });
      }
      step += len;
    });
    t += 16;
  });
  return { notes: out, chords };
}

/* ---------- MusicXML ---------- */
const TYPES = { 16:['whole',0], 12:['half',1], 8:['half',0], 6:['quarter',1], 4:['quarter',0], 3:['eighth',1], 2:['eighth',0], 1:['16th',0] };
const SIZES = [16,12,8,6,4,3,2,1];
const spell = (m, fl) => { const n = (fl ? NF : NS)[mod(m)]; return { step: n[0], alter: n.length > 1 ? (n[1] === '#' ? 1 : -1) : 0, oct: Math.floor(m / 12) - 1 }; };
function octFit(ws) {
  if (!ws.length) return 0;
  let best = 0, bc = 1e9;
  for (let k = -3; k <= 3; k++) { const c = ws.filter(p => p + 12 * k < 58 || p + 12 * k > 89).length + Math.abs(k) * .01; if (c < bc) { bc = c; best = k; } }
  return 12 * best;
}
function buildXML(items, o) {
  const wk = writtenKey(), fl = wk.fifths < 0, T = tr();
  const ws = items.map(n => n.p + T), of = octFit(ws);
  const its = items.map((n, i) => ({ st: n.st, d: n.d, p: ws[i] + of }));
  for (let i = 0; i < its.length - 1; i++) its[i].d = Math.max(1, Math.min(its[i].d, its[i + 1].st - its[i].st));
  let x = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>${o.title}</work-title></work><part-list><score-part id="P1"><part-name>Sax</part-name></score-part></part-list><part id="P1">`;
  const noteX = (p, d, tieS, tieE) => {
    const [ty, dot] = TYPES[d];
    let s = '<note>';
    if (p == null) s += '<rest/>'; else { const sp = spell(p, fl); s += `<pitch><step>${sp.step}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.oct}</octave></pitch>`; }
    s += `<duration>${d}</duration>`;
    if (tieE) s += '<tie type="stop"/>'; if (tieS) s += '<tie type="start"/>';
    s += `<type>${ty}</type>${dot ? '<dot/>' : ''}`;
    if (tieS || tieE) s += `<notations>${tieE ? '<tied type="stop"/>' : ''}${tieS ? '<tied type="start"/>' : ''}</notations>`;
    return s + '</note>';
  };
  const emit = (p, len, ts, te) => {
    let s = '', left = len; const parts = [];
    while (left > 0) { const z = SIZES.find(v => v <= left); parts.push(z); left -= z; }
    parts.forEach((z, i) => { s += noteX(p, z, p != null && (i < parts.length - 1 || ts), p != null && (i > 0 || te)); });
    return s;
  };
  for (let m = o.m0; m < o.m1; m++) {
    const w0 = m * 16, w1 = w0 + 16;
    x += `<measure number="${m + 1}">`;
    if (m === o.m0) {
      x += `<attributes><divisions>4</divisions><key><fifths>${wk.fifths}</fifths><mode>${wk.mode}</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`;
      x += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${o.bpm}</per-minute></metronome></direction-type><sound tempo="${o.bpm}"/></direction>`;
    }
    if (o.chords && o.chords.length) {
      const c = o.chords[m % o.chords.length], r = spell(60 + mod(c.root + T), fl);
      x += `<harmony><root><root-step>${r.step}</root-step>${r.alter ? `<root-alter>${r.alter}</root-alter>` : ''}</root><kind text="${c.sfx}">${c.kind}</kind></harmony>`;
    }
    let cur = w0;
    for (const n of its) {
      if (n.st + n.d <= w0 || n.st >= w1) continue;
      const s = Math.max(n.st, w0), e = Math.min(n.st + n.d, w1);
      if (s > cur) x += emit(null, s - cur);
      x += emit(n.p, e - s, n.st + n.d > w1, n.st < w0);
      cur = e;
    }
    if (cur < w1) x += emit(null, w1 - cur);
    x += '</measure>';
  }
  return x + '</part></score-partwise>';
}
// Align quantized steps directly to t = 0 so score measure/beat matches video currentTime 1:1.
function quantize(notes, bpm) {
  if (!notes.length) return [];
  const sx = 60 / bpm / 4;
  return notes.map(n => ({ st: Math.max(0, Math.round(n.s / sx)), d: Math.max(1, Math.round((n.e - n.s) / sx)), p: n.p }));
}

/* ---------- MIDI ---------- */
function vlq(v) { const b = [v & 127]; while (v >>= 7) b.unshift((v & 127) | 128); return b; }
function makeMidi(items, bpm) {
  const ev = [];
  items.forEach(n => { ev.push([n.st * 120, 1, n.p + shift()]); ev.push([(n.st + n.d) * 120, 0, n.p + shift()]); });
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const mpq = Math.round(6e7 / bpm);
  let trk = [0, 0xff, 0x51, 3, (mpq >> 16) & 255, (mpq >> 8) & 255, mpq & 255, 0, 0xc0, 65];
  let last = 0;
  ev.forEach(([t, on, p]) => { trk.push(...vlq(t - last), on ? 0x90 : 0x80, p, on ? 90 : 0); last = t; });
  trk.push(0, 0xff, 0x2f, 0);
  const hd = [0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,480 >> 8,480 & 255], n = trk.length;
  return new Uint8Array([...hd, 0x4d,0x54,0x72,0x6b, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...trk]);
}
function download(name, data, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click();
}

/* ---------- audio & synth ---------- */
let ctx, master, timers = [], noiseBuf, rafId = 0, synthPlay = null;
const hz = m => 440 * Math.pow(2, (m - 69) / 12);
function initAudio() {
  if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)(); noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  if (ctx.state === 'suspended') ctx.resume();
}
function activePlayer() {
  if (!S.mediaUrl) return null;
  return S.mediaType === 'video' ? $('#vplayer') : $('#aplayer');
}
function stopSynth() {
  if (master) { master.gain.cancelScheduledValues(0); master.gain.value = 0; master.disconnect(); master = null; }
  timers.forEach(clearTimeout); timers = [];
  synthPlay = null;
}
function stopAll() {
  stopSynth();
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  const p = activePlayer();
  if (p && !p.paused) p.pause();
  S.lastSyncedNoteIdx = -1;
  document.querySelectorAll('.bar.now').forEach(x => x.classList.remove('now'));
}
function newMaster(vol = 0.85) {
  stopSynth();
  master = ctx.createGain();
  master.gain.value = vol;
  master.connect(ctx.destination);
}
function voice(t, dur, m, type, vol, lp, vib) {
  if (!master || vol <= 0.001) return;
  const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  o.type = type; o.frequency.value = hz(m); f.type = 'lowpass'; f.frequency.value = lp;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .02);
  g.gain.setValueAtTime(vol * .8, t + Math.max(.03, dur - .06)); g.gain.linearRampToValueAtTime(0, t + dur + .04);
  o.connect(f); f.connect(g); g.connect(master);
  if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 5.5; lg.gain.value = 10; l.connect(lg); lg.connect(o.detune); l.start(t); l.stop(t + dur + .05); }
  o.start(t); o.stop(t + dur + .06);
}
const sax = (t, d, m, scale = 1) => { voice(t, d, m, 'sawtooth', .16 * scale, 2200, true); voice(t, d, m, 'square', .05 * scale, 1200, true); };
function drum(t, kind, vol) {
  if (!master) return;
  if (kind === 'k') { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + .12); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.connect(g); g.connect(master); o.start(t); o.stop(t + .22); return; }
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf;
  f.type = kind === 's' ? 'bandpass' : 'highpass'; f.frequency.value = kind === 's' ? 1800 : 7000;
  const l = kind === 's' ? .16 : .04; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + l);
  s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + l + .01);
}
const DR = {
  pop:['1000001000100000','0000100000001000','1010101010101010'], rock:['1000001010100000','0000100000001000','1010101010101010'],
  funk:['1001001000100100','0000100100001001','1111111111111111'], jazz:['1000000000000000','0000000000000000','1000101010001010'],
  blues:['1000000010000000','0000100000001000','1010101010101010'], bossa:['1001001010010010','1001001000100100','1010101010101010'],
  ballad:['1000000000100000','0000100000001000','1010101010101010']
};
const COMP = { pop:[[0,16]], ballad:[[0,16]], rock:[[0,8],[8,8]], funk:[[3,2],[6,2],[10,1],[14,2]], jazz:[[0,6],[10,4]], bossa:[[0,3],[3,3],[8,3],[11,3]], blues:[[0,4],[4,4],[8,4],[12,4]] };
function bassLine(g, c, next) {
  const r = 36 + mod(c.root - 36), ct = c.ct;
  const iv = i => r + (ct[i] ?? ct[0]);
  if (g === 'jazz' || g === 'blues') {
    const nr = 36 + mod(next.root - 36);
    return [[0,4,r],[4,4,g === 'blues' ? r + ct[1] : iv(1 + Math.floor(Math.random() * 2))],[8,4,r + 7],[12,4,g === 'blues' ? r + 9 : nr + (Math.random() < .5 ? -1 : 1)]];
  }
  if (g === 'rock') return Array.from({ length: 8 }, (_, i) => [i * 2, 2, r]);
  if (g === 'funk') return [[0,2,r],[3,1,r + 12],[6,2,r],[10,2,r + 7],[12,2,r],[14,2,r + 10]];
  if (g === 'bossa') return [[0,6,r],[6,2,r + 7],[8,6,r],[14,2,r + 7]];
  if (g === 'ballad') return [[0,16,r]];
  return [[0,6,r],[8,6,r],[14,2,r + 7]];
}
function scheduleBar(t0, g, c, next, sx, swing) {
  const sw = s => (swing && s % 4 === 2) ? sx * .67 : 0, [K, Sn, H] = DR[g];
  for (let s = 0; s < 16; s++) {
    const t = t0 + s * sx + sw(s);
    if (K[s] === '1') drum(t, 'k', .55); if (Sn[s] === '1') drum(t, 's', g === 'ballad' || g === 'bossa' ? .25 : .45); if (H[s] === '1') drum(t, 'h', g === 'jazz' ? .2 : .13);
  }
  bassLine(g, c, next).forEach(([s, l, m]) => voice(t0 + s * sx + sw(s), Math.max(.1, l * sx * .9), m, 'triangle', .38, 600, false));
  COMP[g].forEach(([s, l]) => c.ct.forEach(i => { const m = 52 + mod(c.root + i - 52); voice(t0 + s * sx + sw(s), l * sx * .95, m, 'triangle', .07, 1800, false); }));
}
function playBGM(chords, loops) {
  initAudio(); stopAll(); newMaster(+$('#vol-bgm').value / 100);
  const g = $('#genre').value, sx = 60 / S.bpm / 4, swing = g === 'jazz' || g === 'blues', t0 = ctx.currentTime + .15;
  for (let l = 0; l < loops; l++) chords.forEach((c, i) => scheduleBar(t0 + (l * chords.length + i) * 16 * sx, g, c, chords[(i + 1) % chords.length], sx, swing));
  const totalSec = loops * chords.length * 16 * sx;
  synthPlay = { kind: 'bgm', t0, totalSec, barSec: 16 * sx, bars: chords.length };
  startSyncLoop();
}
function playSolo(items, withBGM, chords) {
  initAudio(); stopAll(); newMaster(+$('#vol-solo').value / 100);
  const g = $('#genre').value, sx = 60 / S.bpm / 4, swing = g === 'jazz' || g === 'blues', t0 = ctx.currentTime + .15, sh = shift();
  items.forEach(n => sax(t0 + n.st * sx + ((swing && n.st % 4 === 2) ? sx * .67 : 0), n.d * sx * .95, n.p + sh));
  if (withBGM) chords.forEach((c, i) => scheduleBar(t0 + i * 16 * sx, g, c, chords[(i + 1) % chords.length], sx, swing));
  const totalSec = chords.length * 16 * sx;
  synthPlay = { kind: 'solo', t0, totalSec, sx, bars: chords.length };
  startSyncLoop();
}

/* ---------- OSMD cursor & synchronized playback ---------- */
const osmds = {};
async function draw(id, xml) {
  const el = $('#s-' + id);
  if (!osmds[id]) {
    osmds[id] = new opensheetmusicdisplay.OpenSheetMusicDisplay(el, {
      autoResize: true, drawTitle: true, backend: 'svg', followCursor: false
    });
  }
  await osmds[id].load(xml);
  osmds[id].render();
  if (osmds[id].cursor) {
    osmds[id].cursor.reset();
    osmds[id].cursor.show();
  }
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function moveCursorToWhole(id, targetWhole) {
  const osmd = osmds[id];
  if (!osmd || !osmd.cursor || !osmd.cursor.iterator) return;
  const cur = osmd.cursor;
  if (cur.hidden) cur.show();
  let v = cur.iterator.EndReached ? Infinity : cur.iterator.currentTimeStamp.RealValue;
  if (targetWhole + 1e-4 < v) {
    cur.reset();
    v = cur.iterator.EndReached ? Infinity : cur.iterator.currentTimeStamp.RealValue;
  }
  let guard = 0;
  while (!cur.iterator.EndReached && guard++ < 800) {
    const curVal = cur.iterator.currentTimeStamp.RealValue;
    cur.next();
    if (cur.iterator.EndReached) break;
    const nextVal = cur.iterator.currentTimeStamp.RealValue;
    if (nextVal > targetWhole + 1e-4) {
      cur.previous();
      break;
    }
    if (nextVal <= curVal) break;
  }
  cur.update();
  const cel = cur.cursorElement;
  if (cel && cel.getBoundingClientRect) {
    const r = cel.getBoundingClientRect();
    if (r.top < 110 || r.bottom > window.innerHeight - 40) {
      cel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

function updateNowLabel(sec) {
  const sx = 60 / S.bpm / 4;
  const bar = Math.floor(sec / (16 * sx)) + 1;
  $('#t-time').textContent = fmtTime(sec);
  $('#t-bar').textContent = `第 ${bar} 小节`;
  if (S.notes && S.notes.length) {
    const n = S.notes.find(x => sec >= x.s && sec <= x.e);
    if (n) {
      const wk = writtenKey(), fl = wk.fifths < 0;
      const ws = S.notes.map(x => x.p + tr()), of = octFit(ws);
      const sp = spell(n.p + tr() + of, fl);
      const alt = sp.alter === 1 ? '#' : sp.alter === -1 ? 'b' : '';
      $('#t-note').textContent = `${sp.step}${alt}${sp.oct}`;
    } else {
      $('#t-note').textContent = '无';
    }
  }
}

function syncTransAtTime(sec, fromMedia) {
  if (!S.notes || !S.notes.length) return;
  updateNowLabel(sec);
  const sx = 60 / S.bpm / 4;
  const step = sec / sx;
  const bar = Math.floor(step / 16);
  const tb = totalBars();
  const pages = Math.max(1, Math.ceil(tb / PER_PAGE));
  const targetPage = Math.max(0, Math.min(pages - 1, Math.floor(bar / PER_PAGE)));

  if (targetPage !== S.page && $('#auto-page').checked && !S.rendering) {
    S.page = targetPage;
    S.rendering = true;
    render().finally(() => {
      S.rendering = false;
      moveCursorToWhole('trans', Math.max(0, (step - S.page * PER_PAGE * 16) / 16));
    });
  } else if (!S.rendering && targetPage === S.page) {
    moveCursorToWhole('trans', Math.max(0, (step - S.page * PER_PAGE * 16) / 16));
  }

  // Optional overlaid synth sax synced to media playback
  if (fromMedia) {
    const saxVol = +$('#vol-sax').value / 100;
    const rate = +$('#rate').value || 1;
    if (saxVol > 0.01) {
      initAudio();
      if (!master) { master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination); }
      for (let i = Math.max(0, S.lastSyncedNoteIdx + 1); i < S.notes.length; i++) {
        const n = S.notes[i];
        if (n.s > sec + 0.06) break;
        if (n.s >= sec - 0.12) {
          sax(ctx.currentTime + 0.01, Math.max(0.06, (n.e - n.s) / rate), n.p + shift(), saxVol * 1.1);
          S.lastSyncedNoteIdx = i;
        } else if (n.s < sec - 0.12) {
          S.lastSyncedNoteIdx = i;
        }
      }
    }
  }
}

function startSyncLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  const tick = () => {
    const p = activePlayer();
    if (S.tab === 'trans' && p && !p.paused && !p.ended) {
      syncTransAtTime(p.currentTime, true);
      rafId = requestAnimationFrame(tick);
      return;
    }
    if (synthPlay && ctx) {
      const elapsed = ctx.currentTime - synthPlay.t0;
      if (elapsed >= synthPlay.totalSec + 0.2) {
        synthPlay = null;
        document.querySelectorAll('.bar.now').forEach(x => x.classList.remove('now'));
        return;
      }
      if (elapsed >= 0) {
        if (synthPlay.kind === 'trans') {
          syncTransAtTime(elapsed, false);
        } else if (synthPlay.kind === 'solo') {
          const whole = elapsed / (16 * synthPlay.sx);
          moveCursorToWhole('solo', whole);
          const bi = Math.min(synthPlay.bars - 1, Math.floor(whole));
          document.querySelectorAll('#g-solo .bar').forEach((el, i) => el.classList.toggle('now', i === bi));
        } else if (synthPlay.kind === 'bgm') {
          const bi = Math.floor(elapsed / synthPlay.barSec) % synthPlay.bars;
          document.querySelectorAll('#g-bgm .bar').forEach((el, i) => el.classList.toggle('now', i === bi));
        }
      }
      rafId = requestAnimationFrame(tick);
      return;
    }
    rafId = 0;
  };
  rafId = requestAnimationFrame(tick);
}

/* ---------- media player setup ---------- */
function setupMedia(url, type) {
  S.mediaUrl = url;
  S.mediaType = type;
  const wrap = $('#media-wrap'), vp = $('#vplayer'), ap = $('#aplayer');
  vp.pause(); ap.pause();
  vp.classList.add('hide'); ap.classList.add('hide');
  if (!url) { wrap.classList.add('hide'); return; }
  wrap.classList.remove('hide');
  const el = type === 'video' ? vp : ap;
  el.src = url;
  el.volume = +$('#vol-media').value / 100;
  el.playbackRate = +$('#rate').value || 1;
  el.classList.remove('hide');
}

[$('#vplayer'), $('#aplayer')].forEach(el => {
  el.addEventListener('play', () => {
    stopSynth();
    S.lastSyncedNoteIdx = -1;
    if (S.notes) {
      const t = el.currentTime;
      for (let i = 0; i < S.notes.length; i++) if (S.notes[i].s < t - 0.05) S.lastSyncedNoteIdx = i;
    }
    startSyncLoop();
  });
  el.addEventListener('seeked', () => {
    S.lastSyncedNoteIdx = -1;
    if (S.notes) {
      const t = el.currentTime;
      for (let i = 0; i < S.notes.length; i++) if (S.notes[i].s < t - 0.05) S.lastSyncedNoteIdx = i;
    }
    syncTransAtTime(el.currentTime, false);
  });
  el.addEventListener('timeupdate', () => {
    if (el.paused) syncTransAtTime(el.currentTime, false);
  });
});

$('#vol-media').oninput = () => {
  const v = +$('#vol-media').value;
  $('#vol-media-v').textContent = v + '%';
  $('#vplayer').volume = v / 100;
  $('#aplayer').volume = v / 100;
};
$('#vol-sax').oninput = () => { $('#vol-sax-v').textContent = $('#vol-sax').value + '%'; };
$('#vol-solo').oninput = () => { if (master && synthPlay && synthPlay.kind === 'solo') master.gain.value = +$('#vol-solo').value / 100; };
$('#vol-bgm').oninput = () => { if (master && synthPlay && synthPlay.kind === 'bgm') master.gain.value = +$('#vol-bgm').value / 100; };
$('#rate').onchange = () => {
  const r = +$('#rate').value || 1;
  $('#vplayer').playbackRate = r;
  $('#aplayer').playbackRate = r;
};
$('#pin-video').onchange = () => { $('#media-wrap').classList.toggle('sticky', $('#pin-video').checked); };

/* ---------- views ---------- */
const wname = (c, fl) => nm(c.root + tr(), fl) + c.sfx;
function keyName(t, mode) { return nm(t, flatsFor(t, mode)) + (mode === 'minor' ? ' minor' : ' major'); }
function updateInfo() {
  const wk = writtenKey(), fl = wk.fifths < 0, k = S.key, ivs = k.mode === 'minor' ? Q.min.sc : Q.maj.sc;
  const pent = k.mode === 'minor' ? [0,3,5,7,10] : [0,2,4,7,9];
  const w = a => a.map(i => nm(wk.t + i, fl)).join(' ');
  $('#keyinfo').innerHTML =
    `<div class="key-summary">` +
    `<span class="chip">原曲调 <b>${keyName(k.tonic, k.mode)}</b></span>` +
    `<span class="chip warm">目标调 <b>${keyName(S.target, k.mode)}</b> (${shift() >= 0 ? '+' : ''}${shift()})</span>` +
    `<span class="chip accent">萨克斯写谱调 <b>${keyName(wk.t, k.mode)}</b></span>` +
    `</div>` +
    `<div class="scales-row">` +
    `<span>音阶 <b>${w(ivs)}</b></span>` +
    `<span>五声 <b>${w(pent)}</b></span>` +
    `<span>蓝调 <b>${w(BLUES)}</b></span>` +
    `</div>`;
}
function guideHTML(chords) {
  const fl = writtenKey().fifths < 0;
  return chords.map((c, i) => `<div class="bar"><h4>第 ${i + 1} 小节 ${wname(c, fl)}</h4>
    <small>实音和弦 ${nm(c.root, flatsFor(S.key.tonic, S.key.mode))}${c.sfx}</small>
    <div class="bar-notes">${nm(c.root + tr(), fl)} ${c.scLab}: ${c.sc.map(x => nm(c.root + x + tr(), fl)).join(' ')}</div>
    <div>和弦音 <strong class="mono">${c.ct.map(x => nm(c.root + x + tr(), fl)).join(' ')}</strong></div>
    <small>${c.tip}</small></div>`).join('');
}
function transItems() { return quantize(S.notes || [], S.bpm); }
function totalBars() { const it = transItems(); return it.length ? Math.ceil((it[it.length - 1].st + it[it.length - 1].d) / 16) : 0; }
async function render() {
  if (!$('#main') || $('#main').classList.contains('hide')) return;
  updateInfo();
  const t = S.tab;
  if (t === 'trans') {
    const tb = totalBars(), pages = Math.max(1, Math.ceil(tb / PER_PAGE));
    S.page = Math.min(S.page, pages - 1);
    $('#t-page').textContent = `第 ${S.page + 1}/${pages} 页 (共 ${tb} 小节)`;
    if (!tb) { $('#s-trans').innerHTML = '<div class="empty-score">还没有转录结果，请点击上方「换一首歌」上传视频或音频。</div>'; return; }
    await draw('trans', buildXML(transItems(), { m0: S.page * PER_PAGE, m1: Math.min(tb, (S.page + 1) * PER_PAGE), title: 'Transcription', bpm: S.bpm }));
  } else if (t === 'solo') {
    if (!S.solo) { const b = +$('#sbars').value; const r = genSolo(b); S.solo = r.notes; S.soloChords = r.chords; }
    await draw('solo', buildXML(S.solo, { chords: S.soloChords, m0: 0, m1: S.soloChords.length, title: 'Solo', bpm: S.bpm }));
    $('#g-solo').innerHTML = guideHTML(S.soloChords);
  } else {
    $('#g-bgm').innerHTML = guideHTML(progression(8));
  }
}
const regen = () => { S.solo = null; render(); };

/* ---------- wiring ---------- */
function fillKeys() {
  [$('#okey'), $('#tkey')].forEach(sel => NS.forEach((n, i) => { const o = document.createElement('option'); o.value = i; o.textContent = (i === 1 || i === 3 || i === 6 || i === 8 || i === 10) ? NS[i] + ' / ' + NF[i] : n; sel.appendChild(o); }));
}
fillKeys();

function switchTab(tab) {
  stopAll();
  S.tab = tab;
  document.querySelectorAll('.desk-tabs button').forEach(x => {
    const on = x.dataset.t === tab;
    x.classList.toggle('on', on);
    x.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.mob-nav button[data-mt]').forEach(x => {
    x.classList.toggle('on', x.dataset.mt === tab);
  });
  ['trans', 'solo', 'bgm'].forEach(t => $('#p-' + t).classList.toggle('hide', t !== S.tab));
  if ($('#main').classList.contains('hide')) showMain();
  else render();
}

function setIntakeOpen(open) {
  $('#intake').classList.toggle('hide', !open);
  $('#toggle-intake').classList.toggle('hide', open);
  if (open) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showMain() {
  $('#main').classList.remove('hide');
  $('#okey').value = S.key.tonic;
  $('#omode').value = S.key.mode;
  $('#tkey').value = S.target;
  $('#bpm').value = S.bpm;
  S.solo = null;
  setIntakeOpen(false);
  render();
}

// Sax segmented pills <-> hidden select sync
document.querySelectorAll('#sax-pills button').forEach(btn => {
  btn.onclick = () => {
    $('#sax').value = btn.dataset.sax;
    document.querySelectorAll('#sax-pills button').forEach(b => b.classList.toggle('on', b === btn));
    render();
  };
});

// Dropzone feedback
const dz = $('#dropzone');
$('#file').addEventListener('change', () => {
  const f = $('#file').files[0];
  $('#file-label').textContent = f ? `已选择：${f.name}` : '手机可直接从相册或文件中选取';
});
['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, () => dz.classList.remove('drag')));

$('#toggle-intake').onclick = () => setIntakeOpen(true);
$('#mob-upload').onclick = () => setIntakeOpen(true);
$('#manual').onclick = () => {
  S.notes = null; S.songChords = null; setupMedia(null, null);
  $('#csrc').value = 'genre';
  $('#msg').textContent = '已进入手动选调模式，可直接在下方练习 Solo 或 BGM。';
  S.tab = 'solo';
  showMain();
  switchTab('solo');
};
document.querySelectorAll('.desk-tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.t));
document.querySelectorAll('.mob-nav button[data-mt]').forEach(b => b.onclick = () => switchTab(b.dataset.mt));
$('#okey').onchange = $('#omode').onchange = () => { const old = S.key.tonic, d = mod(S.target - old); S.key = { tonic: +$('#okey').value, mode: $('#omode').value }; S.target = mod(S.key.tonic + d); $('#tkey').value = S.target; regen(); };
$('#tkey').onchange = () => { S.target = +$('#tkey').value; render(); };
$('#up').onclick = () => { S.target = mod(S.target + 1); $('#tkey').value = S.target; render(); };
$('#down').onclick = () => { S.target = mod(S.target - 1); $('#tkey').value = S.target; render(); };
$('#bpm').onchange = () => { S.bpm = Math.max(50, Math.min(220, +$('#bpm').value || 100)); $('#bpm').value = S.bpm; render(); };
$('#genre').onchange = () => { if ($('#genre').value === 'blues') $('#sbars').value = '12'; regen(); };
$('#sax').onchange = render; $('#sbars').onchange = regen; $('#csrc').onchange = regen; $('#s-gen').onclick = regen;
$('#t-prev').onclick = () => { S.page = Math.max(0, S.page - 1); render(); };
$('#t-next').onclick = () => { S.page++; render(); };
$('#t-stop').onclick = $('#s-stop').onclick = $('#b-stop').onclick = stopAll;
$('#t-play').onclick = () => {
  const p = activePlayer();
  if (p) {
    if (p.paused) p.play(); else p.pause();
    return;
  }
  if (!S.notes || !S.notes.length) return;
  initAudio(); stopAll(); newMaster(Math.max(0.2, +$('#vol-sax').value / 100 || 0.85));
  const t0 = ctx.currentTime + .15;
  S.notes.forEach(n => sax(t0 + n.s, n.e - n.s, n.p + shift()));
  const lastEnd = S.notes[S.notes.length - 1].e;
  synthPlay = { kind: 'trans', t0, totalSec: lastEnd };
  startSyncLoop();
};
$('#s-play').onclick = () => S.solo && playSolo(S.solo, $('#s-bgm').checked, S.soloChords);
$('#b-play').onclick = () => playBGM(progression(8), 8);
$('#t-xml').onclick = () => { const it = transItems(); download('transcription.musicxml', buildXML(it, { m0: 0, m1: totalBars(), title: 'Transcription', bpm: S.bpm }), 'application/xml'); };
$('#s-xml').onclick = () => S.solo && download('solo.musicxml', buildXML(S.solo, { chords: S.soloChords, m0: 0, m1: S.soloChords.length, title: 'Solo', bpm: S.bpm }), 'application/xml');
$('#t-mid').onclick = () => download('transcription.mid', makeMidi(transItems(), S.bpm), 'audio/midi');
$('#s-mid').onclick = () => S.solo && download('solo.mid', makeMidi(S.solo, S.bpm), 'audio/midi');

const STAT = { queued:'排队中…', downloading:'正在下载视频/音频…', converting:'正在转换音频…', transcribing:'AI 正在转谱…', 'analyzing key':'正在分析调性和和弦…', separating:'正在分离人声和乐器…', sheetsage:'SheetSage 2 正在转谱…' };
$('#go').onclick = async () => {
  const msg = $('#msg'), f = $('#file').files[0], url = $('#url').value.trim();
  msg.className = ''; if (!f && !url) { msg.textContent = '请贴 YouTube 链接或选择文件'; return; }
  stopAll(); $('#go').disabled = true; msg.textContent = '上传中…';
  try {
    const fd = new FormData(); if (f) fd.append('file', f); fd.append('url', url); fd.append('engine', $('#engine').value); fd.append('stem', $('#stem').value);
    const r = await fetch('/api/transcribe', { method: 'POST', body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || r.status);
    const { id } = await r.json();
    for (;;) {
      await new Promise(r => setTimeout(r, 1500));
      const j = await (await fetch('/api/jobs/' + id)).json();
      if (j.status === 'error') throw new Error(j.error);
      if (j.status === 'done') {
        const res = j.result;
        S.notes = res.notes; S.bpm = res.bpm; S.key = res.key; S.target = res.key.tonic; S.songChords = res.chords; S.page = 0;
        setupMedia(res.media_url || null, res.media_type || 'audio');
        msg.textContent = `完成！识别到 ${res.notes.length} 个音。点「▶ 同步播放」或直接播视频，乐谱光标会自动跟随并翻页。`;
        showMain(); break;
      }
      msg.textContent = STAT[j.status] || j.status;
    }
  } catch (e) { msg.className = 'err'; msg.textContent = '出错了：' + e.message; }
  $('#go').disabled = false;
};

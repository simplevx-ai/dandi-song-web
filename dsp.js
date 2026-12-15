/* 단디 노래만들기 — 소리 처리(음정·박자·음색·분석). PC판 Dsp.cs를 자바스크립트로 옮긴 것.
 * 모든 계산은 폰 안에서만 합니다(서버로 보내지 않음). 표본 빠르기 44100Hz, 모노 Float32Array. */
(function (G) {
  'use strict';
  const SR = 44100, HOP = 441; // 10ms 한 칸
  const NoteNames = ['도(C)', '도#(C#)', '레(D)', '레#(D#)', '미(E)', '파(F)', '파#(F#)', '솔(G)', '솔#(G#)', '라(A)', '라#(A#)', '시(B)'];
  const NoteShort = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const Major = [0, 2, 4, 5, 7, 9, 11], Minor = [0, 2, 3, 5, 7, 8, 10], Chromatic = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

  const midiOf = (hz) => 69 + 12 * Math.log2(hz / 440);
  const hzOf = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const db = (a) => 20 * Math.log10(Math.max(a, 1e-9));
  const fromDb = (d) => Math.pow(10, d / 20);
  const noteName = (m) => { m = Math.round(m); return NoteShort[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); };
  const clone = (x) => new Float32Array(x);

  function interp(x, pos) {
    if (pos <= 0) return x.length > 0 && pos > -1 ? x[0] * (1 + pos) : 0;
    const i = pos | 0; if (i >= x.length - 1) return i === x.length - 1 ? x[i] : 0;
    const f = pos - i; return x[i] + (x[i + 1] - x[i]) * f;
  }

  // ───── 소리 거르개(RBJ 공식) ─────
  class Biquad {
    constructor(b0, b1, b2, a0, a1, a2) { this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; this.z1 = 0; this.z2 = 0; }
    run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
    static w(f) { return 2 * Math.PI * f / SR; }
    static lowPass(f, q) { const w = Biquad.w(f), c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
    static highPass(f, q) { const w = Biquad.w(f), c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biquad((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
    static peak(f, q, d) { const A = Math.pow(10, d / 40), w = Biquad.w(f), c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biquad(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A); }
    static lowShelf(f, d) { const A = Math.pow(10, d / 40), w = Biquad.w(f), c = Math.cos(w), al = Math.sin(w) / 2 * Math.SQRT2, s = 2 * Math.sqrt(A) * al; return new Biquad(A * ((A + 1) - (A - 1) * c + s), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - s), (A + 1) + (A - 1) * c + s, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - s); }
    static highShelf(f, d) { const A = Math.pow(10, d / 40), w = Biquad.w(f), c = Math.cos(w), al = Math.sin(w) / 2 * Math.SQRT2, s = 2 * Math.sqrt(A) * al; return new Biquad(A * ((A + 1) + (A - 1) * c + s), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - s), (A + 1) - (A - 1) * c + s, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - s); }
  }

  // ───── 바뀐 시간 → 원래 시간 연결표 ─────
  class TimeMap {
    constructor(outPts, inPts) { this.o = outPts; this.i = inPts; }
    toIn(t) {
      const o = this.o, i = this.i;
      if (t <= o[0]) return i[0] + (t - o[0]);
      for (let k = 1; k < o.length; k++) if (t <= o[k]) { const f = (t - o[k - 1]) / Math.max(1e-9, o[k] - o[k - 1]); return i[k - 1] + f * (i[k] - i[k - 1]); }
      return i[i.length - 1] + (t - o[o.length - 1]);
    }
  }

  // ───── 음 높이 기록 ─────
  class PitchTrack {
    constructor(f0, rms) { this.F0 = f0; this.Rms = rms; }
    get frames() { return this.F0.length; }
    f0At(sample) {
      const F = this.frames, f = sample / HOP; let i = Math.floor(f);
      if (i < 0) i = 0; if (i >= F - 1) return F > 0 ? this.F0[F - 1] : 0;
      const a = this.F0[i], b = this.F0[i + 1];
      if (a > 0 && b > 0) return a + (b - a) * (f - i);
      return (f - i) < 0.5 ? a : b;
    }
  }

  // ───── 음 높이 찾기 (YIN) ─────
  function yin(x, minHz = 65, maxHz = 1000) {
    const b1 = Biquad.lowPass(4000, 0.7), b2 = Biquad.lowPass(4000, 0.7);
    const D = 4, n = Math.floor(x.length / D), ds = new Float32Array(n);
    // 거르면서 1/4로 줄이기
    for (let i = 0, k = 0; i < x.length; i++) { const v = b2.run(b1.run(x[i])); if (i % D === 0 && k < n) ds[k++] = v; }
    const sr = SR / D, W = 256, tMin = Math.max(2, Math.floor(sr / maxHz)), tMax = Math.floor(sr / minHz) + 1;
    const frames = Math.floor(x.length / HOP) + 1;
    const f0 = new Float64Array(frames), rms = new Float64Array(frames), d = new Float64Array(tMax + 2);
    let maxRms = 1e-9;
    for (let fi = 0; fi < frames; fi++) {
      const c = Math.floor(fi * HOP / D), s = c - W / 2; let e = 0, cnt = 0;
      for (let j = Math.max(0, s); j < Math.min(n, s + W); j++) { e += ds[j] * ds[j]; cnt++; }
      rms[fi] = cnt > 0 ? Math.sqrt(e / cnt) : 0; if (rms[fi] > maxRms) maxRms = rms[fi];
    }
    const gate = Math.max(0.004, maxRms * fromDb(-38));
    for (let fi = 0; fi < frames; fi++) {
      if (rms[fi] < gate) continue;
      const c = Math.floor(fi * HOP / D); let s = c - Math.floor((W + tMax) / 2);
      if (s < 0) s = 0; if (s + W + tMax >= n) { s = n - W - tMax - 1; if (s < 0) continue; }
      for (let t = 1; t <= tMax; t++) {
        let sum = 0; for (let j = 0; j < W; j++) { const q = ds[s + j] - ds[s + j + t]; sum += q * q; }
        d[t] = sum;
      }
      let run = 0; d[0] = 1;
      for (let t = 1; t <= tMax; t++) { run += d[t]; d[t] = run > 0 ? d[t] * t / run : 1; }
      let best = -1;
      for (let t = tMin; t < tMax; t++) if (d[t] < 0.15) { while (t + 1 < tMax && d[t + 1] < d[t]) t++; best = t; break; }
      if (best < 0) { let mv = 1; for (let t = tMin; t < tMax; t++) if (d[t] < mv) { mv = d[t]; best = t; } if (mv > 0.3) best = -1; }
      if (best <= 0) continue;
      let tau = best;
      if (best > 1 && best < tMax - 1) { const a = d[best - 1], b = d[best], cc = d[best + 1], den = a - 2 * b + cc; if (Math.abs(den) > 1e-12) tau = best + 0.5 * (a - cc) / den; }
      f0[fi] = sr / tau;
    }
    // 튀는 값 정리
    const g = Float64Array.from(f0);
    for (let i = 1; i < frames - 1; i++) if (f0[i] > 0 && f0[i - 1] === 0 && f0[i + 1] === 0) g[i] = 0;
    const h = Float64Array.from(g);
    for (let i = 0; i < frames; i++) {
      if (g[i] <= 0) continue; const w = [];
      for (let k = Math.max(0, i - 4); k <= Math.min(frames - 1, i + 4); k++) if (g[k] > 0) w.push(g[k]);
      w.sort((a, b) => a - b); const r = g[i] / w[w.length >> 1];
      if (r > 1.8 && r < 2.2) h[i] = g[i] / 2; else if (r > 0.45 && r < 0.56) h[i] = g[i] * 2;
    }
    const o = Float64Array.from(h);
    for (let i = 2; i < frames - 2; i++) {
      if (h[i] <= 0) continue; const w = [];
      for (let k = i - 2; k <= i + 2; k++) if (h[k] > 0) w.push(h[k]);
      if (w.length >= 3) { w.sort((a, b) => a - b); o[i] = w[w.length >> 1]; }
    }
    return new PitchTrack(o, rms);
  }

  // ───── 한 주기마다 표시점 ─────
  function marksOf(x, pt) {
    const marks = [], periods = [], voiced = []; const N = x.length; let t = 0, last = -100000;
    while (t < N) {
      const f = pt.f0At(t);
      if (f > 0) {
        const T = Math.round(SR / f); const a = Math.max(0, t - (T >> 2)), b = Math.min(N - 1, t + (T >> 2)); let m = t, mv = -Infinity;
        for (let i = a; i <= b; i++) if (x[i] > mv) { mv = x[i]; m = i; }
        if (m < last + T / 2) m = last + T;
        if (m >= N) break;
        marks.push(m); periods.push(T); voiced.push(true); last = m; t = m + T;
      } else {
        const T = 220, m = Math.max(t, last + T / 2) | 0; if (m >= N) break;
        marks.push(m); periods.push(T); voiced.push(false); last = m; t = m + T;
      }
    }
    return { marks, periods, voiced };
  }

  /** TD-PSOLA: 음 높이(ratio), 목소리 모양(formant), 길이(map)를 바꿈 */
  function psola(x, pt, ratioAtIn, formant, map, outLen) {
    const { marks, periods, voiced } = marksOf(x, pt);
    const y = new Float32Array(outLen), ws = new Float32Array(outLen);
    if (marks.length === 0) return y;
    let ts = 0, k = 0;
    while (ts < outLen) {
      const ta = map ? map.toIn(ts) : ts;
      while (k + 1 < marks.length && Math.abs(marks[k + 1] - ta) <= Math.abs(marks[k] - ta)) k++;
      const c = marks[k], L = periods[k];
      const r = voiced[k] ? Math.max(0.25, Math.min(4, ratioAtIn(c))) : 1;
      const fr = voiced[k] ? formant : 1;
      const o = Math.round(ts);
      for (let j = -L; j <= L; j++) {
        const oi = o + j; if (oi < 0 || oi >= outLen) continue;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * j / (L + 1));
        y[oi] += w * interp(x, c + j * fr); ws[oi] += w;
      }
      ts += Math.max(16, L / r);
    }
    for (let i = 0; i < outLen; i++) y[i] /= Math.max(ws[i], 0.12);
    return y;
  }

  // ───── 음정 보정 ─────
  function snap(midi, key, scale) {
    let best = Math.round(midi), bd = 99;
    for (let m = Math.floor(midi) - 2; m <= Math.ceil(midi) + 2; m++) {
      const pc = (((m - key) % 12) + 12) % 12; if (scale.indexOf(pc) < 0) continue;
      const dd = Math.abs(m - midi); if (dd < bd) { bd = dd; best = m; }
    }
    return best;
  }

  function tuneShift(pt, o) {
    const F = pt.frames, midi = new Float64Array(F), sh = new Float64Array(F);
    for (let i = 0; i < F; i++) midi[i] = pt.F0[i] > 0 ? midiOf(pt.F0[i]) : 0;
    const center = Float64Array.from(midi);
    if (o.keepVibrato) for (let i = 0; i < F; i++) {
      if (midi[i] === 0) continue; let s = 0, c = 0;
      for (let k = Math.max(0, i - 8); k <= Math.min(F - 1, i + 8); k++) if (midi[k] > 0) { s += midi[k]; c++; }
      center[i] = s / c;
    }
    let cur = -1000;
    for (let i = 0; i < F; i++) {
      if (midi[i] === 0) { cur = -1000; continue; }
      let t = snap(center[i], o.key, o.scale);
      if (cur > -1000 && t !== cur && Math.abs(center[i] - cur) < 0.65) t = cur;
      cur = t; sh[i] = (t - center[i]) * o.strength + (o.cents || 0) / 100;
    }
    if (o.retuneMs > 0) {
      const a = Math.exp(-10 / o.retuneMs); let v = 0, on = false;
      for (let i = 0; i < F; i++) {
        if (midi[i] === 0) { on = false; continue; }
        if (!on) { v = sh[i]; on = true; } else v = a * v + (1 - a) * sh[i];
        sh[i] = v;
      }
    }
    return sh;
  }

  function meanCents(pt, key, scale) {
    let s = 0, c = 0;
    for (let i = 0; i < pt.frames; i++) { if (pt.F0[i] <= 0) continue; const m = midiOf(pt.F0[i]); s += Math.abs(m - snap(m, key, scale)) * 100; c++; }
    return c > 0 ? s / c : 0;
  }

  function tuneOpts(p) { return Object.assign({ key: 0, scale: Major, strength: 0.8, retuneMs: 40, keepVibrato: true, cents: 0 }, p || {}); }

  function pitchCorrect(x, o, info) {
    o = tuneOpts(o); const pt = yin(x), sh = tuneShift(pt, o);
    const y = psola(x, pt, (s) => { const i = Math.min(sh.length - 1, Math.max(0, (s / HOP) | 0)); return Math.pow(2, sh[i] / 12); }, 1, null, x.length);
    if (info) { info.before = meanCents(pt, o.key, o.scale); info.after = meanCents(yin(y), o.key, o.scale); }
    return y;
  }

  function transpose(x, semis, formantSemis = 0) {
    const pt = yin(x), r = Math.pow(2, semis / 12), fr = Math.pow(2, formantSemis / 12);
    return psola(x, pt, () => r, fr, null, x.length);
  }

  // ───── 박자 ─────
  function timeStretch(x, speed) {
    const pt = yin(x), outLen = Math.floor(x.length / speed);
    return psola(x, pt, () => 1, 1, new TimeMap([0, outLen], [0, x.length]), outLen);
  }

  function avgMidi(pt, a, b) {
    let s = 0, c = 0; for (let i = a; i <= b; i++) if (pt.F0[i] > 0) { s += midiOf(pt.F0[i]); c++; }
    return c >= (b - a + 1) * 0.6 ? s / c : 0;
  }

  function onsets(x, pt) {
    pt = pt || yin(x); const F = pt.frames, on = [];
    const dbs = Array.from(pt.Rms, (v) => db(v));
    const sorted = dbs.filter((v) => v > -100).sort((a, b) => a - b);
    const floor = sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(F * 0.1) - 1))] : -60;
    const peak = dbs.length ? Math.max(...dbs) : -60;
    const loud = Math.max(floor + 12, peak - 30); let lastOn = -100;
    for (let i = 3; i < F; i++) {
      let hit = false; const v = pt.F0[i] > 0, wasQuiet = pt.F0[i - 1] <= 0 && pt.F0[i - 2] <= 0;
      if (v && wasQuiet && dbs[i] > loud) hit = true;
      const minPrev = Math.min(dbs[i - 1], dbs[i - 2], dbs[i - 3]);
      if (!hit && dbs[i] - minPrev > 9 && dbs[i] > loud) hit = true;
      if (!hit && v && i > 6 && i + 5 < F) { const a = avgMidi(pt, i - 6, i - 1), b = avgMidi(pt, i, i + 5); if (a > 0 && b > 0 && Math.abs(a - b) > 0.8) hit = true; }
      if (hit && i - lastOn >= 12) { on.push(Math.max(0, i * HOP - HOP)); lastOn = i; }
    }
    return on;
  }

  /** 음 시작점을 박자 칸에 맞추고 사이를 자연스럽게 늘이고 줄임. gridStartSec가 null이면 첫 시작점 기준 */
  function quantize(x, bpm, gridBeats, strength, gridStartSec, res) {
    res = res || {}; res.moved = 0; res.avgBeforeMs = 0; res.avgAfterMs = 0;
    const pt = yin(x), on = onsets(x, pt);
    if (on.length === 0) return clone(x);
    const grid = 60 / bpm * gridBeats * SR, g0 = gridStartSec == null ? on[0] : gridStartSec * SR;
    const ins = [0], outs = [0]; let sb = 0, sa = 0, cnt = 0;
    for (const o of on) {
      const k = Math.round((o - g0) / grid), target = g0 + k * grid, moved = o + (target - o) * strength;
      const di = o - ins[ins.length - 1], dout = moved - outs[outs.length - 1];
      if (dout < 0.03 * SR || di < 0.03 * SR) continue;
      const ratio = dout / di; if (ratio < 0.5 || ratio > 2) continue;
      ins.push(o); outs.push(moved);
      sb += Math.abs(o - target); sa += Math.abs(moved - target); cnt++;
      if (Math.abs(moved - o) > SR * 0.005) res.moved++;
    }
    const shift = outs[outs.length - 1] - ins[ins.length - 1];
    const outLen = Math.max(1, Math.floor(x.length + shift));
    ins.push(x.length); outs.push(outLen);
    res.avgBeforeMs = cnt ? sb / cnt / SR * 1000 : 0; res.avgAfterMs = cnt ? sa / cnt / SR * 1000 : 0;
    return psola(x, pt, () => 1, 1, new TimeMap(outs, ins), outLen);
  }

  function timingError(on, bpm, gridBeats) {
    if (!on.length) return 0; const grid = 60 / bpm * gridBeats * SR, g0 = on[0]; let s = 0;
    for (const o of on) { const k = Math.round((o - g0) / grid); s += Math.abs(o - (g0 + k * grid)); }
    return s / on.length / SR * 1000;
  }

  function nudge(x, ms) {
    const n = Math.round(ms / 1000 * SR), y = new Float32Array(x.length);
    for (let i = 0; i < y.length; i++) { const j = i - n; y[i] = j >= 0 && j < x.length ? x[j] : 0; }
    return y;
  }

  // ───── 음색 ─────
  function runFilters(x, fs) { const y = clone(x); for (const f of fs) for (let i = 0; i < y.length; i++) y[i] = f.run(y[i]); return y; }

  function eq(x, lowCut, lowDb, midDb, highDb, airDb) {
    const fs = [];
    if (lowCut > 20) { fs.push(Biquad.highPass(lowCut, 0.707)); fs.push(Biquad.highPass(lowCut, 0.707)); }
    if (Math.abs(lowDb) > 0.05) fs.push(Biquad.lowShelf(220, lowDb));
    if (Math.abs(midDb) > 0.05) fs.push(Biquad.peak(1500, 0.9, midDb));
    if (Math.abs(highDb) > 0.05) fs.push(Biquad.highShelf(5000, highDb));
    if (Math.abs(airDb) > 0.05) fs.push(Biquad.highShelf(12000, airDb));
    return runFilters(x, fs);
  }

  function compress(x, threshDb, ratio, attackMs = 8, releaseMs = 120, autoMakeup = true) {
    const y = new Float32Array(x.length);
    const aA = Math.exp(-1 / (attackMs * SR / 1000)), aR = Math.exp(-1 / (releaseMs * SR / 1000)); let env = 0, pin = 0, pout = 0;
    for (let i = 0; i < x.length; i++) {
      const a = Math.abs(x[i]); env = a > env ? aA * env + (1 - aA) * a : aR * env + (1 - aR) * a;
      const ed = db(env), gr = ed > threshDb ? (threshDb + (ed - threshDb) / ratio) - ed : 0;
      y[i] = x[i] * fromDb(gr); pin = Math.max(pin, a); pout = Math.max(pout, Math.abs(y[i]));
    }
    if (autoMakeup && pout > 1e-6) { const g = Math.min(4, pin / pout); for (let i = 0; i < y.length; i++) y[i] *= g; }
    return y;
  }

  function deEss(x, amountDb) {
    const hp = Biquad.highPass(5500, 0.707), y = new Float32Array(x.length);
    let env = 0, envAll = 0; const a = Math.exp(-1 / (0.003 * SR)), r = Math.exp(-1 / (0.06 * SR));
    for (let i = 0; i < x.length; i++) {
      const h = Math.abs(hp.run(x[i])), all = Math.abs(x[i]);
      env = h > env ? a * env + (1 - a) * h : r * env + (1 - r) * h;
      envAll = all > envAll ? a * envAll + (1 - a) * all : r * envAll + (1 - r) * all;
      const ratio = env / Math.max(envAll, 1e-6);
      const red = ratio > 0.35 ? Math.min(amountDb, (ratio - 0.35) * amountDb * 3) : 0;
      y[i] = x[i] * fromDb(-red);
    }
    return y;
  }

  function reverb(x, room, damp, mix, tailSec = 0) {
    const n = x.length + Math.floor(tailSec * SR);
    const combL = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], apL = [556, 441, 341, 225];
    const combs = combL.map((l) => new Float32Array(l)), ci = new Int32Array(8), cf = new Float32Array(8);
    const aps = apL.map((l) => new Float32Array(l)), ai = new Int32Array(4);
    const fb = 0.7 + 0.28 * room, d1 = damp * 0.4, d2 = 1 - d1;
    const pre = Math.floor(0.02 * SR), preBuf = new Float32Array(pre); let pi = 0;
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const inp = i < x.length ? x[i] : 0;
      const din = preBuf[pi]; preBuf[pi] = inp * 0.03; pi = (pi + 1) % pre;
      let acc = 0;
      for (let c = 0; c < 8; c++) {
        const buf = combs[c], o = buf[ci[c]]; cf[c] = o * d2 + cf[c] * d1;
        buf[ci[c]] = din + cf[c] * fb; ci[c] = (ci[c] + 1) % buf.length; acc += o;
      }
      for (let a = 0; a < 4; a++) { const buf = aps[a], b = buf[ai[a]], o = -acc + b; buf[ai[a]] = acc + b * 0.5; ai[a] = (ai[a] + 1) % buf.length; acc = o; }
      y[i] = inp * (1 - mix * 0.5) + acc * mix * 3;
    }
    return y;
  }

  function delay(x, ms, feedback, mix) {
    const d = Math.max(1, Math.floor(ms / 1000 * SR)), buf = new Float32Array(d); let p = 0;
    const lp = Biquad.lowPass(5000, 0.7), y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) { const o = buf[p]; buf[p] = lp.run(x[i] + o * feedback); p = (p + 1) % d; y[i] = x[i] + o * mix; }
    return y;
  }

  function peak(x) { let p = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; }
  function normalize(x, peakDb) { const p = peak(x), y = clone(x); if (p < 1e-6) return y; const g = fromDb(peakDb) / p; for (let i = 0; i < y.length; i++) y[i] *= g; return y; }
  function gain(x, d) { const y = clone(x), g = fromDb(d); for (let i = 0; i < y.length; i++) y[i] *= g; return y; }

  function doubler(x, amount) {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      const t = i / SR, d1 = (0.018 + 0.003 * Math.sin(2 * Math.PI * 0.6 * t)) * SR, d2 = (0.027 + 0.004 * Math.sin(2 * Math.PI * 0.45 * t + 1)) * SR;
      y[i] = x[i] + amount * 0.55 * (interp(x, i - d1) + interp(x, i - d2));
    }
    return normalize(y, db(peak(x)));
  }

  function noiseGate(x, threshDb) {
    const y = new Float32Array(x.length); let env = 0, g = 1, hold = 0; const th = fromDb(threshDb);
    const a = Math.exp(-1 / (0.002 * SR)), r = Math.exp(-1 / (0.08 * SR));
    for (let i = 0; i < x.length; i++) {
      const v = Math.abs(x[i]); env = v > env ? a * env + (1 - a) * v : r * env + (1 - r) * v;
      let target;
      if (env > th) { target = 1; hold = Math.floor(0.08 * SR); } else if (hold > 0) { target = 1; hold--; } else target = 0.03;
      g = target > g ? g + (target - g) * 0.01 : g + (target - g) * 0.0006;
      y[i] = x[i] * g;
    }
    return y;
  }

  function fade(x, inSec, outSec) {
    const y = clone(x), a = Math.min(y.length, Math.floor(inSec * SR)), b = Math.min(y.length, Math.floor(outSec * SR));
    for (let i = 0; i < a; i++) y[i] *= i / a;
    for (let i = 0; i < b; i++) y[y.length - 1 - i] *= i / b;
    return y;
  }

  /** 두 소리를 더함 (offset: b를 몇 칸 뒤에 놓을지) */
  function mix(a, ga, b, gb, offset = 0) {
    const n = Math.max(a.length, b ? b.length + offset : 0), y = new Float32Array(n);
    for (let i = 0; i < a.length; i++) y[i] += a[i] * ga;
    if (b) for (let i = 0; i < b.length; i++) { const j = i + offset; if (j >= 0 && j < n) y[j] += b[i] * gb; }
    return y;
  }

  /** 구간에만 적용. keep=true면 길이 그대로(앞뒤 0.2초 여유 + 20ms 섞기), false면 그 구간을 갈아 끼움 */
  function applyRegion(x, s, e, f, keep) {
    if (s <= 0 && e >= x.length) return f(x);
    const m = keep ? Math.floor(SR / 5) : 0, a = Math.max(0, s - m), b = Math.min(x.length, e + m);
    const p = f(x.slice(a, b));
    if (keep) {
      const y = clone(x), fd = Math.floor(SR / 50);
      for (let i = s; i < e; i++) {
        const v = i - a < p.length ? p[i - a] : 0; let w = 1;
        if (s > 0) w = Math.min(w, (i - s) / fd);
        if (e < x.length) w = Math.min(w, (e - 1 - i) / fd);
        w = Math.max(0, Math.min(1, w)); y[i] = x[i] * (1 - w) + v * w;
      }
      return y;
    }
    const r = new Float32Array(x.length - (e - s) + p.length);
    r.set(x.subarray(0, s), 0); r.set(p, s); r.set(x.subarray(e), s + p.length);
    const fd = Math.min(Math.floor(SR / 200), p.length >> 1);
    for (let i = 0; i < fd; i++) { const w = i / fd; if (s > 0) r[s + i] *= w; if (e < x.length) r[s + p.length - 1 - i] *= w; }
    return r;
  }

  // ───── 음색 묶음 (PC판과 같은 값) ─────
  const TonePresets = ['직접 정하기', '자연스럽게 (추천)', '발라드 감성', '밝은 팝', '트로트 맛', '랩 · 힙합 또렷', '라디오 (옛날 소리)', '넓은 공연장'];
  function tonePreset(i) {
    const S = (eqOn, lc, lo, mi, hi, air, comp, cp, de, ds, dbl, dbv, dl, dms, dfb, dmx, rv, room, rmix) =>
      ({ eq: eqOn, lowCut: [0, 80, 120][lc], low: lo, mid: mi, high: hi, air, comp, compAmt: cp, deess: de, deessDb: ds, dbl, dblAmt: dbv, delay: dl, delayMs: dms, delayFb: dfb, delayMix: dmx, rev: rv, room, revMix: rmix });
    switch (i) {
      case 2: return S(true, 1, 2, -1.5, 1.5, 2, true, 40, true, 5, false, 30, true, 420, 25, 12, true, 70, 28);
      case 3: return S(true, 1, -1, 0, 3.5, 3, true, 55, true, 6, true, 25, false, 330, 30, 25, true, 40, 16);
      case 4: return S(true, 1, 0, 2.5, 2, 1, true, 50, true, 4, false, 30, true, 300, 30, 18, true, 55, 22);
      case 5: return S(true, 2, -1, 1, 4, 2, true, 70, true, 6, false, 30, false, 330, 30, 25, true, 25, 8);
      case 6: return S(true, 2, -6, 5, -6, -12, true, 60, false, 5, false, 30, false, 330, 30, 25, true, 20, 8);
      case 7: return S(true, 1, 1, 0, 2, 1.5, true, 40, true, 5, true, 30, true, 380, 35, 15, true, 90, 35);
      default: return S(true, 1, 0, -1, 2, 1.5, true, 45, true, 5, false, 30, false, 330, 30, 25, true, 45, 18);
    }
  }
  function toneChain(x, t) {
    const pk = db(peak(x));
    if (t.eq) x = eq(x, t.lowCut, t.low, t.mid, t.high, t.air);
    if (t.deess && t.deessDb > 0) x = deEss(x, t.deessDb);
    if (t.comp && t.compAmt > 0) { const cp = t.compAmt / 100; x = compress(x, -12 - 18 * cp, 1.5 + 4.5 * cp); }
    if (t.dbl && t.dblAmt > 0) x = doubler(x, t.dblAmt / 100);
    if (t.delay && t.delayMix > 0) x = delay(x, t.delayMs, t.delayFb / 100, t.delayMix / 100);
    if (t.rev && t.revMix > 0) x = reverb(x, t.room / 100, 0.5, t.revMix / 100);
    if (peak(x) > 0.98) x = normalize(x, Math.min(-1, pk));
    return x;
  }

  // ───── 느낌별 음색 (실제 가수 흉내가 아니라 '분위기' 묶음) ─────
  function saturate(x, drive, mixAmt) { // 배음 더하기(진공관·앰프 느낌)
    const g = 1 + drive * 8, n = Math.tanh(g), y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = x[i] * (1 - mixAmt) + (Math.tanh(x[i] * g) / n) * mixAmt;
    return y;
  }
  function vibrato(x, rate, cents) { // 떨림(음 높이를 살짝 흔듦)
    const dep = Math.max(0, cents) * 0.000578 * SR / (2 * Math.PI * rate), base = dep + 2, y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = interp(x, i - base - dep * Math.sin(2 * Math.PI * rate * i / SR));
    return y;
  }
  function breathy(x, level, hpHz) { // 숨 섞인(허스키) 소리: 목소리 크기를 따라가는 바람 소리
    const hp = Biquad.highPass(hpHz, 0.7), lp = Biquad.lowPass(9000, 0.7), y = new Float32Array(x.length);
    let env = 0, s = 12345; const a = Math.exp(-1 / (0.012 * SR));
    for (let i = 0; i < x.length; i++) {
      env = Math.max(Math.abs(x[i]), a * env);
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const w = ((s >>> 0) / 4294967296) * 2 - 1;
      y[i] = x[i] + lp.run(hp.run(w)) * env * level * 3;
    }
    return y;
  }
  function vinyl(x, amt) { // 옛날 레코드: 지글거림 + 바늘 튀는 소리
    const y = clone(x), lp = Biquad.lowPass(5000, 0.7); let s = 777;
    for (let i = 0; i < y.length; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const r = (s >>> 0) / 4294967296;
      y[i] += lp.run(r * 2 - 1) * 0.006 * amt + (r < 0.00012 * amt ? (r * 8000 - 0.5) * 0.25 : 0);
    }
    return y;
  }
  const bandLimit = (x, lo, hi) => runFilters(x, [Biquad.highPass(lo, 0.7), Biquad.highPass(lo, 0.7), Biquad.lowPass(hi, 0.7), Biquad.lowPass(hi, 0.7)]);

  // [이름, 이런 노래에 어울려요, 추천 세기%, 쓰는 효과]
  const Vibes = [
    ['통기타 포크 (허스키·따뜻)', '잔잔한 포크·통기타 노래, 7080 감성, 이야기하듯 부르는 노래', 70, '따뜻한 저음 + 숨 섞인 허스키 + 살짝 배음 + 작은 방 울림'],
    ['맑은 발라드 고음', '고음이 많은 발라드, 드라마 OST, 조용히 시작해 크게 터지는 노래', 70, '맑은 고음 + 공기감 + 톤 살짝 밝게 + 긴 홀 울림'],
    ['트로트 꺾기', '트로트, 세미 트로트, 구성진 옛 가요', 65, '앞으로 나오는 중음 + 떨림 강조 + 짧은 메아리(슬랩백)'],
    ['R&B 부드러움', 'R&B, 밤 분위기 노래, 부드러운 고백 노래', 65, '부드러운 저음 + 고음 공기감 + 겹친 목소리 + 매끈한 울림'],
    ['락 거친 톤', '록, 밴드 음악, 소리 지르는 후렴, 응원가', 60, '앰프처럼 거친 배음 + 강한 중음 + 세게 누른 압축'],
    ['라디오 · 옛날 레코드', '옛날 노래 느낌, 레트로 인트로, 회상 장면', 80, '좁은 라디오 소리 + 레코드 지글거림 + 느린 흔들림'],
    ['속삭임 · 어쿠스틱', '조용한 어쿠스틱, 자장가, 카페 음악, 속삭이듯 부르는 노래', 60, '숨소리 살린 가까운 소리 + 고음 공기감 + 울림 적게'],
    ['몽환 · 꿈결', '몽환적인 인디, 새벽 감성, 잔잔한 엔딩', 65, '겹친 목소리 + 긴 메아리 + 넓은 울림'],
  ];
  /** i번 느낌을 세기(%)만큼 입힌다 */
  function vibe(x, i, amount = 70) {
    const k = Math.max(0, Math.min(1.5, amount / 100)), pk = db(peak(x)); let y = x;
    switch (i) {
      case 0: y = eq(y, 90, 3 * k, -1 * k, -2 * k, -1 * k); y = saturate(y, 0.25 * k, 0.5 * Math.min(1, k)); y = breathy(y, 0.08 * k, 2500); y = compress(y, -18 - 6 * k, 2 + 2 * k); y = reverb(y, 0.45, 0.6, 0.14 * k); break;
      case 1: y = transpose(y, 0, 0.5 * k); y = eq(y, 120, -1 * k, -1.5 * k, 3 * k, 4 * k); y = deEss(y, 5); y = compress(y, -20, 3); y = delay(y, 380, 0.25, 0.1 * k); y = reverb(y, 0.8, 0.4, 0.26 * k); break;
      case 2: y = eq(y, 100, 0, 3.5 * k, 1.5 * k, 0); y = vibrato(y, 5.8, 22 * k); y = saturate(y, 0.15 * k, 0.4); y = compress(y, -20, 3); y = delay(y, 130, 0.2, 0.16 * k); y = reverb(y, 0.55, 0.5, 0.18 * k); break;
      case 3: y = eq(y, 100, 2 * k, -2 * k, -1 * k, 2.5 * k); y = compress(y, -22, 3.5); y = doubler(y, 0.25 * k); y = delay(y, 300, 0.2, 0.1 * k); y = reverb(y, 0.65, 0.5, 0.2 * k); break;
      case 4: y = eq(y, 130, -1 * k, 4 * k, 2 * k, -1 * k); y = saturate(y, 0.7 * k, Math.min(1, 0.75 * k + 0.1)); y = compress(y, -24, 2 + 3 * k); y = reverb(y, 0.35, 0.5, 0.1 * k); break;
      case 5: { const dry = y; let w = bandLimit(y, 320, 3400); w = saturate(w, 0.35, 0.6); w = vibrato(w, 0.6, 10); w = vinyl(w, 1); w = normalize(w, pk); y = mix(dry, Math.max(0, 1 - k), w, Math.min(1, k)); break; }
      case 6: y = eq(y, 120, -2 * k, -1 * k, 2 * k, 3 * k); y = breathy(y, 0.14 * k, 3000); y = compress(y, -26, 2 + 2 * k); y = reverb(y, 0.3, 0.6, 0.08 * k); break;
      default: y = eq(y, 150, -1 * k, -2 * k, -1 * k, 2 * k); y = doubler(y, 0.35 * k); y = delay(y, 420, 0.4, 0.2 * k); y = reverb(y, 0.92, 0.4, 0.35 * k); break;
    }
    return normalize(y, Math.min(-1, pk));
  }

  // ───── 한 번 누르기 도우미 ─────
  /** 앞뒤 조용한 곳 자르기(여유 pad초 남김) */
  function trimSilence(x, pad = 0.15) {
    const F = Math.floor(x.length / HOP), r = new Float32Array(F); let mx = 0;
    for (let f = 0; f < F; f++) { let s = 0; for (let i = f * HOP; i < (f + 1) * HOP; i++) s += x[i] * x[i]; r[f] = Math.sqrt(s / HOP); mx = Math.max(mx, r[f]); }
    const sorted = Array.from(r).sort((p, q) => p - q), noise = sorted[Math.floor(F * 0.1)] || 0, th = Math.max(noise * 4, mx * 0.04, 1e-4);
    let a = 0, b = F - 1; while (a < F && r[a] < th) a++; while (b > a && r[b] < th) b--;
    if (a >= F) return { y: clone(x), start: 0, end: x.length };
    const s = Math.max(0, a * HOP - Math.floor(pad * SR)), e = Math.min(x.length, (b + 1) * HOP + Math.floor(pad * SR));
    return { y: fade(x.slice(s, e), 0.01, 0.03), start: s, end: e };
  }
  /** 숨소리 줄이기: 노래 사이(목소리 없는 곳)의 작은 바람 소리만 낮춤 */
  function breathReduce(x, amountDb = 12, pt) {
    pt = pt || yin(x); const F = pt.frames, vs = [];
    for (let f = 0; f < F; f++) if (pt.F0[f] > 0) vs.push(pt.Rms[f]);
    if (!vs.length) return clone(x);
    vs.sort((p, q) => p - q); const ref = vs[vs.length >> 1] * fromDb(-10), near = 6, g = new Float32Array(F);
    let last = -1e9; const dist = new Int32Array(F);
    for (let f = 0; f < F; f++) { if (pt.F0[f] > 0) last = f; dist[f] = f - last; }
    last = 1e9; for (let f = F - 1; f >= 0; f--) { if (pt.F0[f] > 0) last = f; dist[f] = Math.min(dist[f], last - f); }
    for (let f = 0; f < F; f++) g[f] = pt.F0[f] <= 0 && dist[f] > near && pt.Rms[f] < ref ? fromDb(-amountDb) : 1;
    const y = new Float32Array(x.length); let cur = 1; const sm = Math.exp(-1 / (0.01 * SR));
    for (let i = 0; i < x.length; i++) { const tg = g[Math.min(F - 1, Math.floor(i / HOP))]; cur = sm * cur + (1 - sm) * tg; y[i] = x[i] * cur; }
    return y;
  }

  // ───── 분석 ─────
  const KMaj = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KMin = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b) {
    const ma = a.reduce((s, v) => s + v, 0) / a.length, mb = b.reduce((s, v) => s + v, 0) / b.length; let s = 0, sa = 0, sb = 0;
    for (let i = 0; i < a.length; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
    return sa > 0 && sb > 0 ? s / Math.sqrt(sa * sb) : 0;
  }
  function estimateBpm(on) {
    if (on.length < 4) return 0; let bestBpm = 0, bestScore = -1e9;
    for (let bpm = 60; bpm <= 180; bpm += 0.5) {
      const beat = 60 / bpm * SR / 2; let score = 0;
      for (const o of on) { const ph = (o - on[0]) / beat, d = Math.abs(ph - Math.round(ph)); score += Math.cos(2 * Math.PI * d); }
      score -= Math.abs(bpm - 100) * 0.004 * on.length;
      if (score > bestScore) { bestScore = score; bestBpm = bpm; }
    }
    return bestBpm;
  }
  function analyze(x, pt) {
    pt = pt || yin(x);
    const a = { seconds: x.length / SR, peakDb: db(peak(x)), clips: 0, key: 0, isMinor: false, keyConf: 0, lowMidi: 0, highMidi: 0, bpm: 0, timingMs: 0, onsets: 0 };
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 0.995) a.clips++;
    const hist = new Array(12).fill(0), mids = [], quiet = []; let vs = 0, vc = 0;
    for (let i = 0; i < pt.frames; i++) {
      if (pt.F0[i] > 0) { const m = midiOf(pt.F0[i]); hist[((Math.round(m) % 12) + 12) % 12] += pt.Rms[i]; mids.push(m); vs += pt.Rms[i] ** 2; vc++; }
      else quiet.push(pt.Rms[i]);
    }
    a.voicedRatio = pt.frames ? vc / pt.frames : 0;
    a.voiceDb = vc ? db(Math.sqrt(vs / vc)) : -90;
    quiet.sort((p, q) => p - q); a.noiseDb = quiet.length ? db(quiet[quiet.length >> 1]) : -90;
    let best = -9;
    for (let k = 0; k < 12; k++) for (let mode = 0; mode < 2; mode++) {
      const prof = mode === 0 ? KMaj : KMin, p = []; for (let i = 0; i < 12; i++) p.push(prof[(i - k + 12) % 12]);
      const c = corr(hist, p); if (c > best) { best = c; a.key = k; a.isMinor = mode === 1; }
    }
    a.keyConf = best;
    a.keyText = NoteNames[a.key] + (a.isMinor ? ' 단조(minor)' : ' 장조(major)');
    a.centsOff = meanCents(pt, a.key, a.isMinor ? Minor : Major);
    if (mids.length > 10) { mids.sort((p, q) => p - q); a.lowMidi = mids[Math.floor(mids.length * 0.05)]; a.highMidi = mids[Math.floor(mids.length * 0.95)]; }
    const on = onsets(x, pt); a.onsets = on.length; a.bpm = estimateBpm(on);
    a.timingMs = a.bpm > 0 ? timingError(on, a.bpm, 0.5) : 0;
    return a;
  }

  /** 다른 빠르기 소리를 44100Hz로 바꾸기 */
  function resample(x, fromSr) {
    if (fromSr === SR) return x instanceof Float32Array ? x : Float32Array.from(x);
    const n = Math.floor(x.length * SR / fromSr), y = new Float32Array(n), r = fromSr / SR;
    for (let i = 0; i < n; i++) y[i] = interp(x, i * r);
    return y;
  }

  /** WAV(16비트 모노) 만들기 */
  function wavBytes(x, sr = SR) {
    const n = x.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, x[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Uint8Array(buf);
  }

  /** 예시 노래(시험·연습용): 도레미 멜로디를 일부러 음정(±20~45센트)·박자(±50ms) 틀리게, 떨림 있는 '아~' 소리 */
  function fakeVoice(seconds = 12, seed = 3, bpm = 100) {
    let s = seed >>> 0 || 1; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    const n = Math.floor(seconds * SR), y = new Float32Array(n), truth = new Float64Array(Math.floor(n / HOP) + 1);
    const mel = [60, 62, 64, 65, 67, 65, 64, 62, 60, 64, 67, 72, 71, 69, 67, 65], beat = 60 / bpm; let ph = 0;
    for (let k = 0; ; k++) {
      const t0 = 0.3 + k * beat + (k === 0 ? 0 : (rnd() * 2 - 1) * 0.05), dur = beat * 0.88;
      if (t0 + dur > seconds - 0.1) break;
      const base = mel[k % mel.length] + (rnd() < 0.5 ? -1 : 1) * (0.2 + rnd() * 0.25);
      const a = Math.floor(t0 * SR), b = Math.floor((t0 + dur) * SR);
      for (let i = a; i < b && i < n; i++) {
        const t = (i - a) / SR, vib = t > 0.25 ? 0.25 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, (t - 0.25) * 5) : 0;
        const m = base + vib, f = hzOf(m); ph += 2 * Math.PI * f / SR;
        let v = 0; for (let h = 1; h * f < 5000; h++) v += Math.sin(h * ph) / Math.pow(h, 1.1);
        y[i] = v * Math.min(1, t / 0.03) * Math.min(1, (dur - t) / 0.04) * 0.18;
        if (i % HOP === 0) truth[i / HOP] = m;
      }
    }
    for (const bq of [Biquad.peak(700, 2.5, 12), Biquad.peak(1220, 3, 9), Biquad.peak(2600, 4, 7), Biquad.lowPass(6000, 0.7)]) for (let i = 0; i < n; i++) y[i] = bq.run(y[i]);
    for (let i = 0; i < n; i++) y[i] += (rnd() * 2 - 1) * 0.002;
    const out = normalize(y, -3); out.truth = truth; return out;
  }

  G.Dsp = {
    fakeVoice,
    SR, HOP, NoteNames, NoteShort, Major, Minor, Chromatic, Biquad, TimeMap, PitchTrack,
    midiOf, hzOf, db, fromDb, noteName, interp, yin, psola, snap, tuneShift, tuneOpts, pitchCorrect, transpose, meanCents,
    timeStretch, onsets, quantize, timingError, nudge, eq, compress, deEss, reverb, delay, doubler, noiseGate, peak, normalize, gain, fade, mix,
    applyRegion, TonePresets, tonePreset, toneChain, Vibes, vibe, saturate, vibrato, breathy, trimSilence, breathReduce, analyze, estimateBpm, resample, wavBytes,
  };
})(typeof self !== 'undefined' ? self : globalThis);

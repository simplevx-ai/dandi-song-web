/* 단디 노래만들기 (폰 웹앱) — 화면·녹음·재생·편집 연결 */
(function () {
  'use strict';
  const APP_VERSION = '1.3.3';
  const D = window.Dsp, M = window.Music, SR = D.SR;
  const $ = (id) => document.getElementById(id);
  const qsa = (s, el) => Array.from((el || document).querySelectorAll(s));
  const fmt = (sec) => { sec = Math.max(0, sec); const m = Math.floor(sec / 60), s = sec - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
  const fmtS = (sec) => { const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return m + ':' + (s < 10 ? '0' : '') + s; };
  const store = { get: (k, d) => { try { const v = localStorage.getItem('dsong.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('dsong.' + k, JSON.stringify(v)); } catch (e) { /* 꽉 참 */ } } };

  // ───────── 상태 ─────────
  let vocal = new Float32Array(0), pitchMidi = null, ana = null;
  let sel = null, cursor = 0, view = { start: 0, len: 0 };
  const undo = [], redo = []; const UNDO_MAX = 8;
  let song = null, songAudio = null; // { back, guide, mix }
  let recWithBacking = false, lyricSeed = 1, songSeed = 1, ver = 0;

  // ───────── 알림·바쁨 표시 ─────────
  let toastT = 0;
  function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
  function busy(on, text) { $('busy').hidden = !on; if (text) $('busyText').textContent = text; }

  // ───────── 뒤쪽 일꾼(무거운 계산) ─────────
  let worker = null, wid = 0; const pend = {};
  function getWorker() {
    if (worker) return worker;
    worker = new Worker('worker.js');
    worker.onmessage = (e) => {
      const m = e.data, p = pend[m.id]; if (!p) return;
      if (m.progress !== undefined) { if (m.progress) $('busyText').textContent = '⏳ ' + m.progress + '…'; return; }
      delete pend[m.id]; m.ok ? p.res(m.r) : p.rej(new Error(m.err));
    };
    worker.onerror = (e) => { Object.values(pend).forEach((p) => p.rej(new Error(!e.message || /importScripts|NetworkError|SyntaxError/.test(e.message) ? '계산 프로그램을 받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요' : e.message))); for (const k in pend) delete pend[k]; worker = null; };
    return worker;
  }
  async function work(op, a, label) {
    busy(true, '⏳ ' + (label || '처리 중') + '…');
    try { return await new Promise((res, rej) => { const id = ++wid; pend[id] = { res, rej }; getWorker().postMessage({ id, op, a }); }); }
    finally { busy(false); }
  }

  // ───────── 소리 재생 ─────────
  let ctx = null;
  function ac() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function toBuffer(x) { const c = ac(), b = c.createBuffer(1, Math.max(1, x.length), SR); b.copyToChannel ? b.copyToChannel(x, 0) : b.getChannelData(0).set(x); return b; }
  let playing = null; // { srcs, t0, from, to, kind }
  function stopPlay() {
    if (!rec) { karaokeStop(); liveGains = null; }
    if (!playing) return; for (const s of playing.srcs) { try { s.onended = null; s.stop(); } catch (e) { /* 이미 끝남 */ } }
    playing = null; $('btnPlay').textContent = '▶ 듣기'; drawWave();
  }
  // 같이 틀 소리: 반주·AI 가이드·멜로디·박자 (녹음 중에도 켜고 끔)
  const PART = { back: ['recBack', 0.75], sing: ['recGuide', 1.0], mel: ['recMel', 0.6], click: ['recClick', 0.6] };
  function partBuf(k) {
    if (k === 'click') return backingFor('click');
    if (!songAudio) return null; return k === 'back' ? songAudio.back : k === 'sing' ? songAudio.sing : songAudio.guide;
  }
  function partGain(k, force) { const on = force && force[k] != null ? force[k] : $(PART[k][0]).checked; return on ? PART[k][1] * (k === 'sing' ? val('recGuideVol') / 70 : 1) : 0; }
  let liveGains = null, liveForce = null;
  function startParts(c, t0, fromSec, durSec, force) {
    const srcs = [], gains = {};
    for (const k of Object.keys(PART)) {
      const b = partBuf(k); if (!b || fromSec * SR >= b.length) continue; // 꺼진 것도 만들어 둬야 중간에 켤 수 있음
      if (k === 'click' && !song && !(force ? force.click : $('recClick').checked)) continue;
      const g = c.createGain(); g.gain.value = partGain(k, force); const src = c.createBufferSource(); src.buffer = toBuffer(b); src.connect(g); g.connect(c.destination);
      if (durSec != null) src.start(t0, fromSec, durSec); else src.start(t0, fromSec);
      srcs.push(src); gains[k] = g;
    }
    liveGains = gains; liveForce = force || null; return srcs;
  }
  function refreshGains() { if (!liveGains) return; for (const k in liveGains) liveGains[k].gain.value = partGain(k, liveForce); }

  function playVocal() {
    if (!vocal.length) { toast('먼저 녹음하거나 파일을 여세요'); return; }
    stopPlay(); const c = ac();
    const from = sel ? sel.s : (cursor >= vocal.length - SR * 0.05 ? 0 : cursor), to = sel ? sel.e : vocal.length;
    const t0 = c.currentTime + 0.05, srcs = [];
    const s = c.createBufferSource(); s.buffer = toBuffer(vocal); s.connect(c.destination); s.start(t0, from / SR, (to - from) / SR); srcs.push(s);
    if ($('chkWithBack').checked) {
      if (!songAudio) toast('반주가 없어요. [🎹 작곡]에서 먼저 만드세요');
      else srcs.push(...startParts(c, t0, from / SR, (to - from) / SR));
    }
    if (recWithBacking && song) karaokeStart(c, t0, from / SR);
    s.onended = () => { if (playing && playing.srcs[0] === s) { cursor = sel ? sel.s : 0; stopPlay(); } };
    playing = { srcs, t0, from, to, kind: 'vocal' }; $('btnPlay').textContent = '⏸ 듣는 중'; anim();
  }
  function playRaw(x, kind) {
    stopPlay(); if (!x || !x.length) return; const c = ac();
    const s = c.createBufferSource(); s.buffer = toBuffer(x); s.connect(c.destination); s.start(c.currentTime + 0.05);
    s.onended = () => { if (playing && playing.srcs[0] === s) stopPlay(); };
    playing = { srcs: [s], t0: c.currentTime + 0.05, from: 0, to: x.length, kind };
  }
  function playPos() { if (!playing || !ctx) return -1; return playing.from + Math.max(0, ctx.currentTime - playing.t0) * SR; }
  function anim() { if (!playing || playing.kind !== 'vocal') return; drawWave(); requestAnimationFrame(anim); }

  function backingFor(kind) {
    if (kind === 'click') { const bpm = song ? song.bpm : (+$('qBpm').value || 100); return clickTrack(bpm); }
    if (!songAudio) return null;
    return kind === 'guide' ? songAudio.guide : kind === 'back' ? songAudio.back : songAudio.mix;
  }
  let clickCache = null;
  function clickTrack(bpm) { if (clickCache && clickCache.bpm === bpm) return clickCache.y; const y = M.metronome(bpm, Math.ceil(150 / (240 / bpm))); clickCache = { bpm, y }; return y; }

  // ───────── 파형 그리기 ─────────
  const cv = $('wave'); let base = null, baseKey = '';
  function viewFix() {
    const n = vocal.length; if (!n) { view = { start: 0, len: 0 }; return; }
    if (view.len <= 0 || view.len > n) view.len = n;
    view.len = Math.max(Math.min(n, SR * 0.5), view.len); view.start = Math.max(0, Math.min(n - view.len, view.start));
    const sc = $('waveScroll'); sc.hidden = view.len >= n; if (!sc.hidden) sc.value = Math.round(view.start / (n - view.len) * 1000);
  }
  function midiRange() {
    if (ana && ana.lowMidi > 0) return [Math.floor(ana.lowMidi) - 3, Math.ceil(ana.highMidi) + 3];
    if (pitchMidi) { let lo = 200, hi = 0; for (const m of pitchMidi) if (m > 0) { lo = Math.min(lo, m); hi = Math.max(hi, m); } if (hi > 0) return [Math.floor(lo) - 3, Math.ceil(hi) + 3]; }
    return [45, 80];
  }
  function drawBase(W, H) {
    const key = [ver, view.start, view.len, W, H, !!pitchMidi, $('chkPitch').checked, song ? song.bpm : 0].join('|');
    if (base && baseKey === key) return; baseKey = key;
    base = base || document.createElement('canvas'); base.width = W; base.height = H; const g = base.getContext('2d');
    g.fillStyle = '#0f1b31'; g.fillRect(0, 0, W, H);
    if (!vocal.length) { g.fillStyle = '#7f8fa8'; g.font = `${14 * devicePixelRatio}px sans-serif`; g.textAlign = 'center'; g.fillText('녹음하면 여기에 소리 모양이 나와요', W / 2, H / 2); return; }
    const spp = view.len / W, mid = H / 2;
    // 박자 눈금(반주 있을 때)
    if (song) { const beat = 60 / song.bpm * SR; g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 1; for (let b = Math.ceil(view.start / beat); b * beat < view.start + view.len; b++) { const x = (b * beat - view.start) / spp; g.strokeStyle = b % 4 === 0 ? 'rgba(100,226,200,.22)' : 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } }
    g.fillStyle = '#4fb8a5';
    for (let x = 0; x < W; x++) {
      const a = Math.floor(view.start + x * spp), b = Math.min(vocal.length, Math.floor(view.start + (x + 1) * spp) + 1); let mn = 0, mx = 0;
      const step = Math.max(1, ((b - a) / 200) | 0);
      for (let i = a; i < b; i += step) { const v = vocal[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      g.fillRect(x, mid - mx * mid * 0.95, 1, Math.max(1, (mx - mn) * mid * 0.95));
    }
    if (pitchMidi && $('chkPitch').checked) {
      const [lo, hi] = midiRange(), yOf = (m) => H - 6 - (m - lo) / (hi - lo) * (H - 12);
      g.font = `${10 * devicePixelRatio}px sans-serif`; g.textAlign = 'left';
      for (let m = Math.ceil(lo); m <= hi; m++) { const pc = ((m % 12) + 12) % 12; if (pc !== 0 && pc !== 7) continue; const y = yOf(m); g.strokeStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillStyle = 'rgba(255,255,255,.45)'; g.fillText(D.noteName(m), 3, y - 2); }
      g.strokeStyle = '#ffd23f'; g.lineWidth = 2 * devicePixelRatio; g.beginPath(); let on = false;
      for (let x = 0; x < W; x += 1) {
        const fr = Math.floor((view.start + x * spp) / D.HOP), m = fr < pitchMidi.length ? pitchMidi[fr] : 0;
        if (m > 0) { const y = yOf(m); on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; } else on = false;
      }
      g.stroke();
    }
  }
  function drawWave() {
    const dpr = window.devicePixelRatio || 1, W = Math.max(50, Math.round(cv.clientWidth * dpr)), H = Math.round(150 * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    viewFix(); drawBase(W, H); const g = cv.getContext('2d'); g.drawImage(base, 0, 0);
    if (!vocal.length) return;
    const spp = view.len / W, xOf = (s) => (s - view.start) / spp;
    if (sel) { g.fillStyle = 'rgba(100,226,200,.22)'; const a = xOf(sel.s), b = xOf(sel.e); g.fillRect(a, 0, b - a, H); g.fillStyle = '#64e2c8'; g.fillRect(a, 0, 2 * dpr, H); g.fillRect(b - 2 * dpr, 0, 2 * dpr, H); }
    const p = playing && playing.kind === 'vocal' ? playPos() : cursor;
    g.fillStyle = playing ? '#ff6b5e' : 'rgba(255,255,255,.7)'; g.fillRect(xOf(p), 0, 2 * dpr, H);
  }
  function updateInfo() {
    $('waveInfo').textContent = vocal.length ? `${fmt(vocal.length / SR)} · ${ana ? ana.keyText.replace(/\(.*?\)/g, '') : '분석 전'}` : '아직 녹음이 없어요';
    const t = sel ? `고른 구간 ${fmt(sel.s / SR)} ~ ${fmt(sel.e / SR)} (${(Math.round((sel.e - sel.s) / SR * 10) / 10)}초)` : '전체';
    $('selInfo').innerHTML = sel ? `<b>${t}</b>에만 적용돼요. [고른 것 풀기]를 누르면 전체에 적용.` : '손가락으로 끌어서 고칠 구간을 고르세요. 고르지 않으면 <b>전체</b>에 적용돼요.';
    $('edTarget').textContent = '적용 범위: ' + t;
    $('btnUndo').disabled = !undo.length; $('btnRedo').disabled = !redo.length;
  }

  // 손가락으로 구간 고르기
  let drag = null;
  cv.addEventListener('pointerdown', (e) => {
    if (!vocal.length) return; cv.setPointerCapture(e.pointerId);
    const r = cv.getBoundingClientRect(); drag = { x0: e.clientX, s0: view.start + (e.clientX - r.left) / r.width * view.len, moved: false };
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return; const r = cv.getBoundingClientRect();
    if (Math.abs(e.clientX - drag.x0) > 8) drag.moved = true; if (!drag.moved) return;
    const s1 = view.start + (Math.max(r.left, Math.min(r.right, e.clientX)) - r.left) / r.width * view.len;
    const a = Math.max(0, Math.min(drag.s0, s1)) | 0, b = Math.min(vocal.length, Math.max(drag.s0, s1)) | 0;
    sel = b - a > SR * 0.05 ? { s: a, e: b } : null; drawWave(); updateInfo();
  });
  const endDrag = () => {
    if (!drag) return;
    if (!drag.moved) { cursor = Math.max(0, Math.min(vocal.length, drag.s0 | 0)); if (sel && (cursor < sel.s || cursor > sel.e)) sel = null; if (playing) playVocal(); }
    drag = null; drawWave(); updateInfo();
  };
  cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
  $('waveScroll').addEventListener('input', (e) => { view.start = (vocal.length - view.len) * e.target.value / 1000; drawWave(); });
  function zoom(f) { if (!vocal.length) return; const c = sel ? (sel.s + sel.e) / 2 : playing ? playPos() : cursor || view.start + view.len / 2; view.len = Math.min(vocal.length, view.len * f); view.start = c - view.len / 2; drawWave(); }
  $('btnZoomIn').onclick = () => zoom(0.5); $('btnZoomOut').onclick = () => zoom(2);
  window.addEventListener('resize', () => drawWave());
  $('chkPitch').onchange = () => drawWave();

  // ───────── 목소리 바꾸기·되돌리기 ─────────
  function setVocal(y, keepView) {
    vocal = y; ver++; pitchMidi = null; ana = null; if (!keepView) { view = { start: 0, len: y.length }; sel = null; cursor = 0; }
    if (sel && sel.e > y.length) sel = null; cursor = Math.min(cursor, y.length); drawWave(); updateInfo();
  }
  // 긴 노래(3~5분)는 되돌리기가 폰 메모리를 많이 써서 합쳐 약 160MB(4천만 칸) 안에서만 남김
  function pushUndo() { undo.push(vocal); redo.length = 0; while (undo.length > UNDO_MAX || (undo.length > 2 && undo.reduce((a, u) => a + u.length, 0) > 40e6)) undo.shift(); }
  $('btnUndo').onclick = () => { if (!undo.length) return; stopPlay(); redo.push(vocal); setVocal(undo.pop(), true); toast('↶ 되돌렸어요'); };
  $('btnRedo').onclick = () => { if (!redo.length) return; stopPlay(); undo.push(vocal); setVocal(redo.pop(), true); toast('↷ 다시 했어요'); };

  // ───────── 편집 실행 ─────────
  async function doEdit(name, steps, opt = {}) {
    if (!vocal.length) { toast('먼저 녹음하거나 파일을 여세요'); return null; }
    if (opt.needSel && !sel) { toast('파형에서 손가락으로 끌어 구간을 먼저 고르세요'); return null; }
    stopPlay();
    const whole = opt.whole || !sel, s = whole ? 0 : sel.s, e = whole ? vocal.length : sel.e;
    try {
      const r = await work('edit', { x: vocal, s, e, keep: opt.keep !== false, keepOnly: !!opt.keepOnly, steps }, name);
      pushUndo(); const newLen = r.y.length;
      if (!whole && opt.keep === false && !opt.keepOnly) sel = { s, e: Math.min(newLen, s + (e - s) + (newLen - vocal.length)) };
      if (opt.keepOnly || (sel && sel.e - sel.s < SR * 0.05)) sel = null;
      setVocal(r.y, true);
      if (sel && opt.keep === false) { if (sel.e <= sel.s) sel = null; updateInfo(); drawWave(); }
      toast('✔ ' + name + (r.info && r.info.before != null ? ` · 음정 어긋남 ${r.info.before.toFixed(0)} → ${r.info.after.toFixed(0)}센트` : r.info && r.info.avgBeforeMs != null && r.info.moved != null ? ` · 박자 어긋남 ${r.info.avgBeforeMs.toFixed(0)} → ${r.info.avgAfterMs.toFixed(0)}ms` : '') + ' (마음에 안 들면 ↶)', 4000);
      return r;
    } catch (err) { toast('⚠ ' + name + ' 실패: ' + err.message, 5000); return null; }
  }

  const val = (id) => +$(id).value;
  const tuneStep = (o) => ({ op: 'tune', label: '음정 고치는 중', o: Object.assign({ key: val('tuKey'), scaleName: $('tuScale').value, strength: val('tuStr') / 100, retuneMs: val('tuSpd'), keepVibrato: $('tuVib').checked, cents: val('tuCents') }, o || {}) });
  function toneFromControls() {
    return { eq: $('tEq').checked, lowCut: val('tLowCut'), low: val('tLow'), mid: val('tMid'), high: val('tHigh'), air: val('tAir'), comp: $('tComp').checked, compAmt: val('tCompAmt'), deess: $('tDe').checked, deessDb: val('tDeDb'), dbl: $('tDbl').checked, dblAmt: val('tDblAmt'), delay: $('tDelay').checked, delayMs: val('tDelayMs'), delayFb: val('tDelayFb'), delayMix: val('tDelayMix'), rev: $('tRev').checked, room: val('tRoom'), revMix: val('tRevMix') };
  }
  function setTonePreset(i) {
    if (i <= 0) return; const t = D.tonePreset(i);
    $('tEq').checked = t.eq; $('tLowCut').value = String(t.lowCut); $('tLow').value = t.low; $('tMid').value = t.mid; $('tHigh').value = t.high; $('tAir').value = t.air;
    $('tComp').checked = t.comp; $('tCompAmt').value = t.compAmt; $('tDe').checked = t.deess; $('tDeDb').value = t.deessDb; $('tDbl').checked = t.dbl; $('tDblAmt').value = t.dblAmt;
    $('tDelay').checked = t.delay; $('tDelayMs').value = t.delayMs; $('tDelayFb').value = t.delayFb; $('tDelayMix').value = t.delayMix; $('tRev').checked = t.rev; $('tRoom').value = t.room; $('tRevMix').value = t.revMix;
    $('tonePreset').value = String(i); refreshOutputs();
  }
  const gateDb = () => (ana ? Math.min(-40, Math.max(-70, ana.noiseDb + 8)) : val('cGate'));
  const songMode = () => recWithBacking && !!song;

  const Packs = [
    ['자연스럽게 다듬기 (추천)', '잡음 줄이기 → 음정 보정(70%, 40ms, 떨림 살림) → 자연스러운 음색 → 크기 맞추기. 처음이면 이걸로.'],
    ['발라드 감성', '음정 보정(65%, 70ms, 떨림 살림) → 따뜻한 저음 + 넉넉한 울림 → 크기 맞추기.'],
    ['오토튠 효과 (로봇)', '음정 보정 100%, 바뀌는 빠르기 0 → 요즘 힙합·댄스의 \'띠링\' 하는 기계 목소리.'],
    ['트로트 꺾기 살리기', '음정 보정 약하게(45%, 90ms)라 꺾는 맛은 살리고, 중음을 살짝 올려 앞으로 나오게.'],
    ['랩 · 힙합 또렷', '박자 맞추기(16분음표 55%) → 고음 또렷 + 소리 고르게 강하게 → 울림 조금.'],
    ['두껍고 웅장한 후렴', '후렴 구간을 골라 쓰세요: 음정 보정 → 더블링 → 큰 울림.'],
  ];
  function packSteps(i) {
    const gate = { op: 'gate', db: gateDb(), label: '잡음 줄이는 중' }, norm = { op: 'normalize', db: -1, label: '크기 맞추는 중' };
    const tone = (p) => { setTonePreset(p); return { op: 'tone', t: D.tonePreset(p), label: '음색 입히는 중' }; };
    switch (i) {
      case 0: return [gate, tuneStep({ strength: 0.7, retuneMs: 40, keepVibrato: true }), tone(1), norm];
      case 1: return [gate, tuneStep({ strength: 0.65, retuneMs: 70, keepVibrato: true }), tone(2), norm];
      case 2: return [tuneStep({ strength: 1, retuneMs: 0, keepVibrato: false }), tone(3), norm];
      case 3: return [gate, tuneStep({ strength: 0.45, retuneMs: 90, keepVibrato: true }), tone(4), norm];
      case 4: return [gate, { op: 'quantize', bpm: val('qBpm') || 100, grid: 0.25, strength: 0.55, start: songMode() ? -(sel ? sel.s : 0) / SR : null, label: '박자 맞추는 중' }, tone(5), norm];
      default: return [tuneStep({ strength: 0.75, retuneMs: 35 }), tone(7), norm];
    }
  }

  async function act(name) {
    lastWasVibe = false;
    switch (name) {
      case 'tune': return doEdit('음정 보정', [tuneStep()]);
      case 'transpose': { const se = val('trSemi'), fo = val('trForm'); if (!se && !fo) return toast('키 바꾸기나 목소리 톤을 0이 아닌 값으로 옮기세요'); return doEdit(`키 ${se > 0 ? '+' : ''}${se} · 톤 ${fo > 0 ? '+' : ''}${fo}`, [{ op: 'transpose', semis: se, formant: fo, label: '키 바꾸는 중' }]); }
      case 'quantize': { const bpm = val('qBpm'); if (!(bpm >= 40 && bpm <= 220)) return toast('빠르기(BPM)를 40~220 사이로 넣으세요'); const start = $('qStart').value === 'song' ? -(sel ? sel.s : 0) / SR : null; return doEdit('박자 맞추기', [{ op: 'quantize', bpm, grid: +$('qGrid').value, strength: val('qStr') / 100, start, label: '박자 맞추는 중' }], { keep: false }); }
      case 'speed': { const sp = val('spd'); if (sp === 100) return toast('속도를 100%가 아닌 값으로 옮기세요'); return doEdit(`속도 ${sp}%`, [{ op: 'speed', speed: sp / 100, label: '속도 바꾸는 중' }], { keep: false }); }
      case 'nudge': { const ms = val('nudge'); if (!ms) return toast('밀 시간을 0이 아닌 값으로 옮기세요'); return doEdit(`${ms > 0 ? '+' : ''}${ms}ms 밀기`, [{ op: 'nudge', ms }], { whole: true }); }
      case 'tone': return doEdit('음색', [{ op: 'tone', t: toneFromControls(), label: '음색 입히는 중' }]);
      case 'gate': return doEdit('잡음 줄이기', [{ op: 'gate', db: val('cGate') }]);
      case 'normalize': return doEdit('크기 맞추기', [{ op: 'normalize', db: -1 }]);
      case 'gain': return doEdit(`소리 ${val('cGain') > 0 ? '+' : ''}${val('cGain')}dB`, [{ op: 'gain', db: val('cGain') }]);
      case 'fade': return doEdit('페이드 인·아웃', [{ op: 'fade', inS: val('cFade'), outS: val('cFade') }]);
      case 'cut': return doEdit('잘라내기', [{ op: 'cut' }], { needSel: true, keep: false });
      case 'keeponly': return doEdit('이 구간만 남기기', [], { needSel: true, keepOnly: true });
      case 'silence': return doEdit('소리 없애기', [{ op: 'silence' }], { needSel: true });
      case 'pack': { const i = +$('packSel').value; if (!ana && vocal.length) await analyzeNow(false); return doEdit(Packs[i][0], packSteps(i), { keep: i !== 4 }); }
    }
  }
  qsa('[data-act]').forEach((b) => { b.onclick = () => act(b.dataset.act); });

  // ───────── 분석·추천 ─────────
  async function analyzeNow(show) {
    if (!vocal.length) { if (show) toast('먼저 녹음하거나 파일을 여세요'); return; }
    try { const r = await work('analyze', { x: vocal }, '노래 살펴보는 중'); ana = r.an; pitchMidi = r.midi; drawWave(); updateInfo(); showAdvice(true); }
    catch (err) { toast('⚠ 분석 실패: ' + err.message, 5000); }
  }
  function showAdvice(fill) {
    const a = ana; if (!a) return; const L = [];
    L.push(`■ 내 노래 살펴보기 (${a.seconds.toFixed(1)}초)`);
    if (a.voicedRatio < 0.05) { L.push('노래 소리를 거의 못 찾았어요. 마이크가 막히지 않았는지, 소리가 너무 작지 않은지 확인하세요.'); $('advice').textContent = L.join('\n'); return; }
    L.push(`🎵 키: ${a.keyText} (확실도 ${Math.round(Math.max(0, a.keyConf) * 100)}%)`);
    L.push(`🎤 음역: ${D.noteName(a.lowMidi)} ~ ${D.noteName(a.highMidi)}`);
    const acc = a.centsOff < 12 ? '아주 정확해요 👍' : a.centsOff < 22 ? '조금 흔들려요' : a.centsOff < 35 ? '꽤 흔들려요' : '많이 흔들려요';
    L.push(`🎯 음정: 평균 ${a.centsOff.toFixed(0)}센트 어긋남 → ${acc}  (반음 = 100센트)`);
    if (a.bpm > 0) L.push(`🥁 빠르기 짐작: 약 ${a.bpm.toFixed(0)} BPM, 박자 어긋남 평균 ${a.timingMs.toFixed(0)}ms`);
    L.push(`🔊 크기: 가장 큰 소리 ${a.peakDb.toFixed(1)}dB, 노래 평균 ${a.voiceDb.toFixed(0)}dB, 잡음 ${a.noiseDb.toFixed(0)}dB`);
    if (a.clips > 20) L.push(`⚠ 소리가 찢어진 곳이 ${a.clips}군데 있어요. 폰을 입에서 조금 떨어뜨리고 다시 녹음하는 게 가장 좋아요.`);
    L.push('', '■ 추천 (편집 칸에 미리 넣어 두었어요)');
    const strength = a.centsOff < 12 ? 40 : a.centsOff < 22 ? 60 : a.centsOff < 35 ? 75 : 85, speed = a.centsOff < 22 ? 60 : 40;
    L.push(`① 음정 보정: 세기 ${strength}%, 바뀌는 빠르기 ${speed}ms, 떨림 살리기 켬`);
    const sm = songMode(), bpm = sm ? song.bpm : a.bpm;
    if (bpm > 0) L.push(sm ? `② 박자: 반주 빠르기 ${bpm.toFixed(0)} BPM에 맞추기, 세기 60%` : `② 박자: ${bpm.toFixed(0)} BPM으로 짐작돼요. 반주 없이 불렀다면 박자 맞추기는 꼭 안 해도 돼요.` + (a.timingMs > 45 ? ' (박자가 조금 흔들림 → 세기 50% 추천)' : ''));
    const gate = Math.min(-40, Math.max(-70, a.noiseDb + 8));
    if (a.noiseDb > -55) L.push(`④ 잡음 줄이기: ${gate.toFixed(0)}dB (배경 잡음이 조금 있어요)`);
    if (a.peakDb < -10) L.push('④ 소리가 작아요 → 크기 맞추기');
    const g = song ? song.genre : '', preset = g === '발라드' ? 2 : g === '댄스팝' ? 3 : g === '트로트' ? 4 : g === '힙합' ? 5 : 1;
    L.push(`③ 음색: '${D.TonePresets[preset]}'`);
    L.push('', '→ [✨ 추천대로 한 번에 다듬기]를 누르면 위 순서대로 해요.', '→ 다시 녹음하는 게 나은 경우: 찢어진 소리, 너무 작은 소리, 큰 잡음.');
    $('advice').textContent = L.join('\n');
    if (fill) {
      $('tuStr').value = strength; $('tuSpd').value = speed; $('tuVib').checked = true; $('tuKey').value = String(a.key); $('tuScale').value = a.isMinor ? 'minor' : 'major';
      if (bpm >= 40) $('qBpm').value = Math.round(Math.min(220, bpm)); $('qStart').value = sm ? 'song' : 'auto';
      $('cGate').value = Math.round(gate); if (a.timingMs > 45) $('qStr').value = 50;
      setTonePreset(preset); refreshOutputs(); $('cUseRange').disabled = false;
    }
  }
  $('btnAnalyze').onclick = () => analyzeNow(true);
  $('btnAuto').onclick = async () => {
    if (!vocal.length) return toast('먼저 녹음하거나 파일을 여세요');
    await analyzeNow(true); if (!ana || ana.voicedRatio < 0.05) return;
    const steps = []; if (ana.noiseDb > -55) steps.push({ op: 'gate', db: val('cGate'), label: '잡음 줄이는 중' });
    steps.push(tuneStep(), { op: 'tone', t: toneFromControls(), label: '음색 입히는 중' }, { op: 'normalize', db: -1, label: '크기 맞추는 중' });
    await doEdit('추천대로 다듬기', steps);
  };

  // ───────── 녹음 ─────────
  let rec = null, recWait = false;
  // 마이크가 열리기 전에 또 누르면 녹음이 두 개 겹쳐 하나가 안 꺼지므로 막는다
  async function startRec() { if (rec || recWait) return; recWait = true; try { await openRec(); } finally { recWait = false; } }
  async function openRec() {
    const want = $('recBack').checked || $('recGuide').checked || $('recMel').checked || $('recClick').checked;
    if (want && song && $('recGuide').checked && !songAudio.sing) {
      if (isAce()) toast('🎤 AI 가수 노래가 아직 없어요 → 이번엔 가이드 없이 녹음해요. [🎤 AI 가수가 먼저 불러 주기]로 먼저 받아 두세요', 5000);
      else { try { await ensureSing(); } catch (e) { toast('⚠ AI 가이드를 못 만들었어요: ' + e.message); } }
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { micHelp('nosupport'); return; }
    stopPlay(); const c = ac(); let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }); }
    catch (err) { micHelp(err && err.name); return; }
    const src = c.createMediaStreamSource(stream), proc = c.createScriptProcessor(4096, 1, 1), mute = c.createGain(); mute.gain.value = 0;
    const chunks = []; let firstT = null, total = 0;
    proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0); if (firstT === null) firstT = c.currentTime - d.length / c.sampleRate;
      chunks.push(new Float32Array(d)); total += d.length;
      let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] * d[i]; const dbv = 10 * Math.log10(s / (d.length / 4) + 1e-12);
      $('meter').style.width = Math.max(0, Math.min(100, (dbv + 55) / 55 * 100)) + '%';
      $('recTime').textContent = fmtS(total / c.sampleRate);
      if (total / c.sampleRate > 600) stopRec();
    };
    src.connect(proc); proc.connect(mute); mute.connect(c.destination);
    let backStart = 0, bsrcs = [];
    if (want) {
      if (!songAudio && !$('recClick').checked) toast('반주가 없어서 목소리만 녹음해요. [🎹 작곡]에서 반주를 먼저 만드세요', 4000);
      backStart = c.currentTime + 0.25; bsrcs = startParts(c, backStart, 0, null);
      if (bsrcs.length && song) karaokeStart(c, backStart, 0);
    }
    const bsrc = bsrcs.length ? bsrcs : null;
    let lock = null; try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (e) { /* 화면 켜짐 유지 못 해도 녹음은 됨 */ }
    rec = { stream, src, proc, mute, chunks, get firstT() { return firstT; }, get total() { return total; }, bk: !!bsrc, backStart, bsrc, lock, sr: c.sampleRate };
    if (bsrc && song) $('lyrBox').classList.add('big');
    $('btnRec').classList.add('on'); $('recHint').textContent = bsrc ? '● 녹음 중 — 반주에 맞춰 부르세요. 다 부르면 다시 누르세요.' : '● 녹음 중… 다 부르면 빨간 버튼을 다시 누르세요.';
  }
  function stopRec() {
    if (!rec) return; const r = rec; rec = null; const c = ac();
    try { r.proc.disconnect(); r.src.disconnect(); r.mute.disconnect(); } catch (e) { /* 무시 */ }
    r.stream.getTracks().forEach((t) => t.stop()); if (r.bsrc) for (const b of r.bsrc) { try { b.stop(); } catch (e) { /* 무시 */ } }
    karaokeStop(); liveGains = null; $('lyrBox').classList.remove('big');
    if (r.lock) r.lock.release().catch(() => {});
    $('btnRec').classList.remove('on'); $('meter').style.width = '0%';
    let x = new Float32Array(r.total); let o = 0; for (const ch of r.chunks) { x.set(ch, o); o += ch.length; }
    if (r.bk && r.firstT != null) {
      // 반주 시작 시점에 맞춰 앞부분 자르기(스피커·이어폰 지연 포함)
      const lat = (c.outputLatency || 0) + (c.baseLatency || 0);
      const drop = Math.round((r.backStart + lat - r.firstT) * r.sr);
      if (drop > 0 && drop < x.length) x = x.slice(drop); else if (drop < 0) { const y = new Float32Array(x.length - drop); y.set(x, -drop); x = y; }
    }
    x = D.resample(x, r.sr);
    if (x.length < SR * 0.3) { $('recHint').textContent = '녹음이 너무 짧아요. 다시 해 보세요.'; return; }
    recWithBacking = r.bk; pushUndo(); setVocal(x);
    $('recHint').textContent = `녹음 끝 (${fmt(x.length / SR)}). 녹음함에 보관했어요 → [▶ 듣기] 또는 [내 노래 분석 · 추천]`;
    saveTake(x, '녹음').then(listTakes);
    analyzeNow(false);
  }
  $('btnRec').onclick = () => (rec ? stopRec() : startRec());
  function micHelp(name) {
    const inapp = isInApp();
    const msg = name === 'NotAllowedError' || name === 'SecurityError'
      ? (inapp ? '이 앱 안 브라우저는 마이크를 막아요. 위 노란 칸의 [크롬으로 열기]를 누르세요.' : '마이크가 막혀 있어요. 주소창 왼쪽 자물쇠(또는 ⓘ) → 권한 → 마이크 → 허용을 누른 뒤 다시 해 보세요.')
      : name === 'NotFoundError' ? '마이크를 찾지 못했어요. 이어폰 마이크를 꽂았다면 뺐다가 다시 꽂아 보세요.'
        : name === 'nosupport' ? (inapp ? '이 앱 안 브라우저에서는 녹음이 안 돼요. 위 노란 칸의 [크롬으로 열기]를 누르세요.' : '이 브라우저는 녹음을 못 해요. 크롬이나 삼성 인터넷으로 열어 주세요.')
          : '마이크를 열지 못했어요 (' + name + '). 다른 앱이 마이크를 쓰고 있으면 닫고 다시 해 보세요.';
    $('recHint').textContent = '⚠ ' + msg; toast(msg, 6000); if (inapp) showInApp(true);
  }

  // ───────── 파일 열기·예시 노래 ─────────
  $('btnOpen').onclick = () => $('fileIn').click();
  $('fileIn').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    busy(true, '⏳ 파일 여는 중…');
    try {
      const buf = await f.arrayBuffer(), ab = await new Promise((res, rej) => { const p = ac().decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
      const n = ab.length, x = new Float32Array(n);
      for (let ch = 0; ch < ab.numberOfChannels; ch++) { const d = ab.getChannelData(ch); for (let i = 0; i < n; i++) x[i] += d[i] / ab.numberOfChannels; }
      busy(false); recWithBacking = false; pushUndo(); setVocal(D.resample(x, ab.sampleRate));
      const sec = x.length / ab.sampleRate; toast(`열었어요: ${f.name} (${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초) → 한 번 누르기·느낌별 음색으로 다듬어 보세요`, 4500); analyzeNow(false);
    } catch (err) { busy(false); toast('⚠ 이 파일은 이 브라우저에서 열 수 없어요. MP3·M4A·WAV로 바꿔서 올려 보세요', 5000); }
  };
  $('btnFake').onclick = async () => {
    try { const r = await work('fake', { seconds: 12 }, '예시 노래 만드는 중'); recWithBacking = false; pushUndo(); setVocal(r.y); toast('🎵 예시 노래(일부러 음정·박자를 조금 틀리게 부른 것)를 넣었어요. 편집을 연습해 보세요', 5000); await analyzeNow(false); }
    catch (err) { toast('⚠ ' + err.message); }
  };

  $('btnPlay').onclick = () => (playing && playing.kind === 'vocal' ? stopPlay() : playVocal());
  $('btnStop').onclick = () => { stopPlay(); cursor = sel ? sel.s : 0; drawWave(); };
  $('btnSelClear').onclick = () => { sel = null; drawWave(); updateInfo(); };

  // ───────── 저장·보내기 ─────────
  const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`; };
  function download(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type })); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000); toast('💾 저장했어요: ' + name + ' (다운로드 폴더)', 4000);
  }
  function mixWithBacking() {
    const bk = backingFor('back'); if (!bk) return null;
    return D.normalize(D.mix(vocal, 1, bk, 0.6, 0), -1);
  }
  $('btnSave').onclick = () => { if (!vocal.length) return toast('저장할 녹음이 없어요'); download(D.wavBytes(vocal), `단디노래_목소리_${stamp()}.wav`, 'audio/wav'); };
  $('btnSaveMix').onclick = () => { if (!vocal.length) return toast('저장할 녹음이 없어요'); const y = mixWithBacking(); if (!y) return toast('반주가 없어요. [🎹 작곡]에서 먼저 만드세요'); download(D.wavBytes(y), `단디노래_완성곡_${stamp()}.wav`, 'audio/wav'); };
  $('btnShare').onclick = async () => {
    if (!vocal.length) return toast('보낼 녹음이 없어요');
    const y = mixWithBacking() || vocal, name = `단디노래_${stamp()}.wav`, file = new File([D.wavBytes(y)], name, { type: 'audio/wav' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: '단디 노래만들기' }); } catch (e) { /* 취소 */ } }
    else download(D.wavBytes(y), name, 'audio/wav');
  };

  // ───────── 녹음함(이 폰 안 IndexedDB) ─────────
  function db() {
    return new Promise((res, rej) => { const r = indexedDB.open('dandi-song', 1); r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'id', autoIncrement: true }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  async function tx(mode, fn) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('takes', mode), st = t.objectStore('takes'); const out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); }
  async function saveTake(x, kind) {
    try {
      const pcm = new Int16Array(x.length); for (let i = 0; i < x.length; i++) pcm[i] = Math.max(-1, Math.min(1, x[i])) * 32767;
      const d = new Date(), name = `${kind} · ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      await tx('readwrite', (st) => st.add({ name, at: Date.now(), sec: x.length / SR, pcm: pcm.buffer }));
      const all = await tx('readonly', (st) => st.getAllKeys()); if (all.length > 30) await tx('readwrite', (st) => st.delete(all[0]));
    } catch (e) { /* 저장 공간 부족 등 — 녹음은 화면에 남아 있음 */ }
  }
  async function listTakes() {
    let rows = []; try { rows = await tx('readonly', (st) => st.getAll()); } catch (e) { /* IndexedDB 못 씀 */ }
    const box = $('takes'); box.innerHTML = rows.length ? '' : '<div class="muted small">녹음함이 비어 있어요.</div>';
    rows.sort((a, b) => b.at - a.at).forEach((t) => {
      const el = document.createElement('div'); el.className = 'take';
      el.innerHTML = `<span class="nm">🎙 ${t.name} <span class="muted">(${fmtS(t.sec)})</span></span><button class="btn" type="button">열기</button><button class="btn" type="button" aria-label="지우기">🗑</button>`;
      const [bo, bd] = el.querySelectorAll('button');
      bo.onclick = async () => { const r = await tx('readonly', (st) => st.get(t.id)); const p = new Int16Array(r.pcm), x = new Float32Array(p.length); for (let i = 0; i < p.length; i++) x[i] = p[i] / 32768; stopPlay(); pushUndo(); recWithBacking = false; setVocal(x); toast('열었어요: ' + t.name); window.scrollTo({ top: 0, behavior: 'smooth' }); analyzeNow(false); };
      bd.onclick = async () => { if (!confirm(`'${t.name}'을(를) 녹음함에서 지울까요? 지우면 되살릴 수 없어요.`)) return; await tx('readwrite', (st) => st.delete(t.id)); listTakes(); };
      box.appendChild(el);
    });
  }
  $('btnKeep').onclick = async () => { if (!vocal.length) return toast('넣을 녹음이 없어요'); await saveTake(vocal, '편집본'); listTakes(); toast('📥 녹음함에 넣었어요'); };

  // ───────── 작사 ─────────
  function fillSel(id, arr, def) { const s = $(id); s.innerHTML = arr.map((v, i) => `<option value="${typeof v === 'object' ? v[0] : v}">${typeof v === 'object' ? v[1] : v}</option>`).join(''); if (def != null) s.value = def; }
  fillSel('lyMood', M.Moods, store.get('lyMood', '잔잔')); fillSel('lyGenre', M.Genres, store.get('lyGenre', '발라드')); fillSel('lyStruct', M.Structures, M.Structures[1]);
  $('lyKeys').value = store.get('lyKeys', ''); $('lyText').value = store.get('lyText', '');
  function makeLyrics(newSeed) {
    if (newSeed) lyricSeed++; const keys = $('lyKeys').value.trim();
    if (!keys) { toast('키워드를 2~3개 넣어 주세요 (예: 퇴근길, 라면)'); $('lyKeys').focus(); return; }
    $('lyText').value = M.writeLyrics({ keywords: keys, mood: $('lyMood').value, genre: $('lyGenre').value, structure: $('lyStruct').value, seed: lyricSeed, rhyme: $('lyRhyme').checked });
    store.set('lyKeys', keys); store.set('lyMood', $('lyMood').value); store.set('lyGenre', $('lyGenre').value); store.set('lyText', $('lyText').value); renderLyrics();
    showCount(); toast(newSeed ? '🎲 다른 버전을 만들었어요' : '✍ 가사를 만들었어요. 마음대로 고쳐 써도 돼요');
  }
  function showCount() {
    $('lyCount').innerHTML = M.countReport($('lyText').value).map((r) => r.head ? `<div class="h">${esc(r.head)}</div>` : `<div class="c"><i>${r.n}글자</i><span>${esc(r.line)}</span>${r.tip ? `<span class="warn">← ${r.tip}</span>` : ''}</div>`).join('');
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('btnLyrics').onclick = () => makeLyrics(false); $('btnLyrics2').onclick = () => makeLyrics(true);
  $('lyText').addEventListener('input', () => { store.set('lyText', $('lyText').value); renderLyrics(); });
  $('btnLyCount').onclick = showCount;
  $('btnLyCopy').onclick = async () => { try { await navigator.clipboard.writeText($('lyText').value); toast('📋 복사했어요'); } catch (e) { $('lyText').select(); document.execCommand('copy'); toast('📋 복사했어요'); } };
  $('btnLyToSong').onclick = () => { if (!$('lyText').value.trim()) return toast('먼저 가사를 만들어 주세요'); $('cUseLyrics').checked = true; $('cGenre').value = $('lyGenre').value; $('cMood').value = $('lyMood').value; showGenreHelp(); showTab('song'); toast('가사에 맞춰 멜로디를 만들게요 → [🎹 작곡하기]'); };

  // ───────── 작곡 ─────────
  fillSel('cGenre', M.Genres, '발라드'); fillSel('cMood', M.Moods, '잔잔'); fillSel('cLen', M.Lengths, M.Lengths[1]);
  fillSel('cKey', [['-1', '자동'], ...D.NoteNames.map((n, i) => [String(i), n])], '-1');
  fillSel('tuKey', D.NoteNames.map((n, i) => [String(i), n]), '0');
  fillSel('tonePreset', D.TonePresets.map((n, i) => [String(i), n]), '1');
  fillSel('packSel', Packs.map((p, i) => [String(i), p[0]]), '0');
  $('idea').value = store.get('idea', '');
  const showGenreHelp = () => { $('genreHelp').textContent = '🎵 ' + $('cGenre').value + ': ' + M.GenreHelp[$('cGenre').value]; };
  $('cGenre').onchange = showGenreHelp; showGenreHelp();
  $('cUseRange').disabled = true;
  $('btnIdea').onclick = () => {
    const t = $('idea').value.trim(); if (!t) return toast('아이디어를 한 줄 적어 주세요 (예: 비 오는 날 이별 발라드)');
    store.set('idea', t); const idea = { genre: $('cGenre').value, mood: $('cMood').value, voice: $('cVoice').value, bpm: 0 };
    const notes = M.readIdeaText(t, idea);
    $('cGenre').value = idea.genre; $('cMood').value = idea.mood; $('cVoice').value = idea.voice; if (idea.bpm) $('cBpm').value = idea.bpm; showGenreHelp();
    $('ideaNote').textContent = notes.length ? '✔ ' + notes.join(', ') : '알아들은 낱말이 없어요. 장르·분위기를 직접 골라 주세요 (예: 발라드, 신나는, 여름).';
  };
  async function composeNow(newSeed) {
    if (newSeed) songSeed++;
    const idea = { genre: $('cGenre').value, mood: $('cMood').value, voice: $('cVoice').value, length: $('cLen').value, bpm: +$('cBpm').value || 0, key: +$('cKey').value, minor: +$('cMode').value, seed: songSeed, customChords: $('cChords').value.trim(), lyrics: $('cUseLyrics').checked ? $('lyText').value : '' };
    if ($('cUseRange').checked && ana && ana.lowMidi > 0) { idea.lowMidi = ana.lowMidi; idea.highMidi = ana.highMidi; }
    stopPlay();
    try {
      const r = await work('compose', { idea }, '작곡하는 중 (몇 초 걸려요)');
      song = r.song; const mix = D.normalize(D.mix(r.back, 0.85, r.guide, 0.75, 0), -1.5);
      songAudio = { back: r.back, guide: r.guide, mix, sing: null, sings: {} }; baseKey = ''; renderLyrics();
      $('songCard').hidden = false; $('songSum').textContent = song.summary;
      $('songChart').innerHTML = r.chart.map((c) => `<div class="sec"><div class="sn">[${esc(c.name)}] ${c.bars}마디</div>${c.rows.map((row) => `<div class="bars">${row.map((x) => `<span>${esc(x)}</span>`).join('')}</div>`).join('')}${c.sung.map((s) => `<div class="sung">♪ ${esc(s)}</div>`).join('')}</div>`).join('');
      if (!$('cKey').value || +$('cKey').value < 0) { /* 자동 키 그대로 */ }
      $('qBpm').value = song.bpm; $('tuKey').value = String(song.key); $('tuScale').value = song.minor ? 'minor' : 'major';
      toast('🎼 작곡했어요 → [▶ 반주+멜로디]로 들어 보세요'); $('songCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { toast('⚠ 작곡 실패: ' + err.message, 5000); }
  }
  $('btnCompose').onclick = () => composeNow(false); $('btnCompose2').onclick = () => composeNow(true);
  qsa('[data-sp]').forEach((b) => { b.onclick = () => { const k = b.dataset.sp; if (k === 'stop' || !songAudio) return stopPlay(); playRaw(songAudio[k], 'song'); }; });
  $('btnSongWav').onclick = () => { if (!songAudio) return; download(D.wavBytes(songAudio.back), `단디노래_반주_${song.genre}_${song.bpm}bpm_${stamp()}.wav`, 'audio/wav'); };
  $('btnSongMidi').onclick = () => { if (!song) return; download(M.midiBytes(song), `단디노래_${song.genre}_${stamp()}.mid`, 'audio/midi'); };
  $('btnGoRec').onclick = () => { stopPlay(); $('recBack').checked = true; $('recGuide').checked = true; showTab('rec'); toast('🎧 이어폰을 끼고 빨간 버튼을 누르면 반주가 나오면서 녹음돼요', 5000); };

  // ───────── 노래방 가사 ─────────
  let kLines = [], kClock = null, kRaf = 0, kNow = -2;
  function renderLyrics() {
    const box = $('lyrLines'); kNow = -2;
    const timed = song ? M.lyricLines(song) : [];
    if (timed.length) {
      kLines = timed; $('lyrSrc').textContent = '작곡한 멜로디에 맞춰 밝아져요';
      box.innerHTML = timed.map((l, i) => { let k = 0; return `<div class="lyr" data-i="${i}">${i === 0 || timed[i - 1].sec !== l.sec ? `<span class="sec">${esc(l.sec)}</span>` : ''}${Array.from(l.text).map((ch) => (/[가-힣A-Za-z0-9]/.test(ch) ? `<span data-k="${k++}">${esc(ch)}</span>` : esc(ch))).join('')}</div>`; }).join('');
      return;
    }
    kLines = [];
    const txt = $('lyText').value.trim();
    if (!txt) { $('lyrSrc').textContent = ''; box.innerHTML = '<div class="lyr-empty">가사가 없어요. [✍ 작사]에서 만들면 여기에 크게 보여요.</div>'; return; }
    $('lyrSrc').textContent = '작곡하면 노래에 맞춰 줄이 밝아져요';
    box.innerHTML = txt.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => (/^\[.*\]$/.test(l) ? `<div class="lyr"><span class="sec">${esc(l.slice(1, -1))}</span></div>` : `<div class="lyr st">${esc(l)}</div>`)).join('');
  }
  function karaokeStart(c, t0, fromSec) {
    karaokeStop(); if (!kLines.length || aceGuideOn()) return; kClock = { c, t0, fromSec };
    const tick = () => { if (!kClock) return; karaokeAt(kClock.fromSec + kClock.c.currentTime - kClock.t0); kRaf = requestAnimationFrame(tick); };
    kRaf = requestAnimationFrame(tick);
  }
  function karaokeStop() {
    kClock = null; cancelAnimationFrame(kRaf); kNow = -2; if (!kLines.length) return;
    qsa('#lyrLines .lyr').forEach((d) => { d.classList.remove('now', 'done'); d.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); });
  }
  function karaokeAt(t) {
    let cur = -1; for (let i = 0; i < kLines.length; i++) if (t >= kLines[i].t0 - 0.8) cur = i;
    if (cur >= 0 && t > kLines[cur].t2) cur = -1;
    const rows = qsa('#lyrLines .lyr');
    if (cur !== kNow) {
      rows.forEach((d, i) => { d.classList.toggle('now', i === cur); d.classList.toggle('done', cur >= 0 ? i < cur : !!kLines[i] && t > kLines[i].t2); });
      if (cur >= 0) { const box = $('lyrLines'), d = rows[cur]; box.scrollTop = Math.max(0, d.offsetTop - box.offsetTop - box.clientHeight / 3); }
      kNow = cur;
    }
    if (cur >= 0) { const L = kLines[cur]; rows[cur].querySelectorAll('[data-k]').forEach((sp) => { const k = +sp.dataset.k; sp.classList.toggle('on', k < L.notes.length && t >= L.notes[k]); }); }
    return cur;
  }

  // ───────── AI 가이드 노래 ─────────
  async function ensureSong() {
    if (song) return true;
    if (!$('lyText').value.trim()) { toast('먼저 [✍ 작사]에서 가사를 만들거나 [🎹 작곡]에서 작곡해 주세요', 4500); return false; }
    $('cUseLyrics').checked = true; toast('가사에 맞춰 먼저 작곡할게요'); await composeNow(false); showTab('rec'); return !!song;
  }
  // v1.3.0 가이드 목소리: 🤖 기계(폰 안) / 🎤 AI 가수 여자·남자(집 PC, ace.js)
  const isAce = () => $('guideVoice').value.startsWith('ace');
  function aceGuideOn() { return !!(songAudio && songAudio.singKind && songAudio.singKind.startsWith('ace') && (liveForce && liveForce.sing != null ? liveForce.sing : $('recGuide').checked)); }
  async function ensureSing() {
    if (!song) return null;
    const kind = $('guideVoice').value; songAudio.sings = songAudio.sings || {};
    if (songAudio.sings[kind]) { songAudio.sing = songAudio.sings[kind]; songAudio.singKind = kind; return songAudio.sing; }
    if (kind.startsWith('ace')) return aceSing(kind);
    const r = await work('sing', { song, voice: song.idea && song.idea.voice }, 'AI가 가사를 부르는 중 (처음 한 번만)');
    songAudio.sings.machine = r.y; songAudio.sing = r.y; songAudio.singKind = 'machine'; return r.y;
  }
  let aceJob = null;
  const aceSay = (t) => { $('aceStat').hidden = !t; $('aceStat').textContent = t || ''; };
  async function decodeMono(bytes) {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const ab = await new Promise((res, rej) => { const p = ac().decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
    const n = ab.length, x = new Float32Array(n);
    for (let ch = 0; ch < ab.numberOfChannels; ch++) { const d = ab.getChannelData(ch); for (let i = 0; i < n; i++) x[i] += d[i] / ab.numberOfChannels; }
    return D.resample(x, ab.sampleRate);
  }
  async function aceSing(kind) {
    if (aceJob) throw new Error('AI 가수가 이미 부르는 중이에요. 잠시 기다려 주세요');
    const job = aceJob = { stop: false, song }; $('btnAiSing').disabled = true;
    try {
      const r = await window.PcAce.sing(song, kind === 'ace_male' ? 'male' : 'female', { say: aceSay, stopped: () => job.stop });
      const y = await decodeMono(r.bytes);
      if (job.song !== song || !songAudio) throw new Error('그사이 작곡이 바뀌어서 버렸어요. 다시 눌러 주세요');
      songAudio.sings[kind] = y; songAudio.sing = y; songAudio.singKind = kind;
      $('recBack').checked = false; $('recMel').checked = false; refreshGains();
      const i = r.info || {};
      aceSay(`✅ AI 가수(${kind === 'ace_male' ? '남자' : '여자'}) · 가사 ${i.lines || '?'}줄 · 노래 ${Math.round(y.length / SR)}초 · ${r.cached ? '저장해 둔 것' : r.secs + '초 걸림'}. 작곡 반주·멜로디는 꺼 뒀어요(AI 가수는 멜로디를 새로 지어 불러 박자가 안 맞아요, 다시 켤 수 있어요).`);
      return y;
    } catch (e) {
      if (/연결/.test(e.message)) { $('btnPcLink').hidden = false; $('pcLinkBox').hidden = false; }
      aceSay('⚠ ' + e.message); throw e;
    } finally { if (aceJob === job) aceJob = null; $('btnAiSing').disabled = false; }
  }
  const GUIDE_HINT = {
    machine: "🤖 기계 목소리는 폰 안에서 바로 만드는 '흥얼거리는 목소리'예요. 음 높이·박자는 작곡한 멜로디대로 정확하지만 발음은 또렷하지 않아요 → 가사는 위 칸을 보며 따라 부르세요. 진짜 사람처럼 부르는 노래는 위에서 🎤 AI 가수를 고르세요.",
    ace: '🎤 AI 가수는 집 PC 그래픽카드(ACE-Step)가 가사를 진짜 노래로 불러 줘요. 처음엔 1~3분, 같은 가사는 다음부터 바로예요. 집 PC가 켜져 있어야 하고, 이 폰은 한 번 연결해야 해요. 멜로디는 AI가 새로 지어 부르므로 작곡한 멜로디·반주와 박자가 달라요 → 받으면 반주는 자동으로 꺼지고, 가사 줄 밝히기도 꺼져요.',
  };
  function guideUi() {
    const kind = $('guideVoice').value, ace = kind.startsWith('ace');
    $('btnAiSing').textContent = ace ? '🎤 AI 가수가 먼저 불러 주기' : '🤖 AI가 먼저 불러 주기';
    $('guideHint').textContent = GUIDE_HINT[ace ? 'ace' : 'machine'];
    $('btnPcLink').hidden = !ace; if (!ace) $('pcLinkBox').hidden = true;
    if (songAudio) { songAudio.sings = songAudio.sings || {}; songAudio.sing = songAudio.sings[kind] || null; songAudio.singKind = songAudio.sing ? kind : null; refreshGains(); }
    if (!ace) aceSay('');
  }
  $('guideVoice').value = ['machine', 'ace_female', 'ace_male'].includes(store.get('guideVoice', 'machine')) ? store.get('guideVoice', 'machine') : 'machine';
  $('guideVoice').onchange = () => { store.set('guideVoice', $('guideVoice').value); if (aceJob) aceJob.stop = true; guideUi(); };
  guideUi();
  $('btnPcLink').onclick = () => { $('pcLinkBox').hidden = !$('pcLinkBox').hidden; };
  $('btnPcLinkSave').onclick = () => { const ok = window.PcAce.saveLink($('pcLinkIn').value); toast(ok ? '✅ 집 PC와 연결했어요. 이제 [🎤 AI 가수가 먼저 불러 주기]를 누르세요' : '링크가 맞지 않아요. ONE LIFE 설정에서 만든 링크 전체를 붙여 넣어 주세요', 4500); if (ok) { $('pcLinkIn').value = ''; $('pcLinkBox').hidden = true; aceSay(''); } };
  $('btnPcLinkForget').onclick = () => { window.PcAce.forget(); toast('이 폰의 집 PC 연결을 끊었어요'); };
  if (/^#cl=/.test(location.hash)) {
    const okLink = window.PcAce.saveLink(location.hash); history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => toast(okLink ? '✅ 집 PC 연결됨 — 🎤 AI 가수를 쓸 수 있어요' : '연결 링크가 잘못됐어요. ONE LIFE 설정에서 다시 만들어 주세요', 4500), 800);
  }
  $('btnAiSing').onclick = async () => {
    if (rec) return toast('녹음 중에는 못 해요');
    if (!(await ensureSong())) return;
    if (isAce() && !songAudio.sings?.[$('guideVoice').value]) toast('🎤 집 PC AI 가수에게 맡겼어요. 처음엔 1~3분 걸려요. 화면을 켜 두세요', 5000);
    try { await ensureSing(); } catch (e) { return toast('⚠ AI 가이드 실패: ' + e.message, 6000); }
    stopPlay(); const c = ac(), t0 = c.currentTime + 0.1;
    const srcs = startParts(c, t0, 0, null, { back: $('recBack').checked, sing: true, mel: $('recMel').checked, click: $('recClick').checked });
    if (!srcs.length) return;
    // 가장 긴 소리가 끝나면 멈춤(AI 가수 노래는 반주와 길이가 다름)
    const last = srcs.reduce((a, b) => (b.buffer.duration > a.buffer.duration ? b : a));
    last.onended = () => { if (playing && playing.kind === 'ai') stopPlay(); };
    playing = { srcs, t0, from: 0, to: Math.round(last.buffer.duration * SR), kind: 'ai' };
    $('lyrBox').classList.add('big'); karaokeStart(c, t0, 0); $('lyrBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(songAudio.singKind && songAudio.singKind.startsWith('ace') ? '🎤 AI 가수가 먼저 불러요. 가사를 보며 익힌 뒤 빨간 버튼으로 녹음하세요' : '🤖 AI가 먼저 불러요. 가사를 보며 익힌 뒤 빨간 버튼으로 녹음하세요', 4500);
  };
  $('btnAiStop').onclick = () => { if (aceJob) { aceJob.stop = true; aceSay('멈추는 중…'); } stopPlay(); $('lyrBox').classList.remove('big'); };
  ['recBack', 'recGuide', 'recMel', 'recClick', 'recGuideVol'].forEach((id) => $(id).addEventListener('input', refreshGains));
  ['recBack', 'recGuide', 'recMel', 'recClick'].forEach((id) => $(id).addEventListener('change', () => { refreshGains(); if (id === 'recGuide' && $(id).checked && song && !songAudio.sing && !rec && !isAce()) ensureSing().catch(() => {}); }));

  // ───────── 한 번 누르기 ─────────
  const keyOf = () => (ana ? { key: ana.key, scaleName: ana.isMinor ? 'minor' : 'major' } : song ? { key: song.key, scaleName: song.minor ? 'minor' : 'major' } : {});
  const Quick = {
    tuneSoft: () => ['음정 살짝 맞추기', [tuneStep(Object.assign({ strength: 0.5, retuneMs: 70, keepVibrato: true }, keyOf()))]],
    tuneHard: () => ['음정 딱 맞추기', [tuneStep(Object.assign({ strength: 0.95, retuneMs: 15, keepVibrato: false }, keyOf()))]],
    beat: () => { const bpm = song && recWithBacking ? song.bpm : val('qBpm') || (ana && ana.bpm) || 100; return ['박자 맞추기', [{ op: 'quantize', bpm, grid: 0.5, strength: 0.7, start: songMode() ? -(sel ? sel.s : 0) / SR : null, label: '박자 맞추는 중' }], { keep: false }]; },
    bright: () => ['목소리 밝게', [{ op: 'eq', lowCut: 80, mid: -1, high: 3, air: 3, label: '밝게 하는 중' }]],
    warm: () => ['따뜻하게', [{ op: 'eq', lowCut: 70, low: 3, mid: -1, high: -2, air: -1, label: '따뜻하게 하는 중' }]],
    echo: () => ['울림 (노래방)', [{ op: 'echo', ms: song ? Math.round(song.secPerBeat * 500) : 260, label: '울림 넣는 중' }]],
    noise: () => ['잡음 지우기', [{ op: 'gate', db: gateDb(), label: '잡음 지우는 중' }]],
    level: () => ['소리 크기 맞추기', [{ op: 'tone', t: { comp: true, compAmt: 45 }, label: '소리 고르는 중' }, { op: 'normalize', db: -1 }]],
    breath: () => ['숨소리 줄이기', [{ op: 'breath', db: 12, label: '숨소리 줄이는 중' }]],
    keyUp: () => ['한 키 올리기', [{ op: 'transpose', semis: 1, formant: 0, label: '키 올리는 중' }]],
    keyDown: () => ['한 키 내리기', [{ op: 'transpose', semis: -1, formant: 0, label: '키 내리는 중' }]],
  };
  let lastVibe = -1, lastWasVibe = false;
  function afterQuick(r, from) { if (r && $('chkAutoPlay').checked) { cursor = from; playVocal(); } return r; }
  async function quick(q) {
    lastWasVibe = false;
    if (!vocal.length) { toast('먼저 녹음하거나 노래 파일을 올려 주세요'); return null; }
    if (q === 'trim') {
      stopPlay();
      try {
        const r = await work('edit', { x: vocal, s: 0, e: vocal.length, trim: true, steps: [] }, '빈 곳 자르는 중');
        let y = r.y;
        if (songMode()) { const z = new Float32Array(r.info.trimEnd); z.set(y.subarray(0, Math.min(y.length, r.info.trimEnd - r.info.trimStart)), r.info.trimStart); y = z; } // 반주와 박자가 안 어긋나게 앞은 조용히만
        pushUndo(); sel = null; setVocal(y); toast(`✔ 앞뒤 빈 곳 자르기 · ${fmt(vocal.length / SR)} (마음에 안 들면 ↶)`, 3500); return afterQuick(r, 0);
      } catch (e) { toast('⚠ ' + e.message); return null; }
    }
    if ((q === 'tuneSoft' || q === 'tuneHard') && !ana) await analyzeNow(false);
    const [name, steps, opt] = Quick[q](), from = sel ? sel.s : 0;
    return afterQuick(await doEdit(name, steps, opt || {}), from);
  }
  qsa('[data-q]').forEach((b) => { b.onclick = () => quick(b.dataset.q); });
  qsa('[data-undo]').forEach((b) => { b.onclick = () => $('btnUndo').click(); });
  qsa('[data-play]').forEach((b) => { b.onclick = () => (playing && playing.kind === 'vocal' ? stopPlay() : playVocal()); });

  // ───────── 느낌별 음색 ─────────
  $('vibeList').innerHTML = D.Vibes.map((v, i) => `<button type="button" data-vibe="${i}"><b>${esc(v[0])}</b><span>어울려요: ${esc(v[1])}</span></button>`).join('');
  async function applyVibe(i, again) {
    if (!vocal.length) { toast('먼저 녹음하거나 노래 파일을 올려 주세요'); return null; }
    if (!again && i !== lastVibe) { $('vibeAmt').value = D.Vibes[i][2]; refreshOutputs(); }
    if (again && lastWasVibe && undo.length) { redo.length = 0; setVocal(undo.pop(), true); }
    const v = D.Vibes[i], amt = val('vibeAmt'), from = sel ? sel.s : 0;
    qsa('[data-vibe]').forEach((b) => b.classList.toggle('on', +b.dataset.vibe === i));
    $('vibeDesc').innerHTML = `<b>${esc(v[0])}</b> · 세기 ${amt}% (추천 ${v[2]}%)<br>쓰는 효과: ${esc(v[3])}<br>어울리는 노래: ${esc(v[1])}`;
    const r = await doEdit(`${v[0]} ${amt}%`, [{ op: 'vibe', i, amount: amt, label: '느낌 입히는 중' }]);
    lastVibe = i; lastWasVibe = !!r; return afterQuick(r, from);
  }
  qsa('[data-vibe]').forEach((b) => { b.onclick = () => applyVibe(+b.dataset.vibe, false); });
  $('btnVibeRe').onclick = () => { if (lastVibe < 0) return toast('먼저 느낌을 하나 고르세요'); applyVibe(lastVibe, true); };

  // ───────── 숫자 표시·탭 ─────────
  const unit = { recGuideVol: '%', vibeAmt: '%', tuStr: '%', tuSpd: (v) => (+v === 0 ? '0 로봇' : v + 'ms'), tuCents: '센트', trSemi: (v) => (v > 0 ? '+' : '') + v + '반음', trForm: (v) => (v > 0 ? '+' : '') + v, qStr: '%', spd: '%', nudge: (v) => (v > 0 ? '+' : '') + v + 'ms', tLow: 'dB', tMid: 'dB', tHigh: 'dB', tAir: 'dB', tCompAmt: '%', tDeDb: 'dB', tDblAmt: '%', tDelayMs: 'ms', tDelayFb: '%', tDelayMix: '%', tRoom: '%', tRevMix: '%', cGate: 'dB', cGain: (v) => (v > 0 ? '+' : '') + v + 'dB', cFade: '초' };
  function refreshOutputs() { qsa('.sl').forEach((sl) => { const i = sl.querySelector('input'), o = sl.querySelector('output'), u = unit[i.id]; o.textContent = typeof u === 'function' ? u(i.value) : i.value + (u || ''); }); }
  qsa('.sl input').forEach((i) => i.addEventListener('input', () => { refreshOutputs(); if (i.id.startsWith('t') && $('tonePreset').value !== '0' && i.closest('[data-ed="tone"]')) $('tonePreset').value = '0'; }));
  $('tonePreset').onchange = () => setTonePreset(+$('tonePreset').value);
  $('packSel').onchange = () => { $('packDesc').textContent = Packs[+$('packSel').value][1]; }; $('packDesc').textContent = Packs[0][1];
  qsa('#editChips button').forEach((b) => { b.onclick = () => { qsa('#editChips button').forEach((x) => x.classList.toggle('on', x === b)); qsa('.edp').forEach((p) => { p.hidden = p.dataset.ed !== b.dataset.ed; }); }; });
  // ───────── 🔎 클로드 점검 요청 복사 ─────────
  function reviewFacts() {
    if (vocal.length > D.SR && !ana) { try { ana = D.analyze(vocal); } catch (e) { /* 분석 못 하면 녹음 숫자 없이 */ } }
    return Review.facts($('rvLyr').checked ? $('lyText').value : '', $('rvSong').checked ? song : null, $('rvVoc').checked ? vocal : null, ana);
  }
  $('btnRvCopy').onclick = async () => {
    const hasL = $('rvLyr').checked && Review.lyricLines($('lyText').value).length, hasS = $('rvSong').checked && song, hasV = $('rvVoc').checked && vocal.length > D.SR;
    if (!hasL && !hasS && !hasV) { toast('점검할 것이 없어요. 작사·작곡·녹음(또는 노래 파일 올리기)을 먼저 해 주세요', 4500); return; }
    const f = reviewFacts(), text = Review.prompt(f, $('rvAsk').value); $('rvFacts').textContent = f;
    try { await navigator.clipboard.writeText(text); toast('📋 점검 요청을 복사했어요. 클로드 앱 대화창에 붙여 넣고 보내세요', 4500); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('📋 복사했어요. 클로드 앱에 붙여 넣으세요', 4500); }
  };
  $('btnRvOpen').onclick = () => { window.open('https://claude.ai/new', '_blank', 'noopener'); };

  function showTab(t) { qsa('.tab').forEach((s) => { s.hidden = s.id !== 'tab-' + t; }); qsa('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t)); window.scrollTo(0, 0); if (t === 'rec') { renderLyrics(); requestAnimationFrame(drawWave); } if (t === 'review') { try { $('rvFacts').textContent = reviewFacts(); } catch (e) { /* 미리 보기 실패는 무시 */ } } }
  qsa('.tabbar button').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

  // ───────── 앱 안 브라우저(디스코드·카톡 등) 안내 ─────────
  function isInApp() { const ua = navigator.userAgent || ''; return /Discord|KAKAOTALK|Instagram|FBAN|FBAV|FB_IAB|Line\/|NAVER\(inapp|DaumApps|Snapchat|Twitter|; wv\)/i.test(ua); }
  function showInApp(force) {
    if (!force && !isInApp()) return; const box = $('inapp'); box.hidden = false;
    const url = location.href.split('#')[0], android = /Android/i.test(navigator.userAgent);
    const intent = 'intent://' + url.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end';
    box.innerHTML = '⚠ <b>앱 안 브라우저</b>(디스코드·카톡 등)에서는 마이크 녹음이 막혀요. 크롬이나 삼성 인터넷으로 열어 주세요.<br>오른쪽 위 <b>⋮</b> → <b>다른 브라우저로 열기</b>' +
      `<div class="row wrap">${android ? `<a class="btn navy" href="${intent}">크롬으로 열기</a>` : ''}<button class="btn" type="button" id="btnCopyUrl">주소 복사</button></div>`;
    $('btnCopyUrl').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('주소를 복사했어요. 크롬 주소창에 붙여 넣으세요'); } catch (e) { prompt('이 주소를 복사하세요', url); } };
  }
  showInApp(false);

  // ───────── 앱 정보 ─────────
  $('appInfo').innerHTML = `<div class="info-line"><b>단디 노래만들기 (폰용)</b> v${APP_VERSION}</div><div class="info-line">무료 · 만든이 단디</div><div class="info-line muted small">윈도우 PC판(단디 노래만들기)과 같은 방식으로 소리를 다듬어요. 서버·키·로그인 없이 폰 안에서 돌아가요. 🎤 AI 가수만 집 PC에 맡겨요(연결한 폰만).</div>` + (window.updButton ? window.updButton(APP_VERSION) : '');

  // 처음 그리기
  refreshOutputs(); updateInfo(); listTakes(); requestAnimationFrame(drawWave);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__dsong = { quick, applyVibe, renderLyrics, ensureSing, karaokeAt, get kLines() { return kLines; }, get playing() { return playing; },  get vocal() { return vocal; }, get ana() { return ana; }, get song() { return song; }, setVocal, act, analyzeNow, composeNow, showTab, get sel() { return sel; }, set sel(v) { sel = v; drawWave(); updateInfo(); } };
})();

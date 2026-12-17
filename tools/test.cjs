// 자체 시험: node tools/test.cjs  (화면 없이 소리 처리·작사·작곡을 가짜 노래로 확인)
const path = require('path');
require(path.join(__dirname, '..', 'dsp.js'));
require(path.join(__dirname, '..', 'music.js'));
require(path.join(__dirname, '..', 'review.js'));
require(path.join(__dirname, '..', 'ace.js'));
const D = globalThis.Dsp, M = globalThis.Music, SR = D.SR;
let pass = 0, fail = 0; const lines = [];
const check = (name, ok, detail) => { lines.push((ok ? '통과 ' : '실패 ') + name + ' — ' + detail); ok ? pass++ : fail++; };
const tryit = (name, f) => { try { f(); } catch (e) { check(name, false, '오류: ' + (e && e.stack || e)); } };
const ms = (f) => { const t = Date.now(); const r = f(); return [r, Date.now() - t]; };
const t0 = Date.now();

const x = D.fakeVoice(12), truth = x.truth;
let pt;
tryit('음 높이 찾기(YIN)', () => {
  let t; [pt, t] = ms(() => D.yin(x));
  const diffs = []; let miss = 0, tv = 0;
  for (let i = 0; i < Math.min(pt.frames, truth.length); i++) { if (truth[i] <= 0) continue; tv++; if (pt.F0[i] <= 0) { miss++; continue; } diffs.push(Math.abs(D.midiOf(pt.F0[i]) - truth[i]) * 100); }
  diffs.sort((a, b) => a - b); const med = diffs.length ? diffs[diffs.length >> 1] : 999;
  check('음 높이 찾기(YIN)', med < 15 && miss < tv * 0.15, `가운데 오차 ${med.toFixed(1)}센트, 놓친 칸 ${miss}/${tv}, ${t}ms(12초)`);
});
tryit('음정 보정(자연스럽게)', () => {
  const info = {}; const [y, t] = ms(() => D.pitchCorrect(x, { strength: 0.7, retuneMs: 40 }, info));
  check('음정 보정(자연스럽게)', info.after < info.before * 0.6 && y.length === x.length, `${info.before.toFixed(1)} → ${info.after.toFixed(1)}센트, ${t}ms`);
});
tryit('음정 보정(로봇)', () => {
  const info = {}; D.pitchCorrect(x, { strength: 1, retuneMs: 0, keepVibrato: false }, info);
  check('음정 보정(로봇)', info.after < 10, `${info.before.toFixed(1)} → ${info.after.toFixed(1)}센트`);
});
tryit('키 올리기 +2', () => {
  const y = D.transpose(x, 2), p2 = D.yin(y); const d = [];
  for (let i = 0; i < Math.min(pt.frames, p2.frames); i++) if (pt.F0[i] > 0 && p2.F0[i] > 0) d.push((D.midiOf(p2.F0[i]) - D.midiOf(pt.F0[i])) * 100);
  d.sort((a, b) => a - b); const med = d[d.length >> 1];
  check('키 올리기 +2', Math.abs(med - 200) < 15, `가운데 ${med.toFixed(0)}센트(목표 200)`);
});
tryit('목소리 톤(포먼트)', () => {
  const y = D.transpose(x, 0, 3), p2 = D.yin(y); const d = [];
  for (let i = 0; i < Math.min(pt.frames, p2.frames); i++) if (pt.F0[i] > 0 && p2.F0[i] > 0) d.push(Math.abs(D.midiOf(p2.F0[i]) - D.midiOf(pt.F0[i])) * 100);
  d.sort((a, b) => a - b); const med = d[d.length >> 1];
  check('목소리 톤(포먼트)', med < 15, `음 높이 변화 ${med.toFixed(1)}센트(0에 가까워야)`);
});
tryit('속도 125%', () => { const y = D.timeStretch(x, 1.25); check('속도 125%', Math.abs(y.length / SR - 9.6) < 0.05, `${(x.length / SR).toFixed(2)}초 → ${(y.length / SR).toFixed(2)}초`); });
tryit('박자 맞추기', () => {
  const on = D.onsets(x, pt), before = D.timingError(on, 100, 1);
  const res = {}; const y = D.quantize(x, 100, 1, 1, 0.3, res); const on2 = D.onsets(y);
  const g = 60 / 100 * SR, err = on2.reduce((s, o) => s + Math.abs(o - (0.3 * SR + Math.round((o - 0.3 * SR) / g) * g)), 0) / on2.length / SR * 1000;
  check('박자 맞추기', on.length >= 15 && err < before * 0.6, `시작점 ${on.length}개, 어긋남 ${before.toFixed(0)}ms → ${err.toFixed(0)}ms`);
});
tryit('분석', () => {
  const a = D.analyze(x, pt);
  check('분석(키·빠르기)', a.key === 0 && !a.isMinor && Math.abs(a.bpm - 100) < 3, `키 ${a.keyText}, BPM ${a.bpm}, 음역 ${D.noteName(a.lowMidi)}~${D.noteName(a.highMidi)}, 어긋남 ${a.centsOff.toFixed(0)}센트`);
});
tryit('음색 묶음 7개', () => {
  let ok = true; const det = [];
  for (let i = 1; i < D.TonePresets.length; i++) { const y = D.toneChain(x, D.tonePreset(i)); const p = D.peak(y); if (!(p > 0.05 && p <= 1.01) || y.some(Number.isNaN)) ok = false; det.push(p.toFixed(2)); }
  check('음색 묶음 7개', ok, '최대 크기 ' + det.join(' '));
});
tryit('구간 적용', () => {
  const s = SR * 2, e = SR * 4; const y = D.applyRegion(x, s, e, (seg) => D.gain(seg, -60), true);
  const z = D.applyRegion(x, s, e, () => new Float32Array(0), false);
  check('구간 적용', y.length === x.length && Math.abs(y[SR] - x[SR]) < 1e-6 && D.peak(y.subarray(s + SR / 10, e - SR / 10)) < 0.01 && z.length === x.length - (e - s), `길이 유지 ${y.length === x.length}, 잘라내기 ${(z.length / SR).toFixed(1)}초`);
});
tryit('정리(잡음·크기·밀기)', () => {
  const g = D.noiseGate(x, -45), n = D.normalize(x, -1), u = D.nudge(x, 100);
  check('정리(잡음·크기·밀기)', Math.abs(D.db(D.peak(n)) + 1) < 0.01 && g.length === x.length && Math.abs(u[4410 + 20000] - x[20000]) < 1e-6, '크기 −1dB, 0.1초 밀기 맞음');
});
tryit('WAV 만들기', () => { const b = D.wavBytes(x); check('WAV 만들기', b.length === 44 + x.length * 2 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF', `${(b.length / 1024).toFixed(0)}KB`); });
tryit('다시 샘플링 48k→44.1k', () => { const y = D.resample(new Float32Array(48000), 48000); check('다시 샘플링 48k→44.1k', y.length === 44100, `${y.length}칸`); });

tryit('작사', () => {
  const ly = M.writeLyrics({ keywords: '퇴근길, 라면', mood: '잔잔', genre: '발라드', structure: M.Structures[2], seed: 1 });
  const ok1 = ly.includes('[1절]') && ly.includes('[후렴]') && ly.includes('[브릿지]') && ly.includes('퇴근길');
  const all = [1, 2, 3, 4, 5, 6].map((sd) => M.writeLyrics({ keywords: '퇴근길, 라면, 바다', mood: '슬픔', structure: M.Structures[2], seed: sd })).join('\n') + ly;
  const bad = /퇴근길를|퇴근길가|퇴근길는|퇴근길와|라면를|라면가|라면는|라면와|바다을|바다이 |바다은|바다과/.test(all);
  const tro = M.writeLyrics({ keywords: '고향', genre: '트로트', mood: '슬픔', seed: 2 });
  check('작사(조사·구성)', ok1 && !bad && tro.includes('고향이여'), `${ly.split('\n').filter((l) => l && !l.startsWith('[')).length}줄, 조사 틀림 ${bad}, 트로트 '고향이여' ${tro.includes('고향이여')}`);
  const ly2 = M.writeLyrics({ keywords: '퇴근길, 라면', mood: '잔잔', seed: 2 });
  check('작사(다른 버전)', ly2 !== ly, '씨앗을 바꾸면 다른 가사');
});
tryit('작곡 장르 8개', () => {
  const det = []; let ok = true;
  for (const g of M.Genres) {
    const [s, t] = ms(() => M.compose({ genre: g, mood: '밝음', seed: 3, length: '짧게' }));
    const [y, t2] = ms(() => M.render(s));
    if (!(s.melody.length > 10 && y.length > SR * 20 && D.peak(y) > 0.5) || y.some(Number.isNaN)) ok = false;
    det.push(`${g} ${s.bpm}BPM ${(y.length / SR).toFixed(0)}초 ${t + t2}ms`);
  }
  check('작곡 장르 8개', ok, det.join(', '));
});
tryit('가사에 맞춘 멜로디', () => {
  const ly = M.writeLyrics({ keywords: '바다, 여름', mood: '신남', seed: 4 });
  const s = M.compose({ genre: '댄스팝', mood: '신남', lyrics: ly, seed: 4 });
  const n = ly.split('\n').filter((l) => l && !l.startsWith('[')).reduce((a, l) => a + M.syllables(l).length, 0);
  const sung = s.melody.filter((m) => m.syl).length; const ch = M.chart(s);
  check('가사에 맞춘 멜로디', sung === n && ch.some((c) => c.sung.length), `가사 ${n}글자 → 음 ${sung}개, 구간 ${ch.length}개`);
  const mid = M.midiBytes(s);
  check('MIDI 만들기', String.fromCharCode(...mid.slice(0, 4)) === 'MThd' && mid[11] === 5, `${mid.length}바이트, 트랙 ${mid[11]}개`);
});
tryit('아이디어 읽기', () => {
  const idea = {}; const notes = M.readIdeaText('비 오는 날 이별 발라드, 여자, 느리게', idea);
  check('아이디어 읽기', idea.genre === '발라드' && idea.mood === '슬픔' && idea.voice === '여자' && idea.bpm > 0, notes.join(' / '));
});
tryit('코드 직접 넣기', () => {
  const s = M.compose({ genre: '발라드', customChords: 'C G Am F', seed: 1, length: '짧게' });
  check('코드 직접 넣기', s.sections[1].chords.slice(0, 4).join(' ') === 'C G Am F', s.sections[1].chords.slice(0, 4).join(' '));
});
tryit('메트로놈', () => { const y = M.metronome(120, 2); check('메트로놈', Math.abs(y.length / SR - 4) < 0.01, `${(y.length / SR).toFixed(2)}초`); });

tryit('느낌별 음색 8개', () => {
  const x = D.fakeVoice(8); let ok = D.Vibes.length === 8; const det = [];
  D.Vibes.forEach((v, i) => {
    const [y, t] = ms(() => D.vibe(x, i, v[2])); let d = 0; for (let j = 0; j < x.length; j++) d += Math.abs(y[j] - x[j]);
    const p = D.peak(y); if (y.length !== x.length || !(p > 0.5 && p < 0.95) || d / x.length < 0.01 || y.some(Number.isNaN)) ok = false;
    if (/[김이박최정강조윤장임]\S{1,2}\s?(목소리|창법)/.test(v.join(' '))) ok = false; // 실제 가수 이름 금지
    det.push(`${v[0].split(' ')[0]} ${t}ms`);
  });
  const weak = D.vibe(x, 4, 20), strong = D.vibe(x, 4, 120); let dw = 0, ds = 0; for (let j = 0; j < x.length; j++) { dw += Math.abs(weak[j] - x[j]); ds += Math.abs(strong[j] - x[j]); }
  check('느낌별 음색 8개', ok && ds > dw, det.join(', ') + ` / 세기 20%→120% 바뀜 ${(dw / x.length).toFixed(3)}→${(ds / x.length).toFixed(3)}`);
});
tryit('클로드 점검 요청 만들기', () => {
  const R = globalThis.Review, sine = new Float32Array(SR * 4); for (let i = 0; i < sine.length; i++) sine[i] = 0.5 * Math.sin(2 * Math.PI * 997 * i / SR);
  const lu = R.lufs(sine);
  const lyr = '[1절]\n조용한 밤 작은 골목에 서서\n너를 기다려 별을 세어 보네\n[후렴]\n사랑해 오늘도 내일도\n사랑해 오늘도 내일도';
  const s = M.compose({ genre: '발라드', mood: '설렘', lyrics: lyr, seed: 1, length: '짧게(약 1분)', voice: '남자', key: -1, minor: -1, bpm: 0 });
  const v = D.fakeVoice(10, 4), a = D.analyze(v), f = R.facts(lyr, s, v, a), p = R.prompt(f, '후렴이 약한지');
  const ok = Math.abs(lu + 9.03) < 0.3 && f.includes('4: 사랑해 오늘도 내일도') && f.includes('첫 후렴 시작') && f.includes('LUFS') && f.includes("'사랑해 오늘도 내일도' 2번") && p.includes('따라 하라거나') && p.includes('[먼저 고칠 3가지]') && p.includes('후렴이 약한지');
  check('클로드 점검 요청 만들기', ok, `사인파 크기 ${lu.toFixed(2)} LUFS(기준 -9.03) · 숫자 ${f.split('\n').length}줄 · 요청 글 ${p.length}자`);
});
tryit('긴 노래 4분 편집', () => {
  const x = D.fakeVoice(240, 11); const det = []; let total = 0;
  const T = (n, f) => { const [y, t] = ms(f); total += t; det.push(`${n} ${(t / 1000).toFixed(1)}초`); if (y && y.length && y.some((v) => Number.isNaN(v))) throw new Error(n + ' NaN'); };
  T('분석', () => { D.analyze(x); return null; });
  T('음정', () => D.pitchCorrect(x, { strength: 0.7, retuneMs: 40 }, {}));
  T('박자', () => D.quantize(x, 100, 0.5, 0.7, -1, {}));
  T('느낌', () => D.vibe(x, 0, 70));
  T('숨소리', () => D.breathReduce(x));
  check('긴 노래 4분 편집', total < 90000, det.join(' · '));
});
tryit('한 번 누르기 도우미', () => {
  const x = D.fakeVoice(8), z = new Float32Array(x.length + SR * 4); z.set(x, SR * 2);
  const t = D.trimSilence(z), br = D.breathReduce(x);
  check('앞뒤 빈 곳 자르기', t.y.length < z.length - SR * 3.5 && t.start > SR * 1.8, `${(z.length / SR).toFixed(1)}초 → ${(t.y.length / SR).toFixed(1)}초`);
  check('숨소리 줄이기', br.length === x.length && D.peak(br) > D.peak(x) * 0.9, '노래 부분 크기 그대로');
});
tryit('AI 가이드 노래', () => {
  const ly = M.writeLyrics({ keywords: '퇴근길, 라면', mood: '잔잔', seed: 1 });
  const s = M.compose({ genre: '발라드', mood: '잔잔', voice: '여자', lyrics: ly, seed: 1 });
  const [v, t] = ms(() => M.sing(s)); const pt = D.yin(v); let ok = 0;
  for (const nt of s.melody) { const f = pt.f0At((nt.beat + nt.len * 0.5) * s.secPerBeat * SR); if (f > 0 && Math.abs(D.midiOf(f) - nt.midi) < 0.5) ok++; }
  const L = M.lyricLines(s), h = M.hangul('밥');
  check('AI 가이드 노래', ok >= s.melody.length * 0.95 && !v.some(Number.isNaN) && h.cho === 7 && h.jung === 0 && h.jong === 17, `음 ${s.melody.length}개 중 ${ok}개 음 높이 맞음, ${(v.length / SR).toFixed(0)}초 ${t}ms`);
  check('노래방 가사 줄', L.length > 8 && L.every((l, i) => l.t1 > l.t0 && (i === 0 || l.t0 >= L[i - 1].t0)), `${L.length}줄, 첫 줄 ${L[0].t0.toFixed(1)}초 '${L[0].text}'`);
});

tryit('AI 가수 요청 값(집 PC)', () => {
  const A = globalThis.PcAce;
  const ly = M.writeLyrics({ keywords: '퇴근길, 라면', mood: '잔잔', seed: 1 });
  const s = M.compose({ genre: '발라드', mood: '잔잔', voice: '여자', lyrics: ly, seed: 3 });
  const sp = A.spec(s, 'male'), n = A.lineCount(sp);
  const want = s.sections.reduce((k, x) => k + (x.lines || []).filter((l) => l.trim()).length, 0);
  const tok = 'a'.repeat(32), u = 'https://script.google.com/macros/s/AKfyc_test-1/exec';
  const link = 'https://simplevx-ai.github.io/naver-writer/#cl=' + Buffer.from(JSON.stringify({ u, t: tok })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const p = A.parseLink(link), bad1 = A.parseLink('https://evil.example/#cl=' + Buffer.from(JSON.stringify({ u: 'https://evil.example/x', t: tok })).toString('base64')), bad2 = A.parseLink('아무 글');
  const okLink = p && p.u === u && p.t === tok && !bad1 && !bad2;
  check('AI 가수 요청 값(집 PC)', n === want && n > 4 && sp.voice === 'male' && sp.bpm === s.bpm && sp.key === s.key && sp.genre === '발라드' && sp.seed === 3 && okLink && A.MARK === '[단디노래 AI 가수 v1]',
    `가사 ${n}줄(${sp.sections.length}구간), ${sp.bpm}BPM 키 ${sp.key}, 연결 링크 읽기 ${okLink ? '맞음' : '틀림'}(다른 주소·아무 글은 거절)`);
});

lines.unshift(`단디 노래만들기 웹앱 자체 시험 — 통과 ${pass}, 실패 ${fail}, ${((Date.now() - t0) / 1000).toFixed(1)}초`);
console.log(lines.join('\n'));
process.exit(fail ? 1 : 0);

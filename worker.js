/* 무거운 소리 계산은 여기(뒤쪽 일꾼)에서 해서 화면이 멈추지 않게 한다. */
importScripts('dsp.js', 'music.js');
const D = self.Dsp, M = self.Music;

function scaleOf(name) { return name === 'minor' ? D.Minor : name === 'chromatic' ? D.Chromatic : D.Major; }

function step(x, st, info) {
  switch (st.op) {
    case 'gate': return D.noiseGate(x, st.db);
    case 'tune': return D.pitchCorrect(x, Object.assign({}, st.o, { scale: scaleOf(st.o.scaleName) }), info);
    case 'transpose': return D.transpose(x, st.semis, st.formant || 0);
    case 'speed': return D.timeStretch(x, st.speed);
    case 'quantize': return D.quantize(x, st.bpm, st.grid, st.strength, st.start, info);
    case 'nudge': return D.nudge(x, st.ms);
    case 'tone': return D.toneChain(x, st.t);
    case 'normalize': return D.normalize(x, st.db);
    case 'gain': return D.gain(x, st.db);
    case 'fade': return D.fade(x, st.inS, st.outS);
    case 'vibe': return D.vibe(x, st.i, st.amount);
    case 'eq': return D.eq(x, st.lowCut || 0, st.low || 0, st.mid || 0, st.high || 0, st.air || 0);
    case 'echo': return D.reverb(D.delay(x, st.ms || 260, 0.3, st.mix != null ? st.mix : 0.18), 0.75, 0.5, st.rev != null ? st.rev : 0.28);
    case 'breath': return D.breathReduce(x, st.db || 12);
    case 'silence': return new Float32Array(x.length);
    case 'cut': return new Float32Array(0);
    default: throw new Error('모르는 편집: ' + st.op);
  }
}

function midiTrack(pt) { const m = new Float32Array(pt.frames); for (let i = 0; i < pt.frames; i++) m[i] = pt.F0[i] > 0 ? D.midiOf(pt.F0[i]) : 0; return m; }

self.onmessage = (e) => {
  const { id, op, a } = e.data;
  try {
    let r, tr = [];
    if (op === 'edit') {
      const info = {}; const steps = a.steps;
      const f = (seg) => { for (let i = 0; i < steps.length; i++) { self.postMessage({ id, progress: steps[i].label || '' }); seg = step(seg, steps[i], info); } return seg; };
      let y;
      if (a.keepOnly) { y = D.fade(a.x.slice(a.s, a.e), 0.01, 0.01); }
      else if (a.trim) { const t = D.trimSilence(a.x); y = t.y; info.trimStart = t.start; info.trimEnd = t.end; }
      else y = D.applyRegion(a.x, a.s, a.e, f, a.keep);
      r = { y, info }; tr = [y.buffer];
    } else if (op === 'analyze') {
      const pt = D.yin(a.x); const an = D.analyze(a.x, pt); const mt = midiTrack(pt);
      r = { an, midi: mt }; tr = [mt.buffer];
    } else if (op === 'compose') {
      const s = M.compose(a.idea);
      self.postMessage({ id, progress: '반주 만드는 중' });
      const back = M.render(s, true, false), guide = M.render(s, false, true);
      r = { song: s, chart: M.chart(s), back, guide }; tr = [back.buffer, guide.buffer];
    } else if (op === 'sing') {
      self.postMessage({ id, progress: 'AI가 가사를 부르는 중' });
      const y = M.sing(a.song, a.voice); r = { y }; tr = [y.buffer];
    } else if (op === 'metronome') {
      const y = M.metronome(a.bpm, a.bars); r = { y }; tr = [y.buffer];
    } else if (op === 'fake') {
      const y = D.fakeVoice(a.seconds || 12, a.seed || 3, a.bpm || 100); const c = new Float32Array(y); r = { y: c }; tr = [c.buffer];
    } else throw new Error('모르는 일: ' + op);
    self.postMessage({ id, ok: true, r }, tr);
  } catch (err) {
    self.postMessage({ id, ok: false, err: String((err && err.message) || err) });
  }
};

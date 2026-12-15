// 🔎 클로드 점검 요청 만들기 (v1.2.0) — 폰에서는 클로드를 바로 못 부르니, 숫자와 가사를 묶은 글을 복사해 클로드 앱에 붙여 넣는다.
(function (G) {
  'use strict';
  const D = G.Dsp, SR = D.SR, NS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const mid = (m) => { m = Math.round(m); return NS[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); };
  const isHead = (l) => l.startsWith('[') && l.endsWith(']');
  const hangul = (s) => [...s].filter((c) => c >= '가' && c <= '힣').length;
  const lastH = (s) => { const a = [...s].filter((c) => c >= '가' && c <= '힣'); return a.length ? a[a.length - 1] : ' '; };
  const vowel = (c) => (c >= '가' && c <= '힣' ? Math.floor((c.charCodeAt(0) - 0xac00) / 28) % 21 : -1);
  const lyricLines = (t) => (t || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !isHead(l));

  /** 크기(LUFS) — BS.1770 K 거르개 + 400ms 묶음 + 두 번 거르기, 모노 기준 */
  function lufs(x) {
    if (!x || x.length < SR / 2) return -70;
    const bq = (inp, b0, b1, b2, a1, a2) => { const y = new Float64Array(inp.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < inp.length; i++) { const v = b0 * inp[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = inp[i]; y2 = y1; y1 = v; y[i] = v; } return y; };
    let A = Math.pow(10, 4 / 40), w = 2 * Math.PI * 1500 / SR, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, sA = Math.sqrt(A);
    let a0 = (A + 1) - (A - 1) * c + 2 * sA * al;
    let y = bq(x, A * ((A + 1) + (A - 1) * c + 2 * sA * al) / a0, -2 * A * ((A - 1) + (A + 1) * c) / a0, A * ((A + 1) + (A - 1) * c - 2 * sA * al) / a0, 2 * ((A - 1) - (A + 1) * c) / a0, ((A + 1) - (A - 1) * c - 2 * sA * al) / a0);
    w = 2 * Math.PI * 38 / SR; c = Math.cos(w); al = Math.sin(w); a0 = 1 + al;
    y = bq(y, (1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0);
    const blk = Math.floor(0.4 * SR), step = Math.floor(0.1 * SR), ms = [];
    for (let s = 0; s + blk <= y.length; s += step) { let a = 0; for (let i = s; i < s + blk; i++) a += y[i] * y[i]; ms.push(a / blk); }
    const L = (m) => -0.691 + 10 * Math.log10(Math.max(m, 1e-12)), avg = (v) => v.reduce((p, q) => p + q, 0) / v.length;
    const g1 = ms.filter((m) => L(m) > -70); if (!g1.length) return -70;
    const rel = L(avg(g1)) - 10, g2 = g1.filter((m) => L(m) > rel);
    return L(avg(g2.length ? g2 : g1));
  }

  /** 프로그램이 잰 숫자와 가사 */
  function facts(lyrics, song, vocal, ana) {
    const out = [], lines = lyricLines(lyrics);
    if (lines.length) {
      out.push('## 가사 (줄 번호는 구간 이름을 뺀 가사 줄 순서)');
      let n = 0;
      for (const raw of (lyrics || '').replace(/\r/g, '').split('\n').map((l) => l.trim())) {
        if (!raw) continue;
        if (isHead(raw)) { out.push(raw); continue; }
        out.push(`${++n}: ${raw}  (${hangul(raw)}글자, 끝 글자 '${lastH(raw)}')`);
      }
      const cnt = {}; lines.forEach((l) => { cnt[l] = (cnt[l] || 0) + 1; });
      const rep = Object.keys(cnt).filter((k) => cnt[k] > 1).slice(0, 6).map((k) => `'${k}' ${cnt[k]}번`);
      let rhyme = 0; for (let i = 1; i < lines.length; i++) { const v = vowel(lastH(lines[i])); if (v >= 0 && v === vowel(lastH(lines[i - 1]))) rhyme++; }
      const c = lines.map(hangul);
      out.push(`- 가사 줄 ${lines.length}개 · 한 줄 글자 수 평균 ${(c.reduce((p, q) => p + q, 0) / c.length).toFixed(1)} (가장 짧은 ${Math.min(...c)} · 가장 긴 ${Math.max(...c)})`);
      out.push(`- 같은 줄 반복: ${rep.length ? rep.join(', ') : '없음'}`);
      out.push(`- 이웃한 두 줄 끝 모음이 같은 곳(운): ${rhyme}곳 / ${Math.max(0, lines.length - 1)}곳`, '');
    }
    if (song) {
      const spb = song.secPerBeat, total = song.totalBars * 4 * spb, ts = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
      out.push('## 작곡 (작곡 기능으로 만든 것, 4/4박자)');
      out.push(`- 장르 ${song.genre} · 분위기 ${song.mood} · 빠르기 ${song.bpm} BPM · 키 ${NS[song.key]} ${song.minor ? '단조' : '장조'} · ${song.totalBars}마디 · 약 ${Math.floor(total / 60)}분 ${Math.floor(total % 60)}초`);
      for (const s of song.sections) {
        const mel = song.melody.filter((m) => m.beat >= s.startBar * 4 && m.beat < (s.startBar + s.bars) * 4), ms = mel.map((m) => m.midi);
        out.push(`- ${s.name}: ${ts(s.startBar * 4 * spb)}부터 ${s.bars}마디 · 코드 ${s.chords.join(' ')}` + (ms.length ? ` · 멜로디 ${mid(Math.min(...ms))}~${mid(Math.max(...ms))} 평균 ${mid(ms.reduce((p, q) => p + q, 0) / ms.length)} · 음 ${ms.length}개` : ''));
      }
      const ch = song.sections.find((s) => s.name.includes('후렴')), intro = song.sections.find((s) => s.name === '인트로');
      out.push('- 첫 후렴 시작: ' + (ch ? `${Math.round(ch.startBar * 4 * spb)}초` : '후렴 없음'));
      out.push('- 노래(목소리) 시작 전 인트로: ' + (intro ? `${Math.round(intro.bars * 4 * spb)}초` : '없음'));
      if (song.melody.length) {
        const m = song.melody.map((n) => n.midi), lo = Math.min(...m), hi = Math.max(...m), j = m.slice(1).map((v, i) => Math.abs(v - m[i]));
        out.push(`- 멜로디 전체 음역 ${mid(lo)}~${mid(hi)} (${hi - lo}반음) · 이웃 음 사이 평균 ${(j.reduce((p, q) => p + q, 0) / Math.max(1, j.length)).toFixed(1)}반음 · 큰 도약(7반음 넘게) ${j.filter((v) => v > 7).length}번`);
      }
      out.push('');
    }
    if (vocal && vocal.length > SR && ana) {
      const a = ana;
      out.push('## 내 녹음(편집한 목소리) — 프로그램이 잰 값');
      out.push(`- 길이 ${Math.floor(a.seconds / 60)}분 ${Math.floor(a.seconds % 60)}초 · 목소리가 나는 비율 ${Math.round(a.voicedRatio * 100)}%`);
      out.push(`- 키(추정) ${NS[a.key]} ${a.isMinor ? '단조' : '장조'} (확실한 정도 ${a.keyConf.toFixed(2)})` + (song ? ` · 작곡 키 ${NS[song.key]}와 ${a.key === song.key ? '같음' : '다름'}` : ''));
      out.push(`- 음정: 가장 가까운 음에서 평균 ${Math.round(a.centsOff)}센트 어긋남 (100센트 = 반음, 20 안이면 잘 맞음)`);
      if (a.highMidi > 0) out.push(`- 실제로 낸 음역 ${mid(a.lowMidi)}~${mid(a.highMidi)}`);
      out.push(`- 박자: 빠르기(추정) ${a.bpm > 0 ? Math.round(a.bpm) + ' BPM' : '모름'}` + (song ? ` (작곡 ${song.bpm})` : '') + ` · 박자 칸에서 평균 ${Math.round(a.timingMs)}ms 어긋남 (30 안이면 잘 맞음) · 음 시작 ${a.onsets}개`);
      out.push(`- 크기: 통합 크기 ${lufs(vocal).toFixed(1)} LUFS(모노 기준) · 최고값 ${a.peakDb.toFixed(1)} dBFS · 소리 찢어짐(클리핑) ${a.clips}곳`);
      out.push(`- 목소리 평균 ${Math.round(a.voiceDb)} dB · 쉬는 곳 잡음 ${Math.round(a.noiseDb)} dB (목소리와 차이 ${Math.round(a.voiceDb - a.noiseDb)} dB, 40 넘으면 깨끗)`, '');
    }
    return out.length ? out.join('\n').trim() : '(점검할 가사·작곡·녹음이 없음)';
  }

  /** 클로드 앱에 붙여 넣을 점검 요청 (PC판과 같은 양식) */
  function prompt(f, ask) {
    return [
      '너는 한국 음원 시장을 잘 아는 현업 작사가·작곡가·편곡가·믹싱 엔지니어·A&R 팀이야.',
      '내가 직접 쓴 가사, 직접 만든 곡, 직접 부른 녹음을 음원으로 낸다고 생각하고 기본 점검해 줘.',
      "너는 소리를 직접 듣지 못하니, 아래 '프로그램이 잰 숫자'와 가사·코드 정보만 근거로 판단해. 숫자로 알 수 없는 것은 '들어 보고 확인'이라고 써.",
      '2026년 지금 사람들이 좋아하는 흐름(한국 음원 차트·스포티파이·숏폼에서 뜨는 곡의 길이, 첫 후렴까지 걸리는 시간, 빠르기, 장르, 가사 경향)은 웹 검색이 되면 2~3번만 찾아 확인하고 출처 이름을 짧게 적어. 검색이 안 되면 아는 흐름으로 판단하고 확실하지 않으면 \'확인 필요\'라고 써.',
      '지킬 것:',
      '- 이 곡은 내 곡이다. 특정 곡·가수를 따라 하라거나 그 멜로디·가사를 가져오라는 조언은 하지 마. 다른 노래 가사를 인용하지 마. 장르의 일반적인 특징으로만 설명해.',
      '- 바로 고칠 수 있게 구체적으로: 어느 줄·어느 구간·몇 초·어떤 숫자로. 칭찬은 한 줄만.',
      '- 쉬운 한국어 짧은 문장. 전문 용어는 괄호로 쉽게 풀어.',
      '- 고칠 곳 줄 끝에 어디서 고치는지 하나만: {작사:줄번호} {작곡} {편집:음정} {편집:박자} {편집:음색} {편집:느낌} {편집:잡음} {편집:크기} {편집:숨소리}',
      '',
      '답 양식 (대괄호 제목 그대로, 항목은 \'- \'로 시작):',
      '[점수]\n요즘흐름=숫자(0~10)\n가사=숫자\n작곡편곡=숫자\n녹음믹스=숫자\n완성도=숫자',
      '[먼저 고칠 3가지]\n- 가장 효과 큰 것부터 3줄',
      '[① 요즘 흐름과 맞나]\n- 장르·곡 길이·첫 후렴까지 시간·인트로 길이·빠르기를 2026년 흐름과 비교 3~5줄',
      '[② 작사가 눈으로 고칠 곳]\n- 훅(귀에 남는 한 줄), 반복, 발음(부르기 어려운 받침·소리), 운율, 뻔한 표현을 3~6줄. 고친 예시 문장을 함께',
      '[③ 작곡가·편곡가 눈으로 고칠 곳]\n- 코드 진행, 멜로디(후렴이 1절보다 올라가는지, 도약), 구성, 음역을 3~6줄',
      '[④ 음원으로 낸다면 녹음·믹스]\n- 음정, 박자, 크기(음원 사이트는 보통 -14 LUFS 안팎으로 맞춰 재생), 잡음, 찢어짐을 3~5줄',
      '[⑤ 넣으면 좋은 것]\n- 2~4줄',
      '[한 줄 총평]\n- 한 줄',
      ask && ask.trim() ? `\n내가 특히 궁금한 것: ${ask.trim()} (해당하는 칸에 답해 줘)` : '',
      '',
      '=== 프로그램이 잰 숫자와 가사 ===',
      f,
    ].join('\n');
  }

  G.Review = { lufs, facts, prompt, lyricLines };
})(typeof self !== 'undefined' ? self : globalThis);

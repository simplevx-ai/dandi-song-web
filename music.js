/* 단디 노래만들기 — 키워드 작사 + 아이디어 작곡 + 반주 소리 만들기 + MIDI. PC판 Lyrics.cs·Composer.cs를 옮긴 것. */
(function (G) {
  'use strict';
  const D = G.Dsp, SR = D.SR;

  // 같은 씨앗이면 같은 결과가 나오는 난수
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    return { next, int: (a, b) => a + Math.floor(next() * (b - a)), pick: (arr) => arr[Math.floor(next() * arr.length)], shuffle: (arr) => arr.map((v) => [next(), v]).sort((p, q) => p[0] - q[0]).map((p) => p[1]) };
  }
  const hash = (str) => { let h = 2166136261; for (const ch of String(str || '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

  // ═════════ 작사 ═════════
  const Structures = ['1절-후렴 (짧게)', '1절-후렴-2절-후렴 (보통)', '1절-후렴-2절-후렴-브릿지-후렴 (길게)'];

  function hasBatchim(w) {
    if (!w) return false; const c = w.charCodeAt(w.length - 1);
    if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 !== 0;
    return 'lmnrLMNR136780'.indexOf(w[w.length - 1]) >= 0;
  }
  function J(w, pair) {
    const p = pair.split('/');
    if (pair === '으로/로') { const c = w.charCodeAt(w.length - 1), rieul = c >= 0xac00 && (c - 0xac00) % 28 === 8; return w + (hasBatchim(w) && !rieul ? '으로' : '로'); }
    if (pair === '이여/여') return w + (hasBatchim(w) ? '이여' : '여');
    return w + (hasBatchim(w) ? p[0] : p[1]);
  }
  function endClass(line) {
    const t = line.replace('(yeah)', '').replace(/[\s.!?~()]+$/, '');
    if (!t) return '';
    const c = t.charCodeAt(t.length - 1);
    if (c < 0xac00 || c > 0xd7a3) return t[t.length - 1];
    const v = Math.floor(((c - 0xac00) % 588) / 28);
    if (v === 0 || v === 2 || v === 9) return '아'; if (v === 4 || v === 6) return '어'; if (v === 20) return '이';
    if (v === 1 || v === 5 || v === 3 || v === 7) return '애'; if (v === 8 || v === 12) return '오'; if (v === 13 || v === 17) return '우';
    return '기타' + v;
  }

  const Banks = {
    '밝음': { time: ['아침', '햇살 좋은 오후', '주말 아침', '봄날 오후'], place: ['골목길', '공원', '옥상', '바닷가'], noun: ['햇살', '웃음', '바람', '꽃잎', '하늘'], feel: ['반짝이는', '따뜻한', '눈부신'] },
    '설렘': { time: ['첫눈 오는 밤', '퇴근길', '늦은 저녁', '어느 봄날'], place: ['카페 창가', '버스 정류장', '횡단보도', '너의 집 앞'], noun: ['두근거림', '눈빛', '미소', '향기'], feel: ['수줍은', '간지러운', '달콤한'] },
    '잔잔': { time: ['새벽', '조용한 밤', '비 갠 오후', '늦은 오후'], place: ['창가', '오래된 방', '강변', '작은 골목'], noun: ['불빛', '노을', '숨결', '커피 향'], feel: ['고요한', '포근한', '느린'] },
    '슬픔': { time: ['비 오는 밤', '늦은 새벽', '차가운 겨울', '그날 밤'], place: ['텅 빈 방', '그 골목', '정류장', '우리 자리'], noun: ['눈물', '그림자', '빈자리', '추억'], feel: ['아픈', '흐릿한', '시린'] },
    '신남': { time: ['금요일 밤', '한여름', '오늘 밤', '주말 밤'], place: ['무대 위', '거리', '바닷가', '도시 한가운데'], noun: ['리듬', '불빛', '함성', '파도'], feel: ['뜨거운', '신나는', '멈출 수 없는'] },
    '웅장': { time: ['동트는 새벽', '폭풍 속', '마지막 밤', '새로운 아침'], place: ['끝없는 길', '높은 산', '거친 바다', '광야'], noun: ['깃발', '약속', '별빛', '심장'], feel: ['뜨거운', '굳센', '거대한'] },
  };
  // A=어느 분위기나, P=밝은 쪽, S=슬프거나 잔잔한 쪽
  const VerseT = [['{time}, {place}에 서서', 'A'], ['{k}{을} 가만히 불러 봐', 'A'], ['{feel} {n} 사이로 네가 보여', 'A'], ['아무 말 없이 {n}만 바라봐', 'S'], ['그때 우리 {k} 얘기를 했지', 'A'], ['{n} 같던 너의 웃음이 생각나', 'A'],
    ['내 맘속 {k}{은} 아직 그대로야', 'A'], ['{time}마다 {k}{이} 찾아와', 'A'], ['한 걸음씩 {k}에게 걸어가', 'P'], ['{feel} 바람이 나를 스쳐 가', 'A'], ['멈춰 있던 시간이 다시 흘러', 'P'], ['{n} 하나 손에 꼭 쥐고서', 'A'],
    ['너 없는 {place}{은} 너무 넓어', 'S'], ['괜히 웃다가 또 울컥하지', 'S'], ['{k} 생각에 잠 못 드는 밤이지', 'A'], ['{k2}{와} 함께 걷던 그 길', 'A'], ['{k2} 냄새가 아직 남아 있어', 'S'], ['{k2}{을} 품고 오늘을 달려', 'P'],
    ['숨겨 둔 말이 입가에 맴돌아', 'A'], ['{place} 위로 {n}{이} 내려와', 'A'], ['발끝까지 {n}{이} 차올라', 'P'], ['익숙한 노래가 흘러나와', 'A'], ['지워도 자꾸만 떠올라', 'S'], ['두 손을 펴고 크게 외쳐', 'P']];
  const HookT = [['{k}, {k}, 내 노래가 돼 줘', 'A'], ['{k}{이} 부르면 난 달려가', 'P'], ['오늘도 난 {k}{을} 노래해', 'A'], ['{feel} {k}, 그게 바로 너야', 'A'], ['잊지 마, 우리의 {k}', 'A'], ['{k}{을} 안고 날아올라', 'P'],
    ['{k}{을} 놓지 못해 난', 'S'], ['다시 한 번 {k}, 그 자리로', 'A'], ['{n}처럼 빛나는 {k}', 'P'], ['내 맘 가득 {k}{이} 번져가', 'A'], ['{k} 하나면 충분해', 'A'], ['아직도 {k}{이} 나를 불러', 'S']];
  const ChorusFill = [['너에게 닿을 때까지', 'A'], ['이 밤이 끝나지 않게', 'A'], ['세상이 멈춘 것처럼', 'A'], ['멀어져도 난 여기 있어', 'S'], ['두 눈을 감아도 보여', 'A'], ['함께라면 두렵지 않아', 'P'], ['{feel} 우리의 노래', 'A'], ['한 번 더 안아 줄래', 'S']];
  const BridgeT = ['혹시 언젠가 다시 만나면', '웃으며 {k}{을} 말할게', '{feel} 그날의 {n}처럼', '끝이 아닌 시작이라고', '돌아보면 다 {k}였어', '조금 늦어도 괜찮아', '이 노래가 닿기를', '{k2}{을} 기억해 줘'];

  function writeLyrics(o) {
    o = Object.assign({ keywords: '', mood: '잔잔', genre: '발라드', structure: Structures[1], seed: 1, rhyme: true }, o || {});
    const r = rng(o.seed * 131 + (hash(o.keywords) % 997));
    const keys = [...new Set(String(o.keywords || '').split(/[,，/·\n ]+/).map((s) => s.trim()).filter(Boolean))];
    if (!keys.length) keys.push('너');
    const k = keys[0], k2 = keys[1] || keys[0], k3 = keys[2] || k2;
    const bank = Banks[o.mood] || Banks['잔잔'], mood = o.mood === '슬픔' || o.mood === '잔잔' ? 'S' : 'P';
    // 자리 표시 {을}{이}{은}{와} → 받침 있으면 앞, 없으면 뒤 (을/를, 이/가, 은/는, 과/와)
    const used = new Set(), pairOf = { '을': '을/를', '이': '이/가', '은': '은/는', '와': '과/와' };
    const fill = (t, kk) => {
      t = t.replace('{time}', r.pick(bank.time)).replace('{place}', r.pick(bank.place)).replace('{n}', r.pick(bank.noun)).replace('{feel}', r.pick(bank.feel));
      for (const [slot, w] of [['{k}', kk], ['{k2}', k2]]) for (const mk in pairOf) t = t.split(slot + '{' + mk + '}').join(J(w, pairOf[mk]));
      t = t.split('{k}').join(kk).split('{k2}').join(k2);
      return t.replace(/(\S+)\{(을|이|은|와)\}/g, (_, w, j) => J(w, pairOf[j]));
    };
    const lines = (src, n, kk, rhyme) => {
      const c = r.shuffle(src.filter((x) => x[1] === 'A' || x[1] === mood)); const res = [];
      while (res.length < n && c.length) {
        let pick = c[0];
        if (rhyme && res.length % 2 === 1) { const want = endClass(res[res.length - 1]); const same = c.find((x) => endClass(fill(x[0], kk)) === want); if (same) pick = same; }
        c.splice(c.indexOf(pick), 1);
        const line = fill(pick[0], kk); if (!used.has(line)) { used.add(line); res.push(line); }
      }
      return res;
    };
    let verse1 = lines(VerseT, 4, k, o.rhyme), verse2 = lines(VerseT, 4, k3, o.rhyme);
    const hooks = lines(HookT, 2, k, false), fills = lines(ChorusFill, 2, k, false);
    const chorus = [hooks[0], fills[0], hooks[1] || hooks[0], fills[1] || fills[0]];
    if (o.genre === '트로트') chorus[0] = '아~ ' + J(k, '이여/여') + ', ' + chorus[0];
    if (o.genre === '댄스팝') chorus.push('Oh-oh-oh, ' + k + ' 오늘 밤');
    if (o.genre === '힙합') { const y = (l, i) => (i % 2 === 1 ? l + ' (yeah)' : l); verse1 = verse1.map(y); verse2 = verse2.map(y); }
    const bridge = r.shuffle(BridgeT).slice(0, 4).map((b) => fill(b, k));
    const out = []; const sec = (name, ls) => { out.push('[' + name + ']', ...ls, ''); };
    sec('1절', verse1); sec('후렴', chorus);
    if (!o.structure.startsWith('1절-후렴 ')) { sec('2절', verse2); sec('후렴', chorus); }
    if (o.structure.includes('브릿지')) { sec('브릿지', bridge); sec('후렴', chorus); }
    return out.join('\n').trim();
  }

  const syllables = (line) => Array.from(String(line)).filter((c) => { const u = c.charCodeAt(0); return (u >= 0xac00 && u <= 0xd7a3) || /[A-Za-z0-9]/.test(c); });

  function countReport(lyrics) {
    return String(lyrics || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      if (l.startsWith('[')) return { head: l };
      const n = syllables(l).length;
      return { n, line: l, tip: n > 14 ? '길어요(빠르게 불러야 함)' : n < 5 ? '짧아요(길게 끌어도 좋음)' : '' };
    });
  }

  // ═════════ 작곡 ═════════
  const Genres = ['발라드', '댄스팝', '트로트', '힙합', '록', '어쿠스틱', '시티팝', 'R&B'];
  const Moods = ['밝음', '설렘', '잔잔', '슬픔', '신남', '웅장'];
  const Lengths = ['짧게(약 1분)', '보통(약 2분)', '길게(약 3분)'];
  const GenreHelp = {
    '발라드': '느린 피아노 노래. 감정을 길게 끌며 부르기 좋음. 추천 빠르기 68~78', '댄스팝': '쿵쿵 4박 킥, 밝고 신나는 노래. 추천 빠르기 118~128',
    '트로트': '쿵짝 쿵짝 2박 느낌, 꺾는 맛. 단조가 잘 어울림. 추천 빠르기 120~130', '힙합': '붐뱁 드럼 위에 랩·노래. 추천 빠르기 86~96',
    '록': '기타 소리, 힘 있게 지르는 노래. 추천 빠르기 120~140', '어쿠스틱': '통기타 치며 부르는 느낌. 추천 빠르기 90~110',
    '시티팝': '세련된 7화음, 통통 튀는 베이스. 추천 빠르기 100~115', 'R&B': '부드럽고 끈적한 그루브. 추천 빠르기 70~85',
  };
  function defaultBpm(g, mood, r) {
    let b = { '발라드': 72, '댄스팝': 122, '트로트': 126, '힙합': 90, '록': 128, '어쿠스틱': 98, '시티팝': 106, 'R&B': 76 }[g] || 100;
    if (mood === '신남') b += 8; else if (mood === '잔잔' || mood === '슬픔') b -= 6;
    return b + (r ? r.int(-2, 3) : 0);
  }
  function progs(mood, minor, genre) {
    if (minor) {
      if (genre === '트로트') return [[1, 4, 5, 1], [1, 1, 4, 5], [1, 6, 4, 5]];
      if (mood === '웅장') return [[1, 6, 3, 7], [6, 7, 1, 1], [1, 7, 6, 5]];
      if (mood === '신남') return [[1, 6, 7, 1], [1, 7, 6, 7]];
      return [[1, 6, 3, 7], [1, 4, 7, 3], [6, 7, 1, 1], [1, 7, 6, 5]];
    }
    return ({
      '밝음': [[1, 5, 6, 4], [1, 4, 5, 1], [1, 6, 4, 5]], '설렘': [[4, 5, 3, 6], [4, 5, 6, 1], [1, 3, 4, 5]], '잔잔': [[1, 3, 4, 5], [1, 6, 2, 5], [4, 1, 4, 5]],
      '슬픔': [[6, 4, 1, 5], [1, 5, 6, 3, 4, 1, 4, 5], [6, 5, 4, 3]], '신남': [[1, 5, 6, 4], [6, 4, 1, 5], [4, 5, 1, 1]], '웅장': [[6, 4, 1, 5], [1, 5, 6, 4], [4, 5, 6, 6]],
    })[mood] || [[1, 5, 6, 4]];
  }
  const sevenths = (g) => g === '시티팝' || g === 'R&B' || g === '힙합';
  function chordNotes(key, minor, degree, seventh) {
    const sc = minor ? D.Minor : D.Major, d = degree - 1, l = [];
    for (let k = 0; k < (seventh ? 4 : 3); k++) { const idx = d + 2 * k; l.push(key + sc[idx % 7] + 12 * Math.floor(idx / 7)); }
    if (minor && degree === 5) l[1] += 1;
    return l;
  }
  function chordName(n) {
    const root = n[0] % 12, third = n[1] - n[0], fifth = n[2] - n[0];
    let q = third === 3 ? (fifth === 6 ? 'dim' : 'm') : '';
    if (n.length > 3) { const sev = n[3] - n[0]; q += sev === 11 ? (q === '' ? 'maj7' : '(maj7)') : '7'; if (q === 'dim7') q = 'm7b5'; }
    return D.NoteShort[root] + q;
  }
  function parseChord(s) {
    s = String(s || '').trim(); if (!s) return null;
    const acc = s.length > 1 && (s[1] === '#' || s[1] === 'b');
    let nm = acc ? s.slice(0, 2) : s[0].toUpperCase();
    nm = nm.charAt(0).toUpperCase() + nm.slice(1);
    nm = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' }[nm] || nm;
    const root = D.NoteShort.indexOf(nm); if (root < 0) return null;
    const q = s.slice(acc ? 2 : 1), m = q.startsWith('m') && !q.startsWith('maj'), dim = q.startsWith('dim');
    const l = [root + 48, root + 48 + (m || dim ? 3 : 4), root + 48 + (dim ? 6 : 7)];
    if (q.includes('maj7')) l.push(root + 59); else if (q.includes('7')) l.push(root + 58);
    return l;
  }
  function parseLyricSections(lyrics) {
    const res = []; if (!String(lyrics || '').trim()) return res;
    let cur = null, lines = [];
    for (const raw of String(lyrics).replace(/\r/g, '').split('\n')) {
      const t = raw.trim(); if (!t) continue;
      if (t.startsWith('[') && t.endsWith(']')) {
        if (cur) { cur.lines = lines; if (lines.length) res.push(cur); }
        let nm = t.replace(/^\[|\]$/g, '').trim(); const lo = nm.toLowerCase();
        if (nm.includes('후렴') || lo.includes('chorus')) nm = '후렴'; else if (nm.includes('브릿지') || lo.includes('bridge')) nm = '브릿지';
        else if (nm.includes('2')) nm = '2절'; else if (nm.includes('1') || nm.includes('절') || lo.includes('verse')) nm = '1절';
        cur = { name: nm }; lines = [];
      } else { if (!cur) cur = { name: '1절' }; lines.push(t); }
    }
    if (cur) { cur.lines = lines; if (lines.length) res.push(cur); }
    const seen = new Set(); for (const x of res) { if (x.name === '1절' && seen.has('1절')) x.name = '2절'; seen.add(x.name); }
    return res;
  }

  function compose(idea) {
    idea = Object.assign({ genre: '발라드', mood: '잔잔', voice: '남자', bpm: 0, key: -1, minor: -1, length: '보통', seed: 1, lyrics: '', lowMidi: 0, highMidi: 0, customChords: '' }, idea || {});
    const r = rng(idea.seed * 7919 + (hash(idea.genre) % 1000));
    const s = { idea, genre: idea.genre, mood: idea.mood, sections: [], melody: [], chords: [], bass: [], drums: [] };
    s.minor = idea.minor === 1 || (idea.minor === -1 && (idea.genre === '트로트' || (idea.mood === '슬픔' && r.int(0, 2) === 0) || (idea.mood === '웅장' && r.int(0, 2) === 0)));
    s.key = idea.key >= 0 ? idea.key : (idea.voice === '여자' ? r.pick([0, 2, 4, 5, 7]) : r.pick([7, 9, 10, 0, 2]));
    s.bpm = idea.bpm > 0 ? idea.bpm : defaultBpm(idea.genre, idea.mood, r);
    const sev = sevenths(idea.genre);
    const lyricSecs = parseLyricSections(idea.lyrics), plan = [];
    const li = String(idea.length).startsWith('짧') ? 0 : String(idea.length).startsWith('길') ? 2 : 1;
    if (lyricSecs.length) { plan.push(['인트로', 4]); for (const ls of lyricSecs) plan.push([ls.name, Math.max(4, Math.floor((ls.lines.length * 2 + 3) / 4) * 4)]); plan.push(['아웃트로', 4]); }
    else if (li === 0) plan.push(['인트로', 4], ['1절', 8], ['후렴', 8], ['아웃트로', 4]);
    else if (li === 1) plan.push(['인트로', 4], ['1절', 8], ['후렴', 8], ['간주', 4], ['2절', 8], ['후렴', 8], ['아웃트로', 4]);
    else plan.push(['인트로', 4], ['1절', 8], ['전개', 4], ['후렴', 8], ['간주', 4], ['2절', 8], ['전개', 4], ['후렴', 8], ['브릿지', 8], ['후렴', 8], ['아웃트로', 4]);
    const ps = progs(idea.mood, s.minor, idea.genre), verseP = r.pick(ps), chorusP = r.pick(ps), bridgeP = s.minor ? [6, 7, 3, 5] : [4, 5, 3, 6];
    let custom = null;
    if (String(idea.customChords || '').trim()) { custom = idea.customChords.split(/[\s,\-|]+/).filter(Boolean).map(parseChord).filter(Boolean); if (!custom.length) custom = null; }
    let bar = 0;
    for (const [name, bars] of plan) {
      const sec = { name, bars, startBar: bar, degrees: [], chords: [], lines: null };
      const p = name.includes('후렴') ? chorusP : name.includes('브릿지') || name.includes('전개') ? bridgeP : verseP;
      for (let b = 0; b < bars; b++) {
        let notes;
        if (custom) { notes = custom[b % custom.length]; sec.degrees.push(0); }
        else { let dg = p[b % p.length]; if (name === '아웃트로' && b === bars - 1) dg = 1; sec.degrees.push(dg); notes = chordNotes(s.key + 48, s.minor, dg, sev); }
        sec.chords.push(chordName(notes));
      }
      const ls = lyricSecs.find((x) => x.name === name && x.lines && !x.used); if (ls) { sec.lines = ls.lines; ls.used = true; }
      s.sections.push(sec); bar += bars;
    }
    s.totalBars = bar; s.secPerBeat = 60 / s.bpm;
    for (const sec of s.sections) for (let b = 0; b < sec.bars; b++) arrangeBar(s, sec, b, custom ? custom[b % custom.length] : chordNotes(s.key + 48, s.minor, sec.degrees[b], sev), r);
    makeMelody(s, r);
    s.summary = `장르 ${s.genre} · 분위기 ${s.mood} · 빠르기 ${s.bpm} BPM · 키 ${D.NoteNames[s.key]} ${s.minor ? '단조' : '장조'} · ${s.totalBars}마디 · 약 ${Math.round(s.totalBars * 4 * s.secPerBeat)}초`;
    return s;
  }
  const solfege = (m) => ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'][((m % 12) + 12) % 12];

  /** 코드표·가사 음 이름(구간별) */
  function chart(s) {
    return s.sections.map((sec) => {
      const rows = []; for (let b = 0; b < sec.bars; b += 4) rows.push(sec.chords.slice(b, b + 4));
      let sung = [];
      if (sec.lines) {
        const mel = s.melody.filter((n) => n.syl && n.beat >= sec.startBar * 4 && n.beat < (sec.startBar + sec.bars) * 4); let k = 0;
        sung = sec.lines.map((line) => syllables(line).map((c) => { const t = k < mel.length ? c + '(' + solfege(mel[k].midi) + ')' : c; k++; return t; }).join(' '));
      }
      return { name: sec.name, bars: sec.bars, rows, sung };
    });
  }

  function arrangeBar(s, sec, b, ch, r) {
    const t0 = (sec.startBar + b) * 4, g = s.genre, intro = sec.name === '인트로', outro = sec.name === '아웃트로', lastBar = outro && b === sec.bars - 1;
    const root = ch[0] % 12; let bassNote = 36 + root; if (bassNote > 45) bassNote -= 12;
    const C = (beat, len, v, ...ns) => { for (const n of ns) s.chords.push({ beat: t0 + beat, len, midi: n, vel: v }); };
    const B = (beat, len, m, v = 0.85) => s.bass.push({ beat: t0 + beat, len, midi: m, vel: v });
    const Dr = (beat, m, v) => s.drums.push({ beat: t0 + beat, len: 0.25, midi: m, vel: v });
    const up = ch.map((n) => n + 12);
    if (lastBar) { C(0, 4, 0.7, ...up); B(0, 4, bassNote); Dr(0, 36, 0.9); Dr(0, 49, 0.6); return; }
    const drumsOn = !(intro && (g === '발라드' || g === '어쿠스틱' || g === 'R&B')) && !(sec.name.includes('1절') && b < 4 && g === '발라드');
    switch (g) {
      case '발라드':
        for (let i = 0; i < 8; i++) C(i * 0.5, 0.5, 0.55, up[i % up.length] + (i === 4 ? 12 : 0));
        C(0, 4, 0.35, ...ch); B(0, 2, bassNote, 0.7); B(2, 2, bassNote + (r.int(0, 3) === 0 ? 7 : 0), 0.65);
        if (drumsOn) { Dr(0, 36, 0.7); Dr(2, 38, 0.5); Dr(2.5, 36, 0.4); for (let i = 0; i < 4; i++) Dr(i, 42, 0.25); }
        break;
      case '댄스팝':
        for (let i = 0; i < 4; i++) C(i + 0.5, 0.35, 0.6, ...up);
        for (let i = 0; i < 8; i++) B(i * 0.5, 0.4, bassNote + (i % 2 === 1 ? 12 : 0), 0.8);
        if (drumsOn) { for (let i = 0; i < 4; i++) { Dr(i, 36, 0.95); Dr(i + 0.5, 42, 0.5); } Dr(1, 39, 0.8); Dr(3, 39, 0.8); Dr(1, 38, 0.5); Dr(3, 38, 0.5); }
        break;
      case '트로트':
        for (let i = 0; i < 4; i++) { B(i, 0.45, i % 2 === 0 ? bassNote : bassNote + 7, 0.9); C(i + 0.5, 0.35, 0.6, ...up); }
        if (drumsOn) for (let i = 0; i < 4; i++) { Dr(i, 36, i % 2 === 0 ? 0.9 : 0.6); Dr(i + 0.5, 38, 0.55); Dr(i + 0.5, 42, 0.4); }
        break;
      case '힙합':
        C(0, 4, 0.5, ...up); B(0, 0.75, bassNote, 0.9); B(1.75, 0.5, bassNote, 0.7); B(2.5, 1.2, bassNote, 0.85);
        if (drumsOn) { Dr(0, 36, 0.95); Dr(1.75, 36, 0.7); Dr(2.5, 36, 0.85); Dr(1, 38, 0.9); Dr(3, 38, 0.9); for (let i = 0; i < 8; i++) Dr(i * 0.5 + (i % 2 === 1 ? 0.08 : 0), 42, i % 2 === 0 ? 0.45 : 0.3); }
        break;
      case '록':
        for (let i = 0; i < 8; i++) C(i * 0.5, 0.45, 0.7, ch[0], ch[0] + 7, ch[0] + 12);
        for (let i = 0; i < 8; i++) B(i * 0.5, 0.45, bassNote, 0.85);
        if (drumsOn) { Dr(0, 36, 0.95); Dr(1.5, 36, 0.7); Dr(2, 36, 0.9); Dr(1, 38, 0.95); Dr(3, 38, 0.95); for (let i = 0; i < 8; i++) Dr(i * 0.5, 42, 0.45); if (b === 0) Dr(0, 49, 0.6); }
        break;
      case '어쿠스틱':
        for (const x of [0, 1, 1.5, 2.5, 3, 3.5]) C(x, 0.9, x % 1 === 0 ? 0.65 : 0.45, ...up);
        B(0, 2, bassNote, 0.6); B(2, 2, bassNote + 7 > 47 ? bassNote - 5 : bassNote + 7, 0.55);
        if (drumsOn) { Dr(0, 36, 0.6); Dr(2, 36, 0.5); Dr(1, 37, 0.5); Dr(3, 37, 0.5); }
        break;
      case '시티팝': {
        C(0, 1.4, 0.55, ...up); C(1.5, 0.4, 0.45, ...up); C(2.5, 1.4, 0.5, ...up);
        const bp = [0, 0.75, 1.5, 2, 2.75, 3.5], off = [0, 12, 7, 0, 12, 10]; for (let i = 0; i < bp.length; i++) B(bp[i], 0.3, bassNote + off[i], 0.8);
        if (drumsOn) { Dr(0, 36, 0.85); Dr(2.5, 36, 0.7); Dr(1, 38, 0.8); Dr(3, 38, 0.8); for (let i = 0; i < 16; i++) Dr(i * 0.25, 42, i % 2 === 0 ? 0.35 : 0.2); }
        break;
      }
      default: // R&B
        C(0, 4, 0.45, ...up); B(0, 1.5, bassNote, 0.8); B(1.5, 0.5, bassNote + 12, 0.5); B(2.5, 1.5, bassNote + 7 > 47 ? bassNote - 5 : bassNote + 7, 0.7);
        if (drumsOn) { Dr(0, 36, 0.85); Dr(2.75, 36, 0.6); Dr(1, 39, 0.7); Dr(3, 39, 0.7); for (let i = 0; i < 8; i++) Dr(i * 0.5, 42, 0.3); Dr(3.75, 42, 0.25); }
    }
  }

  const RhythmBank = [[1, 0, 1, 1, 0, 1, 1, 0], [1, 1, 1, 0, 1, 1, 0, 0], [0, 1, 1, 1, 1, 0, 1, 0], [1, 0, 1, 0, 1, 1, 1, 0], [1, 1, 0, 1, 1, 0, 1, 0]];
  const RhythmLong = [[1, 0, 0, 1, 0, 1, 0, 0], [1, 0, 1, 0, 1, 0, 0, 0], [0, 1, 0, 1, 1, 0, 0, 0], [1, 0, 0, 0, 1, 0, 1, 0]];

  function makeMelody(s, r) {
    const sc = s.minor ? D.Minor : D.Major, inScale = (m) => sc.indexOf(((m - s.key) % 12 + 12) % 12) >= 0;
    const lo = s.idea.lowMidi > 0 ? s.idea.lowMidi : (s.idea.voice === '여자' ? 57 : 48);
    const hi = s.idea.highMidi > lo + 7 ? s.idea.highMidi : lo + 17;
    let pool = []; for (let m = Math.floor(lo); m <= Math.floor(hi); m++) if (inScale(m)) pool.push(m);
    if (pool.length < 5) for (let m = 48; m <= 67; m++) if (inScale(m)) pool.push(m);
    let prev = pool[Math.floor(pool.length / 3)];
    for (const sec of s.sections) {
      if (sec.name === '인트로' || sec.name === '간주' || sec.name === '아웃트로') continue;
      const chorus = sec.name.includes('후렴');
      const lowI = chorus ? Math.floor(pool.length / 3) : 0, highI = chorus ? pool.length - 1 : Math.max(4, Math.floor(pool.length * 2 / 3));
      if (sec.lines && sec.lines.length) {
        for (let li = 0; li < sec.lines.length; li++) {
          const syl = syllables(sec.lines[li]), n = syl.length; if (!n) continue;
          const start = (sec.startBar + li * 2) * 4; if (start >= (sec.startBar + sec.bars) * 4) break;
          const unit = n > 14 ? 0.25 : 0.5, slots = Math.floor(8 / unit) - (unit === 0.5 ? 2 : 4);
          let pos = [];
          if (n >= slots) for (let k = 0; k < n; k++) pos.push(Math.floor(k * slots / n));
          else { const lead = r.int(0, Math.max(1, Math.min(2, slots - n))); for (let k = 0; k < n; k++) pos.push(lead + Math.round(k * (slots - lead - 1) / Math.max(1, n - 1))); }
          pos = [...new Set(pos)]; while (pos.length < n) pos.push(pos[pos.length - 1] + 1);
          for (let k = 0; k < n; k++) {
            const beat = start + pos[k] * unit, next = k + 1 < n ? start + pos[k + 1] * unit : start + 7.5;
            const barIdx = Math.floor(beat / 4) - sec.startBar, chord = sec.chords[Math.min(sec.chords.length - 1, Math.max(0, barIdx))];
            const strong = Math.abs(beat % 1) < 1e-6, end = k === n - 1;
            prev = pickNote(pool, prev, chord, strong || end, end, lowI, highI, r, li % 2 === 1 && end);
            s.melody.push({ beat, len: Math.max(unit * 0.9, next - beat - 0.05), midi: prev, vel: 0.8, syl: syl[k] });
          }
        }
      } else {
        for (let ph = 0; ph < sec.bars; ph += 4) {
          const bank = chorus ? RhythmLong : RhythmBank, ra = r.pick(bank), rb = r.pick(bank);
          for (let b = 0; b < 4 && ph + b < sec.bars; b++) {
            const rh = b === 2 ? rb : ra, phraseEnd = b === 3; let on = []; for (let i = 0; i < 8; i++) if (rh[i]) on.push(i);
            if (phraseEnd) on = on.filter((i) => i < 5); if (!on.length) on.push(0);
            const chord = sec.chords[ph + b], base = (sec.startBar + ph + b) * 4;
            for (let k = 0; k < on.length; k++) {
              const beat = base + on[k] * 0.5, next = k + 1 < on.length ? base + on[k + 1] * 0.5 : base + 4;
              const strong = on[k] % 2 === 0, end = phraseEnd && k === on.length - 1;
              prev = pickNote(pool, prev, chord, strong, end, lowI, highI, r, ph % 8 === 0 && end);
              s.melody.push({ beat, len: Math.max(0.3, next - beat - (end ? 0.5 : 0.05)), midi: prev, vel: strong ? 0.85 : 0.7 });
            }
          }
        }
      }
    }
  }
  function pickNote(pool, prev, chord, strong, end, lowI, highI, r, openEnd) {
    const ct = parseChord(chord), pcs = ct ? ct.map((n) => n % 12) : [];
    let pi = pool.indexOf(prev); if (pi < 0) pi = pool.length >> 1;
    let best = -1, bestSc = -1e9;
    for (let i = Math.max(0, lowI); i <= Math.min(pool.length - 1, highI); i++) {
      const m = pool[i], d = Math.abs(i - pi); let sc = -d * 1.1; const isCt = pcs.includes(m % 12);
      if (strong && isCt) sc += 2.5; if (!strong && d === 1) sc += 1.2;
      if (d === 0) sc -= strong ? 0.3 : 1.0; if (d > 4) sc -= 3;
      if (end && pcs.length && m % 12 === pcs[0]) sc += openEnd ? 0.5 : 2.5;
      if (end && openEnd && pcs.length > 1 && m % 12 === pcs[1]) sc += 2;
      sc += r.next() * 1.6;
      if (sc > bestSc) { bestSc = sc; best = i; }
    }
    return pool[best];
  }

  // ═════════ 소리 만들기 ═════════
  const saw = (p) => 2 * (p - Math.floor(p)) - 1;
  function addNote(y, nt, spb, inst, vol) {
    const st = Math.floor(nt.beat * spb * SR), dur = nt.len * spb, f = D.hzOf(nt.midi);
    const rel = inst === 'pad' ? 0.4 : inst === 'guitar' ? 0.6 : 0.12;
    let len = Math.floor((dur + rel) * SR); const rr = rng(nt.midi * 31 + st + 7);
    let ks = null, kp = 0, kl = 0;
    if (inst === 'guitar') { kl = Math.max(2, Math.floor(SR / f)); ks = new Float32Array(kl); for (let i = 0; i < kl; i++) ks[i] = rr.next() * 2 - 1; len = Math.floor(Math.max(dur, 1.2) * SR); }
    if (inst === 'piano') { // 배음 6개를 회전 계산으로 빠르게 (폰에서도 금방 끝나게)
      const c = [], s = [], cr = [], sr = [], am = [], dc = [];
      for (let h = 1; h <= 6; h++) { const w = 2 * Math.PI * f * h * (1 + 0.0004 * h) / SR; c.push(1); s.push(0); cr.push(Math.cos(w)); sr.push(Math.sin(w)); am.push(1 / h); dc.push(Math.exp(-(1.2 + h * 0.9) / SR)); }
      for (let i = 0; i < len && st + i < y.length; i++) {
        let v = 0;
        for (let h = 0; h < 6; h++) { v += s[h] * am[h]; const nc = c[h] * cr[h] - s[h] * sr[h]; s[h] = s[h] * cr[h] + c[h] * sr[h]; c[h] = nc; am[h] *= dc[h]; }
        if (am[0] < 1e-4) break;
        if (st + i < 0) continue;
        const t = i / SR; const env = (t < dur ? 1 : Math.max(0, 1 - (t - dur) / rel)) * Math.min(1, t * 400);
        y[st + i] += v * env * vol * nt.vel;
      }
      return;
    }
    let lp = 0, ph = 0;
    for (let i = 0; i < len && st + i < y.length; i++) {
      if (st + i < 0) continue;
      const t = i / SR; let v, env = t < dur ? 1 : Math.max(0, 1 - (t - dur) / rel);
      switch (inst) {
        case 'piano': v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t * (1 + 0.0004 * h)) * Math.exp(-t * (1.2 + h * 0.9)) / h; env *= Math.min(1, t * 400); break;
        case 'ep': { const mod = Math.sin(2 * Math.PI * f * t) * 1.8 * Math.exp(-t * 4); v = Math.sin(2 * Math.PI * f * t + mod) * Math.exp(-t * 1.1); env *= Math.min(1, t * 300); break; }
        case 'pad': v = 0; for (let d = -1; d <= 1; d++) v += saw(f * (1 + d * 0.004) * t); lp += (v / 3 - lp) * 0.04; v = lp * 1.6; env *= Math.min(1, t / 0.25); break;
        case 'power': v = saw(f * t) + saw(f * 1.003 * t) * 0.7; lp += (v - lp) * 0.25; v = Math.tanh(lp * 2.5) * 0.6; env *= Math.min(1, t * 200); break;
        case 'guitar': { const a = kp, b = (kp + 1) % kl, o = ks[a]; ks[a] = 0.4985 * (ks[a] + ks[b]); kp = b; v = o * 0.9; break; }
        case 'bass': v = Math.sin(2 * Math.PI * f * t) + 0.35 * saw(f * t); lp += (v - lp) * 0.08; v = lp * 1.3; env *= Math.min(1, t * 300) * (0.6 + 0.4 * Math.exp(-t * 3)); break;
        default: { const vib = t > 0.18 ? Math.sin(2 * Math.PI * 5.2 * t) * 0.006 * Math.min(1, (t - 0.18) * 4) : 0; ph += 2 * Math.PI * f * (1 + vib) / SR; v = Math.sin(ph) + 0.18 * Math.sin(3 * ph) + 0.08 * Math.sin(2 * ph); env *= Math.min(1, t / 0.03); }
      }
      y[st + i] += v * env * vol * nt.vel;
    }
  }
  function drum(m) {
    const rr = rng(m + 11), n = Math.floor(SR * (m === 49 ? 1.2 : m === 36 ? 0.35 : 0.25)), y = new Float32Array(n);
    let ph = 0; const hp = D.Biquad.highPass(m === 42 ? 7000 : m === 49 ? 5000 : 1500, 0.7);
    for (let i = 0; i < n; i++) {
      const t = i / SR, nz = rr.next() * 2 - 1; let v;
      switch (m) {
        case 36: { const f = 45 + 110 * Math.exp(-t * 30); ph += 2 * Math.PI * f / SR; v = Math.sin(ph) * Math.exp(-t * 9) * 1.4; break; }
        case 38: v = (hp.run(nz) * 0.8 + Math.sin(2 * Math.PI * 185 * t) * 0.5) * Math.exp(-t * 18); break;
        case 39: { const e = Math.exp(-(t % 0.012) * 300) * (t < 0.036 ? 1 : 0) + (t >= 0.036 ? Math.exp(-(t - 0.036) * 25) : 0); v = hp.run(nz) * e * 0.9; break; }
        case 37: v = (Math.sin(2 * Math.PI * 900 * t) * 0.3 + hp.run(nz) * 0.5) * Math.exp(-t * 35); break;
        case 49: v = hp.run(nz) * Math.exp(-t * 3) * 0.5; break;
        default: v = hp.run(nz) * Math.exp(-t * 60) * 0.6;
      }
      y[i] = v;
    }
    return y;
  }
  /** 반주(backing)·가이드 멜로디(guide) 소리 만들기 */
  function render(s, backing = true, guide = true, guideVol = 0.7) {
    const spb = s.secPerBeat, n = Math.floor((s.totalBars * 4 + 2) * spb * SR), y = new Float32Array(n);
    if (backing) {
      const inst = { '록': 'power', '어쿠스틱': 'guitar', '시티팝': 'ep', 'R&B': 'ep', '힙합': 'pad' }[s.genre] || 'piano';
      for (const nt of s.chords) addNote(y, nt, spb, inst, 0.16);
      for (const nt of s.bass) addNote(y, nt, spb, 'bass', 0.38);
      const kit = {};
      for (const nt of s.drums) {
        const smp = kit[nt.midi] || (kit[nt.midi] = drum(nt.midi)), st = Math.floor(nt.beat * spb * SR);
        for (let i = 0; i < smp.length && st + i < n; i++) y[st + i] += smp[i] * nt.vel * 0.55;
      }
    }
    if (guide) for (const nt of s.melody) addNote(y, nt, spb, 'lead', 0.3 * guideVol);
    const rv = D.reverb(y, 0.55, 0.5, 0.18);
    for (let i = 0; i < n; i++) rv[i] = Math.tanh(rv[i] * 1.1);
    return D.normalize(rv, -1.5);
  }
  function metronome(bpm, bars) {
    const spb = 60 / bpm, n = Math.floor(bars * 4 * spb * SR), y = new Float32Array(n);
    for (let b = 0; b < bars * 4; b++) { const st = Math.floor(b * spb * SR), f = b % 4 === 0 ? 1600 : 1000; for (let i = 0; i < 2200 && st + i < n; i++) y[st + i] += Math.sin(2 * Math.PI * f * i / SR) * Math.exp(-i / 300) * 0.6; }
    return y;
  }

  // ═════════ MIDI ═════════
  function midiBytes(s) {
    const PPQ = 480, enc = (t) => Array.from(new TextEncoder().encode(t));
    const varLen = (v) => { const b = [v & 0x7f]; v >>= 7; while (v > 0) { b.unshift((v & 0x7f) | 0x80); v >>= 7; } return b; };
    const tempo = Math.floor(60000000 / s.bpm);
    const tracks = [[0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]];
    const track = (name, notes, ch, prog, lyrics) => {
      const ev = []; const nb = enc(name);
      ev.push([0, 0, [0xff, 0x03, ...varLen(nb.length), ...nb]]);
      if (prog >= 0) ev.push([0, 1, [0xc0 | ch, prog]]);
      for (const n of notes) {
        const on = Math.round(n.beat * PPQ), off = Math.round((n.beat + n.len) * PPQ), m = Math.max(0, Math.min(127, n.midi));
        if (lyrics && n.syl) { const lb = enc(n.syl); ev.push([on, 2, [0xff, 0x05, ...varLen(lb.length), ...lb]]); }
        ev.push([on, 3, [0x90 | ch, m, Math.max(1, Math.min(127, Math.round(n.vel * 110)))]]);
        ev.push([Math.max(on + 1, off), 1, [0x80 | ch, m, 0]]);
      }
      ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const out = []; let last = 0; for (const e of ev) { out.push(...varLen(e[0] - last), ...e[2]); last = e[0]; }
      out.push(0, 0xff, 0x2f, 0); return out;
    };
    const chordProg = { '록': 30, '어쿠스틱': 25, '시티팝': 4, 'R&B': 4, '힙합': 89 }[s.genre] ?? 0;
    tracks.push(track('멜로디', s.melody, 0, 73, true), track('화음', s.chords, 1, chordProg, false), track('베이스', s.bass, 2, 33, false), track('드럼', s.drums, 9, -1, false));
    const out = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, PPQ >> 8, PPQ & 255];
    for (const t of tracks) out.push(0x4d, 0x54, 0x72, 0x6b, (t.length >>> 24) & 255, (t.length >> 16) & 255, (t.length >> 8) & 255, t.length & 255, ...t);
    return new Uint8Array(out);
  }

  /** 아이디어 문장에서 장르·분위기·빠르기 짐작 */
  function readIdeaText(text, idea) {
    const notes = []; if (!String(text || '').trim()) return notes;
    const t = text.toLowerCase();
    const gmap = [[['발라드', '이별', '그리움', 'ballad'], '발라드'], [['댄스', '클럽', '아이돌', 'dance', 'edm'], '댄스팝'], [['트로트', '뽕짝', '효도', '어머니', '고향'], '트로트'],
      [['힙합', '랩', 'rap', 'hiphop', '붐뱁'], '힙합'], [['록', '락', '밴드', 'rock', '기타 지르'], '록'], [['어쿠스틱', '통기타', '캠핑', 'acoustic', '포크'], '어쿠스틱'],
      [['시티팝', '드라이브', '도시', '밤거리', 'city'], '시티팝'], [['알앤비', 'r&b', 'rnb', '그루브', '소울'], 'R&B']];
    const mmap = [[['밝', '행복', '희망', '응원', '햇살', '봄'], '밝음'], [['설레', '사랑', '고백', '첫', '두근'], '설렘'], [['잔잔', '조용', '새벽', '편안', '카페', '위로'], '잔잔'],
      [['슬프', '이별', '눈물', '비', '그리', '외로', '가을'], '슬픔'], [['신나', '파티', '여름', '축제', '달리', '운동'], '신남'], [['웅장', '영화', '전쟁', '영웅', '결의', '도전'], '웅장']];
    for (const [k, g] of gmap) { const w = k.find((x) => t.includes(x)); if (w) { idea.genre = g; notes.push(`'${w}' → 장르 ${g}`); break; } }
    for (const [k, m] of mmap) { const w = k.find((x) => t.includes(x)); if (w) { idea.mood = m; notes.push(`'${w}' → 분위기 ${m}`); break; } }
    if (t.includes('빠르') || t.includes('빠른')) { idea.bpm = defaultBpm(idea.genre, idea.mood) + 15; notes.push("'빠르게' → 빠르기 올림"); }
    if (t.includes('느리') || t.includes('느린')) { idea.bpm = Math.max(60, defaultBpm(idea.genre, idea.mood) - 12); notes.push("'느리게' → 빠르기 내림"); }
    if (t.includes('여자') || t.includes('여성')) { idea.voice = '여자'; notes.push("'여자' → 여자 음역"); }
    if (t.includes('남자') || t.includes('남성')) { idea.voice = '남자'; notes.push("'남자' → 남자 음역"); }
    return notes;
  }

  // ───── AI 가이드 노래 (모음 합성 가수) ─────
  // 서버·키 없이 폰 안에서 가사를 멜로디 음 높이에 맞춰 부른다.
  // 방식: 성대 소리(톱니파) → 모음 공명(포먼트 3개) + 자음은 잡음·콧소리로 흉내. 말은 또렷하지 않고 '로봇이 흥얼거리는' 정도.
  const VowelF = { a: [750, 1300, 2600], e: [500, 1850, 2600], eo: [580, 1000, 2500], o: [420, 800, 2500], u: [340, 850, 2300], eu: [350, 1400, 2400], i: [280, 2200, 3000] };
  const JungV = [['a'], ['e'], ['i', 'a'], ['i', 'e'], ['eo'], ['e'], ['i', 'eo'], ['i', 'e'], ['o'], ['o', 'a'], ['o', 'e'], ['o', 'e'], ['i', 'o'], ['u'], ['u', 'eo'], ['u', 'e'], ['u', 'i'], ['i', 'u'], ['eu'], ['eu', 'i'], ['i']];
  // 첫소리: [종류, 잡음 중심Hz, 길이ms]  s=막힘(터짐) f=마찰 h=ㅎ n=콧소리 l=ㄹ 0=없음
  const ChoC = [['s', 1800, 18], ['s', 1800, 12], ['n', 1500, 55], ['s', 4000, 18], ['s', 4000, 12], ['l', 1300, 28], ['n', 1000, 55], ['s', 1000, 18], ['s', 1000, 12], ['f', 5000, 85], ['f', 5000, 100], ['0', 0, 0], ['f', 3500, 45], ['f', 3500, 35], ['f', 3500, 70], ['s', 1800, 55], ['s', 4000, 55], ['s', 1000, 55], ['h', 0, 60]];
  // 받침: n=콧소리(ㄴ ㅁ ㅇ), l=ㄹ, x=막힘(소리 끊기), ''=없음
  const JongC = ['', 'x', 'x', 'x', 'n', 'n', 'n', 'x', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'n', 'x', 'x', 'x', 'x', 'ng', 'x', 'x', 'x', 'x', 'x', 'x'];
  function hangul(c) {
    const u = String(c || '').charCodeAt(0) - 0xac00;
    if (!(u >= 0 && u < 11172)) return { cho: 11, jung: 0, jong: 0 }; // 한글이 아니면 '아'
    return { cho: Math.floor(u / 588), jung: Math.floor((u % 588) / 28), jong: u % 28 };
  }
  /** 노래 전체 길이의 가이드 목소리. voice: '남자'|'여자' */
  function sing(s, voice) {
    const spb = s.secPerBeat, n = Math.floor((s.totalBars * 4 + 2) * spb * SR), y = new Float32Array(n);
    const fem = (voice || (s.idea && s.idea.voice)) === '여자', fs = fem ? 1.17 : 1;
    let seed = 7; const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 2147483648 - 1; };
    // 공명 거르개 3개(클랫 방식, 크기 1로 맞춤)
    const R = [0, 1, 2].map(() => ({ y1: 0, y2: 0, a: 0, b: 0, c: 0 }));
    const setR = (r, f, bw) => { const rr = Math.exp(-Math.PI * bw / SR), th = 2 * Math.PI * Math.min(f, SR * 0.45) / SR; r.b = 2 * rr * Math.cos(th); r.c = -rr * rr; r.a = 1 - r.b - r.c; };
    const runR = (r, x) => { const v = r.a * x + r.b * r.y1 + r.c * r.y2; r.y2 = r.y1; r.y1 = v; return v; };
    const BW = [90, 110, 170];
    let ph = 0, tilt = 0, prevMidi = 0;
    const notes = s.melody.slice().sort((p, q) => p.beat - q.beat);
    for (let k = 0; k < notes.length; k++) {
      const nt = notes[k], st = Math.floor(nt.beat * spb * SR), dur = Math.max(0.12, nt.len * spb), len = Math.floor(dur * SR);
      const h = hangul(nt.syl || '라'), jv = JungV[h.jung], cc = ChoC[h.cho], coda = JongC[h.jong];
      const vA = VowelF[jv[0]], vB = VowelF[jv[jv.length - 1]];
      const consS = cc[0] === '0' ? 0 : Math.min(Math.floor(cc[2] / 1000 * SR), Math.floor(len * 0.3));
      const codaS = coda ? Math.floor(len * (coda === 'x' ? 0.12 : 0.28)) : 0;
      const glideS = jv.length > 1 ? Math.floor(0.07 * SR) : 0;
      const nb = cc[0] === 's' || cc[0] === 'f' ? Biquad2(cc[1]) : null;
      const startMidi = prevMidi && nt.beat * spb - (k ? (notes[k - 1].beat + notes[k - 1].len) * spb : -9) < 0.25 ? prevMidi : nt.midi;
      prevMidi = nt.midi;
      for (let i = 0; i < len && st + i < n; i++) {
        const t = i / SR;
        if ((i & 31) === 0) { // 32칸마다 공명 위치 새로 계산
          let F;
          const vi = i - consS;
          if (vi < 0) F = cc[0] === 'n' ? [250, cc[1], 2500] : cc[0] === 'l' ? [350, 1300, 2700] : vA;
          else if (glideS && vi < glideS) { const w = vi / glideS; F = vA.map((v, j) => v + (vB[j] - v) * w); }
          else F = vB;
          if (codaS && i > len - codaS && coda !== 'x') F = coda === 'l' ? [350, 1250, 2700] : coda === 'ng' ? [260, 1100, 2500] : [250, 1300, 2500];
          for (let j = 0; j < 3; j++) setR(R[j], F[j] * fs, BW[j] * (j === 0 && (coda && i > len - codaS || cc[0] === 'n' && vi < 0) ? 0.6 : 1));
        }
        // 음 높이: 앞 음에서 40ms 미끄러짐 + 0.3초 뒤 떨림
        const gl = Math.min(1, t / 0.04), m = startMidi + (nt.midi - startMidi) * gl + (t > 0.3 ? 0.28 * Math.sin(2 * Math.PI * 5.4 * (t - 0.3)) * Math.min(1, (t - 0.3) * 4) : 0);
        const f0 = 440 * Math.pow(2, (m - 69) / 12), dt = f0 / SR; ph += dt; if (ph >= 1) ph -= 1;
        // 톱니파(PolyBLEP로 거친 소리 줄임)
        let saw = 2 * ph - 1; if (ph < dt) { const q = ph / dt; saw -= q + q - q * q - 1; } else if (ph > 1 - dt) { const q = (ph - 1) / dt; saw -= q * q + q + q + 1; }
        tilt += 0.12 * (saw - tilt);
        // 목소리 크기: 자음 동안 작게, 받침 막힘이면 끝에서 끊김
        let env = Math.min(1, t / 0.02) * Math.min(1, (len - i) / (0.035 * SR));
        const vi = i - consS;
        if (vi < 0) env *= cc[0] === 'n' ? 0.45 : cc[0] === 'l' ? 0.6 : 0;
        else if (consS && vi < 0.015 * SR) env *= vi / (0.015 * SR);
        if (codaS && i > len - codaS) env *= coda === 'x' ? 0 : 0.5;
        const src = tilt * env + rnd() * 0.02 * env;
        let v = runR(R[2], runR(R[1], runR(R[0], src)));
        // 자음 잡음
        if (vi < 0 && cc[0] !== 'n' && cc[0] !== 'l') {
          const ce = Math.min(1, i / (0.004 * SR)) * Math.min(1, (consS - i) / (0.006 * SR));
          if (cc[0] === 'h') v += runR(R[0], rnd() * 0.25) * ce;
          else if (nb) v += nb(rnd()) * ce * (cc[0] === 'f' ? 0.22 : 0.35);
        }
        y[st + i] += v * nt.vel;
      }
    }
    const out = D.reverb(y, 0.35, 0.5, 0.1);
    return D.normalize(out, -3);
  }
  function Biquad2(f) { const bp = D.Biquad.highPass(Math.max(500, f * 0.6), 0.7), lp = D.Biquad.lowPass(Math.min(15000, f * 1.8), 0.7); return (x) => lp.run(bp.run(x)); }

  /** 노래방 가사 줄: [{ text, t0, t1, sec }] (초) — 멜로디에 실린 글자 순서대로 줄을 나눔 */
  function lyricLines(s) {
    const spb = s.secPerBeat, out = [];
    for (const sec of s.sections) {
      if (!sec.lines) continue;
      const mel = s.melody.filter((nt) => nt.syl && nt.beat >= sec.startBar * 4 && nt.beat < (sec.startBar + sec.bars) * 4); let k = 0;
      sec.lines.forEach((line) => {
        const c = syllables(line).length; if (!c) return;
        const ns = mel.slice(k, k + c); k += c; if (!ns.length) return;
        out.push({ text: line.trim(), sec: sec.name, t0: ns[0].beat * spb, t1: (ns[ns.length - 1].beat + ns[ns.length - 1].len) * spb, notes: ns.map((nt) => nt.beat * spb) });
      });
    }
    for (let i = 0; i < out.length; i++) out[i].t2 = i + 1 < out.length ? out[i + 1].t0 : out[i].t1 + 2; // 다음 줄 전까지 강조
    return out;
  }

  G.Music = { rng, hasBatchim, J, endClass, Structures, writeLyrics, syllables, countReport, Genres, Moods, Lengths, GenreHelp, defaultBpm, chordNotes, chordName, parseChord, parseLyricSections, compose, chart, render, metronome, midiBytes, readIdeaText, sing, lyricLines, hangul };
})(typeof self !== 'undefined' ? self : globalThis);

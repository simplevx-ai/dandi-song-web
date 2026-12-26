/* 🎤 AI 가수 (v1.3.0, 2026-12-17 사장님: "웹앱에도 AI 가수 넣어")
 * 폰에는 그래픽카드가 없어서 집 PC에 맡긴다. 길은 네이버 글쓰기 도우미·ONE LIFE의 '집 PC 클로드로 바로 받기'와 같다:
 *   시트 스크립트(claudeAsk·claudeGet) → 집 PC 처리기(클로드글처리기/claude_queue.py → ace_job.py)
 *   → ACE-Step 1.5(0.6B, PC판 v0.4.0과 같은 설정)가 부름 → m4a(AAC 64k 모노)를 base64로 돌려받음.
 * 연결은 같은 주소(simplevx-ai.github.io)의 localStorage 'claudeLink'(연결 링크, 글쓰기·노래 맡기기 전용 코드)나
 * 같은 폰 ONE LIFE 설정을 그대로 쓴다. 받은 노래는 IndexedDB 'dsong-ace'에 저장해 같은 요청은 바로 쓴다. */
(function (G) {
  'use strict';
  const MARK = '[단디노래 AI 가수 v1]';
  const NOT_LINKED = '이 폰은 아직 집 PC와 연결이 안 돼 있어요. [🔗 집 PC 연결]을 눌러 연결 링크를 넣어 주세요(한 번만).';

  // ───── 연결 링크 (#cl=<base64 {u,t}>) ─────
  function parseLink(text) {
    const m = String(text || '').trim().match(/(?:#cl=)?([A-Za-z0-9_-]{20,})\s*$/); if (!m) return null;
    try {
      let b = m[1].replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '=';
      const o = JSON.parse(atob(b));
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(o.u) || !/^[a-f0-9]{20,}$/.test(o.t)) return null;
      return { u: o.u, t: o.t };
    } catch (e) { return null; }
  }
  function saveLink(text) { const o = parseLink(text); if (!o) return false; localStorage.setItem('claudeLink', JSON.stringify({ u: o.u, t: o.t, at: Date.now() })); return true; }
  function forget() { localStorage.removeItem('claudeLink'); }
  function linked() { try { const l = JSON.parse(localStorage.getItem('claudeLink') || 'null'); return !!(l && l.u && l.t); } catch (e) { return false; } }

  async function conn() {
    let l = null; try { l = JSON.parse(localStorage.getItem('claudeLink') || 'null'); } catch (e) { /* 없음 */ }
    if (l && l.u && l.t) return { url: l.u, ct: l.t };
    // 같은 폰의 ONE LIFE 설정(시트 주소·비밀 키)
    if (!G.indexedDB) throw new Error(NOT_LINKED);
    if (indexedDB.databases) { const ls = await indexedDB.databases(); if (!ls.some((d) => d.name === 'onelife')) throw new Error(NOT_LINKED); }
    const db = await new Promise((res, rej) => { const r = indexedDB.open('onelife'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    try {
      if (!db.objectStoreNames.contains('settings')) throw new Error(NOT_LINKED);
      const v = await new Promise((res, rej) => { const q = db.transaction('settings').objectStore('settings').get('sheet'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const c = v && v.value; if (!c || !c.url || !c.key) throw new Error(NOT_LINKED);
      return c;
    } finally { db.close(); }
  }
  async function call(cfg, action, extra) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 60000);
    const body = cfg.ct ? Object.assign({ ct: cfg.ct, action }, extra) : Object.assign({ key: cfg.key, kind: '연결 테스트', action }, extra);
    let t;
    try { t = await (await fetch(cfg.url, { method: 'POST', body: JSON.stringify(body), signal: ac.signal })).text(); }
    catch (e) { throw new Error(e && e.name === 'AbortError' ? '연결이 너무 느려요(60초). 잠시 뒤 다시 눌러 주세요.' : '인터넷 연결을 확인해 주세요.'); }
    finally { clearTimeout(timer); }
    if (t.trim() === 'denied') throw new Error(cfg.ct ? '연결 코드가 맞지 않아요. 새 연결 링크를 넣어 주세요.' : 'ONE LIFE 시트 비밀 키가 달라요.');
    let d; try { d = JSON.parse(t); } catch (e) { throw new Error('집 PC 응답을 읽지 못했어요.'); }
    if (d.off) throw new Error('집 PC가 꺼져 있거나 처리기가 멈춰 있어요(3분 넘게 소식 없음). 집 PC를 켜 두고 다시 눌러 주세요. 지금은 🤖 기계 목소리로 부를 수 있어요.');
    if (!d.ok) throw new Error(d.error === 'denied' ? 'ONE LIFE 시트 비밀 키가 달라요.' : d.error || '시트 오류');
    return d;
  }

  // ───── 작곡 → 집 PC에 보낼 값 (가사 꼬리표·설명 글·길이는 집 PC ace_job.py가 PC판과 같게 만듦) ─────
  function spec(song, voice) {
    const sections = [];
    for (const sec of song.sections || []) {
      const lines = (sec.lines || []).map((l) => String(l).trim()).filter((l) => /[가-힣A-Za-z0-9]/.test(l) && !/^\[.*\]$/.test(l));
      if (lines.length) sections.push({ name: sec.name, lines });
    }
    return { voice: voice === 'male' ? 'male' : 'female', genre: song.genre, mood: song.mood, bpm: song.bpm, key: song.key, minor: !!song.minor, seed: (song.idea && song.idea.seed) || 1, sections };
  }
  const lineCount = (sp) => sp.sections.reduce((n, s) => n + s.lines.length, 0);

  // ───── 받은 노래 저장 (IndexedDB 'dsong-ace', 최근 20곡) ─────
  function idb() { return new Promise((res, rej) => { const r = indexedDB.open('dsong-ace', 1); r.onupgradeneeded = () => r.result.createObjectStore('songs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async function cacheGet(k) {
    try { const db = await idb(); try { return await new Promise((res) => { const q = db.transaction('songs').objectStore('songs').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } finally { db.close(); } }
    catch (e) { return null; }
  }
  async function cachePut(k, v) {
    try {
      const db = await idb();
      try {
        await new Promise((res) => {
          const tx = db.transaction('songs', 'readwrite'), st = tx.objectStore('songs'); st.put(v, k);
          const all = st.getAll(), keys = st.getAllKeys();
          tx.oncomplete = res; tx.onerror = res;
          // getAll이 먼저 끝나므로 getAllKeys가 끝났을 때 둘 다 있음(같은 순서)
          keys.onsuccess = () => { const items = keys.result.map((kk, i) => [kk, (all.result[i] && all.result[i].at) || 0]).sort((a, b) => b[1] - a[1]); items.slice(20).forEach((it) => st.delete(it[0])); };
        });
      } finally { db.close(); }
    } catch (e) { /* 저장 못 해도 노래는 씀 */ }
  }

  function b64Bytes(b64) { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

  /** 노래 한 곡 받기 → { bytes(m4a), info, cached, secs }. o.say(글) 진행 알림, o.stopped() 참이면 멈춤 */
  async function sing(song, voice, o) {
    o = o || {}; const say = o.say || (() => {}), stopped = o.stopped || (() => false);
    const sp = spec(song, voice);
    if (!lineCount(sp)) throw new Error('가사가 없어요. [✍ 작사]에서 가사를 만들고, [🎹 작곡]에서 "작사 탭 가사에 맞춰 멜로디 만들기"를 켜고 작곡해 주세요.');
    const key = JSON.stringify(sp);
    const hit = await cacheGet(key);
    if (hit && hit.bytes) return { bytes: hit.bytes, info: hit.info || {}, cached: true, secs: 0 };
    const cfg = await conn();
    say('집 PC에 맡기는 중…');
    const a = await call(cfg, 'claudeAsk', { prompt: MARK + '\n' + key, app: '단디노래 AI 가수' });
    const t0 = Date.now(), LIMIT = 15 * 60000;
    while (Date.now() - t0 < LIMIT) {
      await new Promise((r) => setTimeout(r, 6000));
      if (stopped()) { try { await call(cfg, 'claudeGet', { id: a.id, cancel: true }); } catch (e) { /* 무시 */ } throw new Error('멈췄어요'); }
      let g; try { g = await call(cfg, 'claudeGet', { id: a.id }); } catch (e) { g = null; }
      const sec = Math.round((Date.now() - t0) / 1000);
      if (!g) { if (!stopped()) say(`⏳ 연결이 느리거나 끊겨서 다시 확인하는 중… ${sec}초 (맡긴 노래는 집 PC에서 계속 만들어요)`); continue; }
      if (g.status === '완료' && g.text) {
        let j; try { j = JSON.parse(g.text); } catch (e) { throw new Error('집 PC 답을 읽지 못했어요(처리기가 옛 버전일 수 있어요).'); }
        if (j.kind !== 'dandi-ace' || !j.b64) throw new Error('집 PC 답이 노래가 아니에요(처리기가 옛 버전일 수 있어요).');
        const bytes = b64Bytes(j.b64); delete j.b64;
        await cachePut(key, { bytes, info: j, at: Date.now() });
        return { bytes, info: j, cached: false, secs: sec };
      }
      if (g.status === '실패') throw new Error('집 PC AI 가수가 못 불렀어요: ' + (g.why || '이유 모름'));
      if (g.status === '취소') throw new Error('멈췄어요');
      say(g.status === '대기' ? `⏳ 집 PC가 가져가길 기다리는 중… ${sec}초 (다른 일을 하고 있으면 끝난 뒤 시작해요)` : `🎤 집 PC AI 가수가 부르는 중… ${sec}초 (보통 1~3분. 화면을 켜 두세요)`);
    }
    try { await call(cfg, 'claudeGet', { id: a.id, cancel: true }); } catch (e) { /* 무시 */ }
    throw new Error('15분 안에 노래가 안 와서 멈췄어요');
  }

  G.PcAce = { MARK, parseLink, saveLink, forget, linked, spec, lineCount, sing };
})(typeof self !== 'undefined' ? self : globalThis);

// 일기장 글쓰기 화면
// 글은 이 저장소의 Issue로, 사진은 images 폴더로 저장된다. 저장은 브라우저에서 GitHub로 바로 한다.
// 연결 키는 이 브라우저(localStorage)에만 있고 api.github.com 말고는 어디에도 보내지 않는다.
{
  const $ = id => document.getElementById(id);
  const { owner, repo, tags, template } = JSON.parse($('cfg').textContent);
  const API = 'https://api.github.com', KEY = 'dailynote-key';
  const RAW = `https://raw.githubusercontent.com/${owner}/${repo}/main/`;
  let key = '', editor, editing = null, draftId = '', picked = [], known = [...tags], busy = false, loading = false, posts = [];
  const photos = new Map(); // 화면용 blob 주소 → 아직 안 올린 사진

  const store = {
    get: k => { try { return localStorage.getItem(k) || '' } catch { return '' } },
    set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k) } catch {} },
  };
  const say = (id, text, link) => {
    $(id).textContent = text;
    if (link) { const a = document.createElement('a'); a.href = link.href; a.textContent = link.text; $(id).append(' ', a) }
  };

  /* ---------- GitHub에 저장하고 읽기 ---------- */
  class Fail extends Error {}
  async function gh(path, method = 'GET', body, token = key) {
    let r;
    try {
      r = await fetch(API + path, {
        method, cache: 'no-store', body: body && JSON.stringify(body),
        headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
      });
    } catch { throw new Fail('인터넷 연결을 확인하고 다시 눌러주세요.') }
    if (r.ok) return r.status === 204 ? null : r.json();
    const e = new Fail(r.status === 401 ? '연결 키가 만료됐거나 잘못됐어요. 아래 "연결 끊기"를 누르고 다시 연결해주세요.'
      : r.status === 403 || r.status === 404 ? '이 키로는 저장할 수 없어요. 키를 만들 때 고른 저장소와 권한을 확인해주세요.'
      : `GitHub가 저장을 받지 못했어요 (${r.status}). 잠시 뒤 다시 눌러주세요.`);
    e.status = r.status;
    throw e;
  }
  const R = `/repos/${owner}/${repo}`;

  // 실제로 글과 사진을 저장할 수 있는 키인지, 흔적이 남지 않는 요청으로 확인한다.
  async function check(token) {
    if (/^gh[pousr]_/.test(token)) throw new Fail('이 키는 다른 저장소까지 건드릴 수 있어서 쓰지 않아요. 1번 버튼으로 dailynote 전용 키를 만들어주세요.');
    if (!token.startsWith('github_pat_')) throw new Fail('키는 github_pat_ 으로 시작해요. 처음부터 끝까지 복사됐는지 확인해주세요.');
    const me = await gh('/user', 'GET', null, token).catch(e => { throw e.status === 401 ? new Fail('GitHub가 이 키를 모른다고 해요. 다시 복사해서 붙여넣어 주세요.') : e });
    if (me.login.toLowerCase() !== owner.toLowerCase()) throw new Fail(`${owner} 계정의 키만 쓸 수 있어요.`);
    const denied = what => e => { throw [403, 404].includes(e.status) ? new Fail(`${what} 권한이 빠졌어요. 저장소로 ${repo}를 골랐는지, ${what}가 Read and write인지 확인해주세요.`) : e };
    await gh(`${R}/labels`, 'POST', { name: tags[0], color: 'ffab6b' }, token).catch(e => e.status === 422 || denied('Issues')(e)); // 422: 이미 있음
    await gh(`${R}/git/blobs`, 'POST', { content: '', encoding: 'utf-8' }, token).catch(denied('Contents'));
  }

  /* ---------- 임시저장 (이 브라우저에만) ---------- */
  const db = new Promise((ok, no) => {
    const q = indexedDB.open('dailynote', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('drafts');
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
  db.catch(() => {});
  const draft = async (mode, k, v) => {
    try {
      const s = (await db).transaction('drafts', /^(get|all)$/.test(mode) ? 'readonly' : 'readwrite').objectStore('drafts');
      if (mode === 'all') return await new Promise((ok, no) => {
        const out = [], q = s.openCursor();
        q.onsuccess = () => { const c = q.result; if (!c) return ok(out); out.push({ id: c.key, ...c.value }); c.continue() };
        q.onerror = () => no(q.error);
      });
      const q = mode === 'get' ? s.get(k) : mode === 'put' ? s.put(v, k) : s.delete(k);
      return await new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error) });
    } catch { return null }
  };
  const slot = () => (editing ? `post-${editing.number}` : draftId);
  const usedPhotos = md => [...photos].filter(([url]) => md.includes(url));
  let timer = 0, dirty = false;
  // 지금 상태를 바로 저장한다. by: 저장 버튼을 직접 눌렀는지
  async function keep(by) {
    clearTimeout(timer);
    if (!editor || busy || loading || (!dirty && !by)) return;
    dirty = false;
    const md = editor.getMarkdown(), title = $('title').value;
    if (!title.trim() && !md.trim()) { say('msg', by ? '아직 쓴 내용이 없어요.' : ''); await draft('delete', slot()); return drawBox() }
    if (await draft('put', slot(), { title, md, picked, photos: usedPhotos(md), at: Date.now() }) === null) {
      dirty = true;
      return say('msg', '임시저장이 안 돼요. 나가기 전에 쓴 글을 복사해두세요.');
    }
    drawBox();
    if (dirty || busy) return; // 저장하는 사이에 더 썼으면 다음 저장 때 알린다
    const at = new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    say('msg', `임시저장됨 (${at}). 나갔다 와도 그대로 있어요.`);
  }
  function changed() {
    if (busy || loading) return;
    if (!dirty) say('msg', '저장하는 중...');
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(keep, 500);
  }
  // 창을 닫거나 다른 앱으로 넘어가는 순간에도 저장한다
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep() });
  addEventListener('pagehide', () => keep());
  addEventListener('beforeunload', e => { if (dirty || busy) { keep(); e.preventDefault() } });
  $('keep')?.addEventListener('click', () => keep(true));

  /* ---------- 사진 ---------- */
  async function shrink(file) {
    if (file.type === 'image/gif') { if (file.size > 8e6) throw new Fail('움직이는 사진은 8MB까지 넣을 수 있어요.'); return file }
    let b;
    try { b = await createImageBitmap(file, { imageOrientation: 'from-image' }) }
    catch { throw new Fail('이 사진은 열 수 없어요. JPG나 PNG로 바꿔서 다시 넣어주세요.') }
    // 다시 그려서 저장하므로 폰 사진에 들어 있는 위치 정보가 빠진다
    const k = Math.min(1, 1800 / Math.max(b.width, b.height)), c = document.createElement('canvas');
    c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    const make = (t, q) => new Promise(ok => c.toBlob(ok, t, q));
    const png = file.type === 'image/png' && await make('image/png');
    return png && png.size < 2e6 ? png : make('image/jpeg', .88);
  }
  async function addPhotos(files) {
    const list = [...files].filter(f => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
    for (const f of list) {
      try {
        const blob = await shrink(f), url = URL.createObjectURL(blob);
        photos.set(url, blob);
        editor.exec('addImage', { imageUrl: url, altText: '사진' });
        editor.insertText('\n'); // 사진마다 한 줄씩
      } catch (e) { return say('msg', e.message) }
    }
  }
  const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob) });
  async function uploadPhotos(md) {
    const list = usedPhotos(md);
    for (const [i, [url, blob]] of list.entries()) {
      say('msg', `사진을 올리는 중이에요 (${i + 1}/${list.length})`);
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' }[blob.type];
      const path = `images/${new Date().getFullYear()}/${crypto.randomUUID()}.${ext}`;
      await gh(`${R}/contents/${path}`, 'PUT', { message: '일기 사진 추가', content: await base64(blob), branch: 'main' });
      md = md.replaceAll(url, RAW + path);
      // 중간에 끊겨도 같은 사진을 두 번 올리지 않도록 바로 바꿔둔다
      photos.delete(url);
      loading = true; editor.setMarkdown(editor.getMarkdown().replaceAll(url, RAW + path), false); loading = false;
    }
    return md;
  }

  /* ---------- 틀 ---------- */
  // 칸 이름은 config.json의 template에서 바꾼다
  function addTemplate() {
    const now = editor.getMarkdown().trim();
    if (template.every(t => now.includes(`### ${t}`))) return say('msg', '틀이 이미 들어가 있어요.');
    editor.setMarkdown(`${now ? `${now}\n\n` : ''}${template.map(t => `### ${t}\n\n<br>\n`).join('\n')}`, false);
    say('msg', '틀을 넣었어요. 안 채운 칸은 올릴 때 저절로 빠져요.');
    changed();
  }
  // 제목만 있고 내용이 없는 틀 칸을 뺀다
  const parts = md => md.split(/^(?=#{1,6} )/m);
  const isEmptySlot = part => {
    const [head, ...rest] = part.split('\n');
    return template.includes(head.replace(/^### /, '').trim()) && !rest.join('').replace(/<br\s*\/?>/g, '').trim();
  };
  // 임시저장한 글을 다시 열 때, 빈 칸에도 글 쓸 줄이 있게 한다
  const openSlots = md => parts(md).map(p => (isEmptySlot(p) ? `${p.split('\n')[0]}\n\n<br>\n\n` : p)).join('');
  const trimTemplate = md => parts(md).filter(p => !isEmptySlot(p)).join('').replace(/(?:\s|<br\s*\/?>)+$/, '');

  /* ---------- 태그 ---------- */
  function drawTags() {
    $('ptags').replaceChildren(...known.map(t => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = t; b.setAttribute('aria-pressed', picked.includes(t));
      b.onclick = () => { picked = picked.includes(t) ? picked.filter(x => x !== t) : [...picked, t]; drawTags(); changed(); [...$('ptags').children].find(x => x.textContent === t).focus() };
      return b;
    }));
  }
  const learn = list => { for (const t of list) if (!known.includes(t)) known.push(t) };
  $('newtag').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    const t = e.target.value.replace(/[#,]/g, '').trim().slice(0, 30);
    if (!t) return;
    learn([t]); if (!picked.includes(t)) picked.push(t);
    e.target.value = ''; drawTags(); changed();
  });

  /* ---------- 쓰기, 고치기 ---------- */
  // 새 글은 저마다 임시저장 자리(draftId)를 갖는다. id를 주면 그 글을 이어서 쓴다
  async function load(issue, id) {
    await keep();
    loading = true;
    editing = issue || null;
    if (!issue) draftId = id || `d-${Date.now()}`;
    const d = await draft('get', slot());
    let md = d?.md ?? issue?.body ?? '';
    for (const [old, blob] of d?.photos || []) { const url = URL.createObjectURL(blob); photos.set(url, blob); md = md.replaceAll(old, url) }
    $('title').value = d?.title ?? issue?.title ?? '';
    picked = d?.picked ?? (issue?.labels || []).map(l => l.name);
    learn(picked); drawTags();
    editor.setMarkdown(openSlots(md), false);
    $('head').textContent = issue ? '글 고치기' : '글 쓰기';
    $('send').textContent = issue ? '고친 내용 올리기' : '올리기';
    $('cancel').hidden = !issue;
    say('msg', d ? '임시저장한 글을 불러왔어요. 이어서 쓰면 돼요.' : '');
    history.replaceState(null, '', issue ? `?n=${issue.number}` : location.pathname);
    drawBox();
    setTimeout(() => { loading = false }, 50);
  }
  function setBusy(on) { busy = on; $('send').disabled = $('cancel').disabled = on; if ($('keep')) $('keep').disabled = on }

  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const title = $('title').value.trim();
    if (!title) { say('msg', '제목을 적어주세요.'); return $('title').focus() }
    if (!trimTemplate(editor.getMarkdown()).trim()) { say('msg', '내용을 한 줄이라도 적어주세요.'); return editor.focus() }
    clearTimeout(timer); dirty = false; setBusy(true);
    try {
      const was0 = editing;
      const body = trimTemplate(await uploadPhotos(editor.getMarkdown())), was = slot();
      say('msg', '글을 저장하는 중이에요.');
      const saved = editing
        ? await gh(`${R}/issues/${editing.number}`, 'PATCH', { title, body, labels: picked })
        : await gh(`${R}/issues`, 'POST', { title, body, labels: picked });
      await draft('delete', was);
      setBusy(false);
      await load(null, was0 ? draftId : '');
      posts = [saved, ...posts.filter(p => p.number !== saved.number)].sort((a, b) => b.number - a.number);
      drawMine();
      saved.state === 'open' ? follow(saved.number, saved.updated_at) : say('msg', '고친 내용을 저장했어요. 지금은 내린 글이라 일기장에는 안 보여요.');
    } catch (err) {
      setBusy(false); dirty = true; loading = false; await keep();
      say('msg', `${err instanceof Fail ? err.message : '문제가 생겼어요. 다시 눌러주세요.'} 쓴 글은 그대로 있어요.`);
    }
  });
  $('cancel').addEventListener('click', async () => { clearTimeout(timer); dirty = false; await draft('delete', slot()); load(null, draftId) });

  // 일기장에 실제로 보일 때까지 기다렸다가 알려준다
  let watch = 0;
  async function follow(n, updated) {
    const mine = ++watch, gone = !updated;
    say('msg', gone ? '일기장에서 내리는 중이에요. 1분쯤 걸려요.' : '저장했어요. 일기장에 올라가는 중이에요. 1분쯤 걸려요.');
    for (let i = 0; i < 45; i++) {
      await new Promise(ok => setTimeout(ok, 5000));
      if (mine !== watch) return;
      try {
        const live = await (await fetch(`../state.json?t=${Date.now()}`, { cache: 'no-store' })).json();
        if (gone ? !(n in live) : live[n] >= updated) return say('msg', gone ? '일기장에서 내렸어요.' : '일기장에 올라갔어요.', gone ? null : { href: `../${n}/?t=${Date.now()}`, text: '보러 가기' });
      } catch {}
    }
    say('msg', '저장은 됐는데 일기장에 뜨는 게 늦어지고 있어요. 몇 분 뒤 다시 확인해주세요.');
  }

  /* ---------- 임시보관함 ---------- */
  const words = md => md.replace(/!\[[^\]]*\]\([^)]*\)|<br\s*\/?>|[#>*`~_]/g, ' ').replace(/\s+/g, ' ').trim();
  let drawing = 0;
  async function drawBox() {
    const turn = ++drawing, all = (await draft('all')) || [];
    if (turn !== drawing) return;
    all.sort((a, b) => (b.at || 0) - (a.at || 0));
    $('box').hidden = $('tobox').hidden = !all.length;
    $('tobox').textContent = `임시보관함 ${all.length}`;
    $('drafts').replaceChildren(...all.map(d => {
      const row = document.createElement('div'), t = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small');
      const n = +(d.id.match(/^post-(\d+)$/)?.[1] || 0), now = d.id === slot(), text = words(d.md);
      row.className = 'item';
      b.textContent = d.title.trim() || text.slice(0, 40) || '제목 없는 글';
      s.textContent = [now && '지금 쓰는 중', n && '올린 글을 고치던 것', d.at && new Date(d.at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }), d.photos?.length && `사진 ${d.photos.length}장`, d.title.trim() && text.slice(0, 40)].filter(Boolean).join(' · ');
      t.append(b, s); row.append(t);
      const btn = (label, fn) => { const x = document.createElement('button'); x.type = 'button'; x.className = 'ghost'; x.textContent = label; x.onclick = fn; row.append(x); return x };
      if (!now) btn('이어서 쓰기', async () => {
        if (busy) return;
        const p = n && posts.find(x => x.number === n);
        await (p ? load(p) : load(null, d.id));
        scrollTo({ top: 0 }); editor.focus();
      });
      let armed = false;
      const del = btn('지우기', async () => {
        if (busy) return;
        if (!armed) { armed = true; del.textContent = '정말 지울까요?'; setTimeout(() => { armed = false; del.textContent = '지우기' }, 4000); return }
        if (d.id !== slot()) { await draft('delete', d.id); return drawBox() }
        clearTimeout(timer); dirty = false;
        await draft('delete', d.id);
        await load(null, n ? draftId : '');
      });
      return row;
    }));
  }
  $('fresh')?.addEventListener('click', async () => { if (busy) return; await load(null); say('msg', $('box').hidden ? '' : '새 글이에요. 쓰던 글은 임시보관함에 있어요.'); $('title').focus() });

  /* ---------- 내 글 ---------- */
  function drawMine() {
    $('list').replaceChildren(...posts.map(p => {
      const row = document.createElement('div'), t = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small');
      row.className = p.state === 'open' ? 'item' : 'item off';
      b.textContent = p.title;
      s.textContent = [new Date(p.created_at).toLocaleDateString('ko-KR', { dateStyle: 'long', timeZone: 'Asia/Seoul' }), p.labels.map(l => l.name).join(', '), p.state === 'open' ? '' : '내린 글'].filter(Boolean).join(' · ');
      t.append(b, s);
      const btn = (text, fn) => { const x = document.createElement('button'); x.type = 'button'; x.className = 'ghost'; x.textContent = text; x.onclick = fn; return x };
      row.append(t, btn('고치기', async () => { if (busy) return; await load(p); scrollTo({ top: 0 }); $('title').focus() }));
      let armed = false;
      const toggle = btn(p.state === 'open' ? '내리기' : '다시 올리기', async () => {
        if (busy) return;
        if (p.state === 'open' && !armed) { armed = true; toggle.textContent = '정말 내릴까요?'; setTimeout(() => { armed = false; toggle.textContent = '내리기' }, 4000); return }
        toggle.disabled = true;
        try {
          const x = await gh(`${R}/issues/${p.number}`, 'PATCH', { state: p.state === 'open' ? 'closed' : 'open' });
          posts = posts.map(q => (q.number === x.number ? x : q)); drawMine();
          follow(x.number, x.state === 'open' ? x.updated_at : null);
        } catch (e) { toggle.disabled = false; say('msg', e.message) }
      });
      row.append(toggle);
      return row;
    }));
    $('empty').hidden = posts.length > 0;
  }
  async function loadMine() {
    const all = [];
    for (let page = 1; ; page++) {
      const l = await gh(`${R}/issues?state=all&creator=${owner}&per_page=100&page=${page}`);
      all.push(...l.filter(p => !p.pull_request));
      if (l.length < 100) break;
    }
    posts = all; learn(all.flatMap(p => p.labels.map(l => l.name)));
    drawTags(); drawMine();
  }

  /* ---------- 시작 ---------- */
  async function openDesk() {
    navigator.storage?.persist?.().catch(() => {}); // 브라우저가 임시저장을 함부로 지우지 않게 부탁한다
    $('join').hidden = true; $('desk').hidden = false;
    if (!editor) {
      const photo = document.createElement('button');
      photo.type = 'button'; photo.className = 'photo toastui-editor-toolbar-icons'; photo.style.backgroundImage = 'none'; photo.textContent = '사진 넣기';
      photo.onclick = () => $('file').click();
      const frame = document.createElement('button');
      frame.type = 'button'; frame.className = 'photo frame toastui-editor-toolbar-icons'; frame.style.backgroundImage = 'none'; frame.textContent = '틀 넣기';
      frame.onclick = addTemplate;
      editor = new DiaryEditor({
        el: $('editor'), height: 'auto', minHeight: '360px', initialEditType: 'wysiwyg', hideModeSwitch: true, language: 'ko-KR', theme: 'dark',
        usageStatistics: false, autofocus: false, placeholder: '본 것, 느낀 것, 떠오른 해결 방법. 편하게 적어보세요.',
        toolbarItems: [[{ name: 'photo', el: photo, tooltip: '사진 넣기' }, ...(template.length ? [{ name: 'frame', el: frame, tooltip: '상황부터 느낀 점까지 칸 넣기' }] : [])], ['heading', 'bold', 'italic', 'strike'], ['quote', 'ul', 'ol', 'link'], ['code', 'codeblock']],
        hooks: { addImageBlobHook: blob => { addPhotos([blob]); return false } },
      });
      editor.on('change', changed);
      $('title').addEventListener('input', changed);
      $('title').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); editor.focus() } });
      $('file').addEventListener('change', async e => { const f = [...e.target.files]; e.target.value = ''; await addPhotos(f) });
      const z = $('drop'), has = e => [...(e.dataTransfer?.types || [])].includes('Files');
      z.addEventListener('dragover', e => { if (has(e)) { e.preventDefault(); z.classList.add('on') } });
      z.addEventListener('dragleave', e => { if (!z.contains(e.relatedTarget)) z.classList.remove('on') });
      z.addEventListener('drop', e => { if (!has(e)) return; e.preventDefault(); e.stopPropagation(); z.classList.remove('on'); addPhotos(e.dataTransfer.files) }, true);
      z.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); e.stopPropagation(); addPhotos(f) } }, true);
    }
    drawTags();
    // 마지막에 쓰던 새 글을 이어서 연다
    const last = ((await draft('all')) || []).filter(d => !d.id.startsWith('post-')).sort((a, b) => (b.at || 0) - (a.at || 0))[0]?.id;
    const n = Number(new URLSearchParams(location.search).get('n'));
    try {
      await loadMine();
      const p = n && posts.find(x => x.number === n);
      if (p) draftId = last || `d-${Date.now()}`;
      await (p ? load(p) : load(null, last));
      if (n && !p) say('msg', '고칠 글을 찾지 못했어요. 새 글을 쓸 수 있어요.');
    } catch (e) { await load(null, last); say('msg', e.message) }
  }
  $('joinform').addEventListener('submit', async e => {
    e.preventDefault();
    const t = $('key').value.trim();
    if (!t) return say('joinmsg', '만든 키를 붙여넣어 주세요.');
    $('joinbtn').disabled = true; say('joinmsg', '확인하는 중이에요.');
    try { await check(t); key = t; store.set(KEY, t); $('key').value = ''; say('joinmsg', ''); await openDesk() }
    catch (err) { say('joinmsg', err.message || '확인하지 못했어요. 다시 눌러주세요.') }
    $('joinbtn').disabled = false;
  });
  $('leave').addEventListener('click', () => { store.set(KEY, ''); key = ''; location.href = location.pathname });

  key = store.get(KEY);
  if (key) openDesk(); else $('join').hidden = false;
}

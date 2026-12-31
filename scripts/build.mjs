// GitHub Issues에 쓴 글을 읽어서 _site 폴더에 일기장을 만든다. 설치할 패키지는 없다.
// - 저장소 주인이 쓴, 열려 있는 Issue만 일기가 된다. 다른 사람이 쓴 Issue는 무시한다.
// - 사진은 사이트 안으로 복사한다. GitHub가 주는 사진 주소는 금방 만료될 수 있기 때문이다.
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const repo = process.env.GITHUB_REPOSITORY || 'pangpanggit/dailynote';
const [owner] = repo.split('/');
const token = process.env.GITHUB_TOKEN;
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const cfg = JSON.parse(await readFile('config.json', 'utf8'));
const out = '_site';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const unesc = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const call = (path, init = {}) => fetch(`${api}/repos/${repo}${path}`, {
  ...init,
  headers: { accept: 'application/vnd.github.full+json', ...(token && { authorization: `Bearer ${token}` }) },
});

async function loadIssues() {
  if (process.env.ISSUES_FILE) return JSON.parse(await readFile(process.env.ISSUES_FILE, 'utf8'));
  const all = [];
  for (let page = 1; ; page++) {
    const r = await call(`/issues?state=open&creator=${owner}&per_page=100&page=${page}`);
    if (!r.ok) throw new Error(`Issue를 읽지 못했습니다 (${r.status}): ${await r.text()}`);
    const list = await r.json();
    all.push(...list);
    if (list.length < 100) return all;
  }
}

async function ensureLabels() {
  if (!token || process.env.ISSUES_FILE) return;
  for (const name of cfg.tags) {
    const r = await call('/labels', { method: 'POST', body: JSON.stringify({ name, color: 'ffab6b' }) });
    if (!r.ok && r.status !== 422) console.warn(`태그 "${name}"을 만들지 못했습니다 (${r.status})`); // 422: 이미 있음
  }
}

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
async function saveImages(html) {
  // GitHub가 사진 주소를 자기 중계 주소로 바꿔둔 경우 원래 주소로 되돌린다
  html = html.replace(/<img\b[^>]*>/g, t => {
    const real = t.match(/data-canonical-src="([^"]+)"/)?.[1];
    return real ? t.replace(/\ssrc="[^"]*"/, ` src="${real}"`) : t;
  });
  const srcs = [...new Set([...html.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/g)].map(m => m[1]))];
  let first = '';
  for (const src of srcs) {
    const url = unesc(src);
    if (!url.startsWith('https://')) continue;
    // 글쓰기 화면에서 올린 사진은 저장소 images 폴더에 있다
    const local = url.match(new RegExp(`^https://(?:raw\\.githubusercontent\\.com/${repo}/main|github\\.com/${repo}/(?:raw|blob)/main)/(images/\\d{4}/[\\w-]+\\.(?:jpg|png|gif))(?:\\?|$)`, 'i'))?.[1];
    try {
      if (local) {
        const name = `img/${local.split('/').pop()}`;
        await cp(local, `${out}/${name}`);
        html = html.replaceAll(`"${src}"`, `"../${name}"`);
        first ||= name;
        continue;
      }
      const r = await fetch(url);
      const ext = TYPES[(r.headers.get('content-type') || '').split(';')[0]];
      if (!r.ok || !ext) throw new Error(`${r.status} ${r.headers.get('content-type')}`);
      const buf = Buffer.from(await r.arrayBuffer());
      const name = `img/${createHash('sha256').update(buf).digest('hex').slice(0, 16)}.${ext}`;
      await writeFile(`${out}/${name}`, buf);
      html = html.replaceAll(`"${src}"`, `"../${name}"`);
      first ||= name;
    } catch (e) {
      console.warn(`사진을 가져오지 못했습니다: ${url.split('?')[0]} (${e.message})`);
    }
  }
  // GitHub는 사진을 원본 링크로 감싼다. 링크는 벗기고 사진만 남긴다.
  html = html.replace(/<a\b[^>]*>\s*(<img\b[^>]*>)\s*<\/a>/g, '$1').replace(/<img /g, '<img loading="lazy" ');
  html = html.replace(/<li>\s*(?:<p>\s*<\/p>|<br\s*\/?>)?\s*<\/li>\s*/g, ''); // 내용 없는 목록 점은 뺀다
  return { html, first };
}

const kst = iso => {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(iso)).split('-');
  return { iso: `${y}-${m}-${d}`, month: `${y}년 ${+m}월`, day: +d, full: `${y}년 ${+m}월 ${+d}일` };
};
const plain = html => unesc(html.replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

// 파일이 바뀌면 주소도 바뀌게 해서, 브라우저가 옛날 파일을 쓰지 않게 한다
const stamp = {};
for (const f of await readdir('assets', { recursive: true })) {
  if (/\.(js|css|svg)$/.test(f)) stamp[f.replaceAll('\\', '/')] = createHash('sha256').update(await readFile(`assets/${f}`)).digest('hex').slice(0, 8);
}
const page = o => layout(o).replace(/((?:href|src)="[^"]*?assets\/)([\w./-]+)"/g, (m, a, f) => (stamp[f] ? `${a}${f}?v=${stamp[f]}"` : m));
const layout = ({ title, desc, root, body, head = '' }) => `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2396405f'/%3E%3Ccircle cx='16' cy='18' r='8' fill='%23ffe0a3'/%3E%3Cpath d='M0 20h32v5a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7z' fill='%2324152c'/%3E%3C/svg%3E">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hahmlet:wght@500;700&family=IBM+Plex+Sans+KR:wght@400;500;600&display=swap">
<link rel="stylesheet" href="${root}assets/style.css">
${head}</head>
<body>
${body}
<footer><div class="wrap"><span>${esc(cfg.description)}</span><a href="https://github.com/${esc(owner)}">github.com/${esc(owner)}</a><a href="${root}write/">주인장 글쓰기</a></div></footer>
<script src="${root}assets/owner.js"></script>
</body>
</html>
`;
const nav = root => `<nav class="nav"><a href="${root}">${esc(cfg.name)}</a><div><a href="${root}#diary">일기</a><a href="https://github.com/${esc(owner)}">GitHub</a></div></nav>`;

await rm(out, { recursive: true, force: true });
await mkdir(`${out}/img`, { recursive: true });
await cp('assets', `${out}/assets`, { recursive: true });
await ensureLabels();

const issues = (await loadIssues())
  .filter(i => !i.pull_request && i.state === 'open' && i.user?.login?.toLowerCase() === owner.toLowerCase())
  .sort((a, b) => b.created_at.localeCompare(a.created_at));
const live = new Set(issues.map(i => String(i.number)));

const posts = [];
for (const i of issues) {
  // 글에 #3 처럼 적으면 3번 일기로 이어진다.
  const linked = (i.body_html || '').replace(new RegExp(`href="https://github\\.com/${repo}/issues/(\\d+)"`, 'gi'),
    (m, n) => (live.has(n) ? `href="../${n}/"` : m));
  const { html, first } = await saveImages(linked);
  posts.push({ n: i.number, title: i.title, tags: i.labels.map(l => l.name ?? l), date: kst(i.created_at), html, first, text: plain(html), lead: plain(html.replace(/<h([1-6])\b[\s\S]*?<\/h\1>/g, ' ')), updated: i.updated_at });
}

for (const [k, p] of posts.entries()) {
  const older = posts[k + 1], newer = posts[k - 1];
  await mkdir(`${out}/${p.n}`, { recursive: true });
  await writeFile(`${out}/${p.n}/index.html`, page({
    title: `${p.title} | ${cfg.name}`, desc: cut(p.lead, 120) || cfg.description, root: '../',
    body: `<header class="strip"><div class="wrap">${nav('../')}<h1>${esc(p.title)}</h1><p><time datetime="${p.date.iso}">${p.date.full}</time>${p.tags.length ? ` · ${esc(p.tags.join(', '))}` : ''}</p><a class="btn fix" href="../write/?n=${p.n}" data-owner hidden>고치기</a></div></header>
<main class="wrap read"><article class="body">${p.html}</article>
${older || newer ? `<nav class="pn" aria-label="다른 일기">${older ? `<a href="../${older.n}/"><small>이전 일기</small>${esc(older.title)}</a>` : ''}${newer ? `<a class="nx" href="../${newer.n}/"><small>다음 일기</small>${esc(newer.title)}</a>` : ''}</nav>` : ''}</main>`,
  }));
}

const months = Map.groupBy ? Map.groupBy(posts, p => p.date.month) : posts.reduce((m, p) => m.set(p.date.month, [...(m.get(p.date.month) || []), p]), new Map());
const state = JSON.stringify(Object.fromEntries(posts.map(p => [p.n, p.updated])));
const row = p => `<a class="row" href="${p.n}/" data-tags="${esc(JSON.stringify(p.tags))}" data-text="${esc(`${p.title} ${p.tags.join(' ')} ${p.text}`.toLowerCase())}"><time datetime="${p.date.iso}">${p.date.day}</time><div><b>${esc(p.title)}</b><p>${esc(cut(p.lead, 90))}</p>${p.tags.length ? `<span class="tg">${esc(p.tags.join(', '))}</span>` : ''}</div>${p.first ? `<img src="${p.first}" alt="" loading="lazy">` : ''}</a>`;
const used = [...new Set([...cfg.tags, ...posts.flatMap(p => p.tags)])].filter(t => posts.some(p => p.tags.includes(t)));

await writeFile(`${out}/index.html`, page({
  title: `${cfg.name} | ${owner}`, desc: cfg.description, root: './',
  body: `<header class="hero"><img src="assets/city.svg" alt=""><div class="wrap">${nav('./')}<h1>${cfg.headline.map(esc).join('<br>')}</h1><a class="btn go" href="#diary">일기 보기</a></div></header>
<main id="diary" class="wrap" data-state="${esc(state)}">
<div class="top"><h2>일기</h2><div class="act">${posts.length ? '<input id="q" type="search" placeholder="일기 검색" aria-label="일기 검색">' : ''}<a class="btn" href="write/" data-owner hidden>글 쓰기</a></div></div>
${used.length ? `<div id="tags" class="tags" role="group" aria-label="태그로 거르기">${['전체', ...used].map((t, k) => `<button type="button" data-t="${k ? esc(t) : ''}" aria-pressed="${!k}">${esc(t)}</button>`).join('')}</div>` : ''}
${[...months].map(([m, ps]) => `<section class="month"><h3>${m}</h3>${ps.map(row).join('\n')}</section>`).join('\n')}
<p class="none" id="none"${posts.length ? ' hidden' : ''}>${posts.length ? '찾는 일기가 없어요. 다른 단어나 태그로 찾아보세요.' : '아직 첫 일기를 쓰기 전이에요.'}</p>
</main>
${posts.length ? '<script src="assets/list.js"></script>' : ''}`,
}));
await writeFile(`${out}/404.html`, page({
  title: `없는 페이지 | ${cfg.name}`, desc: cfg.description, root: `/${repo.split('/')[1]}/`,
  body: `<header class="strip"><div class="wrap">${nav(`/${repo.split('/')[1]}/`)}<h1>여기엔 일기가 없어요</h1><p>글이 내려갔거나 주소가 바뀌었을 수 있어요.</p></div></header>`,
}));
// 글쓰기 화면이 "일기장에 올라갔는지" 확인할 때 읽는다
await writeFile(`${out}/state.json`, state);

const newKey = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: repo.split('/')[1], description: '일기장 글쓰기', target_name: owner, expires_in: '366', contents: 'write', issues: 'write' })}`;
await mkdir(`${out}/write`, { recursive: true });
await writeFile(`${out}/write/index.html`, page({
  title: `글 쓰기 | ${cfg.name}`, desc: cfg.description, root: '../',
  head: `<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data: https:; connect-src 'self' https://api.github.com; form-action 'none'; base-uri 'none'">
<link rel="stylesheet" href="../assets/vendor/editor.css">
<link rel="stylesheet" href="../assets/write.css">
`,
  body: `<header class="strip thin"><div class="wrap">${nav('../')}</div></header>
<script type="application/json" id="cfg">${JSON.stringify({ owner, repo: repo.split('/')[1], tags: cfg.tags, template: cfg.template || [] }).replace(/</g, '\\u003c')}</script>
<main class="desk">
<section id="join" hidden>
  <h1>글쓰기 연결하기</h1>
  <p>처음 한 번만 하면 이 브라우저에서 바로 글을 쓸 수 있어요. 일기장 주인만 쓸 수 있는 화면이에요.</p>
  <ol>
    <li><a class="btn" href="${esc(newKey)}" target="_blank" rel="noopener">GitHub에서 키 만들기</a></li>
    <li>열린 화면에서 이렇게 되어 있는지 보고, 맨 아래 <b>Generate token</b>을 눌러요.
      <dl><dt>Repository access</dt><dd>Only select repositories, 그다음 ${esc(repo.split('/')[1])}</dd><dt>Issues</dt><dd>Read and write</dd><dt>Contents</dt><dd>Read and write</dd></dl></li>
    <li>나온 키를 복사해서 여기 붙여넣어요. 다른 사람이나 채팅창에는 보내지 마세요.</li>
  </ol>
  <form id="joinform"><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_ 으로 시작하는 키" aria-label="연결 키"><button class="btn" id="joinbtn">연결하기</button></form>
  <p class="say" id="joinmsg" role="status"></p>
  <p class="small">키는 이 브라우저에만 저장돼요. 여럿이 쓰는 컴퓨터에서는 연결하지 마세요.</p>
</section>
<section id="desk" hidden>
  <form id="form">
    <div class="headrow"><h1 id="head">글 쓰기</h1><a href="#box" class="quit" id="tobox" hidden></a><button type="button" class="quit" id="fresh">새 글</button></div>
    <input id="title" type="text" maxlength="200" autocomplete="off" placeholder="제목" aria-label="제목">
    <div class="pick"><div id="ptags" class="tags" role="group" aria-label="태그"></div><input id="newtag" type="text" placeholder="새 태그" aria-label="새 태그, Enter로 추가" enterkeyhint="done"></div>
    <div id="drop"><div id="editor"></div></div>
    <input id="file" type="file" accept="image/*" multiple hidden>
    <div class="bar"><p class="say" id="msg" role="status"></p><button type="button" class="ghost" id="cancel" hidden>고치기 취소</button><button type="button" class="ghost" id="keep">임시저장</button><button class="btn" id="send">올리기</button></div>
  </form>
  <section id="box" hidden><h2>임시보관함</h2><p class="small">이 브라우저에만 있고 다른 사람은 볼 수 없어요.</p><div id="drafts"></div></section>
  <section id="mine"><h2>내 글</h2><p class="small" id="empty" hidden>아직 쓴 글이 없어요.</p><div id="list"></div>
  <p class="small">내린 글은 일기장에서만 사라지고 GitHub 기록에는 공개로 남아요. 완전히 지우려면 <a href="https://github.com/${esc(repo)}/issues?q=is%3Aissue" target="_blank" rel="noopener"><u>GitHub에서 삭제</u></a>해주세요.</p></section>
  <p class="foot"><button type="button" class="quit" id="leave">이 브라우저에서 연결 끊기</button></p>
</section>
</main>
<script src="../assets/vendor/editor.js"></script>
<script src="../assets/write.js"></script>`,
}));
console.log(`일기 ${posts.length}편으로 사이트를 만들었습니다.`);

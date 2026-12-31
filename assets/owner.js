// 글쓰기 연결을 마친 브라우저(주인)에게만 "글 쓰기", "고치기" 버튼을 보여준다.
try {
  if (localStorage.getItem('dailynote-key')) for (const el of document.querySelectorAll('[data-owner]')) el.hidden = false;
} catch {}

// 브라우저가 옛날 목록을 기억하고 있으면 새 글이 안 보인다. 바뀐 게 있으면 한 번 새로 불러온다.
{
  const list = document.getElementById('diary');
  const fresh = async () => {
    if (document.hidden) return;
    try {
      const now = await (await fetch(`state.json?t=${Date.now()}`, { cache: 'no-store' })).text();
      if (now === list.dataset.state || sessionStorage.getItem('dailynote-seen') === now) return;
      sessionStorage.setItem('dailynote-seen', now); // 같은 내용으로 두 번 새로고침하지 않는다
      await fetch(location.pathname, { cache: 'reload' });
      location.reload();
    } catch {}
  };
  if (list?.dataset.state) {
    fresh();
    document.addEventListener('visibilitychange', fresh);
    setInterval(fresh, 30000);
  }
}

// 글쓰기 연결을 마친 브라우저(주인)에게만 "글 쓰기", "고치기" 버튼을 보여준다.
try {
  if (localStorage.getItem('dailynote-key')) for (const el of document.querySelectorAll('[data-owner]')) el.hidden = false;
} catch {}

// 태그 거르기와 검색
{
  const q = document.getElementById('q'), tags = document.getElementById('tags'), none = document.getElementById('none');
  const rows = [...document.querySelectorAll('.row')].map(el => ({ el, tags: JSON.parse(el.dataset.tags), text: el.dataset.text }));
  let tag = '';
  const draw = () => {
    const w = q.value.trim().toLowerCase();
    let hit = 0;
    for (const r of rows) hit += !(r.el.hidden = !((!tag || r.tags.includes(tag)) && r.text.includes(w)));
    for (const m of document.querySelectorAll('.month')) m.hidden = !m.querySelector('.row:not([hidden])');
    none.hidden = hit > 0;
  };
  q.addEventListener('input', draw);
  tags?.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    tag = b.dataset.t;
    for (const x of tags.children) x.setAttribute('aria-pressed', x === b);
    draw();
  });
  draw();
}

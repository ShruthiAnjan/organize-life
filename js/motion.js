/* Organize Life Co. — motion layer
   Entrances play only when you open a page (not every time you tick something),
   values glide from old to new, and the thing you just touched gets a little pop.
   Everything switches off with Settings → Animations or the system's Reduce Motion. */
(function(){
'use strict';
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const on = () => LOS.animOn();

/* ---------- remember what was on screen, so updates glide instead of restarting ---------- */
let prev = null;
LOS.beforeRender = view => {
  prev = {
    page: LOS.state.page,
    bars: $$('.progress>i[data-w]', view).map(i => i.style.width),
    rings: $$('.ring .fg[data-off]', view).map(c => c.style.strokeDashoffset),
    tabsX: $$('.tabs,.seg', view).map(t => t.scrollLeft)
  };
};

/* ---------- "just touched" pop: find the same control again after the page redraws ---------- */
let touched = null;
const keyOf = el => {
  const a = []; for (const at of el.attributes) if (at.name.startsWith('data-') || at.name === 'value' || at.name === 'name') a.push(at.name + '=' + at.value);
  return el.tagName + '|' + a.sort().join('|');
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action],[data-change],input.cb');
  if (!el || el.closest('#nav')) return;
  touched = {key: keyOf(el), t: Date.now(), checked: el.type === 'checkbox' ? el.checked : null};
  if (on()) popNow(el);
}, true);
function popNow(el) {
  const r = el.getBoundingClientRect(); if (r.width > 320 || r.height > 160) return;
  el.classList.remove('just'); void el.offsetWidth; el.classList.add('just');
  if (el.matches('input.cb') && el.checked) doneFlash(el);
}
function doneFlash(el) {
  const row = el.closest('.item,.prio,.kcard,.hn'); if (!row) return;
  row.classList.remove('just-done'); void row.offsetWidth; row.classList.add('just-done');
}
function replayTouched(view) {
  if (!touched || Date.now() - touched.t > 900) return;
  const k = touched.key; touched = null;
  const el = $$('[data-action],[data-change],input.cb', view).find(x => keyOf(x) === k);
  if (el) { el.classList.add('just'); if (el.matches('input.cb') && el.checked) doneFlash(el); }
}
LOS.flash = (sel, cls = 'landed') => { LOS._flash = {sel, cls, t: Date.now()}; };

/* ---------- count numbers up ---------- */
const NUM = /^([^\d\-]*?)(-?\d[\d,]*(?:\.\d+)?)([^\d]*)$/;
function countUp(el) {
  const txt = el.textContent.trim(); const m = txt.match(NUM); if (!m) return;
  const target = parseFloat(m[2].replace(/,/g, '')); if (!isFinite(target) || Math.abs(target) < 2) return;
  const dec = (m[2].split('.')[1] || '').length, commas = m[2].includes(',');
  const fmt = v => { let s = v.toFixed(dec); if (commas) { const [i, d] = s.split('.'); s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? '.' + d : ''); } return m[1] + s + m[3]; };
  const t0 = performance.now(), dur = 900;
  el.style.fontVariantNumeric = 'tabular-nums';
  const step = now => { const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 4); el.textContent = fmt(target * e); if (p < 1) requestAnimationFrame(step); else el.textContent = txt; };
  el.textContent = fmt(0); requestAnimationFrame(step);
}

/* ---------- staggered entrance + reveal on scroll ---------- */
let io = null;
function entrance(view) {
  io && io.disconnect();
  const parts = [];
  for (const c of view.children) {
    if (c.matches('.grid,.stats,.tiles,.pins,.masonry,.widgets')) parts.push(...c.children); else parts.push(c);
  }
  const vh = innerHeight; let i = 0, j = 0;
  io = 'IntersectionObserver' in window ? new IntersectionObserver(es => {
    let n = 0;
    es.forEach(e => { if (!e.isIntersecting) return; const el = e.target; io.unobserve(el); el.style.setProperty('--i', n++); el.classList.remove('pre'); el.classList.add('rise'); });
  }, {rootMargin: '0px 0px -40px 0px'}) : null;
  parts.forEach(el => {
    if (el.nodeType !== 1 || el.tagName === 'SCRIPT') return;
    const top = el.getBoundingClientRect().top;
    if (top < vh || !io) { el.style.setProperty('--i', Math.min(i++, 14)); el.classList.add('rise'); }
    else { el.classList.add('pre'); io.observe(el); j++; }
  });
  // lists slide in, one row after another
  $$('.item,.prio,.kcard', view).forEach(el => { const idx = Array.prototype.indexOf.call(el.parentNode.children, el); el.style.setProperty('--j', Math.min(idx, 12)); });
  // calendar & heat-map cells ripple in
  $$('.hm-day,.heat>i,.cal .day', view).forEach((el, k) => el.style.setProperty('--c', Math.min(k, 60)));
  $$('.stat .v:not([data-nc]),.ring .lbl b,.hero-num,[data-count]', view).forEach(countUp);
}

/* ---------- sliding indicator under the active tab / segment ---------- */
const indPos = {};
function indicators(root, fresh) {
  $$('.tabs,.seg', root).forEach((box, n) => {
    const onb = box.querySelector(':scope>button.on'); if (!onb) return;
    const key = LOS.state.page + ':' + (box.classList.contains('tabs') ? 't' : 's') + n;
    const isTabs = box.classList.contains('tabs');
    const ind = document.createElement('i'); ind.className = 'ind'; ind.setAttribute('aria-hidden', 'true');
    box.classList.add('has-ind'); box.appendChild(ind);
    const pos = {x: onb.offsetLeft, y: isTabs ? onb.offsetTop + onb.offsetHeight - 3 : onb.offsetTop, w: onb.offsetWidth, h: isTabs ? 2 : onb.offsetHeight};
    const place = p => { ind.style.transform = `translate(${p.x}px,${p.y}px)`; ind.style.width = p.w + 'px'; ind.style.height = p.h + 'px'; };
    const old = indPos[key];
    if (old && !fresh && on() && (old.x !== pos.x || old.y !== pos.y || old.w !== pos.w)) {
      ind.style.transition = 'none'; place(old); void ind.offsetWidth; ind.style.transition = ''; place(pos);
    } else place(pos);
    indPos[key] = pos;
  });
}

/* ---------- sidebar: the highlighted pill slides to the page you picked ---------- */
let navOld = null;
LOS.afterChrome = () => {
  const nav = document.getElementById('nav'); if (!nav) return;
  const a = nav.querySelector('.nav-item.active');
  let ind = nav.querySelector(':scope>.nav-ind');
  if (!a) { ind && ind.remove(); return; }
  if (!ind) { ind = document.createElement('i'); ind.className = 'nav-ind'; nav.prepend(ind); }
  nav.classList.add('has-ind');
  const pos = {y: a.offsetTop, h: a.offsetHeight, x: a.offsetLeft, w: a.offsetWidth};
  const place = p => { ind.style.transform = `translate(${p.x}px,${p.y}px)`; ind.style.width = p.w + 'px'; ind.style.height = p.h + 'px'; };
  if (navOld && on() && navOld.y !== pos.y) { ind.style.transition = 'none'; place(navOld); void ind.offsetWidth; ind.style.transition = ''; place(pos); }
  else place(pos);
  navOld = pos;
};

/* ---------- after every redraw ---------- */
LOS.afterRender = (view, fresh, mode) => {
  view.classList.toggle('fresh', !!fresh && on());
  const same = prev && prev.page === LOS.state.page;
  // keep sideways-scrolled tab strips where they were (phones), and keep the chosen tab in view
  if (same && !fresh) $$('.tabs,.seg', view).forEach((t, k) => { if (prev.tabsX[k]) t.scrollLeft = prev.tabsX[k]; });
  if (mode === 'tab') { const ob = view.querySelector('.tabs>button.on'); if (ob) { const t = ob.parentNode, l = ob.offsetLeft, r = l + ob.offsetWidth; if (l < t.scrollLeft + 8) t.scrollLeft = Math.max(0, l - 24); else if (r > t.scrollLeft + t.clientWidth - 8) t.scrollLeft = r - t.clientWidth + 24; } }
  if (mode === 'tab' || mode === 'swap') {
    // a tab switch only changes what's below the tabs: show it in place, without replaying the page
    $$('.progress>i[data-w]', view).forEach(i => { i.style.transition = 'none'; i.style.width = i.dataset.w + '%'; });
    $$('.ring .fg[data-off]', view).forEach(c => { c.style.transition = 'none'; c.style.strokeDashoffset = c.dataset.off; });
    requestAnimationFrame(() => requestAnimationFrame(() => $$('.progress>i[data-w],.ring .fg[data-off]', view).forEach(x => x.style.transition = '')));
    if (mode === 'tab' && on()) { const tabs = view.querySelector('.tabs'); if (tabs) { let n = tabs.nextElementSibling; while (n) { n.classList.add('tabswap'); n = n.nextElementSibling; } } }
  }
  if (!on()) { indicators(view, fresh); return; }
  if (fresh) entrance(view);
  else if (mode === 'tab' || mode === 'swap') { /* nothing to glide between: different content */ }
  else if (same) {
    // let bars and rings move from where they were to where they are now
    $$('.progress>i[data-w]', view).forEach((i, k) => { if (prev.bars[k] != null && prev.bars[k] !== '') { i.style.transition = 'none'; i.style.width = prev.bars[k]; void i.offsetWidth; i.style.transition = ''; } });
    $$('.ring .fg[data-off]', view).forEach((c, k) => { if (prev.rings[k]) { c.style.transition = 'none'; c.style.strokeDashoffset = prev.rings[k]; void c.getBoundingClientRect(); c.style.transition = ''; } });
  }
  indicators(view, fresh);
  replayTouched(view);
  const f = LOS._flash;
  if (f && Date.now() - f.t < 1500) { const el = view.querySelector(f.sel); if (el) { el.classList.add(f.cls); LOS._flash = null; } }
};
LOS.afterModal = wrap => { if (on()) { $$('.stat .v,.ring .lbl b', wrap).forEach(countUp); indicators(wrap, true); } else indicators(wrap, true); };

/* ---------- soft ripple where you press ---------- */
document.addEventListener('pointerdown', e => {
  if (!on() || e.button > 0) return;
  const el = e.target.closest('.btn,.nav-item,.seg>button,.tabs>button,.tile .a');
  if (!el || el.disabled) return;
  const target = el;
  const r = target.getBoundingClientRect(); const s = Math.max(r.width, r.height) * 2.2;
  const rp = document.createElement('span'); rp.className = 'ripple';
  rp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
  target.appendChild(rp); setTimeout(() => rp.remove(), 650);
}, {passive: true});

/* ---------- gentle parallax on page cover photos ---------- */
let ticking = false;
addEventListener('scroll', () => {
  if (ticking || !on()) return; ticking = true;
  requestAnimationFrame(() => { ticking = false; const c = document.querySelector('#view .page-hero .cover'); if (c) c.style.transform = `translateY(${Math.min(scrollY, 260) * .22}px) scale(1.04)`; });
}, {passive: true});

/* ---------- kanban: the card you drop lands softly ---------- */
document.addEventListener('dragstart', e => { const c = e.target.closest && e.target.closest('.kcard[data-drag]'); if (c) LOS.flash(`.kcard[data-drag="${CSS.escape(c.dataset.drag)}"]`, 'landed'); }, true);
})();

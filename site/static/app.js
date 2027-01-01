// Chef site behaviour.
// Shopping lists: one named list per person. State lives on the phone (localStorage) and, when
// CHEF_CFG.api is set, is mirrored to the household Google Sheet through the Apps Script web app so every
// phone sees the same list. Last write wins per list; other phones re-pull every 15 s while open.
(function (global) {
  const CFG = global.CHEF_CFG || { api: '', lists: ['Household'] };
  const LIST_KEY = 'chef.list';
  let DATA = null;
  let rerender = null;           // set by shopPage; called after a remote update
  let pushTimer = null, pulling = false;
  let onList = null;             // set by changeList while it changes a list, whichever one is picked

  function base() { return document.querySelector('nav .brand').getAttribute('href').replace('index.html', ''); }
  async function data() {
    if (DATA) return DATA;
    const res = await fetch(base() + 'recipes.json', { cache: 'no-cache' });
    DATA = await res.json();
    return DATA;
  }

  /* ---------- per-list state ---------- */
  // the list picked last in this browser; '' when none was (add buttons then ask, see chooseList)
  function picked() {
    if (onList) return onList;
    try { const n = localStorage.getItem(LIST_KEY); if (n && CFG.lists.includes(n)) return n; } catch {}
    return CFG.lists.length > 1 ? '' : CFG.lists[0];
  }
  function listName() { return picked() || CFG.lists[0]; }
  function setListName(n) { try { localStorage.setItem(LIST_KEY, n); } catch {} }
  function emptyState() { return { sel: { r: {}, t: [], m: [] }, custom: [], checked: {}, updated: 0 }; }
  function stateKey(n) { return 'chef.list.' + n; }
  function getState(n) {
    n = n || listName();
    try {
      const raw = localStorage.getItem(stateKey(n));
      if (raw) { const s = JSON.parse(raw); return { sel: { r: s.sel?.r || {}, t: s.sel?.t || [], m: s.sel?.m || [] }, custom: s.custom || [], checked: s.checked || {}, updated: s.updated || 0 }; }
      // one-time migration from the pre-list storage
      if (n === CFG.lists[0]) {
        const old = JSON.parse(localStorage.getItem('chef.selection.v1') || 'null');
        if (old) {
          const s = { sel: { r: old.r || {}, t: old.t || [], m: old.m || [] }, custom: JSON.parse(localStorage.getItem('chef.custom.v1') || '[]'), checked: JSON.parse(localStorage.getItem('chef.checked.v1') || '{}'), updated: Date.now() };
          localStorage.setItem(stateKey(n), JSON.stringify(s)); ['chef.selection.v1', 'chef.custom.v1', 'chef.checked.v1'].forEach(k => localStorage.removeItem(k));
          return s;
        }
      }
    } catch {}
    return emptyState();
  }
  function saveState(s, { remote = true } = {}) {
    s.updated = Math.max(Date.now(), (s.updated || 0) + 1);     // always newer than the copy it was made from
    try { localStorage.setItem(stateKey(listName()), JSON.stringify(s)); } catch {}
    updateNav();
    if (remote) pushSoon();
  }
  const getSel = () => getState().sel;
  function setSel(sel) { const s = getState(); s.sel = sel; saveState(s); }
  const getCustom = () => getState().custom;
  function setCustom(list) { const s = getState(); s.custom = list; saveState(s); }
  function addCustom(section, amount, item) { const l = getCustom(); l.push({ id: 'c' + Date.now() + Math.random().toString(36).slice(2, 6), section, amount: amount || '', item: item || '' }); setCustom(l); }
  /* A drink built on the Variations page, on the list as our own rows. Each row remembers how much every drink needs
     (by: {slug: {qty, unit, as}}), so adding the drink again replaces its amounts, and two drinks can share a bottle.
     rows: [{section, item, qty, unit, as}], as = "bottle" or "jar" when that is how it is bought. */
  const BOTTLE_FL_OZ = 25.4;     // 750 ml
  function buildAmount(row) {
    const needs = Object.values(row.by), as = needs[0].as;
    if (!as) return Units.merge(needs.map(x => ({ item: row.item, qty: x.qty, unit: x.unit })), {})[0].amount;
    const sum = u => needs.filter(x => x.unit === u).reduce((s, x) => s + x.qty, 0), units = [...new Set(needs.map(x => x.unit))];
    const n = Math.max(1, Math.ceil(sum('fl oz') / BOTTLE_FL_OZ - 1e-6));
    return `${n} ${as}${n > 1 ? 's' : ''} (${units.map(u => u === 'fl oz' ? Units.frac(sum(u)) + ' fl oz' : Units.fmtCount(sum(u), u)).join(' + ')})`;
  }
  const need = x => [x.qty, x.unit, x.as || ''].join(' ');
  // 'none' = not on the list, 'same' = on it exactly like this, 'differs' = on it with other bottles or amounts
  function buildOnList(slug, rows) {
    const l = getCustom(), mine = l.filter(c => c.by && c.by[slug]);
    if (!mine.length) return 'none';
    const byHand = new Set(l.filter(c => !c.by).map(c => norm(c.item)));
    const want = rows.filter(r => !byHand.has(norm(r.item)));
    return want.length === mine.length && want.every(r => mine.some(c => norm(c.item) === norm(r.item) && need(c.by[slug]) === need(r))) ? 'same' : 'differs';
  }
  // puts the drink on the list (rows = null takes it off) in place of whatever it had there, the recipe itself included
  function setBuild(slug, rows) {
    const s = getState(), before = new Map(s.custom.map(c => [c.id, c.amount]));
    s.custom.forEach(c => { if (c.by) delete c.by[slug]; });
    let n = 0;
    (rows || []).forEach((r, i) => {
      const row = s.custom.find(c => norm(c.item) === norm(r.item));
      if (row && !row.by) return;                    // written in by hand: leave it alone
      const x = { qty: r.qty, unit: r.unit, ...(r.as ? { as: r.as } : {}) };
      n++;
      if (row) row.by[slug] = x;
      else s.custom.push({ id: 'c' + Date.now() + i + Math.random().toString(36).slice(2, 6), section: r.section, item: r.item, by: { [slug]: x } });
    });
    s.custom = s.custom.filter(c => !c.by || Object.keys(c.by).length);
    s.custom.forEach(c => {
      if (!c.by) return;
      c.amount = buildAmount(c);
      if (rows && c.amount !== before.get(c.id)) delete s.checked['custom:' + c.id];   // a new amount is not bought yet
    });
    const recipe = !!(rows && s.sel.r[slug]);
    if (rows) delete s.sel.r[slug];
    saveState(s);
    return { rows: n, recipe };
  }
  const checked = () => getState().checked;
  function setChecked(c) { const s = getState(); s.checked = c; saveState(s); }

  /* ---------- sync with the shared sheet ---------- */
  // status light: green = shared list in sync; yellow = saving / just updated; red = can't reach the shared sheet
  function status(msg, cls) {
    const el = document.getElementById('sync-status'); if (!el) return;
    const light = cls === 'ok' ? 'green' : cls === 'busy' ? 'yellow' : 'red';
    el.className = 'small sync ' + light;
    el.innerHTML = `<span class="light"></span> Status: ${light === 'green' ? 'OK' : esc(msg)}`;
    el.title = msg;
  }
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  function pushSoon() { if (!CFG.api) return; clearTimeout(pushTimer); status('Saving…', 'busy'); pushTimer = setTimeout(() => push(), 800); }
  async function push(name = listName()) {      // true = saved, 'stale' = the sheet had a newer copy, taken instead, false = not saved
    if (!CFG.api) return true;
    const s = getState(name);
    try {
      const res = await fetch(CFG.api, { method: 'POST', body: JSON.stringify({ list: name, updated: s.updated, state: { sel: s.sel, custom: s.custom, checked: s.checked } }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
      const txt = await res.text();
      let j; try { j = JSON.parse(txt); } catch (e) { throw new Error(res.status === 403 || /You need access|Sign in/i.test(txt) ? 'access' : 'badjson'); }
      if (j.stale && j.state) { adopt(name, j); status('Updated from another phone', 'busy'); setTimeout(() => status('', 'ok'), 3000); return 'stale'; }
      if (!j.ok) throw new Error('refused');
      status('Saved to the shared list', 'ok'); return true;
    } catch (e) {
      if (e && e.message === 'access') status('Not saved to the shared sheet: its web app is not set to "Anyone" (fix in Apps Script → Manage deployments). Saved on this phone.', 'warn');
      else status('Offline. Saved on this phone; will sync when back online.', 'warn');
      return false;
    }
  }
  function adopt(name, j) {
    const s = { sel: { r: j.state.sel?.r || {}, t: j.state.sel?.t || [], m: j.state.sel?.m || [] }, custom: j.state.custom || [], checked: j.state.checked || {}, updated: j.updated || Date.now() };
    try { localStorage.setItem(stateKey(name), JSON.stringify(s)); } catch {}
    updateNav(); if (rerender) rerender();
  }
  async function pull({ quiet = false } = {}) {
    if (!CFG.api || pulling) return;
    pulling = true;
    const name = listName();
    try {
      const res = await fetch(CFG.api + (CFG.api.includes('?') ? '&' : '?') + 'list=' + encodeURIComponent(name) + '&_=' + Date.now(), { redirect: 'follow' });
      const txt = await res.text();
      let j; try { j = JSON.parse(txt); } catch (e) { throw new Error(res.status === 403 || /You need access|Sign in/i.test(txt) ? 'access' : 'badjson'); }
      const local = getState(name);
      if (j.state && (j.updated || 0) > (local.updated || 0)) { adopt(name, j); status('Updated from another phone', 'busy'); setTimeout(() => status('', 'ok'), 3000); }
      else if (!j.state && local.updated) { pushSoon(); }     // the sheet has nothing yet; seed it from this phone
      else if (!quiet) status('Shared list · in sync', 'ok');
    } catch (e) {
      if (e && e.message === 'access') status('The shared sheet\'s web app is not set to "Anyone". In Apps Script (signed in as the Google account that owns the sheet): Deploy → Manage deployments → edit → Who has access: Anyone → New version. Showing this phone\'s copy meanwhile.', 'warn');
      else if (e && e.message === 'badjson') status('The shared sheet replied with something other than list data; check the Apps Script code. Showing this phone\'s copy.', 'warn');
      else if (!quiet) status('Offline. Showing this phone\'s copy.', 'warn');
    }
    finally { pulling = false; }
  }
  function startPolling() {
    if (!CFG.api) { status('Not shared: lists live on this phone only (see docs/SHARED_LISTS.md).', 'warn'); return; }
    status('Checking the shared list…', 'busy');
    pull();
    setInterval(() => { if (document.visibilityState === 'visible') pull({ quiet: true }); }, 15000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull({ quiet: true }); });
  }

  /* ---------- nav ---------- */
  function updateNav() {
    const who = picked(), s = who ? getState() : emptyState();
    const n = Object.keys(s.sel.r).length + s.sel.t.length;
    const el = document.getElementById('nav-count');
    if (el) el.textContent = n ? n : '';
    document.querySelectorAll('button.add[data-slug]').forEach(b => {
      if (b.getAttribute('aria-busy') === 'true') return;
      const m = s.sel.r[b.dataset.slug], want = Number(b.dataset.mult) || m, on = !!m && m === want;
      const build = !m && b.dataset.mult && s.custom.some(c => c.by && c.by[b.dataset.slug]);
      b.textContent = !who ? '+ Add to list' : on ? `✓ On ${who}'s list${m > 1 ? ` (×${m})` : ''}` : m ? `Update ${who}'s list to ×${want}`
        : build ? `Replace the variation on ${who}'s list` : `+ ${who}'s list`;
      b.classList.toggle('on', on);
    });
  }
  // Ticks stay on the list after their recipe is taken off. Newly added ingredients are not bought yet, so adding clears
  // theirs; otherwise last month's tick crosses the bread out (or hides it, with "hide checked" on). Needs DATA loaded.
  function untick(s, things) {
    const names = new Set((things || []).map(i => i.item.trim().toLowerCase()));
    Object.keys(s.checked).forEach(k => { if (!k.startsWith('custom:') && names.has(k.slice(0, k.lastIndexOf('|')))) delete s.checked[k]; });
  }
  // After something is taken off: forget the ticks of items nothing left on the list needs. Needs DATA loaded.
  function sweep(s) {
    const rows = new Set(s.custom.map(c => 'custom:' + c.id));
    const names = DATA && new Set([...Object.keys(s.sel.r).flatMap(slug => ingredientsOf(slug) || []), ...DATA.templates.filter(t => s.sel.t.includes(t.slug)).flatMap(t => t.items)].map(i => i.item.trim().toLowerCase()));
    Object.keys(s.checked).forEach(k => { if (k.startsWith('custom:') ? !rows.has(k) : names && !names.has(k.slice(0, k.lastIndexOf('|')))) delete s.checked[k]; });
  }
  const ingredientsOf = slug => DATA?.recipes.find(r => r.slug === slug)?.ingredients;
  // m: how many times the recipe, on a page with a scale. On the list at another number: change the number, don't take it off.
  function putRecipe(slug, m, on) {
    if (m && getCustom().some(c => c.by && c.by[slug])) setBuild(slug, null);
    const s = getState();
    if (on) { if (!s.sel.r[slug]) untick(s, ingredientsOf(slug)); s.sel.r[slug] = m || s.sel.r[slug] || 1; } else { delete s.sel.r[slug]; sweep(s); }
    saveState(s);
  }
  // takes the sheet's copy of a list if it is newer than this phone's; throws when the sheet can't be read
  async function freshen(name) {
    if (!CFG.api) return;
    const res = await fetch(CFG.api + (CFG.api.includes('?') ? '&' : '?') + 'list=' + encodeURIComponent(name) + '&_=' + Date.now(), { redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const j = await res.json();
    if (!j.ok) throw new Error('refused');
    if (j.state && (j.updated || 0) > (getState(name).updated || 0)) adopt(name, j);
  }
  /* Changes a list from an add button. The whole list is saved at once, so this phone's copy has to be current first:
     adding to an old copy would wipe what others put on the list since. change() makes the change with the functions
     above and may run again on a newer copy. Gives back { done: what change() returned }, or null when the sheet
     can't be reached; then nothing has changed. */
  async function changeList(name, change) {
    const run = () => { onList = name; try { return change(); } finally { onList = null; } };
    if (!CFG.api) return { done: run() };
    try {
      for (let tries = 0; tries < 3; tries++) {
        await freshen(name);
        const before = localStorage.getItem(stateKey(name)), done = run(), mine = getState(name).updated;
        clearTimeout(pushTimer);
        const saved = await push(name);
        if (saved === true) return { done };
        if (saved === false) {
          if (getState(name).updated === mine) { if (before === null) localStorage.removeItem(stateKey(name)); else localStorage.setItem(stateKey(name), before); }
          break;
        }
      }
    } catch {}
    return null;
  }
  // the same with the button's own messages; label() puts its usual text back
  async function tapList(b, busy, name, change, label) {
    if (b.getAttribute('aria-busy') === 'true') return null;
    const who = document.getElementById('add-to');
    b.setAttribute('aria-busy', 'true'); b.textContent = busy; if (who) who.disabled = true;
    const res = await changeList(name, change);
    if (who) who.disabled = false;
    if (!res) { b.textContent = 'Not saved. Try again'; await new Promise(r => setTimeout(r, 3000)); }
    b.removeAttribute('aria-busy'); updateNav(); label();
    return res;
  }
  // the picked list, or, when this browser has none yet, asks whose and remembers it; '' = closed without choosing
  function chooseList() {
    if (picked()) return Promise.resolve(picked());
    return new Promise(done => {
      const dlg = document.createElement('dialog'); dlg.className = 'item-card'; dlg.setAttribute('aria-label', 'Choose a list');
      dlg.innerHTML = `<div class="item-card-body"><button type="button" class="btn small close" aria-label="Close">×</button><h2>Choose a list</h2>
        <ul class="v-list">${CFG.lists.map(n => `<li><button type="button" data-list="${esc(n)}">${esc(n)}</button></li>`).join('')}</ul></div>`;
      let n = '';
      dlg.addEventListener('click', e => { const b = e.target.closest('[data-list]'); if (b) n = b.dataset.list; if (b || e.target === dlg || e.target.closest('.close')) dlg.close(); });
      dlg.addEventListener('close', () => {
        dlg.remove();
        if (n) { setListName(n); const who = document.getElementById('add-to'); if (who) who.value = n; }
        done(n);
      });
      document.body.appendChild(dlg); dlg.showModal();
    });
  }
  async function tapAdd(b) {
    if (b.getAttribute('aria-busy') === 'true') return;
    const slug = b.dataset.slug, m = Number(b.dataset.mult) || 0, on = !b.classList.contains('on');
    const name = await chooseList(); if (!name) return;
    await data().catch(() => {});      // for the ticks to clear; the recipe goes on or off without them too
    return tapList(b, on ? 'Adding…' : 'Removing…', name, () => putRecipe(slug, m, on), () => {});
  }
  document.addEventListener('click', e => { const b = e.target.closest('button.add[data-slug]'); if (b) tapAdd(b); });

  (function () {
    const b = document.getElementById('theme-toggle'); if (!b) return;
    const apply = () => { const dark = document.documentElement.getAttribute('data-theme') === 'dark'; b.textContent = dark ? '☀' : '☾'; };
    b.addEventListener('click', () => { const dark = document.documentElement.getAttribute('data-theme') === 'dark'; if (dark) document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', 'dark'); try { localStorage.setItem('chef.theme', dark ? 'light' : 'dark'); } catch {} apply(); });
    apply();
  })();
  (function () {   // nav "Resources" menu: line the panel up under its label; close on outside tap or Esc
    const d = document.getElementById('nav-more'); if (!d) return;
    // The nav scrolls sideways, and iPhone Safari clips anything inside a scrolling box, even position:fixed.
    // So the panel is moved out to <body> and shown/hidden by hand (without JS it stays inside <details> and still works).
    const p = d.querySelector('.nav-panel'); p.id = 'nav-panel'; p.classList.add('no-print'); document.body.appendChild(p);
    const sum = d.querySelector('summary'); sum.setAttribute('aria-controls', 'nav-panel');
    const place = () => { const r = sum.getBoundingClientRect();
      const w = p.offsetWidth || 170, left = Math.max(8, Math.min(r.left - 12, window.innerWidth - w - 8));
      document.documentElement.style.setProperty('--more-left', left + 'px'); };
    const sync = () => { p.hidden = !d.open; if (d.open) { setNavHeight(); place(); } };
    sync();
    d.addEventListener('toggle', sync);
    window.addEventListener('resize', () => { if (d.open) place(); });
    document.querySelector('nav.nav').addEventListener('scroll', () => { d.open = false; });
    document.addEventListener('click', e => { if (d.open && !d.contains(e.target) && !p.contains(e.target)) d.open = false; });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && d.open) { d.open = false; sum.focus(); } });
  })();
  function setNavHeight() { const n = document.querySelector('nav.nav'); if (n) document.documentElement.style.setProperty('--nav-h', n.offsetHeight + 'px'); }
  window.addEventListener('load', setNavHeight); window.addEventListener('resize', setNavHeight); setNavHeight();

  /* ---------- recipes index ---------- */
  function indexPage() {
    const q = document.getElementById('q'), list = document.getElementById('list');
    const cards = [...list.querySelectorAll('.card')];
    let active = null;
    data().then(d => {
      const tags = new Map();
      d.recipes.forEach(r => (r.tags || []).forEach(t => tags.set(t, (tags.get(t) || 0) + 1)));
      const box = document.getElementById('tags');
      // Row 1: animal proteins. Row 2: courses. Everything else sits behind "More tags".
      const PROTEINS = ['chicken', 'pork', 'beef', 'lamb', 'turkey', 'seafood', 'eggs'];
      const COURSES = ['main', 'side', 'dessert', 'breakfast', 'salad', 'appetizer', 'soup', 'sauce', 'drink', 'snack', 'bread'];
      const byCount = (a, b) => b[1] - a[1];
      const pick = names => names.filter(t => tags.has(t)).map(t => [t, tags.get(t)]).sort(byCount);
      const shown = new Set([...PROTEINS, ...COURSES]);
      const rest = [...tags.entries()].filter(([t]) => !shown.has(t)).sort(byCount).slice(0, 30);
      const chip = ([t, n]) => {
        const s = document.createElement('button'); s.className = 'tag btn'; s.dataset.tag = t; s.textContent = `${t} (${n})`;
        s.onclick = () => { active = active === t ? null : t; box.querySelectorAll('.tag').forEach(x => x.classList.toggle('on', x.dataset.tag === active)); apply(); };
        return s;
      };
      const row = (list, cls, label) => { const el = document.createElement('div'); el.className = cls; if (label) el.setAttribute('aria-label', label); list.forEach(x => el.appendChild(chip(x))); return el; };
      const head = document.createElement('div'); head.className = 'tag-head';
      const rows = document.createElement('div'); rows.className = 'tag-rows';
      rows.appendChild(row(pick(PROTEINS), 'tag-row', 'Protein tags'));
      rows.appendChild(row(pick(COURSES), 'tag-row', 'Course tags'));
      head.appendChild(rows);
      const more = row(rest, 'tag-more', 'More tags'); more.id = 'tag-more'; more.hidden = true;
      if (rest.length) {
        const tog = document.createElement('button'); tog.className = 'btn small tag-toggle'; tog.setAttribute('aria-controls', 'tag-more'); tog.setAttribute('aria-expanded', 'false');
        const setTog = open => { more.hidden = !open; tog.setAttribute('aria-expanded', String(open)); tog.textContent = open ? 'Fewer ▴' : 'More ▾'; };
        tog.onclick = () => setTog(more.hidden); setTog(false);
        head.appendChild(tog);
      }
      box.appendChild(head); box.appendChild(more);
      apply();
    });
    const fTime = document.getElementById('f-time'), fCourse = document.getElementById('f-course'), fProt = document.getElementById('f-protein'), fHave = document.getElementById('f-have');
    function apply() {
      const text = (q.value || '').toLowerCase().trim();
      const maxT = Number(fTime.value) || 0, course = fCourse.value, prot = fProt.value;
      const have = (fHave.value || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
      let n = 0;
      const byslug = Object.fromEntries((DATA ? DATA.recipes : []).map(r => [r.slug, r]));
      const scored = [];
      cards.forEach(c => {
        const r = byslug[c.dataset.slug];
        const hay = r ? (r.title + ' ' + r.tags.join(' ') + ' ' + r.text).toLowerCase() : c.textContent.toLowerCase();
        let ok = (!text || text.split(/\s+/).every(w => hay.includes(w))) && (!active || (r && r.tags.includes(active)));
        if (ok && r && maxT) { const tt = r.times && (r.times.total || r.times.cook); ok = !!tt && tt <= maxT; }
        if (ok && r && course) ok = r.tags.includes(course);
        if (ok && r && prot) ok = r.tags.includes(prot);
        let hits = 0;
        if (ok && r && have.length) { const items = r.ingredients.map(i => i.item.toLowerCase()); hits = have.filter(h => items.some(it => it.includes(h))).length; ok = hits > 0; }
        c.hidden = !ok; if (ok) n++;
        const badge = c.querySelector('.match'); if (badge) badge.remove();
        if (ok && have.length) { const b = document.createElement('span'); b.className = 'tag match'; b.textContent = have.length > 1 ? `${hits}/${have.length} ingredients` : 'ingredient match'; c.querySelector('.card-title').after(b); }
        scored.push([c, ok ? hits : -1]);
      });
      if (have.length) { scored.sort((a, b) => b[1] - a[1]).forEach(([c]) => list.appendChild(c)); }
      document.getElementById('empty').hidden = n > 0;
      const cnt = document.getElementById('count'); if (cnt) cnt.textContent = (text || maxT || course || prot || have.length || active) ? `${n} of ${cards.length} recipes` : '';
    }
    q.addEventListener('input', apply);
    [fTime, fCourse, fProt].forEach(el => el.addEventListener('change', apply));
    fHave.addEventListener('input', apply);
    updateNav();
  }

  /* ---------- item details card ("product page" for a shopping item) ---------- */
  const norm = x => String(x || '').trim().toLowerCase();
  function itemInfo(d, name) {
    if (!d._items) { d._items = new Map(); (d.items || []).forEach(e => [e.item, ...(e.aliases || [])].forEach(n => d._items.set(norm(n), e))); }
    return d._items.get(norm(name)) || null;
  }
  function itemMarker(info) { return `<span class="cam${info.photo ? '' : ' note'} no-print" aria-hidden="true"></span>`; }   // small line icon, drawn in style.css
  async function showItem(name) {
    const d = await data();
    const info = itemInfo(d, name); if (!info) return;
    const names = new Set([info.item, ...(info.aliases || [])].map(norm));
    const tpls = d.templates.filter(t => t.items.some(i => names.has(norm(i.item))));
    const recs = d.recipes.filter(r => r.ingredients.some(i => names.has(norm(i.item)))).sort((a, b) => a.title.localeCompare(b.title));
    let dlg = document.getElementById('item-card');
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.id = 'item-card'; dlg.className = 'item-card';
      dlg.addEventListener('click', e => { if (e.target === dlg || e.target.closest('button.close')) dlg.close(); });
      document.body.appendChild(dlg);
    }
    dlg.innerHTML = `<div class="item-card-body">
      <button type="button" class="btn small close" aria-label="Close">×</button>
      <h2>${esc(info.item)}</h2>
      ${info.photo ? `<img src="${base()}static/items/${encodeURIComponent(info.photo)}" alt="${esc(info.item)}">` : ''}
      ${info.notes ? `<p class="notes">${esc(info.notes)}</p>` : ''}
      ${tpls.length ? `<h3>On these lists</h3><ul>${tpls.map(t => `<li>${esc(t.name)}</li>`).join('')}</ul>` : ''}
      ${recs.length ? `<h3>Used in</h3><ul>${recs.map(r => `<li><a href="${base()}r/${r.slug}.html">${esc(r.title)}</a></li>`).join('')}</ul>` : ''}
    </div>`;
    dlg.showModal();
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('button.item-link[data-item]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); showItem(b.dataset.item);
  });

  /* ---------- ask page: hand the question to a new Claude session ---------- */
  function askPage() {
    updateNav(); makeAhead(); savedDrinks();
    const q = document.getElementById('ask-q'), go = document.getElementById('ask-go'), st = document.getElementById('ask-status');
    if (!q || !go) return;
    const text = () => (go.dataset.prompt || '') + q.value.trim();
    const sync = () => { const u = go.dataset.url; go.href = q.value.trim() ? u + (u.includes('?') ? '&' : '?') + 'q=' + encodeURIComponent(text()) : u; };
    try { q.value = sessionStorage.getItem('chef.ask') || ''; } catch {}
    q.addEventListener('input', () => { sync(); st.textContent = ''; try { sessionStorage.setItem('chef.ask', q.value); } catch {} });
    sync();
    // a real link (so a phone can hand it to the Claude app); the copy is the fallback when the app drops the text
    go.addEventListener('click', e => {
      if (!q.value.trim()) { e.preventDefault(); q.focus(); st.textContent = 'Type a question first.'; return; }
      sync();
      try { navigator.clipboard.writeText(text()).then(() => { st.textContent = 'Question copied. Opening Claude…'; }, () => {}); } catch {}
    });
  }

  // Whose list the add button is for: the last one picked in this browser, here or on the List page; "Choose a list" if none was.
  function pickList() {
    const who = document.getElementById('add-to'); if (!who) return;
    const show = () => { who.value = picked(); updateNav(); };
    const use = () => { show(); if (picked()) freshen(picked()).catch(() => {}); };
    who.addEventListener('change', () => { setListName(who.value); use(); });
    window.addEventListener('storage', e => { if (e.key === LIST_KEY) use(); });      // picked in another tab
    window.addEventListener('pageshow', e => { if (e.persisted) use(); });            // back to a page kept in memory
    use();
  }
  function recipePage() { pickList(); scaleRecipe(); updateNav(); strikeRows(); fitColumns(); }

  /* ---------- how many to make: a number with - and +, and a lock (drink recipes and the Variations page) ---------- */
  const SCALE_MAX = 50;
  const clampScale = n => Math.min(SCALE_MAX, Math.max(1, Math.round(Number(n)) || 1));
  function stepper(el, get, set) {
    el.innerHTML = '<button type="button" class="btn small" data-step="-1" aria-label="Fewer">−</button><output aria-live="polite"></output><button type="button" class="btn small" data-step="1" aria-label="More">+</button>';
    const [less, more] = el.querySelectorAll('button');
    const show = locked => { const n = get(); el.querySelector('output').textContent = n; less.disabled = locked || n <= 1; more.disabled = locked || n >= SCALE_MAX; };
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (b) set(clampScale(get() + Number(b.dataset.step))); });
    return show;
  }
  function kept(key, value) {      // what is locked on this phone, until it is unlocked. value: undefined = read, null = forget
    try {
      if (value === undefined) { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ? v.v : null; }
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: value }));
    } catch {}
    return null;
  }
  // d: a drink from drinks_lib.recipe_data. What to do differently for n times the recipe ('' for the recipe as written).
  function scaleHow(d, n) {
    if (n === 1) return '';
    const S = d.servings, made = S * n, r = d.scaling.round, drinks = x => `${x} drink${x === 1 ? '' : 's'}`;
    if (!r) return `${(d.scaling.amounts || []).length ? `Amounts in the steps are for ${n} batches (about ${made} drinks). ` : ''}Use containers ${n} times the size the steps give, or make the batches separately. Cooling, straining and chilling can take longer.`;
    const garnish = d.ingredients.some(i => /garnish/i.test(i.group));
    if (n <= r) return `Make ${made === 2 ? 'both' : `all ${made}`} drinks at once with the amounts above. Divide them between ${made} glasses${garnish ? ' and garnish each one' : ''}.`;
    const full = Math.floor(n / r), rest = n % r, per = r * S;
    const mix = d.ingredients.filter(i => i.shop && !/garnish|glass/i.test(i.group)).map(i => `${Units.scaleText(i.measure, r)} ${i.item}`).join(', ');
    return `Make ${full} round${full > 1 ? 's' : ''} of ${drinks(per)}${rest ? `, then one of ${drinks(rest * S)}` : ''}. For each round of ${per}: ${mix}.${rest ? ` Use ${Units.frac(rest / r)} of that for the last one.` : ''}`
      + ` ${per > 1 ? `Divide each round between ${per} glasses${garnish ? ' and garnish each drink' : ''}.` : garnish ? 'Garnish each drink.' : ''}`;
  }

  /* ---------- saved drinks: locking a drink puts it on the Ask page until someone removes it ----------
     A copy of the drink as it was locked (amounts, bottles, directions), so it does not change if the recipe does. Kept on
     this phone and, with CHEF_CFG.api, in its own row of the shared sheet, so the household sees the same ones. Phones merge
     drink by drink, the newest of each wins; a removed one leaves a marker for 60 days so another phone does not bring it back.
     Everything read back is plain text and is escaped: anyone with the address can write to the sheet. */
  const SAVED = 'chef.saved', SAVED_ROW = 'Saved drinks', SAVED_MAX = 45000;     // a sheet cell holds 50,000 characters
  function savedAll() { try { return JSON.parse(localStorage.getItem(SAVED) || '{}') || {}; } catch { return {}; } }
  function savedPut(all) { try { localStorage.setItem(SAVED, JSON.stringify(all)); return true; } catch { return false; } }
  const savedSize = all => JSON.stringify({ drinks: all }).length;
  // d: the drink; id: tells two versions of a drink apart; open: the page that shows it again
  function saveDrink(d, n, id, open) {
    const all = savedAll();
    all[id] = { t: Date.now(), slug: d.slug, title: d.title, made: d.servings * n, n, open, how: scaleHow(d, n),
      ing: d.ingredients.map(i => [Units.scaleText(i.measure, n), i.item, Units.scaleText(i.prep, n), i.group.replace(/->/g, '→')]),
      steps: d.steps.map(g => { const f = x => (d.scaling.amounts || []).reduce((s, a) => s.replace(a, () => Units.scaleText(a, n)), x); return { h: f(g.h), s: g.s.map(f) }; }) };
    if (savedSize(all) > SAVED_MAX) return 'full';
    if (!savedPut(all)) return 'failed';
    syncSaved();
    return 'saved';
  }
  const savedMessage = r => r === 'saved' ? `Saved on the <a href="${base()}ask.html#saved">Ask page</a>.`
    : r === 'full' ? `Locked here, but not saved: the <a href="${base()}ask.html#saved">Ask page</a> is full. Remove a drink there first.` : 'Locked here, but this phone could not save it to the Ask page.';
  let savedSync = null;
  function syncSaved() { return savedSync = (savedSync || Promise.resolve()).then(syncSavedNow, syncSavedNow); }
  // true = the shared sheet has the same drinks as this phone; false = it could not be reached; null = no shared sheet
  async function syncSavedNow() {
    if (!CFG.api) return null;
    try {
      for (let tries = 0; tries < 3; tries++) {
        const j = await (await fetch(CFG.api + (CFG.api.includes('?') ? '&' : '?') + 'list=' + encodeURIComponent(SAVED_ROW) + '&_=' + Date.now(), { redirect: 'follow' })).json();
        if (!j.ok) return false;
        const theirs = (j.state && j.state.drinks) || {}, all = savedAll();
        for (const [id, x] of Object.entries(theirs)) if (x && (!all[id] || (x.t || 0) > (all[id].t || 0))) all[id] = x;
        for (const [id, x] of Object.entries(all)) if (x.gone && Date.now() - x.t > 60 * 86400000) delete all[id];
        savedPut(all);
        const ids = Object.keys(all);
        if (ids.length === Object.keys(theirs).length && ids.every(id => theirs[id] && theirs[id].t === all[id].t)) return true;
        if (savedSize(all) > SAVED_MAX) return false;
        const k = await (await fetch(CFG.api, { method: 'POST', body: JSON.stringify({ list: SAVED_ROW, updated: Math.max(Date.now(), (j.updated || 0) + 1), state: { drinks: all } }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' })).json();
        if (k.ok && !k.stale) return true;          // stale: another phone saved in between, so read again
      }
    } catch {}
    return false;
  }
  function savedDrinks() {
    const box = document.getElementById('saved'), list = document.getElementById('saved-list'), st = document.getElementById('saved-status');
    if (!box) return;
    const f = x => Units.fracHTML(esc(x == null ? '' : x)), arr = x => Array.isArray(x) ? x : [];
    function draw() {
      const open = new Set([...list.querySelectorAll('details[open]')].map(x => x.dataset.id));
      const all = Object.entries(savedAll()).filter(([, x]) => x && !x.gone && /^[a-z0-9-]+$/.test(x.slug || '')).sort((a, b) => b[1].t - a[1].t);
      box.hidden = !all.length && !st.textContent;
      list.innerHTML = all.map(([id, x]) => {
        const link = /^(r\/[a-z0-9-]+\.html|variations\.html)(#[^\s"<>]*)?$/.test(x.open || '') ? x.open : `r/${x.slug}.html`;
        return `<details class="card" data-id="${esc(id)}"${open.has(id) ? ' open' : ''}><summary><b>${esc(x.title)}</b> <span class="muted small">${esc(x.made)} drink${x.made === 1 ? '' : 's'} · saved ${new Date(x.t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span></summary>
          <table><tbody>${arr(x.ing).map(r => `<tr><td>${f(r[0])}</td><td>${f(r[1])}${r[2] ? `<br><span class="muted small">${f(r[2])}</span>` : ''}</td><td class="muted small">${f(r[3])}</td></tr>`).join('')}</tbody></table>
          ${x.how ? `<p class="scale-how">${f(x.how)}</p>` : ''}
          ${arr(x.steps).map(g => `${g.h ? `<h4>${f(g.h)}</h4>` : ''}<ul>${arr(g.s).map(s => `<li>${f(s)}</li>`).join('')}</ul>`).join('')}
          <p class="actions no-print"><a class="btn small" href="${esc(link)}">Open the drink</a> <button type="button" class="btn small" data-remove="${esc(id)}">Remove</button></p></details>`;
      }).join('');
    }
    async function sync() {
      const ok = await syncSaved(), any = Object.values(savedAll()).some(x => !x.gone);
      st.textContent = !any ? '' : ok ? 'Kept until you remove them. Everyone in the household sees these.' : ok === null ? 'Kept on this phone until you remove them.' : 'Kept on this phone. The shared sheet could not be reached, so other phones may not have these yet.';
      draw();
    }
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-remove]'); if (!b) return;
      const all = savedAll(), id = b.dataset.remove; if (!all[id]) return;
      all[id] = { t: Date.now(), gone: true }; savedPut(all);
      if (id.startsWith('r:')) kept('chef.scale.' + id.slice(2), null);       // the page's lock goes with it
      else if (id.startsWith('v:')) kept('chef.drink.' + id.split(':')[1], null);
      draw(); sync();
    });
    draw(); sync();
    if (location.hash === '#saved' && !box.hidden) box.scrollIntoView();
  }

  /* ---------- "Make ahead?" ----------
     The button on a drink opens ask.html#make-ahead=<slug>. If the answer is not published yet, the question goes into its own
     row of the shared sheet and this page says it is being researched until make-ahead.json (built with the site) has the answer.
     Who starts ChefBot: with AHEAD.auto, the ChefBot Inbox script, which looks at that row every 5 minutes (docs/INBOX_API.md);
     without it, the person, who opens Claude with the question typed in. Only the drink's slug is ever stored or sent on. */
  const AHEAD_ROW = 'Make ahead', AHEAD_KEY = 'chef.ahead';
  async function aheadRead() {
    if (!CFG.api) { try { return { updated: 0, asked: JSON.parse(localStorage.getItem(AHEAD_KEY) || '{}') || {} }; } catch { return { updated: 0, asked: {} }; } }
    const j = await (await fetch(CFG.api + (CFG.api.includes('?') ? '&' : '?') + 'list=' + encodeURIComponent(AHEAD_ROW) + '&_=' + Date.now(), { redirect: 'follow' })).json();
    if (!j.ok) throw new Error('sheet');
    return { updated: j.updated || 0, asked: (j.state && j.state.asked) || {} };
  }
  // change(asked) edits the questions; it runs again on a fresh copy when another phone saved in between. It returns false when there is nothing to save.
  async function aheadWrite(change) {
    for (let tries = 0; tries < 3; tries++) {
      const { updated, asked } = await aheadRead();
      if (change(asked) === false) return asked;
      if (!CFG.api) { localStorage.setItem(AHEAD_KEY, JSON.stringify(asked)); return asked; }
      const k = await (await fetch(CFG.api, { method: 'POST', body: JSON.stringify({ list: AHEAD_ROW, updated: Math.max(Date.now(), updated + 1), state: { asked } }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' })).json();
      if (k.ok && !k.stale) return asked;
    }
    throw new Error('sheet');
  }
  function makeAhead() {
    const box = document.getElementById('ahead'), list = document.getElementById('ahead-list'), A = global.AHEAD;
    if (!box || !A) return;
    const known = s => Object.prototype.hasOwnProperty.call(A.drinks, s), MIN = 60000, LATE = 45;
    let here = '', asked = {}, ready = {}, failed = false, timer = null;     // here: the drink someone came to ask about
    const goTo = answer => location.replace(`ask.html?a=${encodeURIComponent(answer)}#${answer}`);     // a new address, so the page is not an old saved copy
    const at = t => new Date(t).toLocaleTimeString([], { ...(Date.now() - t > 12 * 3600000 ? { weekday: 'short' } : {}), hour: 'numeric', minute: '2-digit' });
    const claude = (s, label) => A.url ? `<a class="btn small on" target="_blank" rel="noopener" data-start="${s}" href="${esc(A.url + (A.url.includes('?') ? '&' : '?') + 'q=' + encodeURIComponent(`${A.prompt}${A.drinks[s]} (${s})`))}">${label}</a>` : '';
    const waiting = () => Object.keys(asked).filter(s => known(s) && !A.answers[s] && asked[s] && Date.now() - asked[s].t < 7 * 1440 * MIN);
    function card(s) {
      const q = asked[s], name = esc(A.drinks[s]);
      let busy = false, text, act = '';
      if (ready[s]) { text = 'The answer is ready.'; act = `<a class="btn small on" href="ask.html?a=${encodeURIComponent(ready[s])}#${esc(ready[s])}">Show it</a>`; }
      else if (!q && failed) { text = 'The question could not be sent. Check the connection and open this page again, or ask in Claude yourself.'; act = claude(s, 'Ask in Claude'); }
      else if (!q && A.auto) { busy = true; text = 'Sending the question…'; }
      else if (!q) { text = `Nobody has worked this out yet. To start the research, open Claude with the question typed in and send it. The answer will show up here.${A.hint ? ' ' + esc(A.hint) : ''}`; act = claude(s, 'Start the research'); }
      else if (Date.now() - (q.started || q.t) > LATE * MIN) { text = `Asked at ${at(q.t)}, and there is still no answer. Something may have gone wrong.`; act = claude(s, 'Ask again in Claude'); }
      else {
        busy = true;
        text = `Researching a make-ahead solution. ` + (q.started ? `ChefBot started at ${at(q.started)}.` : A.auto ? `Asked at ${at(q.t)}. ChefBot starts within about 5 minutes.` : 'It starts when the question is sent in Claude.')
          + ' It should take less than 30 minutes. You can close this page: the answer will be here when you come back.';
        if (!A.auto && !q.started) act = claude(s, 'Open Claude again');
      }
      return `<div class="card" data-drink="${s}"${busy ? ' aria-busy="true"' : ''}><h3>${name}</h3><p>${busy ? '<span class="busy" aria-hidden="true"></span>' : ''}${text}</p><p class="actions no-print">${act}${q ? ` <button type="button" class="btn small" data-drop="${s}">Remove</button>` : ''}</p></div>`;
    }
    function draw() {
      const all = [...new Set([...(here ? [here] : []), ...waiting()])], html = all.map(card).join('');
      box.hidden = !all.length;
      if (list.dataset.html !== html) { list.innerHTML = html; list.dataset.html = html; }
    }
    async function look() {         // has an answer been published? has ChefBot started?
      clearTimeout(timer);
      try {
        ready = await (await fetch('make-ahead.json?_=' + Date.now(), { cache: 'no-store' })).json();
        if (here && ready[here]) return goTo(ready[here]);      // only the page that is waiting for it jumps
        asked = (await aheadRead()).asked; if (!here || asked[here]) failed = false;
      } catch {}
      draw(); next();
    }
    function next() { clearTimeout(timer); if (here || waiting().length) timer = setTimeout(() => document.hidden ? next() : look(), 30000); }
    async function ask(s) {
      try { asked = await aheadWrite(a => { if (a[s] && Date.now() - (a[s].started || a[s].t) < LATE * MIN) return false; a[s] = { t: Date.now() }; }); failed = false; }
      catch { failed = true; }
      draw(); next();
    }
    async function arrive() {
      const s = new URLSearchParams(location.hash.slice(1)).get('make-ahead');
      if (s && known(s)) {
        if (A.answers[s]) return goTo(A.answers[s]);
        here = s;
      }
      draw();
      if (here) box.scrollIntoView();
      await look();
      if (here && A.auto && !(asked[here])) ask(here);
    }
    list.addEventListener('click', e => {
      const go = e.target.closest('[data-start]'), drop = e.target.closest('[data-drop]');
      if (go) setTimeout(() => ask(go.dataset.start), 0);       // the link opens Claude
      if (drop) {
        const s = drop.dataset.drop;
        if (here === s) { here = ''; history.replaceState(null, '', location.pathname); }
        delete asked[s]; draw();
        aheadWrite(a => { if (!a[s]) return false; delete a[s]; }).catch(() => {});
      }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && (here || waiting().length)) look(); });
    window.addEventListener('hashchange', arrive);
    arrive();
  }

  function scaleRecipe() {
    const box = document.getElementById('scale'); if (!box) return;
    const d = global.DRINK, slug = d.slug, servings = d.servings, one = servings === 1, key = 'chef.scale.' + slug;
    const add = document.querySelector(`button.add[data-slug="${slug}"]`), vary = document.getElementById('vary'), note = document.getElementById('scale-note'), lock = document.getElementById('scale-lock'), how = document.getElementById('scale-how'), said = document.getElementById('scale-saved');
    const cells = [...document.querySelectorAll('table.ingredients tbody td.measure, table.ingredients tbody td.prep, .directions .scales')].map(td => ({ td, html: td.innerHTML, text: td.dataset.raw }));
    const keptN = kept(key), hashN = new URLSearchParams(location.hash.slice(1)).get('n');
    let locked = !!keptN && (!hashN || clampScale(hashN) === keptN), n = clampScale(locked ? keptN : hashN || (picked() && getSel().r[slug]) || 1);
    const show = stepper(document.getElementById('scale-step'), () => n, v => { n = v; draw(); });
    function draw() {
      show(locked);
      cells.forEach(c => { c.td.innerHTML = n > 1 ? Units.fracHTML(esc(Units.scaleText(c.text, n))) : c.html; });
      document.getElementById('scale-makes').textContent = one ? '' : `about ${servings * n} drinks`;
      note.hidden = n === 1;
      note.textContent = one ? `The ingredient table is for ${n} drinks. The nutrition is for 1.` : `The ingredient table is for ${n} batches. The nutrition is for 1 batch.`;
      how.hidden = n === 1; how.innerHTML = Units.fracHTML(esc(scaleHow(d, n)));
      lock.textContent = locked ? 'Amounts locked' : 'Lock amounts'; lock.classList.toggle('on', locked); lock.setAttribute('aria-pressed', locked);
      if (add) add.dataset.mult = n;
      if (vary) vary.href = vary.href.replace(/&n=\d+/, '') + (n > 1 ? `&n=${n}` : '');
      history.replaceState(null, '', location.pathname + location.search + (n > 1 ? `#n=${n}` : ''));
      updateNav(); if (refit) refit();
    }
    lock.addEventListener('click', () => { locked = !locked; kept(key, locked ? n : null); draw(); said.innerHTML = locked ? savedMessage(saveDrink(d, n, 'r:' + slug, `r/${slug}.html${n > 1 ? `#n=${n}` : ''}`)) : ''; });
    draw();
  }

  /* ---------- recipe page: column widths that make the ingredient table shortest ----------
     Rule of 2026-12-11 ("Ingredient table layout" in CLAUDE.md). Every layout the columns could take is
     scored by the lines the table would run to, measured with the real fonts; the shortest wins, and on a
     tie the one with fewer wrapped cells. No column is narrower than its longest word. Done twice: once
     for this screen's width (again on resize) and once for a printed page, so each gets its own widths.
     scripts/chef_lib.py fit_columns does the same for the Google Docs. */
  const PRINT_W = 699;           // Letter, 0.6in margins (@page in style.css): 7.3in at 96px/in, less the table border
  const PRINT_PT = 10;           // table font size in print
  let refit = null;              // set once the table has been measured; call it after the text in the table changes
  function fitColumns() {
    const table = document.querySelector('table.ingredients');
    if (!table || !table.tHead || !table.tBodies[0] || !table.tBodies[0].rows.length) return;
    const cv = document.createElement('canvas').getContext('2d');
    const cellsOf = tr => [...tr.cells];
    const grid = [cellsOf(table.tHead.rows[0])].concat([...table.tBodies[0].rows].map(cellsOf));
    const ncol = grid[0].length;
    if (grid.some(r => r.length !== ncol)) return;
    // a cell as the widths of the pieces a line can break after: words, and the parts of a hyphenated word
    // ("Extra-" "Virgin"). Fraction digits (<sup>/<sub> in .frac) are measured at their small size.
    // The photo/notes marker after an item counts on screen only (it does not print).
    const FRAC = 0.68;   // .frac sup/sub font-size in style.css
    const measure = (cell, sizePx, screen) => {
      const s = getComputedStyle(cell), font = px => `${s.fontStyle} ${s.fontWeight} ${px}px ${s.fontFamily}`;
      const segs = [];
      const walk = node => node.childNodes.forEach(n => {
        if (n.nodeType === 3) segs.push([n.nodeValue, (n.parentElement.closest('sup, sub') ? FRAC : 1)]);
        else if (n.nodeType === 1 && !n.classList.contains('cam')) walk(n);
      });
      walk(cell);
      cv.font = font(sizePx); const sp = cv.measureText(' ').width;
      const ws = [], gap = [];
      let cur = 0, open = false, pendingGap = 0;
      const push = () => { if (open) { ws.push(cur); gap.push(ws.length > 1 ? pendingGap : 0); } cur = 0; open = false; };
      for (const [text, scale] of segs) {
        cv.font = font(sizePx * scale);
        for (const piece of text.split(/(\s+|(?<=-)(?=[^-\s]))/)) {
          if (!piece) continue;
          if (/^\s+$/.test(piece)) { push(); pendingGap = sp; continue; }
          cur += cv.measureText(piece).width + (scale < 1 ? 0.04 * FRAC * sizePx : 0); open = true;   // + the .04em margin on sup/sub
          if (/-$/.test(piece)) { push(); pendingGap = 0; }
        }
      }
      push();
      if (screen && ws.length && cell.querySelector('.cam')) ws[ws.length - 1] += 1.25 * sizePx;
      return { ws, gap };
    };
    const solve = (cells, width, pad) => {
      const SAFE = 1;   // a pixel of slack per cell for rounding
      const one = c => c.ws.reduce((a, b, k) => a + b + (k ? c.gap[k] : 0), 0) + SAFE;
      const lines = (c, w) => {
        if (!c.ws.length) return 1;
        let n = 1, x = c.ws[0];
        for (let k = 1; k < c.ws.length; k++) { const add = c.gap[k] + c.ws[k]; if (x + add <= w - SAFE) x += add; else { n++; x = c.ws[k]; } }
        return n;
      };
      // narrowest width at which a cell runs to at most k lines: always the width of some run of its words
      const widthFor = (c, k) => {
        const runs = [];
        for (let a = 0; a < c.ws.length; a++) { let x = c.ws[a]; runs.push(x + SAFE); for (let b = a + 1; b < c.ws.length; b++) { x += c.gap[b] + c.ws[b]; runs.push(x + SAFE); } }
        runs.sort((a, b) => a - b);
        let lo = 0, hi = runs.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (lines(c, runs[mid]) <= k) hi = mid; else lo = mid + 1; }
        return runs[lo];
      };
      const cols = [...Array(ncol).keys()];
      const minW = cols.map(i => Math.max(...cells.map(r => Math.max(0, ...r[i].ws))) + SAFE);
      const maxW = cols.map(i => Math.max(...cells.map(r => one(r[i]))));
      const inner = width - ncol * pad;
      if (minW.reduce((a, b) => a + b, 0) > inner) return null;
      // the widest column takes what is left; the others try the widths at which some cell fits on 1, 2 or 3 lines
      const rest = maxW.indexOf(Math.max(...maxW));
      const others = cols.filter(i => i !== rest);
      const within = (i, list) => [...new Set(list)].filter(w => w >= minW[i] && w <= maxW[i]).sort((a, b) => a - b);
      const cand1 = others.map(i => within(i, [minW[i], ...cells.map(r => one(r[i]))]));
      const cand = others.map(i => within(i, [minW[i], ...cells.flatMap(r => r[i].ws.length ? [1, 2, 3].map(k => widthFor(r[i], k)) : [])]));
      const score = w => {
        w[rest] = inner - others.reduce((s, i) => s + w[i], 0);
        if (w[rest] < minW[rest]) return Infinity;
        let rowLines = 0, cellLines = 0;
        for (const r of cells) { let m = 0; for (const i of cols) { const n = lines(r[i], w[i]); cellLines += n; if (n > m) m = n; } rowLines += m; }
        return rowLines * 10000 + cellLines;   // shortest table first; then the fewest wrapped cells
      };
      // 1) every combination of one-line widths
      let best = null;
      const w = new Array(ncol).fill(0);
      const walk = k => {
        if (k === others.length) { const sc = score(w); if (!best || sc < best.sc) best = { sc, w: w.slice() }; return; }
        for (const x of cand1[k]) { w[others[k]] = x; walk(k + 1); }
      };
      walk(0);
      if (!best || best.sc === Infinity) return null;
      // 2) then move two columns at a time through all their widths until nothing gets shorter
      for (let improved = true; improved;) {
        improved = false;
        for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) {
          const t = best.w.slice();
          for (const x of cand[a]) for (const y of cand[b]) {
            t[others[a]] = x; t[others[b]] = y;
            const sc = score(t);
            if (sc < best.sc) { best = { sc, w: t.slice() }; improved = true; }
          }
        }
      }
      return best.w.map(x => (100 * (x + pad) / width).toFixed(2) + '%');
    };
    const padOf = cell => { const s = getComputedStyle(cell); return parseFloat(s.paddingLeft) + parseFloat(s.paddingRight); };
    let cg = table.querySelector('colgroup');
    if (!cg) { cg = document.createElement('colgroup'); for (let i = 0; i < ncol; i++) cg.appendChild(document.createElement('col')); table.insertBefore(cg, table.firstChild); }
    const cols = [...cg.children];
    const printPx = PRINT_PT * 96 / 72;
    const fitPrint = () => {   // print padding is 3px 6px (style.css)
      const ws = solve(grid.map(r => r.map(c => measure(c, r === grid[0] ? printPx * 0.95 : printPx, false))), PRINT_W, 12);
      if (ws) { cols.forEach((col, i) => col.style.setProperty('--wp', ws[i])); table.classList.add('fit-print'); }
    };
    const screen = () => {
      table.classList.remove('fit-screen');
      const width = table.clientWidth;
      const pad = padOf(grid[1][0]);
      const ws = solve(grid.map(r => r.map(c => measure(c, parseFloat(getComputedStyle(c).fontSize), true))), width, pad);
      if (!ws) return;
      const before = table.offsetHeight;
      cols.forEach((col, i) => col.style.setProperty('--ws', ws[i]));
      table.classList.add('fit-screen');
      if (table.offsetHeight > before) table.classList.remove('fit-screen');   // never worse than the browser's own layout
    };
    const run = () => { try { screen(); } catch (e) { table.classList.remove('fit-screen'); } };
    // measure only once the exact fonts in the table have loaded (a fallback font measures narrower)
    const fonts = [...new Set(grid.flat().map(c => { const s = getComputedStyle(c); return `${s.fontStyle} ${s.fontWeight} 16px ${s.fontFamily}`; }))];
    const ready = document.fonts && document.fonts.load
      ? Promise.all(fonts.map(f => document.fonts.load(f).catch(() => null))).then(() => document.fonts.ready) : Promise.resolve();
    ready.then(() => {
      try { fitPrint(); } catch (e) { table.classList.remove('fit-print'); }
      run();
      refit = () => { try { fitPrint(); } catch (e) { table.classList.remove('fit-print'); } run(); };
      let t, lastW = window.innerWidth;
      window.addEventListener('resize', () => { if (window.innerWidth === lastW) return; lastW = window.innerWidth; clearTimeout(t); t = setTimeout(run, 150); });
    });
  }

  /* ---------- recipe page: tap an ingredient row to strike it through, tap again to undo ----------
     A place-keeper while gathering, not a checklist: no boxes. Kept on this phone for 12 hours after
     the last tap (pages reload when you switch apps mid-cook); never printed. */
  function strikeRows() {
    const art = document.querySelector('article.recipe'), tb = document.querySelector('table.ingredients tbody');
    if (!art || !tb) return;
    const key = 'chef.struck.' + art.dataset.slug, TTL = 12 * 3600 * 1000;
    const rows = [...tb.rows], bar = document.getElementById('struck-bar');
    const id = (tr, i) => i + '|' + (tr.querySelector('td.item')?.textContent || '').trim();
    let saved = {};
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); if (v && Date.now() - v.t < TTL) saved = v.on || {}; else localStorage.removeItem(key); } catch {}
    rows.forEach((tr, i) => { if (saved[id(tr, i)]) tr.classList.add('struck'); });
    const save = () => {
      const on = {}; rows.forEach((tr, i) => { if (tr.classList.contains('struck')) on[id(tr, i)] = 1; });
      const any = Object.keys(on).length;
      try { if (any) localStorage.setItem(key, JSON.stringify({ t: Date.now(), on })); else localStorage.removeItem(key); } catch {}
      if (bar) bar.hidden = !any;
    };
    tb.addEventListener('click', e => {
      if (e.target.closest('button, a')) return;       // the item's photo/notes card opens instead
      const tr = e.target.closest('tr'); if (!tr) return;
      tr.classList.toggle('struck'); save();
    });
    if (bar) bar.querySelector('button').addEventListener('click', () => { rows.forEach(tr => tr.classList.remove('struck')); save(); });
    save();
  }

  /* ---------- share links ---------- */
  function parseHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return null;
    const p = new URLSearchParams(h);
    const sel = { r: {}, t: [], m: [] };
    (p.get('r') || '').split(',').filter(Boolean).forEach(x => { const [slug, m] = x.split(':'); sel.r[slug] = Math.max(1, Number(m) || 1); });
    sel.t = (p.get('t') || '').split(',').filter(Boolean);
    sel.m = (p.get('m') || '').split(',').filter(Boolean);
    const custom = (p.get('c') || '').split(';').filter(Boolean).map((s, i) => { const [section, amount, item] = s.split('~').map(x => decodeURIComponent(x)); return { id: 'h' + i + '_' + Date.now(), section, amount, item }; });
    return { sel, custom };
  }
  function toHash(s) {
    const r = Object.entries(s.sel.r).map(([k, m]) => m > 1 ? `${k}:${m}` : k).join(',');
    const t = s.sel.t.join(','), m = (s.sel.m || []).join(',');
    const c = s.custom.map(x => [x.section, x.amount || '', x.item || ''].map(encodeURIComponent).join('~')).join(';');
    return [r ? `r=${r}` : '', t ? `t=${t}` : '', m ? `m=${m}` : '', c ? `c=${c}` : ''].filter(Boolean).join('&');
  }

  /* ---------- menus ---------- */
  function addMenu(id, on) { return data().then(d => putMenu(d, id, on)); }
  function putMenu(d, id, on) {
    const m = d.menus.find(x => x.id === id); if (!m) return;
    const s = getState();
    s.sel.m = s.sel.m.filter(x => x !== id);
    if (on) { s.sel.m.push(id); m.slugs.forEach(slug => { if (!s.sel.r[slug]) { untick(s, ingredientsOf(slug)); s.sel.r[slug] = 1; } }); }
    else { const keep = new Set(d.menus.filter(x => s.sel.m.includes(x.id)).flatMap(x => x.slugs)); m.slugs.forEach(slug => { if (!keep.has(slug)) delete s.sel.r[slug]; }); sweep(s); }
    saveState(s);
  }
  function menusPage() {
    updateNav();
    // menus whose date has passed start collapsed (checked on the phone, so no rebuild is needed when a date passes)
    const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    document.querySelectorAll('details.menu-fold').forEach(f => { if (f.dataset.date && f.dataset.date < today) f.open = false; });
    if (location.hash) { const t = document.querySelector(location.hash + ' details.menu-fold'); if (t) { t.open = true; const p = t.closest('details.past'); if (p) p.open = true; } }
    document.querySelectorAll('button.add-menu').forEach(b => b.addEventListener('click', async () => {
      const name = await chooseList(); if (!name) return;
      const was = b.textContent, d = await data();
      const res = await tapList(b, 'Adding…', name, () => putMenu(d, b.dataset.menu, true), () => { b.textContent = was; });
      if (res) { b.textContent = `✓ Added to ${name}'s list`; b.classList.add('on'); }
    }));
  }

  /* ---------- shopping list page ---------- */
  function shopPage() {
    // render() keeps the list in the address. A tab the phone reloads later still has that old address, and taking it
    // for a share link would put a list cleared since then back on everyone's phone. Only an address we didn't write is one.
    let own = null; try { own = sessionStorage.getItem('chef.hash'); } catch {}
    const fromHash = location.hash && location.hash === own ? null : parseHash();
    if (fromHash) { const s = getState(); s.sel = fromHash.sel; if (fromHash.custom.length) s.custom = fromHash.custom; saveState(s); }
    const groups = document.getElementById('groups');
    const picks = document.querySelectorAll('input[data-recipe]'), tpicks = document.querySelectorAll('input[data-template]');
    const mults = document.querySelectorAll('input[data-mult]');

    // collapsible picker sections, remembered per phone
    document.querySelectorAll('details.pick').forEach(d => {
      const k = 'chef.open.' + d.dataset.key;
      try { const v = localStorage.getItem(k); if (v !== null) d.open = v === '1'; } catch {}
      d.addEventListener('toggle', () => { try { localStorage.setItem(k, d.open ? '1' : '0'); } catch {} });
    });
    // list switch
    const sw = document.getElementById('list-switch');
    if (sw) {
      CFG.lists.forEach(n => { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = n; b.dataset.list = n; b.addEventListener('click', () => { setListName(n); syncSwitch(); syncPicker(); render(); updateNav(); pull(); }); sw.appendChild(b); });
    }
    function syncSwitch() { if (sw) sw.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.list === listName())); }

    function syncPicker() {
      const s = getState();
      picks.forEach(i => i.checked = !!s.sel.r[i.dataset.recipe]);
      const ul = document.getElementById('pick-recipes');
      if (ul) {
        const items = [...ul.querySelectorAll('li')];
        items.sort((a, b) => { const sa = !!s.sel.r[a.querySelector('input[data-recipe]').dataset.recipe], sb = !!s.sel.r[b.querySelector('input[data-recipe]').dataset.recipe]; if (sa !== sb) return sa ? -1 : 1; return a.dataset.title.localeCompare(b.dataset.title); });
        items.forEach(li => { li.classList.toggle('selected', !!s.sel.r[li.querySelector('input[data-recipe]').dataset.recipe]); ul.appendChild(li); });
      }
      mults.forEach(i => i.value = s.sel.r[i.dataset.mult] || 1);
      tpicks.forEach(i => i.checked = s.sel.t.includes(i.dataset.template));
      document.querySelectorAll('input[data-menu]').forEach(i => { i.checked = s.sel.m.includes(i.dataset.menu); });
    }
    picks.forEach(i => i.addEventListener('change', () => { const s = getState(); if (i.checked) { untick(s, ingredientsOf(i.dataset.recipe)); s.sel.r[i.dataset.recipe] = Number(document.querySelector(`input[data-mult="${i.dataset.recipe}"]`).value) || 1; } else { delete s.sel.r[i.dataset.recipe]; if (DATA) s.sel.m = s.sel.m.filter(id => { const m = DATA.menus.find(x => x.id === id); return !(m && m.slugs.includes(i.dataset.recipe)); }); sweep(s); } saveState(s); syncPicker(); render(); }));
    mults.forEach(i => i.addEventListener('change', () => { const s = getState(); if (s.sel.r[i.dataset.mult]) { s.sel.r[i.dataset.mult] = Math.max(1, Number(i.value) || 1); saveState(s); render(); } }));
    tpicks.forEach(i => i.addEventListener('change', () => { const s = getState(); s.sel.t = s.sel.t.filter(t => t !== i.dataset.template); if (i.checked) { untick(s, DATA?.templates.find(t => t.slug === i.dataset.template)?.items); s.sel.t.push(i.dataset.template); } else sweep(s); saveState(s); render(); }));
    document.querySelectorAll('input[data-menu]').forEach(i => i.addEventListener('change', () => addMenu(i.dataset.menu, i.checked).then(() => { syncPicker(); render(); })));
    document.getElementById('clear-sel').onclick = () => { const s = getState(); s.sel = { r: {}, t: [], m: [] }; s.custom = []; s.checked = {}; saveState(s); syncPicker(); render(); };
    document.getElementById('uncheck').onclick = () => { setChecked({}); render(); };
    document.getElementById('blank-all').onclick = () => { data().then(d => { const l = getCustom(); d.sections.forEach(sec => l.push({ id: 'c' + Date.now() + Math.random().toString(36).slice(2, 6), section: sec, amount: '', item: '' })); setCustom(l); render(); }); };
    document.getElementById('blank-one').onclick = () => { addCustom('Other', '', ''); render(); };
    document.getElementById('clear-custom').onclick = () => { const s = getState(); s.custom = []; sweep(s); saveState(s); render(); };
    document.getElementById('hide-checked').onchange = render;
    document.getElementById('pick-q').addEventListener('input', e => { const t = e.target.value.toLowerCase(); document.querySelectorAll('#pick-recipes li').forEach(li => li.hidden = t && !li.dataset.title.includes(t)); });
    document.getElementById('share').onclick = async () => {
      const url = location.origin + location.pathname + '#' + toHash(getState());
      try { await navigator.clipboard.writeText(url); document.getElementById('share').textContent = 'Link copied!'; } catch { prompt('Copy this link:', url); }
      setTimeout(() => document.getElementById('share').textContent = 'Copy share link', 2000);
    };

    async function render() {
      const d = await data();
      const st = getState(), s = st.sel;
      history.replaceState(null, '', location.pathname + (Object.keys(s.r).length || s.t.length || s.m.length || st.custom.length ? '#' + toHash(st) : ''));
      try { sessionStorage.setItem('chef.hash', location.hash); } catch {}
      const entries = [], names = [];
      const byslug = Object.fromEntries(d.recipes.map(r => [r.slug, r]));
      for (const t of d.templates) if (s.t.includes(t.slug)) { names.push(t.name); t.items.forEach(i => entries.push({ ...i, section: i.section_resolved || i.section, from: t.name })); }
      for (const [slug, m] of Object.entries(s.r)) { const r = byslug[slug]; if (!r) continue; names.push(m > 1 ? `${r.title} ×${m}` : r.title); r.ingredients.forEach(i => entries.push({ ...i, qty: Units.scaleQty(i, m), from: r.title })); }
      const rows = Units.merge(entries, d.units);
      const order = d.sections;
      rows.sort((a, b) => (order.indexOf(a.section) - order.indexOf(b.section)) || a.item.localeCompare(b.item));
      const ck = st.checked, hide = document.getElementById('hide-checked').checked;
      const custom = st.custom;
      const sections = [...new Set([...rows.map(r => r.section), ...custom.map(c => c.section)])];
      sections.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      groups.innerHTML = '';
      for (const sec of sections) {
        const secRows = rows.filter(r => r.section === sec && !(hide && ck[r.key]));
        const secCustom = custom.filter(c => c.section === sec && !(hide && ck['custom:' + c.id]));
        if (!secRows.length && !secCustom.length) continue;
        const h = document.createElement('h3'); h.innerHTML = `${esc(sec)} <button class="btn small plus no-print" title="Add your own item to ${esc(sec)}">+</button>`;
        h.querySelector('button').addEventListener('click', () => { addCustom(sec, '', ''); render().then(() => { const last = groups.querySelector(`li.custom[data-sec="${CSS.escape(sec)}"]:last-of-type input.item`); if (last) last.focus(); }); });
        groups.appendChild(h);
        const ul = document.createElement('ul'); ul.className = 'checklist'; groups.appendChild(ul);
        for (const r of secRows) {
          const li = document.createElement('li');
          li.className = ck[r.key] ? 'done' : '';
          li.innerHTML = `<label><input type="checkbox" ${ck[r.key] ? 'checked' : ''}> <span class="amt">${Units.fracHTML(esc(r.amount))}</span> ${(info => info ? `<button type="button" class="item-link item" data-item="${esc(r.item)}">${esc(r.item)}${itemMarker(info)}</button>` : `<span class="item">${esc(r.item)}</span>`)(itemInfo(d, r.item))} <span class="from muted small">${esc(r.from.join(', '))}</span></label>`;
          li.querySelector('input').addEventListener('change', e => { const c = checked(); if (e.target.checked) c[r.key] = 1; else delete c[r.key]; setChecked(c); li.classList.toggle('done', e.target.checked); if (hide) render(); });
          ul.appendChild(li);
        }
        for (const c of secCustom) {
          const key = 'custom:' + c.id;
          const li = document.createElement('li');
          li.className = 'custom' + (c.by ? ' build' : '') + (ck[key] ? ' done' : ''); li.dataset.sec = sec;
          li.innerHTML = `<input type="checkbox" ${ck[key] ? 'checked' : ''}> <input class="amt" placeholder="qty" value="${esc(c.amount)}"> <input class="item" placeholder="your item" value="${esc(c.item)}"> <button class="btn small x no-print" title="Remove">×</button>`;
          li.querySelector('input[type=checkbox]').addEventListener('change', e => { const k = checked(); if (e.target.checked) k[key] = 1; else delete k[key]; setChecked(k); li.classList.toggle('done', e.target.checked); if (hide) render(); });
          const save = () => { const l = getCustom(); const row = l.find(x => x.id === c.id); if (row) { row.amount = li.querySelector('input.amt').value; row.item = li.querySelector('input.item').value; setCustom(l); } };
          li.querySelector('input.amt').addEventListener('change', save); li.querySelector('input.item').addEventListener('change', save);
          li.querySelector('button.x').addEventListener('click', () => { setCustom(getCustom().filter(x => x.id !== c.id)); render(); });
          ul.appendChild(li);
        }
      }
      document.getElementById('list-empty').hidden = rows.length > 0 || custom.length > 0;
      document.getElementById('for').textContent = names.length ? 'For: ' + names.join(' · ') : '';
      const nCustom = custom.length;
      document.getElementById('list-title').textContent = `${listName()}'s list` + ((names.length || nCustom) ? ` (${rows.length + nCustom} items)` : '');
    }
    rerender = () => { syncPicker(); render(); };
    data().then(() => { syncSwitch(); syncPicker(); render(); updateNav(); startPolling(); });
  }

  global.Chef = { askPage, indexPage, recipePage, shopPage, menusPage, addMenu, getSel, setSel, data, listName, picked, chooseList, buildOnList, setBuild, tapList, freshen, stepper, kept, clampScale, saveDrink, savedMessage, refresh: updateNav, pull, showItem };
})(window);

// Drinks, Variations and My bar. Data: window.DRINKS (scripts/drinks_lib.py page_data).
// The picker is ours, not Bitters & Bottles': every combination of bottles is scored by how close its flavor
// comes to the sliders, and the closest wins. A locked bottle stays, so the others are chosen to suit it.
(function (global) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- the picker (no page needed; tests call it directly) ---------- */
  // where each slider stop sits between the lowest and highest this drink can taste with the bottles on offer
  const STOPS = [0.1, 0.5, 0.9];

  // the bottles a slot may use. barOnly: only bottles we own, unless we own none for this slot.
  function pool(drink, slot, bottles, st) {
    const types = slot.pick && slot.types.includes(st.kind[slot.id]) ? [st.kind[slot.id]] : slot.pick ? [slot.types[0]] : slot.types;
    const all = bottles.filter(b => types.includes(b.type));
    if (!st.barOnly) return all;
    const own = all.filter(b => b.my_bar || b.fresh);
    return own.length ? own : all;
  }

  // the flavor of one combination, per axis: the slots' scores averaged by weight, skipping bottles without that score
  function flavor(drink, combo) {
    return drink.axes.map(a => {
      let sum = 0, w = 0;
      combo.forEach((b, i) => { const v = b.scores[a.key]; if (v != null) { sum += v * drink.slots[i].weight; w += drink.slots[i].weight; } });
      return w ? sum / w : null;
    });
  }

  function eachCombo(pools, fn) {
    const combo = [];
    (function walk(i) { if (i === pools.length) return fn(combo); for (const b of pools[i]) { combo[i] = b; walk(i + 1); } })(0);
  }

  // st: { sliders: {axis: 0|1|2}, locks: {slot: bottle id}, kind: {slot: type}, barOnly }
  function pick(drink, bottles, st) {
    const pools = drink.slots.map(s => pool(drink, s, bottles, st));
    const lo = drink.axes.map(() => Infinity), hi = drink.axes.map(() => -Infinity);
    // the range ignores locks, so locking a very bitter bottle makes the rest lean the other way
    eachCombo(pools, c => flavor(drink, c).forEach((v, i) => { if (v != null) { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); } }));
    const target = drink.axes.map((a, i) => lo[i] + (hi[i] - lo[i]) * STOPS[st.sliders[a.key] ?? 1]);
    const moved = drink.axes.map(a => (st.sliders[a.key] ?? 1) !== 1);   // a slider someone moved counts for more
    const open = drink.slots.map((s, i) => {
      const locked = bottles.find(b => b.id === st.locks[s.id] && s.types.includes(b.type));
      return locked ? [locked] : pools[i];
    });
    let best = null;
    eachCombo(open, c => {
      const f = flavor(drink, c);
      let cost = 0;
      f.forEach((v, i) => {
        if (v == null) return;
        cost += (moved[i] ? 3 : 1) * ((v - target[i]) / ((hi[i] - lo[i]) || 1)) ** 2;
        // a small nudge toward bottles that each suit the slider, over opposites that only average out
        c.forEach((b, k) => { const s = b.scores[drink.axes[i].key]; if (s != null) cost += 0.01 * drink.slots[k].weight * ((s - target[i]) / 4) ** 2; });
      });
      if (!best || cost < best.cost - 1e-12) best = { cost, combo: c.slice(), flavor: f };
    });
    return best && best.combo;
  }

  // the recipe as written: what the page shows until something is changed
  function base(drink, bottles, st) { return drink.slots.map(s => bottles.find(b => b.id === ((s.base_for || {})[st.kind[s.id]] || s.base))); }
  const untouched = st => !st.barOnly && !Object.values(st.sliders).some(v => v !== 1) && !Object.keys(st.locks).length;
  // the bottles to show: the ones a shared link names, else the recipe's own, else the best match
  function build(drink, bottles, st) {
    if (st.shown) return st.shown.map(id => bottles.find(b => b.id === id));
    return untouched(st) ? base(drink, bottles, st) : pick(drink, bottles, st);
  }

  /* ---------- state in the address, so a build can be shared ---------- */
  // shown: the ids of the bottles on screen; null means work them out (build). n: how many drinks. fixed: the whole drink is locked
  function blank(slug) { return { d: slug, sliders: {}, locks: {}, kind: {}, barOnly: false, shown: null, n: 1, fixed: false }; }
  function toHash(st) {
    const kv = o => Object.entries(o).map(([k, v]) => k + '.' + v).join('_');
    const p = new URLSearchParams({ d: st.d });
    const sl = Object.fromEntries(Object.entries(st.sliders).filter(([, v]) => v !== 1));
    if (Object.keys(sl).length) p.set('s', kv(sl));
    if (Object.keys(st.locks).length) p.set('l', kv(st.locks));
    if (Object.keys(st.kind).length) p.set('k', kv(st.kind));
    if (st.barOnly) p.set('bar', '1');
    if (st.n > 1) p.set('n', st.n);
    if (st.fixed) p.set('f', '1');
    if (st.shown && (st.fixed || !untouched(st))) p.set('b', st.shown.join('_'));
    return '#' + p;
  }
  function fromHash(hash, D) {
    const p = new URLSearchParams(hash.replace(/^#/, ''));
    const drink = D.drinks.find(x => x.slug === p.get('d')) || D.drinks[0], st = blank(drink.slug);
    const kv = s => (s || '').split('_').filter(Boolean).map(x => { const i = x.indexOf('.'); return [x.slice(0, i), x.slice(i + 1)]; });
    kv(p.get('s')).forEach(([k, v]) => { if (drink.axes.some(a => a.key === k) && ['0', '1', '2'].includes(v)) st.sliders[k] = +v; });
    kv(p.get('k')).forEach(([k, v]) => { const s = drink.slots.find(x => x.id === k); if (s && s.pick && s.types.includes(v)) st.kind[k] = v; });
    kv(p.get('l')).forEach(([k, v]) => {
      const s = drink.slots.find(x => x.id === k), b = D.bottles.find(x => x.id === v);
      if (s && b && s.types.includes(b.type)) { st.locks[k] = v; if (s.pick) st.kind[k] = b.type; }
    });
    st.n = Math.min(50, Math.max(1, Math.round(Number(p.get('n'))) || 1)); st.fixed = p.get('f') === '1';
    st.barOnly = p.get('bar') === '1' && D.bottles.some(b => b.my_bar);
    const shown = (p.get('b') || '').split('_');
    if (shown.length === drink.slots.length && shown.every((id, i) => D.bottles.some(b => b.id === id && drink.slots[i].types.includes(b.type)))) st.shown = shown;
    return st;
  }

  // for My bar: what a drink still needs. A garnish never counts as missing.
  function missing(drink, bottles) {
    return drink.slots.filter(s => !s.garnish && !bottles.some(b => s.types.includes(b.type) && (b.my_bar || b.fresh)));
  }

  // the amount to use of a bottle: the recipe's, unless another bottle stands in and is measured its own way (a strip of peel for a dash of salt)
  const amount = (slot, b, ing) => b.id !== slot.base && b.serve ? { ...ing, covers: undefined, ...b.serve } : ing;

  // what "add to list" adds for n drinks: the chosen bottles we don't own, then the recipe's other ingredients (rows for Chef.setBuild)
  function shopping(drink, chosen, n) {
    const Units = global.Units;
    const out = [];
    drink.slots.forEach((s, i) => {
      const b = chosen[i], ing = amount(s, b, drink.ingredients.find(x => x.slot === s.id)); if (b.my_bar || (b.id === s.base && !ing.shop)) return;
      if (b.fresh) out.push({ section: b.section, item: b.buy, qty: Units.scaleQty(ing, n), unit: ing.unit });
      else out.push({ section: 'Beverages, Beer & Wine', item: b.name, qty: ing.qty * n, unit: ing.unit, as: s.garnish ? 'jar' : 'bottle' });
    });
    drink.ingredients.filter(x => !x.slot && x.shop).forEach(x => out.push({ section: x.section, item: x.item, qty: Units.scaleQty(x, n), unit: x.unit }));
    return out;
  }

  // the drink's recipe with the chosen bottles in it, for Chef.saveDrink
  function asRecipe(drink, chosen) {
    const r = drink.recipe, at = item => drink.slots.findIndex(s => s.item === item);
    const swaps = drink.slots.flatMap((s, i) => s.step && chosen[i].id !== s.base ? [{ was: s.step.was, now: (chosen[i].serve || {}).step || s.step.now }] : []);
    return { ...r,
      ingredients: r.ingredients.map(x => {
        const i = at(x.item), b = chosen[i]; if (!b) return x;
        const same = b.id === drink.slots[i].base && (b.fresh || b.name === x.item);
        return same ? x : { ...x, shop: true, measure: amount(drink.slots[i], b, x).measure, item: b.name, prep: typeName(b.type) };
      }),
      steps: r.steps.map(g => ({ ...g, s: g.s.map(t => swaps.reduce((y, w) => y.replace(w.was, () => w.now), t)) })) };
  }

  const typeName = t => t.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
  const link = (slug, slot, b) => 'variations.html' + toHash({ ...blank(slug), locks: { [slot.id]: b.id }, kind: slot.pick ? { [slot.id]: b.type } : {} });
  function sourceLine(b) {
    const s = b.source, a = s ? `<a href="${esc(s.url)}">${esc(s.name)}</a>` : '';
    if (b.fresh) return '';
    if (b.scored_by === 'source') return `Scores: ${a}`;
    if (b.scored_by === 'chefbot') return `Scores: ChefBot, from the review at ${a}`;
    return `Scores: ChefBot's estimate${s ? `, from the notes at ${a}` : ''}`;
  }
  const scoreLine = (b, axes) => axes.filter(a => b.scores[a.key] != null).map(a => `${esc(a.name)} ${b.scores[a.key]}`).join(' · ');

  /* ---------- Variations page ---------- */
  function variationsPage() {
    const D = global.DRINKS, $ = id => document.getElementById(id), Chef = global.Chef;
    // a locked drink is kept on this phone; a plain link to the drink opens it again
    const lockKey = slug => 'chef.drink.' + slug;
    const open = () => { const s = fromHash(location.hash, D), old = toHash(s) === toHash(blank(s.d)) && Chef.kept(lockKey(s.d)); return old ? fromHash(old, D) : s; };
    let st = open(), now = null;
    const drink = () => D.drinks.find(x => x.slug === st.d);
    const hasBar = D.bottles.some(b => b.my_bar);
    const showN = Chef.stepper($('v-n'), () => st.n, n => { st.n = n; render(); });

    function render() {
      const d = drink(), off = st.fixed ? ' disabled' : ''; now = build(d, D.bottles, st); st.shown = now.map(b => b.id);
      history.replaceState(null, '', toHash(st));
      showN(st.fixed);
      $('v-tabs').innerHTML = D.drinks.map(x => `<a class="btn${x.slug === d.slug ? ' on' : ''}" href="${toHash(blank(x.slug))}"${x.slug === d.slug ? ' aria-current="page"' : ''}>${esc(x.title)}</a>`).join('');
      $('v-title').innerHTML = `${esc(d.title)} variations`;
      $('v-recipe').href = `r/${d.slug}.html${st.n > 1 ? `#n=${st.n}` : ''}`; $('v-recipe').textContent = `${d.title} recipe`;
      $('v-ahead').href = `ask.html#${(global.AHEAD || {})[d.slug] || 'make-ahead=' + d.slug}`;
      $('v-sliders').innerHTML = d.axes.map((a, i) => {
        const cur = st.sliders[a.key] ?? 1;
        return `<fieldset class="v-axis"><legend>${esc(a.name)}</legend><div class="v-stops">${[a.low, 'Balanced', a.high].map((t, v) =>
          `<label><input type="radio" name="ax-${a.key}" value="${v}" data-axis="${a.key}"${v === cur ? ' checked' : ''}${off}><span>${esc(t)}</span></label>`).join('')}</div></fieldset>`;
      }).join('');
      $('v-bar').checked = st.barOnly; $('v-bar').disabled = !hasBar || st.fixed; $('v-bar-none').hidden = hasBar;
      $('v-slots').innerHTML = d.slots.map((s, i) => {
        const b = now[i], locked = st.fixed || st.locks[s.id] === b.id, ing = amount(s, b, d.ingredients.find(x => x.slot === s.id));
        const kinds = s.pick ? `<div class="v-kinds" role="group" aria-label="${esc(s.name)}">${s.types.map(t => `<button type="button" class="btn small${b.type === t ? ' on' : ''}" data-kind="${t}" data-slot="${s.id}" aria-pressed="${b.type === t}"${off}>${esc(typeName(t))}</button>`).join('')}</div>` : '';
        return `<li class="card v-slot${locked ? ' locked' : ''}">
          <div class="muted small v-role">${esc(s.name)} · ${global.Units.fracHTML(esc(global.Units.scaleText(ing.measure, st.n)))}</div>${kinds}
          <div class="card-title v-bottle">${esc(b.name)}</div>
          <div class="small">${scoreLine(b, d.axes)}</div>
          <div class="muted small">${sourceLine(b)}${b.my_bar ? ' <span class="tag">My bar</span>' : st.barOnly && !b.fresh ? ' <span class="tag">Not in My bar</span>' : ''}</div>
          <div class="v-actions"><button type="button" class="btn small" data-change="${s.id}"${off}>Change<span class="sr-only"> ${esc(s.name)}</span></button>
          <button type="button" class="btn small${locked ? ' on' : ''}" data-lock="${s.id}" aria-pressed="${locked}"${off}>${locked ? 'Locked' : 'Lock'}<span class="sr-only"> ${esc(b.name)}</span></button></div></li>`;
      }).join('');
      $('v-said').textContent = `${d.title}: ${now.map(b => b.name).join(', ')}`;
      $('v-rest').innerHTML = d.ingredients.filter(x => !x.slot).map(x => `<li>${esc(x.item)} <span class="muted small">${global.Units.fracHTML(esc(global.Units.scaleText(x.measure, st.n)))}</span></li>`).join('');
      $('v-named').hidden = !d.named.length;
      $('v-named-list').innerHTML = d.named.map(n => `<li><a href="r/${n.slug}.html">${esc(n.title)}</a> <span class="muted small">${esc(n.note || '')}</span></li>`).join('');
      $('v-lock').textContent = st.fixed ? 'Drink locked' : 'Lock this drink'; $('v-lock').classList.toggle('on', st.fixed); $('v-lock').setAttribute('aria-pressed', st.fixed);
      $('v-status').textContent = ''; addButton();
      renderFrom();
    }

    const rows = () => shopping(drink(), now, st.n);
    function addButton() {
      if ($('v-add').getAttribute('aria-busy') === 'true') return;
      const who = Chef.picked(), on = who ? Chef.buildOnList(st.d, rows()) : 'none';
      $('v-add').textContent = !who ? '+ Add to list' : on === 'same' ? `✓ On ${who}'s list` : on === 'differs' ? `Update ${who}'s list` : `+ ${who}'s list`;
      $('v-add').classList.toggle('on', on === 'same');
      return on;
    }

    function openPicker(slotId) {
      const d = drink(), i = d.slots.findIndex(s => s.id === slotId), s = d.slots[i], dlg = $('v-picker');
      const list = D.bottles.filter(b => s.types.includes(b.type)).sort((a, b) => (b.my_bar ? 1 : 0) - (a.my_bar ? 1 : 0) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
      dlg.innerHTML = `<div class="item-card-body"><button type="button" class="btn small close" aria-label="Close">×</button><h2>Choose: ${esc(s.name.toLowerCase())}</h2>
        <p class="muted small">Your choice is locked, and the other bottles change to suit it.</p>
        <ul class="v-list">${list.map(b => `<li><button type="button" data-pick="${b.id}"${b.id === now[i].id ? ' aria-current="true"' : ''}><b>${esc(b.name)}</b>${b.my_bar ? ' <span class="tag">My bar</span>' : ''}<br><span class="muted small">${scoreLine(b, d.axes)}</span></button></li>`).join('')}</ul></div>`;
      dlg.dataset.slot = slotId; dlg.showModal();
    }
    function lock(slotId, id) {
      const s = drink().slots.find(x => x.id === slotId);
      st.locks[slotId] = id; if (s.pick) st.kind[slotId] = D.bottles.find(b => b.id === id).type;
    }
    // re-rendering replaces the control that was used; put the focus back on its replacement
    const again = sel => { render(); const el = sel && document.querySelector(sel); if (el) el.focus({ preventScroll: true }); };

    function renderFrom() {
      const sel = $('v-from'), b = D.bottles.find(x => x.id === sel.value), out = $('v-from-out');
      const uses = b ? D.drinks.flatMap(d => d.slots.filter(s => s.types.includes(b.type)).map(s => [d, s])) : [];
      out.innerHTML = uses.map(([d, s]) => `<li><a href="${link(d.slug, s, b).replace('variations.html', '')}">${esc(d.title)}</a> <span class="muted small">as the ${esc(s.name.toLowerCase())}</span></li>`).join('');
      $('v-from-none').hidden = !b || uses.length > 0;
    }
    const types = [...new Set(D.bottles.filter(b => !b.fresh).map(b => b.type))];
    $('v-from').innerHTML = '<option value="">Choose a bottle</option>' + types.map(t => `<optgroup label="${esc(typeName(t))}">${D.bottles.filter(b => b.type === t && !b.fresh).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</optgroup>`).join('');
    $('v-from').addEventListener('change', renderFrom);

    $('v-sliders').addEventListener('change', e => { const a = e.target.dataset.axis; st.sliders[a] = +e.target.value; st.shown = null; again(`input[data-axis="${a}"]:checked`); });
    $('v-bar').addEventListener('change', e => { st.barOnly = e.target.checked; st.shown = null; render(); });
    $('v-reset').addEventListener('click', () => { Chef.kept(lockKey(st.d), null); st = blank(st.d); render(); });
    $('v-lock').addEventListener('click', () => { st.fixed = !st.fixed; render(); Chef.kept(lockKey(st.d), st.fixed ? toHash(st) : null);
      if (st.fixed) $('v-status').innerHTML = Chef.savedMessage(Chef.saveDrink(asRecipe(drink(), now), st.n, `v:${st.d}:${now.map(b => b.id).join('_')}`, 'variations.html' + toHash(st)));
    });
    $('v-slots').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const { change, lock: lk, kind, slot } = b.dataset;
      if (change) openPicker(change);
      if (lk) { if (st.locks[lk]) delete st.locks[lk]; else lock(lk, now[drink().slots.findIndex(s => s.id === lk)].id); again(`[data-lock="${lk}"]`); }
      if (kind) { st.kind[slot] = kind; delete st.locks[slot]; st.shown = null; again(`[data-kind="${kind}"]`); }
    });
    $('v-picker').addEventListener('click', e => {
      const dlg = $('v-picker'), p = e.target.closest('[data-pick]');
      if (p) { lock(dlg.dataset.slot, p.dataset.pick); st.shown = null; dlg.close(); again(`[data-change="${dlg.dataset.slot}"]`); }
      else if (e.target === dlg || e.target.closest('.close')) dlg.close();
    });
    $('v-add').addEventListener('click', async () => {
      const b = $('v-add'); if (b.getAttribute('aria-busy') === 'true') return;
      const asked = !Chef.picked();        // the button said "add", so never take the drink off a list just chosen
      // the drink as it is now: it can be changed while the list is being saved
      const who = await Chef.chooseList(); if (!who) return;
      const many = st.n > 1 ? ` for ${st.n} drinks` : '', slug = st.d, title = drink().title;
      const off = asked ? false : addButton() === 'same', want = off ? null : rows(), owned = now.filter(b => b.my_bar).map(b => b.name);
      $('v-status').textContent = '';
      const res = await Chef.tapList(b, off ? 'Removing…' : 'Adding…', who, () => Chef.setBuild(slug, want), addButton);
      if (!res) { $('v-status').textContent = `${who}'s list could not be reached, so nothing changed.`; return; }
      if (off) { $('v-status').textContent = `Taken off ${who}'s list.`; return; }
      const done = res.done;
      $('v-status').textContent = `${done.rows} item${done.rows === 1 ? '' : 's'}${many} on ${who}'s list.`
        + (owned.length ? ` Not added, because you have them: ${owned.join(', ')}.` : '')
        + (done.recipe ? ` This replaces the ${title} recipe that was on the list.` : '');
    });
    $('v-share').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.href); $('v-status').textContent = 'Link copied.'; }
      catch { $('v-status').textContent = 'Could not copy. The link is in the address bar.'; }
    });
    window.addEventListener('hashchange', () => { st = open(); render(); });
    render();
    if (Chef.picked()) Chef.freshen(Chef.picked()).then(addButton).catch(() => {});
  }

  /* ---------- Drinks page: filters and My bar ---------- */
  function drinksPage() {
    const D = global.DRINKS, box = document.getElementById('d-filters'), cards = [...document.querySelectorAll('#d-list .card')];
    const tags = c => c.dataset.tags.split(' '), any = (...t) => c => t.some(x => tags(c).includes(x));
    const F = [['Gin', any('gin')], ['Vodka', any('vodka')], ['Whiskey', any('whiskey', 'rye', 'bourbon')], ['Rum', any('rum')], ['Tequila', any('tequila', 'mezcal')],
      ['Alcohol-free', c => !tags(c).includes('cocktail')], ['For a crowd', any('batch', 'punch', 'party')], ['Make ahead', any('make-ahead-drinks')], ['Has variations', c => !!c.dataset.variations]].filter(f => cards.some(f[1]));
    let on = null;
    F.forEach(([name, test]) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tag btn'; b.textContent = name; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        on = on === name ? null : name;
        box.querySelectorAll('button').forEach(x => { const y = x.textContent === on; x.classList.toggle('on', y); x.setAttribute('aria-pressed', y); });
        cards.forEach(c => { c.hidden = !!on && !test(c); });
      });
      box.appendChild(b);
    });
    const bar = document.getElementById('d-bar'); if (!bar || !D) return;
    const own = D.bottles.filter(b => b.my_bar);
    if (!own.length) return;      // the page already says how to start
    document.getElementById('d-bar-empty').hidden = true;
    const short = D.drinks.map(d => [d, missing(d, D.bottles)]);
    const li = d => `<a href="variations.html${toHash({ ...blank(d.slug), barOnly: true })}">${esc(d.title)}</a>`;
    const can = short.filter(x => !x[1].length), one = short.filter(x => x[1].length === 1);
    bar.innerHTML = (can.length ? `<h3>You can make</h3><ul>${can.map(([d]) => `<li>${li(d)}</li>`).join('')}</ul>` : '')
      + (one.length ? `<h3>One bottle short</h3><ul>${one.map(([d, m]) => `<li>${li(d)} <span class="muted small">needs ${esc(m[0].name.toLowerCase())}</span></li>`).join('')}</ul>` : '')
      + '<h3>Bottles</h3><ul>' + own.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)).map(b => {
        const d = D.drinks.find(x => x.slots.some(s => s.types.includes(b.type))), s = d && d.slots.find(x => x.types.includes(b.type));
        return `<li>${d ? `<a href="${link(d.slug, s, b)}">${esc(b.name)}</a>` : esc(b.name)} <span class="muted small">${esc(typeName(b.type))}${b.notes ? ' · ' + esc(b.notes) : ''}</span></li>`;
      }).join('') + '</ul>';
  }

  const api = { pick, base, build, flavor, pool, toHash, fromHash, missing, shopping, blank, variationsPage, drinksPage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else global.Drinks = api;
})(typeof window !== 'undefined' ? window : globalThis);

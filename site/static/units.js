// Unit math shared by the shopping list. House units: g, tsp, TBLS, cup, oz (weight), fl oz, lb.
(function (global) {
  const VOL = { tsp: 1, TBLS: 3, 'fl oz': 6, cup: 48, pint: 96, quart: 192, gallon: 768 };
  const WT = { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 };
  const EPS = 0.02;

  function family(unit) {
    if (unit in VOL) return 'volume';
    if (unit in WT) return 'weight';
    return 'count:' + unit;
  }

  // nice fraction for a number, to eighths/thirds
  function frac(x) {
    const whole = Math.floor(x + 1e-9);
    let rem = x - whole;
    const cands = [[0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, '']];
    let best = cands[0];
    for (const c of cands) if (Math.abs(c[0] - rem) < Math.abs(best[0] - rem)) best = c;
    let w = whole, f = best[1];
    if (best[0] === 1) { w += 1; f = ''; }
    if (Math.abs(best[0] - rem) > 0.06 && rem > 0) return (Math.round(x * 100) / 100).toString();
    if (w && f) return `${w} ${f}`;
    if (f) return f;
    return `${w}`;
  }

  function fmtVolume(tsp, allFlOz) {
    if (allFlOz) {
      const fl = tsp / 6;
      if (fl >= 8 - EPS) {
        const cups = fl / 8;
        const r = frac(cups);
        if (!r.includes('.')) return r + (cups > 1 + EPS ? ' cups' : ' cup');
      }
      return frac(fl) + ' fl oz';
    }
    const parts = [];
    let rem = tsp;
    if (rem >= 12 - EPS) {
      const whole = Math.floor(rem / 48 + EPS);
      rem -= whole * 48;
      const fr = [[36, '3/4'], [32, '2/3'], [24, '1/2'], [16, '1/3'], [12, '1/4']];
      let fs = '';
      for (const [t, s] of fr) if (rem >= t - EPS) { fs = s; rem -= t; break; }
      if (whole || fs) parts.push(`${whole ? whole : ''}${whole && fs ? ' ' : ''}${fs} ${(whole + (fs ? 0.5 : 0)) > 1 ? 'cups' : 'cup'}`.trim());
    }
    if (rem > EPS) {
      const tb = Math.floor(rem / 3 + EPS);
      rem -= tb * 3;
      if (tb) parts.push(`${tb} TBLS`);
      if (rem > EPS) parts.push(`${frac(rem)} tsp`);
    }
    return parts.join(' + ') || '0';
  }

  function fmtWeight(g, allGrams) {
    if (allGrams) return `${Math.round(g)} g`;
    const oz = g / WT.oz;
    if (oz >= 16 - EPS) {
      const lb = oz / 16;
      const q = Math.round(lb * 4) / 4;
      if (Math.abs(q - lb) < 0.03) return `${frac(q)} lb`;
      const w = Math.floor(lb);
      return `${w} lb ${frac(oz - w * 16)} oz`;
    }
    return `${frac(oz)} oz`;
  }

  const PLURAL = { bunch: 'bunches', head: 'heads', clove: 'cloves', sprig: 'sprigs', stalk: 'stalks', can: 'cans', jar: 'jars', bottle: 'bottles', container: 'containers', package: 'packages', box: 'boxes', bag: 'bags', loaf: 'loaves', stick: 'sticks', slice: 'slices', ear: 'ears', fillet: 'fillets', piece: 'pieces', sheet: 'sheets', leaf: 'leaves', rack: 'racks', pinch: 'pinches', dash: 'dashes', dozen: 'dozen' };

  function fmtCount(n, unit) {
    if (unit === 'each' || unit === 'whole') return frac(n);
    if (unit === 'to taste') return 'to taste';
    if (unit === 'large' || unit === 'medium' || unit === 'small') return `${frac(n)} ${unit}`;
    const u = n > 1 + EPS ? (PLURAL[unit] || unit) : unit;
    return `${frac(n)} ${u}`;
  }

  // One row per item, in the unit you buy it in (rule: CLAUDE.md "Shopping list: one row per item").
  // entries: [{item, qty, unit, section, from}]; units: {lowercase item: {buy, g: {unit: grams per unit}}} from recipes.json.
  // Same kind of unit adds directly; other kinds convert through grams; what can't convert, and
  // "to taste" / pinch / dash, follows after a plus.
  const SMALL = ['to taste', 'pinch', 'dash'];
  function kind(unit) { return SMALL.includes(unit) ? 'small' : family(unit).startsWith('count') ? 'count' : family(unit); }
  function toBase(q, unit) { return unit in VOL ? q * VOL[unit] : unit in WT ? q * WT[unit] : q; }
  function fmtPart(total, unit, units) {
    const k = kind(unit);
    if (k === 'volume') {
      if (units.length === 1 && (units[0] === 'gallon' || units[0] === 'quart' || units[0] === 'pint')) { const n = total / VOL[units[0]]; return `${frac(n)} ${units[0]}${n > 1 + EPS ? 's' : ''}`; }
      return fmtVolume(total, units.every(u => u === 'fl oz'));
    }
    if (k === 'weight') return fmtWeight(total, units.every(u => u === 'g'));
    return fmtCount(total, unit);
  }
  function merge(entries, units) {
    units = units || {};
    const rows = new Map();
    for (const e of entries) {
      if (e.shop === false) continue;
      const name = e.item.trim(), k = name.toLowerCase(), u = e.unit, q = Number(e.qty) || 0;
      const info = units[k] || { buy: u, g: {} };
      let r = rows.get(k);
      if (!r) { r = { item: name, buy: info.buy, bk: kind(info.buy), total: 0, approx: false, units: new Set(), left: new Map(), small: new Map(), section: e.section, from: [] }; rows.set(k, r); }
      const ku = kind(u);
      if (ku === 'small') r.small.set(u, (r.small.get(u) || 0) + q);
      else if (u === r.buy || (ku === r.bk && (ku === 'volume' || ku === 'weight'))) { r.total += toBase(q, u); r.units.add(u); }
      else if (info.g && info.g[u] && info.g[r.buy]) {
        const n = q * info.g[u] / info.g[r.buy];   // in buy units
        r.total += toBase(n, r.buy); r.units.add(r.buy); r.approx = true;
      } else {
        const lk = ku === 'count' ? u : ku;
        const l = r.left.get(lk) || { total: 0, units: new Set(), unit: u };
        l.total += toBase(q, u); l.units.add(u); r.left.set(lk, l);
      }
      if (e.from && !r.from.includes(e.from)) r.from.push(e.from);
      if (!r.section || r.section === 'Other') r.section = e.section;
    }
    const out = [];
    for (const r of rows.values()) {
      const parts = [];
      if (r.total > EPS || r.units.size) {
        if (r.bk === 'count' && r.approx) parts.push('about ' + fmtCount(Math.ceil(r.total * 4 - 1e-6) / 4, r.buy));
        else parts.push(fmtPart(r.total, r.buy, [...r.units]));
      }
      for (const l of r.left.values()) parts.push(fmtPart(l.total, l.unit, [...l.units]));
      for (const u of SMALL) if (r.small.has(u)) parts.push(u === 'to taste' ? 'to taste' : fmtCount(r.small.get(u), u));
      out.push({ item: r.item, section: r.section || 'Other', amount: parts.join(' + ') || '', from: r.from, key: r.item.toLowerCase() + '|' + (r.bk === 'count' ? 'count:' + r.buy : r.bk) });
    }
    return out;
  }

  // Set fractions small in already-escaped text (same rule as frac_text in scripts/chef_lib.py).
  // No lookbehind: older iPhone Safari cannot parse it.
  const FRAC_DEN = new Set([2, 3, 4, 5, 6, 8, 10, 12, 16, 32]);
  function fracHTML(escaped) {
    return String(escaped).replace(/(^|[^\d\/.,])(?:(\d+) )?(\d{1,2})\/(\d{1,2})(?![\d\/]|\.\d)/g, (all, pre, whole, num, den) => {
      if (!FRAC_DEN.has(Number(den)) || !(Number(num) > 0 && Number(num) < Number(den))) return all;
      const f = `<span class="frac"><sup>${num}</sup>/<sub>${den}</sub></span>`;
      return pre + (whole ? `${whole}&#8239;${f}` : f);
    });
  }

  // An amount as written ("2 1/2 fl oz", "1/4 cup + 2 TBLS", "30 leaves + 10 sprigs"), for n times the recipe.
  // Sizes, temperatures and anything "per drink" stay as they are: "1 (4 1/2-inch) piece" becomes "2 (4 1/2-inch) pieces".
  const ONES = /\b(cup|strip|cube|dash|bunch|sprig|piece|section|slice|wedge|bag|leaf|seed|drop|stick|stalk|can|bottle|marg|lime|lemon|orange|olive)\b/;
  const ONES_PL = { ...PLURAL, cup: 'cups', strip: 'strips', cube: 'cubes', section: 'sections', wedge: 'wedges', seed: 'seeds', drop: 'drops', marg: 'margs', lime: 'limes', lemon: 'lemons', orange: 'oranges', olive: 'olives' };
  function scaleText(text, n) {
    text = String(text == null ? '' : text);
    if (!(n > 1) || /\bper\b/i.test(text)) return text;
    const out = text.replace(/^dash\b/i, '1 dash').split(' + ').map(part => {
      const sizes = [];
      const t = part.replace(/\([^)]*inch[^)]*\)/g, m => { sizes.push(m); return '\u0001'; })
        .replace(/(\d+ \d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(?![\d\/.]*[\s-]*(?:inch|°|%|"))/g, m => {
          const v = m.split(' ').reduce((s, x) => { const [a, b] = x.split('/'); return s + (b ? a / b : Number(a)); }, 0) * n;
          return frac(v) + (v > 1 + EPS ? '\u0002' : '');      // marks a number whose unit becomes plural
        });
      return t.replace(/\u0002([^\u0002\d]*)/g, (m, after) => after.replace(ONES, w => ONES_PL[w])).replace(/\u0001/g, () => sizes.shift());
    }).join(' + ');
    // eight fluid ounces or more is easier to pour by the cup
    const fl = out.match(/^(?:(\d+) )?(?:(\d+)\/(\d+)|(\d+)) fl oz$/);
    if (!fl) return out;
    const oz = Number(fl[1] || 0) + (fl[4] ? Number(fl[4]) : fl[2] / fl[3]);
    return oz >= 8 ? `${out} (${fmtVolume(oz * 6)})` : out;
  }

  // How many of an item to buy for n times the recipe. covers: one is enough for that many (one orange gives several strips of peel).
  function scaleQty(i, n) { return (Number(i.qty) || 0) * (i.covers ? Math.ceil(n / i.covers) : n); }

  global.Units = { scaleText, scaleQty, merge, fmtVolume, fmtWeight, fmtCount, frac, fracHTML, family };
})(window);

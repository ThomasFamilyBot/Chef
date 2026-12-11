#!/usr/bin/env python3
"""Column widths that make a recipe's ingredient table shortest, for the Google Docs.

The same rule as fitColumns in site/static/app.js ("Ingredient table layout" in CLAUDE.md, 2026-12-11):
every layout the columns could take is scored by the lines the table runs to; the shortest wins, and on a
tie the one with fewer wrapped cells. No column is narrower than its longest word. The site measures with
the browser's real fonts; here the text is measured with Arial's widths (the Docs' font), from
scripts/arial_widths.json.

    python3 scripts/fit_columns.py <slug>      # prints the widths in pt for that recipe's Doc table
"""
import json, pathlib, re, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chef_lib import _FRAC_RE, FRAC_DENOMINATORS

_W = json.loads((pathlib.Path(__file__).parent / "arial_widths.json").read_text(encoding="utf-8"))
DOC_WIDTH = 468.0      # Letter with 1-inch margins, in pt: the width the Docs give a full-width table
DOC_FONT = 11.0        # Arial 11 pt
DOC_PAD = 6.0          # 3 pt cell padding each side
FRAC_SCALE = 0.6       # Docs set superscript/subscript digits smaller
SAFE = 1.5             # slack per cell, pt


def _text_width(text, size, bold):
    table = _W["bold" if bold else "regular"]
    return sum(table.get(c, 556) for c in text) * size / 1000.0


def _pieces(text):
    """Text -> [(piece, scale)] with kitchen fractions split out so their digits can be measured small."""
    out, pos = [], 0
    for m in _FRAC_RE.finditer(text):
        whole, num, den = m.group(1), int(m.group(2)), int(m.group(3))
        if den not in FRAC_DENOMINATORS or not 0 < num < den:
            continue
        out.append((text[pos:m.start()] + (whole + " " if whole else ""), 1.0))
        out += [(str(num), FRAC_SCALE), ("/", 1.0), (str(den), FRAC_SCALE)]
        pos = m.end()
    out.append((text[pos:], 1.0))
    return [p for p in out if p[0]]


def measure(text, size=DOC_FONT, bold=False):
    """A cell as (widths, gaps): the pieces a line can break after (words, and the parts of a hyphenated
    word) and the space before each."""
    ws, gaps, cur, open_, gap = [], [], 0.0, False, 0.0
    sp = _text_width(" ", size, bold)

    def push():
        nonlocal cur, open_
        if open_:
            gaps.append(gap if ws else 0.0)
            ws.append(cur)
        cur, open_ = 0.0, False

    for piece, scale in _pieces(re.sub(r"\s+", " ", str(text or "")).strip()):
        for part in re.split(r"(\s+|(?<=-)(?=[^-\s]))", piece):
            if not part:
                continue
            if part.isspace():
                push(); gap = sp; continue
            cur += _text_width(part, size * scale, bold); open_ = True
            if part.endswith("-"):
                push(); gap = 0.0
    push()
    return ws, gaps


def _one(c):
    ws, gaps = c
    return sum(ws) + sum(gaps[1:]) + SAFE


def _lines(c, w):
    ws, gaps = c
    if not ws:
        return 1
    n, x = 1, ws[0]
    for k in range(1, len(ws)):
        add = gaps[k] + ws[k]
        if x + add <= w - SAFE:
            x += add
        else:
            n, x = n + 1, ws[k]
    return n


def _width_for(c, k):
    ws, gaps = c
    runs = []
    for a in range(len(ws)):
        x = ws[a]; runs.append(x + SAFE)
        for b in range(a + 1, len(ws)):
            x += gaps[b] + ws[b]; runs.append(x + SAFE)
    runs.sort()
    lo, hi = 0, len(runs) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if _lines(c, runs[mid]) <= k: hi = mid
        else: lo = mid + 1
    return runs[lo]


def solve(cells, width, pad):
    """cells: rows of measured cells (header first). Returns column widths including padding, or None."""
    ncol = len(cells[0])
    cols = range(ncol)
    minw = [max(max(c[0]) if c[0] else 0 for c in (r[i] for r in cells)) + SAFE for i in cols]
    maxw = [max(_one(r[i]) for r in cells) for i in cols]
    inner = width - ncol * pad
    if sum(minw) > inner:
        return None
    rest = maxw.index(max(maxw))
    others = [i for i in cols if i != rest]
    within = lambda i, xs: sorted({x for x in xs if minw[i] <= x <= maxw[i]})
    cand1 = [within(i, [minw[i]] + [_one(r[i]) for r in cells]) for i in others]
    cand = [within(i, [minw[i]] + [_width_for(r[i], k) for r in cells if r[i][0] for k in (1, 2, 3)]) for i in others]

    def score(w):
        w[rest] = inner - sum(w[i] for i in others)
        if w[rest] < minw[rest]:
            return float("inf")
        rows = cl = 0
        for r in cells:
            m = 0
            for i in cols:
                n = _lines(r[i], w[i]); cl += n; m = max(m, n)
            rows += m
        return rows * 10000 + cl

    best = None
    def walk(k, w):
        nonlocal best
        if k == len(others):
            sc = score(w)
            if best is None or sc < best[0]:
                best = (sc, w[:])
            return
        for x in cand1[k]:
            w[others[k]] = x; walk(k + 1, w)
    walk(0, [0.0] * ncol)
    if best is None or best[0] == float("inf"):
        return None
    improved = True
    while improved:
        improved = False
        for a in range(len(others)):
            for b in range(a + 1, len(others)):
                t = best[1][:]
                for x in cand[a]:
                    for y in cand[b]:
                        t[others[a]], t[others[b]] = x, y
                        sc = score(t)
                        if sc < best[0]:
                            best = (sc, t[:]); improved = True
    return [x + pad for x in best[1]]


HEADERS = ["Measure", "Ingredient", "Prep", "Mise Grouping"]


def doc_widths(ingredients):
    """Column widths in pt for a recipe's Google Doc ingredient table (header bold, body regular)."""
    rows = [[measure(h, bold=True) for h in HEADERS]]
    for i in ingredients:
        rows.append([measure(i.get(k) or "") for k in ("measure", "item", "prep", "group")])
    w = solve(rows, DOC_WIDTH, DOC_PAD)
    if not w:
        return [DOC_WIDTH / 4] * 4
    w = [round(x, 1) for x in w]
    w[-1] = round(DOC_WIDTH - sum(w[:-1]), 1)
    return w


if __name__ == "__main__":
    from chef_lib import load_recipe
    for slug in sys.argv[1:]:
        r = load_recipe(pathlib.Path(__file__).parent.parent / "recipes" / f"{slug}.md")
        print(slug, doc_widths(r["ingredients"]))

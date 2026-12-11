#!/usr/bin/env python3
"""Apply short-cell decisions (CLAUDE.md "Ingredient table layout", 2026-12-11) to recipes from a spec,
refusing anything that does not add up. Companion to cell_view.py.

    python3 scripts/apply_cells.py spec.json [more.json ...]            # dry run: shows each change, writes nothing
    python3 scripts/apply_cells.py --write spec.json [more.json ...]

Spec (JSON), one entry per recipe:
    {"<slug>": {
        "rows":  {"<index>": {"item": "Kosher Salt",           # must match the ingredient at that index
                              "measure": "1 tsp + to taste",   # optional; new measure
                              "prep": "Diamond Crystal"}},     # optional; "" removes the prep
        "bowls": {"4": "Short name"},                          # optional; renames bowl 4 everywhere in the file
        "notes": ["Kosher Salt: ATK calls for 1/2 tsp table salt."],   # bullets added to **Notes**
        "dropped": ["steam"]                                   # words deliberately not kept (said elsewhere)
    }}

Refuses a recipe when: an index or item does not match; a word leaves a cell and appears nowhere in the
new cells, the new Notes bullets, the rest of the recipe or `dropped`; or the result parses differently in
any field other than measure, prep and group.
"""
import sys, re, json, pathlib, argparse
import yaml

ROOT = pathlib.Path(__file__).parent.parent
STOP = set("the and for with into from that this then than your you are but not its it's has have was were will can each more about".split())


def words(s):
    return {w for w in re.findall(r"[a-z0-9][a-z0-9'’]*", str(s or "").lower()) if len(w) >= 3 and w not in STOP}


def scalar(v):
    out = yaml.safe_dump(v, default_flow_style=True, width=10000, allow_unicode=True).strip()
    if out.endswith("\n..."):
        out = out[:-4].strip()
    return out


def split(text):
    m = re.match(r"(---\n)(.*?\n)(---\n?)(.*)", text, re.S)
    if not m:
        raise SystemExit("no front matter")
    return m.group(1), m.group(2), m.group(3), m.group(4)


def ingredient_blocks(fm_lines):
    """[(start, end)] line ranges of each ingredient entry in the front matter."""
    start = next(i for i, l in enumerate(fm_lines) if l.rstrip() == "ingredients:")
    blocks, cur = [], None
    for i in range(start + 1, len(fm_lines)):
        l = fm_lines[i]
        if l.startswith("  - "):
            if cur is not None: blocks.append((cur, i))
            cur = i
        elif l.strip() and not l.startswith("    "):
            break
    else:
        i = len(fm_lines)
    if cur is not None: blocks.append((cur, i))
    return blocks


def set_key(lines, a, b, key, value):
    """Within lines[a:b] (one ingredient), set/remove `key`. Returns the new (lines, b)."""
    pat = re.compile(rf"^(  - |    ){re.escape(key)}:")
    for i in range(a, b):
        m = pat.match(lines[i])
        if m:
            j = i + 1
            while j < b and lines[j].startswith("      "):   # continuation lines of a long scalar
                j += 1
            lead = m.group(1)
            if value == "":
                if lead == "  - ":
                    raise ValueError(f"cannot remove {key}: it opens the entry")
                del lines[i:j]
                return lines, b - (j - i)
            lines[i:j] = [f"{lead}{key}: {scalar(value)}\n"]
            return lines, b - (j - i) + 1
    if value == "":
        return lines, b
    # insert after the item line
    for i in range(a, b):
        if re.match(r"^(  - |    )item:", lines[i]):
            lines.insert(i + 1, f"    {key}: {scalar(value)}\n")
            return lines, b + 1
    raise ValueError("no item line")


def add_notes(body, bullets):
    if not bullets:
        return body
    add = "".join(f"- {b}\n" for b in bullets)
    lines = body.splitlines(keepends=True)
    idx = next((i for i, l in enumerate(lines) if l.strip() == "**Notes**"), None)
    if idx is None:
        return body.rstrip("\n") + "\n\n**Notes**\n\n" + add
    end = len(lines)
    for j in range(idx + 1, len(lines)):
        if re.match(r"^\*\*[^*]+\*\*\s*$", lines[j]):
            end = j; break
    last = idx
    for j in range(idx + 1, end):
        if lines[j].strip(): last = j
    if last == idx:
        ins = idx + 1
        lines.insert(ins, "\n" + add)
    else:
        if not lines[last].endswith("\n"): lines[last] += "\n"
        lines.insert(last + 1, add)
    return "".join(lines)


def apply(slug, spec):
    path = ROOT / "recipes" / f"{slug}.md"
    text = path.read_text(encoding="utf-8")
    o1, fm, o2, body = split(text)
    old = yaml.safe_load(fm)
    lines = fm.splitlines(keepends=True)
    probs = []
    rows = {int(k): v for k, v in (spec.get("rows") or {}).items()}
    ings = old["ingredients"]
    for k in sorted(rows, reverse=True):       # bottom-up so earlier line numbers hold
        r = rows[k]
        if k >= len(ings) or ings[k].get("item") != r.get("item"):
            probs.append(f"row {k}: item is {ings[k].get('item') if k < len(ings) else None!r}, spec says {r.get('item')!r}")
            continue
        a, b = ingredient_blocks(lines)[k]
        for key in ("prep", "measure"):
            if key in r:
                lines, b = set_key(lines, a, b, key, r[key])
    fm2 = "".join(lines)
    body2 = add_notes(body, spec.get("notes") or [])
    text2 = o1 + fm2 + o2 + body2
    for n, name in (spec.get("bowls") or {}).items():
        olds = {m.group(1).strip() for i in ings for m in re.finditer(rf"\b{n}\s*->\s*([^(),`\n]+)", str(i.get("group") or ""))}
        if len(olds) != 1:
            probs.append(f"bowl {n}: found names {olds}"); continue
        oldname = olds.pop()
        text2 = re.sub(rf"\b{n}\s*->\s*{re.escape(oldname)}(?=[\s)`,.;:]|$)", f"{n} -> {name}", text2)
    new = yaml.safe_load(split(text2)[1])
    # nothing else moved
    if {k: v for k, v in old.items() if k != "ingredients"} != {k: v for k, v in new.items() if k != "ingredients"}:
        probs.append("front matter outside ingredients changed")
    if len(new["ingredients"]) != len(ings):
        probs.append("ingredient count changed")
    else:
        for k, (x, y) in enumerate(zip(ings, new["ingredients"])):
            for f in set(x) | set(y):
                if x.get(f) != y.get(f) and f not in ("measure", "prep", "group"):
                    probs.append(f"row {k}: {f} changed")
            if "group" in x and x.get("group") != y.get("group") and not spec.get("bowls"):
                probs.append(f"row {k}: group changed without a bowl rename")
            r = rows.get(k, {})
            for f in ("measure", "prep"):
                if f in r and str(y.get(f) or "") != r[f]:
                    probs.append(f"row {k}: {f} reads back as {y.get(f)!r}")
    # words move, they are not cut
    keep = words(split(text2)[3]) | words(" ".join(spec.get("dropped") or []))
    for y in new["ingredients"]:
        keep |= words(y.get("measure")) | words(y.get("prep")) | words(y.get("group")) | words(y.get("item"))
    for k, r in rows.items():
        if k < len(ings):
            lost = (words(ings[k].get("measure")) | words(ings[k].get("prep"))) - keep
            if lost:
                probs.append(f"row {k} ({ings[k]['item']}): words would be lost: {sorted(lost)}")
    return path, text, text2, probs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("specs", nargs="+")
    a = ap.parse_args()
    spec = {}
    for f in a.specs:
        for slug, s in json.loads(pathlib.Path(f).read_text(encoding="utf-8")).items():
            if slug in spec: raise SystemExit(f"{slug} is in more than one spec")
            spec[slug] = s
    bad = 0
    for slug, s in spec.items():
        path, before, after, probs = apply(slug, s)
        if probs:
            bad += 1
            print(f"REFUSED {slug}:"); [print("   ", p) for p in probs]
            continue
        if a.write:
            path.write_text(after, encoding="utf-8")
        nrows = len(s.get("rows") or {}); nn = len(s.get("notes") or []); nb = len(s.get("bowls") or {})
        print(f"{'wrote' if a.write else 'ok   '} {slug}: {nrows} rows, {nn} notes, {nb} bowls")
    print(f"{len(spec) - bad} ok, {bad} refused")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()

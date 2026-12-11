#!/usr/bin/env python3
"""Compact view of the ingredient cells that break the short-cell rule (CLAUDE.md "Ingredient table layout"),
for reading in batches before a retrofit with apply_cells.py.

    python3 scripts/cell_view.py --list            # slugs with something to look at, and counts
    python3 scripts/cell_view.py <slug> [...]      # flagged rows + the recipe's Notes section
"""
import sys, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chef_lib import load_recipe

ROOT = pathlib.Path(__file__).parent.parent
SIGNALS = re.compile(r"\b(ATK|original|recipe|doc|instead|in place|if you|or |ideally|we |our |we'd|see |check|brand|store|trader|costco)\b", re.I)


def flags(i):
    m, p, g = str(i.get("measure") or ""), str(i.get("prep") or ""), str(i.get("group") or "")
    out = []
    if len(p) > 40: out.append(f"prep{len(p)}")
    elif SIGNALS.search(p): out.append("prep?")
    if re.search(r"\bor\b|\bplus\b", m) or len(m) > 24: out.append("measure")
    names = re.findall(r"\d+\s*->\s*([^(),]+)", g)
    if any(len(n.split()) > 3 for n in names): out.append("bowl")
    return out


def notes(body):
    m = re.search(r"^\*\*Notes\*\*\s*\n(.*?)(?=^\*\*[^*\n]+\*\*\s*$|\Z)", body, re.S | re.M)
    return m.group(1).strip() if m else None


def main(a):
    paths = sorted((ROOT / "recipes").glob("*.md"))
    if a and a[0] == "--list":
        tot = 0
        for p in paths:
            r = load_recipe(p); n = sum(1 for i in r["ingredients"] if flags(i))
            if n: print(f"{n:3} {p.stem}"); tot += n
        print("rows", tot); return
    for slug in a:
        r = load_recipe(ROOT / "recipes" / f"{slug}.md")
        print(f"=== {slug}")
        for k, i in enumerate(r["ingredients"]):
            f = flags(i)
            if f:
                print(f"[{k}] {i['item']} | M: {i.get('measure')} | P: {i.get('prep') or ''} | G: {i.get('group')}   <{','.join(f)}>")
        n = notes(r["body_md"])
        print("NOTES:", ("\n" + n) if n else "(none)")


if __name__ == "__main__":
    main(sys.argv[1:])

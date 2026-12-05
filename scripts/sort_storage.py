#!/usr/bin/env python3
"""Put each recipe's ingredients in kitchen order inside every mise group (data/kitchen_storage.yaml).

Rule (2026-12-05): within one bowl, ingredients kept in the same place in the kitchen are listed
together, in the spot order of data/kitchen_storage.yaml, so each bowl is gathered in one trip per
spot. Bowls never move; same-spot ingredients keep the recipe's order. Nothing is shown on the site.

    python3 scripts/sort_storage.py            # report recipes that are out of order
    python3 scripts/sort_storage.py --write    # fix them (all, or the slugs given)
    python3 scripts/sort_storage.py --write shakshuka

Only the ingredient blocks are moved, as text; the script re-reads each file and refuses to write
if anything other than the order changed.
"""
import pathlib, re, sys
import yaml

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from chef_lib import RECIPES, split_front_matter, load_storage, storage_order  # noqa: E402


def blocks(fm):
    """Split front matter into (before, [ingredient blocks], after) as text."""
    lines = fm.split("\n")
    start = next(i for i, l in enumerate(lines) if l.rstrip() == "ingredients:")
    end = start + 1
    while end < len(lines) and (lines[end].startswith(" ") or lines[end] == ""):
        end += 1
    body = lines[start + 1:end]
    bl, cur = [], None
    for l in body:
        if l.startswith("  - "):
            cur = [l]; bl.append(cur)
        elif cur is None:
            raise ValueError(f"unexpected line before first ingredient: {l!r}")
        else:
            cur.append(l)
    return lines[:start + 1], ["\n".join(b) for b in bl], lines[end:]


def fix(path, spots, write):
    text = path.read_text(encoding="utf-8")
    fm, body = split_front_matter(text)
    meta = yaml.safe_load(fm)
    ings = meta.get("ingredients") or []
    order = storage_order(ings, spots)
    if order == list(range(len(ings))):
        return False
    if not write:
        return True
    before, bl, after = blocks(fm)
    if len(bl) != len(ings):
        raise SystemExit(f"{path.name}: found {len(bl)} ingredient blocks but YAML has {len(ings)}; fix by hand")
    new_fm = "\n".join(before + [bl[i] for i in order] + after)
    new_meta = yaml.safe_load(new_fm)
    if new_meta["ingredients"] != [ings[i] for i in order] or \
            {k: v for k, v in new_meta.items() if k != "ingredients"} != {k: v for k, v in meta.items() if k != "ingredients"}:
        raise SystemExit(f"{path.name}: reordering changed more than the order; not written")
    new_text = text.replace(fm, new_fm, 1)
    assert new_text.count("\n") == text.count("\n")
    path.write_text(new_text, encoding="utf-8")
    return True


def main():
    write = "--write" in sys.argv
    slugs = [a for a in sys.argv[1:] if not a.startswith("--")]
    spots = load_storage()
    paths = [RECIPES / f"{s}.md" for s in slugs] if slugs else sorted(RECIPES.glob("*.md"))
    changed = [p.stem for p in paths if fix(p, spots, write)]
    verb = "reordered" if write else "out of kitchen order"
    print(f"{len(changed)} of {len(paths)} recipes {verb}" + (": " + ", ".join(changed) if changed else ""))
    return 1 if changed and not write else 0


if __name__ == "__main__":
    sys.exit(main())

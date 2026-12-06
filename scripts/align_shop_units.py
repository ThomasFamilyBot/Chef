#!/usr/bin/env python3
"""Align a line's qty/unit with its item's shopping unit when the measure text already says it.

"1 large (14 oz)" Yellow Onion stored as 14 oz becomes 1 each, so the shopping list says 1 onion,
not 2 3/4 converted by an average weight. Only qty/unit change; the measure the cook reads stays.
  align_shop_units.py            dry run: list what would change
  align_shop_units.py --write    apply
Rule: CLAUDE.md "Shopping list: one row per item" (2026-12-06).
"""
import sys, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chef_lib import *
from shop_units import item_units, family

NUM = r"(\d+(?:\s+\d+/\d+|/\d+|\.\d+)?)"
SIZE = r"(?:extra[- ]large|large|medium|small|whole|big)"


def parse_num(s):
    s = s.strip()
    if " " in s:
        a, b = s.split(None, 1); return float(a) + parse_num(b)
    if "/" in s:
        a, b = s.split("/"); return float(a) / float(b)
    return float(s)


def count_in(measure, buy):
    m = str(measure or "").strip()
    if buy == "each":
        x = re.match(rf"^{NUM}\s*(?:{SIZE})?\s*(?:\(|$|,)", m) or re.match(rf"^{NUM}\s+{SIZE}\b", m)
    else:
        word = re.escape(buy)
        x = re.match(rf"^{NUM}\s*(?:{SIZE}\s+)?{word}(?:e?s)?\b", m)
    return parse_num(x.group(1)) if x else None


def main(write):
    sections = load_sections()
    recipes = load_all(sections)
    units = item_units(recipes, load_templates())
    changes = []
    for r in recipes:
        path = RECIPES / f"{r['slug']}.md"
        text = path.read_text(); new = text
        for ing in r.get("ingredients") or []:
            info = units.get(str(ing.get("item", "")).strip().lower())
            if not info or ing.get("shop") is False:
                continue
            u, buy = ing.get("unit"), info["buy"]
            if u == buy or family(u) == "small" or family(buy) != "count":
                continue
            n = count_in(ing.get("measure"), buy)
            if n is None:
                continue
            old = f"    item: {ing['item']}\n"
            # replace this line's qty/unit inside its own block
            blk = re.search(rf"  - measure: {re.escape(str(ing['measure']))}\n(?:    .*\n)*?    qty: [^\n]*\n    unit: {re.escape(u)}\n", new)
            if not blk or old not in blk.group(0):
                print(f"SKIP {r['slug']}: {ing['item']}: could not find its block"); continue
            b2 = re.sub(r"    qty: [^\n]*\n    unit: [^\n]*\n", f"    qty: {n:g}\n    unit: {buy}\n", blk.group(0))
            if family(u) == "weight":
                # keep nutrition on the weight the recipe states, not an average per-each weight
                oz = round(float(ing["qty"]) * {"g": 1 / 28.3495, "kg": 1000 / 28.3495, "oz": 1, "lb": 16}[u], 2)
                ov = ing.get("nutrition")
                if ov is None:
                    b2 += f"    nutrition: {{oz: {oz:g}, note: weight from the measure}}\n"
                elif isinstance(ov, dict) and "oz" not in ov:
                    nb = re.sub(r"(    nutrition: \{)", rf"\g<1>oz: {oz:g}, ", new[new.index(blk.group(0)):].split("\n  - ")[0], count=1)
                    if nb == new[new.index(blk.group(0)):].split("\n  - ")[0]:
                        print(f"SKIP {r['slug']}: {ing['item']}: nutrition block not inline"); continue
                    seg = new[new.index(blk.group(0)):].split("\n  - ")[0]
                    new = new.replace(seg, nb.replace(blk.group(0), b2, 1), 1)
                    changes.append(f"{r['slug']}: {ing['item']}: \"{ing['measure']}\" {ing.get('qty')} {u} -> {n:g} {buy} (nutrition kept at {oz:g} oz)")
                    continue
            new = new.replace(blk.group(0), b2, 1)
            changes.append(f"{r['slug']}: {ing['item']}: \"{ing['measure']}\" {ing.get('qty')} {u} -> {n:g} {buy}")
        if write and new != text:
            path.write_text(new)
    print("\n".join(changes)); print(f"{len(changes)} lines {'changed' if write else 'would change'}")


if __name__ == "__main__":
    main("--write" in sys.argv)

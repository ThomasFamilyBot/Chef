#!/usr/bin/env python3
"""Shopping-list units: one row per item, in the unit you buy it in.

For every item on any recipe or shopping template, work out
  - `buy`: the unit the shopping list shows it in (the item's most-used kind of unit
    across the library, or the one named in data/buy_as.yaml), and
  - `g`: grams per one of each unit the library uses for it, from the canonical
    table's `portions` (weights are fixed; volumes go through any volume portion).
build.py writes this into recipes.json as `units`; site/static/units.js merges with it.

  shop_units.py            report every line that cannot be converted to its item's buy unit
"""
import sys, re, pathlib, collections
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import yaml
from chef_lib import *
from nutrition import load_table

WEIGHT_G = {"g": 1.0, "kg": 1000.0, "oz": 28.3495, "lb": 453.592}
VOL_TSP = {"tsp": 1, "TBLS": 3, "fl oz": 6, "cup": 48, "pint": 96, "quart": 192, "gallon": 768}
SMALL = {"to taste", "pinch", "dash"}   # always shown as they are, never converted


def family(unit):
    if unit in VOL_TSP:
        return "volume"
    if unit in WEIGHT_G:
        return "weight"
    if unit in SMALL:
        return "small"
    return "count"


def load_buy_as():
    p = DATA / "buy_as.yaml"
    d = (yaml.safe_load(open(p)) or {}) if p.exists() else {}
    return {str(k).strip().lower(): str(v) for k, v in d.items()}


def grams_per(unit, item, row):
    """Grams in one `unit` of `item`, or None if unknown."""
    if unit in WEIGHT_G:
        return WEIGHT_G[unit]
    p = (row or {}).get("_portions") or {}
    if unit in VOL_TSP:
        for vu in ("cup", "TBLS", "tsp", "fl oz"):
            if vu in p:
                return p[vu] / VOL_TSP[vu] * VOL_TSP[unit]
        return None
    if unit in p:
        return p[unit]
    if unit == "can":
        m = re.search(r"(\d+(?:\.\d+)?)\s*(?:fl )?oz", item)
        if m:
            return float(m.group(1)) * WEIGHT_G["oz"]
    if unit == "each" and len(p) == 1 and not (set(p) & set(VOL_TSP)):
        return next(iter(p.values()))      # same fallback nutrition.py uses
    return None


def shop_lines(recipes, templates):
    """(item, unit, where) for every line that goes on a shopping list."""
    for r in recipes:
        for ing in r.get("ingredients") or []:
            if ing.get("shop") is False or not ing.get("item") or not ing.get("unit"):
                continue
            yield ing["item"].strip(), ing["unit"], r.get("slug")
    for t in templates:
        for it in t.get("items") or []:
            if it.get("shop") is False or not it.get("item") or not it.get("unit"):
                continue
            yield it["item"].strip(), it["unit"], "template:" + t["slug"]


def item_units(recipes, templates):
    _, idx = load_table()
    buy_as = load_buy_as()
    uses = collections.defaultdict(collections.Counter)
    names = {}
    for item, unit, _ in shop_lines(recipes, templates):
        k = item.lower()
        names.setdefault(k, item)
        uses[k][unit] += 1
    out = {}
    for k, cnt in uses.items():
        row = idx.get(k)
        units = list(cnt)
        if k in buy_as:
            buy = buy_as[k]
        else:
            fams = collections.Counter()
            for u, n in cnt.items():
                if family(u) != "small":
                    fams[family(u)] += n
            if not fams:
                buy = units[0]
            else:
                best = max(fams, key=lambda f: (fams[f], {"count": 2, "weight": 1, "volume": 0}[f]))
                buy = max((u for u in units if family(u) == best), key=lambda u: cnt[u])
        g = {}
        for u in set(units) | {buy}:
            v = grams_per(u, names[k], row)
            if v:
                g[u] = round(v, 3)
        out[k] = {"buy": buy, "g": g}
    return out


def convertible(unit, info):
    """Can a line in `unit` be added into the item's buy unit?"""
    buy = info["buy"]
    if family(unit) == "small":
        return True
    if unit == buy or (family(unit) == family(buy) and family(unit) in ("volume", "weight")):
        return True
    return unit in info["g"] and buy in info["g"]


def gaps(recipes, templates):
    units = item_units(recipes, templates)
    out = collections.defaultdict(list)
    for item, unit, where in shop_lines(recipes, templates):
        info = units[item.lower()]
        if where.startswith("template:"):
            continue   # a staple names the package to keep on hand ("1 bottle"); it may stay after a plus
        if not convertible(unit, info):
            out[(item, unit, info["buy"])].append(where)
    return out


if __name__ == "__main__":
    sections = load_sections()
    g = gaps(load_all(sections), load_templates())
    for (item, unit, buy), where in sorted(g.items()):
        print(f"{item}: {unit} -> {buy}  ({len(where)}: {', '.join(where[:4])}{'…' if len(where) > 4 else ''})")
    print(f"{len(g)} item/unit pairs cannot be converted yet")

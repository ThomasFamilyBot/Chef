#!/usr/bin/env python3
"""Validate recipe files. Usage: validate.py [recipes/x.md ...]  (default: all)"""
import sys, re, pathlib, datetime
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chef_lib import *
import drinks_lib

FRACTION_GLYPHS = "½⅓⅔¼¾⅛⅜⅝⅞"
BARE_UNITS_OK = {"g", "tsp", "TBLS", "cup", "cups", "oz", "fl oz", "lb", "lbs"}


STORAGE = load_storage()


def check(path, sections):
    errs, warns = [], []
    try:
        r = load_recipe(path, sections)
    except Exception as e:
        return [f"cannot parse: {e}"], []
    for k in ["title", "reference", "serves", "times", "ingredients"]:
        if k not in r or r[k] in (None, "", []):
            errs.append(f"missing {k}")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", r["slug"]):
        errs.append(f"bad slug {r['slug']!r}")
    ref = r.get("reference") or {}
    if isinstance(ref, dict) and not ref.get("text"):
        errs.append("reference.text missing")
    if not isinstance(ref, dict):
        errs.append("reference must be a mapping with text/url")
    t = r.get("times") or {}
    for k in t:
        if k not in TIME_KEYS:
            errs.append(f"times.{k} is not one of {TIME_KEYS}")
    for k in TIME_KEYS:
        v = t.get(k)
        if v is not None and (not isinstance(v, int) or v < 0):
            errs.append(f"times.{k} must be whole minutes or null, got {v!r}")
    if r.get("servings") is not None and not isinstance(r["servings"], (int, float)):
        errs.append("servings must be a number")
    if not r.get("body_md"):
        errs.append("directions body is empty")
    pic = r.get("picture")
    if pic is not None:
        if not isinstance(pic, dict) or not {"file", "still", "alt"} <= set(pic):
            errs.append("picture needs file, still and alt (docs/RECIPE_FORMAT.md)")
        else:
            errs += [f"picture: site/static/recipes/{pic[k]} not found" for k in ("file", "still") if not (ROOT / "site" / "static" / "recipes" / pic[k]).exists()]
    skip = r.get("techniques_skip")
    if skip is not None:
        terms = {g["term"].lower() for g in load_techniques()}
        if not isinstance(skip, list):
            errs.append("techniques_skip must be a list of glossary terms")
        else:
            for t in skip:
                if str(t).strip().lower() not in terms:
                    errs.append(f"techniques_skip: {t!r} is not a term in data/techniques.yaml")
    # versions of a recipe made for one event (see the menu-planning skill, "Versions for an event")
    if r.get("variant_of"):
        if not (RECIPES / f"{r['variant_of']}.md").exists():
            errs.append(f"variant_of: no recipe {r['variant_of']!r}")
        if not r.get("variant_for"):
            errs.append("variant_for is missing (which event this version is for)")
        ev, on = r.get("event_date"), r.get("delete_on")
        if not isinstance(ev, datetime.date):
            errs.append("event_date must be a date (YYYY-MM-DD): the day of the event this version is for")
        if not isinstance(on, datetime.date):
            errs.append("delete_on must be a date (YYYY-MM-DD): the day this version is removed")
        if isinstance(ev, datetime.date) and isinstance(on, datetime.date):
            # house rule: keep a version for one full calendar month after the event, then delete it on the 1st
            m = ev.month + 2
            rule = datetime.date(ev.year + (m - 1) // 12, (m - 1) % 12 + 1, 1)
            if on != rule:
                warns.append(f"delete_on is {on}; the house rule (one full calendar month after the event) gives {rule}")
            if on <= datetime.date.today():
                warns.append(f"this version was for {r.get('variant_for')} ({ev}) and its delete_on date ({on}) has arrived: delete it (menu-planning skill, \"Versions for an event\")")
    serrs, swarns = drinks_lib.check_scaling(r)
    errs += serrs; warns += swarns
    seen = set()
    for i, ing in enumerate(r.get("ingredients") or [], 1):
        where = f"ingredient {i} ({ing.get('item', '?')})"
        for k in ["measure", "item", "qty", "unit"]:
            if ing.get(k) in (None, ""):
                errs.append(f"{where}: missing {k}")
        if ing.get("unit") and ing["unit"] not in ALL_UNITS:
            errs.append(f"{where}: unit {ing['unit']!r} not in vocabulary")
        if ing.get("qty") is not None and not isinstance(ing["qty"], (int, float)):
            errs.append(f"{where}: qty must be a number")
        if "covers" in ing and (not isinstance(ing["covers"], int) or ing["covers"] < 1):
            errs.append(f"{where}: covers must be a whole number, 1 or more")
        m = str(ing.get("measure", ""))
        if any(ch in m for ch in FRACTION_GLYPHS):
            errs.append(f"{where}: unicode fraction glyph in measure {m!r}; write 1/2 etc.")
        if re.search(r"\b(tbsp|tbs|Tbsp|TBSP|tablespoons?|teaspoons?|Tsp|TSP|pounds?|ounces?|grams?|ml|mL|liters?)\b", m):
            errs.append(f"{where}: non-house unit spelling in measure {m!r} (use g, tsp, TBLS, cup, oz, fl oz, lb)")
        if ing.get("section") and ing["section"] not in [s["name"] for s in sections]:
            errs.append(f"{where}: unknown section {ing['section']!r}")
        if ing.get("section_resolved") == "Other" and ing.get("shop", True):
            warns.append(f"{where}: no store section matched; set `section:`")
        item = ing.get("item", "")
        if item and item != item.strip():
            errs.append(f"{where}: item has stray whitespace")
        if item and item[:1].islower():
            warns.append(f"{where}: item should be Title Case ({item!r})")
        # short cells (CLAUDE.md "Ingredient table layout", 2026-12-11): why/swaps/sourcing/history go to Notes
        prep = str(ing.get("prep") or "")
        if len(prep) > 60:
            warns.append(f"{where}: prep is {len(prep)} characters (aim for 40, at most 60); move the why, swaps, sourcing or history to a Notes bullet: {prep[:70]!r}")
        mes = str(ing.get("measure") or "")
        if re.search(r"\bor\b|\bplus more\b", mes):
            warns.append(f"{where}: measure holds an alternative or 'plus more' ({mes!r}); write parts with '+' ('1 tsp + to taste') and alternatives in Notes")
    # mise groups: numbered 1..N consecutively, every body reference `N -> Name` must exist
    tok = re.compile(r"(\d+)\s*->\s*([^(),`\n]+)")
    groups = {}
    for ing in r.get("ingredients") or []:
        for num, name in tok.findall(str(ing.get("group") or "")):
            groups.setdefault(int(num), set()).add(name.strip().lower())
    if groups:
        nums = sorted(groups)
        if nums != list(range(1, len(nums) + 1)):
            errs.append(f"mise groups are numbered {nums}; they must run 1..{len(nums)} with no gaps (scripts/renumber_groups.py)")
        for num, names in groups.items():
            if len(names) > 1:
                errs.append(f"bowl {num} has more than one name: {sorted(names)} (one bowl per number; run scripts/renumber_groups.py)")
        for num, name in tok.findall(r.get("body_md") or ""):
            if int(num) not in groups:
                errs.append(f"directions refer to `{num} -> {name.strip()}` but no ingredient has group {num}")
    # kitchen order (2026-12-05): inside each bowl, things kept in the same kitchen spot sit together
    ings = r.get("ingredients") or []
    try:
        if ings and storage_order(ings, STORAGE) != list(range(len(ings))):
            errs.append(f"ingredients are not in kitchen order inside their mise groups; run scripts/sort_storage.py --write {r['slug']}")
    except ValueError as e:
        errs.append(f"storage: {e} (spots are in data/kitchen_storage.yaml)")
    # a bowl holds one moment: a direction that takes only part of a bowl means the bowl is wrong
    for ln in (r.get("body_md") or "").split("\n"):
        if re.search(r"everything else (in|from) `\d+\s*->|`\d+\s*->[^`]*`[^.;]*\bexcept\b", ln, re.I):
            warns.append("a direction uses part of a bowl (\"except\" / \"everything else\"): a mise bowl holds only what goes in "
                         f"at the same moment, so split it (recipe-intake skill, Mise groups): {ln.strip()[:90]}")
    if re.search(r"^\*\*\d+\.\s", r.get("body_md") or "", re.M):
        warns.append("direction headings are numbered; house style is bold names only, bowls carry the numbers")
    n = r.get("nutrition")
    if n:
        for k in ["computed", "basis", "totals", "lines", "assumptions"]:
            if k not in n:
                errs.append(f"nutrition.{k} missing")
        tot = (n.get("totals") or {})
        for k in ["calories", "protein_g", "fat_g"]:
            if k not in tot:
                errs.append(f"nutrition.totals.{k} missing")
        for k in ["carbs_g"]:
            if k in tot:
                errs.append("nutrition.totals has carbs_g; house rule is calories, protein_g, fat_g only")
        if "servings" in n:
            errs.append("nutrition block has servings; house rule is whole recipe only")
        if n.get("lines"):
            s = sum(float(l.get("calories") or 0) for l in n["lines"])
            if tot.get("calories") and abs(s - float(tot["calories"])) > max(5, 0.01 * s):
                errs.append(f"nutrition totals.calories {tot['calories']} != sum of lines {s:.0f}")
    return errs, warns


def main(argv):
    sections = load_sections()
    paths = [pathlib.Path(a) for a in argv] or sorted(RECIPES.glob("*.md"))
    bad = 0
    for p in paths:
        errs, warns = check(p, sections)
        for w in warns:
            print(f"WARN  {p.name}: {w}")
        for e in errs:
            print(f"ERROR {p.name}: {e}")
        bad += bool(errs)
    if not argv:
        slugs = {p.stem for p in RECIPES.glob("*.md")}
        for m in load_menus():
            for it in m.get("items", []):
                if it.get("slug") and it["slug"] not in slugs:
                    print(f"ERROR menus.yaml: {m['name']}: unknown slug {it['slug']}"); bad += 1
                if not it.get("slug") and not it.get("title"):
                    print(f"ERROR menus.yaml: {m['name']}: item needs slug or title"); bad += 1
        for pr in load_pairings():
            if len(pr) != 3 or pr[0] not in slugs or pr[1] not in slugs:
                print(f"ERROR pairings.yaml: bad pair {pr}"); bad += 1
        # shopping list: one row per item; warn on any line that cannot be converted to its item's buy unit
        from shop_units import gaps
        for (item, unit, buy), where in sorted(gaps(load_all(sections), load_templates()).items()):
            print(f"WARN  shopping list: {item}: '{unit}' cannot convert to '{buy}' ({', '.join(where)}); add a {unit} portion to its canonical row or an entry in data/buy_as.yaml")
        # burner vs liquid (recipe-intake skill, 2026-12-10): a pan-surface temperature never goes with a simmer or boil
        for p2 in sorted(RECIPES.glob("*.md")):
            body = p2.read_text(encoding="utf-8").split("\n---\n", 1)[-1]
            for ln in body.splitlines():
                if "pan surface" in ln.lower() and re.search(r"\b(simmer|boil)", ln, re.I):
                    print(f"WARN  {p2.name}: 'pan surface' and simmer/boil on one line; say the burner setting and the liquid's state separately: {ln.strip()[:90]}")
        from shop_units import item_units, family as ufam
        from align_shop_units import count_in
        uu = item_units(load_all(sections), load_templates())
        for r in load_all(sections):
            for ing in r.get("ingredients") or []:
                info = uu.get(str(ing.get("item", "")).strip().lower())
                if not info or ing.get("shop") is False or ing.get("unit") == info["buy"] or ufam(info["buy"]) != "count" or ufam(ing.get("unit")) == "small":
                    continue
                if count_in(ing.get("measure"), info["buy"]) is not None:
                    print(f"WARN  {r['slug']}.md: {ing['item']}: the measure gives a count ({ing['measure']!r}) but qty/unit is {ing.get('qty')} {ing.get('unit')}; run scripts/align_shop_units.py --write")
        for e in drinks_lib.check({r["slug"]: r for r in load_all(sections)}):
            print(f"ERROR {e}"); bad += 1
        _, aerrs = load_answers(slugs)
        for e in aerrs:
            print(f"ERROR answers/{e}"); bad += 1
    print(f"{len(paths)} recipes checked, {bad} with errors")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

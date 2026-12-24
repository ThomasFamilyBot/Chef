"""Bottles and variations: load data/bottles.yaml and data/variations.yaml, and check them.

Used by build.py (the Drinks and Variations pages), validate.py and bottle.py. Both files are optional,
so a copy of this project without them simply has no Variations page."""
import re
from chef_lib import DATA, yaml

FLAVORS = ["spicy", "rich", "sweet", "bitter", "botanical", "citrus", "savory", "funky", "style"]
SCORED_BY = ["source", "chefbot", "estimate"]


def _load(name):
    p = DATA / name
    return yaml.safe_load(p.read_text(encoding="utf-8")) if p.exists() else None


def bottle_id(name):
    import unicodedata
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower().replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def load_bottles():
    out = (_load("bottles.yaml") or {}).get("bottles") or []
    for b in out:
        b["id"] = bottle_id(str(b.get("name", "")))
    return out


def load_variations():
    return _load("variations.yaml") or []


def load_sources():
    return (_load("bottle_sources.yaml") or {}).get("sources") or []


def check_bottle(b):
    errs = []
    if not b.get("name") or not b.get("type"):
        return [f"{b.get('name') or 'a bottle'}: needs a name and a type"]
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", str(b["type"])):
        errs.append(f"{b['name']}: type {b['type']!r} should look like sweet-vermouth")
    scores = b.get("scores") or {}
    if not scores:
        errs.append(f"{b['name']}: no flavor scores")
    for k, v in scores.items():
        if k not in FLAVORS:
            errs.append(f"{b['name']}: unknown flavor {k!r} (use {', '.join(FLAVORS)})")
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 1 <= v <= 5:
            errs.append(f"{b['name']}: {k} must be 1 to 5, got {v!r}")
    if b.get("scored_by") not in SCORED_BY:
        errs.append(f"{b['name']}: scored_by must be one of {SCORED_BY}")
    src = b.get("source") or {}
    if b.get("scored_by") in ("source", "chefbot") and not (src.get("name") and src.get("url")):
        errs.append(f"{b['name']}: needs source name and url (or scored_by: estimate)")
    if src.get("url") and not re.match(r"https?://", str(src["url"])):
        errs.append(f"{b['name']}: source url must start with http")
    return errs


def check(recipes_by_slug):
    """Errors in the two files, given {slug: recipe}."""
    errs, bottles, seen = [], load_bottles(), {}
    for b in bottles:
        errs += [f"bottles.yaml: {e}" for e in check_bottle(b)]
        if b["id"] in seen:
            errs.append(f"bottles.yaml: {b.get('name')!r} is listed twice")
        seen[b["id"]] = b
    types = {b.get("type") for b in bottles}
    for v in load_variations():
        slug = v.get("recipe")
        where = f"variations.yaml: {slug}"
        r = recipes_by_slug.get(slug)
        if not r:
            errs.append(f"{where}: no such recipe")
            continue
        items = {i.get("item") for i in r.get("ingredients") or []}
        keys = [a.get("key") for a in v.get("axes") or []]
        for k in keys:
            if k not in FLAVORS:
                errs.append(f"{where}: unknown flavor {k!r}")
        ids = [s.get("id") for s in v.get("slots") or []]
        if not keys or not ids or len(ids) != len(set(ids)):
            errs.append(f"{where}: needs axes, and slots with different ids")
        for s in v.get("slots") or []:
            if s.get("item") not in items:
                errs.append(f"{where}: slot {s.get('id')!r} replaces {s.get('item')!r}, which is not an ingredient of the recipe")
            for t in s.get("types") or [None]:
                if t not in types:
                    errs.append(f"{where}: slot {s.get('id')!r}: no bottle of type {t!r}")
            if (seen.get(s.get("base")) or {}).get("type") not in (s.get("types") or []):
                errs.append(f"{where}: slot {s.get('id')!r}: base {s.get('base')!r} is not a bottle of its types")
            for kind, bid in (s.get("base_for") or {}).items():
                if (seen.get(bid) or {}).get("type") != kind:
                    errs.append(f"{where}: slot {s.get('id')!r}: base_for {bid!r} is not a {kind}")
            for b in bottles:
                if b.get("type") in (s.get("types") or []) and not set(keys) & set(b.get("scores") or {}):
                    errs.append(f"{where}: {b['name']} has no score for any of this drink's flavors")
        for n in v.get("named") or []:
            if n.get("slug") not in recipes_by_slug:
                errs.append(f"{where}: named variation {n.get('slug')!r} is not in the library")
    return errs


def page_data(recipes_by_slug):
    """What site/static/drinks.js needs."""
    drinks = []
    for v in load_variations():
        r = recipes_by_slug[v["recipe"]]
        slot_of = {s["item"]: s["id"] for s in v["slots"]}
        drinks.append({
            "slug": r["slug"], "title": r["title"], "axes": v["axes"], "slots": v["slots"],
            "named": [dict(n, title=recipes_by_slug[n["slug"]]["title"]) for n in v.get("named") or []],
            "ingredients": [{"measure": str(i["measure"]), "item": i["item"], "section": i["section_resolved"], "shop": i.get("shop", True),
                             "qty": i.get("qty"), "unit": i.get("unit"), "covers": i.get("covers"), "slot": slot_of.get(i["item"])} for i in r["ingredients"]],
        })
    keep = ("id", "name", "type", "scores", "scored_by", "source", "my_bar", "fresh", "buy", "section", "notes")
    return {"drinks": drinks, "bottles": [{k: b[k] for k in keep if b.get(k)} for b in load_bottles()]}

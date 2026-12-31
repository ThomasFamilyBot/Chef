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


def steps(body_md):
    """The directions as plain text, without the Notes: [{"h": heading, "s": [step, ...]}]. A paragraph counts as a step."""
    plain = lambda x: re.sub(r"[*`]", "", x).replace("->", "→").strip()
    out = []
    for line in body_md.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("**") and not line.startswith("- "):
            out.append({"h": plain(line), "s": []})
        elif re.match(r"(-|\d+\.) ", line):
            out or out.append({"h": "", "s": []})
            out[-1]["s"].append(plain(re.sub(r"^(-|\d+\.) ", "", line)))
        else:
            out.append({"h": "", "s": [plain(line)]})
    return [g for g in out if g["s"] and g["h"].lower() != "notes"]


def check_scaling(r):
    """(errors, warnings) for a drink's `scaling:`, which says how its directions change for more drinks (docs/DRINKS.md)."""
    if "drink" not in (r.get("tags") or []):
        return [], []
    sc = r.get("scaling")
    if sc is None:
        return [], ["a drink needs `scaling:` (docs/DRINKS.md, \"How many to make\")"]
    if not isinstance(sc, dict) or ("round" in sc) == ("amounts" in sc):
        return ["scaling: needs either round or amounts"], []
    if "round" in sc:
        return ([] if isinstance(sc["round"], int) and sc["round"] > 0 else ["scaling: round must be a whole number"]), []
    text = "\n".join([g["h"] + "\n" + "\n".join(g["s"]) for g in steps(r["body_md"])])
    return [f"scaling: {a!r} is not in the directions" for a in sc["amounts"] or [] if str(a) not in text], []


def recipe_data(r):
    """One drink for site/static/app.js: what it needs to scale it and to save it."""
    return {"slug": r["slug"], "title": r["title"], "servings": r.get("servings") or 1, "scaling": r.get("scaling") or {}, "steps": steps(r["body_md"]),
            "ingredients": [{"measure": str(i["measure"]), "item": i["item"], "prep": i.get("prep") or "", "group": i.get("group") or "", "shop": i.get("shop", True)}
                            for i in r["ingredients"]]}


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
    serve = b.get("serve")
    if serve is not None and not (isinstance(serve, dict) and {"measure", "qty", "unit"} <= set(serve) <= {"measure", "qty", "unit", "covers", "step"}):
        errs.append(f"{b['name']}: serve needs measure, qty and unit (covers and step are optional)")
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
            if s.get("step") and not any(s["step"].get("was", "?") in x for g in steps(r["body_md"]) for x in g["s"]):
                errs.append(f"{where}: slot {s.get('id')!r}: step.was is not in the recipe's directions")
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
            "slug": r["slug"], "title": r["title"], "axes": v["axes"], "slots": v["slots"], "recipe": recipe_data(r),
            "named": [dict(n, title=recipes_by_slug[n["slug"]]["title"]) for n in v.get("named") or []],
            "ingredients": [{"measure": str(i["measure"]), "item": i["item"], "section": i["section_resolved"], "shop": i.get("shop", True),
                             "qty": i.get("qty"), "unit": i.get("unit"), "covers": i.get("covers"), "slot": slot_of.get(i["item"])} for i in r["ingredients"]],
        })
    keep = ("id", "name", "type", "scores", "scored_by", "source", "my_bar", "fresh", "buy", "section", "notes", "serve")
    return {"drinks": drinks, "bottles": [{k: b[k] for k in keep if b.get(k)} for b in load_bottles()]}

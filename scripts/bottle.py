#!/usr/bin/env python3
"""Add bottles to data/bottles.yaml and keep My bar current (the bottle-intake skill says when and how).

  bottle.py list [--bar] [--type gin]
  bottle.py add --name "Monkey 47 Gin" --type gin --scores botanical=5,citrus=4,sweet=2,bitter=3,savory=2 \
                --by chefbot --source "K&L" --url https://... [--notes "47% abv"] [--bar]
  bottle.py have "Campari" ["Plymouth" ...]     we own it: put it in My bar
  bottle.py out "Campari" ["Plymouth" ...]      it ran out, or we never had it: take it out of My bar

`add` with a name that is already there updates that bottle. --by: source (the site's own scores), chefbot (worked out from
its written review) or estimate. Nothing is written if a value does not check out."""
import argparse, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chef_lib import DATA, yaml
from drinks_lib import load_bottles, bottle_id, check_bottle, FLAVORS, SCORED_BY

FILE = DATA / "bottles.yaml"


def save(bottles):
    old = FILE.read_text(encoding="utf-8") if FILE.exists() else ""
    head = "".join(l for l in old.splitlines(keepends=True) if l.startswith("#"))
    clean = [{k: v for k, v in b.items() if k != "id"} for b in bottles]
    FILE.write_text(head + yaml.safe_dump({"bottles": clean}, sort_keys=False, allow_unicode=True, width=140), encoding="utf-8")


def find(bottles, name):
    want = bottle_id(name)
    hit = [b for b in bottles if b["id"] == want] or [b for b in bottles if want and want in b["id"]]
    if len(hit) != 1:
        sys.exit(f"{name!r}: " + ("no such bottle; add it first" if not hit else "could be " + ", ".join(b["name"] for b in hit)))
    return hit[0]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("list"); p.add_argument("--bar", action="store_true"); p.add_argument("--type")
    p = sub.add_parser("add")
    p.add_argument("--name", required=True); p.add_argument("--type", required=True); p.add_argument("--scores", required=True)
    p.add_argument("--by", required=True, choices=SCORED_BY); p.add_argument("--source"); p.add_argument("--url")
    p.add_argument("--notes"); p.add_argument("--bar", action="store_true")
    for c in ("have", "out"):
        sub.add_parser(c).add_argument("names", nargs="+")
    a = ap.parse_args()
    bottles = load_bottles()

    if a.cmd == "list":
        for b in sorted(bottles, key=lambda b: (b["type"], b["name"])):
            if (not a.bar or b.get("my_bar")) and (not a.type or b["type"] == a.type):
                print(f"{'*' if b.get('my_bar') else ' '} {b['type']:16} {b['name']:40} " + " ".join(f"{k}={v}" for k, v in b["scores"].items()) + f"  [{b['scored_by']}]")
        return
    if a.cmd in ("have", "out"):
        for b in [find(bottles, n) for n in a.names]:
            b["my_bar"] = a.cmd == "have"
            print(f"{b['name']}: {'in' if b['my_bar'] else 'not in'} My bar")
        return save(bottles)

    try:
        scores = {k.strip(): int(v) for k, v in (x.split("=") for x in a.scores.split(","))}
    except ValueError:
        sys.exit(f"--scores looks like botanical=4,citrus=3 (flavors: {', '.join(FLAVORS)})")
    new = {"name": a.name.strip(), "type": a.type, "scores": scores, "scored_by": a.by}
    if a.source or a.url:
        new["source"] = {"name": a.source, "url": a.url}
    if a.notes:
        new["notes"] = a.notes
    errs = check_bottle(new)
    if errs:
        sys.exit("\n".join(errs))
    new["id"] = bottle_id(new["name"])
    old = next((b for b in bottles if b["id"] == new["id"]), None)
    new["my_bar"] = a.bar or bool(old and old.get("my_bar"))
    if old:
        bottles[bottles.index(old)] = new
    else:
        if a.type not in {b["type"] for b in bottles}:
            print(f"note: {a.type!r} is a new type; no drink in data/variations.yaml uses it yet")
        bottles.append(new)
    save(bottles)
    print(f"{'updated' if old else 'added'} {new['name']} ({new['type']}){', in My bar' if new['my_bar'] else ''}")


if __name__ == "__main__":
    main()

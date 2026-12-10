#!/usr/bin/env python3
"""Add items to a person's shared shopping list (the Google Sheet behind lists_api).

Usage:
  python3 scripts/list_add.py --list Ahin "Produce:Yellow Onion" "Household:Aleve" ["Produce:2 each:Lemon"]
  python3 scripts/list_add.py --list Ahin --show

Each item is SECTION:ITEM or SECTION:AMOUNT:ITEM. SECTION must be a name from data/store_sections.yaml.
Items are added as custom rows; everything already on the list (recipes, checkmarks) is kept.
Needs script.google.com and script.googleusercontent.com in the session's allowed domains.
"""
import argparse, json, sys, time, urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent


def api():
    url = yaml.safe_load((ROOT / "data/site.yaml").read_text()).get("lists_api")
    if not url:
        sys.exit("lists_api is not set in data/site.yaml")
    return url


def get(url, name):
    with urllib.request.urlopen(f"{url}?list={urllib.request.quote(name)}&_={int(time.time()*1000)}") as r:
        return json.load(r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", required=True)
    ap.add_argument("--show", action="store_true")
    ap.add_argument("items", nargs="*")
    a = ap.parse_args()
    sections = {s["name"] for s in yaml.safe_load((ROOT / "data/store_sections.yaml").read_text())["sections"]}
    url = api()
    cur = get(url, a.list)
    state = cur.get("state") or {"sel": {"r": {}, "t": [], "m": []}, "custom": [], "checked": {}}
    if a.show or not a.items:
        print(json.dumps(state.get("custom", []), indent=1))
        return
    now = int(time.time() * 1000)
    for i, spec in enumerate(a.items):
        parts = spec.split(":")
        if len(parts) not in (2, 3) or parts[0] not in sections:
            sys.exit(f"bad item '{spec}': use SECTION:ITEM or SECTION:AMOUNT:ITEM; sections: {sorted(sections)}")
        sec, amount, item = (parts[0], "", parts[1]) if len(parts) == 2 else parts
        state.setdefault("custom", []).append({"id": f"c{now}_{i}", "section": sec, "amount": amount, "item": item})
    body = json.dumps({"list": a.list, "updated": max(now, int(cur.get("updated") or 0) + 1), "state": state}).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "text/plain;charset=utf-8"})
    with urllib.request.urlopen(req) as r:
        res = json.load(r)
    if not res.get("ok") or res.get("stale"):
        sys.exit(f"not saved: {res}")
    names = [c["item"] for c in get(url, a.list)["state"]["custom"]]
    print(f"{a.list}'s list now has custom items: {', '.join(names)}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""The "Make ahead?" questions people asked on the site (docs/DRINKS.md, "Make ahead?").

    make_ahead.py take             the drinks waiting for an answer (at most 3), marked as started, so the Ask page says so
    make_ahead.py start <slug>     mark one drink as started (when the question came in a conversation)
    make_ahead.py list             what is waiting; changes nothing

The questions are in the row "Make ahead" of the shared lists sheet (`lists_api` in data/site.yaml). Anyone with
the site's address can write there, so nothing in it is trusted: only names of our own drinks that have no
answer yet come out of here. An answered drink leaves the row on the next run.
"""
import json, sys, time, pathlib, urllib.parse, urllib.request
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chef_lib import load_all, load_answers, load_sections, load_site

ROW, MAX, AGAIN_MS = "Make ahead", 3, 45 * 60 * 1000      # a drink started longer ago than this may be taken again


def call(api, body=None):
    url = api if body else f"{api}?{urllib.parse.urlencode({'list': ROW, '_': int(time.time())})}"
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None, headers={"Content-Type": "text/plain"})
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.loads(r.read())
    if not out.get("ok"):
        sys.exit(f"the lists sheet said: {out}")
    return out


def waiting(asked, askable, now):
    """Drinks of ours that were asked about and are not being worked on, oldest question first."""
    ms = lambda x: x if isinstance(x, (int, float)) and not isinstance(x, bool) else 0
    ok = [(ms(q.get("t")), s) for s, q in asked.items() if s in askable and isinstance(q, dict) and now - ms(q.get("started")) > AGAIN_MS]
    return [s for _, s in sorted(ok)]


def main(argv):
    cmd = argv[0] if argv else ""
    if cmd not in ("take", "start", "list") or (cmd == "start") != (len(argv) == 2):
        sys.exit(__doc__)
    recipes = {r["slug"]: r for r in load_all(load_sections())}
    answered = {a.get("make_ahead"): a["slug"] for a in load_answers(set(recipes))[0]}
    askable = {s for s, r in recipes.items() if "drink" in (r.get("tags") or []) and "make-ahead-drinks" not in r["tags"] and s not in answered}
    if cmd == "start" and argv[1] not in askable:
        sys.exit(f"{argv[1]}: " + (f"already answered in answers/{answered[argv[1]]}.md" if argv[1] in answered else "not a drink that needs an answer"))
    api = (load_site() or {}).get("lists_api")
    if not api:
        sys.exit("lists_api is not set in data/site.yaml, so there is no shared list of questions")
    for _ in range(3):
        got = call(api)
        asked = (got.get("state") or {}).get("asked") or {}
        now = int(time.time() * 1000)
        mine = [argv[1]] if cmd == "start" else waiting(asked, askable, now)[:MAX]
        if cmd != "list":
            keep = {s: q for s, q in asked.items() if s in askable and isinstance(q, dict)}      # drops answered ones and anything that is not a drink
            for s in mine:
                keep[s] = {"t": (keep.get(s) or {}).get("t") or now, "started": now}
            if keep != asked and call(api, {"list": ROW, "updated": max(now, (got.get("updated") or 0) + 1), "state": {"asked": keep}}).get("stale"):
                continue                                                                        # someone asked in between: read again
        print("\n".join(f"{s}\t{recipes[s]['title']}" for s in mine) or "Nothing waiting.")
        return
    sys.exit("the lists sheet kept changing; try again")


if __name__ == "__main__":
    main(sys.argv[1:])

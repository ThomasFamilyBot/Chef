#!/usr/bin/env python3
"""Talk to the ChefBot Inbox web app (docs/inbox-apps-script.gs; setup in docs/INBOX_API.md).

    inbox.py --setup [--address A]     one time: give the web app its secret, the submission address,
                                       the household name and the summary address (from data/site.yaml)
    inbox.py config [--address A]      send those settings again (e.g. a new address)
    inbox.py status                    counts per label, whether the start URL is set, the last start
    inbox.py take                      take every thread waiting in ChefBot/Todo; each is saved under
                                       .inbox/<thread>/ (thread.json, messages, attachments) and listed
    inbox.py reply <thread> --state waiting|done --body-file F [--slug S]
                                       email the sender in that thread (waiting = ChefBot asked a question)
    inbox.py release <thread>          put a thread back in ChefBot/Todo (try again on the next run)
    inbox.py skip <thread>             done, no reply (spam, not a recipe)
    inbox.py notify --subject S --body-file F    email the household summary address

The web-app URL is `inbox_api` in data/site.yaml. The secret lives in ~/.config/chefbot/inbox_secret,
never in the repo. .inbox/ is git-ignored. HEIC photos are converted to JPG with `sips` when it exists.
"""
import sys, json, base64, secrets, argparse, pathlib, re, shutil, subprocess, urllib.request
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import yaml
from chef_lib import ROOT, DATA

SECRET = pathlib.Path.home() / ".config" / "chefbot" / "inbox_secret"
WORK = ROOT / ".inbox"


def site():
    return yaml.safe_load((DATA / "site.yaml").read_text(encoding="utf-8")) or {}


def call(payload):
    api = site().get("inbox_api")
    if not api:
        sys.exit("inbox_api is not set in data/site.yaml (see docs/INBOX_API.md)")
    if payload.get("action") != "claim":
        if not SECRET.exists():
            sys.exit(f"no secret at {SECRET}: run inbox.py --setup first")
        payload["secret"] = SECRET.read_text().strip()
    req = urllib.request.Request(api, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:   # Apps Script answers with a redirect; urllib follows it
        body = r.read().decode("utf-8", "replace")
    try:
        out = json.loads(body)
    except ValueError:
        sys.exit("not JSON (is the web app deployed for Anyone, and authorized?): " + body[:200])
    if not out.get("ok"):
        sys.exit("web app said: " + json.dumps(out))
    return out


def settings(args):
    s = site()
    return {"address": args.address or s.get("submission_email") or "",
            "family": s.get("household") or "", "summary": s.get("summary_email") or s.get("google_account") or ""}


def safe(name):
    return re.sub(r"[^\w.\- ]+", "_", name or "file").strip()[:80] or "file"


def save_thread(t):
    d = WORK / t["id"]
    d.mkdir(parents=True, exist_ok=True)
    listing = []
    for i, m in enumerate(t["messages"], 1):
        (d / f"message-{i}.txt").write_text(
            f"From: {m['from']}\nDate: {m['date']}\nChefBot wrote this: {'yes' if m['chefbot'] else 'no'}\n\n{m['text']}",
            encoding="utf-8")
        files = []
        for a in m.pop("attachments"):
            if "data" not in a:
                files.append({"name": a["name"], "skipped": a.get("skipped", "")})
                continue
            f = d / f"{i}-{safe(a['name'])}"
            f.write_bytes(base64.b64decode(a.pop("data")))
            if f.suffix.lower() in (".heic", ".heif") and shutil.which("sips"):
                jpg = f.with_suffix(".jpg")
                subprocess.run(["sips", "-s", "format", "jpeg", str(f), "--out", str(jpg)], capture_output=True)
                if jpg.exists():
                    f = jpg
            files.append({"name": a["name"], "file": str(f.relative_to(ROOT))})
        m.pop("text")
        m["text_file"] = str((d / f"message-{i}.txt").relative_to(ROOT))
        m["attachments"] = files
        listing.append(m)
    t["messages"] = listing
    (d / "thread.json").write_text(json.dumps(t, indent=2), encoding="utf-8")
    return t


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--setup", action="store_true")
    ap.add_argument("cmd", nargs="?", choices=["config", "status", "take", "reply", "release", "skip", "notify"])
    ap.add_argument("thread", nargs="?")
    ap.add_argument("--address")
    ap.add_argument("--state", choices=["waiting", "done"])
    ap.add_argument("--body-file")
    ap.add_argument("--slug")
    ap.add_argument("--subject")
    a = ap.parse_args()

    if a.setup:
        if SECRET.exists():
            sys.exit(f"{SECRET} already exists; the web app was set up before. Use `config` to change settings.")
        s = settings(a)
        if not s["address"]:
            sys.exit("give --address (submission_email is empty in data/site.yaml)")
        secret = secrets.token_urlsafe(40)
        out = call({"action": "claim", "secret": secret, **s})
        SECRET.parent.mkdir(parents=True, exist_ok=True)
        SECRET.write_text(secret)
        SECRET.chmod(0o600)
        print(json.dumps(out, indent=2))
        return
    if a.cmd == "config":
        print(json.dumps(call({"action": "config", **settings(a)}), indent=2))
    elif a.cmd == "status":
        print(json.dumps(call({"action": "status"}), indent=2))
    elif a.cmd == "take":
        taken = []
        while True:
            got = call({"action": "take", "max": 1})["threads"]
            if not got:
                break
            taken += [save_thread(t) for t in got]
        print(json.dumps(taken, indent=2) if taken else "Nothing waiting.")
    elif a.cmd in ("reply", "release", "skip"):
        if not a.thread:
            sys.exit("which thread?")
        p = {"action": a.cmd, "thread": a.thread}
        if a.cmd == "reply":
            if not (a.state and a.body_file):
                sys.exit("reply needs --state and --body-file")
            p.update(state=a.state, body=pathlib.Path(a.body_file).read_text(encoding="utf-8"), slug=a.slug or "")
        print(json.dumps(call(p)))
    elif a.cmd == "notify":
        if not (a.subject and a.body_file):
            sys.exit("notify needs --subject and --body-file")
        print(json.dumps(call({"action": "notify", "subject": a.subject,
                               "body": pathlib.Path(a.body_file).read_text(encoding="utf-8")})))
    else:
        ap.print_help()


if __name__ == "__main__":
    main()

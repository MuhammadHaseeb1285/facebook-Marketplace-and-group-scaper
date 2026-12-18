"""Watchtower: one local control room for the Marketplace watcher and the Group scraper.

Standard library only. It runs the projects in projects/ and never edits their code.
"""

import codecs
import csv
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

HOME = Path(__file__).resolve().parent
WEB = HOME / "web"
PROJECTS = {"market": HOME / "projects" / "MarketPlace-Scraper", "group": HOME / "projects" / "faceBook-Group-Scraper-"}
LOGS = HOME / "logs"
BACKUPS = HOME / "backups"
HISTORY = LOGS / "history.json"
TOKEN = secrets.token_urlsafe(24)
PORT = int(os.environ.get("WATCHTOWER_PORT", "8766"))

# (name, type, is secret, default)
SETTINGS = {
    "market": [("FB_EMAIL", "text", False, ""), ("FB_PASSWORD", "text", True, ""), ("TELEGRAM_BOT_TOKEN", "text", True, ""),
               ("TELEGRAM_CHAT_ID", "text", False, ""), ("MARKETPLACE_URL", "text", False, ""), ("PROXY_LIST", "text", True, ""),
               ("HEADLESS", "bool", False, "false"), ("SEND_PHOTOS", "bool", False, "1"), ("FAST_MODE", "bool", False, "1"),
               ("DELAY_BETWEEN_ITEMS", "number", False, "3.0"), ("LOGIN_GRACE_SECONDS", "number", False, "120")],
    "group": [("FB_EMAIL", "text", False, ""), ("FB_PASSWORD", "text", True, ""), ("SESSION_FILE", "text", False, "output/session.json"),
              ("OUTPUT_DIR", "text", False, "output"), ("SCROLL_PAUSE_SEC", "number", False, "3")],
}

SCRIPTS = {
    "watch": {"project": "market", "file": "main.py", "safety": "live",
              "note": "Signs in to Facebook and sends new listings to your Telegram chat. Runs until you stop it. It has no dry run."},
    "poster": {"project": "market", "file": "render_poster.py", "safety": "read",
               "note": "Draws poster.html to poster.png on this computer. The old picture is backed up first."},
    "wizard": {"project": "group", "file": "main.py", "safety": "account",
               "note": "The guided menu: log in once, then pick a mode. Answer its questions in the console."},
    "group": {"project": "group", "file": "main.py", "safety": "account",
              "note": "Reads a group with your saved Facebook session and saves posts here. Runs until you stop it."},
    "comments": {"project": "group", "file": "main.py", "safety": "account",
                 "note": "Reads all comments and replies of one post. Asks in the console whether to show the browser."},
    "single": {"project": "group", "file": "main.py", "safety": "account",
               "note": "Reads one post. Asks in the console about media and the browser."},
    "rehearsal": {"project": None, "file": "rehearsal.py", "safety": "read", "note": "A harmless stand-in. No network, no files."},
}

runs = {}
lock = threading.Lock()


# ── settings ────────────────────────────────────────────────────────────────
def read_env(project):
    values = {}
    path = PROJECTS[project] / ".env"
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            match = re.match(r"\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$", line)
            if not match:
                continue
            name, value = match.group(1), match.group(2).strip()
            if value[:1] == "'" and value.endswith("'") and len(value) > 1:
                value = re.sub(r"\\([\\'])", r"\1", value[1:-1])
            elif value[:1] == '"' and value.endswith('"') and len(value) > 1:
                value = re.sub(r'\\([\\"])', r"\1", value[1:-1])
            else:
                value = re.split(r"\s+#", value)[0]
            values[name] = value
    return values


def settings_view():
    """Secrets are reported as set or not set, never sent to the page."""
    view = {}
    for project, fields in SETTINGS.items():
        values = read_env(project)
        view[project] = []
        for name, kind, secret, default in fields:
            value = values.get(name, default)
            if kind == "bool":
                value = value.lower() in ("1", "true", "yes", "on")
            view[project].append({"name": name, "type": kind, "secret": secret, "set": bool(values.get(name)),
                                  "value": "" if secret else value})
    return view


def backup(path):
    if path.exists():
        BACKUPS.mkdir(exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        shutil.copy2(path, BACKUPS / f"{stamp}-{path.parent.name}-{path.name.lstrip('.')}")


def save_settings(project, new):
    if project not in SETTINGS:
        raise ValueError("Unknown project.")
    path = PROJECTS[project] / ".env"
    changes = {}
    for name, kind, secret, _ in SETTINGS[project]:
        if name not in new:
            continue
        if kind == "bool":
            changes[name] = "true" if new[name] else "false"
            continue
        value = str(new[name]).strip()
        if "\n" in value or "\r" in value:
            raise ValueError(f"{name} must be one line.")
        if secret and not value:  # a blank secret keeps the old one
            continue
        if kind == "number" and value:
            float(value)
        changes[name] = value
    lines = path.read_text(encoding="utf-8-sig").splitlines() if path.exists() else []
    for name, value in changes.items():
        quoted = "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"
        entry = f"{name}={quoted if value else ''}"
        index = next((i for i, line in enumerate(lines) if re.match(rf"\s*(?:export\s+)?{name}\s*=", line)), None)
        if index is None:
            lines.append(entry)
        else:
            lines[index] = entry
    backup(path)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


# ── data ────────────────────────────────────────────────────────────────────
def output_dir():
    return PROJECTS["group"] / (read_env("group").get("OUTPUT_DIR") or "output")


def session_file():
    return PROJECTS["group"] / (read_env("group").get("SESSION_FILE") or "output/session.json")


def load_json(path, fallback):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return fallback


def committed_or_modified(repo, name):
    """A fresh clone resets file times, so an unchanged file is dated by its commit."""
    path = repo / name
    try:
        clean = subprocess.run(["git", "-C", str(repo), "status", "--porcelain", "--", name], capture_output=True, text=True, timeout=10)
        if clean.returncode == 0 and not clean.stdout.strip():
            when = subprocess.run(["git", "-C", str(repo), "log", "-1", "--format=%ct", "--", name], capture_output=True, text=True, timeout=10)
            if when.stdout.strip():
                return int(when.stdout.strip())
    except (OSError, subprocess.SubprocessError):
        pass
    return path.stat().st_mtime


def figures():
    market = PROJECTS["market"]
    seen = load_json(market / "seen_items.json", {})
    seen = seen.get("seen_ids", []) if isinstance(seen, dict) else seen
    data = {"seen": len(seen), "seen_at": committed_or_modified(market, "seen_items.json") if (market / "seen_items.json").exists() else None,
            "posts": 0, "comments": 0, "media": 0, "groups": 0, "scraped_at": None, "days": {}, "recent": []}
    out = output_dir()
    posts = []
    for path in out.glob("*/posts.json"):
        rows = load_json(path, [])
        if isinstance(rows, list) and rows:
            data["groups"] += 1
            posts += [r for r in rows if isinstance(r, dict)]
            data["scraped_at"] = max(data["scraped_at"] or 0, path.stat().st_mtime)
    for post in posts:
        data["posts"] += 1
        data["comments"] += len(post.get("comments_data") or [])
        data["media"] += len(post.get("media_local_paths") or [])
        day = str(post.get("scraped_at") or "")[:10]
        if day:
            data["days"][day] = data["days"].get(day, 0) + 1
    for path in (out / "comments").glob("*.json"):
        data["comments"] += len(load_json(path, []))
    data["recent"] = [{"author": str(p.get("author_name") or "Unknown"), "text": str(p.get("text") or "")[:70]}
                      for p in sorted(posts, key=lambda p: str(p.get("scraped_at")), reverse=True)[:12]]
    return data


def editable_files():
    """label -> path. Only data files; code and secrets are not listed."""
    files = {}
    if (PROJECTS["market"] / "seen_items.json").exists():
        files["marketplace/seen_items.json"] = PROJECTS["market"] / "seen_items.json"
    out = output_dir()
    for path in sorted(out.glob("*/posts.csv")):
        files[f"groups/{path.parent.name}/posts.csv"] = path
    return files


# ── runs ────────────────────────────────────────────────────────────────────
def facebook_url(value, what):
    url = str(value or "").strip()
    if not re.match(r"https://([a-z]+\.)?facebook\.com/\S+$", url):
        raise ValueError(f"Enter the {what} link. It must start with https://www.facebook.com/")
    return url


def build_command(name, options):
    script = SCRIPTS[name]
    folder = PROJECTS.get(script["project"], HOME)
    command = [sys.executable, "-u", str(folder / script["file"])]
    if name in ("group", "comments", "single"):
        if not session_file().exists():
            raise ValueError("No saved Facebook session yet. Run the guided menu first and log in.")
        command += ["--mode", name, "--session", str(session_file())]
    if name == "group":
        command += ["--group", facebook_url(options.get("group_url"), "group")]
        command.append("--visible" if options.get("visible") else "--headless")
        if not options.get("download", True):
            command.append("--no-download")
        pause = str(options.get("pause") or "").strip()
        if pause:
            if not 1 <= float(pause) <= 120:
                raise ValueError("Scroll pause must be from 1 to 120 seconds.")
            command += ["--pause", pause]
    if name in ("comments", "single"):
        command += ["--post-url", facebook_url(options.get("post_url"), "post")]
    return command, folder


def secret_values():
    found = set()
    for project, fields in SETTINGS.items():
        values = read_env(project)
        for name, _, secret, _ in fields:
            if (secret or name == "FB_EMAIL") and len(values.get(name, "")) >= 5:
                found.add(values[name])
    return found


def start_run(name, options, confirm):
    if name not in SCRIPTS:
        raise ValueError("Unknown script.")
    if SCRIPTS[name]["safety"] == "live" and confirm != "LIVE":
        raise ValueError("Type LIVE to confirm a live run.")
    with lock:
        if any(r["script"] == name and r["code"] is None for r in runs.values()):
            raise ValueError("That script is already running.")
    command, folder = build_command(name, options)
    if name == "poster":
        backup(PROJECTS["market"] / "poster.png")
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
    process = subprocess.Popen(command, cwd=folder, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    run = {"id": secrets.token_hex(6), "script": name, "process": process, "output": "", "hide": secret_values(),
           "started": time.time(), "code": None, "stopped": False}
    with lock:
        runs[run["id"]] = run
    threading.Thread(target=pump, args=(run,), daemon=True).start()
    return run["id"]


def pump(run):
    decode = codecs.getincrementaldecoder("utf-8")("replace").decode
    while True:
        chunk = run["process"].stdout.read1(4096)
        if not chunk:
            break
        with lock:
            text = run["output"] + decode(chunk).replace("\r\n", "\n")
            for value in run["hide"]:  # same length, so the page's read position stays right
                text = text.replace(value, "•" * len(value))
            run["output"] = text
    code = run["process"].wait()
    with lock:
        run["code"] = code
        LOGS.mkdir(exist_ok=True)
        stamp = datetime.fromtimestamp(run["started"]).strftime("%Y%m%d-%H%M%S")
        (LOGS / f"{stamp}-{run['script']}-{run['id']}.log").write_text(run["output"], encoding="utf-8")
        history = load_json(HISTORY, []) + [{"script": run["script"], "started": run["started"], "ended": time.time(),
                                             "code": code, "stopped": run["stopped"], "sent": run["output"].count("✅ Sent.")}]
        HISTORY.write_text(json.dumps(history[-300:]), encoding="utf-8")


def stop_run(run):
    if run["process"].poll() is not None:
        return
    run["stopped"] = True
    if os.name == "nt":  # also ends the browser the script started
        subprocess.run(["taskkill", "/PID", str(run["process"].pid), "/T", "/F"], capture_output=True)
    else:
        run["process"].kill()


def status():
    market, group = read_env("market"), read_env("group")
    checks = [  # name, ok
        ["Marketplace sign-in", bool(market.get("FB_EMAIL") and market.get("FB_PASSWORD"))],
        ["Telegram bot and chat", bool(market.get("TELEGRAM_BOT_TOKEN") and market.get("TELEGRAM_CHAT_ID"))],
        ["Marketplace search link", bool(market.get("MARKETPLACE_URL"))],
        ["Group scraper sign-in", bool(group.get("FB_EMAIL") and group.get("FB_PASSWORD"))],
        ["Saved Facebook session", session_file().exists()],
    ]
    with lock:
        live = [{"id": r["id"], "script": r["script"], "code": r["code"]} for r in runs.values()]
    return {"figures": figures(), "checks": checks, "history": load_json(HISTORY, [])[::-1], "runs": live,
            "scripts": {k: {"safety": v["safety"], "note": v["note"], "file": v["file"]} for k, v in SCRIPTS.items()},
            "files": list(editable_files()), "settings": settings_view()}


# ── web ─────────────────────────────────────────────────────────────────────
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, code, body, kind="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        # The Host check blocks DNS rebinding; the token blocks other pages and programs
        if self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
            self.reply(403, {"error": "Wrong host."})
        elif self.path.startswith("/api/") and not secrets.compare_digest(self.headers.get("X-Token", "").encode(), TOKEN.encode()):
            self.reply(401, {"error": "Missing or wrong access token. Open the link printed by start.bat."})
        else:
            return True
        return False

    def do_GET(self):
        if not self.allowed():
            return
        path, _, query = self.path.partition("?")
        static = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
                  "/app.js": ("app.js", "text/javascript"), "/world.js": ("world.js", "text/javascript")}
        try:
            if path in static:
                name, kind = static[path]
                self.reply(200, (WEB / name).read_bytes(), kind)
            elif path == "/api/status":
                self.reply(200, status())
            elif path == "/api/file":
                name = parse_qs(query).get("name", [""])[0]
                target = editable_files().get(name)
                if not target:
                    raise ValueError("That file cannot be opened here.")
                text = target.read_text(encoding="utf-8-sig")
                csv.field_size_limit(10_000_000)
                rows = list(csv.reader(text.splitlines(keepends=True))) if name.endswith(".csv") else None
                self.reply(200, {"name": name, "text": text, "rows": rows})
            elif path.startswith("/api/run/"):
                run = runs.get(path.rsplit("/", 1)[1])
                if not run:
                    return self.reply(404, {"error": "No such run."})
                start = int(query.partition("=")[2] or 0)
                with lock:
                    self.reply(200, {"text": run["output"][start:], "next": len(run["output"]), "code": run["code"], "stopped": run["stopped"]})
            else:
                self.reply(404, {"error": "Not found."})
        except (ValueError, OSError, csv.Error) as error:
            self.reply(400, {"error": str(error)})

    def do_POST(self):
        if not self.allowed():
            return
        try:
            body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 20_000_000)) or b"{}")
            if self.path == "/api/run":
                return self.reply(200, {"id": start_run(body.get("script"), body.get("options", {}), body.get("confirm"))})
            if self.path == "/api/settings":
                save_settings(body.get("project"), body.get("values", {}))
                return self.reply(200, {"ok": True})
            if self.path == "/api/file":
                target = editable_files().get(body.get("name"))
                if not target:
                    raise ValueError("That file cannot be edited here.")
                if target.suffix == ".json":
                    json.loads(body.get("text", ""))  # refuse to save a broken file
                backup(target)
                target.write_text(body.get("text", ""), encoding="utf-8-sig" if target.suffix == ".csv" else "utf-8", newline="")
                return self.reply(200, {"ok": True})
            _, _, _, run_id, action = (self.path.split("/") + [""] * 5)[:5]
            run = runs.get(run_id)
            if not run:
                return self.reply(404, {"error": "No such run."})
            if action == "input":
                if run["process"].poll() is not None:
                    raise ValueError("That run has finished.")
                text = str(body.get("text", ""))
                run["process"].stdin.write((text + "\n").encode())
                run["process"].stdin.flush()
                with lock:
                    run["output"] += f"› {text}\n"
            elif action == "stop":
                stop_run(run)
            else:
                return self.reply(404, {"error": "Not found."})
            self.reply(200, {"ok": True})
        except (ValueError, TypeError, AttributeError, OSError) as error:
            self.reply(400, {"error": str(error)})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    link = f"http://127.0.0.1:{PORT}/#{TOKEN}"
    print(f"Watchtower is running. Open:\n  {link}\nClose this window to stop it.", flush=True)
    if not os.environ.get("WATCHTOWER_NO_BROWSER"):
        webbrowser.open(link)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        for run in list(runs.values()):
            stop_run(run)


if __name__ == "__main__":
    main()

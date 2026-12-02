"""Lay out converted D446 maps with the app's own auto layout and export them with coordinates.

usage: python3 d446_layout.py <dist/index.html> <raw dir> <out dir> [file-substring ...]
"""
import sys, json, pathlib
from playwright.sync_api import sync_playwright

html = pathlib.Path(sys.argv[1]).resolve().as_uri()
raw, out = pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])
only = sys.argv[4:]
files = sorted(p for p in raw.rglob("*.json") if not only or any(o in str(p) for o in only))
problems = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for f in files:
        doc = json.loads(f.read_text())
        title = doc["space"]["title"]
        ctx = b.new_context(viewport={"width": 1600, "height": 950}, accept_downloads=True)
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(html); pg.wait_for_timeout(250)
        pg.click(".wb-activity-btn[title='Knowledge Spaces']")
        with pg.expect_file_chooser() as fc:
            pg.click(".wb-sidebar-actions button[title='Import from JSON…']")
        fc.value.set_files(str(f)); pg.wait_for_timeout(700)
        log = pg.locator(".wb-panel").inner_text() if pg.locator(".wb-panel").count() else ""
        row = pg.locator(".ks-space-row", has_text=title).first; row.hover()
        with pg.expect_download() as dl:
            row.locator("button[title='Export to JSON']").click()
        dst = out / f.relative_to(raw); dst.parent.mkdir(parents=True, exist_ok=True)
        dl.value.save_as(dst)
        got = json.loads(dst.read_text())["space"]
        src = doc["space"]
        ok = (len(got["items"]) == len(src["items"]) and len(got["edges"]) == len(src["edges"])
              and got["sequence"] == src["sequence"] and all("x" in i for i in got["items"]))
        warn = [l for l in log.split("\n") if "skipp" in l.lower() or "loop" in l.lower() or "redundant" in l.lower()]
        if not ok or errs or warn: problems.append((str(f.relative_to(raw)), ok, errs, warn[:3]))
        print(("ok  " if ok and not errs else "FAIL"), f.relative_to(raw), len(got["items"]), "concepts")
        ctx.close()
    b.close()
print("problems:", problems)

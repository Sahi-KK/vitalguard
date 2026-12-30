#!/usr/bin/env python3
"""
VitalGuard MV3 Extension — Live Playwright Chromium E2E Verification
Uses /opt/ms-playwright/chromium-1255/chrome-linux64/chrome with real unpacked MV3 load.

Tests:
  1. Unpacked extension loads cleanly in Chromium 1255; SW boots; zero console/page errors.
  2. Popup UI (real extension page): IST anchor status, +250ml water, 30m Quiet Mode,
     60s Reset breathing panel, Daylight & Dim screenshots.
  3. Options UI (real extension page): anchors save, custom domain rule add,
     real PBKDF2-SHA256 (210k iter) E2EE vault create -> reload confirms locked (RAM-only key),
     wrong passphrase rejected, right passphrase unlocks, screenshot.
  4. Content script guard.js on hostile !important CSS mock Swiggy/Zomato/IG/YT pages (127.0.0.1):
     - Closed Shadow DOM (host.shadowRoot === null)
     - Hostile CSS immunity verified via CDP computed style + visual screenshot
     - Integrity observer re-attaches removed overlay root
     - Visibility-aware countdown pauses when document.visibilityState === 'hidden'
     - Escape warns and does NOT dismiss pause overlay
     - Bypass button disabled before 0s; enables after real visible countdown -> Recovery Fix card
     - Primary button ('Close this tab & recover') fires CLOSE_THIS_TAB
     - 20-20-20 dimmer renders & snoozes cleanly on Escape
"""

import functools
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

EXT_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = EXT_DIR.parent
CHROMIUM_PATH = "/opt/ms-playwright/chromium-1255/chrome-linux64/chrome"
SCREENSHOT_DIR = Path("/home/antigravity/.agents/teamwork/teamwork_preview_worker_m3/screenshots")

HOSTILE_HTML = """<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>{title}</title>
  <style>
    * {{
      all: unset !important;
      font-family: "Comic Sans MS", cursive !important;
      font-size: 5px !important;
      color: magenta !important;
      background: #00ffff !important;
      border: 6px solid red !important;
    }}
    body {{
      display: block !important;
      margin: 0 !important;
      padding: 20px !important;
      background: #ff00ff !important;
      color: #000 !important;
      font-size: 16px !important;
    }}
    .mock-feed {{
      display: block !important;
      padding: 20px !important;
      background: #fff !important;
      color: #111 !important;
      font-size: 18px !important;
    }}
  </style>
</head>
<body>
  <div class="mock-feed">
    <h1>{title}</h1>
    <p>Hostile CSS test page serving mock {title} content.</p>
  </div>
</body>
</html>
"""


class QuietHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        titles = {
            "/swiggy": "Mock Swiggy Late-Night Delivery",
            "/zomato": "Mock Zomato Checkout",
            "/ig-reels": "Mock Instagram Reels",
            "/yt-shorts": "Mock YouTube Shorts",
            "/yt-watch": "Mock YouTube Lecture",
        }
        title = titles.get(self.path, "Mock Page")
        body = HOSTILE_HTML.format(title=title).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        pass


def start_mock_server():
    server = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def get_real_engine_payloads():
    """Calls real extensionEngine.js via Node to produce authentic pause payloads."""
    js = r"""
import { createDefaultRulesPayload } from './mac-extension/src/vendor/lib/index.mjs';
import { createCustomDomainRule, evaluateTabUrl } from './mac-extension/src/core/extensionEngine.js';
const rules = createDefaultRulesPayload(Date.parse('2026-12-29T16:30:00Z')); // 10:00 PM IST
const swiggy = evaluateTabUrl({
  urlString: 'https://www.swiggy.com/checkout',
  nowMs: Date.parse('2026-12-29T16:30:00Z'),
  rules
});
const fastRule = createCustomDomainRule({
  title: 'Test Short Pause',
  domain: 'zomato.com',
  pillar: 'eating_snacking',
  pauseSeconds: 2,
  nowMs: Date.parse('2026-12-29T16:30:00Z')
});
const zomatoFast = evaluateTabUrl({
  urlString: 'https://www.zomato.com/checkout',
  nowMs: Date.parse('2026-12-29T16:30:00Z'),
  rules: { ...rules, customRules: [fastRule] }
});
const ytShorts = evaluateTabUrl({
  urlString: 'https://www.youtube.com/shorts/demo',
  nowMs: Date.parse('2026-12-29T08:30:00Z'),
  rules
});
console.log(JSON.stringify({
  swiggy: swiggy.overlayPayload,
  zomatoFast: {
    ...zomatoFast.overlayPayload,
    swaps: swiggy.overlayPayload.swaps,
    recoveryFix: swiggy.overlayPayload.recoveryFix
  },
  ytShorts: ytShorts.overlayPayload
}));
"""
    res = subprocess.run(
        ["node", "--input-type=module", "-e", js],
        cwd=str(REPO_ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(res.stdout)


def cdp_find_shadow_text(cdp, node_id, attr_name=None, attr_val=None, tag_name=None):
    """Finds a node inside the closed Shadow DOM using CDP (pierce=True)."""
    doc = cdp.send("DOM.getDocument", {"depth": -1, "pierce": True})

    def walk(node):
        attrs = node.get("attributes", [])
        attr_map = {attrs[i]: attrs[i + 1] for i in range(0, len(attrs) - 1, 2)}
        if (
            (attr_name is None or attr_map.get(attr_name) == attr_val)
            and (tag_name is None or node.get("localName") == tag_name)
        ):
            return node
        for child in node.get("children", []):
            found = walk(child)
            if found:
                return found
        for sr in node.get("shadowRoots", []):
            found = walk(sr)
            if found:
                return found
        return None

    return walk(doc["root"])


def cdp_get_inner_text(cdp, node):
    parts = []

    def walk(n):
        if n.get("nodeType") == 3:
            parts.append(n.get("nodeValue", ""))
        for ch in n.get("children", []):
            walk(ch)

    walk(node)
    return "".join(parts).strip()


def cdp_get_computed_style(cdp, node_id):
    res = cdp.send("CSS.getComputedStyleForNode", {"nodeId": node_id})
    return {item["name"]: item["value"] for item in res.get("computedStyle", [])}


def main():
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    server, port = start_mock_server()
    payloads = get_real_engine_payloads()
    guard_js = (EXT_DIR / "src" / "content" / "guard.js").read_text("utf-8")

    # Temp profile directory inside scratch space (cleaned up in finally)
    scratch_base = Path(
        "/home/antigravity/.gemini/jetski/scratch/teamwork_tmp/54bbb8bbce8025c3df8fe24a55db37ee"
    )
    scratch_base.mkdir(parents=True, exist_ok=True)
    profile_dir = Path(tempfile.mkdtemp(prefix="vg_pw_", dir=str(scratch_base)))

    results = []
    console_errors = []
    page_errors = []

    def attach_error_listeners(page, label):
        page.on(
            "console",
            lambda msg: console_errors.append(f"[{label}] {msg.text}")
            if msg.type == "error"
            else None,
        )
        page.on("pageerror", lambda err: page_errors.append(f"[{label}] {err}"))

    try:
        with sync_playwright() as p:
            context = p.chromium.launch_persistent_context(
                user_data_dir=str(profile_dir),
                executable_path=CHROMIUM_PATH,
                headless=False,
                ignore_default_args=["--disable-extensions"],
                args=[
                    "--enable-unsafe-extension-debugging",
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-gpu",
                ],
                viewport={"width": 1280, "height": 800},
            )

            # 1. Load unpacked MV3 extension via browser-level CDP (Chrome for Testing 137+/159+)
            ext_id = None
            sw = None
            cdp_err = None
            host_page = context.pages[0] if context.pages else context.new_page()
            try:
                if context.browser is not None:
                    browser_cdp = context.browser.new_browser_cdp_session()
                else:
                    browser_cdp = context.new_cdp_session(host_page)
                loaded = browser_cdp.send("Extensions.loadUnpacked", {"path": str(EXT_DIR)})
                ext_id = loaded.get("id")
            except Exception as exc:
                cdp_err = exc

            if context.service_workers:
                sw = context.service_workers[0]
            else:
                try:
                    sw = context.wait_for_event("serviceworker", timeout=12000)
                except Exception:
                    sw = context.service_workers[0] if context.service_workers else None

            if sw is not None and not ext_id:
                ext_id = sw.url.split("/")[2]
            assert sw is not None and ext_id, f"MV3 service worker did not start within 12s (ext_id={ext_id}, cdp_err={cdp_err})"
            alarm_names = []
            for _ in range(16):
                alarm_names = sw.evaluate("async () => (await chrome.alarms.getAll()).map(a => a.name)")
                if len(alarm_names) >= 5:
                    break
                host_page.wait_for_timeout(250)
            assert len(alarm_names) >= 5, f"Expected >=5 MV3 alarms, got {alarm_names}"
            results.append(f"PASS: Extension loaded via CDP (id={ext_id}), SW active with {len(alarm_names)} alarms")

            # 2. Test REAL Popup UI
            popup = context.new_page()
            popup.set_viewport_size({"width": 380, "height": 720})
            attach_error_listeners(popup, "popup")
            popup.goto(f"chrome-extension://{ext_id}/src/popup/popup.html", wait_until="networkidle")
            popup.wait_for_selector("h1:has-text('VitalGuard')")
            expect(popup.locator("#anchor-phase-badge")).not_to_have_text("Loading")

            assert popup.locator("h1").count() == 1, "Popup must have exactly one h1"
            popup.click("#add-water-btn")
            expect(popup.locator("#cnt-water")).to_have_text("250 ml")
            popup.click("[data-quiet-min='30']")
            expect(popup.locator("#quiet-status")).to_contain_text("left")
            popup.click("#toggle-reset-btn")
            popup.wait_for_selector("#breathing-panel:not([hidden])")
            popup.screenshot(path=str(SCREENSHOT_DIR / "popup_daylight.png"), full_page=True)

            # Toggle Dim Mode
            popup.click("#theme-toggle-btn")
            expect(popup.locator("html")).to_have_attribute("data-theme", "dark")
            popup.screenshot(path=str(SCREENSHOT_DIR / "popup_dim.png"), full_page=True)
            popup.click("#theme-toggle-btn")  # restore light
            results.append("PASS: Popup UI counters, quiet mode, 60s reset, daylight+dim verified")

            # 3. Test REAL Options UI + PBKDF2 210k Vault
            opts = context.new_page()
            opts.set_viewport_size({"width": 1120, "height": 900})
            attach_error_listeners(opts, "options")
            opts.goto(f"chrome-extension://{ext_id}/src/options/options.html", wait_until="networkidle")
            opts.wait_for_selector("body[data-vg-loaded='1']")
            opts.wait_for_selector("h1:has-text('VitalGuard Settings')")
            assert opts.locator("h1").count() == 1, "Options must have exactly one h1"

            # Save custom anchors
            opts.fill("#anchor-wake", "07:30")
            opts.click("#anchors-form button[type='submit']")
            expect(opts.locator("#anchors-status")).to_contain_text("saved")

            # Add custom rule
            opts.fill("#rule-title", "Reddit Focus Guard")
            opts.fill("#rule-domain", "reddit.com")
            opts.fill("#rule-pause-sec", "45")
            opts.click("#custom-rule-form button[type='submit']")
            opts.wait_for_selector("#custom-rule-list:has-text('Reddit Focus Guard')")

            # Toggle Pause Details When Locked
            opts.check("#opt-pause-details")
            expect(opts.locator("#vault-status")).to_contain_text("paused")

            # Create real PBKDF2-SHA256 210k E2EE vault
            opts.fill("#create-passphrase", "correct-horse-₹0-vault")
            opts.fill("#confirm-passphrase", "correct-horse-₹0-vault")
            opts.click("#create-vault-form button[type='submit']")
            expect(opts.locator("#opt-vault-badge")).to_contain_text("Unlocked", timeout=15000)
            opts.screenshot(path=str(SCREENSHOT_DIR / "options_vault.png"), full_page=True)

            # Reload confirms RAM-only key is NOT persisted (vault locks on reload!)
            opts.reload(wait_until="networkidle")
            opts.wait_for_selector("body[data-vg-loaded='1']")
            expect(opts.locator("#opt-vault-badge")).to_have_text("Locked")
            expect(opts.locator("#anchor-wake")).to_have_value("07:30")
            expect(opts.locator("#custom-rule-list")).to_contain_text("Reddit Focus Guard")
            # Wrong passphrase rejected
            opts.fill("#unlock-passphrase", "wrong-passphrase")
            opts.click("#unlock-vault-form button[type='submit']")
            expect(opts.locator("#vault-status")).to_contain_text("Wrong passphrase")
            # Right passphrase unlocks
            opts.fill("#unlock-passphrase", "correct-horse-₹0-vault")
            opts.click("#unlock-vault-form button[type='submit']")
            expect(opts.locator("#opt-vault-badge")).to_contain_text("Unlocked", timeout=15000)
            results.append("PASS: Options UI anchors, custom rules, real 210k E2EE vault lock/unlock verified")

            # 4. Test ACTUAL guard.js on hostile !important CSS mock Swiggy page
            page = context.new_page()
            page.set_viewport_size({"width": 1280, "height": 800})
            attach_error_listeners(page, "swiggy_guard")
            page.goto(f"http://127.0.0.1:{port}/swiggy", wait_until="domcontentloaded")

            # Install lightweight chrome.runtime mock forwarding real extensionEngine payloads
            page.evaluate(
                """(swiggyPayload) => {
                  window.__VG_SENT__ = [];
                  window.__VG_LISTENERS__ = [];
                  window.chrome = {
                    runtime: {
                      sendMessage: async (msg) => {
                        window.__VG_SENT__.push(msg);
                        if (msg.type === 'EVALUATE_URL') {
                          return { ok: true, shouldPause: true, payload: swiggyPayload };
                        }
                        if (msg.type === 'GRANT_SLIP_UNLOCK') {
                          return { ok: true, recoveryFix: swiggyPayload.recoveryFix };
                        }
                        return { ok: true };
                      },
                      onMessage: {
                        addListener: (fn) => window.__VG_LISTENERS__.push(fn)
                      }
                    }
                  };
                  window.__VG_DISPATCH__ = (msg) => {
                    for (const fn of window.__VG_LISTENERS__) fn(msg, {}, () => {});
                  };
                }""",
                payloads["swiggy"],
            )
            page.add_script_tag(content=guard_js)
            page.wait_for_selector("#vitalguard-overlay-root[data-vitalguard-active='pause']")

            # Confirm strictly closed Shadow DOM
            sr_val = page.evaluate("document.getElementById('vitalguard-overlay-root').shadowRoot")
            assert sr_val is None, f"Shadow DOM must be closed (null), got {sr_val}"

            # Confirm hostile script removal triggers integrity re-attachment
            page.evaluate("document.getElementById('vitalguard-overlay-root').remove()")
            page.wait_for_selector("#vitalguard-overlay-root[data-vitalguard-active='pause']")
            results.append("PASS: Closed Shadow DOM confirmed & hostile DOM removal auto-reattached")

            # Capture Swiggy late-night 60s pause overlay screenshot
            page.screenshot(path=str(SCREENSHOT_DIR / "overlay_pause_swiggy.png"))

            # Verify CDP computed styles resist hostile !important CSS (5px / magenta)
            cdp = context.new_cdp_session(page)
            cdp.send("DOM.enable")
            cdp.send("CSS.enable")
            title_node = cdp_find_shadow_text(cdp, None, attr_name="id", attr_val="vg-pause-title")
            assert title_node is not None, "Could not locate #vg-pause-title inside closed Shadow DOM"
            title_style = cdp_get_computed_style(cdp, title_node["nodeId"])
            assert title_style.get("font-size") == "22px", f"Hostile CSS leaked font-size: {title_style.get('font-size')}"
            assert "255, 0, 255" not in title_style.get("color", ""), f"Hostile CSS leaked color: {title_style.get('color')}"

            bypass_node = cdp_find_shadow_text(cdp, None, attr_name="data-vg-bypass", attr_val="1")
            assert bypass_node is not None, "Missing bypass button"
            bypass_attrs = bypass_node.get("attributes", [])
            assert "disabled" in bypass_attrs, "Bypass button MUST be disabled before 0s"

            # Verify Escape does NOT dismiss pause overlay
            page.keyboard.press("Escape")
            time.sleep(0.2)
            active_attr = page.evaluate(
                "document.getElementById('vitalguard-overlay-root')?.getAttribute('data-vitalguard-active')"
            )
            assert active_attr == "pause", "Escape silently dismissed pause overlay!"
            notice_node = cdp_find_shadow_text(cdp, None, attr_name="data-vg-notice", attr_val="1")
            assert "Pause stays active" in cdp_get_inner_text(cdp, notice_node)
            results.append("PASS: Hostile CSS blocked, bypass disabled pre-0s, Escape guarded with warning")

            # Verify visibility-aware countdown pauses when hidden!
            count_before_node = cdp_find_shadow_text(cdp, None, attr_name="data-vg-countdown", attr_val="1")
            count_before_hidden = cdp_get_inner_text(cdp, count_before_node)
            page.evaluate(
                """() => {
                  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                  document.dispatchEvent(new Event('visibilitychange'));
                }"""
            )
            time.sleep(2.3)
            count_after_hidden_node = cdp_find_shadow_text(cdp, None, attr_name="data-vg-countdown", attr_val="1")
            count_after_hidden = cdp_get_inner_text(cdp, count_after_hidden_node)
            assert count_before_hidden == count_after_hidden, (
                f"Countdown ticked while tab was hidden! {count_before_hidden} -> {count_after_hidden}"
            )
            results.append(f"PASS: Visibility-aware timer paused while hidden ({count_before_hidden} == {count_after_hidden})")

            # Restore visibility -> test fast 2s Zomato pause reaching 0s -> Recovery Fix card
            page2 = context.new_page()
            page2.set_viewport_size({"width": 1280, "height": 800})
            attach_error_listeners(page2, "zomato_recovery")
            page2.goto(f"http://127.0.0.1:{port}/zomato", wait_until="domcontentloaded")
            page2.evaluate(
                """(zPayload) => {
                  window.__VG_SENT__ = [];
                  window.__VG_LISTENERS__ = [];
                  window.chrome = {
                    runtime: {
                      sendMessage: async (msg) => {
                        window.__VG_SENT__.push(msg);
                        if (msg.type === 'EVALUATE_URL') return { ok: true, shouldPause: true, payload: zPayload };
                        if (msg.type === 'GRANT_SLIP_UNLOCK') return { ok: true, recoveryFix: zPayload.recoveryFix };
                        return { ok: true };
                      },
                      onMessage: { addListener: (fn) => window.__VG_LISTENERS__.push(fn) }
                    }
                  };
                  window.__VG_DISPATCH__ = (msg) => {
                    for (const fn of window.__VG_LISTENERS__) fn(msg, {}, () => {});
                  };
                }""",
                payloads["zomatoFast"],
            )
            page2.add_script_tag(content=guard_js)
            page2.wait_for_selector("#vitalguard-overlay-root[data-vitalguard-active='pause']")
            time.sleep(2.6)  # real visible countdown ticks down 2 -> 1 -> 0!
            cdp2 = context.new_cdp_session(page2)
            cdp2.send("DOM.enable")
            bypass2 = cdp_find_shadow_text(cdp2, None, attr_name="data-vg-bypass", attr_val="1")
            assert "disabled" not in bypass2.get("attributes", []), "Bypass should be enabled after countdown hits 0s"
            # Tab to bypass button (1st focus is Close, 2nd is Bypass) and press Enter
            page2.keyboard.press("Tab")
            page2.keyboard.press("Enter")
            page2.wait_for_selector("#vitalguard-overlay-root[data-vitalguard-active='recovery']")
            page2.screenshot(path=str(SCREENSHOT_DIR / "overlay_recovery_fix.png"))
            sent_types = page2.evaluate("window.__VG_SENT__.map(m => m.type)")
            assert "GRANT_SLIP_UNLOCK" in sent_types
            results.append("PASS: Countdown unlock at 0s fired GRANT_SLIP_UNLOCK & showed Recovery Fix card")

            # Dismiss recovery and test 20-20-20 eye break dimmer overlay
            page2.keyboard.press("Escape")
            time.sleep(0.1)
            page2.evaluate(
                """() => window.__VG_DISPATCH__({
                  type: 'SHOW_DIMMER',
                  payload: {
                    title: '20-20-20 Eye Break',
                    prompt: 'Look 20 feet away · 10 slow blinks · Relax shoulders',
                    durationSeconds: 20,
                    snoozeMinutes: 5,
                    theme: 'light'
                  }
                })"""
            )
            page2.wait_for_selector("#vitalguard-overlay-root[data-vitalguard-active='dimmer']")
            page2.screenshot(path=str(SCREENSHOT_DIR / "overlay_dimmer_2020.png"))
            page2.keyboard.press("Escape")  # Escape snoozes dimmer 5m
            time.sleep(0.2)
            assert "DIMMER_SNOOZE_5M" in page2.evaluate("window.__VG_SENT__.map(m => m.type)")
            results.append("PASS: 20-20-20 dimmer rendered cleanly & snoozed on Escape")

            # Verify primary button ('Close this tab & recover') fires CLOSE_THIS_TAB
            page3 = context.new_page()
            attach_error_listeners(page3, "yt_shorts")
            page3.goto(f"http://127.0.0.1:{port}/yt-shorts", wait_until="domcontentloaded")
            page3.evaluate(
                """(yPayload) => {
                  window.__VG_SENT__ = [];
                  window.chrome = {
                    runtime: {
                      sendMessage: async (msg) => {
                        window.__VG_SENT__.push(msg);
                        if (msg.type === 'EVALUATE_URL') return { ok: true, shouldPause: true, payload: yPayload };
                        return { ok: true };
                      },
                      onMessage: { addListener: () => {} }
                    }
                  };
                }""",
                payloads["ytShorts"],
            )
            page3.add_script_tag(content=guard_js)
            page3.wait_for_selector("#vitalguard-overlay-root[data-vitalguard-active='pause']")
            page3.keyboard.press("Enter")  # primary Close button is auto-focused!
            time.sleep(0.2)
            assert "CLOSE_THIS_TAB" in page3.evaluate("window.__VG_SENT__.map(m => m.type)")
            results.append("PASS: Primary safe button ('Close this tab & recover') fired CLOSE_THIS_TAB")

            context.close()

        assert not console_errors, f"Console errors detected: {console_errors}"
        assert not page_errors, f"Page errors detected: {page_errors}"

        print("=== VitalGuard MV3 Playwright Chromium E2E ===")
        for line in results:
            print(" ", line)
        print(f"Screenshots saved in {SCREENSHOT_DIR}")
        print("ZERO console errors, ZERO page errors.")
    finally:
        server.shutdown()
        server.server_close()
        shutil.rmtree(profile_dir, ignore_errors=True)
        # Clean scratch parent if empty
        try:
            scratch_base.rmdir()
        except OSError:
            pass


if __name__ == "__main__":
    main()

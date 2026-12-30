"""
VitalGuard mac-menubar Renderer Live Playwright Smoke Test (chromium-1255)

Serves mac-menubar/ over 127.0.0.1 ephemeral port with a stateful stubbed
window.vitalGuard bridge injected via page.add_init_script(). Verifies:
  1. Lock / Onboarding screen (single h1, no-reset warning, zero habit leaks)
  2. Vault creation & unlock -> Today popover (+250ml Water, Quiet 30m)
  3. 60s Reset / Breathing player live countdown
  4. Camera Posture Check (graceful NotAllowedError handling + cleanup verified)
  5. Settings & Spark Sync panel -> Dark theme toggle
  6. Today view in Dark (Warm Dim) theme
  7. Lock button returns cleanly to Lock screen with zero habit details leaked
  8. Zero console errors, zero uncaught page errors, zero horizontal overflow at 360x560

Screenshots saved to:
  /home/antigravity/.agents/teamwork/teamwork_preview_worker_m4/screenshots/
"""

from __future__ import annotations

import functools
import http.server
import os
import pathlib
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCREENSHOT_DIR = pathlib.Path(
    "/home/antigravity/.agents/teamwork/teamwork_preview_worker_m4/screenshots"
)

STUB_BRIDGE_JS = r"""
(() => {
  const listeners = new Map();
  function emit(ch, data) {
    const set = listeners.get(ch);
    if (!set) return;
    for (const fn of set) fn(data);
  }
  function on(ch, cb) {
    if (!listeners.has(ch)) listeners.set(ch, new Set());
    listeners.get(ch).add(cb);
    return () => listeners.get(ch)?.delete(cb);
  }

  let hasVault = false;
  let unlocked = false;
  let cameraActiveLog = [];
  let prefs = {
    theme: 'light',
    privacyHideTitle: false,
    privacyHideDetails: true,
    autoLockMinutes: 15,
    dimmerEnabled: true,
    launchAtLogin: false,
    showDockWhenOpen: false,
    watchdogEnabled: true,
    pinned: false,
    syncEnabled: false,
    syncProjectId: '',
    syncEmail: ''
  };
  let postureBaseline = null;
  let quietActive = false;
  let quietRemaining = 0;
  let waterMl = 0;
  let meals = { breakfast: false, lunch: false, dinner: false, lateNightLocked: false };
  let skincare = { amDone: false, spfReapplied: false, postWorkoutWash: false, pmDone: false, lipBalmCount: 0 };
  let oral = { amBrush: false, tongueClean: false, pmBrush: false, floss: false };
  let sleep = { wakeCompletedAtMs: null, firstPickupBlocked: 0, windDownStarted: false, lastSleepAnchorHit: null };
  let standBreaks = 0;
  let eyeBreaks = 0;
  let workoutDone = false;
  let stressDone = false;
  let hairWashDue = true;
  let pillowcaseDue = true;
  let activeNotification = null;

  function makeState() {
    const completed =
      (meals.breakfast && (meals.lunch || meals.dinner) ? 1 : 0) +
      (waterMl >= 2500 ? 1 : 0) +
      (workoutDone ? 1 : 0) +
      (standBreaks >= 2 ? 1 : 0) +
      (eyeBreaks >= 3 ? 1 : 0) +
      (skincare.amDone && skincare.pmDone ? 1 : 0) +
      (!hairWashDue && !pillowcaseDue ? 1 : 0) +
      (oral.amBrush && oral.pmBrush ? 1 : 0) +
      (sleep.wakeCompletedAtMs !== null && sleep.windDownStarted ? 1 : 0) +
      (stressDone ? 1 : 0);

    return {
      hasVault,
      unlocked,
      pendingChanges: 0,
      syncStatus: { state: 'offline_only', lastSyncedAtMs: null, message: 'Offline-only encrypted mode' },
      prefs: { ...prefs },
      postureBaseline,
      quiet: { active: quietActive, remainingMin: quietRemaining, label: 'Class / Meeting' },
      idle: { timersPaused: !unlocked, eyeRemainingMin: 16, sitRemainingMin: 48 },
      activeNotification,
      evaluation: unlocked
        ? {
            timeLabel: '10:15 AM IST',
            phase: 'morning_fuel',
            phaseLabel: 'Breakfast & Morning Routine',
            isCurfew: false,
            isEatingWindow: true,
            isLateNightEatingLock: false,
            quietActive,
            quietRemainingMin: quietRemaining,
            timersPaused: false,
            nextEyeBreakMin: 16,
            nextSitBreakMin: 48,
            summary: {
              completedCount: completed,
              totalPillars: 10,
              waterMl,
              waterTargetMl: 2500,
              waterPct: Math.min(100, Math.round((waterMl / 2500) * 100)),
              hairWashDue,
              pillowcaseDue,
              glowUpDay: 12
            },
            dueReminders: []
          }
        : null,
      snapshot: unlocked
        ? {
            state: {
              dateKey: '2026-12-29',
              waterMl,
              meals,
              skincare,
              oral,
              sleep,
              posture: { standBreaks, lastCheckResult: null },
              eyeCare: { breaksCompleted: eyeBreaks, darkRoomWarnings: 0 },
              workout: { completedToday: workoutDone }
            },
            rules: {
              skinType: 'oily_acne_prone',
              waterTargetMl: 2500,
              anchors: { wake: '08:00', eatStart: '09:00', eatEnd: '21:00', windDown: '23:15', sleep: '00:00' }
            }
          }
        : null
    };
  }

  window.__vgCameraLog = cameraActiveLog;
  window.vitalGuard = {
    getStatus: async () => makeState(),
    createVault: async () => {
      hasVault = true;
      unlocked = true;
      return makeState();
    },
    unlockVault: async (pass) => {
      if (pass !== 'testpass123') return { ok: false, error: 'Wrong passphrase' };
      unlocked = true;
      return { ok: true, state: makeState() };
    },
    lockVault: async () => {
      unlocked = false;
      emit('vault:locked', { reason: 'manual' });
      return makeState();
    },
    getSnapshot: async () => makeState(),
    quickAction: async (p) => {
      if (p.action === 'water_250') waterMl += 250;
      if (p.action === 'meal_breakfast') meals.breakfast = true;
      if (p.action === 'skin_am') skincare.amDone = true;
      if (p.action === 'oral_am') oral.amBrush = true;
      if (p.action === 'eye_break_done') eyeBreaks += 1;
      if (p.action === 'stand_break_done') standBreaks += 1;
      if (p.action === 'breathing_done') stressDone = true;
      if (p.action === 'hair_wash') hairWashDue = false;
      if (p.action === 'hair_pillowcase') pillowcaseDue = false;
      if (p.action === 'workout_done') workoutDone = true;
      return {
        state: makeState(),
        recoveryFix: p.action === 'log_slip' ? { action: 'Drink 500 ml water + 10 min walk.' } : null
      };
    },
    startQuietMode: async (minutes) => {
      quietActive = minutes > 0;
      quietRemaining = minutes;
      return makeState();
    },
    saveSettings: async (partial) => {
      prefs = { ...prefs, ...partial };
      return makeState();
    },
    saveSyncConfig: async () => makeState(),
    syncNow: async () => makeState(),
    exportBackup: async () => ({ canceled: false, filename: 'vitalguard-backup-2026-12-29.vgb.json' }),
    importBackup: async () => ({ canceled: true }),
    wipeAll: async () => {
      hasVault = false;
      unlocked = false;
      return makeState();
    },
    setCameraActive: async (active) => {
      cameraActiveLog.push(active);
      return { active };
    },
    saveCalibration: async (cal) => {
      postureBaseline = cal;
      return { postureBaseline: cal };
    },
    recordPostureCheckResult: async () => makeState(),
    showDimmer: async () => ({ showing: true }),
    hidePopover: async () => ({ hidden: true }),
    setPinned: async (pinned) => {
      prefs.pinned = pinned;
      return { pinned };
    },
    testNotification: async () => {
      activeNotification = {
        templateId: 'eye_20_20_20',
        pillar: 'eye_care_screen',
        title: '20-20-20 Eye Break',
        body: 'Look 20 feet away for 20 seconds and blink slowly.',
        recoveryFix: { action: '10 slow full blinks + room lamp on.' }
      };
      return { sent: true };
    },
    clearActiveNotification: async () => {
      activeNotification = null;
      return { cleared: true };
    },
    onStateChanged: (cb) => on('state:changed', cb),
    onVaultLocked: (cb) => on('vault:locked', cb),
    onNotificationAction: (cb) => on('notification:action', cb),
    onDimmerCountdown: (cb) => on('dimmer:countdown', cb),
    onSyncStatus: (cb) => on('sync:status', cb)
  };
})();
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        return


def assert_no_horizontal_overflow(page, label: str) -> None:
    dims = page.evaluate(
        """() => ({
            docScrollW: document.documentElement.scrollWidth,
            docClientW: document.documentElement.clientWidth,
            bodyScrollW: document.body.scrollWidth,
            mainScrollW: document.querySelector('main')?.scrollWidth ?? 0,
            mainClientW: document.querySelector('main')?.clientWidth ?? 0
        })"""
    )
    assert dims["docScrollW"] <= dims["docClientW"] + 1, f"{label}: doc overflow {dims}"
    assert dims["mainScrollW"] <= dims["mainClientW"] + 1, f"{label}: main overflow {dims}"


def assert_single_h1(page, label: str) -> None:
    count = page.locator("h1").count()
    assert count == 1, f"{label}: expected 1 <h1>, found {count}"


def main() -> int:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True

    with socketserver.TCPServer(("127.0.0.1", 0), handler) as httpd:
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{port}/src/renderer/index.html"

        console_errors: list[str] = []
        page_errors: list[str] = []

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                context = browser.new_context(viewport={"width": 360, "height": 560})
                page = context.new_page()
                page.add_init_script(STUB_BRIDGE_JS)

                page.on(
                    "console",
                    lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
                )
                page.on("pageerror", lambda err: page_errors.append(str(err)))

                # 1. Onboarding / Lock screen
                page.goto(url, wait_until="networkidle")
                page.wait_for_selector("h1:has-text('Set Up VitalGuard')")
                assert_single_h1(page, "onboarding")
                assert_no_horizontal_overflow(page, "onboarding")
                body_text = page.inner_text("body")
                assert "No server password reset exists" in body_text
                assert "Breakfast" not in body_text
                page.screenshot(path=str(SCREENSHOT_DIR / "01_lock_onboarding.png"))

                # 2. Create vault -> Today view
                page.fill("#vault-passphrase", "testpass123")
                page.fill("#vault-passphrase-confirm", "testpass123")
                page.click("button[type='submit']")
                page.wait_for_selector("h1:has-text('Right Now')")
                assert_single_h1(page, "today")
                page.click("button:has-text('+250ml Water')")
                page.wait_for_selector("text=250ml")
                page.click("button:has-text('Breakfast')")
                page.click("button:has-text('AM Skin')")
                page.click("button:has-text('Quiet 30m')")
                page.wait_for_selector("text=Quiet 30m")
                assert_no_horizontal_overflow(page, "today_light")
                page.screenshot(path=str(SCREENSHOT_DIR / "02_today_light.png"))

                # 3. 60s Reset / Breathing view
                page.click("button[role='tab']:has-text('Reset')")
                page.wait_for_selector("h1:has-text('60s Reset & Breathing')")
                assert_single_h1(page, "reset")
                page.click("button:has-text('Start Reset')")
                page.wait_for_timeout(1200)
                cue_text = page.inner_text("#breath-cue-live")
                assert "left" in cue_text or "inhale" in cue_text.lower(), f"unexpected cue: {cue_text}"
                assert_no_horizontal_overflow(page, "reset")
                page.screenshot(path=str(SCREENSHOT_DIR / "03_breathing_reset.png"))
                page.click("button:has-text('Stop')")

                # 4. Camera Posture Check:
                # 4a. Real headless Chromium NotFoundError (no physical webcam attached) + cleanup check
                page.click("button[role='tab']:has-text('Posture')")
                page.wait_for_selector("h1:has-text('Camera Posture Check')")
                assert_single_h1(page, "posture")
                page.click("button:has-text('Run Posture Check')")
                page.wait_for_selector("text=No camera detected")
                cam_log = page.evaluate("() => window.__vgCameraLog")
                assert cam_log == [True, False], f"expected camera flag [true, false], got {cam_log}"
                assert "not medical advice" in page.inner_text("body").lower()
                assert_no_horizontal_overflow(page, "posture")
                page.screenshot(path=str(SCREENSHOT_DIR / "04_camera_denied.png"))

                # 4b. Injected NotAllowedError (permission denied) path + cleanup check
                overridden = page.evaluate(
                    """() => {
                        try {
                            Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
                                configurable: true,
                                value: async () => {
                                    throw new DOMException('Permission denied', 'NotAllowedError');
                                }
                            });
                            return true;
                        } catch {
                            return false;
                        }
                    }"""
                )
                if overridden:
                    page.click("button:has-text('Run Posture Check')")
                    page.wait_for_selector("text=Camera permission denied")
                    cam_log2 = page.evaluate("() => window.__vgCameraLog")
                    assert cam_log2 == [True, False, True, False], f"unexpected cam_log2: {cam_log2}"
                    page.screenshot(path=str(SCREENSHOT_DIR / "04_camera_denied.png"))

                # 5. Settings & Dark theme toggle
                page.click("button[role='tab']:has-text('Settings')")
                page.wait_for_selector("h1:has-text('Settings & Sync')")
                assert_single_h1(page, "settings")
                page.select_option("#pref-theme", "dark")
                page.wait_for_function("() => document.documentElement.getAttribute('data-theme') === 'dark'")
                assert_no_horizontal_overflow(page, "settings_dark")
                page.screenshot(path=str(SCREENSHOT_DIR / "05_settings_dark.png"))

                # 6. Today view in Dark (Warm Dim) theme
                page.click("button[role='tab']:has-text('Today')")
                page.wait_for_selector("h1:has-text('Class / Meeting Quiet')")
                assert_no_horizontal_overflow(page, "today_dark")
                page.screenshot(path=str(SCREENSHOT_DIR / "06_today_dark.png"))

                # 7. Lock vault -> returns to Vault Locked with zero habit details leaked
                page.click("button:has-text('Lock')")
                page.wait_for_selector("h1:has-text('Vault Locked')")
                locked_text = page.inner_text("body")
                assert "250ml" not in locked_text
                assert "AM Skin" not in locked_text
                assert "No server password reset exists" in locked_text

                browser.close()
        finally:
            httpd.shutdown()

        assert len(console_errors) == 0, f"Console errors: {console_errors}"
        assert len(page_errors) == 0, f"Page errors: {page_errors}"

    print(f"RENDERER SMOKE OK — 6 screenshots saved to {SCREENSHOT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

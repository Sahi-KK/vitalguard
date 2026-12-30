#!/usr/bin/env python3
"""Interactive Android 34 Emulator E2E test driver for VitalGuard APK.

Installs app-debug.apk, grants permissions, launches MainActivity, creates a real
E2EE vault (PBKDF2-210k off main thread), logs water, starts WatchdogForegroundService,
opens PauseActivity, visits every tab, checks logcat for fatal crashes/ANRs, captures
screenshots, and emits GitHub Actions annotations so results are visible in check-run API.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PKG = "com.vitalguard.app.debug"
ACT = "com.vitalguard.app.MainActivity"
APK = Path("android/app/build/outputs/apk/debug/app-debug.apk")
OUT = Path("emulator_report")
LOG_LINES: list[str] = []


def emit(msg: str, level: str = "notice") -> None:
    LOG_LINES.append(msg)
    print(msg, flush=True)
    if os.environ.get("GITHUB_ACTIONS") == "true":
        safe = msg.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
        print(f"::{level}::{safe}", flush=True)


def sh(*args: str, check: bool = True, timeout: int = 120) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, check=check, capture_output=True, text=True, timeout=timeout)


def screenshot(name: str) -> None:
    p = OUT / f"{name}.png"
    res = subprocess.run(["adb", "exec-out", "screencap", "-p"], check=False, capture_output=True, timeout=30)
    if res.returncode == 0 and res.stdout.startswith(b"\x89PNG"):
        p.write_bytes(res.stdout)
        emit(f"SHOT_OK {name}.png ({len(res.stdout)} bytes)")
    else:
        emit(f"SHOT_FAIL {name}.png rc={res.returncode} len={len(res.stdout)}", level="warning")


def dump_nodes() -> list[ET.Element]:
    for _ in range(4):
        sh("adb", "shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False, timeout=20)
        res = sh("adb", "shell", "cat", "/sdcard/ui.xml", check=False, timeout=15)
        xml = res.stdout or ""
        if "<hierarchy" in xml:
            try:
                return list(ET.fromstring(xml[xml.index("<hierarchy"):]).iter("node"))
            except ET.ParseError:
                pass
        time.sleep(1.0)
    return []


def bounds_center(node: ET.Element) -> tuple[int, int] | None:
    m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.attrib.get("bounds", ""))
    if not m:
        return None
    x1, y1, x2, y2 = map(int, m.groups())
    return ((x1 + x2) // 2, (y1 + y2) // 2)


def find_node(substr: str, nodes: list[ET.Element] | None = None) -> ET.Element | None:
    items = nodes if nodes is not None else dump_nodes()
    low = substr.lower()
    for n in items:
        combined = f"{n.attrib.get('text', '')} {n.attrib.get('content-desc', '')}".lower()
        if low in combined:
            return n
    return None


def tap_text(substr: str, scroll_tries: int = 2, timeout: int = 6) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        n = find_node(substr)
        if n is not None:
            c = bounds_center(n)
            if c is not None:
                sh("adb", "shell", "input", "tap", str(c[0]), str(c[1]), check=False)
                time.sleep(1.2)
                return True
        time.sleep(0.8)
    for _ in range(scroll_tries):
        sh("adb", "shell", "input", "swipe", "540", "1700", "540", "650", "300", check=False)
        time.sleep(1.0)
        n = find_node(substr)
        if n is not None:
            c = bounds_center(n)
            if c is not None:
                sh("adb", "shell", "input", "tap", str(c[0]), str(c[1]), check=False)
                time.sleep(1.2)
                return True
    return False


def assert_alive(step: str) -> bool:
    pid = sh("adb", "shell", "pidof", PKG, check=False).stdout.strip()
    if pid:
        emit(f"ALIVE [{step}] pid={pid}")
        return True
    emit(f"CRASH_OR_EXIT [{step}] process not running", level="error")
    return False


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    failures = 0

    if not APK.is_file():
        emit(f"APK_MISSING {APK}", level="error")
        return 1

    emit(f"INSTALLING {APK} ({APK.stat().st_size} bytes)")
    inst = sh("adb", "install", "-r", str(APK), check=False, timeout=90)
    if inst.returncode != 0:
        emit(f"INSTALL_FAIL: {inst.stdout.strip()} {inst.stderr.strip()}", level="error")
        return 1
    emit("INSTALL_OK")

    sh("adb", "shell", "pm", "grant", PKG, "android.permission.POST_NOTIFICATIONS", check=False)
    sh("adb", "shell", "pm", "grant", PKG, "android.permission.ACTIVITY_RECOGNITION", check=False)
    sh("adb", "shell", "appops", "set", PKG, "GET_USAGE_STATS", "allow", check=False)
    sh("adb", "shell", "wm", "dismiss-keyguard", check=False)
    sh("adb", "logcat", "-c", check=False)

    launch = sh("adb", "shell", "am", "start", "-W", "-n", f"{PKG}/{ACT}", check=False, timeout=30)
    emit("LAUNCH: " + launch.stdout.strip().replace("\n", " | "))
    time.sleep(3.0)

    # Dismiss any system permission dialogs or emulator Pixel Launcher ANR popups
    for _ in range(5):
        nodes_init = dump_nodes()
        if find_node("isn't responding", nodes_init) is not None and find_node("Close app", nodes_init) is not None:
            emit("DISMISSING_SYSTEM_ANR_DIALOG")
            tap_text("Close app", scroll_tries=0, timeout=2)
            time.sleep(1.0)
        elif find_node("Allow", nodes_init) is not None:
            tap_text("Allow", scroll_tries=0, timeout=2)
        elif find_node("While using the app", nodes_init) is not None:
            tap_text("While using the app", scroll_tries=0, timeout=2)
        else:
            break

    if not assert_alive("lock_screen"):
        failures += 1
    screenshot("01_lock_screen")

    nodes = dump_nodes()
    texts = [n.attrib.get("text", "") for n in nodes if n.attrib.get("text")]
    emit("LOCK_TEXTS: " + " | ".join(texts[:12]))
    edits = [n for n in nodes if n.attrib.get("class") == "android.widget.EditText"]
    emit(f"LOCK_EDIT_COUNT: {len(edits)}")

    if len(edits) >= 2:
        c0 = bounds_center(edits[0])
        if c0:
            sh("adb", "shell", "input", "tap", str(c0[0]), str(c0[1]), check=False)
            time.sleep(0.5)
            sh("adb", "shell", "input", "text", "VitalPass1234", check=False)
            time.sleep(0.4)
            sh("adb", "shell", "input", "keyevent", "4", check=False)  # hide IME before tapping field 1
            time.sleep(0.6)
        nodes2 = dump_nodes()
        edits2 = [n for n in nodes2 if n.attrib.get("class") == "android.widget.EditText"]
        if len(edits2) >= 2:
            c1 = bounds_center(edits2[1])
            if c1:
                sh("adb", "shell", "input", "tap", str(c1[0]), str(c1[1]), check=False)
                time.sleep(0.5)
                sh("adb", "shell", "input", "text", "VitalPass1234", check=False)
                time.sleep(0.4)
                sh("adb", "shell", "input", "keyevent", "4", check=False)  # hide IME before tapping button
                time.sleep(0.7)

    tapped_create = tap_text("Create Local Encrypted Vault", scroll_tries=2, timeout=5)
    emit(f"CREATE_VAULT_TAPPED: {tapped_create}")

    unlocked = False
    last_texts: list[str] = []
    for i in range(30):
        cur_nodes = dump_nodes()
        last_texts = [n.attrib.get("text", "") for n in cur_nodes if n.attrib.get("text")]
        if (
            find_node("Hydration", cur_nodes) is not None
            or find_node("60s Craving Pause", cur_nodes) is not None
            or find_node("Pillars", cur_nodes) is not None
            or find_node("Eating Window", cur_nodes) is not None
        ):
            emit(f"VAULT_UNLOCKED after ~{i + 1} polls")
            unlocked = True
            break
        err_node = find_node("do not match", cur_nodes)
        if err_node is None:
            err_node = find_node("at least 8", cur_nodes)
        if err_node is None:
            err_node = find_node("Failed to initialize", cur_nodes)
        if err_node is not None:
            emit(f"VAULT_ERROR: {err_node.attrib.get('text', '')}", level="error")
            break
        time.sleep(1.0)

    if not unlocked:
        emit("TIMEOUT_TEXTS: " + " | ".join(last_texts[:15]), level="error")
        emit("VAULT_UNLOCK_TIMEOUT", level="error")
        failures += 1
        screenshot("02_unlock_failed")
    else:
        if not assert_alive("today_unlocked"):
            failures += 1
        screenshot("02_today_unlocked")

        # Log water +250 ml
        water_tap = tap_text("+250 ml", scroll_tries=2, timeout=4)
        time.sleep(1.0)
        water_ok = find_node("250 /") is not None
        emit(f"WATER_250_TAP={water_tap} UPDATED={water_ok}")
        if not water_ok:
            failures += 1

        # Toggle Watchdog & verify FGS service is running
        sh("adb", "shell", "input", "swipe", "540", "700", "540", "1700", "250", check=False)
        time.sleep(0.8)
        wd_tap = tap_text("Start Watchdog", scroll_tries=1, timeout=4)
        time.sleep(2.5)
        svcs = sh("adb", "shell", "dumpsys", "activity", "services", PKG, check=False).stdout
        (OUT / "services.txt").write_text(svcs, encoding="utf-8")
        fgs_ok = "WatchdogForegroundService" in svcs
        emit(f"WATCHDOG_TAP={wd_tap} FGS_RUNNING={fgs_ok}")
        if not fgs_ok:
            failures += 1
        screenshot("02b_watchdog_on")

        # Open 60s Craving Pause screen & tap Water & Skip
        if tap_text("60s Craving Pause", scroll_tries=1, timeout=4):
            time.sleep(2.5)
            if not assert_alive("pause_activity"):
                failures += 1
            screenshot("03_pause_activity")
            skip_ok = tap_text("Water & Skip", scroll_tries=2, timeout=4)
            emit(f"PAUSE_ACTIVITY_WATER_SKIP={skip_ok}")
            time.sleep(1.0)
        else:
            emit("PAUSE_ACTIVITY_BUTTON_NOT_FOUND", level="warning")

        # Walk all main tabs + More sub-chips
        for label, shot in [
            ("Pillars", "04_pillars"),
            ("Care", "05_care"),
            ("Move", "06_move"),
            ("More", "07_settings"),
        ]:
            tapped = tap_text(label, scroll_tries=0, timeout=4)
            time.sleep(1.2)
            ok_alive = assert_alive(label.lower())
            if not ok_alive:
                failures += 1
            emit(f"TAB {label}: tapped={tapped} alive={ok_alive}")
            screenshot(shot)

        for chip, shot in [("Posture Cam", "08_posture_cam"), ("Rules", "09_rules")]:
            tapped = tap_text(chip, scroll_tries=0, timeout=3)
            time.sleep(1.0)
            ok_alive = assert_alive(chip.lower())
            if not ok_alive:
                failures += 1
            emit(f"CHIP {chip}: tapped={tapped} alive={ok_alive}")
            screenshot(shot)

    # Check logcat for crashes / ANRs
    logcat = sh("adb", "logcat", "-d", "-v", "time", check=False, timeout=30).stdout
    (OUT / "logcat.txt").write_text(logcat, encoding="utf-8")
    crash_lines = [
        line for line in logcat.splitlines()
        if "FATAL EXCEPTION" in line or f"ANR in {PKG}" in line or f"AndroidRuntime" in line and "Exception" in line
    ]
    emit(f"FATAL_OR_ANR_LINES={len(crash_lines)}")
    for line in crash_lines[:12]:
        emit("LOGCAT_ERR: " + line, level="error")
    if crash_lines:
        failures += 1

    (OUT / "test_report.txt").write_text("\n".join(LOG_LINES) + "\n", encoding="utf-8")
    emit(f"DONE failures={failures}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

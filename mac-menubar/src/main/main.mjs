/**
 * VitalGuard Electron Main Process (Hardened, Zero-Snooping, Offline-First E2EE)
 *
 * Security controls:
 *  - contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true
 *  - Strict CSP via webRequest.onHeadersReceived (zero analytics/CDN origins)
 *  - will-navigate blocked, setWindowOpenHandler denied
 *  - Permission handler denies ALL except video-only media while cameraCheckActive === true
 *  - Strict IPC sender URL check + schema allowlist validation (ipcSchemas.mjs)
 *  - Active-app watchdog uses execFile() with fixed argv only (lsappinfo on darwin; idle-only fallback elsewhere)
 *  - powerMonitor suspend/lock-screen/idle immediately zeroes RAM key & locks vault
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  dialog,
  ipcMain,
  nativeImage,
  powerMonitor,
  screen,
  session
} from 'electron';

import {
  applyQuickAction,
  buildNotificationPayload,
  computeHabitSummary,
  createQuietModeState,
  evaluateDueReminders,
  formatTrayTitle,
  getQuietModeRemainingMin,
  isQuietModeActive,
  markReminderShown,
  recordSnooze,
  startQuietMode
} from '../core/anchorEngine.mjs';
import {
  LSAPPINFO_BIN,
  buildLsappinfoFrontArgs,
  buildLsappinfoInfoArgs,
  createAppWatchlist,
  parseLsappinfoBundleId,
  parseLsappinfoFront
} from '../core/appWatchlist.mjs';
import {
  createIdleState,
  handleLockScreen,
  handleResume,
  handleSuspend,
  handleUnlockScreen,
  markLocked,
  markUnlocked,
  resetEyeTimer,
  resetHydrationTimer,
  resetSitTimer,
  tickIdleState,
  updateIdleConfig
} from '../core/idleStateMachine.mjs';
import { assertValidIpcCall } from '../core/ipcSchemas.mjs';
import { VaultClient, createFileVaultStorage } from '../core/vaultClient.mjs';
import { CATALOG, getAnchorPhase, getCoachTemplate, getIstMinutesOfDay } from '../vendor/lib/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ASSETS_DIR = path.resolve(__dirname, '../../assets');
const RENDERER_HTML_PATH = path.resolve(__dirname, '../renderer/index.html');
const RENDERER_URL = pathToFileURL(RENDERER_HTML_PATH).href;
const DIMMER_HTML_PATH = path.resolve(__dirname, 'dimmer.html');
const PRELOAD_PATH = path.resolve(__dirname, 'preload.cjs');

const POPOVER_WIDTH = 360;
const POPOVER_HEIGHT = 560;
const IDLE_TICK_MS = 15_000;
const WATCHDOG_INTERVAL_MS = 30_000;

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'none'",
  'connect-src \'self\' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com',
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'"
].join('; ');

let tray = null;
let popoverWindow = null;
let dimmerWindow = null;
let dimmerTimeout = null;
let idleTimerHandle = null;
let watchdogTimerHandle = null;
let cameraCheckActive = false;
let activeNotification = null;
let quietState = createQuietModeState();
let idleState = createIdleState();
let reminderBook = {};
let isQuitting = false;

const watchlist = createAppWatchlist();
let vault = null;

function createWindowBoundsFromTray() {
  const cursorPt = screen.getCursorScreenPoint();
  const trayBounds = tray ? tray.getBounds() : { x: cursorPt.x, y: cursorPt.y, width: 22, height: 22 };
  const targetPoint = {
    x: Math.round(trayBounds.x + trayBounds.width / 2),
    y: Math.round(trayBounds.y + trayBounds.height / 2)
  };
  const display = screen.getDisplayNearestPoint(targetPoint);
  const area = display.workArea;

  let x = Math.round(trayBounds.x + trayBounds.width / 2 - POPOVER_WIDTH / 2);
  let y = process.platform === 'darwin'
    ? Math.round(trayBounds.y + trayBounds.height + 6)
    : Math.round(trayBounds.y - POPOVER_HEIGHT - 8);

  if (y < area.y + 4) {
    y = area.y + 6;
  }
  if (y + POPOVER_HEIGHT > area.y + area.height - 4) {
    y = Math.max(area.y + 4, area.y + area.height - POPOVER_HEIGHT - 6);
  }
  if (x < area.x + 6) {
    x = area.x + 6;
  }
  if (x + POPOVER_WIDTH > area.x + area.width - 6) {
    x = Math.max(area.x + 6, area.x + area.width - POPOVER_WIDTH - 6);
  }

  return { x, y, width: POPOVER_WIDTH, height: POPOVER_HEIGHT };
}

function sendToPopover(channel, payload) {
  if (popoverWindow && !popoverWindow.isDestroyed() && popoverWindow.webContents) {
    popoverWindow.webContents.send(channel, payload);
  }
}

function buildRendererStatePayload() {
  const nowMs = Date.now();
  const status = vault.getPublicStatus();
  if (!vault.isUnlocked()) {
    return {
      ...status,
      quiet: { active: false, remainingMin: 0 },
      idle: { timersPaused: true, eyeRemainingMin: 20, sitRemainingMin: 60 },
      activeNotification: null,
      evaluation: null,
      snapshot: null
    };
  }
  const snapshot = vault.getSnapshot();
  const evaluation = evaluateDueReminders({
    nowMs,
    state: snapshot.state,
    rules: snapshot.rules,
    todayLog: snapshot.todayLog,
    idleState,
    quietState,
    reminderBook
  });
  return {
    ...status,
    quiet: {
      active: isQuietModeActive(quietState, nowMs),
      remainingMin: getQuietModeRemainingMin(quietState, nowMs),
      label: quietState.label
    },
    idle: {
      timersPaused: idleState.timersPaused,
      eyeRemainingMin: evaluation.nextEyeBreakMin,
      sitRemainingMin: evaluation.nextSitBreakMin,
      eyeActiveMs: idleState.eyeActiveMs,
      sitActiveMs: idleState.sitActiveMs
    },
    activeNotification,
    evaluation,
    snapshot
  };
}

function updateTrayDisplay() {
  if (!tray) return;
  const prefs = vault.getPrefs();
  if (!vault.isUnlocked()) {
    tray.setToolTip('VitalGuard (Locked)');
    if (process.platform === 'darwin') {
      tray.setTitle('');
    }
    return;
  }

  const nowMs = Date.now();
  const snapshot = vault.getSnapshot();
  const summary = computeHabitSummary(snapshot.state, snapshot.rules, nowMs, snapshot.todayLog);
  const quietRemainingMin = getQuietModeRemainingMin(quietState, nowMs);
  const nextEyeMin = Math.max(0, Math.ceil((20 * 60_000 - idleState.eyeActiveMs) / 60_000));
  const title = formatTrayTitle(summary, nextEyeMin, {
    privacyHideTitle: prefs.privacyHideTitle,
    locked: false,
    quietRemainingMin
  });

  if (process.platform === 'darwin') {
    tray.setTitle(title);
  }
  const tooltip = quietRemainingMin > 0
    ? `VitalGuard — Quiet Mode (${quietRemainingMin}m left)`
    : `VitalGuard — ${summary.completedCount}/${summary.totalPillars} pillars · Eye break in ${nextEyeMin}m`;
  tray.setToolTip(tooltip);
}

function emitStateChanged() {
  updateTrayDisplay();
  sendToPopover('state:changed', buildRendererStatePayload());
}

function syncDockVisibility() {
  if (process.platform !== 'darwin' || !app.dock) return;
  const showDock = Boolean(vault?.getPrefs().showDockWhenOpen);
  if (showDock && popoverWindow && popoverWindow.isVisible()) {
    app.dock.show();
  } else {
    app.dock.hide();
  }
}

function applyLoginItemSetting() {
  if (!app.isPackaged) return;
  if (process.platform === 'darwin' || process.platform === 'win32') {
    app.setLoginItemSettings({
      openAtLogin: Boolean(vault.getPrefs().launchAtLogin)
    });
  }
}

function showPopover() {
  if (!popoverWindow || popoverWindow.isDestroyed()) {
    createPopoverWindow();
  }
  const bounds = createWindowBoundsFromTray();
  popoverWindow.setBounds(bounds, false);
  popoverWindow.show();
  popoverWindow.focus();
  syncDockVisibility();
  emitStateChanged();
}

function togglePopover() {
  if (!popoverWindow || popoverWindow.isDestroyed()) {
    showPopover();
    return;
  }
  if (popoverWindow.isVisible()) {
    popoverWindow.hide();
    syncDockVisibility();
  } else {
    showPopover();
  }
}

function hideDimmer() {
  if (dimmerTimeout) {
    clearTimeout(dimmerTimeout);
    dimmerTimeout = null;
  }
  if (dimmerWindow && !dimmerWindow.isDestroyed()) {
    dimmerWindow.close();
  }
  dimmerWindow = null;
}

function showDimmer(seconds = 20) {
  hideDimmer();
  const safeSec = Math.max(5, Math.min(60, Math.round(seconds)));
  const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = cursorDisplay.bounds;

  dimmerWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });
  dimmerWindow.setIgnoreMouseEvents(true);
  dimmerWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  dimmerWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  dimmerWindow.loadFile(DIMMER_HTML_PATH);
  dimmerTimeout = setTimeout(() => {
    hideDimmer();
  }, safeSec * 1000);
}

function closeCameraSafety() {
  cameraCheckActive = false;
}

async function lockVaultAndDropKey(reason = 'manual') {
  closeCameraSafety();
  hideDimmer();
  watchlist.clear();
  activeNotification = null;

  const lockRes = markLocked(idleState, Date.now(), reason);
  idleState = lockRes.state;

  // Send best-effort inactive presence before discarding RAM auth token.
  try {
    await Promise.race([
      vault.sendPresence(false),
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
  } catch {
    // Offline-first: never block lock on network errors.
  }

  vault.lock();
  updateTrayDisplay();
  sendToPopover('vault:locked', { reason });
  sendToPopover('state:changed', buildRendererStatePayload());
}

function showNativeNotification(reminder) {
  if (!Notification.isSupported()) return;
  const prefs = vault.getPrefs();
  const payload = buildNotificationPayload(reminder, {
    privacyHideDetails: prefs.privacyHideDetails,
    locked: !vault.isUnlocked()
  });

  activeNotification = payload.redacted ? null : payload;
  const notifOpts = {
    title: payload.title,
    body: payload.body,
    silent: false
  };
  if (process.platform === 'darwin' && payload.actions.length > 0) {
    notifOpts.actions = payload.actions.map((a) => ({ type: 'button', text: a.text }));
  }

  const notif = new Notification(notifOpts);
  notif.on('click', () => {
    showPopover();
    sendToPopover('notification:action', { type: 'open_card', notification: activeNotification });
  });
  notif.on('action', (_event, index) => {
    const chosen = payload.actions[index];
    if (!chosen || !vault.isUnlocked()) {
      showPopover();
      return;
    }
    if (chosen.id === 'SNOOZE_10M') {
      const res = recordSnooze(reminderBook, reminder.templateId, Date.now(), reminder.maxSnoozes ?? 2);
      reminderBook = res.book;
      activeNotification = null;
      emitStateChanged();
    } else if (chosen.id === 'DONE') {
      handleNotificationDone(reminder).catch(() => {});
    } else {
      showPopover();
      sendToPopover('notification:action', { type: 'recovery_fix', notification: activeNotification });
    }
  });
  notif.show();
}

async function handleNotificationDone(reminder) {
  if (!vault.isUnlocked()) return;
  const actionMap = {
    eye_20_20_20: 'eye_break_done',
    posture_sit_60m: 'stand_break_done',
    posture_sit_120m_strict: 'stand_break_done',
    hydration_due: 'water_250',
    oral_am: 'oral_am',
    oral_night_strict: 'oral_pm',
    skin_am: 'skin_am',
    skin_spf_reapply: 'skin_spf',
    skin_pm: 'skin_pm',
    hair_wash_due: 'hair_wash',
    hair_pillowcase_due: 'hair_pillowcase',
    sleep_wake_mission: 'wake_mission_done',
    sleep_wind_down_2315: 'wind_down_start'
  };
  const quickId = actionMap[reminder.templateId] ?? 'recovery_done';
  const snap = vault.getSnapshot();
  const updated = applyQuickAction(snap.state, snap.todayLog, {
    action: quickId,
    pillar: reminder.pillar,
    trigger: reminder.templateId
  });
  if (updated.resetTimer === 'eye') idleState = resetEyeTimer(idleState);
  if (updated.resetTimer === 'sit') idleState = resetSitTimer(idleState);
  if (updated.resetTimer === 'hydration') idleState = resetHydrationTimer(idleState);
  await vault.commitStateAndLog(updated.state, updated.dailyLog);
  activeNotification = null;
  emitStateChanged();
}

function runExecFile(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, [...args], { timeout: 2000, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      resolve(typeof stdout === 'string' ? stdout : '');
    });
  });
}

async function readActiveMacBundleId() {
  if (process.platform !== 'darwin') return null;
  const frontOut = await runExecFile(LSAPPINFO_BIN, buildLsappinfoFrontArgs());
  const asn = parseLsappinfoFront(frontOut);
  if (!asn) return null;
  const infoOut = await runExecFile(LSAPPINFO_BIN, buildLsappinfoInfoArgs(asn));
  return parseLsappinfoBundleId(infoOut);
}

async function runWatchdogTick() {
  if (!vault?.isUnlocked() || !vault.getPrefs().watchdogEnabled || idleState.timersPaused) return;
  const nowMs = Date.now();
  const snap = vault.getSnapshot();
  const anchors = snap.rules?.anchors ?? {};
  const tz = anchors.timezone ?? 'Asia/Kolkata';
  const phaseInfo = getAnchorPhase(getIstMinutesOfDay(nowMs, tz), anchors);
  const quietActive = isQuietModeActive(quietState, nowMs);

  const bundleId = await readActiveMacBundleId();
  const customAppRules = (snap.rules?.customRules ?? []).filter((r) => r.triggerType === 'app_open');
  const triggers = watchlist.recordActiveApp({
    bundleId,
    tsMs: nowMs,
    isCurfew: phaseInfo.isCurfew,
    sitContinuousMs: idleState.sitActiveMs,
    quietMode: quietActive,
    customAppRules
  });

  for (const trg of triggers) {
    await vault.recordAggregatedTrigger(trg, nowMs);
  }

  const evaluation = evaluateDueReminders({
    nowMs,
    state: snap.state,
    rules: snap.rules,
    todayLog: snap.todayLog,
    idleState,
    quietState,
    reminderBook,
    pendingTriggers: triggers
  });

  if (evaluation.dueReminders.length > 0) {
    const top = evaluation.dueReminders[0];
    reminderBook = markReminderShown(reminderBook, top.templateId, nowMs);
    showNativeNotification(top);
    if (top.templateId === 'eye_20_20_20' && vault.getPrefs().dimmerEnabled) {
      showDimmer(20);
    }
    emitStateChanged();
  }
}

async function runIdleTick() {
  if (!vault) return;
  const nowMs = Date.now();
  const systemIdleSec = powerMonitor.getSystemIdleTime();
  const res = tickIdleState(idleState, {
    nowMs,
    systemIdleSec,
    quietModeActive: isQuietModeActive(quietState, nowMs)
  });
  idleState = res.state;

  if (res.shouldDropKey) {
    await lockVaultAndDropKey(res.reason || 'idle_timeout');
    return;
  }

  if (vault.isUnlocked()) {
    updateTrayDisplay();
    if (res.resumedFromIdle) {
      emitStateChanged();
    }
    // Check periodic 20-20-20 / posture / anchor reminders gently
    const snap = vault.getSnapshot();
    const evaluation = evaluateDueReminders({
      nowMs,
      state: snap.state,
      rules: snap.rules,
      todayLog: snap.todayLog,
      idleState,
      quietState,
      reminderBook
    });
    if (evaluation.dueReminders.length > 0 && !idleState.timersPaused) {
      const top = evaluation.dueReminders[0];
      reminderBook = markReminderShown(reminderBook, top.templateId, nowMs);
      showNativeNotification(top);
      if (top.templateId === 'eye_20_20_20' && vault.getPrefs().dimmerEnabled) {
        showDimmer(20);
      }
      emitStateChanged();
    }
  }
}

function createPopoverWindow() {
  const bounds = createWindowBoundsFromTray();
  popoverWindow = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#faf6ef',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: PRELOAD_PATH
    }
  });

  popoverWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  popoverWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  popoverWindow.on('blur', () => {
    if (!vault?.getPrefs().pinned && !cameraCheckActive) {
      popoverWindow.hide();
      syncDockVisibility();
    }
  });

  popoverWindow.on('closed', () => {
    closeCameraSafety();
    popoverWindow = null;
  });

  popoverWindow.loadFile(RENDERER_HTML_PATH);
}

function setupTray() {
  const iconFile = process.platform === 'darwin' ? 'trayTemplate.png' : 'trayColor.png';
  const img = nativeImage.createFromPath(path.join(ASSETS_DIR, iconFile));
  if (process.platform === 'darwin') {
    img.setTemplateImage(true);
  }
  tray = new Tray(img);
  tray.setToolTip('VitalGuard (Locked)');
  tray.on('click', () => togglePopover());
  tray.on('right-click', () => {
    const unlocked = vault.isUnlocked();
    const menu = Menu.buildFromTemplate([
      { label: 'Open VitalGuard', click: () => showPopover() },
      { type: 'separator' },
      {
        label: 'Quiet Mode (30m Class/Meeting)',
        enabled: unlocked,
        click: () => {
          quietState = startQuietMode(Date.now(), 30, 'Class / Meeting');
          emitStateChanged();
        }
      },
      {
        label: 'Trigger 20-20-20 Eye Dimmer',
        enabled: unlocked,
        click: () => showDimmer(20)
      },
      {
        label: 'Lock Vault',
        enabled: unlocked,
        click: () => {
          lockVaultAndDropKey('manual').catch(() => {});
        }
      },
      { type: 'separator' },
      {
        label: 'Quit VitalGuard',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray.popUpContextMenu(menu);
  });
}

function setupSecurityHandlers() {
  const ses = session.defaultSession;

  ses.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...(details.responseHeaders ?? {}) };
    if (details.url.startsWith('file://')) {
      responseHeaders['Content-Security-Policy'] = [CSP_HEADER];
    }
    callback({ responseHeaders });
  });

  // Deny ALL permissions by default; allow video-only media solely while cameraCheckActive is true.
  const isVideoOnlyMediaRequest = (permission, details) => {
    if (!cameraCheckActive || permission !== 'media') return false;
    const types = details?.mediaTypes;
    if (!Array.isArray(types) || types.length === 0) return false;
    return types.includes('video') && !types.includes('audio');
  };

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const isPopover = popoverWindow && !popoverWindow.isDestroyed() && webContents === popoverWindow.webContents;
    if (isPopover && isVideoOnlyMediaRequest(permission, details)) {
      callback(true);
      return;
    }
    callback(false);
  });

  ses.setPermissionCheckHandler((webContents, permission, _origin, details) => {
    const isPopover = popoverWindow && !popoverWindow.isDestroyed() && webContents === popoverWindow.webContents;
    if (isPopover && cameraCheckActive && permission === 'media') {
      return details?.mediaType !== 'audio';
    }
    return false;
  });
}

function registerIpcHandlers() {
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, payload) => {
      assertValidIpcCall(channel, payload, event.senderFrame?.url, RENDERER_URL);
      return fn(payload);
    });
  };

  handle('vault:getStatus', () => buildRendererStatePayload());

  handle('vault:create', async (p) => {
    await vault.createVault(p.passphrase, { skinType: p.skinType, anchors: p.anchors });
    idleState = updateIdleConfig(markUnlocked(idleState, Date.now()), {
      autoLockMinutes: vault.getPrefs().autoLockMinutes
    });
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('vault:unlock', async (p) => {
    const res = await vault.unlock(p.passphrase);
    if (!res.ok) return { ok: false, error: res.error };
    idleState = updateIdleConfig(markUnlocked(idleState, Date.now()), {
      autoLockMinutes: vault.getPrefs().autoLockMinutes
    });
    const phaseInfo = getAnchorPhase(getIstMinutesOfDay(Date.now()), res.snapshot.rules?.anchors);
    vault.sendPresence(true, phaseInfo).catch(() => {});
    emitStateChanged();
    return { ok: true, state: buildRendererStatePayload() };
  });

  handle('vault:lock', async () => {
    await lockVaultAndDropKey('manual');
    return buildRendererStatePayload();
  });

  handle('vault:getSnapshot', () => buildRendererStatePayload());

  handle('vault:quickAction', async (p) => {
    const snap = vault.getSnapshot();
    const updated = applyQuickAction(snap.state, snap.todayLog, p, Date.now(), 'mac-menubar');
    if (updated.resetTimer === 'eye') idleState = resetEyeTimer(idleState);
    if (updated.resetTimer === 'sit') idleState = resetSitTimer(idleState);
    if (updated.resetTimer === 'hydration') idleState = resetHydrationTimer(idleState);
    await vault.commitStateAndLog(updated.state, updated.dailyLog);
    if (p.action !== 'log_slip') activeNotification = null;
    emitStateChanged();
    return { state: buildRendererStatePayload(), recoveryFix: updated.recoveryFix };
  });

  handle('vault:startQuietMode', (p) => {
    quietState = startQuietMode(Date.now(), p.minutes, p.label);
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('vault:saveSettings', async (p) => {
    const prefKeys = [
      'theme',
      'privacyHideTitle',
      'privacyHideDetails',
      'autoLockMinutes',
      'dimmerEnabled',
      'launchAtLogin',
      'showDockWhenOpen',
      'watchdogEnabled',
      'pinned'
    ];
    const prefPatch = {};
    for (const k of prefKeys) {
      if (p[k] !== undefined) prefPatch[k] = p[k];
    }
    if (Object.keys(prefPatch).length > 0) {
      await vault.updatePrefs(prefPatch);
      if (prefPatch.autoLockMinutes !== undefined) {
        idleState = updateIdleConfig(idleState, { autoLockMinutes: prefPatch.autoLockMinutes });
      }
      if (prefPatch.launchAtLogin !== undefined) applyLoginItemSetting();
      if (prefPatch.showDockWhenOpen !== undefined) syncDockVisibility();
    }

    if (vault.isUnlocked()) {
      const rulePatch = {};
      for (const k of ['skinType', 'anchors', 'waterTargetMl', 'stepsTarget', 'hairWashEveryDays', 'pillowcaseEveryDays']) {
        if (p[k] !== undefined) rulePatch[k] = p[k];
      }
      if (Object.keys(rulePatch).length > 0) {
        await vault.updateRules(rulePatch);
      }
    }
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('vault:saveSyncConfig', async (p) => {
    await vault.configureSync({
      enabled: p.enabled,
      apiKey: p.apiKey ?? '',
      projectId: p.projectId ?? '',
      email: p.email ?? ''
    });
    if (p.enabled && p.email && p.password && vault.isUnlocked()) {
      await vault.signInCloud({ email: p.email, password: p.password, mode: p.mode || 'signin' });
    }
    sendToPopover('sync:status', vault.getSyncStatus());
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('vault:syncNow', async () => {
    const syncStatus = await vault.syncNow();
    sendToPopover('sync:status', syncStatus);
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('vault:exportBackup', async () => {
    const backup = vault.exportEncryptedBackup();
    const res = await dialog.showSaveDialog({
      title: 'Export Encrypted VitalGuard Backup',
      defaultPath: backup.filename,
      filters: [{ name: 'VitalGuard Backup', extensions: ['json'] }]
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    await fs.writeFile(res.filePath, backup.json, { encoding: 'utf8', mode: 0o600 });
    return { canceled: false, filename: path.basename(res.filePath) };
  });

  handle('vault:importBackup', async (p) => {
    let rawJson = p?.json;
    if (!rawJson) {
      const res = await dialog.showOpenDialog({
        title: 'Import Encrypted VitalGuard Backup',
        properties: ['openFile'],
        filters: [{ name: 'VitalGuard Backup', extensions: ['json'] }]
      });
      if (res.canceled || res.filePaths.length === 0) return { canceled: true };
      rawJson = await fs.readFile(res.filePaths[0], 'utf8');
    }
    await vault.importEncryptedBackup(rawJson);
    idleState = markLocked(idleState, Date.now(), 'manual').state;
    emitStateChanged();
    return { canceled: false, state: buildRendererStatePayload() };
  });

  handle('vault:wipeAll', async () => {
    await vault.wipeAll();
    watchlist.clear();
    quietState = createQuietModeState();
    reminderBook = {};
    activeNotification = null;
    idleState = createIdleState();
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('posture:setCameraActive', (p) => {
    cameraCheckActive = Boolean(p.active);
    return { active: cameraCheckActive };
  });

  handle('posture:saveCalibration', async (p) => {
    const saved = await vault.savePostureBaseline(p);
    emitStateChanged();
    return { postureBaseline: saved };
  });

  handle('posture:recordCheckResult', async (p) => {
    if (vault.isUnlocked()) {
      await vault.recordPostureResult(p);
    }
    emitStateChanged();
    return buildRendererStatePayload();
  });

  handle('ui:showDimmer', (p) => {
    if (p.show) showDimmer(p.seconds ?? 20);
    else hideDimmer();
    return { showing: Boolean(dimmerWindow && !dimmerWindow.isDestroyed()) };
  });

  handle('ui:hidePopover', () => {
    if (popoverWindow && !popoverWindow.isDestroyed()) popoverWindow.hide();
    syncDockVisibility();
    return { hidden: true };
  });

  handle('ui:setPinned', async (p) => {
    await vault.updatePrefs({ pinned: p.pinned });
    emitStateChanged();
    return { pinned: p.pinned };
  });

  handle('ui:testNotification', (p) => {
    const tplId = p?.templateId || 'eye_20_20_20';
    const coach = CATALOG.coachTemplates?.[tplId] ? getCoachTemplate(tplId) : getCoachTemplate('eye_20_20_20');
    showNativeNotification(coach);
    emitStateChanged();
    return { sent: true };
  });

  handle('ui:clearActiveNotification', () => {
    activeNotification = null;
    emitStateChanged();
    return { cleared: true };
  });
}

function setupPowerMonitor() {
  powerMonitor.on('suspend', () => {
    idleState = handleSuspend(idleState, Date.now()).state;
    lockVaultAndDropKey('suspend').catch(() => {});
  });
  powerMonitor.on('resume', () => {
    idleState = handleResume(idleState, Date.now());
    updateTrayDisplay();
  });
  powerMonitor.on('lock-screen', () => {
    idleState = handleLockScreen(idleState, Date.now()).state;
    lockVaultAndDropKey('lock_screen').catch(() => {});
  });
  powerMonitor.on('unlock-screen', () => {
    idleState = handleUnlockScreen(idleState, Date.now());
    updateTrayDisplay();
  });
}

async function bootstrap() {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }
  app.on('second-instance', () => showPopover());

  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }

  const userData = app.getPath('userData');
  vault = new VaultClient({
    vaultStorage: createFileVaultStorage(path.join(userData, 'vault.json')),
    prefsStorage: createFileVaultStorage(path.join(userData, 'prefs.json'))
  });
  await vault.init();
  idleState = createIdleState({ autoLockMinutes: vault.getPrefs().autoLockMinutes });

  setupSecurityHandlers();
  registerIpcHandlers();
  setupTray();
  createPopoverWindow();
  setupPowerMonitor();
  applyLoginItemSetting();

  idleTimerHandle = setInterval(() => {
    runIdleTick().catch(() => {});
  }, IDLE_TICK_MS);
  watchdogTimerHandle = setInterval(() => {
    runWatchdogTick().catch(() => {});
  }, WATCHDOG_INTERVAL_MS);
}

app.whenReady().then(bootstrap).catch((err) => {
  console.error('VitalGuard bootstrap error:', err);
  app.quit();
});

app.on('window-all-closed', (event) => {
  if (!isQuitting) {
    event.preventDefault();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  closeCameraSafety();
  hideDimmer();
  if (idleTimerHandle) clearInterval(idleTimerHandle);
  if (watchdogTimerHandle) clearInterval(watchdogTimerHandle);
  watchlist.clear();
  vault?.lock();
});

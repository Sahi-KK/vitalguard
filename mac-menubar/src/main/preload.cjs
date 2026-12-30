'use strict';

/**
 * VitalGuard Sandboxed Electron Preload Bridge
 * Imports ONLY { contextBridge, ipcRenderer } from 'electron'.
 * Exposes a minimal typed allowlist (window.vitalGuard) with NO generic invoke() proxy.
 */

const { contextBridge, ipcRenderer } = require('electron');

const PUSH_CHANNELS = Object.freeze([
  'state:changed',
  'vault:locked',
  'notification:action',
  'dimmer:countdown',
  'sync:status'
]);

function subscribe(channel, callback) {
  if (!PUSH_CHANNELS.includes(channel) || typeof callback !== 'function') {
    throw new TypeError('Invalid event subscription.');
  }
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api = Object.freeze({
  getStatus: () => ipcRenderer.invoke('vault:getStatus'),
  createVault: (payload) => ipcRenderer.invoke('vault:create', payload),
  unlockVault: (passphrase) => ipcRenderer.invoke('vault:unlock', { passphrase }),
  lockVault: () => ipcRenderer.invoke('vault:lock'),
  getSnapshot: () => ipcRenderer.invoke('vault:getSnapshot'),
  quickAction: (payload) => ipcRenderer.invoke('vault:quickAction', payload),
  startQuietMode: (minutes, label) =>
    ipcRenderer.invoke('vault:startQuietMode', label !== undefined ? { minutes, label } : { minutes }),
  saveSettings: (partial) => ipcRenderer.invoke('vault:saveSettings', partial),
  saveSyncConfig: (config) => ipcRenderer.invoke('vault:saveSyncConfig', config),
  syncNow: () => ipcRenderer.invoke('vault:syncNow'),
  exportBackup: () => ipcRenderer.invoke('vault:exportBackup'),
  importBackup: (json) => ipcRenderer.invoke('vault:importBackup', json !== undefined ? { json } : {}),
  wipeAll: (confirm) => ipcRenderer.invoke('vault:wipeAll', { confirm }),

  setCameraActive: (active) => ipcRenderer.invoke('posture:setCameraActive', { active }),
  saveCalibration: (calibration) => ipcRenderer.invoke('posture:saveCalibration', calibration),
  recordPostureCheckResult: (result) => ipcRenderer.invoke('posture:recordCheckResult', result),

  showDimmer: (show, seconds) =>
    ipcRenderer.invoke('ui:showDimmer', seconds !== undefined ? { show, seconds } : { show }),
  hidePopover: () => ipcRenderer.invoke('ui:hidePopover'),
  setPinned: (pinned) => ipcRenderer.invoke('ui:setPinned', { pinned }),
  testNotification: (templateId) =>
    ipcRenderer.invoke('ui:testNotification', templateId !== undefined ? { templateId } : {}),
  clearActiveNotification: () => ipcRenderer.invoke('ui:clearActiveNotification'),

  onStateChanged: (cb) => subscribe('state:changed', cb),
  onVaultLocked: (cb) => subscribe('vault:locked', cb),
  onNotificationAction: (cb) => subscribe('notification:action', cb),
  onDimmerCountdown: (cb) => subscribe('dimmer:countdown', cb),
  onSyncStatus: (cb) => subscribe('sync:status', cb)
});

contextBridge.exposeInMainWorld('vitalGuard', api);

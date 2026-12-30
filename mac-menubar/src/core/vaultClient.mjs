/**
 * VitalGuard File-Injectable Encrypted Vault Manager
 * Zero electron imports. Wraps vendor/lib crypto, localVault, conflictMerge, and firestoreRest.
 *
 * Security invariants:
 *  - Derived CryptoKey stays strictly in private RAM (#key) and is cleared immediately on lock/suspend.
 *  - Passphrase and raw key bytes are NEVER written to disk or backups.
 *  - Cloud sync uses exact firestore.rules schemas (8-key profile, 9-key vault, 4/6-key presence).
 *  - Offline-first works cleanly with zero Firebase configuration.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_ITER,
  DEFAULT_TIMEZONE,
  SCHEMA_VERSION,
  VERIFIER_PLAINTEXT,
  buildAad,
  bytesToHex,
  commitProfileCreate,
  commitVaultDoc,
  commitPresence,
  createDefaultDailyLogPayload,
  createDefaultRulesPayload,
  createDefaultStatePayload,
  createEmptyLocalVault,
  createProfileEnvelope,
  decryptVaultDoc,
  encryptBytes,
  encryptPresenceStatus,
  encryptVaultDoc,
  generateLocalUid,
  getDoc,
  getIstIsoDate,
  getIstLogDocId,
  isSyncConfigured,
  mergeDailyLogPayloads,
  mergeRulesPayloads,
  mergeStatePayloads,
  nextRevision,
  prepareExportBackup,
  randomBytes,
  refreshIdToken,
  signInWithPassword,
  signUp,
  stripLocalWrapperForCloud,
  validateDailyLogPayload,
  validateImportBackup,
  validatePresenceStatusPayload,
  validateRulesPayload,
  validateStatePayload,
  verifyPassphrase
} from '../vendor/lib/index.mjs';
import { clampAutoLockMinutes } from './idleStateMachine.mjs';
import { sanitizeTriggerForLog } from './appWatchlist.mjs';
import { isValidBaseline } from './postureMath.mjs';

export const CLIENT_DEVICE = 'mac-menubar';
export const PRESENCE_MIN_INTERVAL_MS = 15 * 60_000;

/**
 * Creates a safe atomic file storage adapter (write temp -> rename, mode 0600).
 * Injectable for pure Node tests without Electron app.getPath().
 * @param {string} filePath
 */
export function createFileVaultStorage(filePath) {
  return {
    async readText() {
      try {
        return await fs.readFile(filePath, 'utf8');
      } catch (err) {
        if (err && err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async writeText(content) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${bytesToHex(randomBytes(6))}.tmp`;
      await fs.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(tmpPath, filePath);
    },
    async remove() {
      try {
        await fs.unlink(filePath);
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    }
  };
}

/**
 * Creates an in-memory storage adapter (useful for fast unit tests).
 */
export function createMemoryVaultStorage() {
  let content = null;
  return {
    async readText() {
      return content;
    },
    async writeText(text) {
      content = String(text);
    },
    async remove() {
      content = null;
    }
  };
}

function defaultPrefs() {
  return {
    theme: 'system',
    privacyHideTitle: false,
    privacyHideDetails: true,
    autoLockMinutes: 15,
    dimmerEnabled: true,
    launchAtLogin: false,
    showDockWhenOpen: false,
    watchdogEnabled: true,
    pinned: false,
    deviceId: `mac_${bytesToHex(randomBytes(6))}`,
    postureBaseline: null,
    syncConfig: {
      enabled: false,
      apiKey: '',
      projectId: '',
      email: ''
    }
  };
}

function sanitizeSyncConfigForDisk(cfg) {
  return {
    enabled: Boolean(cfg?.enabled),
    apiKey: typeof cfg?.apiKey === 'string' ? cfg.apiKey.trim() : '',
    projectId: typeof cfg?.projectId === 'string' ? cfg.projectId.trim() : '',
    email: typeof cfg?.email === 'string' ? cfg.email.trim() : ''
  };
}

export class VaultClient {
  #vaultStorage;
  #prefsStorage;
  #fetchImpl;
  #kdfIter;
  #vault = null;
  #prefs = defaultPrefs();
  #key = null;
  #state = null;
  #rules = null;
  #todayLog = null;
  #todayDocKey = null;
  #authSession = null; // RAM-only { uid, idToken, refreshToken, expiresAtMs }
  #syncStatus = { state: 'offline_only', lastSyncedAtMs: null, message: 'Offline-only encrypted mode' };
  #lastPresenceSent = { isActive: null, tsMs: 0 };

  /**
   * @param {{
   *   vaultStorage: { readText: () => Promise<string | null>, writeText: (s: string) => Promise<void>, remove: () => Promise<void> },
   *   prefsStorage: { readText: () => Promise<string | null>, writeText: (s: string) => Promise<void>, remove: () => Promise<void> },
   *   fetchImpl?: typeof globalThis.fetch,
   *   kdfIter?: number
   * }} options
   */
  constructor({ vaultStorage, prefsStorage, fetchImpl, kdfIter = DEFAULT_ITER }) {
    this.#vaultStorage = vaultStorage;
    this.#prefsStorage = prefsStorage;
    this.#fetchImpl = fetchImpl;
    this.#kdfIter = kdfIter;
  }

  /**
   * Loads encrypted vault envelope & non-sensitive prefs from disk without decrypting.
   */
  async init() {
    const rawPrefs = await this.#prefsStorage.readText();
    if (rawPrefs) {
      try {
        const parsed = JSON.parse(rawPrefs);
        if (parsed && typeof parsed === 'object') {
          this.#prefs = {
            ...defaultPrefs(),
            ...parsed,
            autoLockMinutes: clampAutoLockMinutes(parsed.autoLockMinutes ?? 15),
            postureBaseline: isValidBaseline(parsed.postureBaseline) ? parsed.postureBaseline : null,
            syncConfig: sanitizeSyncConfigForDisk(parsed.syncConfig)
          };
        }
      } catch {
        this.#prefs = defaultPrefs();
      }
    }

    const rawVault = await this.#vaultStorage.readText();
    if (rawVault) {
      const check = validateImportBackup(rawVault);
      if (check.valid && check.vault) {
        this.#vault = check.vault;
      } else {
        throw new Error(`Stored vault failed integrity check: ${check.errors.join(' ')}`);
      }
    }
    this.#updateSyncStatusFromConfig();
  }

  #updateSyncStatusFromConfig() {
    if (!this.#prefs.syncConfig.enabled || !isSyncConfigured(this.#prefs.syncConfig)) {
      this.#syncStatus = {
        state: 'offline_only',
        lastSyncedAtMs: this.#syncStatus.lastSyncedAtMs,
        message: 'Offline-only encrypted mode'
      };
    } else if (!this.#authSession) {
      this.#syncStatus = {
        state: 'auth_required',
        lastSyncedAtMs: this.#syncStatus.lastSyncedAtMs,
        message: 'Sign in required for Spark sync'
      };
    }
  }

  hasVault() {
    return this.#vault !== null;
  }

  isUnlocked() {
    return this.#key !== null && this.#state !== null && this.#rules !== null;
  }

  getActiveUid() {
    if (!this.#vault) return null;
    return this.#vault.cloudUid || this.#vault.vaultUid;
  }

  getPrefs() {
    return structuredClone(this.#prefs);
  }

  getSyncStatus() {
    return structuredClone(this.#syncStatus);
  }

  /**
   * Safe public status returned even when locked — zero habit data ever exposed.
   */
  getPublicStatus() {
    const pendingChanges = this.#vault
      ? Object.values(this.#vault.docs).filter((d) => d?.localDirty).length
      : 0;
    return {
      hasVault: this.hasVault(),
      unlocked: this.isUnlocked(),
      pendingChanges,
      syncStatus: this.getSyncStatus(),
      prefs: {
        theme: this.#prefs.theme,
        privacyHideTitle: this.#prefs.privacyHideTitle,
        privacyHideDetails: this.#prefs.privacyHideDetails,
        autoLockMinutes: this.#prefs.autoLockMinutes,
        dimmerEnabled: this.#prefs.dimmerEnabled,
        launchAtLogin: this.#prefs.launchAtLogin,
        showDockWhenOpen: this.#prefs.showDockWhenOpen,
        watchdogEnabled: this.#prefs.watchdogEnabled,
        pinned: this.#prefs.pinned,
        syncEnabled: this.#prefs.syncConfig.enabled && isSyncConfigured(this.#prefs.syncConfig),
        syncProjectId: this.#prefs.syncConfig.projectId,
        syncEmail: this.#prefs.syncConfig.email
      },
      postureBaseline: this.#prefs.postureBaseline ? { ...this.#prefs.postureBaseline } : null
    };
  }

  /**
   * Creates a fresh offline-first encrypted vault with initial state, rules, and today's log.
   */
  async createVault(passphrase, options = {}) {
    const nowMs = options.nowMs ?? Date.now();
    const uid = generateLocalUid();
    const iter = options.iter ?? this.#kdfIter;
    const { profile, key } = await createProfileEnvelope(passphrase, uid, { iter });
    const vault = createEmptyLocalVault({ vaultUid: uid, cloudUid: null, profile, createdAtMs: nowMs });

    const rules = createDefaultRulesPayload(nowMs);
    if (options.skinType) rules.skinType = options.skinType;
    if (options.anchors) rules.anchors = { ...rules.anchors, ...options.anchors };

    const tz = rules.anchors.timezone || DEFAULT_TIMEZONE;
    const todayIso = getIstIsoDate(nowMs, tz);
    const todayDocKey = getIstLogDocId(nowMs, tz);
    const state = createDefaultStatePayload(todayIso, nowMs);
    const todayLog = createDefaultDailyLogPayload(todayIso, tz);

    this.#vault = vault;
    this.#key = key;
    this.#state = state;
    this.#rules = rules;
    this.#todayLog = todayLog;
    this.#todayDocKey = todayDocKey;

    await this.#encryptAndStoreDoc('rules_v1', rules, nowMs);
    await this.#encryptAndStoreDoc('state_current', state, nowMs);
    await this.#encryptAndStoreDoc(todayDocKey, todayLog, nowMs);
    await this.#persistVault();
    await this.#persistPrefs();

    return this.getSnapshot();
  }

  /**
   * Verifies passphrase and decrypts core vault documents into RAM.
   * Returns { ok: false, error: 'Wrong passphrase' } on auth failure without leaking metadata.
   */
  async unlock(passphrase, nowMs = Date.now()) {
    if (!this.#vault) {
      return { ok: false, error: 'No local vault exists yet.' };
    }
    const uid = this.getActiveUid();
    const check = await verifyPassphrase(passphrase, uid, this.#vault.profile);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }

    const key = check.key;
    const profileSalt = this.#vault.profile.saltB64;
    const profileIter = this.#vault.profile.iter;

    const rulesEntry = this.#vault.docs.rules_v1;
    const rules = rulesEntry
      ? await decryptVaultDoc({
          key,
          passphrase,
          uid,
          docKey: 'rules_v1',
          envelope: rulesEntry.envelope,
          profileSaltB64: profileSalt,
          profileIter
        })
      : createDefaultRulesPayload(nowMs);

    const tz = rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
    const todayIso = getIstIsoDate(nowMs, tz);
    const todayDocKey = getIstLogDocId(nowMs, tz);

    const stateEntry = this.#vault.docs.state_current;
    let state = stateEntry
      ? await decryptVaultDoc({
          key,
          passphrase,
          uid,
          docKey: 'state_current',
          envelope: stateEntry.envelope,
          profileSaltB64: profileSalt,
          profileIter
        })
      : createDefaultStatePayload(todayIso, nowMs);

    // Handle IST day rollover gracefully while carrying forward hair/workout/streak continuity.
    if (state.dateKey !== todayIso) {
      const rolled = createDefaultStatePayload(todayIso, nowMs);
      rolled.streakDays = state.streakDays ?? 0;
      rolled.glowUpDay = (state.glowUpDay ?? 1) + 1;
      rolled.hair = { ...(state.hair ?? rolled.hair) };
      rolled.workout.lastCompletedDate = state.workout?.lastCompletedDate ?? null;
      rolled.workout.missedStreak = state.workout?.completedToday ? 0 : (state.workout?.missedStreak ?? 0) + 1;
      rolled.workout.workoutId = state.workout?.workoutId ?? rolled.workout.workoutId;
      rolled.sleep.lastSleepAnchorHit = state.sleep?.lastSleepAnchorHit ?? null;
      state = rolled;
    }

    const logEntry = this.#vault.docs[todayDocKey];
    const todayLog = logEntry
      ? await decryptVaultDoc({
          key,
          passphrase,
          uid,
          docKey: todayDocKey,
          envelope: logEntry.envelope,
          profileSaltB64: profileSalt,
          profileIter
        })
      : createDefaultDailyLogPayload(todayIso, tz);

    this.#key = key;
    this.#rules = rules;
    this.#state = state;
    this.#todayLog = todayLog;
    this.#todayDocKey = todayDocKey;

    if (stateEntry && state.dateKey === todayIso) {
      // ensure dirty not set unnecessarily
    } else {
      await this.#encryptAndStoreDoc('state_current', state, nowMs);
      await this.#persistVault();
    }

    return { ok: true, snapshot: this.getSnapshot() };
  }

  /**
   * Immediately drops in-memory CryptoKey and clears decrypted state.
   * Sends best-effort inactive presence if previously signed in online.
   */
  lock() {
    this.#key = null;
    this.#state = null;
    this.#rules = null;
    this.#todayLog = null;
    this.#todayDocKey = null;
    this.#authSession = null;
  }

  /**
   * Returns a deep clone of unlocked state, rules, today's log, prefs, and sync status.
   */
  getSnapshot() {
    this.#assertUnlocked();
    return {
      state: structuredClone(this.#state),
      rules: structuredClone(this.#rules),
      todayLog: structuredClone(this.#todayLog),
      todayDocKey: this.#todayDocKey,
      prefs: this.getPrefs(),
      syncStatus: this.getSyncStatus(),
      pendingChanges: Object.values(this.#vault.docs).filter((d) => d?.localDirty).length
    };
  }

  #assertUnlocked() {
    if (!this.isUnlocked()) {
      throw new Error('Vault is locked.');
    }
  }

  async #encryptAndStoreDoc(docKey, payload, nowMs = Date.now()) {
    const uid = this.getActiveUid();
    const prevEntry = this.#vault.docs[docKey];
    const revision = Math.max(1, (prevEntry?.envelope?.revision ?? 0) + 1);
    const envelope = await encryptVaultDoc({
      key: this.#key,
      uid,
      docKey,
      payload,
      saltB64: this.#vault.profile.saltB64,
      iter: this.#vault.profile.iter,
      clientDevice: CLIENT_DEVICE,
      revision
    });
    this.#vault.docs[docKey] = {
      docKey,
      envelope,
      localDirty: true,
      syncedRevision: prevEntry?.syncedRevision ?? 0,
      updatedAtMs: nowMs
    };
  }

  async #persistVault() {
    if (!this.#vault) return;
    await this.#vaultStorage.writeText(JSON.stringify(this.#vault, null, 2));
  }

  async #persistPrefs() {
    await this.#prefsStorage.writeText(JSON.stringify(this.#prefs, null, 2));
  }

  /**
   * Persists a validated mutation to state_current and today's log_YYYY_MM_DD atomically.
   */
  async commitStateAndLog(nextState, nextLog, nowMs = Date.now()) {
    this.#assertUnlocked();
    const stateCheck = validateStatePayload(nextState);
    if (!stateCheck.valid) {
      throw new TypeError(`Invalid state update: ${stateCheck.errors.join(' ')}`);
    }
    const logCheck = validateDailyLogPayload(nextLog);
    if (!logCheck.valid) {
      throw new TypeError(`Invalid daily log update: ${logCheck.errors.join(' ')}`);
    }
    const tz = this.#rules?.anchors?.timezone ?? DEFAULT_TIMEZONE;
    const docKey = getIstLogDocId(nowMs, tz);

    this.#state = structuredClone(nextState);
    this.#todayLog = structuredClone(nextLog);
    this.#todayDocKey = docKey;

    await this.#encryptAndStoreDoc('state_current', this.#state, nowMs);
    await this.#encryptAndStoreDoc(docKey, this.#todayLog, nowMs);
    await this.#persistVault();
    return this.getSnapshot();
  }

  /**
   * Updates rules_v1 (anchors, skin type, targets) while unlocked.
   */
  async updateRules(partial, nowMs = Date.now()) {
    this.#assertUnlocked();
    const nextRules = {
      ...structuredClone(this.#rules),
      ...structuredClone(partial),
      anchors: {
        ...structuredClone(this.#rules.anchors),
        ...(partial.anchors ?? {})
      },
      updatedAtMs: nowMs
    };
    const check = validateRulesPayload(nextRules);
    if (!check.valid) {
      throw new TypeError(`Invalid rules update: ${check.errors.join(' ')}`);
    }
    this.#rules = nextRules;
    await this.#encryptAndStoreDoc('rules_v1', nextRules, nowMs);
    await this.#persistVault();
    return this.getSnapshot();
  }

  /**
   * Updates non-sensitive UI preferences (persists even when locked if explicitly invoked by user).
   */
  async updatePrefs(partial) {
    const allowedKeys = [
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
    const next = { ...this.#prefs };
    for (const k of allowedKeys) {
      if (partial[k] !== undefined) next[k] = partial[k];
    }
    next.autoLockMinutes = clampAutoLockMinutes(next.autoLockMinutes);
    this.#prefs = next;
    await this.#persistPrefs();
    return this.getPrefs();
  }

  /**
   * Persists ONLY the 3 numeric baseline calibration floats (or null to clear).
   */
  async savePostureBaseline(baseline) {
    if (baseline !== null && !isValidBaseline(baseline)) {
      throw new TypeError('Baseline must contain strictly { baselineWidthRatio, baselineCenterY, calibratedAt }.');
    }
    this.#prefs = {
      ...this.#prefs,
      postureBaseline: baseline
        ? {
            baselineWidthRatio: baseline.baselineWidthRatio,
            baselineCenterY: baseline.baselineCenterY,
            calibratedAt: baseline.calibratedAt
          }
        : null
    };
    await this.#persistPrefs();
    return this.#prefs.postureBaseline ? { ...this.#prefs.postureBaseline } : null;
  }

  /**
   * Stores strictly non-identifying scalar posture check summary inside encrypted state.
   */
  async recordPostureResult(result, nowMs = Date.now()) {
    this.#assertUnlocked();
    const nextState = structuredClone(this.#state);
    nextState.posture = {
      ...nextState.posture,
      lastCheckResult: {
        status: result.status,
        isDarkRoom: Boolean(result.isDarkRoom),
        warnings: [...(result.warnings ?? [])],
        checkedAt: result.checkedAt ?? nowMs
      }
    };
    if (result.isDarkRoom) {
      nextState.eyeCare = {
        ...nextState.eyeCare,
        darkRoomWarnings: (nextState.eyeCare?.darkRoomWarnings ?? 0) + 1
      };
    }
    nextState.updatedAtMs = nowMs;

    const nextLog = structuredClone(this.#todayLog);
    if (Array.isArray(result.warnings) && result.warnings.length > 0) {
      nextLog.events.push({
        eventId: `posture_${nowMs}_${bytesToHex(randomBytes(3))}`,
        tsMs: nowMs,
        pillar: result.isDarkRoom ? 'eye_care_screen' : 'posture_breaks',
        type: 'nudge_shown',
        trigger: result.warnings.join(',').slice(0, 64),
        sourceDevice: CLIENT_DEVICE,
        severity: 'firm'
      });
    }
    return this.commitStateAndLog(nextState, nextLog, nowMs);
  }

  /**
   * Appends ONLY sanitized non-identifying watchdog trigger codes to the encrypted daily log.
   * Never accepts raw bundle IDs, app names, or window titles.
   */
  async recordAggregatedTrigger(triggerRecord, nowMs = Date.now()) {
    this.#assertUnlocked();
    const safe = sanitizeTriggerForLog(triggerRecord);
    if (!safe) return null;
    const nextLog = structuredClone(this.#todayLog);
    nextLog.events.push({
      eventId: `wd_${safe.triggerCode}_${nowMs}_${bytesToHex(randomBytes(3))}`.slice(0, 80),
      tsMs: safe.tsMs ?? nowMs,
      pillar: safe.pillar,
      type: 'nudge_shown',
      trigger: safe.triggerCode,
      sourceDevice: CLIENT_DEVICE,
      severity: safe.severity
    });
    if (nextLog.events.length > 1000) {
      nextLog.events = nextLog.events.slice(nextLog.events.length - 1000);
    }
    this.#todayLog = nextLog;
    await this.#encryptAndStoreDoc(this.#todayDocKey, nextLog, nowMs);
    await this.#persistVault();
    return safe;
  }

  /**
   * Produces a safe encrypted `.vgb.json` backup (zero plaintext secrets).
   */
  exportEncryptedBackup(nowMs = Date.now()) {
    if (!this.#vault) {
      throw new Error('No vault to export.');
    }
    return prepareExportBackup(this.#vault, nowMs);
  }

  /**
   * Validates and replaces the local encrypted vault, locking immediately so user unlocks with backup passphrase.
   */
  async importEncryptedBackup(jsonString) {
    const check = validateImportBackup(jsonString);
    if (!check.valid || !check.vault) {
      throw new TypeError(`Invalid encrypted backup: ${check.errors.join(' ')}`);
    }
    this.lock();
    this.#vault = check.vault;
    await this.#persistVault();
    return this.getPublicStatus();
  }

  /**
   * Permanently wipes RAM key, local encrypted vault, and preferences.
   */
  async wipeAll() {
    this.lock();
    this.#vault = null;
    this.#prefs = defaultPrefs();
    await this.#vaultStorage.remove();
    await this.#prefsStorage.remove();
    this.#syncStatus = { state: 'offline_only', lastSyncedAtMs: null, message: 'Local data wiped' };
  }

  /**
   * Updates Spark sync config (no passwords or tokens are written to disk!).
   */
  async configureSync(config) {
    const clean = sanitizeSyncConfigForDisk(config);
    this.#prefs = {
      ...this.#prefs,
      syncConfig: clean
    };
    if (!clean.enabled) {
      this.#authSession = null;
    }
    await this.#persistPrefs();
    this.#updateSyncStatusFromConfig();
    return this.getSyncStatus();
  }

  /**
   * Signs into (or creates) Firebase Auth email/password account via zero-SDK REST v1
   * and migrates localUid -> cloudUid AAD across all encrypted docs if needed.
   */
  async signInCloud({ email, password, mode = 'signin', nowMs = Date.now() }) {
    this.#assertUnlocked();
    const cfg = this.#prefs.syncConfig;
    if (!cfg.enabled || !isSyncConfigured(cfg)) {
      throw new Error('Enable and configure Firebase apiKey and projectId first.');
    }
    const authFn = mode === 'signup' ? signUp : signInWithPassword;
    const session = await authFn({
      apiKey: cfg.apiKey,
      email,
      password,
      fetchImpl: this.#fetchImpl
    });

    this.#authSession = {
      uid: session.uid,
      idToken: session.idToken,
      refreshToken: session.refreshToken,
      expiresAtMs: nowMs + session.expiresInSec * 1000
    };
    this.#prefs.syncConfig.email = session.email || email;
    await this.#persistPrefs();

    // Migrate AAD from localUid -> real Firebase cloudUid before uploading!
    if (this.#vault.cloudUid !== session.uid) {
      await this.#reEncryptVaultForUid(session.uid, nowMs);
    }

    this.#syncStatus = {
      state: 'ready',
      lastSyncedAtMs: this.#syncStatus.lastSyncedAtMs,
      message: `Signed in as ${this.#prefs.syncConfig.email}`
    };
    return this.getSyncStatus();
  }

  /**
   * Re-encrypts verifier + every local vault document under a new AAD uid with fresh 12-byte IVs.
   */
  async #reEncryptVaultForUid(newUid, nowMs) {
    const oldUid = this.getActiveUid();
    const encoder = new TextEncoder();
    const verifierEnc = await encryptBytes(
      this.#key,
      encoder.encode(VERIFIER_PLAINTEXT),
      buildAad(newUid, 'meta/profile:verifier')
    );

    const newDocs = {};
    for (const [docKey, entry] of Object.entries(this.#vault.docs)) {
      const plaintext = await decryptVaultDoc({
        key: this.#key,
        uid: oldUid,
        docKey,
        envelope: entry.envelope,
        profileSaltB64: this.#vault.profile.saltB64,
        profileIter: this.#vault.profile.iter
      });
      const newEnv = await encryptVaultDoc({
        key: this.#key,
        uid: newUid,
        docKey,
        payload: plaintext,
        saltB64: this.#vault.profile.saltB64,
        iter: this.#vault.profile.iter,
        clientDevice: CLIENT_DEVICE,
        revision: Math.max(1, entry.envelope.revision)
      });
      newDocs[docKey] = {
        docKey,
        envelope: newEnv,
        localDirty: true,
        syncedRevision: 0,
        updatedAtMs: nowMs
      };
    }

    this.#vault.cloudUid = newUid;
    this.#vault.profile = {
      ...this.#vault.profile,
      verifierIvB64: verifierEnc.ivB64,
      verifierCiphertextB64: verifierEnc.ciphertextB64,
      updatedAtMs: nowMs
    };
    this.#vault.docs = newDocs;
    await this.#persistVault();
  }

  async #ensureValidToken(nowMs = Date.now()) {
    if (!this.#authSession) return null;
    if (nowMs < this.#authSession.expiresAtMs - 60_000) {
      return this.#authSession.idToken;
    }
    const refreshed = await refreshIdToken({
      apiKey: this.#prefs.syncConfig.apiKey,
      refreshToken: this.#authSession.refreshToken,
      fetchImpl: this.#fetchImpl
    });
    this.#authSession = {
      uid: refreshed.uid || this.#authSession.uid,
      idToken: refreshed.idToken,
      refreshToken: refreshed.refreshToken,
      expiresAtMs: nowMs + refreshed.expiresInSec * 1000
    };
    return this.#authSession.idToken;
  }

  /**
   * Offline-safe pull-merge-push sync using exact firestore.rules REST v1 :commit payloads.
   */
  async syncNow(nowMs = Date.now()) {
    if (!this.#prefs.syncConfig.enabled || !isSyncConfigured(this.#prefs.syncConfig)) {
      this.#syncStatus = { state: 'offline_only', lastSyncedAtMs: this.#syncStatus.lastSyncedAtMs, message: 'Offline-only encrypted mode' };
      return this.getSyncStatus();
    }
    if (!this.isUnlocked() || !this.#authSession) {
      this.#syncStatus = { state: 'auth_required', lastSyncedAtMs: this.#syncStatus.lastSyncedAtMs, message: 'Unlock and sign in to sync' };
      return this.getSyncStatus();
    }

    const projectId = this.#prefs.syncConfig.projectId;
    const uid = this.#authSession.uid;

    try {
      const idToken = await this.#ensureValidToken(nowMs);

      // 1. Ensure meta/profile exists remotely (never overwrite createdAt!)
      const remoteProfile = await getDoc({
        projectId,
        idToken,
        docPath: `users/${uid}/meta/profile`,
        fetchImpl: this.#fetchImpl
      });
      if (!remoteProfile) {
        const cleanProfile = stripLocalWrapperForCloud('profile', this.#vault.profile);
        await commitProfileCreate({
          projectId,
          idToken,
          uid,
          profileEnvelope: cleanProfile,
          fetchImpl: this.#fetchImpl
        });
      }

      // 2. Pull, merge, re-encrypt, and commit state_current, rules_v1, and today's log_YYYY_MM_DD
      const docsToSync = [
        { docKey: 'state_current', localPayload: this.#state, merge: mergeStatePayloads },
        { docKey: 'rules_v1', localPayload: this.#rules, merge: mergeRulesPayloads },
        { docKey: this.#todayDocKey, localPayload: this.#todayLog, merge: mergeDailyLogPayloads }
      ];

      let mergedAny = false;
      for (const spec of docsToSync) {
        const remote = await getDoc({
          projectId,
          idToken,
          docPath: `users/${uid}/vault/${spec.docKey}`,
          fetchImpl: this.#fetchImpl
        });

        let finalPayload = spec.localPayload;
        const localEntry = this.#vault.docs[spec.docKey];
        const localRev = localEntry?.envelope?.revision ?? 0;
        let remoteRev = 0;

        if (remote && remote.data) {
          remoteRev = remote.data.revision ?? 0;
          const remotePlain = await decryptVaultDoc({
            key: this.#key,
            uid,
            docKey: spec.docKey,
            envelope: remote.data,
            profileSaltB64: this.#vault.profile.saltB64,
            profileIter: this.#vault.profile.iter
          });
          finalPayload = spec.merge(spec.localPayload, remotePlain);
          mergedAny = true;
        }

        const commitRev = nextRevision(localRev, remoteRev);
        const envelope = await encryptVaultDoc({
          key: this.#key,
          uid,
          docKey: spec.docKey,
          payload: finalPayload,
          saltB64: this.#vault.profile.saltB64,
          iter: this.#vault.profile.iter,
          clientDevice: CLIENT_DEVICE,
          revision: commitRev
        });
        const cleanVaultDoc = stripLocalWrapperForCloud('vault', envelope);

        await commitVaultDoc({
          projectId,
          idToken,
          uid,
          docId: spec.docKey,
          vaultEnvelope: cleanVaultDoc,
          previousRevision: remoteRev > 0 ? remoteRev : undefined,
          fetchImpl: this.#fetchImpl
        });

        this.#vault.docs[spec.docKey] = {
          docKey: spec.docKey,
          envelope,
          localDirty: false,
          syncedRevision: commitRev,
          updatedAtMs: nowMs
        };

        if (spec.docKey === 'state_current') this.#state = finalPayload;
        if (spec.docKey === 'rules_v1') this.#rules = finalPayload;
        if (spec.docKey === this.#todayDocKey) this.#todayLog = finalPayload;
      }

      await this.#persistVault();
      this.#syncStatus = {
        state: mergedAny ? 'conflict_merged' : 'synced',
        lastSyncedAtMs: nowMs,
        message: mergedAny ? 'Synced & merged with cloud' : 'Synced'
      };
      return this.getSyncStatus();
    } catch (err) {
      const code = err?.code;
      const msg = err instanceof Error ? err.message : 'Sync failed';
      this.#syncStatus = {
        state: code === 'auth_expired' ? 'auth_required' : 'offline_error',
        lastSyncedAtMs: this.#syncStatus.lastSyncedAtMs,
        message: msg
      };
      return this.getSyncStatus();
    }
  }

  /**
   * Sends throttled presence/{deviceId} heartbeat matching firestore.rules (4 or 6 exact keys).
   * Safe to call on lock/suspend before dropping auth session.
   */
  async sendPresence(isActive, anchorInfo = null, nowMs = Date.now()) {
    if (!this.#prefs.syncConfig.enabled || !isSyncConfigured(this.#prefs.syncConfig)) {
      return { sent: false, reason: 'offline_only' };
    }
    if (!this.#authSession) {
      return { sent: false, reason: 'no_session' };
    }
    const unchanged = this.#lastPresenceSent.isActive === Boolean(isActive);
    if (unchanged && nowMs - this.#lastPresenceSent.tsMs < PRESENCE_MIN_INTERVAL_MS) {
      return { sent: false, reason: 'throttled' };
    }

    const projectId = this.#prefs.syncConfig.projectId;
    const uid = this.#authSession.uid;
    const deviceId = this.#prefs.deviceId;
    const idToken = this.#authSession.idToken;

    const baseDoc = {
      schemaVersion: SCHEMA_VERSION,
      clientDevice: CLIENT_DEVICE,
      isActive: Boolean(isActive)
    };

    if (isActive && anchorInfo && this.#key) {
      const statusPayload = {
        schemaVersion: SCHEMA_VERSION,
        activeAnchor: String(anchorInfo.phase || 'daytime_focus').slice(0, 40),
        label: String(anchorInfo.label || 'Active').slice(0, 60),
        updatedAtMs: nowMs
      };
      if (validatePresenceStatusPayload(statusPayload).valid) {
        const enc = await encryptPresenceStatus({
          key: this.#key,
          uid,
          deviceId,
          status: statusPayload
        });
        baseDoc.ivB64 = enc.ivB64;
        baseDoc.ciphertextB64 = enc.ciphertextB64;
      }
    }

    const cleanPresence = stripLocalWrapperForCloud('presence', baseDoc);
    try {
      await commitPresence({
        projectId,
        idToken,
        uid,
        deviceId,
        presenceEnvelope: cleanPresence,
        fetchImpl: this.#fetchImpl
      });
      this.#lastPresenceSent = { isActive: Boolean(isActive), tsMs: nowMs };
      return { sent: true };
    } catch {
      return { sent: false, reason: 'network_error' };
    }
  }
}

/**
 * VitalGuard Encrypted Vault Orchestrator (zero React/DOM imports, Node 22 testable).
 * Coordinates shared/lib crypto, localVault, conflictMerge, schemas & firestoreRest
 * behind an injectable storage adapter (IndexedDB in browser, in-memory fake in Node tests).
 */

import {
  DEFAULT_ITER,
  DEFAULT_TIMEZONE,
  bytesToHex,
  commitPresence,
  commitProfileCreate,
  commitVaultDoc,
  commitWrites,
  createEmptyLocalVault,
  createProfileEnvelope,
  decryptVaultDoc,
  deleteDoc,
  encryptPresenceStatus,
  encryptVaultDoc,
  generateLocalUid,
  getDoc,
  getIstIsoDate,
  getIstLogDocId,
  isSyncConfigured,
  listCollection,
  mergeDailyLogPayloads,
  mergeRulesPayloads,
  mergeStatePayloads,
  nextRevision,
  prepareExportBackup,
  randomBytes,
  refreshIdToken,
  rotateVaultEnvelopes,
  signInWithPassword,
  signUp,
  stripLocalWrapperForCloud,
  validateDailyLogPayload,
  validateImportBackup,
  validatePresenceDoc,
  validateRulesPayload,
  validateStatePayload,
  verifyPassphrase,
  buildProfileUpdateWrite,
  buildVaultDocWrite
} from '../../../shared/lib/index.mjs';
import type {
  AuthSession,
  ClientDevice,
  DailyLogPayload,
  LocalVaultDocEntry,
  LocalVaultRecord,
  ProfileEnvelope,
  RulesPayload,
  SparkConfig,
  StatePayload,
  VaultEnvelope
} from '../../../shared/lib/index.mjs';
import {
  createInitialDailyLog,
  createInitialRules,
  createInitialState,
  ensureCurrentDayState
} from './habitEngine.ts';

export type SyncBadgeState =
  | 'offline_local'
  | 'synced'
  | 'syncing'
  | 'pending_dirty'
  | 'auth_required'
  | 'error';

export interface VaultStorageAdapter {
  loadVault(): Promise<LocalVaultRecord | null>;
  saveVault(vault: LocalVaultRecord): Promise<void>;
  clearVault(): Promise<void>;
  loadTelemetry?(key: string): Promise<unknown>;
  saveTelemetry?(key: string, value: unknown): Promise<void>;
  clearTelemetry?(): Promise<void>;
}

export interface VaultStoreOptions {
  storage: VaultStorageAdapter;
  fetchImpl?: typeof fetch;
  clientDevice?: ClientDevice;
  syncDebounceMs?: number;
  defaultIter?: number;
  nowFn?: () => number;
}

export interface VaultStatusSnapshot {
  initialized: boolean;
  locked: boolean;
  vaultUid: string | null;
  cloudUid: string | null;
  deviceId: string;
  syncState: SyncBadgeState;
  lastSyncAtMs: number | null;
  lastError: string | null;
  dirtyDocKeys: string[];
  hasCloudConfig: boolean;
  cloudSignedIn: boolean;
  signedInEmail: string | null;
  revisions: Record<string, number>;
}

export function createInMemoryVaultStorage(): VaultStorageAdapter {
  let vault: LocalVaultRecord | null = null;
  const telemetry = new Map<string, unknown>();
  return {
    async loadVault() {
      return vault ? JSON.parse(JSON.stringify(vault)) : null;
    },
    async saveVault(nextVault) {
      vault = JSON.parse(JSON.stringify(nextVault));
    },
    async clearVault() {
      vault = null;
    },
    async loadTelemetry(key) {
      return telemetry.has(key) ? JSON.parse(JSON.stringify(telemetry.get(key))) : null;
    },
    async saveTelemetry(key, value) {
      telemetry.set(key, JSON.parse(JSON.stringify(value)));
    },
    async clearTelemetry() {
      telemetry.clear();
    }
  };
}

function generateDeviceId(prefix = 'web'): string {
  return `${prefix}_${bytesToHex(randomBytes(6))}`;
}

function extractCloudProfile(profile: ProfileEnvelope & { createdAtMs?: number; updatedAtMs?: number }): ProfileEnvelope {
  return stripLocalWrapperForCloud('profile', profile as unknown as Record<string, unknown>);
}

export class VaultStore {
  private storage: VaultStorageAdapter;
  private fetchImpl: typeof fetch | undefined;
  private clientDevice: ClientDevice;
  private syncDebounceMs: number;
  private defaultIter: number;
  private nowFn: () => number;

  private vault: LocalVaultRecord | null = null;
  private key: CryptoKey | null = null;
  private state: StatePayload | null = null;
  private rules: RulesPayload | null = null;
  private dailyLog: DailyLogPayload | null = null;
  private recentLogs: Record<string, DailyLogPayload> = {};
  private deviceId: string = generateDeviceId('web');

  private sparkConfig: SparkConfig | null = null;
  private authSession: AuthSession | null = null;
  private authObtainedAtMs = 0;

  private syncState: SyncBadgeState = 'offline_local';
  private lastSyncAtMs: number | null = null;
  private lastError: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private syncInFlight: Promise<void> | null = null;

  constructor(options: VaultStoreOptions) {
    this.storage = options.storage;
    this.fetchImpl = options.fetchImpl;
    this.clientDevice = options.clientDevice ?? 'web';
    this.syncDebounceMs = options.syncDebounceMs ?? 1500;
    this.defaultIter = options.defaultIter ?? DEFAULT_ITER;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  private getActiveUid(): string {
    if (!this.vault) throw new Error('Vault is not initialized.');
    return this.vault.cloudUid ?? this.vault.vaultUid;
  }

  async loadMetadata(): Promise<VaultStatusSnapshot> {
    this.vault = await this.storage.loadVault();
    if (this.storage.loadTelemetry) {
      const savedDeviceId = await this.storage.loadTelemetry('device_id');
      if (typeof savedDeviceId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(savedDeviceId)) {
        this.deviceId = savedDeviceId;
      } else if (this.storage.saveTelemetry) {
        await this.storage.saveTelemetry('device_id', this.deviceId);
      }
    }
    this.refreshSyncState();
    return this.getStatus();
  }

  setSparkConfig(config: SparkConfig | null): void {
    this.sparkConfig = isSyncConfigured(config) ? config : null;
    this.refreshSyncState();
  }

  getSparkConfig(): SparkConfig | null {
    return this.sparkConfig;
  }

  getUnlockedData(): {
    state: StatePayload | null;
    rules: RulesPayload | null;
    dailyLog: DailyLogPayload | null;
    recentLogs: Record<string, DailyLogPayload>;
  } {
    return {
      state: this.state,
      rules: this.rules,
      dailyLog: this.dailyLog,
      recentLogs: this.recentLogs
    };
  }

  getStatus(): VaultStatusSnapshot {
    const revisions: Record<string, number> = {};
    const dirtyDocKeys: string[] = [];
    if (this.vault) {
      for (const [docKey, entry] of Object.entries(this.vault.docs)) {
        revisions[docKey] = entry.envelope.revision;
        if (entry.localDirty) dirtyDocKeys.push(docKey);
      }
    }
    return {
      initialized: this.vault !== null,
      locked: this.key === null,
      vaultUid: this.vault?.vaultUid ?? null,
      cloudUid: this.vault?.cloudUid ?? null,
      deviceId: this.deviceId,
      syncState: this.syncState,
      lastSyncAtMs: this.lastSyncAtMs,
      lastError: this.lastError,
      dirtyDocKeys,
      hasCloudConfig: isSyncConfigured(this.sparkConfig),
      cloudSignedIn: this.authSession !== null,
      signedInEmail: this.authSession?.email ?? null,
      revisions
    };
  }

  private refreshSyncState(): void {
    if (!this.vault?.cloudUid || !isSyncConfigured(this.sparkConfig)) {
      this.syncState = 'offline_local';
      return;
    }
    if (!this.authSession) {
      this.syncState = 'auth_required';
      return;
    }
    const hasDirty = Object.values(this.vault.docs).some((d) => d.localDirty);
    this.syncState = hasDirty ? 'pending_dirty' : 'synced';
  }

  async initializeNewVault(
    passphrase: string,
    options?: {
      iter?: number;
      skinType?: 'oily_acne_prone' | 'combo_normal';
      anchors?: Partial<RulesPayload['anchors']>;
    }
  ): Promise<{ state: StatePayload; rules: RulesPayload; dailyLog: DailyLogPayload }> {
    if (passphrase.length < 8) {
      throw new Error('Passphrase must be at least 8 characters.');
    }
    const nowMs = this.nowFn();
    const localUid = generateLocalUid();
    const iter = options?.iter ?? this.defaultIter;
    const { profile, key } = await createProfileEnvelope(passphrase, localUid, { iter });

    const vault = createEmptyLocalVault({
      vaultUid: localUid,
      cloudUid: null,
      profile,
      createdAtMs: nowMs
    });

    const rules = createInitialRules(nowMs);
    if (options?.skinType) rules.skinType = options.skinType;
    if (options?.anchors) {
      rules.anchors = { ...rules.anchors, ...options.anchors };
    }
    const tz = rules.anchors.timezone || DEFAULT_TIMEZONE;
    const todayIso = getIstIsoDate(nowMs, tz);
    const state = createInitialState(nowMs, tz);
    const dailyLog = createInitialDailyLog(todayIso, tz, nowMs);
    const todayLogKey = getIstLogDocId(nowMs, tz);

    this.vault = vault;
    this.key = key;
    this.rules = rules;
    this.state = state;
    this.dailyLog = dailyLog;
    this.recentLogs = { [todayIso]: dailyLog };

    await this.writeLocalEncryptedDoc('rules_v1', rules, false);
    await this.writeLocalEncryptedDoc('state_current', state, false);
    await this.writeLocalEncryptedDoc(todayLogKey, dailyLog, false);
    await this.storage.saveVault(this.vault);
    if (this.storage.saveTelemetry) {
      await this.storage.saveTelemetry('device_id', this.deviceId);
    }

    this.lastError = null;
    this.refreshSyncState();
    return { state, rules, dailyLog };
  }

  async unlock(
    passphrase: string
  ): Promise<{ ok: true; state: StatePayload; rules: RulesPayload; dailyLog: DailyLogPayload } | { ok: false; error: string }> {
    const loaded = await this.storage.loadVault();
    if (!loaded) {
      return { ok: false, error: 'No local vault found.' };
    }
    const activeUid = loaded.cloudUid ?? loaded.vaultUid;
    const verification = await verifyPassphrase(passphrase, activeUid, extractCloudProfile(loaded.profile));
    if (!verification.ok) {
      return { ok: false, error: 'Wrong passphrase' };
    }

    const key = verification.key;
    const rulesEntry = loaded.docs['rules_v1'];
    const stateEntry = loaded.docs['state_current'];
    const nowMs = this.nowFn();

    const rules = rulesEntry
      ? await decryptVaultDoc<RulesPayload>({
          key,
          passphrase,
          uid: activeUid,
          docKey: 'rules_v1',
          envelope: rulesEntry.envelope,
          profileSaltB64: loaded.profile.saltB64,
          profileIter: loaded.profile.iter
        })
      : createInitialRules(nowMs);

    const tz = rules.anchors.timezone || DEFAULT_TIMEZONE;
    const todayIso = getIstIsoDate(nowMs, tz);
    const todayLogKey = getIstLogDocId(nowMs, tz);

    const loadedState = stateEntry
      ? await decryptVaultDoc<StatePayload>({
          key,
          passphrase,
          uid: activeUid,
          docKey: 'state_current',
          envelope: stateEntry.envelope,
          profileSaltB64: loaded.profile.saltB64,
          profileIter: loaded.profile.iter
        })
      : createInitialState(nowMs, tz);

    const rolled = ensureCurrentDayState(loadedState, rules, nowMs);

    const recentLogs: Record<string, DailyLogPayload> = {};
    const logKeys = Object.keys(loaded.docs).filter((k) => k.startsWith('log_')).sort().slice(-7);
    for (const logKey of logKeys) {
      const entry = loaded.docs[logKey];
      if (!entry) continue;
      const decLog = await decryptVaultDoc<DailyLogPayload>({
        key,
        passphrase,
        uid: activeUid,
        docKey: logKey,
        envelope: entry.envelope,
        profileSaltB64: loaded.profile.saltB64,
        profileIter: loaded.profile.iter
      });
      recentLogs[decLog.date] = decLog;
    }

    const dailyLog = recentLogs[todayIso] ?? createInitialDailyLog(todayIso, tz, nowMs);
    recentLogs[todayIso] = dailyLog;

    this.vault = loaded;
    this.key = key;
    this.rules = rules;
    this.state = rolled.state;
    this.dailyLog = dailyLog;
    this.recentLogs = recentLogs;
    this.lastError = null;

    if (rolled.rolledOver || !stateEntry || !rulesEntry || !loaded.docs[todayLogKey]) {
      await this.writeLocalEncryptedDoc('rules_v1', rules, false);
      await this.writeLocalEncryptedDoc('state_current', rolled.state, false);
      await this.writeLocalEncryptedDoc(todayLogKey, dailyLog, false);
      await this.storage.saveVault(this.vault);
    }

    this.refreshSyncState();
    return { ok: true, state: rolled.state, rules, dailyLog };
  }

  lock(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.key = null;
    this.state = null;
    this.rules = null;
    this.dailyLog = null;
    this.recentLogs = {};
    this.authSession = null;
    this.authObtainedAtMs = 0;
    this.refreshSyncState();
  }

  private async writeLocalEncryptedDoc(
    docKey: string,
    payload: unknown,
    scheduleSync: boolean
  ): Promise<LocalVaultDocEntry> {
    if (!this.vault || !this.key) {
      throw new Error('Vault is locked.');
    }
    const existing = this.vault.docs[docKey];
    const nextRev = nextRevision(existing?.envelope.revision ?? 0, existing?.syncedRevision ?? 0);
    const activeUid = this.getActiveUid();
    const envelope = await encryptVaultDoc({
      key: this.key,
      uid: activeUid,
      docKey,
      payload,
      saltB64: this.vault.profile.saltB64,
      iter: this.vault.profile.iter,
      clientDevice: this.clientDevice,
      revision: nextRev
    });
    const entry: LocalVaultDocEntry = {
      docKey,
      envelope,
      localDirty: true,
      syncedRevision: existing?.syncedRevision ?? 0,
      updatedAtMs: this.nowFn()
    };
    this.vault.docs[docKey] = entry;
    await this.storage.saveVault(this.vault);
    this.refreshSyncState();
    if (scheduleSync) {
      this.scheduleCloudSync();
    }
    return entry;
  }

  async saveState(nextState: StatePayload): Promise<void> {
    const check = validateStatePayload(nextState);
    if (!check.valid) throw new Error(`Invalid state payload: ${check.errors.join(' ')}`);
    this.state = nextState;
    await this.writeLocalEncryptedDoc('state_current', nextState, true);
  }

  async saveRules(nextRules: RulesPayload): Promise<void> {
    const check = validateRulesPayload(nextRules);
    if (!check.valid) throw new Error(`Invalid rules payload: ${check.errors.join(' ')}`);
    this.rules = nextRules;
    await this.writeLocalEncryptedDoc('rules_v1', nextRules, true);
  }

  async saveDailyLog(nextLog: DailyLogPayload): Promise<void> {
    const check = validateDailyLogPayload(nextLog);
    if (!check.valid) throw new Error(`Invalid daily log payload: ${check.errors.join(' ')}`);
    this.dailyLog = nextLog;
    this.recentLogs[nextLog.date] = nextLog;
    const logKey = `log_${nextLog.date.replaceAll('-', '_')}`;
    await this.writeLocalEncryptedDoc(logKey, nextLog, true);
  }

  private scheduleCloudSync(): void {
    if (!this.vault?.cloudUid || !this.authSession || !isSyncConfigured(this.sparkConfig)) {
      return;
    }
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.syncNow().catch(() => {});
    }, this.syncDebounceMs);
  }

  private async ensureFreshIdToken(): Promise<AuthSession> {
    if (!this.authSession || !this.sparkConfig?.apiKey) {
      throw new Error('Sign in to Firebase Spark first.');
    }
    const elapsedSec = (this.nowFn() - this.authObtainedAtMs) / 1000;
    if (elapsedSec > Math.max(60, this.authSession.expiresInSec - 120)) {
      const refreshed = await refreshIdToken({
        apiKey: this.sparkConfig.apiKey,
        refreshToken: this.authSession.refreshToken,
        fetchImpl: this.fetchImpl
      });
      this.authSession = { ...refreshed, email: this.authSession.email };
      this.authObtainedAtMs = this.nowFn();
    }
    return this.authSession;
  }

  /**
   * Links a Firebase Spark account and re-encrypts ALL local docs from localUid AAD to real Firebase uid AAD.
   * If remote meta/profile already exists on sign-in, verifies passphrase against it and merges cleanly.
   */
  async linkCloudAccount(params: {
    sparkConfig: SparkConfig;
    email: string;
    password: string;
    passphrase: string;
    mode: 'sign_up' | 'sign_in';
  }): Promise<VaultStatusSnapshot> {
    if (!this.vault || !this.key) {
      throw new Error('Unlock your local vault before linking cloud sync.');
    }
    if (!isSyncConfigured(params.sparkConfig) || !params.sparkConfig.apiKey || !params.sparkConfig.projectId) {
      throw new Error('Firebase Spark config requires valid apiKey and projectId.');
    }

    this.setSparkConfig(params.sparkConfig);
    this.syncState = 'syncing';
    this.lastError = null;

    const session =
      params.mode === 'sign_up'
        ? await signUp({
            apiKey: params.sparkConfig.apiKey,
            email: params.email.trim(),
            password: params.password,
            fetchImpl: this.fetchImpl
          })
        : await signInWithPassword({
            apiKey: params.sparkConfig.apiKey,
            email: params.email.trim(),
            password: params.password,
            fetchImpl: this.fetchImpl
          });

    this.authSession = session;
    this.authObtainedAtMs = this.nowFn();
    const realUid = session.uid;
    const oldUid = this.getActiveUid();
    const projectId = params.sparkConfig.projectId;

    const remoteProfileDoc = await getDoc({
      projectId,
      idToken: session.idToken,
      docPath: `users/${realUid}/meta/profile`,
      fetchImpl: this.fetchImpl
    });

    if (remoteProfileDoc) {
      const remoteProfile = remoteProfileDoc.data as ProfileEnvelope;
      const verified = await verifyPassphrase(params.passphrase, realUid, remoteProfile);
      if (!verified.ok) {
        this.authSession = null;
        this.syncState = 'error';
        this.lastError = 'Remote vault passphrase does not match.';
        throw new Error('Remote vault exists with a different passphrase.');
      }

      // Decrypt all current local docs using oldUid/oldKey, switch to remote profile/key under realUid.
      const localPayloads: Record<string, unknown> = {};
      for (const [docKey, entry] of Object.entries(this.vault.docs)) {
        localPayloads[docKey] = await decryptVaultDoc({
          key: this.key,
          passphrase: params.passphrase,
          uid: oldUid,
          docKey,
          envelope: entry.envelope,
          profileSaltB64: this.vault.profile.saltB64,
          profileIter: this.vault.profile.iter
        });
      }

      const nowMs = this.nowFn();
      this.vault = {
        format: this.vault.format,
        vaultUid: this.vault.vaultUid,
        cloudUid: realUid,
        profile: {
          ...stripLocalWrapperForCloud('profile', remoteProfile as unknown as Record<string, unknown>),
          createdAtMs: nowMs,
          updatedAtMs: nowMs
        },
        docs: {}
      };
      this.key = verified.key;

      for (const [docKey, payload] of Object.entries(localPayloads)) {
        await this.writeLocalEncryptedDoc(docKey, payload, false);
      }

      await this.syncNow();
      return this.getStatus();
    }

    // No remote profile yet: re-encrypt profile + every local doc with fresh 12-byte IVs under realUid AAD.
    const verifiedOld = await verifyPassphrase(
      params.passphrase,
      oldUid,
      extractCloudProfile(this.vault.profile)
    );
    if (!verifiedOld.ok) {
      this.authSession = null;
      this.syncState = 'error';
      this.lastError = 'Wrong vault passphrase.';
      throw new Error('Wrong vault passphrase.');
    }

    const oldDocs = this.vault.docs;
    const decryptedDocs: Array<{ docKey: string; payload: unknown; revision: number }> = [];
    for (const [docKey, entry] of Object.entries(oldDocs)) {
      const payload = await decryptVaultDoc({
        key: this.key,
        passphrase: params.passphrase,
        uid: oldUid,
        docKey,
        envelope: entry.envelope,
        profileSaltB64: this.vault.profile.saltB64,
        profileIter: this.vault.profile.iter
      });
      decryptedDocs.push({ docKey, payload, revision: entry.envelope.revision });
    }

    const { profile: newProfile, key: newKey } = await createProfileEnvelope(params.passphrase, realUid, {
      iter: this.vault.profile.iter
    });
    const nowMs = this.nowFn();

    await commitProfileCreate({
      projectId,
      idToken: session.idToken,
      uid: realUid,
      profileEnvelope: newProfile,
      fetchImpl: this.fetchImpl
    });

    const newDocs: Record<string, LocalVaultDocEntry> = {};
    for (const item of decryptedDocs) {
      const envelope = await encryptVaultDoc({
        key: newKey,
        uid: realUid,
        docKey: item.docKey,
        payload: item.payload,
        saltB64: newProfile.saltB64,
        iter: newProfile.iter,
        clientDevice: this.clientDevice,
        revision: Math.max(1, item.revision)
      });
      await commitVaultDoc({
        projectId,
        idToken: session.idToken,
        uid: realUid,
        docId: item.docKey,
        vaultEnvelope: stripLocalWrapperForCloud('vault', envelope),
        fetchImpl: this.fetchImpl
      });
      newDocs[item.docKey] = {
        docKey: item.docKey,
        envelope,
        localDirty: false,
        syncedRevision: envelope.revision,
        updatedAtMs: nowMs
      };
    }

    this.vault = {
      format: this.vault.format,
      vaultUid: this.vault.vaultUid,
      cloudUid: realUid,
      profile: {
        ...newProfile,
        createdAtMs: nowMs,
        updatedAtMs: nowMs
      },
      docs: newDocs
    };
    this.key = newKey;
    await this.storage.saveVault(this.vault);
    await this.pushPresenceHeartbeat(projectId, session.idToken, realUid, true);
    this.lastSyncAtMs = nowMs;
    this.refreshSyncState();
    return this.getStatus();
  }

  /**
   * Sign into an already-synced Firebase Spark profile on a fresh browser/device
   * without creating a throwaway local vault first.
   */
  async signInExistingCloudAccount(params: {
    sparkConfig: SparkConfig;
    email: string;
    password: string;
    passphrase: string;
  }): Promise<VaultStatusSnapshot> {
    if (!isSyncConfigured(params.sparkConfig) || !params.sparkConfig.apiKey || !params.sparkConfig.projectId) {
      throw new Error('Enter valid Firebase API Key and Project ID.');
    }
    if (!params.email.trim() || !params.password || !params.passphrase) {
      throw new Error('Fill in email, Firebase password, and VitalGuard passphrase.');
    }

    const prevVault = this.vault;
    const prevKey = this.key;
    const prevSession = this.authSession;
    const prevObtained = this.authObtainedAtMs;
    const prevConfig = this.sparkConfig;

    this.syncState = 'syncing';
    this.lastError = null;

    try {
      const session = await signInWithPassword({
        apiKey: params.sparkConfig.apiKey.trim(),
        email: params.email.trim(),
        password: params.password,
        fetchImpl: this.fetchImpl
      });
      const realUid = session.uid;
      const projectId = params.sparkConfig.projectId.trim();

      const remoteProfileDoc = await getDoc({
        projectId,
        idToken: session.idToken,
        docPath: `users/${realUid}/meta/profile`,
        fetchImpl: this.fetchImpl
      });
      if (!remoteProfileDoc) {
        throw new Error('No synced VitalGuard profile found for this account yet.');
      }

      const remoteProfile = remoteProfileDoc.data as ProfileEnvelope;
      const verified = await verifyPassphrase(params.passphrase, realUid, remoteProfile);
      if (!verified.ok) {
        throw new Error('Wrong VitalGuard passphrase for this synced account.');
      }

      const nowMs = this.nowFn();
      const nextVault = createEmptyLocalVault({
        vaultUid: generateLocalUid(),
        cloudUid: realUid,
        profile: {
          ...stripLocalWrapperForCloud('profile', remoteProfile as unknown as Record<string, unknown>),
          createdAtMs: nowMs,
          updatedAtMs: nowMs
        },
        createdAtMs: nowMs
      });

      this.setSparkConfig(params.sparkConfig);
      this.authSession = session;
      this.authObtainedAtMs = nowMs;
      this.vault = nextVault;
      this.key = verified.key;

      await this.syncNow();
      if (this.storage.saveTelemetry) {
        await this.storage.saveTelemetry('device_id', this.deviceId);
      }
      const unlocked = await this.unlock(params.passphrase);
      if (!unlocked.ok) {
        throw new Error(unlocked.error);
      }
      return this.getStatus();
    } catch (err) {
      this.vault = prevVault;
      this.key = prevKey;
      this.authSession = prevSession;
      this.authObtainedAtMs = prevObtained;
      this.sparkConfig = prevConfig;
      this.syncState = 'error';
      this.lastError = err instanceof Error ? err.message : 'Cloud sign-in failed.';
      throw err;
    }
  }

  private async pushPresenceHeartbeat(
    projectId: string,
    idToken: string,
    uid: string,
    isActive: boolean
  ): Promise<void> {
    if (!this.key) return;
    const encrypted = await encryptPresenceStatus({
      key: this.key,
      uid,
      deviceId: this.deviceId,
      status: {
        schemaVersion: 1,
        activeAnchor: this.state?.meals.lateNightLocked ? 'kitchen_lock' : 'active',
        label: isActive ? 'Web active' : 'Web locked',
        updatedAtMs: this.nowFn()
      }
    });
    const presencePayload = {
      schemaVersion: 1 as const,
      clientDevice: this.clientDevice,
      isActive,
      ivB64: encrypted.ivB64,
      ciphertextB64: encrypted.ciphertextB64
    };
    const check = validatePresenceDoc(presencePayload, { requireTimestamps: false, deviceId: this.deviceId });
    if (!check.valid) return;
    await commitPresence({
      projectId,
      idToken,
      uid,
      deviceId: this.deviceId,
      presenceEnvelope: presencePayload,
      fetchImpl: this.fetchImpl
    });
  }

  async syncNow(): Promise<VaultStatusSnapshot> {
    if (this.syncInFlight) {
      await this.syncInFlight;
      return this.getStatus();
    }
    if (!this.vault || !this.key || !this.vault.cloudUid || !isSyncConfigured(this.sparkConfig)) {
      this.refreshSyncState();
      return this.getStatus();
    }
    const projectId = this.sparkConfig!.projectId!;
    const uid = this.vault.cloudUid;

    const run = async (): Promise<void> => {
      this.syncState = 'syncing';
      this.lastError = null;
      const session = await this.ensureFreshIdToken();

      const remoteDocs = await listCollection({
        projectId,
        idToken: session.idToken,
        collectionPath: `users/${uid}/vault`,
        pageSize: 100,
        fetchImpl: this.fetchImpl
      });

      const remoteMap = new Map<string, { env: VaultEnvelope; updateTime: string | null }>();
      for (const item of remoteDocs) {
        remoteMap.set(item.id, { env: item.data as VaultEnvelope, updateTime: item.updateTime });
      }

      const allDocKeys = new Set<string>([...Object.keys(this.vault!.docs), ...remoteMap.keys()]);
      const nowMs = this.nowFn();

      for (const docKey of allDocKeys) {
        const localEntry = this.vault!.docs[docKey];
        const remoteRecord = remoteMap.get(docKey);

        const localPayload = localEntry
          ? await decryptVaultDoc<unknown>({
              key: this.key!,
              uid,
              docKey,
              envelope: localEntry.envelope,
              profileSaltB64: this.vault!.profile.saltB64,
              profileIter: this.vault!.profile.iter
            })
          : null;

        const remotePayload = remoteRecord
          ? await decryptVaultDoc<unknown>({
              key: this.key!,
              uid,
              docKey,
              envelope: remoteRecord.env,
              profileSaltB64: this.vault!.profile.saltB64,
              profileIter: this.vault!.profile.iter
            })
          : null;

        let merged: unknown = localPayload ?? remotePayload;
        if (docKey === 'state_current') {
          merged = mergeStatePayloads(localPayload as StatePayload | null, remotePayload as StatePayload | null);
          this.state = merged as StatePayload;
        } else if (docKey === 'rules_v1') {
          merged = mergeRulesPayloads(localPayload as RulesPayload | null, remotePayload as RulesPayload | null);
          this.rules = merged as RulesPayload;
        } else if (docKey.startsWith('log_')) {
          merged = mergeDailyLogPayloads(localPayload as DailyLogPayload | null, remotePayload as DailyLogPayload | null);
          const mergedLog = merged as DailyLogPayload;
          this.recentLogs[mergedLog.date] = mergedLog;
          if (this.dailyLog && mergedLog.date === this.dailyLog.date) {
            this.dailyLog = mergedLog;
          }
        }

        const needsUpload =
          localEntry?.localDirty ||
          !remoteRecord ||
          JSON.stringify(merged) !== JSON.stringify(remotePayload);

        if (needsUpload) {
          const remoteRev = remoteRecord?.env.revision ?? 0;
          const localRev = localEntry?.envelope.revision ?? 0;
          const revision = nextRevision(localRev, remoteRev);
          const envelope = await encryptVaultDoc({
            key: this.key!,
            uid,
            docKey,
            payload: merged,
            saltB64: this.vault!.profile.saltB64,
            iter: this.vault!.profile.iter,
            clientDevice: this.clientDevice,
            revision
          });
          await commitVaultDoc({
            projectId,
            idToken: session.idToken,
            uid,
            docId: docKey,
            vaultEnvelope: stripLocalWrapperForCloud('vault', envelope),
            previousRevision: remoteRecord ? remoteRev : undefined,
            updateTime: remoteRecord?.updateTime ?? undefined,
            fetchImpl: this.fetchImpl
          });
          this.vault!.docs[docKey] = {
            docKey,
            envelope,
            localDirty: false,
            syncedRevision: revision,
            updatedAtMs: nowMs
          };
        } else if (remoteRecord) {
          this.vault!.docs[docKey] = {
            docKey,
            envelope: stripLocalWrapperForCloud('vault', remoteRecord.env),
            localDirty: false,
            syncedRevision: remoteRecord.env.revision,
            updatedAtMs: nowMs
          };
        }
      }

      await this.storage.saveVault(this.vault!);
      await this.pushPresenceHeartbeat(projectId, session.idToken, uid, true);
      this.lastSyncAtMs = nowMs;
      this.refreshSyncState();
    };

    this.syncInFlight = run()
      .catch((err: unknown) => {
        this.syncState = 'error';
        this.lastError = err instanceof Error ? err.message : 'Sync failed.';
        throw err;
      })
      .finally(() => {
        this.syncInFlight = null;
      });

    await this.syncInFlight;
    return this.getStatus();
  }

  async rotatePassphrase(
    oldPassphrase: string,
    newPassphrase: string,
    newIter?: number
  ): Promise<VaultStatusSnapshot> {
    if (!this.vault) throw new Error('Vault not initialized.');
    if (newPassphrase.length < 8) throw new Error('New passphrase must be at least 8 characters.');

    const uid = this.getActiveUid();
    const vaultDocs = Object.entries(this.vault.docs).map(([docKey, entry]) => ({
      docKey,
      envelope: stripLocalWrapperForCloud('vault', entry.envelope)
    }));

    const rotated = await rotateVaultEnvelopes({
      oldPassphrase,
      newPassphrase,
      uid,
      oldProfile: extractCloudProfile(this.vault.profile),
      vaultDocs,
      newIter: newIter ?? this.vault.profile.iter,
      clientDevice: this.clientDevice
    });

    const nowMs = this.nowFn();
    const isCloud = Boolean(this.vault.cloudUid && this.authSession && isSyncConfigured(this.sparkConfig));

    if (isCloud) {
      const session = await this.ensureFreshIdToken();
      const projectId = this.sparkConfig!.projectId!;
      for (const batch of rotated.batches) {
        const writes: Array<Record<string, unknown>> = batch.vaultDocs.map((doc) => {
          const prev = this.vault!.docs[doc.docKey]?.syncedRevision;
          return buildVaultDocWrite(projectId, uid, doc.docKey, doc.envelope, {
            previousRevision: prev && prev >= 1 ? prev : undefined
          });
        });
        if (batch.includeProfileUpdate) {
          writes.push(buildProfileUpdateWrite(projectId, uid, rotated.newProfile));
        }
        await commitWrites({
          projectId,
          idToken: session.idToken,
          writes,
          fetchImpl: this.fetchImpl
        });
      }
    }

    const updatedDocs: Record<string, LocalVaultDocEntry> = {};
    for (const item of rotated.rotatedDocs) {
      updatedDocs[item.docKey] = {
        docKey: item.docKey,
        envelope: item.envelope,
        localDirty: !isCloud,
        syncedRevision: isCloud ? item.envelope.revision : this.vault.docs[item.docKey]?.syncedRevision ?? 0,
        updatedAtMs: nowMs
      };
    }

    this.vault = {
      ...this.vault,
      profile: {
        ...rotated.newProfile,
        createdAtMs: this.vault.profile.createdAtMs,
        updatedAtMs: nowMs
      },
      docs: updatedDocs
    };
    this.key = rotated.newKey;
    await this.storage.saveVault(this.vault);
    if (isCloud) {
      await this.pushPresenceHeartbeat(this.sparkConfig!.projectId!, this.authSession!.idToken, uid, true);
      this.lastSyncAtMs = nowMs;
    }
    this.refreshSyncState();
    return this.getStatus();
  }

  exportEncryptedBackup(): { filename: string; json: string } {
    if (!this.vault) throw new Error('No vault to export.');
    const prepared = prepareExportBackup(this.vault, this.nowFn());
    return { filename: prepared.filename, json: prepared.json };
  }

  async importEncryptedBackup(
    rawJson: string,
    passphrase: string
  ): Promise<{ state: StatePayload; rules: RulesPayload; dailyLog: DailyLogPayload }> {
    const check = validateImportBackup(rawJson);
    if (!check.valid || !check.vault) {
      throw new Error(`Invalid backup: ${check.errors.join(' ')}`);
    }
    const imported = check.vault as LocalVaultRecord;
    const activeUid = imported.cloudUid ?? imported.vaultUid;
    const verified = await verifyPassphrase(passphrase, activeUid, extractCloudProfile(imported.profile));
    if (!verified.ok) {
      throw new Error('Wrong passphrase for this backup file.');
    }
    await this.storage.saveVault(imported);
    this.vault = imported;
    const unlocked = await this.unlock(passphrase);
    if (!unlocked.ok) {
      throw new Error(unlocked.error);
    }
    return { state: unlocked.state, rules: unlocked.rules, dailyLog: unlocked.dailyLog };
  }

  signOutCloud(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.authSession = null;
    this.authObtainedAtMs = 0;
    this.refreshSyncState();
  }

  async wipeAllData(options?: { includeCloud?: boolean }): Promise<void> {
    if (options?.includeCloud) {
      if (!this.vault?.cloudUid || !isSyncConfigured(this.sparkConfig)) {
        throw new Error('Cloud sync is not linked; wipe locally instead.');
      }
      if (!this.authSession) {
        throw new Error('Sign in to Firebase Spark first before deleting remote cloud data.');
      }
      const session = await this.ensureFreshIdToken();
      const projectId = this.sparkConfig!.projectId!;
      const uid = this.vault.cloudUid;
      const remoteVaultDocs = await listCollection({
        projectId,
        idToken: session.idToken,
        collectionPath: `users/${uid}/vault`,
        pageSize: 100,
        fetchImpl: this.fetchImpl
      });
      for (const doc of remoteVaultDocs) {
        await deleteDoc({
          projectId,
          idToken: session.idToken,
          docPath: `users/${uid}/vault/${doc.id}`,
          fetchImpl: this.fetchImpl
        });
      }
      await deleteDoc({
        projectId,
        idToken: session.idToken,
        docPath: `users/${uid}/presence/${this.deviceId}`,
        fetchImpl: this.fetchImpl
      }).catch(() => {});
      await deleteDoc({
        projectId,
        idToken: session.idToken,
        docPath: `users/${uid}/meta/profile`,
        fetchImpl: this.fetchImpl
      }).catch(() => {});
    }

    await this.storage.clearVault();
    if (this.storage.clearTelemetry) {
      await this.storage.clearTelemetry();
    }
    this.vault = null;
    this.lock();
    this.lastSyncAtMs = null;
    this.lastError = null;
  }
}

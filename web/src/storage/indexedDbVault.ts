/**
 * VitalGuard IndexedDB Encrypted Vault Storage Adapter
 * Database: "vitalguard-vault-v1"
 * Object stores: meta, vault (encrypted envelopes ONLY), queue, local_telemetry (strictly local).
 * Zero plaintext habits, zero passphrases, zero exported AES key bytes ever persisted.
 */

import type { LocalVaultDocEntry, LocalVaultRecord } from '../../../shared/lib/index.mjs';
import type { VaultStorageAdapter } from '../core/vaultStore.ts';

export const IDB_NAME = 'vitalguard-vault-v1';
export const IDB_VERSION = 1;
export const STORE_META = 'meta';
export const STORE_VAULT = 'vault';
export const STORE_QUEUE = 'queue';
export const STORE_TELEMETRY = 'local_telemetry';

const META_RECORD_ID = 'vault_meta';

interface MetaRow {
  id: string;
  format: LocalVaultRecord['format'];
  vaultUid: string;
  cloudUid: string | null;
  profile: LocalVaultRecord['profile'];
}

interface QueueRow {
  docKey: string;
  queuedAtMs: number;
  revision: number;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT, { keyPath: 'docKey' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'docKey' });
      }
      if (!db.objectStoreNames.contains(STORE_TELEMETRY)) {
        db.createObjectStore(STORE_TELEMETRY, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB vault.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

function reqResult<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

export function createIndexedDbVaultStorage(): VaultStorageAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openVaultDb();
    }
    return dbPromise;
  };

  return {
    async loadVault(): Promise<LocalVaultRecord | null> {
      const db = await getDb();
      const tx = db.transaction([STORE_META, STORE_VAULT], 'readonly');
      const meta = await reqResult<MetaRow | undefined>(
        tx.objectStore(STORE_META).get(META_RECORD_ID)
      );
      if (!meta) {
        await txDone(tx);
        return null;
      }
      const docRows = await reqResult<LocalVaultDocEntry[]>(
        tx.objectStore(STORE_VAULT).getAll()
      );
      await txDone(tx);
      const docs: Record<string, LocalVaultDocEntry> = {};
      for (const row of docRows) {
        if (row && typeof row.docKey === 'string') {
          docs[row.docKey] = row;
        }
      }
      return {
        format: meta.format,
        vaultUid: meta.vaultUid,
        cloudUid: meta.cloudUid ?? null,
        profile: meta.profile,
        docs
      };
    },

    async saveVault(vault: LocalVaultRecord): Promise<void> {
      const db = await getDb();
      const tx = db.transaction([STORE_META, STORE_VAULT, STORE_QUEUE], 'readwrite');
      const metaStore = tx.objectStore(STORE_META);
      const vaultStore = tx.objectStore(STORE_VAULT);
      const queueStore = tx.objectStore(STORE_QUEUE);

      const metaRow: MetaRow = {
        id: META_RECORD_ID,
        format: vault.format,
        vaultUid: vault.vaultUid,
        cloudUid: vault.cloudUid ?? null,
        profile: vault.profile
      };
      metaStore.put(metaRow);

      vaultStore.clear();
      queueStore.clear();
      const nowMs = Date.now();
      for (const entry of Object.values(vault.docs)) {
        vaultStore.put(entry);
        if (entry.localDirty) {
          const queueRow: QueueRow = {
            docKey: entry.docKey,
            queuedAtMs: nowMs,
            revision: entry.envelope.revision
          };
          queueStore.put(queueRow);
        }
      }
      await txDone(tx);
    },

    async clearVault(): Promise<void> {
      const db = await getDb();
      const tx = db.transaction([STORE_META, STORE_VAULT, STORE_QUEUE], 'readwrite');
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_VAULT).clear();
      tx.objectStore(STORE_QUEUE).clear();
      await txDone(tx);
    },

    async loadTelemetry(key: string): Promise<unknown> {
      const db = await getDb();
      const tx = db.transaction([STORE_TELEMETRY], 'readonly');
      const row = await reqResult<{ key: string; value: unknown } | undefined>(
        tx.objectStore(STORE_TELEMETRY).get(key)
      );
      await txDone(tx);
      return row ? row.value : null;
    },

    async saveTelemetry(key: string, value: unknown): Promise<void> {
      const db = await getDb();
      const tx = db.transaction([STORE_TELEMETRY], 'readwrite');
      tx.objectStore(STORE_TELEMETRY).put({ key, value });
      await txDone(tx);
    },

    async clearTelemetry(): Promise<void> {
      const db = await getDb();
      const tx = db.transaction([STORE_TELEMETRY], 'readwrite');
      tx.objectStore(STORE_TELEMETRY).clear();
      await txDone(tx);
    }
  };
}

import type { ClientDevice, ProfileEnvelope, VaultEnvelope } from './crypto.d.ts';
import type { DailyLogPayload, RulesPayload, StatePayload, ValidationResult } from './schemas.d.ts';

export const LOCAL_VAULT_FORMAT: 'vitalguard-local-vault-v1';

export interface LocalProfileRecord extends ProfileEnvelope {
  createdAtMs: number;
  updatedAtMs: number;
}

export interface LocalVaultDocEntry {
  docKey: string;
  envelope: VaultEnvelope;
  localDirty: boolean;
  syncedRevision: number;
  updatedAtMs: number;
}

export interface LocalVaultRecord {
  format: 'vitalguard-local-vault-v1';
  vaultUid: string;
  cloudUid: string | null;
  profile: LocalProfileRecord;
  docs: Record<string, LocalVaultDocEntry>;
}

export function createDefaultStatePayload(dateIso?: string, nowMs?: number): StatePayload;
export function createDefaultRulesPayload(nowMs?: number): RulesPayload;
export function createDefaultDailyLogPayload(dateIso?: string, timezone?: string): DailyLogPayload;
export function createEmptyLocalVault(params: {
  vaultUid?: string;
  cloudUid?: string | null;
  profile: ProfileEnvelope;
  createdAtMs?: number;
}): LocalVaultRecord;
export function stripLocalWrapperForCloud(kind: 'profile', record: Record<string, any>): ProfileEnvelope;
export function stripLocalWrapperForCloud(kind: 'vault', record: Record<string, any>): VaultEnvelope;
export function stripLocalWrapperForCloud(
  kind: 'presence',
  record: Record<string, any>
): { schemaVersion: 1; clientDevice: ClientDevice; isActive: boolean; ivB64?: string; ciphertextB64?: string };
export function validateImportBackup(
  raw: string | Record<string, any>
): ValidationResult & { vault?: LocalVaultRecord };
export function prepareExportBackup(
  vault: LocalVaultRecord,
  nowMs?: number
): { filename: string; json: string; vault: LocalVaultRecord };

import type { ProfileEnvelope, VaultEnvelope } from './crypto.d.ts';

export const FIRESTORE_API_BASE: string;
export const AUTH_API_BASE: string;
export const TOKEN_API_BASE: string;
export const MAX_COMMIT_OPS: 500;

export interface SparkConfig {
  apiKey?: string;
  projectId?: string;
  authDomain?: string;
}

export interface AuthSession {
  uid: string;
  email?: string;
  idToken: string;
  refreshToken: string;
  expiresInSec: number;
}

export class FirestoreRestError extends Error {
  code: string;
  status: number;
  retryable: boolean;
  details: unknown;
  constructor(code: string, message: string, meta?: { status?: number; retryable?: boolean; details?: unknown });
}

export function isSyncConfigured(config: SparkConfig | null | undefined): boolean;
export function toFirestoreValue(value: unknown): Record<string, any>;
export function fromFirestoreValue(field: Record<string, any>): any;
export function toFirestoreFields(obj: Record<string, any>): Record<string, any>;
export function fromFirestoreFields(fields: Record<string, any>): Record<string, any>;
export function buildDocName(projectId: string, docPath: string): string;
export function buildProfileCreateWrite(projectId: string, uid: string, profileEnvelope: ProfileEnvelope): Record<string, any>;
export function buildProfileUpdateWrite(projectId: string, uid: string, profileEnvelope: ProfileEnvelope): Record<string, any>;
export function buildVaultDocWrite(
  projectId: string,
  uid: string,
  docId: string,
  vaultEnvelope: VaultEnvelope,
  options?: { previousRevision?: number; updateTime?: string }
): Record<string, any>;
export function buildPresenceWrite(
  projectId: string,
  uid: string,
  deviceId: string,
  presenceEnvelope: Record<string, any>
): Record<string, any>;
export function buildDeleteWrite(projectId: string, docPath: string): Record<string, any>;

export function signUp(params: {
  apiKey: string;
  email: string;
  password: string;
  fetchImpl?: typeof fetch;
}): Promise<AuthSession>;
export function signInWithPassword(params: {
  apiKey: string;
  email: string;
  password: string;
  fetchImpl?: typeof fetch;
}): Promise<AuthSession>;
export function refreshIdToken(params: {
  apiKey: string;
  refreshToken: string;
  fetchImpl?: typeof fetch;
}): Promise<AuthSession>;
export function getDoc(params: {
  projectId: string;
  idToken: string;
  docPath: string;
  fetchImpl?: typeof fetch;
}): Promise<{ name: string; data: Record<string, any>; createTime: string | null; updateTime: string | null } | null>;
export function listCollection(params: {
  projectId: string;
  idToken: string;
  collectionPath: string;
  pageSize?: number;
  fetchImpl?: typeof fetch;
}): Promise<Array<{ id: string; name: string; data: Record<string, any>; createTime: string | null; updateTime: string | null }>>;
export function commitWrites(params: {
  projectId: string;
  idToken: string;
  writes: Array<Record<string, any>>;
  fetchImpl?: typeof fetch;
}): Promise<{ commitTimes: string[]; writeResults: Array<Record<string, any>> }>;
export function commitProfileCreate(params: {
  projectId: string;
  idToken: string;
  uid: string;
  profileEnvelope: ProfileEnvelope;
  fetchImpl?: typeof fetch;
}): Promise<{ commitTimes: string[]; writeResults: Array<Record<string, any>> }>;
export function commitProfileUpdate(params: {
  projectId: string;
  idToken: string;
  uid: string;
  profileEnvelope: ProfileEnvelope;
  fetchImpl?: typeof fetch;
}): Promise<{ commitTimes: string[]; writeResults: Array<Record<string, any>> }>;
export function commitVaultDoc(params: {
  projectId: string;
  idToken: string;
  uid: string;
  docId: string;
  vaultEnvelope: VaultEnvelope;
  previousRevision?: number;
  updateTime?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ commitTimes: string[]; writeResults: Array<Record<string, any>> }>;
export function commitPresence(params: {
  projectId: string;
  idToken: string;
  uid: string;
  deviceId: string;
  presenceEnvelope: Record<string, any>;
  fetchImpl?: typeof fetch;
}): Promise<{ commitTimes: string[]; writeResults: Array<Record<string, any>> }>;
export function deleteDoc(params: {
  projectId: string;
  idToken: string;
  docPath: string;
  fetchImpl?: typeof fetch;
}): Promise<{ commitTimes: string[]; writeResults: Array<Record<string, any>> }>;

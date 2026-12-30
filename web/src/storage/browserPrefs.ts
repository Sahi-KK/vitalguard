/**
 * Non-sensitive UI preferences stored in localStorage.
 * NEVER stores passphrases, derived keys, Auth tokens, habit data, or telemetry.
 */

import type { SparkConfig } from '../../../shared/lib/index.mjs';

export type ThemePreference = 'light' | 'dark' | 'system';
export type LockScreenPrivacyMode = 'generic' | 'detailed';

export interface BrowserPrefs {
  theme: ThemePreference;
  lockScreenPrivacy: LockScreenPrivacyMode;
  autoLockMinutes: number;
  browserNotificationsEnabled: boolean;
  ambientDarkWarningEnabled: boolean;
  sparkConfig: SparkConfig | null;
}

const PREFS_KEY = 'vitalguard_ui_prefs_v1';

export function getEnvSparkConfig(): SparkConfig | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (!env) return null;
  const apiKey = env.VITE_FIREBASE_API_KEY?.trim() ?? '';
  const projectId = env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
  if (!apiKey || !projectId) return null;
  return { apiKey, projectId, authDomain: authDomain || undefined };
}

export function getDefaultBrowserPrefs(): BrowserPrefs {
  return {
    theme: 'light',
    lockScreenPrivacy: 'generic',
    autoLockMinutes: 15,
    browserNotificationsEnabled: false,
    ambientDarkWarningEnabled: true,
    sparkConfig: getEnvSparkConfig()
  };
}

export function loadBrowserPrefs(): BrowserPrefs {
  const defaults = getDefaultBrowserPrefs();
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<BrowserPrefs>;
    const theme: ThemePreference =
      parsed.theme === 'dark' || parsed.theme === 'system' || parsed.theme === 'light'
        ? parsed.theme
        : defaults.theme;
    const lockScreenPrivacy: LockScreenPrivacyMode =
      parsed.lockScreenPrivacy === 'detailed' ? 'detailed' : 'generic';
    const autoLockMinutes =
      typeof parsed.autoLockMinutes === 'number' &&
      Number.isFinite(parsed.autoLockMinutes) &&
      parsed.autoLockMinutes >= 1 &&
      parsed.autoLockMinutes <= 120
        ? Math.round(parsed.autoLockMinutes)
        : defaults.autoLockMinutes;
    const sparkConfig =
      parsed.sparkConfig &&
      typeof parsed.sparkConfig.apiKey === 'string' &&
      typeof parsed.sparkConfig.projectId === 'string' &&
      parsed.sparkConfig.apiKey.trim().length > 0 &&
      parsed.sparkConfig.projectId.trim().length > 0
        ? {
            apiKey: parsed.sparkConfig.apiKey.trim(),
            projectId: parsed.sparkConfig.projectId.trim(),
            authDomain: parsed.sparkConfig.authDomain?.trim() || undefined
          }
        : defaults.sparkConfig;
    return {
      theme,
      lockScreenPrivacy,
      autoLockMinutes,
      browserNotificationsEnabled: Boolean(parsed.browserNotificationsEnabled),
      ambientDarkWarningEnabled: parsed.ambientDarkWarningEnabled !== false,
      sparkConfig
    };
  } catch {
    return defaults;
  }
}

export function saveBrowserPrefs(prefs: BrowserPrefs): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Store ONLY safe UI settings & optional public Firebase web config (never secrets/auth tokens).
    const clean: BrowserPrefs = {
      theme: prefs.theme,
      lockScreenPrivacy: prefs.lockScreenPrivacy,
      autoLockMinutes: prefs.autoLockMinutes,
      browserNotificationsEnabled: prefs.browserNotificationsEnabled,
      ambientDarkWarningEnabled: prefs.ambientDarkWarningEnabled,
      sparkConfig: prefs.sparkConfig
        ? {
            apiKey: prefs.sparkConfig.apiKey ?? '',
            projectId: prefs.sparkConfig.projectId ?? '',
            authDomain: prefs.sparkConfig.authDomain
          }
        : null
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / private-browsing failures.
  }
}

export function clearBrowserPrefs(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(PREFS_KEY);
  } catch {
    // Ignore.
  }
}

export function applyThemeAttribute(theme: ThemePreference): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
}

import { useCallback, useEffect, useState } from 'react';
import type { NotificationActionId, ResolvedCoachTemplate } from '../../../shared/lib/index.mjs';
import type { LockScreenPrivacyMode } from '../storage/browserPrefs.ts';

export interface ToastItem {
  id: string;
  title: string;
  body: string;
  severity: 'gentle' | 'firm' | 'strict';
  templateId?: string;
  actions?: Array<{ id: NotificationActionId; label: string }>;
  createdAtMs: number;
}

export type BrowserPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

function getPermissionState(): BrowserPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as BrowserPermissionState;
}

export function useNotifications(params: {
  enabled: boolean;
  privacyMode: LockScreenPrivacyMode;
}) {
  const [permission, setPermission] = useState<BrowserPermissionState>(() => getPermissionState());
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    setPermission(getPermissionState());
  }, []);

  const requestPermission = useCallback(async (): Promise<BrowserPermissionState> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermission('unsupported');
      return 'unsupported';
    }
    try {
      const result = (await Notification.requestPermission()) as BrowserPermissionState;
      setPermission(result);
      return result;
    } catch {
      return getPermissionState();
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id' | 'createdAtMs'>) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const entry: ToastItem = { ...toast, id, createdAtMs: Date.now() };
      setToasts((prev) => [entry, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, toast.severity === 'strict' ? 14_000 : 7_000);
    },
    []
  );

  const notifyTemplate = useCallback(
    (template: ResolvedCoachTemplate, options?: { forceBrowser?: boolean }) => {
      // Always display in-app toast banner fallback so users never miss nudges.
      pushToast({
        title: template.title,
        body: template.body,
        severity: template.severity,
        templateId: template.id,
        actions: template.actionDescriptors.map((a) => ({ id: a.id, label: a.label }))
      });

      const shouldFireBrowser =
        (params.enabled || options?.forceBrowser) &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted';

      if (!shouldFireBrowser) return;

      // Privacy-safe lock screen mode strips habit/skin/craving details from OS banners.
      const title =
        params.privacyMode === 'generic'
          ? 'VitalGuard Private Check-in'
          : template.title;
      const body =
        params.privacyMode === 'generic'
          ? 'Open VitalGuard to review your private nudge (details hidden for privacy).'
          : `${template.body}\nWhy: ${template.why}`;

      try {
        new Notification(title, {
          body,
          icon: './icons/icon-192.png',
          badge: './icons/icon-192.png',
          tag: `vitalguard-${template.id}`,
          silent: template.severity === 'gentle'
        });
      } catch {
        // Some mobile browsers require ServiceWorkerRegistration.showNotification(); toast fallback already fired.
        if (navigator.serviceWorker?.controller) {
          navigator.serviceWorker.ready
            .then((reg) =>
              reg.showNotification(title, {
                body,
                icon: './icons/icon-192.png',
                tag: `vitalguard-${template.id}`
              })
            )
            .catch(() => {});
        }
      }
    },
    [params.enabled, params.privacyMode, pushToast]
  );

  return {
    permission,
    toasts,
    requestPermission,
    pushToast,
    dismissToast,
    notifyTemplate,
    backgroundNote:
      'Browser tabs that are closed or suspended by the OS cannot deliver background nudges. Install the ₹0 Android app or MacBook menu-bar app for always-on background watchdogs.'
  };
}

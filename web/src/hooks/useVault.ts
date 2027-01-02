import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DailyLogPayload,
  PillarId,
  RecoveryFix,
  RulesPayload,
  SparkConfig,
  StatePayload
} from '../../../shared/lib/index.mjs';
import {
  appendDailyEvent,
  completeRecoveryFix,
  completeWakeMission,
  completeWorkout,
  createHabitEvent,
  incrementLipBalm,
  logFaceTouchSlip,
  logSlipWithRecovery,
  logWater,
  markHairWashDone,
  markPillowcaseChanged,
  recordBreathingReset,
  recordDarkRoomWarning,
  recordEyeBreak,
  recordFirstPickupBlocked,
  recordSleepAnchorHit,
  recordStandBreak,
  startWindDown,
  toggleMeal,
  toggleOralStep,
  toggleSkincareStep,
  updateSteps
} from '../core/habitEngine.ts';
import type { QuietModeState } from '../core/scheduler.ts';
import { createDefaultQuietMode, shouldAutoResumeQuiet, snoozeNudge } from '../core/scheduler.ts';
import { VaultStore } from '../core/vaultStore.ts';
import type { VaultStatusSnapshot } from '../core/vaultStore.ts';
import { createIndexedDbVaultStorage } from '../storage/indexedDbVault.ts';

export interface LocalTelemetryState {
  lastWaterMs: number | null;
  lastEyeBreakMs: number | null;
  lastSitBreakMs: number | null;
  snoozedUntilById: Record<string, number>;
  snoozeCountById: Record<string, number>;
  quietMode: QuietModeState;
  ambientDarkRoom: boolean;
}

const DEFAULT_TELEMETRY: LocalTelemetryState = {
  lastWaterMs: null,
  lastEyeBreakMs: null,
  lastSitBreakMs: null,
  snoozedUntilById: {},
  snoozeCountById: {},
  quietMode: createDefaultQuietMode(),
  ambientDarkRoom: false
};

export function useVault(initialSparkConfig: SparkConfig | null) {
  const storageRef = useRef(createIndexedDbVaultStorage());
  const storeRef = useRef<VaultStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new VaultStore({
      storage: storageRef.current,
      clientDevice: 'web',
      syncDebounceMs: 1500
    });
  }

  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<VaultStatusSnapshot>(() => storeRef.current!.getStatus());
  const [state, setState] = useState<StatePayload | null>(null);
  const [rules, setRules] = useState<RulesPayload | null>(null);
  const [dailyLog, setDailyLog] = useState<DailyLogPayload | null>(null);
  const [recentLogs, setRecentLogs] = useState<Record<string, DailyLogPayload>>({});
  const [telemetry, setTelemetry] = useState<LocalTelemetryState>(DEFAULT_TELEMETRY);

  const syncSnapshot = useCallback(() => {
    const store = storeRef.current!;
    const data = store.getUnlockedData();
    setStatus(store.getStatus());
    setState(data.state);
    setRules(data.rules);
    setDailyLog(data.dailyLog);
    setRecentLogs({ ...data.recentLogs });
  }, []);

  const persistTelemetry = useCallback(async (next: LocalTelemetryState) => {
    setTelemetry(next);
    const save = storageRef.current.saveTelemetry;
    if (save) {
      await save('local_timers', next).catch(() => {});
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        storeRef.current!.setSparkConfig(initialSparkConfig);
        await storeRef.current!.loadMetadata();
        const loadedTel = await storageRef.current.loadTelemetry?.('local_timers');
        if (active && loadedTel && typeof loadedTel === 'object') {
          setTelemetry({ ...DEFAULT_TELEMETRY, ...(loadedTel as Partial<LocalTelemetryState>) });
        } else if (active) {
          const now = Date.now();
          setTelemetry({
            ...DEFAULT_TELEMETRY,
            lastWaterMs: now,
            lastEyeBreakMs: now,
            lastSitBreakMs: now
          });
        }
        if (active) {
          syncSnapshot();
          setReady(true);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to open encrypted vault storage.');
          setReady(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [initialSparkConfig, syncSnapshot]);

  // Auto-resume quiet mode cleanly when its timer expires.
  useEffect(() => {
    if (!telemetry.quietMode.active || telemetry.quietMode.untilMs === null) return;
    const check = () => {
      if (shouldAutoResumeQuiet(telemetry.quietMode, Date.now())) {
        persistTelemetry({ ...telemetry, quietMode: createDefaultQuietMode() });
      }
    };
    const id = window.setInterval(check, 10_000);
    return () => window.clearInterval(id);
  }, [telemetry, persistTelemetry]);

  const setSparkConfig = useCallback(
    (cfg: SparkConfig | null) => {
      storeRef.current!.setSparkConfig(cfg);
      setStatus(storeRef.current!.getStatus());
    },
    []
  );

  const initialize = useCallback(
    async (
      passphrase: string,
      options?: { skinType?: 'oily_acne_prone' | 'combo_normal'; anchors?: Partial<RulesPayload['anchors']> }
    ) => {
      setBusy(true);
      setError(null);
      try {
        await storeRef.current!.initializeNewVault(passphrase, options);
        const now = Date.now();
        await persistTelemetry({
          ...DEFAULT_TELEMETRY,
          lastWaterMs: now,
          lastEyeBreakMs: now,
          lastSitBreakMs: now
        });
        syncSnapshot();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create vault.';
        setError(msg);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [persistTelemetry, syncSnapshot]
  );

  const unlock = useCallback(
    async (passphrase: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await storeRef.current!.unlock(passphrase);
        if (!res.ok) {
          setError(res.error);
          return false;
        }
        syncSnapshot();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to unlock vault.';
        setError(msg);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [syncSnapshot]
  );

  const lock = useCallback(() => {
    storeRef.current!.lock();
    syncSnapshot();
  }, [syncSnapshot]);

  const applyMutation = useCallback(
    async (
      nextState: StatePayload,
      nextLog: DailyLogPayload,
      telemetryPatch?: Partial<LocalTelemetryState>
    ) => {
      const store = storeRef.current!;
      await store.saveState(nextState);
      await store.saveDailyLog(nextLog);
      if (telemetryPatch) {
        await persistTelemetry({ ...telemetry, ...telemetryPatch });
      }
      syncSnapshot();
    },
    [persistTelemetry, syncSnapshot, telemetry]
  );

  const actions = useMemo(() => {
    const requireUnlocked = () => {
      if (!state || !rules || !dailyLog) return null;
      return { state, rules, dailyLog };
    };

    return {
      addWater: async (amountMl = 250, trigger = 'quick_water') => {
        const u = requireUnlocked();
        if (!u) return;
        const now = Date.now();
        const res = logWater(u.state, amountMl, now, 'web', trigger);
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event), { lastWaterMs: now });
      },
      changeSteps: async (amount: number, mode: 'add' | 'set' = 'add') => {
        const u = requireUnlocked();
        if (!u) return;
        const res = updateSteps(u.state, amount, mode, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      setMeal: async (meal: 'breakfast' | 'lunch' | 'dinner' | 'lateNightLocked', value: boolean) => {
        const u = requireUnlocked();
        if (!u) return;
        const res = toggleMeal(u.state, meal, value, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      finishWorkout: async (workoutId: string): Promise<string | null> => {
        const u = requireUnlocked();
        if (!u) return null;
        const res = completeWorkout(u.state, workoutId, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
        return res.followUpHint;
      },
      setSkinStep: async (step: 'amDone' | 'spfReapplied' | 'postWorkoutWash' | 'pmDone', value: boolean) => {
        const u = requireUnlocked();
        if (!u) return;
        const res = toggleSkincareStep(u.state, step, value, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      applyLipBalm: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const res = incrementLipBalm(u.state, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      logFaceTouch: async (kind: 'face_touch' | 'chin_lean' | 'skin_pick' | 'lip_pick' = 'face_touch'): Promise<RecoveryFix | null> => {
        const u = requireUnlocked();
        if (!u) return null;
        const res = logFaceTouchSlip(u.state, kind, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
        return res.recoveryFix;
      },
      markHairWashed: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const res = markHairWashDone(u.state, Date.now(), 'web', u.rules.anchors.timezone);
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      markPillowcaseSwapped: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const res = markPillowcaseChanged(u.state, Date.now(), 'web', u.rules.anchors.timezone);
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      setOralStep: async (step: 'amBrush' | 'tongueClean' | 'pmBrush' | 'floss', value: boolean) => {
        const u = requireUnlocked();
        if (!u) return;
        const res = toggleOralStep(u.state, step, value, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      finishWakeMission: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const res = completeWakeMission(u.state, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      blockMorningPickup: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const res = recordFirstPickupBlocked(u.state, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      beginWindDown: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const res = startWindDown(u.state, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      logSleepAnchor: async (hit: boolean) => {
        const u = requireUnlocked();
        if (!u) return;
        const res = recordSleepAnchorHit(u.state, hit, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      logEyeBreak: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const now = Date.now();
        const res = recordEyeBreak(u.state, now, 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event), { lastEyeBreakMs: now });
      },
      flagDarkRoom: async (): Promise<RecoveryFix | null> => {
        const u = requireUnlocked();
        if (!u) return null;
        const res = recordDarkRoomWarning(u.state, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
        return res.recoveryFix;
      },
      logStandBreak: async () => {
        const u = requireUnlocked();
        if (!u) return;
        const now = Date.now();
        const res = recordStandBreak(u.state, now, 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event), { lastSitBreakMs: now });
      },
      logBreathing: async (protocolId: string) => {
        const u = requireUnlocked();
        if (!u) return;
        const res = recordBreathingReset(u.state, protocolId, Date.now(), 'web');
        await applyMutation(res.state, appendDailyEvent(u.dailyLog, res.event));
      },
      logPauseResisted: async (pillar: PillarId, trigger: string, note?: string) => {
        const u = requireUnlocked();
        if (!u) return;
        const ev = createHabitEvent({
          pillar,
          type: 'pause_resisted',
          trigger,
          nowMs: Date.now(),
          sourceDevice: 'web',
          severity: 'firm',
          note: note ?? 'Resisted urge after 60s friction pause.'
        });
        await applyMutation({ ...u.state, updatedAtMs: Date.now() }, appendDailyEvent(u.dailyLog, ev));
      },
      logSlip: async (pillar: PillarId, trigger: string, note: string) => {
        const u = requireUnlocked();
        if (!u) return { recoveryFix: null as RecoveryFix | null, followUpHint: null as string | null };
        const res = logSlipWithRecovery(u.state, u.dailyLog, pillar, trigger, note, Date.now(), 'web');
        await applyMutation(res.state, res.log);
        return { recoveryFix: res.recoveryFix, followUpHint: res.followUpHint };
      },
      markRecoveryDone: async (recoveryFixId: string, pillar: PillarId) => {
        const u = requireUnlocked();
        if (!u) return;
        const res = completeRecoveryFix(u.state, u.dailyLog, recoveryFixId, pillar, Date.now(), 'web');
        await applyMutation(res.state, res.log);
      },
      saveRules: async (nextRules: RulesPayload) => {
        await storeRef.current!.saveRules(nextRules);
        syncSnapshot();
      },
      snoozeTemplate: async (templateId: string) => {
        const res = snoozeNudge({
          templateId,
          snoozedUntilById: telemetry.snoozedUntilById,
          snoozeCountById: telemetry.snoozeCountById,
          nowMs: Date.now()
        });
        if (res.allowed) {
          await persistTelemetry({
            ...telemetry,
            snoozedUntilById: res.snoozedUntilById,
            snoozeCountById: res.snoozeCountById
          });
        }
        return res;
      },
      toggleQuietMode: async (durationMinutes: number | null, reason = 'Class / Focus Quiet Mode') => {
        if (durationMinutes === null) {
          await persistTelemetry({ ...telemetry, quietMode: createDefaultQuietMode() });
        } else {
          await persistTelemetry({
            ...telemetry,
            quietMode: {
              active: true,
              untilMs: Date.now() + durationMinutes * 60_000,
              reason
            }
          });
        }
      },
      setAmbientDarkRoom: async (active: boolean) => {
        await persistTelemetry({ ...telemetry, ambientDarkRoom: active });
      }
    };
  }, [applyMutation, dailyLog, persistTelemetry, rules, state, syncSnapshot, telemetry]);

  const cloud = useMemo(
    () => ({
      linkAccount: async (params: {
        sparkConfig: SparkConfig;
        email: string;
        password: string;
        passphrase: string;
        mode: 'sign_up' | 'sign_in';
      }) => {
        setBusy(true);
        setError(null);
        try {
          const snap = await storeRef.current!.linkCloudAccount(params);
          syncSnapshot();
          return snap;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Cloud link failed.';
          setError(msg);
          throw err;
        } finally {
          setBusy(false);
        }
      },
      signInFromCloud: async (params: {
        sparkConfig: SparkConfig;
        email: string;
        password: string;
        passphrase: string;
      }) => {
        setBusy(true);
        setError(null);
        try {
          const snap = await storeRef.current!.signInExistingCloudAccount(params);
          syncSnapshot();
          return snap;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Cloud sign-in failed.';
          setError(msg);
          throw err;
        } finally {
          setBusy(false);
        }
      },
      syncNow: async () => {
        setBusy(true);
        setError(null);
        try {
          const snap = await storeRef.current!.syncNow();
          syncSnapshot();
          return snap;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Sync failed.';
          setError(msg);
          throw err;
        } finally {
          setBusy(false);
        }
      },
      signOut: () => {
        storeRef.current!.signOutCloud();
        syncSnapshot();
      },
      rotatePassphrase: async (oldPass: string, newPass: string, iter?: number) => {
        setBusy(true);
        setError(null);
        try {
          const snap = await storeRef.current!.rotatePassphrase(oldPass, newPass, iter);
          syncSnapshot();
          return snap;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Rotation failed.';
          setError(msg);
          throw err;
        } finally {
          setBusy(false);
        }
      },
      exportBackup: () => storeRef.current!.exportEncryptedBackup(),
      importBackup: async (rawJson: string, passphrase: string) => {
        setBusy(true);
        setError(null);
        try {
          await storeRef.current!.importEncryptedBackup(rawJson, passphrase);
          syncSnapshot();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Backup import failed.';
          setError(msg);
          throw err;
        } finally {
          setBusy(false);
        }
      },
      wipeAll: async (includeCloud: boolean) => {
        setBusy(true);
        setError(null);
        try {
          await storeRef.current!.wipeAllData({ includeCloud });
          setTelemetry(DEFAULT_TELEMETRY);
          syncSnapshot();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erase failed.';
          setError(msg);
          throw err;
        } finally {
          setBusy(false);
        }
      }
    }),
    [syncSnapshot]
  );

  return {
    ready,
    busy,
    error,
    clearError: () => setError(null),
    status,
    state,
    rules,
    dailyLog,
    recentLogs,
    telemetry,
    setSparkConfig,
    initialize,
    unlock,
    lock,
    actions,
    cloud
  };
}

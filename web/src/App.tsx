import { useCallback, useEffect, useMemo, useState } from 'react';
import { getCoachTemplate } from '../../shared/lib/index.mjs';
import type { NotificationActionId, PillarId } from '../../shared/lib/index.mjs';
import { BreathingPlayer } from './components/BreathingPlayer.tsx';
import { Dialog } from './components/Dialog.tsx';
import { FrictionPauseModal } from './components/FrictionPauseModal.tsx';
import { Icon } from './components/Icon.tsx';
import type { IconName } from './components/Icon.tsx';
import { LockScreen } from './components/LockScreen.tsx';
import { ToastBanner } from './components/ToastBanner.tsx';
import { evaluateActiveNudges } from './core/scheduler.ts';
import { useIdleAutoLock } from './hooks/useIdleAutoLock.ts';
import { useIstClock } from './hooks/useIstClock.ts';
import { useNotifications } from './hooks/useNotifications.ts';
import type { ToastItem } from './hooks/useNotifications.ts';
import { useVault } from './hooks/useVault.ts';
import {
  applyThemeAttribute,
  clearBrowserPrefs,
  loadBrowserPrefs,
  saveBrowserPrefs
} from './storage/browserPrefs.ts';
import type { BrowserPrefs } from './storage/browserPrefs.ts';
import { PillarsView } from './views/PillarsView.tsx';
import { RulesView } from './views/RulesView.tsx';
import { RoutinesView } from './views/RoutinesView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { TodayView } from './views/TodayView.tsx';
import type { NavRoute } from './views/TodayView.tsx';
import { WorkoutView } from './views/WorkoutView.tsx';

type TopTab = 'today' | 'plan' | 'rules' | 'settings';
type PlanTab = 'habits' | 'routines' | 'workouts';

const NAV_ITEMS: Array<{ id: TopTab; label: string; icon: IconName }> = [
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'plan', label: 'Plan', icon: 'pillars' },
  { id: 'rules', label: 'Rules', icon: 'rules' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
];

interface PauseModalState {
  open: boolean;
  pillar: PillarId;
  trigger: string;
  headline: string;
  swapTags: string[];
}

export function App() {
  const [prefs, setPrefs] = useState<BrowserPrefs>(() => loadBrowserPrefs());
  const [tab, setTab] = useState<TopTab>('today');
  const [planTab, setPlanTab] = useState<PlanTab>('habits');
  const [breathingOpen, setBreathingOpen] = useState(false);

  const navigateTo = useCallback((target: NavRoute) => {
    if (target === 'pillars') {
      setTab('plan');
      setPlanTab('habits');
      return;
    }
    if (target === 'routines') {
      setTab('plan');
      setPlanTab('routines');
      return;
    }
    if (target === 'workout') {
      setTab('plan');
      setPlanTab('workouts');
      return;
    }
    setTab(target);
  }, []);
  const [pauseModal, setPauseModal] = useState<PauseModalState>({
    open: false,
    pillar: 'eating_snacking',
    trigger: 'craving_pause',
    headline: '60-Second Friction Pause',
    swapTags: ['swiggy', 'zomato', 'junk']
  });

  useEffect(() => {
    applyThemeAttribute(prefs.theme);
    saveBrowserPrefs(prefs);
  }, [prefs]);

  const vault = useVault(prefs.sparkConfig);
  const clock = useIstClock(vault.rules?.anchors);
  const notifications = useNotifications({
    enabled: prefs.browserNotificationsEnabled,
    privacyMode: prefs.lockScreenPrivacy
  });

  const handleUpdatePrefs = useCallback(
    (patch: Partial<BrowserPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        if (patch.sparkConfig !== undefined) {
          vault.setSparkConfig(patch.sparkConfig);
        }
        return next;
      });
    },
    [vault]
  );

  useIdleAutoLock({
    active: vault.ready && !vault.status.locked,
    timeoutMinutes: prefs.autoLockMinutes,
    onLock: vault.lock
  });

  const schedule = useMemo(() => {
    if (!vault.state || !vault.rules || !vault.dailyLog) return null;
    return evaluateActiveNudges({
      state: vault.state,
      rules: vault.rules,
      log: vault.dailyLog,
      nowMs: clock.nowMs,
      lastWaterMs: vault.telemetry.lastWaterMs,
      lastEyeBreakMs: vault.telemetry.lastEyeBreakMs,
      lastSitBreakMs: vault.telemetry.lastSitBreakMs,
      snoozedUntilById: vault.telemetry.snoozedUntilById,
      snoozeCountById: vault.telemetry.snoozeCountById,
      quietMode: vault.telemetry.quietMode,
      ambientDarkRoom: vault.telemetry.ambientDarkRoom
    });
  }, [vault.state, vault.rules, vault.dailyLog, vault.telemetry, clock.nowMs]);

  const openPause = useCallback(
    (params: { pillar: PillarId; trigger: string; headline: string; swapTags: string[] }) => {
      setPauseModal({ open: true, ...params });
    },
    []
  );

  const handleAlertAction = useCallback(
    async (templateId: string, actionId: NotificationActionId) => {
      const tpl = getCoachTemplate(templateId);
      if (actionId === 'WATER_FIRST') {
        await vault.actions.addWater(250, 'water_first_action');
        notifications.pushToast({ title: '+250 ml logged', body: 'Nice pause. Re-check urge in 5 minutes.', severity: 'gentle' });
        return;
      }
      if (actionId === 'PAUSE_60S') {
        openPause({
          pillar: tpl.pillar,
          trigger: templateId,
          headline: tpl.title,
          swapTags: tpl.swapTags.length > 0 ? tpl.swapTags : ['swiggy', 'zomato', 'junk']
        });
        return;
      }
      if (actionId === 'SNOOZE_10M') {
        const res = await vault.actions.snoozeTemplate(templateId);
        notifications.pushToast({
          title: res.allowed ? 'Snoozed 10m' : 'Cannot snooze',
          body: res.reason,
          severity: res.allowed ? 'gentle' : 'firm'
        });
        return;
      }
      if (actionId === 'LOG_SLIP_FIX') {
        const res = await vault.actions.logSlip(tpl.pillar, templateId, `Logged from nudge: ${tpl.title}`);
        notifications.pushToast({
          title: res.recoveryFix ? `Recovery: ${res.recoveryFix.title}` : 'Slip logged',
          body: res.recoveryFix ? res.recoveryFix.steps.join(' ') : 'Zero guilt — keep going.',
          severity: 'firm'
        });
        return;
      }
      // DONE action maps sensibly to the underlying pillar
      switch (templateId) {
        case 'oral_night_strict':
          await vault.actions.setOralStep('pmBrush', true);
          break;
        case 'oral_am':
          await vault.actions.setOralStep('amBrush', true);
          break;
        case 'sleep_wake_mission':
          await vault.actions.finishWakeMission();
          break;
        case 'sleep_wind_down_2315':
          await vault.actions.beginWindDown();
          break;
        case 'eat_late_night_lock':
          await vault.actions.setMeal('lateNightLocked', true);
          break;
        case 'eat_breakfast_missed':
          await vault.actions.setMeal('breakfast', true);
          break;
        case 'skin_am':
          await vault.actions.setSkinStep('amDone', true);
          break;
        case 'skin_spf_reapply':
          await vault.actions.setSkinStep('spfReapplied', true);
          break;
        case 'skin_post_workout_wash':
          await vault.actions.setSkinStep('postWorkoutWash', true);
          break;
        case 'skin_pm':
          await vault.actions.setSkinStep('pmDone', true);
          break;
        case 'eye_20_20_20':
          await vault.actions.logEyeBreak();
          break;
        case 'posture_sit_60m':
        case 'posture_sit_120m_strict':
          await vault.actions.logStandBreak();
          break;
        case 'hair_wash_due':
          await vault.actions.markHairWashed();
          break;
        case 'hair_pillowcase_due':
          await vault.actions.markPillowcaseSwapped();
          break;
        default:
          await vault.actions.markRecoveryDone(tpl.recoveryFixId, tpl.pillar);
      }
      notifications.pushToast({ title: 'Logged', body: `${tpl.title} marked complete.`, severity: 'gentle' });
    },
    [notifications, openPause, vault.actions]
  );

  const handleToastAction = useCallback(
    (toast: ToastItem, actionId: NotificationActionId) => {
      if (toast.templateId) {
        void handleAlertAction(toast.templateId, actionId);
      }
    },
    [handleAlertAction]
  );

  const handleWipeAll = useCallback(
    async (includeCloud: boolean) => {
      await vault.cloud.wipeAll(includeCloud);
      clearBrowserPrefs();
      setPrefs(loadBrowserPrefs());
      setTab('today');
    },
    [vault.cloud]
  );

  if (!vault.ready) {
    return (
      <main className="lock-layout">
        <p className="muted">Opening encrypted VitalGuard vault…</p>
      </main>
    );
  }

  if (vault.status.locked || !vault.state || !vault.rules || !vault.dailyLog || !schedule) {
    return (
      <LockScreen
        initialized={vault.status.initialized}
        busy={vault.busy}
        error={vault.error}
        defaultSparkConfig={prefs.sparkConfig}
        onUnlock={vault.unlock}
        onCreateVault={vault.initialize}
        onImportBackup={vault.cloud.importBackup}
        onCloudSignIn={async (params) => {
          handleUpdatePrefs({ sparkConfig: params.sparkConfig });
          await vault.cloud.signInFromCloud(params);
        }}
        onWipeReset={() => handleWipeAll(false)}
      />
    );
  }

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <aside className="side-rail" aria-label="Primary navigation">
        <div>
          <div className="brand-mark">
            <img src="./icons/icon-192.png" alt="VitalGuard" />
            <div>
              <div className="brand-title">VitalGuard</div>
              <div className="brand-sub">Private · Free</div>
            </div>
          </div>
          <nav aria-label="Sections">
            <ul className="nav-list">
              {NAV_ITEMS.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="nav-btn"
                    aria-current={tab === item.id ? 'page' : undefined}
                    onClick={() => setTab(item.id)}
                  >
                    <Icon name={item.icon} size={19} />
                    <span>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="rail-footer">
          <button
            type="button"
            className="nav-btn"
            onClick={() =>
              handleUpdatePrefs({
                theme: prefs.theme === 'dark' ? 'light' : 'dark'
              })
            }
          >
            <Icon name={prefs.theme === 'dark' ? 'sun' : 'moon'} size={18} />
            <span>{prefs.theme === 'dark' ? 'Daylight' : 'Dim Mode'}</span>
          </button>
          <button type="button" className="nav-btn" onClick={vault.lock}>
            <Icon name="lock" size={18} />
            <span>Lock App</span>
          </button>
        </div>
      </aside>

      <main id="main-content" className="main-content">
        {vault.error && (
          <div
            className="disclaimer-note row-between"
            role="alert"
            style={{ background: 'var(--clay-soft)', color: 'var(--clay)' }}
          >
            <span>{vault.error}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={vault.clearError}>
              Dismiss
            </button>
          </div>
        )}

        {tab === 'today' && (
          <TodayView
            state={vault.state}
            rules={vault.rules}
            dailyLog={vault.dailyLog}
            recentLogs={vault.recentLogs}
            istTimeLabel={clock.timeLabel}
            todayIso={clock.dateIso}
            schedule={schedule}
            theme={prefs.theme}
            onSetTheme={(t) => handleUpdatePrefs({ theme: t })}
            onNavigate={navigateTo}
            onAddWater={async (ml) => {
              await vault.actions.addWater(ml);
              notifications.pushToast({
                title: `+${ml} ml Water logged`,
                body: `Hydration stays front of mind.`,
                severity: 'gentle'
              });
            }}
            onHandsOff={async () => {
              const fix = await vault.actions.logFaceTouch('face_touch');
              notifications.pushToast({
                title: fix ? fix.title : 'Hands off face',
                body: fix ? fix.steps.join(' ') : 'Wash hands & splash lukewarm water.',
                severity: 'firm'
              });
            }}
            onOpenPause={openPause}
            onOpenBreathing={() => setBreathingOpen(true)}
            onQuickMeal={async () => {
              if (!vault.state!.meals.breakfast) await vault.actions.setMeal('breakfast', true);
              else if (!vault.state!.meals.lunch) await vault.actions.setMeal('lunch', true);
              else if (!vault.state!.meals.dinner) await vault.actions.setMeal('dinner', true);
              else await vault.actions.setMeal('lateNightLocked', !vault.state!.meals.lateNightLocked);
            }}
            onToggleQuietMode={async () => {
              if (schedule.quietActive) {
                await vault.actions.toggleQuietMode(null);
                notifications.pushToast({ title: 'Quiet Mode ended', body: 'Gentle reminders resumed.', severity: 'gentle' });
              } else {
                await vault.actions.toggleQuietMode(60, 'Class / Focus Quiet Mode');
                notifications.pushToast({
                  title: 'Class Quiet Mode (60m)',
                  body: 'Gentle pings paused. Strict sleep/oral curfews remain protected.',
                  severity: 'gentle'
                });
              }
            }}
            onAlertAction={handleAlertAction}
          />
        )}

        {tab === 'plan' && (
          <div>
            <div className="plan-switcher" role="tablist" aria-label="Plan sections">
              <button
                type="button"
                role="tab"
                className="plan-tab"
                aria-selected={planTab === 'habits'}
                onClick={() => setPlanTab('habits')}
              >
                10 Habits
              </button>
              <button
                type="button"
                role="tab"
                className="plan-tab"
                aria-selected={planTab === 'routines'}
                onClick={() => setPlanTab('routines')}
              >
                Routines
              </button>
              <button
                type="button"
                role="tab"
                className="plan-tab"
                aria-selected={planTab === 'workouts'}
                onClick={() => setPlanTab('workouts')}
              >
                Workouts
              </button>
            </div>

            {planTab === 'habits' && (
              <PillarsView
                state={vault.state}
                rules={vault.rules}
                dailyLog={vault.dailyLog}
                todayIso={clock.dateIso}
                onAddWater={vault.actions.addWater}
                onSetMeal={vault.actions.setMeal}
                onLogStandBreak={vault.actions.logStandBreak}
                onLogEyeBreak={vault.actions.logEyeBreak}
                onFlagDarkRoom={async () => {
                  const fix = await vault.actions.flagDarkRoom();
                  if (fix) {
                    notifications.pushToast({
                      title: fix.title,
                      body: fix.steps.join(' '),
                      severity: 'firm'
                    });
                  }
                }}
                onLogFaceTouch={async () => {
                  const fix = await vault.actions.logFaceTouch('face_touch');
                  if (fix) {
                    notifications.pushToast({
                      title: fix.title,
                      body: fix.steps.join(' '),
                      severity: 'firm'
                    });
                  }
                }}
                onLogSlip={vault.actions.logSlip}
                onMarkRecoveryDone={vault.actions.markRecoveryDone}
                onOpenPause={openPause}
                onOpenBreathing={() => setBreathingOpen(true)}
              />
            )}

            {planTab === 'routines' && (
              <RoutinesView
                state={vault.state}
                rules={vault.rules}
                dailyLog={vault.dailyLog}
                todayIso={clock.dateIso}
                onSetSkinStep={vault.actions.setSkinStep}
                onApplyLipBalm={vault.actions.applyLipBalm}
                onLogFaceTouch={async () => {
                  await vault.actions.logFaceTouch('face_touch');
                }}
                onMarkHairWashed={vault.actions.markHairWashed}
                onMarkPillowcaseSwapped={vault.actions.markPillowcaseSwapped}
                onLogScalpTouch={async () => {
                  await vault.actions.logSlip('hair_scalp', 'scalp_touch', 'Caught touching/scratching scalp');
                }}
                onSetOralStep={vault.actions.setOralStep}
                onFinishWakeMission={vault.actions.finishWakeMission}
                onBlockMorningPickup={vault.actions.blockMorningPickup}
                onBeginWindDown={vault.actions.beginWindDown}
                onLogSleepAnchor={vault.actions.logSleepAnchor}
              />
            )}

            {planTab === 'workouts' && (
              <WorkoutView
                state={vault.state}
                rules={vault.rules}
                onFinishWorkout={vault.actions.finishWorkout}
                onChangeSteps={vault.actions.changeSteps}
              />
            )}
          </div>
        )}

        {tab === 'rules' && (
          <RulesView rules={vault.rules} onSaveRules={vault.actions.saveRules} />
        )}

        {tab === 'settings' && (
          <SettingsView
            rules={vault.rules}
            prefs={prefs}
            status={vault.status}
            busy={vault.busy}
            permission={notifications.permission}
            backgroundNote={notifications.backgroundNote}
            onSaveRules={vault.actions.saveRules}
            onUpdatePrefs={handleUpdatePrefs}
            onRequestNotifyPermission={notifications.requestPermission}
            onTestNotification={() => {
              const tpl = getCoachTemplate('hydration_due', {
                waterMl: vault.state!.waterMl,
                waterTargetMl: vault.rules!.waterTargetMl
              });
              notifications.notifyTemplate(tpl, { forceBrowser: true });
            }}
            onLinkCloud={vault.cloud.linkAccount}
            onSyncNow={vault.cloud.syncNow}
            onSignOutCloud={vault.cloud.signOut}
            onRotatePassphrase={vault.cloud.rotatePassphrase}
            onExportBackup={vault.cloud.exportBackup}
            onImportBackup={vault.cloud.importBackup}
            onWipeAll={handleWipeAll}
          />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="bottom-nav-btn"
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => setTab(item.id)}
          >
            <Icon name={item.icon} size={19} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <Dialog
        open={breathingOpen}
        title="Stress & Focus Reset"
        onClose={() => setBreathingOpen(false)}
      >
        <BreathingPlayer
          compact
          onComplete={async (protocolId) => {
            await vault.actions.logBreathing(protocolId);
          }}
        />
      </Dialog>

      <FrictionPauseModal
        open={pauseModal.open}
        trigger={pauseModal.trigger}
        pillar={pauseModal.pillar}
        swapTags={pauseModal.swapTags}
        headline={pauseModal.headline}
        lateNightOnly={clock.anchorPhase.isLateNightEatingLock}
        onClose={() => setPauseModal((prev) => ({ ...prev, open: false }))}
        onSafeExit={async (pillar, trigger) => {
          await vault.actions.logPauseResisted(pillar, trigger, 'Stepped away safely after pause.');
          notifications.pushToast({ title: 'Urge resisted', body: 'Nice control — win logged.', severity: 'gentle' });
        }}
        onWaterFirst={async (pillar, trigger) => {
          await vault.actions.addWater(250, 'water_first_pause');
          await vault.actions.logPauseResisted(pillar, trigger, 'Chose water first.');
          notifications.pushToast({ title: '+250 ml Water First', body: 'Re-check the craving in 5 minutes.', severity: 'gentle' });
        }}
        onLogSlip={vault.actions.logSlip}
        onRecoveryDone={vault.actions.markRecoveryDone}
      />

      <ToastBanner
        toasts={notifications.toasts}
        onDismiss={notifications.dismissToast}
        onAction={handleToastAction}
      />
    </div>
  );
}

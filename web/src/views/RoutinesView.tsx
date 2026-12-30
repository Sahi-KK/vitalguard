import { useEffect, useState } from 'react';
import { CATALOG } from '../../../shared/lib/index.mjs';
import type { DailyLogPayload, RulesPayload, StatePayload } from '../../../shared/lib/index.mjs';
import { computeCountsFromLog, getHairCadenceStatus } from '../core/habitEngine.ts';
import { Icon } from '../components/Icon.tsx';

type RoutineTab = 'skin' | 'hair' | 'oral' | 'sleep';

interface RoutinesViewProps {
  state: StatePayload;
  rules: RulesPayload;
  dailyLog: DailyLogPayload;
  todayIso: string;
  onSetSkinStep: (step: 'amDone' | 'spfReapplied' | 'postWorkoutWash' | 'pmDone', val: boolean) => Promise<void>;
  onApplyLipBalm: () => Promise<void>;
  onLogFaceTouch: () => Promise<void>;
  onMarkHairWashed: () => Promise<void>;
  onMarkPillowcaseSwapped: () => Promise<void>;
  onLogScalpTouch: () => Promise<void>;
  onSetOralStep: (step: 'amBrush' | 'tongueClean' | 'pmBrush' | 'floss', val: boolean) => Promise<void>;
  onFinishWakeMission: () => Promise<void>;
  onBlockMorningPickup: () => Promise<void>;
  onBeginWindDown: () => Promise<void>;
  onLogSleepAnchor: (hit: boolean) => Promise<void>;
}

interface SkinStep {
  id: string;
  step: string;
  durationSec: number;
  note: string;
}

export function RoutinesView({
  state,
  rules,
  dailyLog,
  todayIso,
  onSetSkinStep,
  onApplyLipBalm,
  onLogFaceTouch,
  onMarkHairWashed,
  onMarkPillowcaseSwapped,
  onLogScalpTouch,
  onSetOralStep,
  onFinishWakeMission,
  onBlockMorningPickup,
  onBeginWindDown,
  onLogSleepAnchor
}: RoutinesViewProps) {
  const [tab, setTab] = useState<RoutineTab>('skin');
  const [brushTargetSec, setBrushTargetSec] = useState(120);
  const [brushSecLeft, setBrushSecLeft] = useState(120);
  const [brushRunning, setBrushRunning] = useState(false);
  const [wakeAnswer, setWakeAnswer] = useState('');
  const [mathSeed] = useState(() => ({ a: 14, b: 9 }));

  const counts = computeCountsFromLog(dailyLog);
  const hairStatus = getHairCadenceStatus(state, rules, todayIso);
  const skinProfile = CATALOG.skincare.profiles[rules.skinType] as {
    label: string;
    am: SkinStep[];
    afternoonSpf: SkinStep[];
    postWorkout: SkinStep[];
    pm: SkinStep[];
    microHabits: string[];
  };

  useEffect(() => {
    if (!brushRunning) return;
    const id = window.setInterval(() => {
      setBrushSecLeft((prev) => {
        if (prev > 1) return prev - 1;
        setBrushRunning(false);
        return 0;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [brushRunning]);

  const startBrushTimer = (sec: number) => {
    setBrushTargetSec(sec);
    setBrushSecLeft(sec);
    setBrushRunning(true);
  };

  const wakeSolved = Number.parseInt(wakeAnswer.trim(), 10) === mathSeed.a + mathSeed.b;

  return (
    <div className="section-stack">
      <header className="view-header">
        <div>
          <h1>Routines</h1>
          <p className="small muted">Skin, hair, oral hygiene, and sleep anchors — simple daily consistency.</p>
        </div>
        <span className="status-chip amber">{skinProfile.label}</span>
      </header>

      <div className="tabs" role="tablist" aria-label="Routine categories">
        {(
          [
            ['skin', 'Skin & Lip'],
            ['hair', 'Hair & Scalp'],
            ['oral', 'Oral Hygiene'],
            ['sleep', 'Sleep & Phone']
          ] as Array<[RoutineTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className="tab-btn"
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'skin' && (
        <div className="section-stack">
          <p className="disclaimer-note">{CATALOG.skincare.disclaimer}</p>

          <section className="surface section-stack">
            <div className="row-between">
              <h2>{skinProfile.label} Daily Protocol</h2>
              <div className="row-wrap">
                <button type="button" className="btn btn-sm" onClick={onApplyLipBalm}>
                  Lip Balm ({state.skincare.lipBalmCount})
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={onLogFaceTouch}>
                  Face Touch ({counts.faceTouches})
                </button>
              </div>
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.skincare.amDone}
                onChange={(e) => onSetSkinStep('amDone', e.target.checked)}
              />
              <div>
                <strong>AM Routine (2 min)</strong>
                <p className="micro muted">{skinProfile.am.map((s) => s.step).join(' → ')}</p>
              </div>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.skincare.spfReapplied}
                onChange={(e) => onSetSkinStep('spfReapplied', e.target.checked)}
              />
              <div>
                <strong>Afternoon SPF 50 Reapply (1:30–2:30 PM IST)</strong>
                <p className="micro muted">{skinProfile.afternoonSpf[0]?.step}</p>
              </div>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.skincare.postWorkoutWash}
                onChange={(e) => onSetSkinStep('postWorkoutWash', e.target.checked)}
              />
              <div>
                <strong>Post-Workout / Return Sweat Wash</strong>
                <p className="micro muted">{skinProfile.postWorkout.map((s) => s.step).join(' · ')}</p>
              </div>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.skincare.pmDone}
                onChange={(e) => onSetSkinStep('pmDone', e.target.checked)}
              />
              <div>
                <strong>PM Routine (Before Pillow)</strong>
                <p className="micro muted">{skinProfile.pm.map((s) => s.step).join(' → ')}</p>
              </div>
            </label>
          </section>

          <section className="surface section-stack">
            <h3>Hands-off &amp; barrier micro-habits</h3>
            <ul className="small muted" style={{ paddingLeft: 20, margin: 0, display: 'grid', gap: 6 }}>
              {skinProfile.microHabits.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {tab === 'hair' && (
        <div className="section-stack">
          <div className="grid-2">
            <section className="surface section-stack">
              <div className="row-between">
                <h2>Hair Wash Cadence</h2>
                <span className={`status-chip ${hairStatus.washDue ? 'amber' : 'sage'}`}>
                  {hairStatus.washDue ? 'Due now' : 'On schedule'}
                </span>
              </div>
              <p className="small muted tabular">
                Every {hairStatus.washEveryDays} days ·{' '}
                {hairStatus.daysSinceWash === null
                  ? 'No wash logged yet'
                  : `${hairStatus.daysSinceWash} day${hairStatus.daysSinceWash === 1 ? '' : 's'} since last wash`}
              </p>
              <button type="button" className="btn btn-primary" onClick={onMarkHairWashed}>
                <Icon name="check" size={18} />
                Mark Hair Washed Today
              </button>
            </section>

            <section className="surface section-stack">
              <div className="row-between">
                <h2>Pillowcase Change</h2>
                <span className={`status-chip ${hairStatus.pillowcaseDue ? 'amber' : 'sage'}`}>
                  {hairStatus.pillowcaseDue ? 'Swap due' : 'Fresh'}
                </span>
              </div>
              <p className="small muted tabular">
                Every {hairStatus.pillowcaseEveryDays} days ·{' '}
                {hairStatus.daysSincePillowcase === null
                  ? 'No swap logged yet'
                  : `${hairStatus.daysSincePillowcase} day${hairStatus.daysSincePillowcase === 1 ? '' : 's'} since last change`}
              </p>
              <button type="button" className="btn btn-primary" onClick={onMarkPillowcaseSwapped}>
                <Icon name="check" size={18} />
                Swapped Fresh Pillowcase
              </button>
            </section>
          </div>

          <section className="surface section-stack">
            <div className="row-between">
              <h3>Scalp care &amp; hands-off check</h3>
              <button type="button" className="btn btn-danger btn-sm" onClick={onLogScalpTouch}>
                Scalp Touch ({counts.scalpTouches})
              </button>
            </div>
            <ul className="small muted" style={{ paddingLeft: 20, margin: 0, display: 'grid', gap: 6 }}>
              {(CATALOG.hairCare.steps as string[]).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {tab === 'oral' && (
        <div className="section-stack">
          <section className="surface section-stack">
            <div className="row-between">
              <h2>Oral Hygiene Checklist</h2>
              <span className={`status-chip ${state.oral.pmBrush ? 'sage' : 'clay'}`}>
                {state.oral.pmBrush ? 'Night brush safe' : 'Night brush strict'}
              </span>
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.oral.amBrush}
                onChange={(e) => onSetOralStep('amBrush', e.target.checked)}
              />
              <div>
                <strong>Morning Brush (2 minutes)</strong>
                <p className="micro muted">{CATALOG.oralHygiene.am[0]}</p>
              </div>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.oral.tongueClean}
                onChange={(e) => onSetOralStep('tongueClean', e.target.checked)}
              />
              <div>
                <strong>Tongue Cleaning</strong>
                <p className="micro muted">{CATALOG.oralHygiene.tongueCleaning}</p>
              </div>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.oral.floss}
                onChange={(e) => onSetOralStep('floss', e.target.checked)}
              />
              <div>
                <strong>Evening Flossing</strong>
                <p className="micro muted">{CATALOG.oralHygiene.flossing}</p>
              </div>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={state.oral.pmBrush}
                onChange={(e) => onSetOralStep('pmBrush', e.target.checked)}
              />
              <div>
                <strong>STRICT Night Brush Before Bed</strong>
                <p className="micro muted">Non-negotiable — overnight plaque acid works unchallenged for 8h.</p>
              </div>
            </label>
          </section>

          <section className="surface section-stack">
            <h2>2-Minute Brush Timer</h2>
            <div className="recessed" style={{ textAlign: 'center' }}>
              <div className="pause-countdown tabular" aria-live="polite">
                {Math.floor(brushSecLeft / 60)}:{String(brushSecLeft % 60).padStart(2, '0')}
              </div>
              <p className="micro muted" style={{ marginTop: 4 }}>
                {brushSecLeft === 0
                  ? 'Timer complete — spit foam gently and mark brushed!'
                  : `${brushTargetSec === 60 ? '60s rescue fallback' : 'Full 120s gentle quadrant brush'}`}
              </p>
            </div>
            <div className="row-wrap">
              <button type="button" className="btn btn-teal" onClick={() => startBrushTimer(120)}>
                Start 2:00 Brush
              </button>
              <button type="button" className="btn" onClick={() => startBrushTimer(60)}>
                60s Rescue Timer
              </button>
              {brushRunning && (
                <button type="button" className="btn btn-ghost" onClick={() => setBrushRunning(false)}>
                  Pause
                </button>
              )}
              {brushSecLeft === 0 && (
                <button type="button" className="btn btn-primary" onClick={() => onSetOralStep('pmBrush', true)}>
                  Mark Night Brush Done
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'sleep' && (
        <div className="section-stack">
          <section className="surface section-stack">
            <div className="row-between">
              <h2>08:00 AM Anti-Snooze Wake Mission</h2>
              <span className={`status-chip ${state.sleep.wakeCompletedAtMs !== null ? 'sage' : 'amber'}`}>
                {state.sleep.wakeCompletedAtMs !== null ? 'Completed today' : 'Pending'}
              </span>
            </div>
            <p className="small muted">
              Feet on the floor, bright light, and 1 glass of water before checking feeds.
            </p>
            <div className="row-wrap">
              <label className="small" htmlFor="wake-math-check">
                Quick check: {mathSeed.a} + {mathSeed.b} =
              </label>
              <input
                id="wake-math-check"
                type="number"
                inputMode="numeric"
                className="input"
                style={{ width: 96 }}
                value={wakeAnswer}
                onChange={(e) => setWakeAnswer(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={!wakeSolved && state.sleep.wakeCompletedAtMs === null}
                onClick={onFinishWakeMission}
              >
                Complete Wake Mission
              </button>
            </div>
            <div className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <div>
                <strong className="small">Morning First-Pickup-In-Bed Guard</strong>
                <p className="micro muted tabular">{state.sleep.firstPickupBlocked} impulse pickup(s) blocked today</p>
              </div>
              <button type="button" className="btn btn-sm" onClick={onBlockMorningPickup}>
                Blocked Phone Pickup
              </button>
            </div>
          </section>

          <section className="surface section-stack">
            <h2>11:15 PM Wind-Down &amp; Sleep Curfew</h2>
            <p className="small muted">{CATALOG.sleepPhone.curfew.brightnessNote}</p>
            <div className="row-wrap">
              <button
                type="button"
                className={`btn ${state.sleep.windDownStarted ? 'btn-primary' : 'btn-amber'}`}
                onClick={onBeginWindDown}
              >
                <Icon name="moon" size={18} />
                {state.sleep.windDownStarted ? 'Wind-Down Active ✓' : 'Start Wind-Down'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onLogSleepAnchor(true)}
              >
                Hit Bedtime Anchor
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => onLogSleepAnchor(false)}
              >
                Drifted Past Curfew
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

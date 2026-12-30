import { useId, useMemo, useState } from 'react';
import { CATALOG, getRecoveryFix } from '../../../shared/lib/index.mjs';
import type {
  DailyLogPayload,
  PillarId,
  RecoveryFix,
  RulesPayload,
  StatePayload,
  SwapEntry
} from '../../../shared/lib/index.mjs';
import { computeWaterTarget, getPillarSummaries } from '../core/habitEngine.ts';
import { Icon } from '../components/Icon.tsx';

interface PillarsViewProps {
  state: StatePayload;
  rules: RulesPayload;
  dailyLog: DailyLogPayload;
  todayIso: string;
  onAddWater: (ml: number) => Promise<void>;
  onSetMeal: (meal: 'breakfast' | 'lunch' | 'dinner' | 'lateNightLocked', val: boolean) => Promise<void>;
  onLogStandBreak: () => Promise<void>;
  onLogEyeBreak: () => Promise<void>;
  onFlagDarkRoom: () => Promise<void>;
  onLogFaceTouch: () => Promise<void>;
  onLogSlip: (pillar: PillarId, trigger: string, note: string) => Promise<{ recoveryFix: RecoveryFix | null; followUpHint: string | null }>;
  onMarkRecoveryDone: (fixId: string, pillar: PillarId) => Promise<void>;
  onOpenPause: (params: { pillar: PillarId; trigger: string; headline: string; swapTags: string[] }) => void;
  onOpenBreathing: () => void;
}

export function PillarsView({
  state,
  rules,
  dailyLog,
  todayIso,
  onAddWater,
  onSetMeal,
  onLogStandBreak,
  onLogEyeBreak,
  onFlagDarkRoom,
  onLogFaceTouch,
  onLogSlip,
  onMarkRecoveryDone,
  onOpenPause,
  onOpenBreathing
}: PillarsViewProps) {
  const swapSearchId = useId();
  const [activeFix, setActiveFix] = useState<{ fix: RecoveryFix; pillar: PillarId; hint: string | null } | null>(null);
  const [swapQuery, setSwapQuery] = useState('');
  const [lateNightOnly, setLateNightOnly] = useState(false);

  const pillars = getPillarSummaries(state, rules, dailyLog, todayIso);
  const waterTarget = computeWaterTarget(state, rules, dailyLog);
  const allSwaps = (CATALOG.swaps ?? []) as SwapEntry[];

  const filteredSwaps = useMemo(() => {
    const q = swapQuery.trim().toLowerCase();
    return allSwaps.filter((sw) => {
      if (lateNightOnly && !sw.lateNightSafe) return false;
      if (!q) return true;
      return (
        sw.title.toLowerCase().includes(q) ||
        sw.quickHomeSwap.toLowerCase().includes(q) ||
        sw.orderBetterSwap.toLowerCase().includes(q) ||
        sw.cravingTags.some((t) => t.includes(q))
      );
    });
  }, [allSwaps, swapQuery, lateNightOnly]);

  const handleSlipClick = async (pillar: PillarId, trigger: string, note: string) => {
    const res = await onLogSlip(pillar, trigger, note);
    const fix = res.recoveryFix ?? getRecoveryFix(pillar);
    if (fix) setActiveFix({ fix, pillar, hint: res.followUpHint });
  };

  return (
    <div className="section-stack">
      <header className="view-header">
        <div>
          <h1>All 10 Pillars</h1>
          <p className="small muted">Track daily actions, log slips without guilt, and run instant recovery fixes.</p>
        </div>
        <span className="status-chip sage tabular">Water: {state.waterMl} / {waterTarget.totalMl} ml</span>
      </header>

      {activeFix && (
        <section className="focus-card accent-firm" role="status" aria-live="polite">
          <div className="row-between">
            <strong>Recovery Fix: {activeFix.fix.title}</strong>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActiveFix(null)}>
              <Icon name="close" size={16} />
            </button>
          </div>
          {activeFix.hint && <p className="small">{activeFix.hint}</p>}
          <ol className="small" style={{ paddingLeft: 20, margin: 0, display: 'grid', gap: 4 }}>
            {activeFix.fix.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                await onMarkRecoveryDone(activeFix.fix.id, activeFix.pillar);
                setActiveFix(null);
              }}
            >
              <Icon name="check" size={16} />
              Recovery Completed
            </button>
          </div>
        </section>
      )}

      <section className="surface" aria-label="10-pillar interactive tracker">
        {pillars.map((p) => {
          const meta = CATALOG.pillars.find((item: Record<string, unknown>) => item.id === p.id) as
            | { firmCoachMessage?: string; slipUps?: string[] }
            | undefined;
          return (
            <div key={p.id} className="pillar-divider-row section-stack" style={{ gap: 10 }}>
              <div className="row-between">
                <div>
                  <h3>{p.name}</h3>
                  <p className="micro muted">{p.detail}</p>
                </div>
                <span className={`status-chip ${p.status === 'done' ? 'sage' : p.status === 'alert' ? 'clay' : ''}`}>
                  {p.progressText}
                </span>
              </div>

              <div className="meter">
                <div
                  className={`meter-fill ${p.accentToken === 'sage' ? '' : p.accentToken}`}
                  style={{ width: `${Math.round(p.progressRatio * 100)}%` }}
                />
              </div>

              {meta?.firmCoachMessage && (
                <p className="small muted">{meta.firmCoachMessage}</p>
              )}

              <div className="row-wrap">
                {p.id === 'eating_snacking' && (
                  <>
                    <button
                      type="button"
                      className={`btn btn-sm ${state.meals.breakfast ? 'btn-primary' : ''}`}
                      onClick={() => onSetMeal('breakfast', !state.meals.breakfast)}
                    >
                      Breakfast {state.meals.breakfast ? '✓' : ''}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${state.meals.lunch ? 'btn-primary' : ''}`}
                      onClick={() => onSetMeal('lunch', !state.meals.lunch)}
                    >
                      Lunch {state.meals.lunch ? '✓' : ''}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${state.meals.dinner ? 'btn-primary' : ''}`}
                      onClick={() => onSetMeal('dinner', !state.meals.dinner)}
                    >
                      Dinner {state.meals.dinner ? '✓' : ''}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${state.meals.lateNightLocked ? 'btn-teal' : ''}`}
                      onClick={() => onSetMeal('lateNightLocked', !state.meals.lateNightLocked)}
                    >
                      {state.meals.lateNightLocked ? 'Kitchen Locked ✓' : 'Lock Kitchen'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        onOpenPause({
                          pillar: 'eating_snacking',
                          trigger: 'swiggy_zomato_urge',
                          headline: '60s Food Delivery Pause',
                          swapTags: ['swiggy', 'zomato', 'junk']
                        })
                      }
                    >
                      60s Craving Pause
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleSlipClick('eating_snacking', 'junk_food_slip', 'Logged junk/delivery slip')}
                    >
                      Log Junk Slip → Fix
                    </button>
                  </>
                )}

                {p.id === 'hydration' && (
                  <>
                    <button type="button" className="btn btn-teal btn-sm" onClick={() => onAddWater(250)}>
                      +250 ml Glass
                    </button>
                    <button type="button" className="btn btn-teal btn-sm" onClick={() => onAddWater(500)}>
                      +500 ml Bottle
                    </button>
                  </>
                )}

                {p.id === 'posture_breaks' && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={onLogStandBreak}>
                    Log Stand &amp; Stretch
                  </button>
                )}

                {p.id === 'eye_care_screen' && (
                  <>
                    <button type="button" className="btn btn-teal btn-sm" onClick={onLogEyeBreak}>
                      Log 20-20-20 Break
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={onFlagDarkRoom}>
                      Dark-Room Warning → Fix
                    </button>
                  </>
                )}

                {p.id === 'face_skin_lip' && (
                  <button type="button" className="btn btn-danger btn-sm" onClick={onLogFaceTouch}>
                    Caught Face Touch → Fix
                  </button>
                )}

                {p.id === 'hair_scalp' && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => handleSlipClick('hair_scalp', 'scalp_touch', 'Caught touching/scratching scalp')}
                  >
                    Scalp Touch → Fix
                  </button>
                )}

                {p.id === 'stress_focus' && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={onOpenBreathing}>
                    Start Breathing Reset
                  </button>
                )}

                {(p.id === 'fitness_mobility' || p.id === 'oral_hygiene' || p.id === 'sleep_phone') && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleSlipClick(p.id, `${p.id}_slip`, `Logged slip in ${p.shortName}`)}
                  >
                    Log Slip → Recovery Fix
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {/* Indian ₹0 Swaps Browser */}
      <section className="surface section-stack" aria-label="Indian food swap browser">
        <div className="row-between">
          <div>
            <h2>₹0 Indian Food Swaps</h2>
            <p className="micro muted">10 practical home and order-better alternatives for Swiggy/Zomato cravings.</p>
          </div>
          <span className="status-chip sage">{filteredSwaps.length} shown</span>
        </div>

        <div className="row-between">
          <div className="field" style={{ flex: '1 1 240px' }}>
            <label htmlFor={swapSearchId} className="sr-only">Search swaps</label>
            <input
              id={swapSearchId}
              type="search"
              className="input"
              placeholder="Search burger, maggi, momos, sweet, breakfast…"
              value={swapQuery}
              onChange={(e) => setSwapQuery(e.target.value)}
            />
          </div>
          <label className="check-row" style={{ border: 0, padding: '4px 8px' }}>
            <input
              type="checkbox"
              checked={lateNightOnly}
              onChange={(e) => setLateNightOnly(e.target.checked)}
            />
            <span className="small">Late-night safe only</span>
          </label>
        </div>

        <div>
          {filteredSwaps.map((sw) => (
            <div key={sw.id} className="pillar-divider-row section-stack" style={{ gap: 6 }}>
              <div className="row-between">
                <h3>{sw.title}</h3>
                <div className="row-wrap">
                  <span className="status-chip sage tabular">~₹{sw.estimatedHomeCostInr} home</span>
                  {sw.lateNightSafe && <span className="status-chip teal">Late-night safe</span>}
                </div>
              </div>
              <p className="small"><strong>Home swap:</strong> {sw.quickHomeSwap}</p>
              <p className="small muted"><strong>Order better:</strong> {sw.orderBetterSwap}</p>
              <p className="micro muted"><strong>Protein tip:</strong> {sw.proteinTip}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

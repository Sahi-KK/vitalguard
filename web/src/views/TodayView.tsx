import { formatHHMM12h } from '../../../shared/lib/index.mjs';
import type {
  DailyLogPayload,
  NotificationActionId,
  PillarId,
  RulesPayload,
  StatePayload
} from '../../../shared/lib/index.mjs';
import {
  buildWeeklyGrid,
  computeWaterTarget,
  getGlowUpInfo,
  getPillarSummaries
} from '../core/habitEngine.ts';
import type { ScheduleEvaluation } from '../core/scheduler.ts';
import type { ThemePreference } from '../storage/browserPrefs.ts';
import { Icon } from '../components/Icon.tsx';

export type NavRoute = 'today' | 'pillars' | 'routines' | 'workout' | 'rules' | 'settings';

interface TodayViewProps {
  state: StatePayload;
  rules: RulesPayload;
  dailyLog: DailyLogPayload;
  recentLogs: Record<string, DailyLogPayload>;
  istTimeLabel: string;
  todayIso: string;
  schedule: ScheduleEvaluation;
  theme: ThemePreference;
  onSetTheme: (theme: ThemePreference) => void;
  onNavigate: (route: NavRoute) => void;
  onAddWater: (ml: number) => Promise<void>;
  onHandsOff: () => Promise<void>;
  onOpenPause: (params: { pillar: PillarId; trigger: string; headline: string; swapTags: string[] }) => void;
  onOpenBreathing: () => void;
  onQuickMeal: () => Promise<void>;
  onToggleQuietMode: () => Promise<void>;
  onAlertAction: (templateId: string, actionId: NotificationActionId) => Promise<void>;
}

function formatTimerShort(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getGreeting(timezone: string): string {
  const raw = new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    hour: 'numeric',
    hour12: false
  }).format(new Date());
  const hour = Number.parseInt(raw, 10);
  if (Number.isNaN(hour)) return 'Welcome back';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

interface ChecklistRow {
  id: string;
  title: string;
  subtitle: string;
  done: boolean;
  actionLabel: string;
  onTap: () => void;
}

export function TodayView({
  state,
  rules,
  dailyLog,
  recentLogs,
  istTimeLabel,
  todayIso,
  schedule,
  theme,
  onSetTheme,
  onNavigate,
  onAddWater,
  onHandsOff,
  onOpenPause,
  onOpenBreathing,
  onQuickMeal,
  onToggleQuietMode,
  onAlertAction
}: TodayViewProps) {
  const glowUp = getGlowUpInfo(state);
  const waterTarget = computeWaterTarget(state, rules, dailyLog);
  const pillars = getPillarSummaries(state, rules, dailyLog, todayIso);
  const weeklyGrid = buildWeeklyGrid(recentLogs, state, rules, todayIso);
  const greeting = getGreeting(rules.anchors.timezone);

  const nextMealLabel = !state.meals.breakfast
    ? 'Breakfast'
    : !state.meals.lunch
      ? 'Lunch'
      : !state.meals.dinner
        ? 'Dinner'
        : 'Kitchen Lock';

  const waterDone = state.waterMl >= waterTarget.totalMl;
  const mealDone = state.meals.breakfast && state.meals.lunch && state.meals.dinner;
  const workoutDone = state.workout.completedToday;
  const skinDone = state.skincare.amDone && state.skincare.pmDone;
  const oralDone = state.oral.amBrush && state.oral.pmBrush;
  const sleepDone = state.sleep.windDownStarted;

  const checklist: ChecklistRow[] = [
    {
      id: 'water',
      title: 'Water goal',
      subtitle: `${state.waterMl} / ${waterTarget.totalMl} ml`,
      done: waterDone,
      actionLabel: '+250 ml',
      onTap: () => void onAddWater(250)
    },
    {
      id: 'meals',
      title: !state.meals.breakfast
        ? 'Log breakfast'
        : !state.meals.lunch
          ? 'Log lunch'
          : !state.meals.dinner
            ? 'Log dinner'
            : 'All meals logged',
      subtitle: `Window ${formatHHMM12h(rules.anchors.eatStart)}–${formatHHMM12h(rules.anchors.eatEnd)}`,
      done: mealDone,
      actionLabel: mealDone ? 'Open' : 'Log',
      onTap: () => (mealDone ? onNavigate('pillars') : void onQuickMeal())
    },
    {
      id: 'skin',
      title: !state.skincare.amDone ? 'Morning skincare' : !state.skincare.pmDone ? 'Night skincare' : 'Skincare done',
      subtitle: `AM: ${state.skincare.amDone ? 'Done' : 'Due'} · PM: ${state.skincare.pmDone ? 'Done' : 'Due'}`,
      done: skinDone,
      actionLabel: 'Open',
      onTap: () => onNavigate('routines')
    },
    {
      id: 'oral',
      title: !state.oral.amBrush ? 'Morning brush' : !state.oral.pmBrush ? 'Night brush' : 'Brushing done',
      subtitle: `AM: ${state.oral.amBrush ? 'Done' : 'Due'} · Night: ${state.oral.pmBrush ? 'Done' : 'Strict'}`,
      done: oralDone,
      actionLabel: 'Open',
      onTap: () => onNavigate('routines')
    },
    {
      id: 'workout',
      title: workoutDone ? 'Workout complete' : 'Move your body',
      subtitle: `${state.steps.toLocaleString('en-IN')} / ${rules.stepsTarget.toLocaleString('en-IN')} steps`,
      done: workoutDone,
      actionLabel: workoutDone ? 'View' : 'Start',
      onTap: () => onNavigate('workout')
    },
    {
      id: 'sleep',
      title: 'Sleep & wind-down',
      subtitle: `Curfew ${formatHHMM12h(rules.anchors.windDown)} · Sleep ${formatHHMM12h(rules.anchors.sleep)}`,
      done: sleepDone,
      actionLabel: 'Open',
      onTap: () => onNavigate('routines')
    }
  ];

  const doneCount = pillars.filter((p) => p.status === 'done').length;
  const focus = schedule.rightNow;
  const nextSuggested = checklist.find((item) => !item.done) ?? null;

  const focusClass =
    focus?.resolved.severity === 'strict'
      ? 'focus-card accent-strict'
      : focus?.resolved.severity === 'firm'
        ? 'focus-card accent-firm'
        : 'focus-card accent-calm';

  return (
    <div className="section-stack">
      <header className="view-header">
        <div>
          <h1>{greeting}</h1>
          <p className="small muted">
            {doneCount} of 10 habits done · Day {glowUp.glowUpDay} of 90
          </p>
        </div>
        <div className="view-header-meta">
          <span className="clock-readout tabular">{istTimeLabel}</span>
          {schedule.quietActive && <span className="status-chip amber">Quiet Mode</span>}
        </div>
      </header>

      {schedule.isNightDimSuggested && theme === 'light' && (
        <div className="dim-banner" role="status">
          <div>
            <strong>Past {formatHHMM12h(rules.anchors.windDown)} IST wind-down</strong>
            <p className="small muted">Switch to Dim Mode to rest your eyes before bed.</p>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onSetTheme('dark')}>
            <Icon name="moon" size={16} />
            Dim Mode
          </button>
        </div>
      )}

      {/* Single clear "Do This Next" hero card */}
      <section className={focusClass} aria-label="What to do next">
        {focus ? (
          <>
            <div className="row-between">
              <span
                className={`status-chip ${
                  focus.resolved.severity === 'strict'
                    ? 'clay'
                    : focus.resolved.severity === 'firm'
                      ? 'amber'
                      : 'sage'
                }`}
              >
                Do This Next
              </span>
              {focus.bypassesQuiet && schedule.quietActive && (
                <span className="micro muted">Overrides quiet mode</span>
              )}
            </div>
            <h2>{focus.resolved.title}</h2>
            <p className="small">{focus.resolved.body}</p>
            <div className="row-wrap">
              {focus.resolved.actionDescriptors.slice(0, 1).map((act) => (
                <button
                  key={act.id}
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onAlertAction(focus.templateId, act.id)}
                >
                  {act.label}
                </button>
              ))}
              {focus.resolved.actionDescriptors.slice(1).map((act) => (
                <button
                  key={act.id}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onAlertAction(focus.templateId, act.id)}
                >
                  {act.label}
                </button>
              ))}
            </div>
            <details className="why-details">
              <summary>Why this matters</summary>
              <p>
                <strong>Why:</strong> {focus.resolved.why}
                <br />
                <strong>If skipped:</strong> {focus.resolved.consequence}
              </p>
            </details>
          </>
        ) : nextSuggested ? (
          <>
            <span className="status-chip sage">Do This Next</span>
            <h2>{nextSuggested.title}</h2>
            <p className="small muted">{nextSuggested.subtitle}. Just start with this one step.</p>
            <div className="row-wrap">
              <button type="button" className="btn btn-primary" onClick={nextSuggested.onTap}>
                {nextSuggested.actionLabel === 'Open' || nextSuggested.actionLabel === 'Start'
                  ? `${nextSuggested.actionLabel} ${nextSuggested.title}`
                  : nextSuggested.actionLabel}
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="status-chip sage">All caught up</span>
            <h2>You finished today&apos;s core steps</h2>
            <p className="small muted">
              Drink water when thirsty and wind down by {formatHHMM12h(rules.anchors.windDown)}.
            </p>
          </>
        )}
      </section>

      {/* Top 3 Quick Actions only */}
      <section aria-label="Quick actions" className="section-stack" style={{ gap: 10 }}>
        <div className="quick-row-3">
          <button type="button" className="quick-tile" onClick={() => onAddWater(250)}>
            <Icon name="water" size={18} />
            <strong>+250 ml Water</strong>
            <span className="tabular">{state.waterMl} / {waterTarget.totalMl} ml</span>
          </button>
          <button
            type="button"
            className="quick-tile"
            onClick={() =>
              onOpenPause({
                pillar: 'eating_snacking',
                trigger: 'craving_pause',
                headline: '60s Craving & Scroll Pause',
                swapTags: ['swiggy', 'zomato', 'junk', 'snack']
              })
            }
          >
            <Icon name="pause" size={18} />
            <strong>60s Pause</strong>
            <span>Stop junk food or scrolling</span>
          </button>
          <button type="button" className="quick-tile" onClick={onOpenBreathing}>
            <Icon name="breath" size={18} />
            <strong>Breathe</strong>
            <span>60s calm reset</span>
          </button>
        </div>

        <details className="sub-disclosure">
          <summary>More quick actions (Hands-off, Meal, Quiet Mode)</summary>
          <div className="quick-row-3">
            <button type="button" className="quick-tile" onClick={onHandsOff}>
              <Icon name="hand" size={18} />
              <strong>Hands-Off Face</strong>
              <span>Log touch &amp; reset</span>
            </button>
            <button type="button" className="quick-tile" onClick={onQuickMeal}>
              <Icon name="meal" size={18} />
              <strong>Log {nextMealLabel}</strong>
              <span>{formatHHMM12h(rules.anchors.eatStart)}–{formatHHMM12h(rules.anchors.eatEnd)}</span>
            </button>
            <button
              type="button"
              className={`quick-tile ${schedule.quietActive ? 'active' : ''}`}
              onClick={onToggleQuietMode}
            >
              <Icon name="quiet" size={18} />
              <strong>{schedule.quietActive ? 'End Quiet Mode' : 'Class Quiet Mode'}</strong>
              <span>{schedule.quietActive ? 'Reminders paused' : 'Pause pings 60m'}</span>
            </button>
          </div>
        </details>
      </section>

      {/* Simple Today's Checklist */}
      <section className="surface section-stack" aria-label="Today's checklist">
        <div className="row-between">
          <h2>Today&apos;s Checklist</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('pillars')}>
            All 10 habits
          </button>
        </div>
        <div className="today-checklist">
          {checklist.map((item) => (
            <button key={item.id} type="button" className="today-row" onClick={item.onTap}>
              <div className="today-row-left">
                <span className={`today-check ${item.done ? 'done' : ''}`} aria-hidden="true">
                  {item.done && <Icon name="check" size={14} />}
                </span>
                <div className="today-row-text">
                  <strong className={`small ${item.done ? 'done-text' : ''}`}>{item.title}</strong>
                  <span className="micro muted tabular">{item.subtitle}</span>
                </div>
              </div>
              <span className={`status-chip ${item.done ? 'sage' : ''}`}>{item.done ? 'Done' : item.actionLabel}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Full Schedule, Progress & Timers — tucked cleanly out of the way */}
      <details className="surface disclosure">
        <summary className="disclosure-summary">
          <div className="disclosure-title">
            <h2>Full Schedule, 7-Day Progress &amp; Timers</h2>
            <span className="small muted">
              Eye break in {formatTimerShort(schedule.timers.nextEyeBreakSec)} · Sit check in {formatTimerShort(schedule.timers.nextSitBreakSec)} · Rhythm {state.streakDays}d
            </span>
          </div>
        </summary>
        <div className="disclosure-body section-stack">
          <div className="grid-2">
            <div className="section-stack">
              <div className="row-between">
                <h3>Today&apos;s Schedule</h3>
                <span className="micro muted">IST</span>
              </div>
              <ol className="anchor-list">
                {schedule.anchorRail.map((item) => (
                  <li key={item.id} className={`anchor-item ${item.status}`}>
                    <span className="small tabular" style={{ fontWeight: 600 }}>{item.timeLabel}</span>
                    <span className="anchor-dot" aria-hidden="true" />
                    <div>
                      <strong className="small">{item.title}</strong>
                      <p className="micro muted">{item.subtitle}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="section-stack">
              <div className="row-between">
                <h3>90-Day Glow-Up</h3>
                <span className="status-chip sage tabular">Rhythm {state.streakDays}d</span>
              </div>
              <div>
                <div className="row-between small muted" style={{ marginBottom: 6 }}>
                  <span>{glowUp.phaseLabel}</span>
                  <span className="tabular">{Math.round(glowUp.progressRatio * 100)}%</span>
                </div>
                <div className="meter">
                  <div className="meter-fill" style={{ width: `${Math.round(glowUp.progressRatio * 100)}%` }} />
                </div>
              </div>
              <div>
                <p className="small muted" style={{ marginBottom: 8 }}>Last 7 days</p>
                <div className="week-grid">
                  {weeklyGrid.map((cell) => (
                    <div
                      key={cell.dateIso}
                      className={`week-cell lvl-${cell.intensity} ${cell.isToday ? 'today' : ''}`}
                      title={`${cell.dateIso}: ${cell.completedPillars} habits`}
                    >
                      <span>{cell.weekdayLabel}</span>
                      <strong className="tabular">{cell.completedPillars}</strong>
                    </div>
                  ))}
                </div>
              </div>
              <div className="recessed row-between">
                <div>
                  <strong className="small">Desk &amp; Screen Watch</strong>
                  <p className="micro muted tabular">
                    Eye break: {formatTimerShort(schedule.timers.nextEyeBreakSec)} · Sit 60m: {formatTimerShort(schedule.timers.nextSitBreakSec)}
                  </p>
                </div>
                <span className="micro muted">While tab is open</span>
              </div>
            </div>
          </div>

          <div className="pillar-strip">
            {pillars.map((p) => (
              <button
                key={p.id}
                type="button"
                className="pillar-summary-item"
                onClick={() => onNavigate('pillars')}
              >
                <div className="row-between" style={{ width: '100%' }}>
                  <strong className="small">{p.shortName}</strong>
                  <span
                    className={`status-chip ${
                      p.status === 'done'
                        ? 'sage'
                        : p.status === 'alert'
                          ? 'clay'
                          : p.status === 'in_progress'
                            ? 'teal'
                            : ''
                    }`}
                    style={{ padding: '2px 7px', fontSize: '0.7rem' }}
                  >
                    {p.status === 'done' ? 'Done' : p.status === 'alert' ? 'Check' : p.status === 'in_progress' ? 'Active' : 'Due'}
                  </span>
                </div>
                <span className="micro muted tabular">{p.progressText}</span>
                <div className="meter">
                  <div
                    className={`meter-fill ${p.accentToken === 'sage' ? '' : p.accentToken}`}
                    style={{ width: `${Math.round(p.progressRatio * 100)}%` }}
                  />
                </div>
              </button>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}

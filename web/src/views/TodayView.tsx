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
  const nextMealLabel = !state.meals.breakfast
    ? 'Breakfast'
    : !state.meals.lunch
      ? 'Lunch'
      : !state.meals.dinner
        ? 'Dinner'
        : 'Kitchen Lock';
  const focus = schedule.rightNow;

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
          <h1>Today</h1>
          <p className="small muted">
            {schedule.phase.label} · {glowUp.phaseLabel}
          </p>
        </div>
        <div className="view-header-meta">
          <span className="clock-readout tabular">{istTimeLabel}</span>
          <span className="status-chip sage tabular">Day {glowUp.glowUpDay} / 90</span>
          {schedule.quietActive && (
            <span className="status-chip amber">Quiet active</span>
          )}
        </div>
      </header>

      {schedule.isNightDimSuggested && theme === 'light' && (
        <div className="dim-banner" role="status">
          <div>
            <strong>Past {formatHHMM12h(rules.anchors.windDown)} IST wind-down</strong>
            <p className="small muted">Dim Mode reduces evening glare before your sleep anchor.</p>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onSetTheme('dark')}>
            <Icon name="moon" size={16} />
            Switch to Dim Mode
          </button>
        </div>
      )}

      {/* Right Now focus card */}
      <section className={focusClass} aria-label="Right now focus">
        {focus ? (
          <>
            <div className="row-between">
              <span className={`status-chip ${focus.resolved.severity === 'strict' ? 'clay' : focus.resolved.severity === 'firm' ? 'amber' : 'sage'}`}>
                Right Now · {focus.resolved.severity.toUpperCase()}
              </span>
              {focus.bypassesQuiet && schedule.quietActive && (
                <span className="micro muted">Protected curfew overrides quiet mode</span>
              )}
            </div>
            <h2>{focus.resolved.title}</h2>
            <p className="small">{focus.resolved.body}</p>
            <p className="micro muted">
              <strong>Why:</strong> {focus.resolved.why} · <strong>If skipped:</strong> {focus.resolved.consequence}
            </p>
            <div className="row-wrap">
              {focus.resolved.actionDescriptors.map((act, idx) => (
                <button
                  key={act.id}
                  type="button"
                  className={`btn btn-sm ${idx === 0 ? 'btn-primary' : ''}`}
                  onClick={() => onAlertAction(focus.templateId, act.id)}
                >
                  {act.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <span className="status-chip sage">All quiet right now</span>
            <h2>Steady rhythm locked</h2>
            <p className="small muted">
              Next 20-20-20 eye break in <span className="tabular">{formatTimerShort(schedule.timers.nextEyeBreakSec)}</span> ·
              Water check in <span className="tabular">{formatTimerShort(schedule.timers.nextWaterNudgeSec)}</span>.
              Stay hydrated and keep hands off your face.
            </p>
            <div className="row-wrap">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onAddWater(250)}>
                <Icon name="water" size={16} />
                +250 ml Water
              </button>
              <button type="button" className="btn btn-sm" onClick={onOpenBreathing}>
                <Icon name="breath" size={16} />
                60s Reset
              </button>
            </div>
          </>
        )}
      </section>

      {/* Quick Log Row */}
      <section aria-label="Quick actions">
        <div className="quick-row">
          <button type="button" className="quick-tile" onClick={() => onAddWater(250)}>
            <Icon name="water" size={18} />
            <strong>+250 ml Water</strong>
            <span className="tabular">{state.waterMl} / {waterTarget.totalMl} ml</span>
          </button>
          <button type="button" className="quick-tile" onClick={onHandsOff}>
            <Icon name="hand" size={18} />
            <strong>Hands-Off</strong>
            <span>Log touch &amp; reset</span>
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
            <span>Craving / Swiggy guard</span>
          </button>
          <button type="button" className="quick-tile" onClick={onOpenBreathing}>
            <Icon name="breath" size={18} />
            <strong>60s Reset</strong>
            <span>Breathing &amp; focus</span>
          </button>
          <button type="button" className="quick-tile" onClick={onQuickMeal}>
            <Icon name="meal" size={18} />
            <strong>Log {nextMealLabel}</strong>
            <span>Window {formatHHMM12h(rules.anchors.eatStart)}–{formatHHMM12h(rules.anchors.eatEnd)}</span>
          </button>
          <button
            type="button"
            className={`quick-tile ${schedule.quietActive ? 'active' : ''}`}
            onClick={onToggleQuietMode}
          >
            <Icon name="quiet" size={18} />
            <strong>{schedule.quietActive ? 'End Quiet Mode' : 'Class Quiet Mode'}</strong>
            <span>{schedule.quietActive ? 'Auto-resumes automatically' : 'Mute gentle pings 60m'}</span>
          </button>
        </div>
      </section>

      <div className="grid-2">
        {/* IST Anchor Rail */}
        <section className="surface section-stack" aria-label="IST Daily Anchor Rail">
          <div className="row-between">
            <h2>IST Anchor Rail</h2>
            <span className="micro muted">{rules.anchors.timezone}</span>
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
        </section>

        {/* 90-Day Calm Consistency & Weekly Grid */}
        <section className="surface section-stack" aria-label="90-day glow-up progress">
          <div className="row-between">
            <h2>90-Day Glow-Up</h2>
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
            <p className="small muted" style={{ marginBottom: 8 }}>
              Last 7 days (calm consistency — zero toxic streak wipe)
            </p>
            <div className="week-grid">
              {weeklyGrid.map((cell) => (
                <div
                  key={cell.dateIso}
                  className={`week-cell lvl-${cell.intensity} ${cell.isToday ? 'today' : ''}`}
                  title={`${cell.dateIso}: ${cell.completedPillars} pillars`}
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
            <span className="micro muted">Tab timers only</span>
          </div>
        </section>
      </div>

      {/* 10-Pillar Overview Strip */}
      <section className="section-stack" aria-label="All 10 habit pillars overview">
        <div className="row-between">
          <h2>10 Pillars Overview</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('pillars')}>
            Open full board
          </button>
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
      </section>
    </div>
  );
}

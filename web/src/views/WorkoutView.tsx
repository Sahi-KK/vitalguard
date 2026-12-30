import { useId, useState } from 'react';
import { CATALOG } from '../../../shared/lib/index.mjs';
import type { RulesPayload, StatePayload } from '../../../shared/lib/index.mjs';
import { getMissedWorkoutEscalation } from '../core/habitEngine.ts';
import { WorkoutPlayer } from '../components/WorkoutPlayer.tsx';
import type { WorkoutDef } from '../components/WorkoutPlayer.tsx';
import { Icon } from '../components/Icon.tsx';

interface WorkoutViewProps {
  state: StatePayload;
  rules: RulesPayload;
  onFinishWorkout: (workoutId: string) => Promise<string | null>;
  onChangeSteps: (amount: number, mode: 'add' | 'set') => Promise<void>;
}

export function WorkoutView({
  state,
  rules,
  onFinishWorkout,
  onChangeSteps
}: WorkoutViewProps) {
  const customStepsId = useId();
  const workouts = CATALOG.workouts as WorkoutDef[];
  const [activeWorkoutId, setActiveWorkoutId] = useState<string | null>(null);
  const [customSteps, setCustomSteps] = useState('');
  const [hint, setHint] = useState<string | null>(null);

  const escalation = getMissedWorkoutEscalation(state);
  const activeWorkout = workouts.find((w) => w.id === activeWorkoutId) ?? null;

  if (activeWorkout) {
    return (
      <div className="section-stack">
        <header className="view-header">
          <h1>Workouts</h1>
          <span className="status-chip sage">No equipment needed</span>
        </header>
        <WorkoutPlayer
          workout={activeWorkout}
          onComplete={async (id) => {
            const msg = await onFinishWorkout(id);
            if (msg) setHint(msg);
          }}
          onExit={() => setActiveWorkoutId(null)}
        />
      </div>
    );
  }

  const stepsRatio = Math.min(1, state.steps / Math.max(1, rules.stepsTarget));

  return (
    <div className="section-stack">
      <header className="view-header">
        <div>
          <h1>Workouts &amp; Steps</h1>
          <p className="small muted">4 beginner no-equipment home workouts with built-in warm-up &amp; cool-down.</p>
        </div>
        <span className={`status-chip ${state.workout.completedToday ? 'sage' : escalation.level === 'day3_strict' ? 'clay' : 'amber'}`}>
          {state.workout.completedToday ? 'Done today' : `${state.workout.missedStreak} missed day(s)`}
        </span>
      </header>

      {hint && (
        <div className="recessed" style={{ background: 'var(--sage-soft)', color: 'var(--sage-strong)' }}>
          {hint}
        </div>
      )}

      {/* Missed-workout escalation ladder */}
      <section
        className={`focus-card ${
          escalation.level === 'day3_strict'
            ? 'accent-strict'
            : escalation.level === 'day2_mini'
              ? 'accent-firm'
              : 'accent-calm'
        }`}
      >
        <div className="row-between">
          <h2>{escalation.headline}</h2>
          <span className="status-chip">
            {escalation.level === 'on_track'
              ? 'On track'
              : escalation.level === 'day3_strict'
                ? 'Day 3+ Escalation'
                : escalation.level === 'day2_mini'
                  ? 'Day 2 Recovery'
                  : 'Day 1 Ready'}
          </span>
        </div>
        <p className="small">{escalation.message}</p>
        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setActiveWorkoutId(escalation.recommendedWorkoutId)}
          >
            <Icon name="play" size={16} />
            Start Recommended Session
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setActiveWorkoutId('workout_mini_7min')}
          >
            Run 7-Min Minimum
          </button>
        </div>
      </section>

      {/* Steps logger */}
      <section className="surface section-stack">
        <div className="row-between">
          <h2>Daily Steps</h2>
          <span className="small tabular" style={{ fontWeight: 650 }}>
            {state.steps.toLocaleString('en-IN')} / {rules.stepsTarget.toLocaleString('en-IN')}
          </span>
        </div>
        <div className="meter">
          <div className="meter-fill" style={{ width: `${Math.round(stepsRatio * 100)}%` }} />
        </div>
        <div className="row-wrap">
          <button type="button" className="btn btn-sm" onClick={() => onChangeSteps(500, 'add')}>+500</button>
          <button type="button" className="btn btn-sm" onClick={() => onChangeSteps(1000, 'add')}>+1,000</button>
          <button type="button" className="btn btn-sm" onClick={() => onChangeSteps(2500, 'add')}>+2,500</button>
          <div className="row-wrap">
            <label htmlFor={customStepsId} className="sr-only">Set exact steps</label>
            <input
              id={customStepsId}
              type="number"
              inputMode="numeric"
              placeholder="Set exact"
              className="input"
              style={{ width: 120 }}
              value={customSteps}
              onChange={(e) => setCustomSteps(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const parsed = Number.parseInt(customSteps, 10);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  await onChangeSteps(parsed, 'set');
                  setCustomSteps('');
                }
              }}
            >
              Set
            </button>
          </div>
        </div>
      </section>

      {/* All 4 beginner bodyweight workouts */}
      <section className="surface section-stack" aria-label="Beginner bodyweight workout catalog">
        <h2>Home Bodyweight Library</h2>
        {workouts.map((w) => (
          <div key={w.id} className="pillar-divider-row row-between">
            <div style={{ flex: '1 1 260px' }}>
              <div className="row-wrap">
                <h3>{w.name}</h3>
                <span className="status-chip teal tabular">{w.durationMinutes} min</span>
              </div>
              <p className="small muted" style={{ marginTop: 4 }}>{w.targetFocus}</p>
              <p className="micro muted" style={{ marginTop: 2 }}>
                {w.warmup.length} warm-up · {w.main.rounds}×{w.main.exercises.length} main · {w.cooldown.length} cool-down
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setActiveWorkoutId(w.id)}
            >
              <Icon name="play" size={16} />
              Start
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}

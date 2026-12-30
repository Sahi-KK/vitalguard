import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon.tsx';

export interface ExerciseItem {
  id: string;
  name: string;
  durationSec: number;
  reps: string | null;
  cue: string;
  beginnerMod: string;
}

export interface WorkoutDef {
  id: string;
  name: string;
  durationMinutes: number;
  difficulty: string;
  equipment: string;
  targetFocus: string;
  warmup: ExerciseItem[];
  main: {
    rounds: number;
    workSec: number;
    restSec: number;
    roundRestSec: number;
    exercises: ExerciseItem[];
  };
  cooldown: ExerciseItem[];
}

interface QueueStep {
  phase: 'Warm-Up' | 'Main Round' | 'Rest' | 'Cool-Down';
  name: string;
  durationSec: number;
  reps: string | null;
  cue: string;
  beginnerMod: string;
  roundLabel?: string;
}

function buildQueue(workout: WorkoutDef): QueueStep[] {
  const steps: QueueStep[] = [];
  for (const w of workout.warmup) {
    steps.push({
      phase: 'Warm-Up',
      name: w.name,
      durationSec: w.durationSec,
      reps: w.reps,
      cue: w.cue,
      beginnerMod: w.beginnerMod
    });
  }
  for (let round = 1; round <= workout.main.rounds; round += 1) {
    const label = `Round ${round} of ${workout.main.rounds}`;
    workout.main.exercises.forEach((ex, idx) => {
      steps.push({
        phase: 'Main Round',
        name: ex.name,
        durationSec: ex.durationSec || workout.main.workSec,
        reps: ex.reps,
        cue: ex.cue,
        beginnerMod: ex.beginnerMod,
        roundLabel: label
      });
      const isLastInRound = idx === workout.main.exercises.length - 1;
      if (!isLastInRound && workout.main.restSec > 0) {
        steps.push({
          phase: 'Rest',
          name: 'Rest & Sip Water',
          durationSec: workout.main.restSec,
          reps: null,
          cue: `Next: ${workout.main.exercises[idx + 1].name}`,
          beginnerMod: 'Walk calmly in place and breathe through your nose.',
          roundLabel: label
        });
      }
    });
    if (round < workout.main.rounds && workout.main.roundRestSec > 0) {
      steps.push({
        phase: 'Rest',
        name: 'Round Recovery Break',
        durationSec: workout.main.roundRestSec,
        reps: null,
        cue: 'Shake out arms & legs. Reset posture before the next round.',
        beginnerMod: 'Take 15 extra seconds if breathing feels rushed.',
        roundLabel: label
      });
    }
  }
  for (const c of workout.cooldown) {
    steps.push({
      phase: 'Cool-Down',
      name: c.name,
      durationSec: c.durationSec,
      reps: c.reps,
      cue: c.cue,
      beginnerMod: c.beginnerMod
    });
  }
  return steps;
}

interface WorkoutPlayerProps {
  workout: WorkoutDef;
  onComplete: (workoutId: string) => Promise<void>;
  onExit: () => void;
}

export function WorkoutPlayer({ workout, onComplete, onExit }: WorkoutPlayerProps) {
  const queue = useMemo(() => buildQueue(workout), [workout]);
  const [idx, setIdx] = useState(0);
  const [secLeft, setSecLeft] = useState(queue[0]?.durationSec ?? 30);
  const [running, setRunning] = useState(false);
  const [completed, setCompleted] = useState(false);

  const current = queue[idx];

  useEffect(() => {
    setIdx(0);
    setSecLeft(queue[0]?.durationSec ?? 30);
    setRunning(false);
    setCompleted(false);
  }, [queue]);

  useEffect(() => {
    if (!running || completed || !current) return;
    const id = window.setInterval(() => {
      setSecLeft((prev) => {
        if (prev > 1) return prev - 1;
        if (idx + 1 < queue.length) {
          const next = idx + 1;
          setIdx(next);
          return queue[next].durationSec;
        }
        setRunning(false);
        setCompleted(true);
        void onComplete(workout.id);
        return 0;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, completed, current, idx, queue, onComplete, workout.id]);

  const jumpTo = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(queue.length - 1, nextIdx));
    setIdx(clamped);
    setSecLeft(queue[clamped].durationSec);
  };

  if (completed) {
    return (
      <div className="surface section-stack">
        <span className="status-chip sage">Session Complete</span>
        <h2>{workout.name} — Done!</h2>
        <p className="small muted">
          Two fast follow-ups locked in by VitalGuard:
        </p>
        <ul className="small" style={{ paddingLeft: 20, margin: 0, display: 'grid', gap: 6 }}>
          <li>Drink <strong>+500 ml bonus water</strong> to replace sweat.</li>
          <li>Wash sweat &amp; oil off your face gently within 20 minutes to prevent breakouts.</li>
        </ul>
        <button type="button" className="btn btn-primary" onClick={onExit}>
          Return to Workouts
        </button>
      </div>
    );
  }

  const ratio = queue.length > 0 ? (idx + 1) / queue.length : 1;

  return (
    <div className="surface section-stack">
      <div className="row-between">
        <div>
          <span className={`status-chip ${current.phase === 'Rest' ? 'teal' : current.phase === 'Main Round' ? 'sage' : 'amber'}`}>
            {current.phase}{current.roundLabel ? ` · ${current.roundLabel}` : ''}
          </span>
          <h2 style={{ marginTop: 8 }}>{workout.name}</h2>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onExit}>
          Exit
        </button>
      </div>

      <div className="meter" aria-label={`Workout step ${idx + 1} of ${queue.length}`}>
        <div className="meter-fill" style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>

      <div className="recessed section-stack" style={{ textAlign: 'center', gap: 8 }}>
        <p className="micro muted tabular">Step {idx + 1} / {queue.length}</p>
        <h3 style={{ fontSize: '1.28rem' }}>{current.name}</h3>
        <div className="pause-countdown tabular" aria-live="polite">{secLeft}s</div>
        {current.reps && <span className="small muted">Target: {current.reps}</span>}
        <p className="small">{current.cue}</p>
        <p className="micro muted">Beginner mod: {current.beginnerMod}</p>
      </div>

      <div className="row-wrap" style={{ justifyContent: 'center' }}>
        <button
          type="button"
          className="btn"
          disabled={idx === 0}
          onClick={() => jumpTo(idx - 1)}
        >
          <Icon name="back" size={18} />
          Prev
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setRunning((r) => !r)}
        >
          <Icon name={running ? 'pause' : 'play'} size={18} />
          {running ? 'Pause' : 'Start Timer'}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (idx + 1 < queue.length) {
              jumpTo(idx + 1);
            } else {
              setRunning(false);
              setCompleted(true);
              void onComplete(workout.id);
            }
          }}
        >
          <Icon name="skip" size={18} />
          {idx + 1 < queue.length ? 'Skip' : 'Finish'}
        </button>
      </div>
    </div>
  );
}

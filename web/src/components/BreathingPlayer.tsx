import { useEffect, useMemo, useState } from 'react';
import { CATALOG } from '../../../shared/lib/index.mjs';
import { Icon } from './Icon.tsx';

interface ProtocolPhase {
  kind: 'inhale' | 'hold' | 'exhale' | 'holdAfter';
  label: string;
  seconds: number;
}

interface ProtocolDef {
  id: string;
  name: string;
  bestFor: string;
  cycles: number;
  totalSeconds: number;
  phases: ProtocolPhase[];
}

interface BreathingPlayerProps {
  onComplete: (protocolId: string) => Promise<void>;
  compact?: boolean;
}

export function BreathingPlayer({ onComplete, compact = false }: BreathingPlayerProps) {
  const protocols = useMemo(
    () => (CATALOG.stressFocus?.breathingProtocols ?? []) as ProtocolDef[],
    []
  );
  const grounding = CATALOG.stressFocus?.grounding as {
    id: string;
    name: string;
    bestFor: string;
    steps: Array<{ count: number; sense: string; prompt: string }>;
  };

  const [selectedId, setSelectedId] = useState<string>(protocols[0]?.id ?? 'box_4444');
  const [running, setRunning] = useState(false);
  const [cycleIdx, setCycleIdx] = useState(0);
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [secLeft, setSecLeft] = useState(protocols[0]?.phases[0]?.seconds ?? 4);
  const [groundStep, setGroundStep] = useState(0);
  const [doneBanner, setDoneBanner] = useState<string | null>(null);

  const activeProtocol = protocols.find((p) => p.id === selectedId) ?? null;
  const isGrounding = selectedId === 'grounding_54321';
  const currentPhase = activeProtocol ? activeProtocol.phases[phaseIdx] ?? activeProtocol.phases[0] : null;

  useEffect(() => {
    if (!running || !activeProtocol || isGrounding) return;
    const id = window.setInterval(() => {
      setSecLeft((prev) => {
        if (prev > 1) return prev - 1;
        const nextPhaseIdx = phaseIdx + 1;
        if (nextPhaseIdx < activeProtocol.phases.length) {
          setPhaseIdx(nextPhaseIdx);
          return activeProtocol.phases[nextPhaseIdx].seconds;
        }
        const nextCycle = cycleIdx + 1;
        if (nextCycle < activeProtocol.cycles) {
          setCycleIdx(nextCycle);
          setPhaseIdx(0);
          return activeProtocol.phases[0].seconds;
        }
        setRunning(false);
        setDoneBanner(`Finished ${activeProtocol.name}. Notice your shoulders drop.`);
        void onComplete(activeProtocol.id);
        return activeProtocol.phases[0].seconds;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, activeProtocol, isGrounding, phaseIdx, cycleIdx, onComplete]);

  const handleSelect = (id: string) => {
    setSelectedId(id);
    setRunning(false);
    setCycleIdx(0);
    setPhaseIdx(0);
    setGroundStep(0);
    setDoneBanner(null);
    const proto = protocols.find((p) => p.id === id);
    setSecLeft(proto?.phases[0]?.seconds ?? 4);
  };

  return (
    <div className="section-stack">
      <div className="row-wrap" role="tablist" aria-label="Breathing and grounding exercises">
        {protocols.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={selectedId === p.id}
            className={`btn btn-sm ${selectedId === p.id ? 'btn-primary' : ''}`}
            onClick={() => handleSelect(p.id)}
          >
            {p.name.split(' (')[0]}
          </button>
        ))}
        <button
          type="button"
          role="tab"
          aria-selected={isGrounding}
          className={`btn btn-sm ${isGrounding ? 'btn-primary' : ''}`}
          onClick={() => handleSelect('grounding_54321')}
        >
          5-4-3-2-1 Grounding
        </button>
      </div>

      {doneBanner && (
        <div className="recessed" style={{ background: 'var(--sage-soft)', color: 'var(--sage-strong)' }}>
          {doneBanner}
        </div>
      )}

      {isGrounding ? (
        <div className="section-stack">
          <p className="small muted">{grounding.bestFor}</p>
          <div className="recessed" aria-live="polite">
            <span className="status-chip sage">
              {grounding.steps[groundStep].count} · {grounding.steps[groundStep].sense}
            </span>
            <p style={{ marginTop: 10, fontWeight: 600 }}>
              {grounding.steps[groundStep].prompt}
            </p>
          </div>
          <div className="row-wrap">
            {groundStep < grounding.steps.length - 1 ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setGroundStep((s) => s + 1)}
              >
                Next Sense
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await onComplete('grounding_54321');
                  setDoneBanner('5-4-3-2-1 grounding logged. Pick one calm next step.');
                  setGroundStep(0);
                }}
              >
                <Icon name="check" size={18} />
                Finish &amp; Log Reset
              </button>
            )}
            {groundStep > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => setGroundStep(0)}>
                Restart
              </button>
            )}
          </div>
        </div>
      ) : activeProtocol && currentPhase ? (
        <div className={compact ? 'section-stack' : 'breath-stage'}>
          {!compact && <p className="small muted">{activeProtocol.bestFor}</p>}
          <div
            className={`breath-orb ${running ? currentPhase.kind : ''}`}
            aria-live="polite"
            style={compact ? { margin: '0 auto' } : undefined}
          >
            <div>
              <div className="pause-countdown tabular" style={{ fontSize: '2.2rem' }}>
                {running ? `${secLeft}s` : `${activeProtocol.totalSeconds}s`}
              </div>
              <div className="small" style={{ marginTop: 4, fontWeight: 600 }}>
                {running ? currentPhase.label : 'Ready'}
              </div>
            </div>
          </div>
          <p className="small muted tabular" style={{ textAlign: 'center' }}>
            Cycle {Math.min(activeProtocol.cycles, cycleIdx + 1)} of {activeProtocol.cycles}
          </p>
          <div className="row-wrap" style={{ justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setDoneBanner(null);
                setRunning((prev) => !prev);
              }}
            >
              <Icon name={running ? 'pause' : 'play'} size={18} />
              {running ? 'Pause' : 'Start Reset'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setRunning(false);
                setCycleIdx(0);
                setPhaseIdx(0);
                setSecLeft(activeProtocol.phases[0].seconds);
              }}
            >
              Reset
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

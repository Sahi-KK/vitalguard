import { useEffect, useId, useMemo, useState } from 'react';
import { getRecoveryFix, getSwapsForTags } from '../../../shared/lib/index.mjs';
import type { PillarId, RecoveryFix } from '../../../shared/lib/index.mjs';
import {
  chooseSafeExit,
  chooseWaterFirst,
  confirmSlip,
  createPauseState,
  dismissCancelPrompt,
  getProgressRatio,
  getRemainingSeconds,
  markPauseRecovered,
  requestCancelDuringPause,
  setPauseVisibility,
  tickPause
} from '../core/pauseMachine.ts';
import type { PauseMachineState } from '../core/pauseMachine.ts';
import { Dialog } from './Dialog.tsx';
import { Icon } from './Icon.tsx';

interface FrictionPauseModalProps {
  open: boolean;
  trigger: string;
  pillar: PillarId;
  durationSec?: number;
  swapTags?: string[];
  headline?: string;
  reasonText?: string;
  lateNightOnly?: boolean;
  onClose: () => void;
  onSafeExit: (pillar: PillarId, trigger: string) => Promise<void>;
  onWaterFirst: (pillar: PillarId, trigger: string) => Promise<void>;
  onLogSlip: (pillar: PillarId, trigger: string, note: string) => Promise<{ recoveryFix: RecoveryFix | null; followUpHint: string | null }>;
  onRecoveryDone: (recoveryFixId: string, pillar: PillarId) => Promise<void>;
}

export function FrictionPauseModal({
  open,
  trigger,
  pillar,
  durationSec = 60,
  swapTags = ['swiggy', 'zomato', 'junk'],
  headline = '60-Second Friction Pause',
  reasonText = 'Pause before acting on an urge. Drink water, check a ₹0 home swap, and decide intentionally.',
  lateNightOnly = false,
  onClose,
  onSafeExit,
  onWaterFirst,
  onLogSlip,
  onRecoveryDone
}: FrictionPauseModalProps) {
  const noteId = useId();
  const [machine, setMachine] = useState<PauseMachineState>(() =>
    createPauseState({
      trigger,
      pillar,
      durationSec,
      swapTags,
      visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible'
    })
  );
  const [note, setNote] = useState('');
  const [slipFix, setSlipFix] = useState<RecoveryFix | null>(null);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [alreadySlippedConfirm, setAlreadySlippedConfirm] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNote('');
    setSlipFix(null);
    setFollowUp(null);
    setAlreadySlippedConfirm(false);
    setMachine(
      createPauseState({
        trigger,
        pillar,
        durationSec,
        swapTags,
        recoveryFixId: getRecoveryFix(pillar)?.id ?? 'fix_water_walk_protein',
        nowMs: Date.now(),
        visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible'
      })
    );
  }, [open, trigger, pillar, durationSec, swapTags]);

  // Countdown ticks strictly while document is visible.
  useEffect(() => {
    if (!open) return;
    const onVis = () => {
      setMachine((prev) =>
        setPauseVisibility(prev, document.visibilityState === 'visible', Date.now())
      );
    };
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(() => {
      setMachine((prev) => tickPause(prev, Date.now()));
    }, 250);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(id);
    };
  }, [open]);

  const swaps = useMemo(
    () => getSwapsForTags(swapTags, { lateNightSafeOnly: lateNightOnly, limit: 3 }),
    [swapTags, lateNightOnly]
  );

  const remaining = getRemainingSeconds(machine);
  const progress = getProgressRatio(machine);

  const handleSafeExit = async () => {
    setMachine((prev) => chooseSafeExit(prev));
    await onSafeExit(pillar, trigger);
    onClose();
  };

  const handleWaterFirst = async () => {
    setMachine((prev) => chooseWaterFirst(prev));
    await onWaterFirst(pillar, trigger);
    onClose();
  };

  const handleSlip = async (mode: 'override_after_pause' | 'already_slipped') => {
    const res = confirmSlip(machine, { mode, note, nowMs: Date.now() });
    if (!res.allowed) {
      setMachine(res.machine);
      return;
    }
    setMachine(res.machine);
    const logged = await onLogSlip(pillar, trigger, note || `Logged via friction pause (${mode})`);
    setSlipFix(logged.recoveryFix ?? getRecoveryFix(pillar));
    setFollowUp(logged.followUpHint);
  };

  const handleRecoveryComplete = async () => {
    const fixId = slipFix?.id ?? machine.recoveryFixId;
    setMachine((prev) => markPauseRecovered(prev));
    await onRecoveryDone(fixId, pillar);
    onClose();
  };

  return (
    <Dialog
      open={open}
      title={headline}
      hideCloseButton={machine.phase === 'counting' || machine.phase === 'paused_hidden'}
      onClose={onClose}
      onCancelIntercept={() => {
        if (machine.phase === 'counting' || machine.phase === 'paused_hidden') {
          setMachine((prev) => requestCancelDuringPause(prev));
          return true;
        }
        return false;
      }}
    >
      {machine.phase === 'slipped' && slipFix ? (
        <div className="section-stack">
          <div className="recessed">
            <strong>Zero guilt — recovery starts right now</strong>
            <p className="small muted" style={{ marginTop: 4 }}>
              {followUp ?? 'One slip does not erase your rhythm. Complete this quick fix to close the loop.'}
            </p>
          </div>
          <div>
            <h3>{slipFix.title}</h3>
            <ol className="small" style={{ paddingLeft: 20, marginTop: 8, display: 'grid', gap: 6 }}>
              {slipFix.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <div className="row-wrap">
            <button type="button" className="btn btn-primary" onClick={handleRecoveryComplete}>
              <Icon name="check" size={18} />
              Done with Recovery Fix
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              I will finish shortly
            </button>
          </div>
        </div>
      ) : (
        <div className="section-stack">
          <p className="small muted">{reasonText}</p>

          <div className="recessed" style={{ textAlign: 'center' }}>
            <div className="pause-countdown tabular" aria-live="polite">
              {machine.overrideUnlocked ? '0s' : `${remaining}s`}
            </div>
            <p className="small muted" style={{ marginTop: 6 }}>
              {machine.phase === 'paused_hidden'
                ? 'Timer paused while this tab is hidden — stay present to finish.'
                : machine.overrideUnlocked
                  ? 'Pause complete. Choose intentionally.'
                  : 'Keep this tab open and take slow breaths.'}
            </p>
            <div className="meter" style={{ marginTop: 12 }}>
              <div className="meter-fill amber" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          </div>

          {machine.escapeConfirmRequested && (
            <div className="disclaimer-note" role="alert" style={{ background: 'var(--amber-soft)' }}>
              <p className="small">
                <strong>Escape pressed during pause.</strong> Closing early breaks the friction loop — step away safely instead?
              </p>
              <div className="row-wrap" style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSafeExit}>
                  Step Away Safely
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setMachine((prev) => dismissCancelPrompt(prev))}
                >
                  Continue Countdown
                </button>
              </div>
            </div>
          )}

          {swaps.length > 0 && (
            <div className="section-stack" style={{ gap: 8 }}>
              <h3>₹0 Indian swaps right now</h3>
              {swaps.map((sw) => (
                <div key={sw.id} className="recessed" style={{ padding: '10px 12px' }}>
                  <div className="row-between">
                    <strong className="small">{sw.title}</strong>
                    <span className="status-chip sage">~₹{sw.estimatedHomeCostInr} home</span>
                  </div>
                  <p className="small muted" style={{ marginTop: 4 }}>{sw.quickHomeSwap}</p>
                  <p className="micro muted" style={{ marginTop: 2 }}>Ordering instead? {sw.orderBetterSwap}</p>
                </div>
              ))}
            </div>
          )}

          <div className="row-wrap">
            <button type="button" className="btn btn-primary" onClick={handleSafeExit}>
              <Icon name="shield" size={18} />
              Step Away &amp; Resist
            </button>
            <button type="button" className="btn btn-teal" onClick={handleWaterFirst}>
              <Icon name="water" size={18} />
              Drink 250 ml First
            </button>
          </div>

          <div className="field">
            <label htmlFor={noteId}>Optional note (stays E2EE encrypted)</label>
            <input
              id={noteId}
              type="text"
              className="input"
              maxLength={240}
              placeholder="e.g. stressed after lecture, hungry for something crunchy"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!machine.overrideUnlocked}
              onClick={() => handleSlip('override_after_pause')}
            >
              {machine.overrideUnlocked
                ? 'Log Slip -> Show Recovery Fix'
                : `Override locked (${remaining}s)`}
            </button>

            {!alreadySlippedConfirm ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setAlreadySlippedConfirm(true)}
              >
                Already slipped?
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleSlip('already_slipped')}
              >
                Confirm slip &amp; get fix
              </button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

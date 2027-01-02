import { useId, useState } from 'react';
import {
  VALID_PILLARS,
  VALID_SEVERITIES,
  VALID_TRIGGER_TYPES,
  classifyUrl
} from '../../../shared/lib/index.mjs';
import type {
  CustomRule,
  PillarId,
  RuleTriggerType,
  RulesPayload,
  Severity
} from '../../../shared/lib/index.mjs';
import {
  addCustomRule,
  listActiveRules,
  matchCustomRules,
  softDeleteCustomRule,
  toggleCustomRule,
  updateCustomRule
} from '../core/customRules.ts';
import { Icon } from '../components/Icon.tsx';

interface RulesViewProps {
  rules: RulesPayload;
  onSaveRules: (nextRules: RulesPayload) => Promise<void>;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function RulesView({ rules, onSaveRules }: RulesViewProps) {
  const titleId = useId();
  const pillarId = useId();
  const triggerId = useId();
  const targetsId = useId();
  const pauseId = useId();
  const cooldownId = useId();
  const intervalId = useId();
  const severityId = useId();
  const promptId = useId();
  const fixId = useId();
  const startId = useId();
  const endId = useId();
  const testUrlId = useId();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [pillar, setPillar] = useState<PillarId>('eating_snacking');
  const [triggerType, setTriggerType] = useState<RuleTriggerType>('domain_visit');
  const [targets, setTargets] = useState('');
  const [intervalMin, setIntervalMin] = useState('45');
  const [pauseSeconds, setPauseSeconds] = useState('60');
  const [cooldownMin, setCooldownMin] = useState('30');
  const [severity, setSeverity] = useState<Severity>('firm');
  const [promptMessage, setPromptMessage] = useState('');
  const [recoveryFix, setRecoveryFix] = useState('');
  const [useSchedule, setUseSchedule] = useState(false);
  const [schedStart, setSchedStart] = useState('21:00');
  const [schedEnd, setSchedEnd] = useState('07:30');
  const [schedDays, setSchedDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [testUrl, setTestUrl] = useState('');

  const activeRules = listActiveRules(rules);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setPillar('eating_snacking');
    setTriggerType('domain_visit');
    setTargets('');
    setIntervalMin('45');
    setPauseSeconds('60');
    setCooldownMin('30');
    setSeverity('firm');
    setPromptMessage('');
    setRecoveryFix('');
    setUseSchedule(false);
    setFormErrors([]);
  };

  const loadForEdit = (rule: CustomRule) => {
    setEditingId(rule.id);
    setTitle(rule.title);
    setPillar(rule.pillar);
    setTriggerType(rule.triggerType);
    setTargets(rule.matchTargets.join(', '));
    setIntervalMin(rule.intervalMin !== null ? String(rule.intervalMin) : '45');
    setPauseSeconds(String(rule.pauseSeconds));
    setCooldownMin(String(rule.cooldownMin));
    setSeverity(rule.severity);
    setPromptMessage(rule.promptMessage);
    setRecoveryFix(rule.recoveryFix);
    if (rule.schedule) {
      setUseSchedule(true);
      setSchedStart(rule.schedule.start);
      setSchedEnd(rule.schedule.end);
      setSchedDays(rule.schedule.days);
    } else {
      setUseSchedule(false);
    }
    setFormErrors([]);
  };

  const handleSave = async () => {
    const input = {
      title,
      pillar,
      triggerType,
      matchTargets: targets.split(',').map((s) => s.trim()).filter(Boolean),
      intervalMin:
        triggerType === 'idle_duration' || triggerType === 'interval'
          ? Number.parseInt(intervalMin, 10) || 30
          : null,
      pauseSeconds: Number.parseInt(pauseSeconds, 10) || 0,
      cooldownMin: Number.parseInt(cooldownMin, 10) || 0,
      severity,
      promptMessage: promptMessage || `Pause and double-check: ${title}`,
      recoveryFix: recoveryFix || 'Drink 250 ml water, step away for 2 minutes, and reset.',
      schedule: useSchedule ? { days: schedDays, start: schedStart, end: schedEnd } : null,
      enabled: true
    };
    const res = editingId
      ? updateCustomRule(rules, editingId, input, Date.now())
      : addCustomRule(rules, input, Date.now());
    if (!res.rule) {
      setFormErrors(res.errors);
      return;
    }
    await onSaveRules(res.rules);
    resetForm();
  };

  const toggleDay = (d: number) => {
    setSchedDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  };

  const testResult = testUrl.trim()
    ? classifyUrl(testUrl.trim(), Date.now(), rules)
    : null;
  const matchedCustom = testUrl.trim()
    ? matchCustomRules(rules, {
        nowMs: Date.now(),
        timezone: rules.anchors.timezone,
        triggerType: 'domain_visit',
        target: testUrl.trim()
      })
    : [];

  return (
    <div className="section-stack">
      <header className="view-header">
        <div>
          <h1>Custom Rules</h1>
          <p className="small muted">Add sites or habits to nudge you on Web, Chrome, Mac, and Android.</p>
        </div>
        <span className="status-chip sage tabular">{activeRules.length} active rule(s)</span>
      </header>

      <section className="surface section-stack">
        <h2>{editingId ? 'Edit Rule' : 'Create Custom Rule'}</h2>
        {formErrors.length > 0 && (
          <div className="disclaimer-note" role="alert" style={{ background: 'var(--clay-soft)', color: 'var(--clay)' }}>
            {formErrors.join(' ')}
          </div>
        )}

        <div className="grid-2">
          <div className="field">
            <label htmlFor={titleId}>Rule title</label>
            <input
              id={titleId}
              className="input"
              maxLength={120}
              placeholder="e.g. No Blinkit chips after 9 PM"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={pillarId}>Habit pillar</label>
            <select id={pillarId} className="select" value={pillar} onChange={(e) => setPillar(e.target.value as PillarId)}>
              {VALID_PILLARS.map((p) => (
                <option key={p} value={p}>{p.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={triggerId}>Trigger type</label>
            <select
              id={triggerId}
              className="select"
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as RuleTriggerType)}
            >
              {VALID_TRIGGER_TYPES.map((t) => (
                <option key={t} value={t}>{t.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={severityId}>Coach tone</label>
            <select
              id={severityId}
              className="select"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as Severity)}
            >
              {VALID_SEVERITIES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>

        {(triggerType === 'domain_visit' || triggerType === 'app_open') && (
          <div className="field">
            <label htmlFor={targetsId}>Domains / App package targets (comma-separated)</label>
            <input
              id={targetsId}
              className="input"
              placeholder="blinkit.com, swiggy.com, in.swiggy.android"
              value={targets}
              onChange={(e) => setTargets(e.target.value)}
            />
          </div>
        )}

        {(triggerType === 'idle_duration' || triggerType === 'interval') && (
          <div className="field">
            <label htmlFor={intervalId}>Interval / Idle threshold (minutes)</label>
            <input
              id={intervalId}
              type="number"
              min={1}
              max={1440}
              className="input"
              value={intervalMin}
              onChange={(e) => setIntervalMin(e.target.value)}
            />
          </div>
        )}

        <div className="grid-2">
          <div className="field">
            <label htmlFor={pauseId}>Friction pause (seconds, 0–600)</label>
            <input
              id={pauseId}
              type="number"
              min={0}
              max={600}
              className="input"
              value={pauseSeconds}
              onChange={(e) => setPauseSeconds(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={cooldownId}>Cooldown (minutes, 0–1440)</label>
            <input
              id={cooldownId}
              type="number"
              min={0}
              max={1440}
              className="input"
              value={cooldownMin}
              onChange={(e) => setCooldownMin(e.target.value)}
            />
          </div>
        </div>

        <label className="check-row" style={{ border: 0, padding: '4px 0' }}>
          <input type="checkbox" checked={useSchedule} onChange={(e) => setUseSchedule(e.target.checked)} />
          <span className="small">Restrict to IST schedule window (midnight wraparound supported)</span>
        </label>

        {useSchedule && (
          <div className="recessed section-stack" style={{ gap: 10 }}>
            <div className="grid-2">
              <div className="field">
                <label htmlFor={startId}>Start (HH:MM)</label>
                <input id={startId} type="time" className="input" value={schedStart} onChange={(e) => setSchedStart(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor={endId}>End (HH:MM)</label>
                <input id={endId} type="time" className="input" value={schedEnd} onChange={(e) => setSchedEnd(e.target.value)} />
              </div>
            </div>
            <div className="day-chips">
              {WEEKDAYS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  className="day-chip"
                  aria-pressed={schedDays.includes(idx)}
                  onClick={() => toggleDay(idx)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor={promptId}>Coach prompt message</label>
          <textarea
            id={promptId}
            className="textarea"
            maxLength={400}
            placeholder="Hold on — do you need this right now, or is it boredom?"
            value={promptMessage}
            onChange={(e) => setPromptMessage(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={fixId}>Recovery fix if slipped</label>
          <input
            id={fixId}
            className="input"
            maxLength={400}
            placeholder="Drink 500 ml water + 10-minute walk."
            value={recoveryFix}
            onChange={(e) => setRecoveryFix(e.target.value)}
          />
        </div>

        <div className="row-wrap">
          <button type="button" className="btn btn-primary" onClick={handleSave}>
            <Icon name="plus" size={18} />
            {editingId ? 'Save Changes' : 'Add Encrypted Rule'}
          </button>
          {editingId && (
            <button type="button" className="btn btn-ghost" onClick={resetForm}>
              Cancel Edit
            </button>
          )}
        </div>
      </section>

      <section className="surface section-stack">
        <h2>Active Rules</h2>
        {activeRules.length === 0 ? (
          <p className="small muted">No custom rules yet. Built-in Swiggy, Zomato, Reels, Shorts, and IST anchor guards are always active.</p>
        ) : (
          activeRules.map((r) => (
            <div key={r.id} className="pillar-divider-row section-stack" style={{ gap: 8 }}>
              <div className="row-between">
                <div>
                  <h3>{r.title}</h3>
                  <p className="micro muted">
                    {r.triggerType.replaceAll('_', ' ')} · {r.pillar.replaceAll('_', ' ')} · {r.pauseSeconds}s pause · {r.severity}
                    {r.matchTargets.length > 0 ? ` · ${r.matchTargets.join(', ')}` : ''}
                  </p>
                </div>
                <div className="row-wrap">
                  <button
                    type="button"
                    className={`btn btn-sm ${r.enabled ? 'btn-primary' : ''}`}
                    onClick={() => onSaveRules(toggleCustomRule(rules, r.id, !r.enabled, Date.now()))}
                  >
                    {r.enabled ? 'Enabled' : 'Paused'}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => loadForEdit(r)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    aria-label={`Delete rule ${r.title}`}
                    onClick={() => onSaveRules(softDeleteCustomRule(rules, r.id, Date.now()))}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>
              <p className="small muted">{r.promptMessage}</p>
            </div>
          ))
        )}
        <p className="micro muted">
          Deleted rules are removed cleanly across your synced devices.
        </p>
      </section>

      <details className="surface disclosure">
        <summary className="disclosure-summary">
          <div className="disclosure-title">
            <h2>Test a Website (Optional)</h2>
            <span className="small muted">Check whether a URL triggers a built-in or custom reminder.</span>
          </div>
        </summary>
        <div className="disclosure-body section-stack">
          <div className="field">
            <label htmlFor={testUrlId}>Website URL</label>
            <input
              id={testUrlId}
              type="url"
              className="input"
              placeholder="https://www.swiggy.com/ or https://www.instagram.com/reels/"
              value={testUrl}
              onChange={(e) => setTestUrl(e.target.value)}
            />
          </div>
          {testResult && (
            <div className="recessed small">
              <strong>{testResult.matched ? `Matched: ${testResult.category}` : 'No reminder triggered'}</strong>
              <p className="muted" style={{ marginTop: 4 }}>{testResult.reason}</p>
              {matchedCustom.length > 0 && (
                <p style={{ marginTop: 4 }}>
                  Custom matches: {matchedCustom.map((c) => c.title).join(', ')}
                </p>
              )}
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

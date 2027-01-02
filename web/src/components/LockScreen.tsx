import { useId, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import type { RulesPayload, SkinType, SparkConfig } from '../../../shared/lib/index.mjs';
import { Icon } from './Icon.tsx';

interface LockScreenProps {
  initialized: boolean;
  busy: boolean;
  error: string | null;
  defaultSparkConfig?: SparkConfig | null;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onCreateVault: (
    passphrase: string,
    options: { skinType: SkinType; anchors: Partial<RulesPayload['anchors']> }
  ) => Promise<void>;
  onImportBackup: (rawJson: string, passphrase: string) => Promise<void>;
  onCloudSignIn: (params: {
    sparkConfig: SparkConfig;
    email: string;
    password: string;
    passphrase: string;
  }) => Promise<void>;
  onWipeReset: () => Promise<void>;
}

function measureStrength(pass: string): { label: string; ratio: number } {
  if (pass.length === 0) return { label: 'Enter a passphrase', ratio: 0 };
  let score = 0;
  if (pass.length >= 8) score += 1;
  if (pass.length >= 12) score += 1;
  if (/[a-z]/.test(pass) && /[A-Z]/.test(pass)) score += 1;
  if (/[0-9]/.test(pass) || /[^a-zA-Z0-9]/.test(pass)) score += 1;
  if (score <= 1) return { label: 'Weak — try 3+ words', ratio: 0.25 };
  if (score === 2) return { label: 'Fair — add length', ratio: 0.55 };
  if (score === 3) return { label: 'Strong', ratio: 0.8 };
  return { label: 'Very strong', ratio: 1 };
}

export function LockScreen({
  initialized,
  busy,
  error,
  defaultSparkConfig,
  onUnlock,
  onCreateVault,
  onImportBackup,
  onCloudSignIn,
  onWipeReset
}: LockScreenProps) {
  const passId = useId();
  const confirmId = useId();
  const wakeId = useId();
  const eatStartId = useId();
  const eatEndId = useId();
  const sleepId = useId();
  const skinId = useId();
  const importFileId = useId();
  const importPassId = useId();
  const cloudApiKeyId = useId();
  const cloudProjectId = useId();
  const cloudEmailId = useId();
  const cloudPasswordId = useId();
  const cloudPassphraseId = useId();

  const [passphrase, setPassphrase] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [ackNoReset, setAckNoReset] = useState(false);
  const [skinType, setSkinType] = useState<SkinType>('oily_acne_prone');
  const [wake, setWake] = useState('08:00');
  const [eatStart, setEatStart] = useState('09:00');
  const [eatEnd, setEatEnd] = useState('21:00');
  const [sleep, setSleep] = useState('00:00');
  const [localError, setLocalError] = useState<string | null>(null);

  const [importMode, setImportMode] = useState(false);
  const [importRaw, setImportRaw] = useState('');
  const [importPass, setImportPass] = useState('');
  const [cloudMode, setCloudMode] = useState(false);
  const [cloudApiKey, setCloudApiKey] = useState(defaultSparkConfig?.apiKey ?? '');
  const [cloudProject, setCloudProject] = useState(defaultSparkConfig?.projectId ?? '');
  const [cloudEmail, setCloudEmail] = useState('');
  const [cloudPassword, setCloudPassword] = useState('');
  const [cloudPassphrase, setCloudPassphrase] = useState('');
  const [useSeparatePass, setUseSeparatePass] = useState(false);
  const [wipeArmed, setWipeArmed] = useState(false);

  const hasSavedServer = Boolean(defaultSparkConfig?.apiKey && defaultSparkConfig?.projectId);
  const strength = measureStrength(passphrase);

  const handleSubmitCreate = async (ev: FormEvent) => {
    ev.preventDefault();
    setLocalError(null);
    if (passphrase.length < 8) {
      setLocalError('Use at least 8 characters (a 3–4 word passphrase is best).');
      return;
    }
    if (passphrase !== confirmPass) {
      setLocalError('Passphrases do not match.');
      return;
    }
    if (!ackNoReset) {
      setLocalError('Confirm you understand there is no server-side reset.');
      return;
    }
    await onCreateVault(passphrase, {
      skinType,
      anchors: { wake, eatStart, eatEnd, windDown: '23:15', sleep, timezone: 'Asia/Kolkata' }
    });
  };

  const handleSubmitUnlock = async (ev: FormEvent) => {
    ev.preventDefault();
    setLocalError(null);
    if (!passphrase) {
      setLocalError('Enter your passphrase to unlock.');
      return;
    }
    const ok = await onUnlock(passphrase);
    if (ok) setPassphrase('');
  };

  const handleFileChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportRaw(text);
  };

  const handleSubmitImport = async (ev: FormEvent) => {
    ev.preventDefault();
    setLocalError(null);
    if (!importRaw) {
      setLocalError('Choose a .vgb.json backup file first.');
      return;
    }
    if (!importPass) {
      setLocalError('Enter the passphrase used for that backup.');
      return;
    }
    await onImportBackup(importRaw, importPass);
  };

  const handleSubmitCloudSignIn = async (ev: FormEvent) => {
    ev.preventDefault();
    setLocalError(null);
    if (!cloudApiKey.trim() || !cloudProject.trim()) {
      setLocalError('Enter your Firebase API Key and Project ID (one-time setup).');
      return;
    }
    const effectivePassphrase = useSeparatePass ? cloudPassphrase : cloudPassword;
    if (!cloudEmail.trim() || !cloudPassword || !effectivePassphrase) {
      setLocalError('Enter your email and password.');
      return;
    }
    await onCloudSignIn({
      sparkConfig: {
        apiKey: cloudApiKey.trim(),
        projectId: cloudProject.trim(),
        authDomain: defaultSparkConfig?.authDomain
      },
      email: cloudEmail.trim(),
      password: cloudPassword,
      passphrase: effectivePassphrase
    });
    setCloudPassword('');
    setCloudPassphrase('');
  };

  const shownError = localError ?? error;

  return (
    <main className="lock-layout">
      <section className="lock-panel" aria-label="VitalGuard encrypted vault access">
        <div className="row-wrap">
          <img
            src="./icons/icon-192.png"
            alt="VitalGuard shield icon"
            width={40}
            height={40}
            style={{ borderRadius: 10 }}
          />
          <div>
            <h1>VitalGuard</h1>
            <p className="small muted">Your private daily habit &amp; fitness coach · Free</p>
          </div>
        </div>

        {shownError && (
          <div className="disclaimer-note" role="alert" style={{ background: 'var(--clay-soft)', color: 'var(--clay)' }}>
            {shownError}
          </div>
        )}

        {importMode ? (
          <form onSubmit={handleSubmitImport} className="section-stack">
            <h2>Restore backup</h2>
            <div className="field">
              <label htmlFor={importFileId}>Backup file (.vgb.json)</label>
              <input
                id={importFileId}
                type="file"
                accept=".json,.vgb.json,application/json"
                className="input"
                onChange={handleFileChange}
              />
            </div>
            <div className="field">
              <label htmlFor={importPassId}>Backup passphrase</label>
              <input
                id={importPassId}
                type="password"
                className="input"
                autoComplete="current-password"
                value={importPass}
                onChange={(e) => setImportPass(e.target.value)}
              />
            </div>
            <div className="row-wrap">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Icon name="upload" size={18} />
                {busy ? 'Opening…' : 'Restore Backup'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setImportMode(false);
                  setLocalError(null);
                }}
              >
                Back
              </button>
            </div>
          </form>
        ) : cloudMode ? (
          <form onSubmit={handleSubmitCloudSignIn} className="section-stack">
            <div>
              <h2>Sign in</h2>
              <p className="small muted">
                {hasSavedServer
                  ? 'Sign in with your email and password to load your profile.'
                  : 'Enter your email and password below (plus your Firebase project once).'}
              </p>
            </div>
            <div className="field">
              <label htmlFor={cloudEmailId}>Email</label>
              <input
                id={cloudEmailId}
                type="email"
                className="input"
                autoComplete="email"
                value={cloudEmail}
                onChange={(e) => setCloudEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor={cloudPasswordId}>Password</label>
              <input
                id={cloudPasswordId}
                type="password"
                className="input"
                autoComplete="current-password"
                value={cloudPassword}
                onChange={(e) => setCloudPassword(e.target.value)}
              />
            </div>
            <label className="check-row" style={{ border: 0, padding: '2px 0' }}>
              <input
                type="checkbox"
                checked={useSeparatePass}
                onChange={(e) => setUseSeparatePass(e.target.checked)}
              />
              <span className="small">Use a different passphrase for encryption</span>
            </label>
            {useSeparatePass && (
              <div className="field">
                <label htmlFor={cloudPassphraseId}>Encryption passphrase</label>
                <input
                  id={cloudPassphraseId}
                  type="password"
                  className="input"
                  autoComplete="current-password"
                  value={cloudPassphrase}
                  onChange={(e) => setCloudPassphrase(e.target.value)}
                />
              </div>
            )}
            <details className="sub-disclosure" open={!hasSavedServer}>
              <summary>
                {hasSavedServer
                  ? 'Server connection (saved)'
                  : 'One-time server setup (Firebase API Key & Project ID)'}
              </summary>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor={cloudApiKeyId}>API Key</label>
                  <input
                    id={cloudApiKeyId}
                    className="input mono"
                    placeholder="AIza..."
                    value={cloudApiKey}
                    onChange={(e) => setCloudApiKey(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor={cloudProjectId}>Project ID</label>
                  <input
                    id={cloudProjectId}
                    className="input mono"
                    placeholder="vitalguard-personal"
                    value={cloudProject}
                    onChange={(e) => setCloudProject(e.target.value)}
                  />
                </div>
              </div>
            </details>
            <div className="row-wrap">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Icon name="sync" size={18} />
                {busy ? 'Signing in…' : 'Sign In'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setCloudMode(false);
                  setLocalError(null);
                }}
              >
                Back
              </button>
            </div>
          </form>
        ) : initialized ? (
          <form onSubmit={handleSubmitUnlock} className="section-stack">
            <p className="small muted">
              Enter your passphrase to continue. Your data stays locked privately on this device.
            </p>
            <div className="field">
              <label htmlFor={passId}>Passphrase</label>
              <input
                id={passId}
                type={showPass ? 'text' : 'password'}
                className="input"
                autoComplete="current-password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                autoFocus
              />
            </div>
            <label className="check-row" style={{ border: 0, padding: '4px 0' }}>
              <input
                type="checkbox"
                checked={showPass}
                onChange={(e) => setShowPass(e.target.checked)}
              />
              <span className="small">Show passphrase</span>
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Icon name="lock" size={18} />
              {busy ? 'Unlocking…' : 'Unlock App'}
            </button>
            <div className="row-between">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportMode(true)}>
                Import backup
              </button>
              {!wipeArmed ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setWipeArmed(true)}
                >
                  Forgot passphrase?
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={busy}
                  onClick={() => onWipeReset()}
                >
                  Erase local vault &amp; reset
                </button>
              )}
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmitCreate} className="section-stack">
            <p className="small muted">
              Set a passphrase to keep your habits private on this device. No account needed.
            </p>

            <div className="field">
              <label htmlFor={passId}>Create a passphrase</label>
              <input
                id={passId}
                type={showPass ? 'text' : 'password'}
                className="input"
                autoComplete="new-password"
                placeholder="e.g. mango cycle dawn calm 24"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <div className="meter" aria-hidden="true">
                <div
                  className={`meter-fill ${strength.ratio < 0.5 ? 'clay' : strength.ratio < 0.8 ? 'amber' : ''}`}
                  style={{ width: `${Math.round(strength.ratio * 100)}%` }}
                />
              </div>
              <span className="micro muted">{strength.label}</span>
            </div>

            <div className="field">
              <label htmlFor={confirmId}>Confirm passphrase</label>
              <input
                id={confirmId}
                type={showPass ? 'text' : 'password'}
                className="input"
                autoComplete="new-password"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
              />
            </div>

            <label className="check-row" style={{ border: 0, padding: '2px 0' }}>
              <input type="checkbox" checked={showPass} onChange={(e) => setShowPass(e.target.checked)} />
              <span className="small">Show passphrase</span>
            </label>

            <details className="sub-disclosure">
              <summary>Customize daily times (default: 8 AM wake, 12 AM sleep)</summary>
              <div className="section-stack" style={{ gap: 10 }}>
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor={wakeId}>Wake up (IST)</label>
                    <input id={wakeId} type="time" className="input" value={wake} onChange={(e) => setWake(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor={sleepId}>Bedtime (IST)</label>
                    <input id={sleepId} type="time" className="input" value={sleep} onChange={(e) => setSleep(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor={eatStartId}>First meal</label>
                    <input id={eatStartId} type="time" className="input" value={eatStart} onChange={(e) => setEatStart(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor={eatEndId}>Stop eating</label>
                    <input id={eatEndId} type="time" className="input" value={eatEnd} onChange={(e) => setEatEnd(e.target.value)} />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor={skinId}>Skin type</label>
                  <select
                    id={skinId}
                    className="select"
                    value={skinType}
                    onChange={(e) => setSkinType(e.target.value as SkinType)}
                  >
                    <option value="oily_acne_prone">Oily / Acne-Prone</option>
                    <option value="combo_normal">Combination / Normal</option>
                  </select>
                </div>
              </div>
            </details>

            <label className="disclaimer-note" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={ackNoReset}
                onChange={(e) => setAckNoReset(e.target.checked)}
                style={{ width: 20, height: 20, marginTop: 2, accentColor: 'var(--sage)' }}
              />
              <span>
                <strong>Good to know:</strong> There is no password reset server. Save your passphrase — if you forget it, you will have to start over.
              </span>
            </label>

            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Icon name="shield" size={18} />
              {busy ? 'Setting up…' : 'Get Started'}
            </button>

            <div className="section-stack" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setCloudMode(true)}>
                <Icon name="sync" size={16} />
                Sign in to synced profile (Firebase)
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportMode(true)}>
                Restore from existing backup (.vgb.json)
              </button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}

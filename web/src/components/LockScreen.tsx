import { useId, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import type { RulesPayload, SkinType } from '../../../shared/lib/index.mjs';
import { Icon } from './Icon.tsx';

interface LockScreenProps {
  initialized: boolean;
  busy: boolean;
  error: string | null;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onCreateVault: (
    passphrase: string,
    options: { skinType: SkinType; anchors: Partial<RulesPayload['anchors']> }
  ) => Promise<void>;
  onImportBackup: (rawJson: string, passphrase: string) => Promise<void>;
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
  onUnlock,
  onCreateVault,
  onImportBackup,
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
  const [wipeArmed, setWipeArmed] = useState(false);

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
      setLocalError('Choose an encrypted .vgb.json backup file first.');
      return;
    }
    if (!importPass) {
      setLocalError('Enter the passphrase used for that backup.');
      return;
    }
    await onImportBackup(importRaw, importPass);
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
            <p className="small muted">Private E2EE habit &amp; glow-up vault · ₹0 offline-first</p>
          </div>
        </div>

        {shownError && (
          <div className="disclaimer-note" role="alert" style={{ background: 'var(--clay-soft)', color: 'var(--clay)' }}>
            {shownError}
          </div>
        )}

        {importMode ? (
          <form onSubmit={handleSubmitImport} className="section-stack">
            <h2>Restore encrypted backup</h2>
            <div className="field">
              <label htmlFor={importFileId}>Encrypted backup file (.vgb.json)</label>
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
                {busy ? 'Decrypting…' : 'Restore Vault'}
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
        ) : initialized ? (
          <form onSubmit={handleSubmitUnlock} className="section-stack">
            <p className="small muted">
              Your habits, rules, and daily logs stay encrypted with AES-256-GCM inside IndexedDB.
              The key lives strictly in RAM while unlocked.
            </p>
            <div className="field">
              <label htmlFor={passId}>Vault passphrase</label>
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
              {busy ? 'Deriving key (PBKDF2)…' : 'Unlock Vault'}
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
              Create your local encrypted vault. Works 100% offline with zero account required —
              you can link optional ₹0 Firebase Spark sync later in Settings.
            </p>

            <div className="recessed section-stack" style={{ gap: 10 }}>
              <strong className="small">Confirm your IST anchor schedule</strong>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor={wakeId}>Wake (IST)</label>
                  <input id={wakeId} type="time" className="input" value={wake} onChange={(e) => setWake(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor={sleepId}>Sleep (IST)</label>
                  <input id={sleepId} type="time" className="input" value={sleep} onChange={(e) => setSleep(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor={eatStartId}>Eating opens</label>
                  <input id={eatStartId} type="time" className="input" value={eatStart} onChange={(e) => setEatStart(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor={eatEndId}>Eating locks</label>
                  <input id={eatEndId} type="time" className="input" value={eatEnd} onChange={(e) => setEatEnd(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label htmlFor={skinId}>Skin routine profile</label>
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

            <div className="field">
              <label htmlFor={passId}>Create passphrase (210,000 PBKDF2-SHA256 iterations)</label>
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
              <span className="small">Show passphrases</span>
            </label>

            <label className="disclaimer-note" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={ackNoReset}
                onChange={(e) => setAckNoReset(e.target.checked)}
                style={{ width: 20, height: 20, marginTop: 2, accentColor: 'var(--sage)' }}
              />
              <span>
                <strong>Honest E2EE notice:</strong> VitalGuard has no server-side password reset or key escrow.
                If I forget my passphrase, my encrypted data cannot be recovered and must be reset.
              </span>
            </label>

            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Icon name="shield" size={18} />
              {busy ? 'Encrypting vault…' : 'Create Encrypted Vault'}
            </button>

            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportMode(true)}>
              Restore from existing backup (.vgb.json)
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

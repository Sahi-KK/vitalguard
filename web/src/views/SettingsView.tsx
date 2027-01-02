import { useId, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { RulesPayload, SkinType, SparkConfig } from '../../../shared/lib/index.mjs';
import type { VaultStatusSnapshot } from '../core/vaultStore.ts';
import type { BrowserPrefs, LockScreenPrivacyMode, ThemePreference } from '../storage/browserPrefs.ts';
import type { BrowserPermissionState } from '../hooks/useNotifications.ts';
import { Icon } from '../components/Icon.tsx';

interface SettingsViewProps {
  rules: RulesPayload;
  prefs: BrowserPrefs;
  status: VaultStatusSnapshot;
  busy: boolean;
  permission: BrowserPermissionState;
  backgroundNote: string;
  onSaveRules: (nextRules: RulesPayload) => Promise<void>;
  onUpdatePrefs: (patch: Partial<BrowserPrefs>) => void;
  onRequestNotifyPermission: () => Promise<BrowserPermissionState>;
  onTestNotification: () => void;
  onLinkCloud: (params: {
    sparkConfig: SparkConfig;
    email: string;
    password: string;
    passphrase: string;
    mode: 'sign_up' | 'sign_in';
  }) => Promise<VaultStatusSnapshot>;
  onSyncNow: () => Promise<VaultStatusSnapshot>;
  onSignOutCloud: () => void;
  onRotatePassphrase: (oldPass: string, newPass: string, iter?: number) => Promise<VaultStatusSnapshot>;
  onExportBackup: () => { filename: string; json: string };
  onImportBackup: (rawJson: string, passphrase: string) => Promise<void>;
  onWipeAll: (includeCloud: boolean) => Promise<void>;
}

const SYNC_LABELS: Record<VaultStatusSnapshot['syncState'], { label: string; cls: string }> = {
  offline_local: { label: 'Offline Local Only', cls: '' },
  synced: { label: 'Synced (E2EE)', cls: 'sage' },
  syncing: { label: 'Syncing…', cls: 'teal' },
  pending_dirty: { label: 'Pending Upload', cls: 'amber' },
  auth_required: { label: 'Sign In Required', cls: 'amber' },
  error: { label: 'Sync Error', cls: 'clay' }
};

export function SettingsView({
  rules,
  prefs,
  status,
  busy,
  permission,
  backgroundNote,
  onSaveRules,
  onUpdatePrefs,
  onRequestNotifyPermission,
  onTestNotification,
  onLinkCloud,
  onSyncNow,
  onSignOutCloud,
  onRotatePassphrase,
  onExportBackup,
  onImportBackup,
  onWipeAll
}: SettingsViewProps) {
  const wakeId = useId();
  const eatStartId = useId();
  const eatEndId = useId();
  const windDownId = useId();
  const sleepId = useId();
  const skinId = useId();
  const waterId = useId();
  const stepsId = useId();
  const hairId = useId();
  const pillowId = useId();
  const themeId = useId();
  const privacyId = useId();
  const autoLockId = useId();
  const sparkJsonId = useId();
  const apiKeyId = useId();
  const projectIdInput = useId();
  const authEmailId = useId();
  const authPassId = useId();
  const vaultPassLinkId = useId();
  const rotOldId = useId();
  const rotNewId = useId();
  const rotIterId = useId();
  const importFileId = useId();
  const importPassId = useId();

  const [anchorDraft, setAnchorDraft] = useState(rules.anchors);
  const [skinType, setSkinType] = useState<SkinType>(rules.skinType);
  const [waterTarget, setWaterTarget] = useState(String(rules.waterTargetMl));
  const [stepsTarget, setStepsTarget] = useState(String(rules.stepsTarget));
  const [hairDays, setHairDays] = useState(String(rules.hairWashEveryDays));
  const [pillowDays, setPillowDays] = useState(String(rules.pillowcaseEveryDays));

  const [apiKey, setApiKey] = useState(prefs.sparkConfig?.apiKey ?? '');
  const [projectId, setProjectId] = useState(prefs.sparkConfig?.projectId ?? '');
  const [authDomain, setAuthDomain] = useState(prefs.sparkConfig?.authDomain ?? '');
  const [sparkJsonPaste, setSparkJsonPaste] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [linkPassphrase, setLinkPassphrase] = useState('');

  const [rotOld, setRotOld] = useState('');
  const [rotNew, setRotNew] = useState('');
  const [rotIter, setRotIter] = useState('210000');

  const [importRaw, setImportRaw] = useState('');
  const [importPass, setImportPass] = useState('');
  const [includeCloudWipe, setIncludeCloudWipe] = useState(false);
  const [wipeArmed, setWipeArmed] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const badge = SYNC_LABELS[status.syncState];

  const handleSaveAnchors = async () => {
    const next: RulesPayload = {
      ...rules,
      anchors: anchorDraft,
      skinType,
      waterTargetMl: Math.max(500, Math.min(8000, Number.parseInt(waterTarget, 10) || 2500)),
      stepsTarget: Math.max(500, Math.min(50_000, Number.parseInt(stepsTarget, 10) || 8000)),
      hairWashEveryDays: Math.max(1, Math.min(14, Number.parseInt(hairDays, 10) || 3)),
      pillowcaseEveryDays: Math.max(1, Math.min(30, Number.parseInt(pillowDays, 10) || 7)),
      updatedAtMs: Date.now()
    };
    await onSaveRules(next);
    setFeedback('Schedule and daily targets saved.');
  };

  const handleParseSparkJson = () => {
    try {
      const parsed = JSON.parse(sparkJsonPaste) as Partial<SparkConfig>;
      if (parsed.apiKey) setApiKey(parsed.apiKey);
      if (parsed.projectId) setProjectId(parsed.projectId);
      if (parsed.authDomain) setAuthDomain(parsed.authDomain);
      onUpdatePrefs({
        sparkConfig: {
          apiKey: parsed.apiKey ?? apiKey,
          projectId: parsed.projectId ?? projectId,
          authDomain: parsed.authDomain ?? (authDomain || undefined)
        }
      });
      setFeedback('Firebase config loaded into the fields below.');
    } catch {
      setFeedback('Could not read that JSON — just paste API Key and Project ID directly below.');
    }
  };

  const handleCloudLink = async (mode: 'sign_up' | 'sign_in') => {
    const cfg: SparkConfig = {
      apiKey: apiKey.trim(),
      projectId: projectId.trim(),
      authDomain: authDomain.trim() || undefined
    };
    onUpdatePrefs({ sparkConfig: cfg });
    await onLinkCloud({
      sparkConfig: cfg,
      email,
      password,
      passphrase: linkPassphrase || password,
      mode
    });
    setPassword('');
    setLinkPassphrase('');
    setFeedback('Connected! Your private encrypted data is now synced.');
  };

  const handleExport = () => {
    const out = onExportBackup();
    const blob = new Blob([out.json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = out.filename;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback(`Exported encrypted backup: ${out.filename}`);
  };

  const handleImportFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    setImportRaw(await f.text());
  };

  return (
    <div className="section-stack">
      <header className="view-header">
        <div>
          <h1>Settings</h1>
          <p className="small muted">Set your daily times, reminders, and privacy. Everything works privately on this device.</p>
        </div>
        <span className={`status-chip ${badge.cls}`}>{badge.label}</span>
      </header>

      {feedback && (
        <div className="recessed small" role="status" style={{ background: 'var(--sage-soft)', color: 'var(--sage-strong)' }}>
          {feedback}
        </div>
      )}

      {/* Daily Schedule & Targets */}
      <section className="surface section-stack">
        <div>
          <h2>My Daily Schedule</h2>
          <p className="small muted">VitalGuard times your meals, water, eye breaks, skincare, and bedtime around these hours (IST).</p>
        </div>
        <div className="grid-3">
          <div className="field">
            <label htmlFor={wakeId}>Wake up</label>
            <input
              id={wakeId}
              type="time"
              className="input"
              value={anchorDraft.wake}
              onChange={(e) => setAnchorDraft({ ...anchorDraft, wake: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={eatStartId}>First meal</label>
            <input
              id={eatStartId}
              type="time"
              className="input"
              value={anchorDraft.eatStart}
              onChange={(e) => setAnchorDraft({ ...anchorDraft, eatStart: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={eatEndId}>Stop eating</label>
            <input
              id={eatEndId}
              type="time"
              className="input"
              value={anchorDraft.eatEnd}
              onChange={(e) => setAnchorDraft({ ...anchorDraft, eatEnd: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={windDownId}>Wind-down</label>
            <input
              id={windDownId}
              type="time"
              className="input"
              value={anchorDraft.windDown}
              onChange={(e) => setAnchorDraft({ ...anchorDraft, windDown: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={sleepId}>Bedtime</label>
            <input
              id={sleepId}
              type="time"
              className="input"
              value={anchorDraft.sleep}
              onChange={(e) => setAnchorDraft({ ...anchorDraft, sleep: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={skinId}>Skin type</label>
            <select id={skinId} className="select" value={skinType} onChange={(e) => setSkinType(e.target.value as SkinType)}>
              <option value="oily_acne_prone">Oily / Acne-Prone</option>
              <option value="combo_normal">Combination / Normal</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor={waterId}>Daily water goal (ml)</label>
            <input id={waterId} type="number" className="input" value={waterTarget} onChange={(e) => setWaterTarget(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={stepsId}>Daily steps goal</label>
            <input id={stepsId} type="number" className="input" value={stepsTarget} onChange={(e) => setStepsTarget(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={hairId}>Hair wash (every N days)</label>
            <input id={hairId} type="number" min={1} max={14} className="input" value={hairDays} onChange={(e) => setHairDays(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={pillowId}>Pillowcase (every N days)</label>
            <input id={pillowId} type="number" min={1} max={30} className="input" value={pillowDays} onChange={(e) => setPillowDays(e.target.value)} />
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleSaveAnchors}>
          Save Schedule
        </button>
      </section>

      {/* Reminders & Display */}
      <section className="surface section-stack">
        <div>
          <h2>Reminders &amp; Look</h2>
          <p className="small muted">Choose light or dark mode, notification privacy, and auto-lock.</p>
        </div>
        <div className="grid-3">
          <div className="field">
            <label htmlFor={themeId}>Theme</label>
            <select
              id={themeId}
              className="select"
              value={prefs.theme}
              onChange={(e) => onUpdatePrefs({ theme: e.target.value as ThemePreference })}
            >
              <option value="light">Daylight (Light)</option>
              <option value="dark">Dim Mode (Dark)</option>
              <option value="system">Follow System</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor={privacyId}>Lock-screen privacy</label>
            <select
              id={privacyId}
              className="select"
              value={prefs.lockScreenPrivacy}
              onChange={(e) => onUpdatePrefs({ lockScreenPrivacy: e.target.value as LockScreenPrivacyMode })}
            >
              <option value="generic">Hide details on lock screen</option>
              <option value="detailed">Show full coaching message</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor={autoLockId}>Auto-lock when idle</label>
            <select
              id={autoLockId}
              className="select"
              value={String(prefs.autoLockMinutes)}
              onChange={(e) => onUpdatePrefs({ autoLockMinutes: Number.parseInt(e.target.value, 10) })}
            >
              <option value="5">5 minutes</option>
              <option value="10">10 minutes</option>
              <option value="15">15 minutes (default)</option>
              <option value="30">30 minutes</option>
              <option value="60">60 minutes</option>
            </select>
          </div>
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const res = await onRequestNotifyPermission();
              if (res === 'granted') onUpdatePrefs({ browserNotificationsEnabled: true });
              setFeedback(`Notification permission: ${res}`);
            }}
          >
            Turn On Browser Notifications ({permission})
          </button>
          <button type="button" className="btn btn-sm" onClick={onTestNotification}>
            Send Test Notification
          </button>
        </div>
        <p className="disclaimer-note">{backgroundNote}</p>
      </section>

      {/* Optional Sync — collapsed by default so beginners aren't overwhelmed */}
      <details className="surface disclosure" open={Boolean(status.cloudUid)}>
        <summary className="disclosure-summary">
          <div className="disclosure-title">
            <h2>Sync Phone &amp; Mac (Optional · ₹0)</h2>
            <span className="small muted">Skip this if you only use one device. Everything already saves privately here.</span>
          </div>
          <span className={`status-chip ${badge.cls}`}>{badge.label}</span>
        </summary>
        <div className="disclosure-body section-stack">
          <ol className="setup-steps small muted">
            <li>Create a free project on Firebase Console (stay on Spark plan, no card).</li>
            <li>Turn on Authentication (Email/Password) and create a Firestore database.</li>
            <li>Paste the repo&apos;s firestore.rules in Firestore → Rules → Publish.</li>
            <li>Copy your Web App&apos;s API Key and Project ID below.</li>
          </ol>

          <div className="grid-2">
            <div className="field">
              <label htmlFor={apiKeyId}>API Key</label>
              <input id={apiKeyId} className="input mono" placeholder="AIza..." value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={projectIdInput}>Project ID</label>
              <input id={projectIdInput} className="input mono" placeholder="vitalguard-personal" value={projectId} onChange={(e) => setProjectId(e.target.value)} />
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label htmlFor={authEmailId}>Email</label>
              <input id={authEmailId} type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={authPassId}>Password</label>
              <input id={authPassId} type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={vaultPassLinkId}>Separate passphrase (optional)</label>
              <input
                id={vaultPassLinkId}
                type="password"
                className="input"
                placeholder="Leave blank to match Password"
                value={linkPassphrase}
                onChange={(e) => setLinkPassphrase(e.target.value)}
              />
            </div>
          </div>

          <div className="row-wrap">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => handleCloudLink('sign_up')}>
              First Device: Create &amp; Sync
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleCloudLink('sign_in')}>
              Another Device: Sign In
            </button>
            {status.cloudUid && (
              <>
                <button type="button" className="btn btn-teal btn-sm" disabled={busy} onClick={() => onSyncNow()}>
                  <Icon name="sync" size={16} />
                  Sync Now
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOutCloud}>
                  Sign Out
                </button>
              </>
            )}
          </div>
          {status.lastError && <p className="micro" style={{ color: 'var(--clay)' }}>Last error: {status.lastError}</p>}

          <details className="sub-disclosure">
            <summary>Advanced: paste JSON config or view sync details</summary>
            <div className="section-stack">
              <div className="field">
                <label htmlFor={sparkJsonId}>Firebase Web Config (strict JSON)</label>
                <textarea
                  id={sparkJsonId}
                  className="textarea mono"
                  placeholder='{"apiKey":"...","projectId":"..."}'
                  value={sparkJsonPaste}
                  onChange={(e) => setSparkJsonPaste(e.target.value)}
                />
                <div>
                  <button type="button" className="btn btn-sm" onClick={handleParseSparkJson}>
                    Load Config JSON
                  </button>
                </div>
              </div>
              <p className="micro muted mono">
                Device: {status.deviceId} · Pending uploads: {status.dirtyDocKeys.length} · ID: {status.vaultUid ? `${status.vaultUid.slice(0, 12)}…` : 'none'}
              </p>
            </div>
          </details>
        </div>
      </details>

      {/* Encrypted Backup — collapsed by default */}
      <details className="surface disclosure">
        <summary className="disclosure-summary">
          <div className="disclosure-title">
            <h2>Backup &amp; Restore</h2>
            <span className="small muted">Download a locked backup file to move or save your data offline.</span>
          </div>
        </summary>
        <div className="disclosure-body section-stack">
          <div className="row-wrap">
            <button type="button" className="btn btn-primary btn-sm" onClick={handleExport}>
              <Icon name="download" size={16} />
              Download Backup (.vgb.json)
            </button>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor={importFileId}>Choose backup file (.vgb.json)</label>
              <input id={importFileId} type="file" accept=".json,.vgb.json,application/json" className="input" onChange={handleImportFile} />
            </div>
            <div className="field">
              <label htmlFor={importPassId}>Backup passphrase</label>
              <input id={importPassId} type="password" className="input" value={importPass} onChange={(e) => setImportPass(e.target.value)} />
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || !importRaw || !importPass}
            onClick={async () => {
              await onImportBackup(importRaw, importPass);
              setImportRaw('');
              setImportPass('');
              setFeedback('Encrypted backup verified and restored.');
            }}
          >
            <Icon name="upload" size={16} />
            Restore Backup
          </button>
        </div>
      </details>

      {/* Passphrase Change — collapsed by default */}
      <details className="surface disclosure">
        <summary className="disclosure-summary">
          <div className="disclosure-title">
            <h2>Change Unlock Passphrase</h2>
            <span className="small muted">Update the password that locks your private data.</span>
          </div>
        </summary>
        <div className="disclosure-body section-stack">
          <div className="grid-2">
            <div className="field">
              <label htmlFor={rotOldId}>Current passphrase</label>
              <input id={rotOldId} type="password" className="input" value={rotOld} onChange={(e) => setRotOld(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={rotNewId}>New passphrase (8+ characters)</label>
              <input id={rotNewId} type="password" className="input" value={rotNew} onChange={(e) => setRotNew(e.target.value)} />
            </div>
          </div>
          <details className="sub-disclosure">
            <summary>Advanced encryption strength</summary>
            <div className="field">
              <label htmlFor={rotIterId}>Key derivation rounds</label>
              <select id={rotIterId} className="select" value={rotIter} onChange={(e) => setRotIter(e.target.value)}>
                <option value="210000">Standard (210,000)</option>
                <option value="310000">Stronger (310,000)</option>
                <option value="450000">Maximum (450,000)</option>
              </select>
            </div>
          </details>
          <button
            type="button"
            className="btn"
            disabled={busy || !rotOld || rotNew.length < 8}
            onClick={async () => {
              await onRotatePassphrase(rotOld, rotNew, Number.parseInt(rotIter, 10));
              setRotOld('');
              setRotNew('');
              setFeedback('Passphrase updated and your data was re-locked safely.');
            }}
          >
            <Icon name="key" size={18} />
            Update Passphrase
          </button>
        </div>
      </details>

      {/* Erase All Data — collapsed by default */}
      <details className="surface disclosure">
        <summary className="disclosure-summary">
          <div className="disclosure-title">
            <h2>Erase All Data</h2>
            <span className="small muted">Permanently delete your VitalGuard data from this device.</span>
          </div>
        </summary>
        <div className="disclosure-body section-stack">
          {status.cloudSignedIn && (
            <label className="check-row" style={{ border: 0, padding: '4px 0' }}>
              <input
                type="checkbox"
                checked={includeCloudWipe}
                onChange={(e) => setIncludeCloudWipe(e.target.checked)}
              />
              <span className="small">Also delete my synced cloud backup</span>
            </label>
          )}
          {status.cloudUid && !status.cloudSignedIn && (
            <p className="micro muted">
              Sign in under Sync Phone &amp; Mac first if you also want to erase cloud copies.
            </p>
          )}
          <div className="row-wrap">
            {!wipeArmed ? (
              <button type="button" className="btn btn-danger" onClick={() => setWipeArmed(true)}>
                <Icon name="trash" size={18} />
                Erase All Data…
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-danger-solid"
                  disabled={busy}
                  onClick={async () => {
                    await onWipeAll(includeCloudWipe);
                    setWipeArmed(false);
                  }}
                >
                  Confirm Permanent Erase
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setWipeArmed(false)}>
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}

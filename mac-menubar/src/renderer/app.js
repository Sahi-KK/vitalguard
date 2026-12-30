/**
 * VitalGuard Bundler-Free Electron Renderer
 * ZERO innerHTML / eval / new Function / external requests.
 * Communicates strictly through the sandboxed allowlist bridge window.vitalGuard.
 * Camera posture check runs strictly on tap, inside RAM on a 64x48 offscreen canvas,
 * immediately stopping all tracks in finally {} and persisting only 3 calibration floats.
 */

import {
  POSTURE_DISCLAIMER,
  calibrateBaseline,
  evaluatePostureCheck,
  extractUpperSilhouette
} from '../core/postureMath.mjs';
import { CATALOG } from '../vendor/lib/catalogData.mjs';

const bridge = window.vitalGuard;
const root = document.getElementById('app');

let appState = null;
let currentTab = 'today'; // 'today' | 'reset' | 'posture' | 'settings'
let banner = null; // { kind: 'ok' | 'error' | 'info', text: string }
let wipeConfirmArmed = false;

// Breathing player ephemeral state
let selectedProtocolId = 'physiological_sigh';
let breathingTimer = null;
let breathingRunning = false;
let breathingPhaseLabel = 'Ready';
let breathingSecLeft = 0;
let breathingOrbClass = '';
let breathingElapsedSec = 0;
let breathingTotalSec = 50;

// Camera posture ephemeral state (strictly scalars, zero pixels)
let postureBusy = false;
let postureError = null;
let lastPostureReport = null;

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') {
      node.className = v;
    } else if (k === 'text') {
      node.textContent = String(v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required') {
      node[k] = Boolean(v);
    } else if (k === 'value') {
      node.value = String(v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function applyTheme(themePref) {
  const mode = themePref === 'light' || themePref === 'dark' ? themePref : 'system';
  document.documentElement.setAttribute('data-theme', mode);
}

function showBanner(text, kind = 'info') {
  banner = { text, kind };
  render();
}

function stopBreathing() {
  if (breathingTimer) {
    clearInterval(breathingTimer);
    breathingTimer = null;
  }
  breathingRunning = false;
  breathingOrbClass = '';
}

function getSelectedProtocol() {
  const list = CATALOG.stressFocus?.breathingProtocols ?? [];
  return list.find((p) => p.id === selectedProtocolId) ?? list[0] ?? {
    id: 'physiological_sigh',
    name: 'Physiological Sigh',
    bestFor: 'Fast stress downshift',
    cycles: 5,
    totalSeconds: 50,
    phases: [
      { kind: 'inhale', label: 'Deep nose inhale', seconds: 2 },
      { kind: 'inhale', label: 'Top-up inhale', seconds: 1 },
      { kind: 'exhale', label: 'Long slow exhale', seconds: 7 }
    ]
  };
}

function startBreathing() {
  stopBreathing();
  const protocol = getSelectedProtocol();
  const seq = [];
  for (let c = 0; c < (protocol.cycles ?? 4); c += 1) {
    for (const ph of protocol.phases) {
      seq.push(ph);
    }
  }
  breathingTotalSec = seq.reduce((sum, p) => sum + p.seconds, 0);
  breathingElapsedSec = 0;
  breathingRunning = true;

  let phaseIdx = 0;
  let phaseRemain = seq[0].seconds;
  breathingPhaseLabel = seq[0].label;
  breathingSecLeft = phaseRemain;
  breathingOrbClass = seq[0].kind === 'inhale' ? 'expand' : seq[0].kind === 'exhale' ? 'contract' : '';
  render();

  breathingTimer = setInterval(async () => {
    phaseRemain -= 1;
    breathingElapsedSec += 1;
    if (phaseRemain <= 0) {
      phaseIdx += 1;
      if (phaseIdx >= seq.length) {
        stopBreathing();
        breathingPhaseLabel = 'Reset complete';
        breathingSecLeft = 0;
        if (appState?.unlocked && bridge?.quickAction) {
          const res = await bridge.quickAction({
            action: 'breathing_done',
            trigger: protocol.id,
            note: `${protocol.name} completed`
          });
          if (res?.state) appState = res.state;
        }
        showBanner('Breathing reset logged. Pick one simple next task.', 'ok');
        return;
      }
      phaseRemain = seq[phaseIdx].seconds;
      breathingPhaseLabel = seq[phaseIdx].label;
      breathingOrbClass = seq[phaseIdx].kind === 'inhale'
        ? 'expand'
        : seq[phaseIdx].kind === 'exhale'
          ? 'contract'
          : '';
    }
    breathingSecLeft = phaseRemain;
    updateBreathingReadout();
  }, 1000);
}

function updateBreathingReadout() {
  const secNode = document.getElementById('breath-sec-live');
  const cueNode = document.getElementById('breath-cue-live');
  const orbNode = document.getElementById('breath-orb');
  if (secNode) secNode.textContent = `${breathingSecLeft}s`;
  if (cueNode) cueNode.textContent = `${breathingPhaseLabel} · ${Math.max(0, breathingTotalSec - breathingElapsedSec)}s left`;
  if (orbNode) {
    orbNode.classList.remove('expand', 'contract');
    if (breathingOrbClass) orbNode.classList.add(breathingOrbClass);
  }
}

async function runCameraPostureFlow(mode) {
  postureBusy = true;
  postureError = null;
  lastPostureReport = null;
  render();

  let stream = null;
  const video = document.createElement('video');
  video.setAttribute('playsinline', '');
  video.muted = true;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  try {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new DOMException('Camera API is unavailable on this system.', 'NotFoundError');
    }
    await bridge.setCameraActive(true);
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 320 }, height: { ideal: 240 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    // Brief warm-up for auto-exposure inside RAM (~600 ms)
    await new Promise((resolve) => setTimeout(resolve, 600));
    if (!ctx) {
      throw new Error('Could not initialize offscreen analysis buffer.');
    }
    ctx.drawImage(video, 0, 0, 64, 48);
    const frame = ctx.getImageData(0, 0, 64, 48);
    const rgba = frame.data;

    if (mode === 'calibrate') {
      const silhouette = extractUpperSilhouette(rgba, 64, 48);
      const baseline = calibrateBaseline(silhouette, Date.now());
      const res = await bridge.saveCalibration(baseline);
      if (appState) appState.postureBaseline = res?.postureBaseline ?? baseline;
      lastPostureReport = {
        mode: 'calibrated',
        text: 'Baseline saved (only 3 numeric floats — zero image stored).',
        baseline
      };
    } else {
      const report = evaluatePostureCheck(rgba, 64, 48, appState?.postureBaseline ?? null, Date.now());
      lastPostureReport = { mode: 'check', ...report };
      const updated = await bridge.recordPostureCheckResult({
        status: report.status,
        isDarkRoom: report.isDarkRoom,
        warnings: report.warnings,
        checkedAt: report.checkedAt
      });
      if (updated) appState = updated;
    }
    // Zero buffer immediately
    rgba.fill(0);
    ctx.clearRect(0, 0, 64, 48);
  } catch (err) {
    const errName = err?.name || '';
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      postureError = 'Camera permission denied. Enable Camera in macOS System Settings -> Privacy & Security -> Camera to run this optional local check.';
    } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      postureError = 'No camera detected. You can still use the 60m/120m sit timer and 20-20-20 eye break dimmer without a camera.';
    } else {
      postureError = err instanceof Error ? err.message : 'Camera posture check could not run.';
    }
  } finally {
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    video.srcObject = null;
    try {
      await bridge.setCameraActive(false);
    } catch {
      // Ignore cleanup errors during window shutdown
    }
    postureBusy = false;
    render();
  }
}

async function doQuickAction(payload, successMsg) {
  try {
    const res = await bridge.quickAction(payload);
    if (res?.state) appState = res.state;
    if (res?.recoveryFix?.action) {
      showBanner(`${successMsg ? `${successMsg} ` : ''}Recovery: ${res.recoveryFix.action}`, 'ok');
    } else if (successMsg) {
      showBanner(successMsg, 'ok');
    } else {
      render();
    }
  } catch (err) {
    showBanner(err instanceof Error ? err.message : 'Could not update habit.', 'error');
  }
}

function buildTopbar() {
  const unlocked = Boolean(appState?.unlocked);
  const pinned = Boolean(appState?.prefs?.pinned);
  return el('header', { className: 'topbar' }, [
    el('div', { className: 'brand-mark' }, [
      el('img', {
        src: '../../assets/trayColor.png',
        alt: '',
        className: 'brand-dot',
        width: '22',
        height: '22'
      }),
      el('span', { className: 'brand-title', text: 'VitalGuard' })
    ]),
    el('div', { className: 'topbar-actions' }, [
      unlocked
        ? el('button', {
            type: 'button',
            className: 'btn-icon',
            'aria-pressed': pinned ? 'true' : 'false',
            title: pinned ? 'Unpin popover' : 'Pin popover open',
            text: pinned ? 'Pinned' : 'Pin',
            onClick: async () => {
              const res = await bridge.setPinned(!pinned);
              if (appState?.prefs) appState.prefs.pinned = Boolean(res?.pinned);
              render();
            }
          })
        : null,
      unlocked
        ? el('button', {
            type: 'button',
            className: 'btn-icon',
            title: 'Lock vault',
            text: 'Lock',
            onClick: async () => {
              stopBreathing();
              banner = null;
              appState = await bridge.lockVault();
              render();
            }
          })
        : null
    ])
  ]);
}

function buildBanner() {
  if (!banner) return null;
  const cls = banner.kind === 'error' ? 'status-banner error' : banner.kind === 'ok' ? 'status-banner ok' : 'status-banner';
  return el('div', { className: cls, role: banner.kind === 'error' ? 'alert' : 'status', text: banner.text });
}

function renderLockOrOnboarding() {
  const hasVault = Boolean(appState?.hasVault);
  const passInput = el('input', {
    id: 'vault-passphrase',
    type: 'password',
    className: 'input',
    placeholder: hasVault ? 'Enter your vault passphrase' : 'Create a strong passphrase',
    autocomplete: hasVault ? 'current-password' : 'new-password',
    required: true
  });
  const confirmInput = el('input', {
    id: 'vault-passphrase-confirm',
    type: 'password',
    className: 'input',
    placeholder: 'Confirm passphrase',
    autocomplete: 'new-password',
    required: true
  });
  const skinSelect = el('select', { id: 'onboard-skin', className: 'select' }, [
    el('option', { value: 'oily_acne_prone', text: 'Oily / acne-prone skin' }),
    el('option', { value: 'combo_normal', text: 'Combination / normal skin' })
  ]);

  const form = el(
    'form',
    {
      className: 'form-stack',
      onSubmit: async (ev) => {
        ev.preventDefault();
        const pass = passInput.value;
        if (!pass) {
          showBanner('Please enter a passphrase.', 'error');
          return;
        }
        try {
          if (!hasVault) {
            if (pass !== confirmInput.value) {
              showBanner('Passphrases do not match.', 'error');
              return;
            }
            if (pass.length < 8) {
              showBanner('Use at least 8 characters for strong encryption.', 'error');
              return;
            }
            appState = await bridge.createVault({ passphrase: pass, skinType: skinSelect.value });
            currentTab = 'today';
            banner = null;
            passInput.value = '';
            confirmInput.value = '';
            render();
          } else {
            const res = await bridge.unlockVault(pass);
            passInput.value = '';
            if (!res?.ok) {
              showBanner(res?.error || 'Wrong passphrase', 'error');
              return;
            }
            appState = res.state;
            currentTab = 'today';
            banner = null;
            render();
          }
        } catch (err) {
          showBanner(err instanceof Error ? err.message : 'Unable to unlock vault.', 'error');
        }
      }
    },
    [
      el('div', { className: 'field' }, [
        el('label', { for: 'vault-passphrase', text: 'Vault Passphrase' }),
        passInput
      ]),
      !hasVault
        ? el('div', { className: 'field' }, [
            el('label', { for: 'vault-passphrase-confirm', text: 'Confirm Passphrase' }),
            confirmInput
          ])
        : null,
      !hasVault
        ? el('div', { className: 'field' }, [
            el('label', { for: 'onboard-skin', text: 'Skin Type Default' }),
            skinSelect
          ])
        : null,
      el('button', {
        type: 'submit',
        className: 'btn btn-primary',
        text: hasVault ? 'Unlock Local Vault' : 'Create Encrypted Vault'
      })
    ]
  );

  return el('main', { className: 'view-scroll' }, [
    el('h1', { className: 'view-heading', text: hasVault ? 'Vault Locked' : 'Set Up VitalGuard' }),
    el('p', {
      className: 'muted-note',
      text: 'Offline-first, Rs. 0 forever, AES-256-GCM encrypted locally. Zero habit details are exposed while locked.'
    }),
    el('div', { className: 'card-warn', role: 'note' }, [
      el('strong', { text: 'No server password reset exists. ' }),
      'If you forget your passphrase, encrypted local and cloud data cannot be recovered and must be reset.'
    ]),
    buildBanner(),
    el('section', { className: 'card' }, [form]),
    hasVault
      ? el('div', { className: 'btn-row' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Import Encrypted Backup',
            onClick: async () => {
              try {
                const res = await bridge.importBackup();
                if (!res?.canceled && res?.state) {
                  appState = res.state;
                  showBanner('Backup imported. Unlock with backup passphrase.', 'ok');
                }
              } catch (err) {
                showBanner(err instanceof Error ? err.message : 'Backup import failed.', 'error');
              }
            }
          })
        ])
      : null
  ]);
}

function buildChip(label, pressed, actionPayload) {
  return el('button', {
    type: 'button',
    className: 'check-chip',
    'aria-pressed': pressed ? 'true' : 'false',
    onClick: () => doQuickAction(actionPayload)
  }, [el('span', { className: 'chip-dot', 'aria-hidden': 'true' }), label]);
}

function renderTodayView() {
  const evalData = appState?.evaluation;
  const state = appState?.snapshot?.state;
  const summary = evalData?.summary;
  const quiet = appState?.quiet;
  const activeNotif = appState?.activeNotification;

  const anchorCard = el('section', { className: 'card' }, [
    el('div', { className: 'hero-meta' }, [
      el('span', { className: 'phase-label', text: evalData?.phaseLabel || 'Daytime Anchor' }),
      quiet?.active
        ? el('span', { className: 'quiet-badge tabular', text: `Quiet ${quiet.remainingMin}m` })
        : el('span', { className: 'clock-line tabular', text: evalData?.timeLabel || '' })
    ]),
    el('h1', {
      className: 'view-heading',
      text: quiet?.active ? 'Class / Meeting Quiet' : 'Right Now'
    }),
    el('div', { className: 'stats-strip' }, [
      el('div', { className: 'stat-cell' }, [
        el('span', {
          className: 'stat-val tabular',
          text: `${summary?.completedCount ?? 0}/${summary?.totalPillars ?? 10}`
        }),
        el('span', { className: 'stat-lbl', text: 'Pillars' })
      ]),
      el('div', { className: 'stat-cell' }, [
        el('span', {
          className: 'stat-val tabular',
          text: `${summary?.waterMl ?? 0}ml`
        }),
        el('span', { className: 'stat-lbl', text: `of ${summary?.waterTargetMl ?? 2500}` })
      ]),
      el('div', { className: 'stat-cell' }, [
        el('span', {
          className: 'stat-val tabular',
          text: appState?.idle?.timersPaused ? 'Paused' : `${evalData?.nextEyeBreakMin ?? 20}m`
        }),
        el('span', { className: 'stat-lbl', text: 'Eye break' })
      ])
    ])
  ]);

  const coachCard = activeNotif
    ? el('section', { className: 'card-coach', role: 'alert' }, [
        el('h2', { className: 'section-heading', text: 'Coach Action' }),
        el('p', { text: activeNotif.title }),
        el('p', { className: 'muted-note', text: activeNotif.body }),
        activeNotif.recoveryFix?.action
          ? el('p', { className: 'muted-note', text: `Recovery fix: ${activeNotif.recoveryFix.action}` })
          : null,
        el('div', { className: 'btn-row' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            text: 'Done',
            onClick: async () => {
              await doQuickAction({ action: 'recovery_done', pillar: activeNotif.pillar, trigger: activeNotif.templateId });
              await bridge.clearActiveNotification();
              appState = await bridge.getSnapshot();
              render();
            }
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Dismiss',
            onClick: async () => {
              appState = await bridge.clearActiveNotification().then(() => bridge.getSnapshot());
              render();
            }
          })
        ])
      ])
    : null;

  const quickActions = el('section', { className: 'card' }, [
    el('h2', { className: 'section-heading', text: 'Quick Actions' }),
    el('div', { className: 'quick-grid' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-teal',
        text: '+250ml Water',
        onClick: () => doQuickAction({ action: 'water_250' }, '+250ml logged.')
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-amber',
        text: 'Hands-Off Face',
        onClick: () => doQuickAction({ action: 'hands_off_face' }, 'Good catch.')
      }),
      el('button', {
        type: 'button',
        className: 'btn',
        text: '60s Reset',
        onClick: () => {
          currentTab = 'reset';
          render();
        }
      }),
      el('button', {
        type: 'button',
        className: 'btn',
        text: quiet?.active ? 'End Quiet Mode' : 'Quiet 30m',
        onClick: async () => {
          appState = await bridge.startQuietMode(quiet?.active ? 0 : 30, 'Class / Meeting');
          showBanner(quiet?.active ? 'Quiet mode ended.' : 'Class/Meeting quiet mode active for 30m.', 'ok');
        }
      }),
      el('button', {
        type: 'button',
        className: 'btn',
        text: '20-20-20 Dimmer',
        onClick: async () => {
          await bridge.showDimmer(true, 20);
          await doQuickAction({ action: 'eye_break_done' }, '20s eye dimmer started.');
        }
      }),
      el('button', {
        type: 'button',
        className: 'btn',
        text: 'Posture Check',
        onClick: () => {
          currentTab = 'posture';
          render();
        }
      })
    ])
  ]);

  const checklistSection = el('section', { className: 'card' }, [
    el('h2', { className: 'section-heading', text: 'Daily Anchors & Care' }),
    el('div', { className: 'check-grid' }, [
      buildChip('Breakfast', Boolean(state?.meals?.breakfast), { action: 'meal_breakfast' }),
      buildChip('Lunch', Boolean(state?.meals?.lunch), { action: 'meal_lunch' }),
      buildChip('Dinner', Boolean(state?.meals?.dinner), { action: 'meal_dinner' }),
      buildChip('AM Skin', Boolean(state?.skincare?.amDone), { action: 'skin_am' }),
      buildChip('SPF Reapply', Boolean(state?.skincare?.spfReapplied), { action: 'skin_spf' }),
      buildChip('Sweat Wash', Boolean(state?.skincare?.postWorkoutWash), { action: 'skin_post_workout' }),
      buildChip('PM Skin', Boolean(state?.skincare?.pmDone), { action: 'skin_pm' }),
      buildChip(`Lip Balm (${state?.skincare?.lipBalmCount ?? 0})`, (state?.skincare?.lipBalmCount ?? 0) > 0, { action: 'lip_balm' }),
      buildChip('AM Brush', Boolean(state?.oral?.amBrush), { action: 'oral_am' }),
      buildChip('Tongue', Boolean(state?.oral?.tongueClean), { action: 'oral_tongue' }),
      buildChip('PM Brush (Strict)', Boolean(state?.oral?.pmBrush), { action: 'oral_pm' }),
      buildChip('Floss', Boolean(state?.oral?.floss), { action: 'oral_floss' }),
      buildChip('Hair Wash', summary ? !summary.hairWashDue : false, { action: 'hair_wash' }),
      buildChip('Pillowcase', summary ? !summary.pillowcaseDue : false, { action: 'hair_pillowcase' }),
      buildChip('Wake Mission', state?.sleep?.wakeCompletedAtMs !== null, { action: 'wake_mission_done' }),
      buildChip('Wind-Down', Boolean(state?.sleep?.windDownStarted), { action: 'wind_down_start' }),
      buildChip('Stand Break', (state?.posture?.standBreaks ?? 0) > 0, { action: 'stand_break_done' }),
      buildChip('Workout', Boolean(state?.workout?.completedToday), { action: 'workout_done' })
    ])
  ]);

  const syncState = appState?.syncStatus?.message || 'Offline-only encrypted mode';
  const footerInfo = el('div', { className: 'sync-footer' }, [
    el('span', { text: syncState }),
    el('span', { className: 'tabular', text: `Day ${summary?.glowUpDay ?? 1}` })
  ]);

  return el('main', { className: 'view-scroll' }, [
    anchorCard,
    buildBanner(),
    coachCard,
    quickActions,
    checklistSection,
    footerInfo
  ]);
}

function renderResetView() {
  const protocols = CATALOG.stressFocus?.breathingProtocols ?? [];
  const active = getSelectedProtocol();
  const swaps = (CATALOG.swaps ?? []).slice(0, 3);

  return el('main', { className: 'view-scroll' }, [
    el('h1', { className: 'view-heading', text: '60s Reset & Breathing' }),
    buildBanner(),
    el('section', { className: 'card' }, [
      el('div', { className: 'field' }, [
        el('label', { for: 'breath-protocol', text: 'Protocol' }),
        el(
          'select',
          {
            id: 'breath-protocol',
            className: 'select',
            value: selectedProtocolId,
            onChange: (ev) => {
              stopBreathing();
              selectedProtocolId = ev.target.value;
              breathingPhaseLabel = 'Ready';
              breathingSecLeft = 0;
              render();
            }
          },
          protocols.map((p) =>
            el('option', {
              value: p.id,
              selected: p.id === selectedProtocolId,
              text: `${p.name} (${p.totalSeconds}s)`
            })
          )
        )
      ]),
      el('div', { className: 'breath-stage' }, [
        el('div', { id: 'breath-orb', className: `breath-orb ${breathingOrbClass}`.trim() }, [
          el('span', {
            id: 'breath-sec-live',
            className: 'breath-sec tabular',
            text: breathingRunning ? `${breathingSecLeft}s` : `${active.totalSeconds}s`
          })
        ]),
        el('p', {
          id: 'breath-cue-live',
          className: 'breath-cue',
          role: 'status',
          'aria-live': 'polite',
          text: breathingRunning ? `${breathingPhaseLabel}` : active.bestFor
        }),
        el('div', { className: 'btn-row' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            text: breathingRunning ? 'Stop' : 'Start Reset',
            onClick: () => {
              if (breathingRunning) {
                stopBreathing();
                breathingPhaseLabel = 'Paused';
                render();
              } else {
                startBreathing();
              }
            }
          }),
          el('button', {
            type: 'button',
            className: 'btn',
            text: 'Log Slip → Fix',
            onClick: () => doQuickAction({ action: 'log_slip', pillar: 'eating_snacking', trigger: 'craving_slip' }, 'No guilt.')
          })
        ])
      ])
    ]),
    el('section', { className: 'card-recessed' }, [
      el('h2', { className: 'section-heading', text: 'Healthy Home Swap Ideas' }),
      el(
        'ul',
        { className: 'swap-list' },
        swaps.map((s) =>
          el('li', {
            text: `${s.title}: ${s.quickHomeSwap || s.orderBetterSwap || 'Water + whole-food option'}`
          })
        )
      )
    ])
  ]);
}

function renderPostureView() {
  const base = appState?.postureBaseline;
  const warningText = {
    dark_room: 'Dark room detected — switch on a desk lamp or lower screen brightness.',
    too_close: 'You appear closer than baseline — slide back toward arm\'s length.',
    slouching: 'Head centroid dropped lower than baseline — sit tall and tuck chin softly.'
  };

  let resultCard = null;
  if (postureError) {
    resultCard = el('div', { className: 'card-warn', role: 'alert', text: postureError });
  } else if (lastPostureReport?.mode === 'calibrated') {
    resultCard = el('div', { className: 'card-ok', role: 'status', text: lastPostureReport.text });
  } else if (lastPostureReport?.mode === 'check') {
    const isWarn = lastPostureReport.warnings?.length > 0;
    resultCard = el('div', { className: isWarn ? 'card-warn' : 'card-ok', role: 'status' }, [
      el('strong', {
        text: isWarn
          ? 'Adjustment suggested'
          : lastPostureReport.status === 'no_subject'
            ? 'No clear silhouette detected'
            : 'Posture & room light look balanced'
      }),
      el('p', {
        className: 'muted-note tabular',
        text: `Ambient luma: ${lastPostureReport.meanLuminance255}/255 (${lastPostureReport.darknessLevel})`
      }),
      isWarn
        ? el(
            'ul',
            { className: 'warning-list' },
            lastPostureReport.warnings.map((w) => el('li', { text: warningText[w] || w }))
          )
        : null
    ]);
  }

  return el('main', { className: 'view-scroll' }, [
    el('h1', { className: 'view-heading', text: 'Camera Posture Check' }),
    el('div', { className: 'card-recessed' }, [
      el('p', {
        className: 'muted-note',
        text: `${POSTURE_DISCLAIMER} Tap-to-run only: analyzes one 64x48 frame in RAM, stops camera immediately, and never saves or uploads images.`
      })
    ]),
    buildBanner(),
    resultCard,
    el('section', { className: 'card form-stack' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-primary',
        disabled: postureBusy,
        text: postureBusy ? 'Checking in RAM...' : 'Run Posture Check',
        onClick: () => runCameraPostureFlow('check')
      }),
      el('div', { className: 'btn-row' }, [
        el('button', {
          type: 'button',
          className: 'btn',
          disabled: postureBusy,
          text: 'Calibrate Baseline',
          onClick: () => runCameraPostureFlow('calibrate')
        }),
        el('button', {
          type: 'button',
          className: 'btn',
          disabled: postureBusy || !base,
          text: 'Reset Baseline',
          onClick: async () => {
            await bridge.saveCalibration(null);
            if (appState) appState.postureBaseline = null;
            showBanner('Baseline cleared.', 'info');
          }
        })
      ]),
      el('p', {
        className: 'muted-note tabular',
        text: base
          ? `Baseline stored: width ${base.baselineWidthRatio}, Y ${base.baselineCenterY} (3 numbers only).`
          : 'No baseline calibrated yet.'
      })
    ])
  ]);
}

function makeToggleRow(id, labelText, checked, onChange) {
  return el('div', { className: 'toggle-row' }, [
    el('label', { for: id, text: labelText }),
    el('input', {
      id,
      type: 'checkbox',
      checked: Boolean(checked),
      onChange: (ev) => onChange(ev.target.checked)
    })
  ]);
}

function renderSettingsView() {
  const prefs = appState?.prefs ?? {};
  const rules = appState?.snapshot?.rules ?? {};
  const anchors = rules.anchors ?? {};

  const themeSelect = el('select', {
    id: 'pref-theme',
    className: 'select',
    value: prefs.theme || 'system',
    onChange: async (ev) => {
      const nextTheme = ev.target.value;
      applyTheme(nextTheme);
      appState = await bridge.saveSettings({ theme: nextTheme });
      render();
    }
  }, [
    el('option', { value: 'system', selected: (prefs.theme || 'system') === 'system', text: 'System' }),
    el('option', { value: 'light', selected: prefs.theme === 'light', text: 'Light (Daylight)' }),
    el('option', { value: 'dark', selected: prefs.theme === 'dark', text: 'Dark (Wind-down Dim)' })
  ]);

  const autoLockInput = el('input', {
    id: 'pref-autolock',
    type: 'number',
    min: '1',
    max: '120',
    className: 'input tabular',
    value: String(prefs.autoLockMinutes ?? 15)
  });

  const waterTargetInput = el('input', {
    id: 'rule-water',
    type: 'number',
    min: '500',
    max: '8000',
    step: '100',
    className: 'input tabular',
    value: String(rules.waterTargetMl ?? 2500)
  });

  const apiKeyInput = el('input', {
    id: 'sync-apikey',
    type: 'text',
    className: 'input',
    placeholder: 'AIza...',
    value: prefs.syncProjectId ? '' : ''
  });
  const projectInput = el('input', {
    id: 'sync-project',
    type: 'text',
    className: 'input',
    placeholder: 'my-vitalguard-spark',
    value: prefs.syncProjectId || ''
  });
  const emailInput = el('input', {
    id: 'sync-email',
    type: 'email',
    className: 'input',
    placeholder: 'you@example.com',
    value: prefs.syncEmail || ''
  });
  const passwordInput = el('input', {
    id: 'sync-password',
    type: 'password',
    className: 'input',
    placeholder: 'Firebase account password (RAM only)'
  });

  return el('main', { className: 'view-scroll' }, [
    el('h1', { className: 'view-heading', text: 'Settings & Sync' }),
    buildBanner(),
    el('section', { className: 'card form-stack' }, [
      el('h2', { className: 'section-heading', text: 'Appearance & Privacy' }),
      el('div', { className: 'field' }, [
        el('label', { for: 'pref-theme', text: 'Theme' }),
        themeSelect
      ]),
      makeToggleRow('pref-hide-title', 'Hide menu-bar progress text (icon only)', prefs.privacyHideTitle, async (val) => {
        appState = await bridge.saveSettings({ privacyHideTitle: val });
        render();
      }),
      makeToggleRow('pref-hide-locked', 'Hide notification details when locked', prefs.privacyHideDetails, async (val) => {
        appState = await bridge.saveSettings({ privacyHideDetails: val });
        render();
      }),
      makeToggleRow('pref-dimmer', 'Enable 20-20-20 OS warm dimmer', prefs.dimmerEnabled, async (val) => {
        appState = await bridge.saveSettings({ dimmerEnabled: val });
        render();
      }),
      makeToggleRow('pref-watchdog', 'Active-app watchdog (RAM bundle IDs)', prefs.watchdogEnabled, async (val) => {
        appState = await bridge.saveSettings({ watchdogEnabled: val });
        render();
      }),
      makeToggleRow('pref-dock', 'Show Dock icon when popover open', prefs.showDockWhenOpen, async (val) => {
        appState = await bridge.saveSettings({ showDockWhenOpen: val });
        render();
      }),
      makeToggleRow('pref-login', 'Launch at login (packaged app only)', prefs.launchAtLogin, async (val) => {
        appState = await bridge.saveSettings({ launchAtLogin: val });
        render();
      }),
      el('div', { className: 'field-grid-2' }, [
        el('div', { className: 'field' }, [
          el('label', { for: 'pref-autolock', text: 'Auto-lock (min)' }),
          autoLockInput
        ]),
        el('div', { className: 'field' }, [
          el('label', { for: 'rule-water', text: 'Water target (ml)' }),
          waterTargetInput
        ])
      ]),
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        text: 'Save Preferences',
        onClick: async () => {
          try {
            appState = await bridge.saveSettings({
              autoLockMinutes: Math.max(1, Math.min(120, Number.parseInt(autoLockInput.value, 10) || 15)),
              waterTargetMl: Math.max(500, Math.min(8000, Number.parseInt(waterTargetInput.value, 10) || 2500))
            });
            showBanner('Preferences saved.', 'ok');
          } catch (err) {
            showBanner(err instanceof Error ? err.message : 'Save failed.', 'error');
          }
        }
      }),
      el('p', {
        className: 'muted-note tabular',
        text: `IST anchors: Wake ${anchors.wake || '08:00'} · Eat ${anchors.eatStart || '09:00'}-${anchors.eatEnd || '21:00'} · Wind-down ${anchors.windDown || '23:15'}`
      })
    ]),

    el('section', { className: 'card form-stack' }, [
      el('h2', { className: 'section-heading', text: 'Optional Spark E2EE Sync (Rs. 0)' }),
      el('p', {
        className: 'muted-note',
        text: 'Leave empty for offline-only mode. Only ciphertext leaves this Mac.'
      }),
      el('div', { className: 'field' }, [
        el('label', { for: 'sync-project', text: 'Firebase Project ID' }),
        projectInput
      ]),
      el('div', { className: 'field' }, [
        el('label', { for: 'sync-apikey', text: 'Firebase Web API Key' }),
        apiKeyInput
      ]),
      el('div', { className: 'field' }, [
        el('label', { for: 'sync-email', text: 'Account Email' }),
        emailInput
      ]),
      el('div', { className: 'field' }, [
        el('label', { for: 'sync-password', text: 'Account Password' }),
        passwordInput
      ]),
      el('div', { className: 'btn-row' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Connect & Sync',
          onClick: async () => {
            try {
              appState = await bridge.saveSyncConfig({
                enabled: true,
                projectId: projectInput.value.trim(),
                apiKey: apiKeyInput.value.trim(),
                email: emailInput.value.trim(),
                password: passwordInput.value
              });
              passwordInput.value = '';
              appState = await bridge.syncNow();
              showBanner(appState?.syncStatus?.message || 'Sync updated.', 'ok');
            } catch (err) {
              showBanner(err instanceof Error ? err.message : 'Sync failed.', 'error');
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Offline Only',
          onClick: async () => {
            appState = await bridge.saveSyncConfig({ enabled: false });
            showBanner('Switched to offline-only mode.', 'info');
          }
        })
      ])
    ]),

    el('section', { className: 'card form-stack' }, [
      el('h2', { className: 'section-heading', text: 'Backup & Security' }),
      el('div', { className: 'btn-row' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Export Backup',
          onClick: async () => {
            try {
              const res = await bridge.exportBackup();
              if (!res?.canceled) showBanner(`Exported ${res.filename}.`, 'ok');
            } catch (err) {
              showBanner(err instanceof Error ? err.message : 'Export failed.', 'error');
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Test Notification',
          onClick: async () => {
            await bridge.testNotification('eye_20_20_20');
            showBanner('Test notification sent.', 'info');
          }
        })
      ]),
      wipeConfirmArmed
        ? el('div', { className: 'card-warn form-stack' }, [
            el('p', { text: 'Confirm permanent wipe of local encrypted vault & settings?' }),
            el('div', { className: 'btn-row' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-danger btn-sm',
                text: 'Confirm Wipe',
                onClick: async () => {
                  wipeConfirmArmed = false;
                  stopBreathing();
                  appState = await bridge.wipeAll('WIPE_VITALGUARD');
                  showBanner('All local data wiped.', 'info');
                }
              }),
              el('button', {
                type: 'button',
                className: 'btn btn-sm',
                text: 'Cancel',
                onClick: () => {
                  wipeConfirmArmed = false;
                  render();
                }
              })
            ])
          ])
        : el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: 'Wipe All Local Data',
            onClick: () => {
              wipeConfirmArmed = true;
              render();
            }
          })
    ])
  ]);
}

function buildTabbar() {
  const tabs = [
    { id: 'today', label: 'Today' },
    { id: 'reset', label: 'Reset' },
    { id: 'posture', label: 'Posture' },
    { id: 'settings', label: 'Settings' }
  ];
  return el('nav', { className: 'tabbar', role: 'tablist', 'aria-label': 'VitalGuard sections' },
    tabs.map((t) =>
      el('button', {
        type: 'button',
        role: 'tab',
        className: 'tab-btn',
        'aria-selected': currentTab === t.id ? 'true' : 'false',
        text: t.label,
        onClick: () => {
          currentTab = t.id;
          banner = null;
          wipeConfirmArmed = false;
          render();
        }
      })
    )
  );
}

function render() {
  if (!root) return;
  applyTheme(appState?.prefs?.theme || 'system');

  if (!appState?.unlocked) {
    root.replaceChildren(buildTopbar(), renderLockOrOnboarding());
    return;
  }

  let view;
  if (currentTab === 'reset') view = renderResetView();
  else if (currentTab === 'posture') view = renderPostureView();
  else if (currentTab === 'settings') view = renderSettingsView();
  else view = renderTodayView();

  root.replaceChildren(buildTopbar(), view, buildTabbar());
}

async function init() {
  if (!bridge) {
    root.replaceChildren(
      el('main', { className: 'view-scroll' }, [
        el('h1', { className: 'view-heading', text: 'Bridge Unavailable' }),
        el('div', { className: 'card-warn', text: 'window.vitalGuard preload bridge was not found.' })
      ])
    );
    return;
  }

  bridge.onStateChanged((next) => {
    if (next) {
      appState = next;
      if (!next.unlocked) stopBreathing();
      render();
    }
  });
  bridge.onVaultLocked(() => {
    stopBreathing();
    banner = { kind: 'info', text: 'Vault locked for privacy.' };
    if (appState) appState.unlocked = false;
    render();
  });
  bridge.onNotificationAction(() => {
    currentTab = 'today';
    render();
  });
  bridge.onSyncStatus((status) => {
    if (appState) {
      appState.syncStatus = status;
      render();
    }
  });

  appState = await bridge.getStatus();
  render();
}

init();

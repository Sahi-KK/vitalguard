#!/usr/bin/env node
/**
 * VitalGuard MV3 Static Validator (Zero External Dependencies)
 * Checks:
 *  - manifest.json MV3 compliance, minimum_chrome_version, strict CSP, scoped host_permissions
 *  - Real PNG headers & exact pixel dimensions for every icon referenced in manifest.json
 *  - All referenced JS/HTML/CSS/icon files exist
 *  - Zero eval / new Function / inline <script> / inline on*= / chrome.storage.sync /
 *    chrome.windows.query / innerHTML / remote CDN URLs across extension source files
 *  - Zero setTimeout / setInterval in background service-worker.js
 *  - Closed Shadow DOM usage in src/content/guard.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(SCRIPT_DIR, '..');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ALLOWED_CORE_HOST_PATTERNS = new Set([
  '*://*.swiggy.com/*',
  '*://*.zomato.com/*',
  '*://*.instagram.com/*',
  '*://*.youtube.com/*'
]);
const ALLOWED_API_ORIGINS = new Set([
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://firestore.googleapis.com'
]);

const errors = [];
const warnings = [];
const checks = [];

function pass(msg) {
  checks.push(`PASS: ${msg}`);
}

function fail(msg) {
  errors.push(`FAIL: ${msg}`);
}

function warn(msg) {
  warnings.push(`WARN: ${msg}`);
}

function existsInExt(relPath) {
  if (typeof relPath !== 'string' || relPath.startsWith('/') || relPath.includes('..')) {
    return false;
  }
  return fs.existsSync(path.join(EXT_ROOT, relPath));
}

function readPngDimensions(absPath) {
  const buf = fs.readFileSync(absPath);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return null;
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height, bytes: buf.length };
}

function walkFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, acc);
    } else {
      acc.push(full);
    }
  }
  return acc;
}

function validateManifest() {
  const manifestPath = path.join(EXT_ROOT, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail('manifest.json does not exist.');
    return null;
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    fail(`manifest.json is invalid JSON: ${err.message}`);
    return null;
  }

  if (manifest.manifest_version === 3) pass('manifest_version is 3');
  else fail(`manifest_version must be 3, got ${manifest.manifest_version}`);

  const minVer = Number.parseInt(String(manifest.minimum_chrome_version ?? '0'), 10);
  if (minVer >= 116) pass(`minimum_chrome_version is ${manifest.minimum_chrome_version}`);
  else fail(`minimum_chrome_version must be >= 116, got ${manifest.minimum_chrome_version}`);

  if (typeof manifest.description === 'string' && manifest.description.length > 0 && manifest.description.length <= 132) {
    pass(`description length valid (${manifest.description.length}/132 chars)`);
  } else {
    fail(`description must be 1..132 chars, got ${String(manifest.description ?? '').length}`);
  }

  // Action check
  if (manifest.action && typeof manifest.action === 'object') {
    pass('action key declared');
    if (manifest.action.default_popup) {
      if (existsInExt(manifest.action.default_popup)) pass(`default_popup exists: ${manifest.action.default_popup}`);
      else fail(`default_popup missing: ${manifest.action.default_popup}`);
    }
  } else {
    fail('manifest.action must be declared');
  }

  // Options UI check
  if (manifest.options_ui?.page) {
    if (existsInExt(manifest.options_ui.page)) pass(`options_ui.page exists: ${manifest.options_ui.page}`);
    else fail(`options_ui.page missing: ${manifest.options_ui.page}`);
  } else {
    fail('options_ui.page must be declared');
  }

  // Background service worker check
  const swPath = manifest.background?.service_worker;
  if (swPath && manifest.background?.type === 'module' && !manifest.background?.scripts) {
    if (existsInExt(swPath)) pass(`MV3 module service_worker exists: ${swPath}`);
    else fail(`service_worker file missing: ${swPath}`);
  } else {
    fail('background must use MV3 service_worker with type: "module" (no background.scripts)');
  }

  // Scoped host_permissions check
  const hostPerms = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
  if (hostPerms.length === 0) {
    fail('host_permissions should declare the 4 scoped sites.');
  } else {
    const unexpected = hostPerms.filter((h) => !ALLOWED_CORE_HOST_PATTERNS.has(h));
    if (unexpected.length === 0 && !hostPerms.includes('<all_urls>')) {
      pass(`host_permissions strictly scoped (${hostPerms.length} domains)`);
    } else {
      fail(`Unexpected or overly broad host_permissions: ${unexpected.join(', ')}`);
    }
  }

  // Content scripts check
  const csList = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  if (csList.length === 0) {
    fail('content_scripts must be declared.');
  } else {
    for (const cs of csList) {
      for (const m of cs.matches ?? []) {
        if (!ALLOWED_CORE_HOST_PATTERNS.has(m)) {
          fail(`Overly broad content_scripts match: ${m}`);
        }
      }
      for (const jsFile of cs.js ?? []) {
        if (existsInExt(jsFile)) pass(`content script exists: ${jsFile}`);
        else fail(`content script missing: ${jsFile}`);
      }
      for (const cssFile of cs.css ?? []) {
        if (existsInExt(cssFile)) pass(`content css exists: ${cssFile}`);
        else fail(`content css missing: ${cssFile}`);
      }
    }
  }

  // Permissions sanity
  const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  for (const required of ['storage', 'alarms', 'notifications', 'tabs', 'idle']) {
    if (!perms.includes(required)) fail(`Missing required permission: ${required}`);
  }
  pass(`permissions verified (${perms.join(', ')})`);

  // CSP check
  const csp = String(manifest.content_security_policy?.extension_pages ?? '');
  if (csp.includes("script-src 'self'") && csp.includes("object-src 'self'") && !csp.includes('unsafe-eval') && !csp.includes('unsafe-inline')) {
    pass('strict extension_pages CSP verified');
  } else {
    fail(`CSP must restrict script-src 'self'; object-src 'self' without unsafe-*: "${csp}"`);
  }

  // Icons check (both manifest.icons and action.default_icon)
  const iconMaps = [
    { label: 'icons', map: manifest.icons ?? {} },
    { label: 'action.default_icon', map: manifest.action?.default_icon ?? {} }
  ];
  for (const group of iconMaps) {
    const keys = Object.keys(group.map);
    if (keys.length === 0) {
      fail(`${group.label} is empty`);
      continue;
    }
    const seenPaths = new Set();
    for (const sizeKey of keys) {
      const expected = Number.parseInt(sizeKey, 10);
      const rel = group.map[sizeKey];
      if (seenPaths.has(rel)) {
        fail(`${group.label} reuses same file ${rel} for multiple sizes`);
      }
      seenPaths.add(rel);
      if (!existsInExt(rel)) {
        fail(`${group.label}[${sizeKey}] file missing: ${rel}`);
        continue;
      }
      const dims = readPngDimensions(path.join(EXT_ROOT, rel));
      if (!dims) {
        fail(`${group.label}[${sizeKey}] is not a valid PNG: ${rel}`);
      } else if (dims.width !== expected || dims.height !== expected) {
        fail(`${group.label}[${sizeKey}] dimension mismatch for ${rel}: expected ${expected}x${expected}, got ${dims.width}x${dims.height}`);
      } else {
        pass(`${group.label}[${sizeKey}] verified PNG ${dims.width}x${dims.height} (${dims.bytes}B): ${rel}`);
      }
    }
  }

  return manifest;
}

function validateHtmlRefs(htmlAbsPath) {
  const rel = path.relative(EXT_ROOT, htmlAbsPath);
  const html = fs.readFileSync(htmlAbsPath, 'utf8');
  const dir = path.dirname(htmlAbsPath);

  // Inline script tags
  const scriptTagRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptTagRe.exec(html)) !== null) {
    const attrs = match[1];
    const body = match[2].trim();
    if (body.length > 0) {
      fail(`${rel}: inline <script> body forbidden`);
    }
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (srcMatch) {
      const src = srcMatch[1];
      if (/^https?:\/\//i.test(src)) fail(`${rel}: remote script src forbidden: ${src}`);
      else if (!fs.existsSync(path.resolve(dir, src))) fail(`${rel}: missing script file: ${src}`);
      else pass(`${rel}: script ref ok (${src})`);
    } else {
      fail(`${rel}: <script> tag missing src attribute`);
    }
  }

  // Inline event handlers (on*=)
  const inlineHandlerRe = /\son[a-z]+\s*=/i;
  if (inlineHandlerRe.test(html)) {
    fail(`${rel}: inline event handler (on*=) forbidden`);
  }

  // Stylesheet and image refs
  const refRe = /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;
  while ((match = refRe.exec(html)) !== null) {
    const ref = match[1];
    if (ref.startsWith('#') || ref.startsWith('data:')) continue;
    if (/^https?:\/\//i.test(ref)) {
      fail(`${rel}: remote resource URL forbidden: ${ref}`);
      continue;
    }
    if (!fs.existsSync(path.resolve(dir, ref))) {
      fail(`${rel}: missing asset/link file: ${ref}`);
    }
  }

  // Inline style attributes
  if (/\bstyle\s*=\s*["']/i.test(html)) {
    fail(`${rel}: inline style= attribute forbidden`);
  }
}

function scanSourceFiles() {
  const srcDir = path.join(EXT_ROOT, 'src');
  if (!fs.existsSync(srcDir)) {
    fail('src/ directory missing.');
    return;
  }

  const allFiles = walkFiles(srcDir);
  for (const abs of allFiles) {
    const rel = path.relative(EXT_ROOT, abs);
    if (rel.startsWith('src/vendor/') || rel.startsWith(`src${path.sep}vendor${path.sep}`)) {
      continue;
    }
    const ext = path.extname(abs).toLowerCase();
    if (ext === '.html') {
      validateHtmlRefs(abs);
      continue;
    }
    if (ext !== '.js' && ext !== '.mjs' && ext !== '.css') continue;

    const text = fs.readFileSync(abs, 'utf8');
    // Strip block and line comments for code-pattern scans (keep URL check on raw text for css/html too)
    const noComments = text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

    if (ext === '.js' || ext === '.mjs') {
      if (/\beval\s*\(/.test(noComments)) fail(`${rel}: eval() forbidden`);
      if (/\bnew\s+Function\s*\(/.test(noComments)) fail(`${rel}: new Function() forbidden`);
      if (/\bchrome\.storage\.sync\b/.test(noComments)) fail(`${rel}: chrome.storage.sync forbidden`);
      if (/\bchrome\.windows\.query\b/.test(noComments)) fail(`${rel}: chrome.windows.query does not exist (use getLastFocused)`);
      if (/\.\s*(innerHTML|outerHTML)\s*=/.test(noComments) || /\bdocument\.write\s*\(/.test(noComments)) {
        fail(`${rel}: innerHTML/outerHTML/document.write forbidden`);
      }
      if (rel.endsWith(path.join('background', 'service-worker.js'))) {
        if (/\b(setTimeout|setInterval)\s*\(/.test(noComments)) {
          fail(`${rel}: setTimeout/setInterval forbidden in service worker (use chrome.alarms)`);
        } else {
          pass(`${rel}: uses chrome.alarms (zero setTimeout/setInterval)`);
        }
      }
      if (rel.endsWith(path.join('content', 'guard.js'))) {
        if (/attachShadow\s*\(\s*\{\s*mode\s*:\s*['"]closed['"]\s*\}\s*\)/.test(noComments)) {
          pass(`${rel}: uses closed Shadow DOM`);
        } else {
          fail(`${rel}: must use attachShadow({ mode: 'closed' })`);
        }
      }
    }

    // Remote URL scan
    const urlRe = /https?:\/\/[a-zA-Z0-9.-]+(?:\/[^\s"'`)]*)?/g;
    let urlMatch;
    while ((urlMatch = urlRe.exec(noComments)) !== null) {
      const fullUrl = urlMatch[0];
      let origin;
      try {
        origin = new URL(fullUrl).origin;
      } catch {
        continue;
      }
      if (origin === 'http://www.w3.org' || origin === 'https://www.w3.org') continue;
      if (ALLOWED_API_ORIGINS.has(origin)) continue;
      if (origin === 'https://example.com' || origin === 'http://example.com') continue;
      fail(`${rel}: disallowed external URL origin: ${origin} (${fullUrl})`);
    }
  }
  pass('source static security scan completed');
}

function validateDocs() {
  if (existsInExt('CHROMEWEBSTORE.md')) pass('CHROMEWEBSTORE.md exists');
  else warn('CHROMEWEBSTORE.md is missing');
}

validateManifest();
scanSourceFiles();
validateDocs();

console.log(`=== VitalGuard MV3 Validator (${EXT_ROOT}) ===`);
for (const c of checks) console.log(`  ${c}`);
for (const w of warnings) console.log(`  ${w}`);
if (errors.length > 0) {
  console.error('\nErrors:');
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`\nALL CHECKS PASSED (${checks.length} passed, ${warnings.length} warnings, 0 errors).`);

/**
 * VitalGuard mac-menubar Static Security & Packaging Verifier
 * Fails immediately on any unsafe Electron flag, shell exec, eval, innerHTML,
 * analytics SDK, unapproved outbound URL, runtime dependency, or missing asset.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const APPROVED_ORIGINS = new Set([
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://firestore.googleapis.com'
]);

const BANNED_PATTERNS = [
  { name: 'shell exec()', re: /(?<!\.)\bexec\s*\(|\b(?:child_process|childProcess|cp)\s*\.\s*exec\s*\(/ },
  { name: 'shell execSync()', re: /\bexecSync\s*\(/ },
  { name: 'eval()', re: /\beval\s*\(/ },
  { name: 'new Function', re: /\bnew\s+Function\b/ },
  { name: 'innerHTML', re: /\.innerHTML\b/ },
  { name: 'outerHTML', re: /\.outerHTML\b/ },
  { name: 'insertAdjacentHTML', re: /\binsertAdjacentHTML\b/ },
  { name: 'document.write', re: /\bdocument\.write\b/ },
  { name: 'nodeIntegration: true', re: /nodeIntegration\s*:\s*true/ },
  { name: 'contextIsolation: false', re: /contextIsolation\s*:\s*false/ },
  { name: 'sandbox: false', re: /sandbox\s*:\s*false/ },
  { name: 'webSecurity: false', re: /webSecurity\s*:\s*false/ },
  { name: 'allowRunningInsecureContent: true', re: /allowRunningInsecureContent\s*:\s*true/ },
  { name: 'google-analytics', re: /google-analytics|googletagmanager|gtag\(/i },
  { name: 'analytics/ad SDK', re: /firebase-analytics|mixpanel|amplitude|segment\.io|sentry\.io/i },
  { name: 'external CDN/fonts', re: /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i }
];

async function walkFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function readPngDimensions(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'Invalid PNG signature');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

async function main() {
  const srcFiles = await walkFiles(path.join(ROOT, 'src'));
  const codeFiles = srcFiles.filter((f) => /\.(mjs|cjs|js|html|css)$/.test(f));

  for (const file of codeFiles) {
    const raw = await fs.readFile(file, 'utf8');
    const rel = path.relative(ROOT, file);
    const cleaned = rel.endsWith('.html') ? raw : stripComments(raw);

    // 1. Banned security/privacy patterns
    for (const pat of BANNED_PATTERNS) {
      assert.equal(
        pat.re.test(cleaned),
        false,
        `Banned pattern "${pat.name}" detected in ${rel}`
      );
    }

    // 2. Unapproved outbound HTTPS/HTTP URLs
    const urls = cleaned.match(/https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=-]+/g) ?? [];
    for (const u of urls) {
      const origin = new URL(u.replace(/[)'"`,;]+$/, '')).origin;
      assert.ok(
        APPROVED_ORIGINS.has(origin),
        `Unapproved network URL origin "${origin}" (${u}) in ${rel}`
      );
    }

    // 3. Zero electron imports in src/core/
    if (rel.startsWith(`src${path.sep}core${path.sep}`)) {
      assert.equal(
        /from\s+['"]electron['"]|require\s*\(\s*['"]electron['"]\s*\)/.test(cleaned),
        false,
        `Forbidden electron import inside pure core module ${rel}`
      );
    }
  }

  // 4. Preload strict allowlist check
  const preloadSrc = await fs.readFile(path.join(ROOT, 'src/main/preload.cjs'), 'utf8');
  const preloadCleaned = stripComments(preloadSrc);
  const electronImportMatch = /const\s*\{([^}]+)\}\s*=\s*require\s*\(\s*['"]electron['"]\s*\)/.exec(preloadCleaned);
  assert.ok(electronImportMatch, 'preload.cjs must destructure from electron');
  const importedNames = electronImportMatch[1].split(',').map((s) => s.trim()).sort();
  assert.deepEqual(importedNames, ['contextBridge', 'ipcRenderer']);
  assert.equal(/require\s*\(\s*['"](?!electron['"])/.test(preloadCleaned), false, 'preload.cjs must import ONLY electron');
  assert.equal(/invoke\s*:\s*\(\s*channel/.test(preloadCleaned), false, 'preload.cjs must not expose a generic invoke(channel) proxy');

  // 5. package.json validation
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module', 'package.json must have "type": "module"');
  assert.equal(
    !pkg.dependencies || Object.keys(pkg.dependencies).length === 0,
    true,
    'package.json must have ZERO runtime dependencies'
  );
  assert.ok(pkg.devDependencies?.electron, 'devDependencies must include electron');
  assert.ok(pkg.devDependencies?.['electron-builder'], 'devDependencies must include electron-builder');
  assert.ok(
    String(pkg.scripts?.['build:mac'] ?? '').includes('CSC_IDENTITY_AUTO_DISCOVERY=false'),
    'build:mac must disable code-sign identity auto-discovery for free unsigned builds'
  );

  // 6. electron-builder.yml validation
  const ebYml = await fs.readFile(path.join(ROOT, 'electron-builder.yml'), 'utf8');
  assert.ok(ebYml.includes('appId: "app.vitalguard.menubar"'));
  assert.ok(ebYml.includes('productName: "VitalGuard"'));
  assert.ok(ebYml.includes('identity: null'));
  assert.ok(ebYml.includes('- "dmg"') && ebYml.includes('- "zip"'));
  assert.ok(ebYml.includes('category: "public.app-category.healthcare-fitness"'));
  assert.ok(ebYml.includes('LSUIElement: true'));
  assert.ok(ebYml.includes('NSCameraUsageDescription:'));
  assert.ok(ebYml.includes('!tests/**/*'));
  assert.ok(/local camera check|zero|never saved/i.test(ebYml), 'NSCameraUsageDescription must clearly state local zero-storage usage');

  // 7. Icon PNG dimensions matrix (TEST_INFRA.md)
  const expectedAssets = [
    ['icon.png', 512, 512],
    ['trayTemplate.png', 16, 16],
    ['trayTemplate@2x.png', 32, 32],
    ['trayColor.png', 32, 32]
  ];
  for (const [name, expW, expH] of expectedAssets) {
    const buf = await fs.readFile(path.join(ROOT, 'assets', name));
    const dims = readPngDimensions(buf);
    assert.deepEqual(dims, { width: expW, height: expH }, `Asset ${name} dimension mismatch`);
  }

  // 8. dimmer.html has zero <script> tags
  const dimmerHtml = await fs.readFile(path.join(ROOT, 'src/main/dimmer.html'), 'utf8');
  assert.equal(/<script\b/i.test(dimmerHtml), false, 'dimmer.html must contain zero scripts');

  console.log(`STATIC SECURITY OK — scanned ${codeFiles.length} source files, preload, package.json, electron-builder.yml, dimmer.html, and 4 PNG assets.`);
}

main().catch((err) => {
  console.error('STATIC SECURITY FAILED:', err);
  process.exit(1);
});

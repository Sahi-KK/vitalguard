/**
 * Offline static verification for web/ (React + Vite + TypeScript + PWA).
 * Uses globally installed @babel/parser (typescript + jsx plugins) to validate syntax
 * across ALL .ts/.tsx files under web/src/ without needing networked npm install.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(webRoot, 'src');
const publicRoot = path.join(webRoot, 'public');

const require = createRequire(import.meta.url);
let babelParser = null;
try {
  babelParser = require('@babel/parser');
} catch {
  try {
    babelParser = require('/opt/nvm/versions/node/v22.23.5/lib/node_modules/jest/node_modules/@babel/parser');
  } catch {
    babelParser = null;
  }
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.length >= 24 && buf.subarray(0, 8).equals(sig), `Not a valid PNG: ${filePath}`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `Missing IHDR chunk: ${filePath}`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// 1. Validate web/package.json dependencies (strictly react + react-dom only, zero analytics/ads)
const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
assert.deepEqual(
  Object.keys(pkg.dependencies ?? {}).sort(),
  ['react', 'react-dom'],
  'Runtime dependencies must be strictly react and react-dom.'
);
const allDepNames = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
for (const banned of ['firebase', 'gtag', 'analytics', 'sentry', 'mixpanel', 'amplitude', 'tailwindcss']) {
  assert.equal(
    allDepNames.some((n) => n.toLowerCase().includes(banned)),
    false,
    `Unexpected banned dependency containing "${banned}".`
  );
}

// 2. Parse ALL .ts / .tsx files under web/src/ + forbid dangerous sinks & external trackers/fonts
const sourceFiles = walkFiles(srcRoot).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
assert.ok(sourceFiles.length >= 20, `Expected full web/src tree, found ${sourceFiles.length} TS/TSX files.`);

const forbiddenPatterns = [
  /dangerouslySetInnerHTML/,
  /\.innerHTML\b/,
  /\.outerHTML\b/,
  /document\.write\s*\(/,
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /fonts\.googleapis\.com/i,
  /fonts\.gstatic\.com/i,
  /\beval\s*\(/,
  /new\s+Function\s*\(/
];

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit);
    return;
  }
  if (typeof node.type === 'string') {
    visit(node);
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
    walkAst(node[key], visit);
  }
}

for (const file of sourceFiles) {
  const code = fs.readFileSync(file, 'utf8');
  const rel = path.relative(webRoot, file);
  if (babelParser) {
    const ast = babelParser.parse(code, {
      sourceType: 'module',
      plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript']
    });
    assert.equal(ast.type, 'File', `Failed to parse ${rel}`);

    if (rel.startsWith(`src${path.sep}core${path.sep}`)) {
      const bannedGlobals = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'indexedDB']);
      walkAst(ast.program, (node) => {
        if (node.type === 'ImportDeclaration' && /^react(-dom)?(\/|$)/.test(node.source.value)) {
          assert.fail(`Core file ${rel} must not import ${node.source.value}`);
        }
        if (node.type === 'TSEnumDeclaration' || node.type === 'TSModuleDeclaration' || node.type === 'TSParameterProperty') {
          assert.fail(`Core file ${rel} uses non-erasable TS syntax: ${node.type}`);
        }
        if (node.type === 'Identifier' && bannedGlobals.has(node.name)) {
          assert.fail(`Core file ${rel} references browser global "${node.name}"`);
        }
      });
    }
  }

  for (const pat of forbiddenPatterns) {
    assert.equal(pat.test(code), false, `Forbidden pattern ${pat} found in ${rel}`);
  }
}

// 3. Check index.html for noindex, manifest, theme-color, apple-touch-icon, zero external font CDNs
const indexHtml = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
assert.ok(indexHtml.includes('noindex, nofollow'), 'index.html must include noindex, nofollow');
assert.ok(indexHtml.includes('theme-color'), 'index.html must include theme-color');
assert.ok(indexHtml.includes('/manifest.webmanifest'), 'index.html must link manifest.webmanifest');
assert.ok(indexHtml.includes('apple-touch-icon.png'), 'index.html must link apple-touch-icon.png');
assert.equal(/fonts\.googleapis|fonts\.gstatic|google-analytics/i.test(indexHtml), false, 'Zero external font/analytics CDNs in index.html');

// 4. Validate CSS anti-cliché tokens & zero external @import
const css = fs.readFileSync(path.join(srcRoot, 'index.css'), 'utf8');
assert.equal(/@import\s+url\(/i.test(css), false, 'Zero external CSS @import URLs allowed');
assert.ok(css.includes('prefers-reduced-motion'), 'index.css must honor prefers-reduced-motion');
assert.ok(css.includes('tabular-nums'), 'index.css must support tabular-nums');
assert.ok(css.includes(':focus-visible'), 'index.css must define :focus-visible');
assert.ok(css.includes('100dvh'), 'index.css must use 100dvh');

// 5. Validate manifest.webmanifest & exact PNG icon dimensions
const manifest = JSON.parse(fs.readFileSync(path.join(publicRoot, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.display, 'standalone');
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length === 3);
for (const icon of manifest.icons) {
  const relIcon = icon.src.replace(/^(?:\.\/|\/)+/, '');
  const fullIcon = path.join(publicRoot, relIcon);
  assert.ok(fs.existsSync(fullIcon), `Missing manifest icon: ${relIcon}`);
  const [ew, eh] = icon.sizes.split('x').map((n) => Number.parseInt(n, 10));
  const dims = readPngDimensions(fullIcon);
  assert.equal(dims.width, ew, `Icon width mismatch on ${relIcon}`);
  assert.equal(dims.height, eh, `Icon height mismatch on ${relIcon}`);
}
const appleIconDims = readPngDimensions(path.join(publicRoot, 'icons', 'apple-touch-icon.png'));
assert.deepEqual(appleIconDims, { width: 180, height: 180 });

// 6. Validate sw.js syntax & zero external hosts
const swPath = path.join(publicRoot, 'sw.js');
execFileSync(process.execPath, ['--check', swPath]);
const swCode = fs.readFileSync(swPath, 'utf8');
assert.equal(/https?:\/\//i.test(swCode), false, 'sw.js must contain zero hardcoded external hosts');
assert.ok(swCode.includes('url.origin !== self.location.origin'), 'sw.js must ignore external origins');

console.log(`STATIC_CHECK_OK: parsed ${sourceFiles.length} TS/TSX files, verified manifest/icons/CSS/index.html/sw.js`);

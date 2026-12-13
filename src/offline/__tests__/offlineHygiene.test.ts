/**
 * Hygiene and config-promotion checks (OD-5 spec 6.1, 6.2, 6.3, 6.5).
 *
 * - Zero VITE_* / import.meta.env / process.env reads anywhere in
 *   src/offline/ (spec D6: the offline module reads no environment).
 * - The service worker promotion, manifest rework, and nginx camera policy
 *   are asserted statically so a revert fails loudly.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OFFLINE_DIR = path.join(REPO_ROOT, 'src', 'offline');

function listFilesRecursively(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursively(full));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('no file in src/offline/ reads any environment variable (spec D6)', () => {
  // Skip this file itself: its regex literals below would match the scan.
  const SELF = fileURLToPath(import.meta.url);
  const offenders: string[] = [];
  for (const file of listFilesRecursively(OFFLINE_DIR)) {
    if (file === SELF) continue;
    const source = fs.readFileSync(file, 'utf8');
    if (/VITE_[A-Z_]+/.test(source)) offenders.push(`${file}: VITE_* reference`);
    if (/import\.meta\.env/.test(source)) offenders.push(`${file}: import.meta.env`);
    if (/process\.env/.test(source)) offenders.push(`${file}: process.env`);
  }
  assert.deepEqual(offenders, [], `offline module must not read env vars, found:\n${offenders.join('\n')}`);
});

test('no file in src/offline/ persists anything (spec D7: in-memory only)', () => {
  // Skip this file itself: its regex literals below would match the scan.
  const SELF = fileURLToPath(import.meta.url);
  const offenders: string[] = [];
  for (const file of listFilesRecursively(OFFLINE_DIR)) {
    if (file === SELF) continue;
    const source = fs.readFileSync(file, 'utf8');
    // Usage-shaped: an actual browser-storage call, not a prose mention.
    if (/\b(localStorage|sessionStorage)\.[a-zA-Z]+\s*\(/.test(source) || /indexedDB\.[a-zA-Z]+\s*\(/.test(source)) {
      offenders.push(`${file}: storage API call`);
    }
  }
  assert.deepEqual(offenders, [], `offline module must not persist, found:\n${offenders.join('\n')}`);
});

// ---- service worker promotion (spec 6.2, D1) -----------------------------

const SW_SOURCE = fs.readFileSync(path.join(REPO_ROOT, 'public', 'sw.js'), 'utf8');
const VITE_CONFIG = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
const MANIFEST = fs.readFileSync(path.join(REPO_ROOT, 'public', 'manifest.webmanifest'), 'utf8');
const NGINX_CONF = fs.readFileSync(path.join(REPO_ROOT, 'nginx.conf'), 'utf8');
const README = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');

test('the service worker precaches the app shell and is registered for all builds', () => {
  assert.ok(SW_SOURCE.includes('PRECACHE_URLS'), 'sw.js must define PRECACHE_URLS');
  assert.ok(SW_SOURCE.includes('@precache'), 'sw.js must carry the build-time injection marker');
  assert.ok(SW_SOURCE.includes("'/index.html'"), 'shell precache includes index.html');
  assert.ok(VITE_CONFIG.includes('sw-precache-manifest'), 'vite config injects the precache manifest');
  assert.ok(VITE_CONFIG.includes('offlinePwaPlugin'), 'vite config registers the PWA tag plugin');
  assert.ok(!VITE_CONFIG.includes('demoPwaHtml'), 'the demo-only PWA gate is gone');
  // Promotion means the tag injection is NOT behind the demo flag any more:
  // no early return conditioned on VITE_DEMO_MODE may remain.
  assert.ok(!VITE_CONFIG.includes("env.VITE_DEMO_MODE !== 'true'"), 'PWA tags must not be demo-gated');
});

test('the service worker never caches AI endpoints (kept behavior, asserted)', () => {
  assert.ok(SW_SOURCE.includes('generativelanguage.googleapis.com'), 'Gemini endpoint excluded');
  assert.ok(SW_SOURCE.includes('api.elevenlabs.io'), 'ElevenLabs endpoint excluded');
  // Inside the fetch handler the AI gate must short-circuit before any
  // response is served from cache (precache only fetches the local shell).
  const fetchStart = SW_SOURCE.indexOf("self.addEventListener('fetch'");
  const gate = SW_SOURCE.indexOf('if (isAiEndpoint(url)) return;');
  const respond = SW_SOURCE.indexOf('event.respondWith', fetchStart);
  assert.ok(fetchStart >= 0 && gate > fetchStart && respond > gate, 'AI gate runs before respondWith in the fetch handler');
  const precached = SW_SOURCE.match(/const PRECACHE_URLS[\s\S]*?\];/)?.[0] ?? '';
  assert.ok(!/api\.(elevenlabs|googleapis)\./.test(precached), 'precache list contains no AI endpoints');
});

test('the manifest no longer self-describes as a demo (spec 6.2)', () => {
  assert.ok(!/demo/i.test(MANIFEST), 'manifest must not mention demo');
  assert.ok(!/sample data/i.test(MANIFEST), 'manifest must not mention sample data');
  assert.ok(MANIFEST.includes('"display": "standalone"'));
});

test('nginx permits camera=(self) while geolocation and microphone stay denied (spec 6.3)', () => {
  assert.match(NGINX_CONF, /camera=\(self\)/);
  assert.match(NGINX_CONF, /geolocation=\(\)/);
  assert.match(NGINX_CONF, /microphone=\(\)/);
});

test('only /911/ (Argus 911 Access) is granted geolocation, with its own full header set', () => {
  const block = NGINX_CONF.match(/location \^~ \/911\/ \{([\s\S]*?)\n\s*\}/)?.[1] ?? '';
  assert.ok(block, 'nginx must define a /911/ location');
  assert.match(block, /Permissions-Policy "geolocation=\(self\), microphone=\(\), camera=\(\)"/);
  assert.match(block, /connect-src 'self' https:\/\/geosearch\.planninglabs\.nyc;/);
  for (const h of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Content-Security-Policy']) {
    assert.ok(block.includes(h), `/911/ must repeat ${h} (location add_header replaces server headers)`);
  }
  // Exactly one geolocation grant in the whole config: the /911/ block.
  assert.equal((NGINX_CONF.match(/geolocation=\(self\)/g) ?? []).length, 1);
});

test('the topology statement appears verbatim in the README (spec §2, 6.4)', async () => {
  const { TOPOLOGY_STATEMENT } = await import('../topology');
  assert.ok(README.includes(TOPOLOGY_STATEMENT), 'README must carry the verbatim topology statement');
  assert.ok(!/mesh network|multi-hop mesh/i.test(README), 'README must not call the mode a mesh');
});

test('the README makes no unverified range claim (spec 6.4)', () => {
  // The 250 ft target may appear only as a design target / pending test.
  assert.ok(README.includes('not yet measured'), 'README states the range is unverified');
  assert.ok(!README.includes('Range: 250 ft'), 'README must not state the target as a verified fact');
});

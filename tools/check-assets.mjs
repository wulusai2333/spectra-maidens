#!/usr/bin/env node
/**
 * Automated asset consistency checker for prism-danmaku:
 * 1. Validates pixel-roster.json (18 characters × 3 sprite tiers + 18 default + 54 tier portraits + 54 animated sheets).
 * 2. Validates rig-manifest.json fallbackTexture files exist in apps/web/public/.
 * 3. Validates local asset references in apps/web/index.html resolve in apps/web/public/.
 * 4. Validates all local relative links in assets-src/characters/README.md resolve on disk.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseRootArg(argv) {
  const idx = argv.indexOf('--root');
  if (idx >= 0 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]);
  }
  return DEFAULT_ROOT;
}

const ROOT = parseRootArg(process.argv.slice(2));
const PUBLIC_DIR = path.join(ROOT, 'apps', 'web', 'public');
const INDEX_HTML_PATH = path.join(ROOT, 'apps', 'web', 'index.html');
const ROSTER_PATH = path.join(PUBLIC_DIR, 'assets', 'sprites', 'pixel-roster.json');
const RIG_PATH = path.join(PUBLIC_DIR, 'assets', 'sprites', 'rig-manifest.json');
const README_PATH = path.join(ROOT, 'assets-src', 'characters', 'README.md');

const EXPECTED_CHAR_COUNT = 18;
const REQUIRED_TIERS = ['q', 'chibi', 'adult'];
const errors = [];

function checkPublicUrl(url, label) {
  if (typeof url !== 'string' || !url.startsWith('/')) {
    errors.push(`[URL] ${label}: invalid public asset URL "${url}"`);
    return false;
  }
  const full = path.join(PUBLIC_DIR, url.slice(1));
  if (!fs.existsSync(full)) {
    errors.push(`[MISSING] ${label}: ${path.relative(ROOT, full)}`);
    return false;
  }
  const stat = fs.statSync(full);
  if (!stat.isFile() || stat.size === 0) {
    errors.push(`[EMPTY] ${label}: ${path.relative(ROOT, full)}`);
    return false;
  }
  return true;
}

// 1. Validate pixel-roster.json
let spriteCount = 0;
let portraitCount = 0;
let tierPortraitCount = 0;
let sheetCount = 0;
let charCount = 0;

if (!fs.existsSync(ROSTER_PATH)) {
  errors.push('[MISSING] pixel-roster.json not found');
} else {
  const roster = JSON.parse(fs.readFileSync(ROSTER_PATH, 'utf8'));
  if (roster.schemaVersion !== 3) {
    errors.push(`[SCHEMA] pixel-roster.json expected schemaVersion 3, got ${roster.schemaVersion}`);
  }
  const seenIds = new Set();
  for (const ch of roster.characters ?? []) {
    charCount++;
    if (!ch.id || seenIds.has(ch.id)) {
      errors.push(`[ID] duplicate or empty character id: ${ch.id}`);
    }
    seenIds.add(ch.id);
    checkPublicUrl(ch.sprite, `roster[${ch.id}].sprite`);
    checkPublicUrl(ch.portrait, `roster[${ch.id}].portrait`);
    portraitCount++;

    for (const tier of REQUIRED_TIERS) {
      checkPublicUrl(ch.variants?.[tier], `roster[${ch.id}].variants.${tier}`);
      spriteCount++;

      checkPublicUrl(ch.portraits?.[tier], `roster[${ch.id}].portraits.${tier}`);
      tierPortraitCount++;

      checkPublicUrl(ch.sheets?.[tier], `roster[${ch.id}].sheets.${tier}`);
      sheetCount++;
    }
  }
  if (charCount !== EXPECTED_CHAR_COUNT) {
    errors.push(`[COUNT] expected ${EXPECTED_CHAR_COUNT} characters in pixel-roster.json, got ${charCount}`);
  }
  const expectedTierTotal = EXPECTED_CHAR_COUNT * REQUIRED_TIERS.length;
  if (spriteCount !== expectedTierTotal) {
    errors.push(`[COUNT] expected ${expectedTierTotal} sprite variants, got ${spriteCount}`);
  }
  if (tierPortraitCount !== expectedTierTotal) {
    errors.push(`[COUNT] expected ${expectedTierTotal} tier portraits, got ${tierPortraitCount}`);
  }
  if (sheetCount !== expectedTierTotal) {
    errors.push(`[COUNT] expected ${expectedTierTotal} animated sheets, got ${sheetCount}`);
  }
}

// 2. Validate rig-manifest.json fallbackTexture entries
if (!fs.existsSync(RIG_PATH)) {
  errors.push('[MISSING] rig-manifest.json not found');
} else {
  const rig = JSON.parse(fs.readFileSync(RIG_PATH, 'utf8'));
  const rigEntries = Object.entries(rig.rigs ?? {});
  if (rigEntries.length === 0) {
    errors.push('[RIG] rig-manifest.json has no rigs defined');
  }
  for (const [slot, def] of rigEntries) {
    if (!def || typeof def !== 'object' || !def.fallbackTexture) {
      errors.push(`[RIG] rig[${slot}] is missing required fallbackTexture`);
    } else {
      checkPublicUrl(def.fallbackTexture, `rig[${slot}].fallbackTexture`);
    }
  }
}

// 3. Validate static local /assets/... or ./assets/... URLs in apps/web/index.html
if (fs.existsSync(INDEX_HTML_PATH)) {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const attrRe = /(?:src|href)=["'](\.?\/assets\/[^"'?#]+)["']/gi;
  let match;
  while ((match = attrRe.exec(html)) !== null) {
    const rawUrl = match[1];
    const normalized = rawUrl.startsWith('./') ? rawUrl.slice(1) : rawUrl;
    checkPublicUrl(normalized, `index.html(${rawUrl})`);
  }
}

// 4. Validate local links in assets-src/characters/README.md
let readmeLinks = 0;
if (fs.existsSync(README_PATH)) {
  const text = fs.readFileSync(README_PATH, 'utf8');
  const baseDir = path.dirname(README_PATH);
  const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = linkRe.exec(text)) !== null) {
    const target = m[1].trim();
    if (/^(https?:|mailto:|#)/i.test(target)) continue;
    readmeLinks++;
    const resolved = path.resolve(baseDir, target);
    if (!fs.existsSync(resolved)) {
      errors.push(`[README-LINK] broken link "${target}" -> ${path.relative(ROOT, resolved)}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`Asset check failed with ${errors.length} error(s):`);
  for (const err of errors) console.error('  -', err);
  process.exit(1);
}

console.log(
  `Asset check passed: ${charCount} characters, ${spriteCount} sprites, ${portraitCount} default + ${tierPortraitCount} tier portraits, ${sheetCount} animated sheets, ${readmeLinks} README links, 0 errors.`,
);

#!/usr/bin/env node
/**
 * Automated asset consistency checker for prism-danmaku:
 * 1. Validates pixel-roster.json (18 characters × 3 sprite tiers + 18 portraits, 0 missing/empty files).
 * 2. Validates rig-manifest.json fallbackTexture files exist in apps/web/public/.
 * 3. Validates all local relative links in assets-src/characters/README.md resolve on disk.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'apps', 'web', 'public');
const ROSTER_PATH = path.join(PUBLIC_DIR, 'assets', 'sprites', 'pixel-roster.json');
const RIG_PATH = path.join(PUBLIC_DIR, 'assets', 'sprites', 'rig-manifest.json');
const README_PATH = path.join(ROOT, 'assets-src', 'characters', 'README.md');

const errors = [];

function checkPublicUrl(url, label) {
  if (typeof url !== 'string' || !url.startsWith('/')) {
    errors.push(`[URL] ${label}: invalid public asset URL "${url}"`);
    return;
  }
  const full = path.join(PUBLIC_DIR, url.slice(1));
  if (!fs.existsSync(full)) {
    errors.push(`[MISSING] ${label}: ${path.relative(ROOT, full)}`);
    return;
  }
  const stat = fs.statSync(full);
  if (!stat.isFile() || stat.size === 0) {
    errors.push(`[EMPTY] ${label}: ${path.relative(ROOT, full)}`);
  }
}

// 1. Validate pixel-roster.json
let spriteCount = 0;
let portraitCount = 0;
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
    for (const tier of ['q', 'chibi', 'adult']) {
      checkPublicUrl(ch.variants?.[tier], `roster[${ch.id}].variants.${tier}`);
      spriteCount++;
    }
    checkPublicUrl(ch.portrait, `roster[${ch.id}].portrait`);
    portraitCount++;
    if (ch.portraits && typeof ch.portraits === 'object') {
      for (const [tier, url] of Object.entries(ch.portraits)) {
        checkPublicUrl(url, `roster[${ch.id}].portraits.${tier}`);
      }
    }
    if (ch.sheets && typeof ch.sheets === 'object') {
      for (const [tier, url] of Object.entries(ch.sheets)) {
        checkPublicUrl(url, `roster[${ch.id}].sheets.${tier}`);
        sheetCount++;
      }
    }
  }
  if (charCount !== 18) {
    errors.push(`[COUNT] expected 18 characters in pixel-roster.json, got ${charCount}`);
  }
}

// 2. Validate rig-manifest.json fallbackTexture entries
if (!fs.existsSync(RIG_PATH)) {
  errors.push('[MISSING] rig-manifest.json not found');
} else {
  const rig = JSON.parse(fs.readFileSync(RIG_PATH, 'utf8'));
  for (const [slot, def] of Object.entries(rig.rigs ?? {})) {
    if (def.fallbackTexture) {
      checkPublicUrl(def.fallbackTexture, `rig[${slot}].fallbackTexture`);
    }
  }
}

// 3. Validate local links in assets-src/characters/README.md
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
  `Asset check passed: ${charCount} characters, ${spriteCount} sprites, ${portraitCount} portraits, ${sheetCount} animated sheets, ${readmeLinks} README links, 0 errors.`,
);

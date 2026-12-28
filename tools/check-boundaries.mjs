#!/usr/bin/env node
/**
 * Automated architectural boundary checker:
 * 1. packages/core must NOT import any other @danmaku/* package and must NOT contain domain terms.
 * 2. packages/engine must NOT import @danmaku/content, @danmaku/render-webgl, or @danmaku/audio.
 * 3. packages/render-webgl and packages/audio must NOT import @danmaku/engine or @danmaku/content.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const errors = [];

function walkTs(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walkTs(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

const CORE_FORBIDDEN_WORDS = [
  'weapon', 'enemy', 'boss', 'prism', 'tesla', 'sakura', 'graze', 'synergy', 'overdrive', 'danmaku',
];

function checkPackage(pkgName, forbiddenImports, checkCoreWords = false) {
  const srcDir = path.join(ROOT, 'packages', pkgName, 'src');
  for (const file of walkTs(srcDir)) {
    const rel = path.relative(ROOT, file);
    const text = fs.readFileSync(file, 'utf8');

    for (const imp of forbiddenImports) {
      const re = new RegExp(`from\\s+['"]${imp.replace('/', '\\/')}`, 'g');
      if (re.test(text)) {
        errors.push(`[IMPORT] ${rel} must not import "${imp}"`);
      }
    }

    if (checkCoreWords) {
      const lower = text.toLowerCase();
      for (const word of CORE_FORBIDDEN_WORDS) {
        const re = new RegExp(`\\b${word}\\b`, 'g');
        if (re.test(lower)) {
          errors.push(`[DOMAIN-LEAK] ${rel} contains domain term "${word}"`);
        }
      }
    }
  }
}

checkPackage('core', ['@danmaku/engine', '@danmaku/content', '@danmaku/render-webgl', '@danmaku/audio'], true);
checkPackage('engine', ['@danmaku/content', '@danmaku/render-webgl', '@danmaku/audio']);
checkPackage('render-webgl', ['@danmaku/engine', '@danmaku/content', '@danmaku/audio']);
checkPackage('audio', ['@danmaku/engine', '@danmaku/content', '@danmaku/render-webgl']);

if (errors.length > 0) {
  console.error('Boundary violations detected:');
  for (const err of errors) console.error('  -', err);
  process.exit(1);
}
console.log('Boundary check passed: 0 violations.');

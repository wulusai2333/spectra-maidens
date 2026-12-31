#!/usr/bin/env node
/**
 * Automated architectural boundary checker (AST + package.json manifest + fail-closed):
 * 1. packages/core must NOT import any other @danmaku/* package and must NOT contain domain terms.
 * 2. packages/engine must NOT import @danmaku/content, @danmaku/render-webgl, or @danmaku/audio.
 * 3. packages/content must NOT import @danmaku/render-webgl or @danmaku/audio.
 * 4. packages/render-webgl and packages/audio must NOT import @danmaku/engine or @danmaku/content (or each other).
 *
 * Inspects static imports, side-effect imports, export-from, dynamic import(), require(),
 * type import() references, cross-package relative paths, and package.json dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseRootArg(argv) {
  const idx = argv.indexOf('--root');
  if (idx >= 0 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]);
  }
  return DEFAULT_ROOT;
}

const ROOT = parseRootArg(process.argv.slice(2));
const errors = [];

const PKG_DIR_TO_SCOPE = {
  core: '@danmaku/core',
  engine: '@danmaku/engine',
  content: '@danmaku/content',
  'render-webgl': '@danmaku/render-webgl',
  audio: '@danmaku/audio',
};

const CORE_FORBIDDEN_WORDS = [
  'weapon', 'enemy', 'boss', 'prism', 'tesla', 'sakura', 'graze', 'synergy', 'overdrive', 'danmaku',
];

function walkTs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walkTs(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') || entry.name.endsWith('.mts')) &&
      !entry.name.endsWith('.d.ts')
    ) {
      out.push(full);
    }
  }
  return out;
}

/** Extract all module specifiers from a TypeScript file via AST. */
function collectModuleSpecifiers(filePath, text) {
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  const specifiers = [];

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const arg0 = node.arguments[0];
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isDynamicImport || isRequire) && ts.isStringLiteralLike(arg0)) {
        specifiers.push(arg0.text);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return specifiers;
}

/** Map a module specifier (bare package name or relative path) to its target @danmaku/* package if any. */
function resolveDanmakuTarget(specifier, fromFile) {
  for (const scope of Object.values(PKG_DIR_TO_SCOPE)) {
    if (specifier === scope || specifier.startsWith(`${scope}/`)) {
      return scope;
    }
  }
  if (specifier.startsWith('.')) {
    const resolved = path.resolve(path.dirname(fromFile), specifier);
    const packagesRoot = path.join(ROOT, 'packages');
    const relToPackages = path.relative(packagesRoot, resolved);
    if (!relToPackages.startsWith('..') && !path.isAbsolute(relToPackages)) {
      const seg = relToPackages.split(path.sep)[0];
      if (seg && PKG_DIR_TO_SCOPE[seg]) {
        return PKG_DIR_TO_SCOPE[seg];
      }
    }
  }
  return null;
}

function checkPackageManifest(pkgName, forbiddenImports) {
  const pkgJsonPath = path.join(ROOT, 'packages', pkgName, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) {
    errors.push(`[MISSING] packages/${pkgName}/package.json not found`);
    return;
  }
  const rel = path.relative(ROOT, pkgJsonPath);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  } catch (err) {
    errors.push(`[MANIFEST] ${rel} failed to parse JSON: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  for (const sec of sections) {
    const deps = manifest[sec];
    if (!deps || typeof deps !== 'object') continue;
    for (const depName of Object.keys(deps)) {
      if (forbiddenImports.includes(depName)) {
        errors.push(`[MANIFEST] ${rel} (${sec}) must not depend on "${depName}"`);
      }
    }
  }
}

function checkPackage(pkgName, forbiddenImports, checkCoreWords = false) {
  checkPackageManifest(pkgName, forbiddenImports);

  const srcDir = path.join(ROOT, 'packages', pkgName, 'src');
  if (!fs.existsSync(srcDir)) {
    errors.push(`[MISSING] packages/${pkgName}/src directory not found`);
    return;
  }
  const files = walkTs(srcDir);
  if (files.length === 0) {
    errors.push(`[EMPTY] packages/${pkgName}/src contains no TypeScript source files`);
    return;
  }

  const forbiddenSet = new Set(forbiddenImports);
  const selfScope = PKG_DIR_TO_SCOPE[pkgName];

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const text = fs.readFileSync(file, 'utf8');
    const specifiers = collectModuleSpecifiers(file, text);

    for (const spec of specifiers) {
      const target = resolveDanmakuTarget(spec, file);
      if (target && target !== selfScope && forbiddenSet.has(target)) {
        errors.push(`[IMPORT] ${rel} must not import "${target}" (via "${spec}")`);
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
checkPackage('content', ['@danmaku/render-webgl', '@danmaku/audio']);
checkPackage('render-webgl', ['@danmaku/engine', '@danmaku/content', '@danmaku/audio']);
checkPackage('audio', ['@danmaku/engine', '@danmaku/content', '@danmaku/render-webgl']);

if (errors.length > 0) {
  console.error('Boundary violations detected:');
  for (const err of errors) console.error('  -', err);
  process.exit(1);
}
console.log('Boundary check passed: 0 violations.');

#!/usr/bin/env node
/**
 * Builds a zero-dependency ~8MB offline playable bundle for players who cannot
 * reach GitHub Pages or want to run locally without Node.js / Python.
 *
 * Output (ignored by git):
 *   release/spectra-maidens-offline/
 *   release/spectra-maidens-offline.zip
 *
 * Usage:
 *   pnpm build && pnpm pack:offline
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT, 'apps', 'web', 'dist');
const RELEASE_DIR = path.join(ROOT, 'release');
const BUNDLE_DIR = path.join(RELEASE_DIR, 'spectra-maidens-offline');
const WWW_DIR = path.join(BUNDLE_DIR, 'www');
const ZIP_PATH = path.join(RELEASE_DIR, 'spectra-maidens-offline.zip');

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.error('Missing apps/web/dist/index.html — please run `pnpm build` first.');
  process.exit(1);
}

fs.rmSync(BUNDLE_DIR, { recursive: true, force: true });
fs.mkdirSync(WWW_DIR, { recursive: true });

function copyDir(src, dst) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === 'CNAME') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

copyDir(DIST_DIR, WWW_DIR);

// Verify packaged bundle integrity: every local script/link asset in index.html + core runtime manifests must exist and be non-empty.
function verifyOfflineWww(wwwRoot) {
  const indexPath = path.join(wwwRoot, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  const refErrors = [];
  let checkedRefs = 0;
  const tagRefRe = /<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = tagRefRe.exec(html)) !== null) {
    const rawRef = m[1].trim();
    if (/^(https?:|data:|mailto:|#|\/\/)/i.test(rawRef)) continue;
    const cleanRef = rawRef.split(/[?#]/)[0].replace(/^\.\//, '').replace(/^\//, '');
    if (!cleanRef) continue;
    checkedRefs++;
    const full = path.join(wwwRoot, cleanRef);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile() || fs.statSync(full).size === 0) {
      refErrors.push(`Missing or empty HTML entry asset: ${rawRef}`);
    }
  }
  if (checkedRefs === 0) {
    refErrors.push('index.html contains no local script/link bundle references');
  }

  const requiredFiles = [
    'assets/sprites/pixel-roster.json',
    'assets/sprites/rig-manifest.json',
  ];
  for (const rel of requiredFiles) {
    const full = path.join(wwwRoot, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile() || fs.statSync(full).size === 0) {
      refErrors.push(`Missing or empty required runtime manifest: ${rel}`);
    }
  }

  if (refErrors.length > 0) {
    console.error('Offline bundle verification failed:');
    for (const err of refErrors) console.error('  -', err);
    process.exit(1);
  }
}

verifyOfflineWww(WWW_DIR);

// 1. Windows zero-dependency double-click launcher (.bat -> PowerShell HttpListener)
const batContent = `@echo off
chcp 65001 >nul
title 幻想棱镜 · Spectra Maidens 本地离线启动器
echo ============================================================
echo   幻想棱镜 · Spectra Maidens（绿色免安装离线版）
echo   无需安装 Node / Python，正在启动本地网页服务...
echo   游戏期间请勿关闭此窗口；游玩结束后直接关闭窗口即可退出。
echo ============================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
pause
`;

// 2. Native Windows PowerShell 5.1+ static HTTP server (UTF-8 with BOM for safe Chinese paths)
const ps1Content = `\uFEFF$ErrorActionPreference = 'Stop'
$wwwRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'www'))
if (-not (Test-Path (Join-Path $wwwRoot 'index.html'))) {
  Write-Host '[错误] 未找到 www\\index.html，请确认已完整解压压缩包！' -ForegroundColor Red
  exit 1
}

$listener = $null
$port = 8765
for ($p = 8765; $p -le 8799; $p++) {
  $candidate = New-Object System.Net.HttpListener
  $candidate.Prefixes.Add("http://127.0.0.1:$p/")
  try {
    $candidate.Start()
    $listener = $candidate
    $port = $p
    break
  } catch {
    try { $candidate.Close() } catch {}
  }
}

if ($null -eq $listener) {
  Write-Host '[错误] 端口 8765-8799 均被占用，请关闭占用程序后重试。' -ForegroundColor Red
  exit 1
}

$url = "http://127.0.0.1:$port/"
Write-Host "本地服务已就绪：$url" -ForegroundColor Green
Write-Host "正在为你打开默认浏览器……（若未自动弹出，请手动复制上方地址到浏览器打开）" -ForegroundColor Cyan
Start-Process $url

$mimeMap = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.mjs'  = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.png'  = 'image/png'
  '.webp' = 'image/webp'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.txt'  = 'text/plain; charset=utf-8'
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $rawPath = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
      if ([string]::IsNullOrWhiteSpace($rawPath) -or $rawPath -eq '/') {
        $relPath = 'index.html'
      } else {
        $relPath = $rawPath.TrimStart('/') -replace '/', '\\'
      }
      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $wwwRoot $relPath))
      if (-not $fullPath.StartsWith($wwwRoot, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $fullPath -PathType Leaf)) {
        $res.StatusCode = 404
        $bytes = [System.Text.Encoding]::UTF8.GetBytes('404 Not Found')
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
        $res.ContentType = if ($mimeMap.ContainsKey($ext)) { $mimeMap[$ext] } else { 'application/octet-stream' }
        $res.Headers['Cache-Control'] = 'no-cache'
        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      }
    } catch {
      try { $res.StatusCode = 500 } catch {}
    } finally {
      try { $res.OutputStream.Close() } catch {}
    }
  }
} finally {
  try { $listener.Stop(); $listener.Close() } catch {}
}
`;

// 3. macOS / Linux lightweight launcher
const shContent = `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/www"
PORT=8765
echo "幻想棱镜 · Spectra Maidens 本地离线服务: http://127.0.0.1:\${PORT}/"
(sleep 1 && (open "http://127.0.0.1:\${PORT}/" 2>/dev/null || xdg-open "http://127.0.0.1:\${PORT}/" 2>/dev/null || true)) &
exec python3 -m http.server "\${PORT}" --bind 127.0.0.1
`;

// 4. Plain-text user guide & license notice
const readmeTxt = `============================================================
  幻想棱镜 · Spectra Maidens（绿色免安装离线版）
============================================================

在线游玩地址：https://danmaku.wulusai.net/
GitHub 开源仓库：https://github.com/wulusai2333/spectra-maidens

【Windows 游玩方式（无需安装任何环境）】
1. 请先将压缩包完整解压到任意文件夹（不要在压缩软件里直接运行）；
2. 双击「双击开玩.bat」，系统会自动启动本地网页服务并弹出默认浏览器；
3. 游玩期间请保留弹出的黑色窗口，玩完直接关掉即可。
（注：由于浏览器安全策略禁止 file:// 直接读取模块脚本，请勿直接双击 www\\index.html。）

【macOS / Linux 游玩方式】
在终端运行：bash macOS_Linux_启动.sh

【特色小贴士】
- 大厅或右侧 HUD 可随时点击「🤖 斗蛐蛐 / AI 观战」，开启超级 AI 全自动微操观战！
- 按住 Shift 可进入低速精准移动并显示同心判定红点；Space / X 释放秘仪超载或东方 Bomb（含 10 帧决死）。

【开源与非商用版权声明】
- 游戏代码遵循 AGPL-3.0-only 开源协议。
- 全部角色像素精灵、动画表与立绘美术资产统一遵循非商用协议 CC BY-NC-SA 4.0
  （角色形象原型主要致谢 ZipZipPipe 及社区同人设定，仅限非商业学习与交流游玩）。
`;

fs.writeFileSync(path.join(BUNDLE_DIR, '双击开玩.bat'), batContent.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(BUNDLE_DIR, 'server.ps1'), ps1Content.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(BUNDLE_DIR, 'macOS_Linux_启动.sh'), shContent, { encoding: 'utf8', mode: 0o755 });
fs.writeFileSync(path.join(BUNDLE_DIR, '游玩说明.txt'), readmeTxt.replace(/\n/g, '\r\n'), 'utf8');

// Create zip archive (uses .NET ZipFile on Windows to avoid Write-Progress console bugs)
if (fs.existsSync(ZIP_PATH)) fs.rmSync(ZIP_PATH, { force: true });
if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${BUNDLE_DIR}', '${ZIP_PATH}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
    ],
    { stdio: 'inherit' },
  );
} else {
  execFileSync('zip', ['-rq', ZIP_PATH, '.'], { cwd: BUNDLE_DIR, stdio: 'inherit' });
}

const zipMB = (fs.statSync(ZIP_PATH).size / (1024 * 1024)).toFixed(2);
console.log(`Offline bundle created:`);
console.log(`  Folder: ${path.relative(ROOT, BUNDLE_DIR)}`);
console.log(`  Zip:    ${path.relative(ROOT, ZIP_PATH)} (${zipMB} MB)`);

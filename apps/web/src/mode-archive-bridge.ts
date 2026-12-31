import { formatBigNum } from '@danmaku/core';
import {
  ALL_TOUHOU_SPELLS,
  ALL_TOUHOU_SPELLS_WITH_EXTRA,
  EXTRA_TOUHOU_SPELLS,
  TOUHOU_DIFFICULTIES,
  type GameMode,
  type GameSaveState,
  type GameWorld,
  type HudTelemetry,
  type SuperAutoPilot,
  type TouhouDifficulty,
} from '@danmaku/engine';
import type { buildDefaultCatalog } from '@danmaku/content';
import type { PixelRosterTier, WebGLDanmakuRenderer } from '@danmaku/render-webgl';
import type { ArcadeAudioEngine } from '@danmaku/audio';
import type { InputController } from './input';
import type { FloatingTextOverlay } from './floating-text';
import {
  applyAtomicTransferImport,
  exportTransferCode,
  hasClearedMainTouhouRecord,
  importTransferCode,
  INCREMENTAL_AUTO_SAVE_MS,
  recordIncrementalClearEntry,
  recordTouhouClearEntry,
  recordTouhouProgress,
  RunSaveManager,
  saveArchiveWithResult,
  TOUHOU_BADGE_1CC,
  TOUHOU_BADGE_EX,
  TOUHOU_BADGE_FS,
  TOUHOU_DIFFICULTY_KEYS,
  toTouhouDiffShort,
  type loadArchive,
} from './archive';
import {
  cssColor,
  escapeHtml,
  IS_DEV_BUILD,
  loadDevUnlockFlag,
  saveDevUnlockFlag,
  savePrefs,
  type UserPrefs,
} from './prefs';
import type { UtilTab } from './settings-controller';

export interface ModeArchiveBridgeDeps {
  catalog: ReturnType<typeof buildDefaultCatalog>;
  world: GameWorld;
  autoPilot: SuperAutoPilot;
  renderer: WebGLDanmakuRenderer;
  floatText: FloatingTextOverlay;
  audio: ArcadeAudioEngine;
  input: InputController;
  prefs: UserPrefs;
  archive: ReturnType<typeof loadArchive>;
  isAutoPilotEnabled: () => boolean;
  applyAutoPilotUi: () => void;
  syncPauseLabels: (paused: boolean) => void;
  openUtilityTab: (tab: UtilTab) => void;
  applyPlayerSelection: (
    charId: string,
    tier: PixelRosterTier,
    persist?: boolean,
    syncGallerySelection?: boolean,
  ) => void;
  resolveCharName: (id: string) => string;
  resetHudTransientKeys: (opts?: { resetBombCutin?: boolean }) => void;
  syncDynamicPanels: (tel: HudTelemetry) => void;
  updateHud: (tel: HudTelemetry) => void;
}

export interface ModeArchiveBridge {
  isDevUnlockActive: () => boolean;
  isTouhouRunUsedAi: () => boolean;
  markTouhouRunUsedAi: () => void;
  isExtraUnlocked: () => boolean;
  loadSavedRun: () => GameSaveState | null;
  flushArchiveIfDirty: () => void;
  recordCurrentIncrementalClear: (tel: HudTelemetry) => void;
  persistArcadeIfNeeded: (reason: string, updateBackup?: boolean) => void;
  scheduleIdleIncrementalSave: () => void;
  refreshContinueButton: () => void;
  openTitleHub: () => void;
  switchMode: (
    mode: GameMode,
    opts?: { savedState?: GameSaveState | null; touhouDifficulty?: TouhouDifficulty },
  ) => void;
  syncDevReleaseUi: () => void;
  launchTouhouExtra: () => void;
  launchSpellPractice: (spellId: string) => void;
  syncTouhouArchive: (tel: HudTelemetry) => void;
  renderArchiveTab: (tel: HudTelemetry) => void;
  onHudTick: (now: number, hudTel: HudTelemetry) => void;
  flushOnExit: () => void;
  markIncrementalRestart: () => void;
}

export function createModeArchiveBridge(deps: ModeArchiveBridgeDeps): ModeArchiveBridge {
  const { catalog, world, autoPilot, renderer, floatText, audio, input, prefs, archive } = deps;

  const runSaveMgr = new RunSaveManager();

  const startOverlay = document.getElementById('start-overlay')!;
  const btnStartContinue = document.getElementById('start-continue')!;
  const lblSaveStatus = document.getElementById('lbl-save-status')!;
  const storageAlertToast = document.getElementById('storage-alert-toast');
  const utilityModal = document.getElementById('utility-modal')!;
  const evolutionModal = document.getElementById('evolution-modal')!;
  const touhouResultModal = document.getElementById('touhou-result-modal')!;
  const touhouDialogueEl = document.getElementById('touhou-dialogue')!;
  const touhouSpellResultEl = document.getElementById('touhou-spell-result')!;
  const touhouPanel = document.getElementById('touhou-panel')!;

  const startBadgeEl = document.getElementById('start-badge')!;
  const devModePillEl = document.getElementById('dev-mode-pill')!;
  const btnStartTouhouExtra = document.getElementById('start-touhou-extra') as HTMLButtonElement;
  const btnLabLaunchExtra = document.getElementById('btn-lab-launch-extra') as HTMLButtonElement;
  const btnLabDevToggle = document.getElementById('btn-lab-dev-toggle') as HTMLButtonElement;
  const lblLabSpell = document.getElementById('lbl-lab-spell')!;
  const lblSpellBookHint = document.getElementById('lbl-spell-book-hint')!;
  const selLabSpell = document.getElementById('sel-lab-spell') as HTMLSelectElement;

  const btnModeSandbox = document.getElementById('btn-mode-sandbox')!;
  const btnModeArcade = document.getElementById('btn-mode-arcade')!;
  const sandboxLevelRow = document.getElementById('sandbox-level-row')!;
  const sandboxHpRow = document.getElementById('sandbox-hp-row')!;
  const arcadePresetRow = document.getElementById('arcade-preset-row')!;
  const btnAutoOd = document.getElementById('btn-auto-od')!;

  const statMaxDepth = document.getElementById('stat-max-depth')!;
  const statMaxGraze = document.getElementById('stat-max-graze')!;
  const statTotalKills = document.getElementById('stat-total-kills')!;
  const milestoneWallEl = document.getElementById('milestone-wall')!;
  const weaponDpsListEl = document.getElementById('weapon-dps-list')!;
  const touhouRecordGridEl = document.getElementById('touhou-record-grid')!;
  const touhouTopListEl = document.getElementById('touhou-top-list')!;
  const incrementalTopListEl = document.getElementById('incremental-top-list')!;
  const spellArchiveGridEl = document.getElementById('spell-archive-grid')!;
  const lblSpellBookCount = document.getElementById('lbl-spell-book-count')!;

  let lastAutoSaveMs = performance.now();
  let lastSavedDepth = 1;
  let lastSavedKills = 0;
  let arcadeSessionActive = false;
  let archiveDirty = false;
  let runDirty = false;
  let lastDirtyRetryMs = 0;
  let storageToastHideTimer: number | null = null;
  let lastTouhouPhase = '';
  let lastTouhouClearRecordKey = '';
  let idleSaveHandle: number | null = null;
  let incrementalRunStartMs = Date.now();
  let incrementalRunUsedAi = false;
  let touhouRunUsedAi = false;
  let devUnlockActive = loadDevUnlockFlag();
  let secretBadgeClicks = 0;

  let lastSpellArchiveRenderKey = '';
  let lastTouhouRecordHtml = '';
  let lastTouhouTopHtml = '';
  let lastIncTopHtml = '';
  let lastWeaponDpsHtml = '';

  function loadSavedRun(): GameSaveState | null {
    return runSaveMgr.loadRun();
  }

  function formatStorageFailureText(
    reason?: 'tab_conflict' | 'storage_unavailable' | 'quota_exceeded' | 'storage_error',
  ): string {
    if (reason === 'tab_conflict') return '⚠ 其他标签页有更新进度，已暂停覆盖';
    if (reason === 'quota_exceeded') return '⚠ 本地存储空间不足，进度仅保留在内存中';
    if (reason === 'storage_unavailable') return '⚠ 浏览器禁用了本地存储，进度仅保留在内存中';
    return '⚠ 本地存档写入失败，进度仅保留在内存中';
  }

  function showStorageFailureAlert(msg: string): void {
    lblSaveStatus.textContent = msg;
    if (!storageAlertToast) return;
    storageAlertToast.textContent = `${msg}（点击关闭）`;
    storageAlertToast.classList.remove('hidden');
    if (storageToastHideTimer !== null) {
      window.clearTimeout(storageToastHideTimer);
    }
    storageToastHideTimer = window.setTimeout(() => {
      storageToastHideTimer = null;
      storageAlertToast.classList.add('hidden');
    }, 8000);
  }

  function clearStorageFailureAlertIfClean(): void {
    if (archiveDirty || runDirty || !storageAlertToast) return;
    if (storageToastHideTimer !== null) {
      window.clearTimeout(storageToastHideTimer);
      storageToastHideTimer = null;
    }
    storageAlertToast.classList.add('hidden');
  }

  storageAlertToast?.addEventListener('click', () => {
    if (storageToastHideTimer !== null) {
      window.clearTimeout(storageToastHideTimer);
      storageToastHideTimer = null;
    }
    storageAlertToast.classList.add('hidden');
  });

  function flushArchiveIfDirty(): boolean {
    if (!archiveDirty) return true;
    const res = saveArchiveWithResult(archive);
    if (res.ok) {
      archiveDirty = false;
      clearStorageFailureAlertIfClean();
      return true;
    }
    showStorageFailureAlert(formatStorageFailureText(res.reason));
    return false;
  }

  function recordCurrentIncrementalClear(tel: HudTelemetry): void {
    if (world.mode !== 'arcade' || tel.depth < 1) return;
    const topWeapons = tel.weaponStats
      .filter((w) => w.shareFrac > 0)
      .slice(0, 2)
      .map((w) => w.id);
    const evoTotal =
      tel.buffs.damageStacks +
      tel.buffs.fireRateStacks +
      tel.buffs.grazeOverdriveStacks +
      tel.buffs.beamSplitStacks;
    const durSec = Math.max(1, Math.round((Date.now() - incrementalRunStartMs) / 1000));
    if (
      recordIncrementalClearEntry(archive, {
        depth: tel.depth,
        char: tel.playerCharacterId,
        gp: [world.gp.m, world.gp.e],
        mvpW: topWeapons,
        asc: tel.ascendedWeaponsEquipped,
        evo: evoTotal,
        kills: tel.kills,
        graze: tel.grazeCount,
        dur: durSec,
        auto: incrementalRunUsedAi || deps.isAutoPilotEnabled() ? 1 : 0,
        ts: Math.floor(Date.now() / 1000),
      })
    ) {
      archiveDirty = true;
      flushArchiveIfDirty();
    }
  }

  function persistArcadeIfNeeded(reason: string, updateBackup = false): void {
    if (world.mode !== 'arcade' || !arcadeSessionActive) return;
    const res = runSaveMgr.saveRun(world.exportSaveState(), { updateBackup });
    if (res.ok) {
      runDirty = false;
      lastAutoSaveMs = performance.now();
      lastSavedDepth = world.depth;
      lastSavedKills = world.totalKills;
      lblSaveStatus.textContent = `已存档 (${reason} · 第${world.depth}层)`;
      clearStorageFailureAlertIfClean();
      refreshContinueButton();
    } else {
      runDirty = true;
      showStorageFailureAlert(formatStorageFailureText(res.reason));
    }
  }

  function scheduleIdleIncrementalSave(): void {
    if (idleSaveHandle !== null) return;
    const flush = () => {
      idleSaveHandle = null;
      if (world.mode !== 'arcade' || !arcadeSessionActive || world.paused) return;
      if (!runDirty && world.depth === lastSavedDepth && world.totalKills === lastSavedKills) return;
      persistArcadeIfNeeded(runDirty ? '重试' : '定时', false);
    };
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    idleSaveHandle = typeof ric === 'function' ? ric(flush, { timeout: 2000 }) : window.setTimeout(flush, 0);
  }

  function refreshContinueButton(): void {
    const existing = loadSavedRun();
    if (existing) {
      btnStartContinue.textContent = `继续无尽存档（第 ${existing.depth} 层 · Lv.${existing.level}）`;
      btnStartContinue.classList.remove('hidden');
    } else {
      btnStartContinue.classList.add('hidden');
    }
  }

  function openTitleHub(): void {
    persistArcadeIfNeeded('回大厅');
    arcadeSessionActive = false;
    flushArchiveIfDirty();
    input.clearAll();
    utilityModal.classList.add('hidden');
    touhouResultModal.classList.add('hidden');
    evolutionModal.classList.add('hidden');
    world.paused = false;
    refreshContinueButton();
    startOverlay.classList.remove('hidden');
    deps.applyAutoPilotUi();
  }

  function switchMode(
    mode: GameMode,
    opts: { savedState?: GameSaveState | null; touhouDifficulty?: TouhouDifficulty } = {},
  ): void {
    if (mode === 'sandbox' && !devUnlockActive) {
      openTitleHub();
      return;
    }
    if (world.mode === 'arcade' && mode !== 'arcade') {
      persistArcadeIfNeeded('切模式');
    }
    arcadeSessionActive = false;
    flushArchiveIfDirty();
    audio.unlock();
    autoPilot.reset();
    renderer.clearVfx();
    floatText.clear();
    deps.resetHudTransientKeys();
    lastTouhouPhase = '';
    lastTouhouClearRecordKey = '';
    touhouResultModal.classList.add('hidden');
    touhouDialogueEl.classList.add('hidden');
    touhouSpellResultEl.classList.add('hidden');

    const apOn = deps.isAutoPilotEnabled();
    if (mode === 'arcade' && opts.savedState) {
      world.importSaveState(opts.savedState);
      if (opts.savedState.playerCharacterId && opts.savedState.playerCharacterId !== prefs.playerCharId) {
        deps.applyPlayerSelection(opts.savedState.playerCharacterId, prefs.playerTier, true);
      }
      arcadeSessionActive = true;
      lastSavedDepth = world.depth;
      lastSavedKills = world.totalKills;
      incrementalRunStartMs = Date.now();
      incrementalRunUsedAi = apOn;
    } else if (mode === 'touhou') {
      const diff = opts.touhouDifficulty ?? prefs.touhouDifficulty;
      prefs.touhouDifficulty = diff;
      savePrefs(prefs);
      world.setPlayerCharacter(prefs.playerCharId);
      world.reset('touhou', diff);
      touhouRunUsedAi = apOn;
    } else {
      world.setPlayerCharacter(prefs.playerCharId);
      world.reset(mode);
      if (mode === 'arcade') arcadeSessionActive = true;
      lastSavedDepth = 1;
      lastSavedKills = 0;
      incrementalRunStartMs = Date.now();
      incrementalRunUsedAi = apOn;
    }

    document.body.dataset.mode = mode;
    world.setAutoEvolutionMode(prefs.autoEvolutionMode);
    world.setBuffStrategy(prefs.buffStrategy);
    world.paused = false;
    deps.syncPauseLabels(false);
    btnModeSandbox.classList.toggle('active', mode === 'sandbox');
    btnModeArcade.classList.toggle('active', mode === 'arcade');
    sandboxLevelRow.classList.toggle('hidden', mode !== 'sandbox');
    sandboxHpRow.classList.toggle('hidden', mode !== 'sandbox');
    arcadePresetRow.classList.toggle('hidden', mode !== 'arcade');
    touhouPanel.classList.toggle('hidden', mode !== 'touhou');

    document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === world.autoPlayPreset);
    });
    document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.labsim === world.labRuleSim);
    });
    btnAutoOd.textContent = `自动秘仪: ${world.autoOverdrive ? '开' : '关'}`;
    btnAutoOd.classList.toggle('active', world.autoOverdrive);
    deps.syncDynamicPanels(world.getHudTelemetry());
  }

  function hasClearedMainTouhou(): boolean {
    return hasClearedMainTouhouRecord(archive);
  }

  function isExtraUnlocked(): boolean {
    return devUnlockActive || hasClearedMainTouhou();
  }

  function populateLabSpellSelect(): void {
    const unlocked = isExtraUnlocked();
    const prevVal = selLabSpell.value;
    selLabSpell.innerHTML = '';
    for (const sp of ALL_TOUHOU_SPELLS) {
      const opt = document.createElement('option');
      opt.value = sp.spellId;
      opt.textContent = `Stage ${sp.stageNumber} · ${sp.bossDisplayName.split('·')[0]?.trim()} · ${sp.spellName}`;
      selLabSpell.append(opt);
    }
    if (unlocked) {
      for (const sp of EXTRA_TOUHOU_SPELLS) {
        const opt = document.createElement('option');
        opt.value = sp.spellId;
        const roleTag = sp.isMidbossPhase ? 'EX中Boss' : 'EX终主';
        opt.textContent = `[${roleTag}] ${sp.bossDisplayName.split('·')[0]?.trim()} · ${sp.spellName}`;
        selLabSpell.append(opt);
      }
    }
    if (prevVal && Array.from(selLabSpell.options).some((o) => o.value === prevVal)) {
      selLabSpell.value = prevVal;
    }
    lblLabSpell.textContent = unlocked
      ? `东方符卡单练（18主面 + ${EXTRA_TOUHOU_SPELLS.length}隐藏Extra 全解锁）`
      : '东方符卡单练（18主面 · 通关6面或开启DEV开关解锁Extra）';
  }

  function syncDevReleaseUi(): void {
    const unlocked = isExtraUnlocked();
    document.body.dataset.releaseLocked = devUnlockActive ? '0' : '1';
    devModePillEl.textContent = devUnlockActive
      ? IS_DEV_BUILD
        ? 'DEV · 全内容可测'
        : '🔓 隐藏开关已开'
      : IS_DEV_BUILD
        ? '发布版预览 · 锁定'
        : '发布版';
    devModePillEl.style.opacity = !IS_DEV_BUILD && !devUnlockActive ? '0.45' : '1';
    btnStartTouhouExtra.textContent = unlocked
      ? '★ Extra 7面 · 降智龙 & 糖包'
      : '🔒 Extra 7面（通关任意难度解锁）';
    btnStartTouhouExtra.disabled = !unlocked;
    btnStartTouhouExtra.style.opacity = unlocked ? '1' : '0.52';
    btnLabLaunchExtra.textContent = unlocked ? '★ 直通 Extra 7 面' : '🔒 需通关或开DEV';
    btnLabLaunchExtra.disabled = !unlocked;
    btnLabDevToggle.textContent = devUnlockActive ? 'DEV 全解锁: 开' : '发布版锁定: 开';
    btnLabDevToggle.classList.toggle('active', devUnlockActive);
    btnLabDevToggle.classList.toggle('hidden', !IS_DEV_BUILD && !devUnlockActive);
    lblSpellBookHint.textContent = devUnlockActive ? ' · 点击可直达实验室单练' : ' · 无伤收符收集图鉴';
    populateLabSpellSelect();

    if (!devUnlockActive) {
      if (!document.getElementById('utab-lab')!.classList.contains('hidden')) {
        deps.openUtilityTab('stats');
      }
      if (world.mode === 'sandbox') {
        arcadeSessionActive = false;
        world.reset('arcade');
        world.paused = true;
        document.body.dataset.mode = 'arcade';
        startOverlay.classList.remove('hidden');
        deps.updateHud(world.getHudTelemetry());
      }
    }
  }

  function launchTouhouExtra(): void {
    if (!isExtraUnlocked()) return;
    audio.unlock();
    if (world.mode === 'arcade') persistArcadeIfNeeded('进入Extra');
    arcadeSessionActive = false;
    flushArchiveIfDirty();
    startOverlay.classList.add('hidden');
    utilityModal.classList.add('hidden');
    touhouResultModal.classList.add('hidden');
    renderer.clearVfx();
    floatText.clear();
    document.body.dataset.mode = 'touhou';
    world.startTouhouExtraStage(prefs.touhouDifficulty);
    touhouRunUsedAi = deps.isAutoPilotEnabled();
    deps.resetHudTransientKeys({ resetBombCutin: true });
    lastTouhouPhase = '';
    lastTouhouClearRecordKey = '';
    btnModeSandbox.classList.remove('active');
    btnModeArcade.classList.remove('active');
    sandboxLevelRow.classList.add('hidden');
    sandboxHpRow.classList.add('hidden');
    arcadePresetRow.classList.add('hidden');
    touhouPanel.classList.remove('hidden');
    deps.updateHud(world.getHudTelemetry());
  }

  function launchSpellPractice(spellId: string): void {
    if (!devUnlockActive) return;
    audio.unlock();
    if (world.mode === 'arcade') persistArcadeIfNeeded('单练');
    arcadeSessionActive = false;
    flushArchiveIfDirty();
    startOverlay.classList.add('hidden');
    utilityModal.classList.add('hidden');
    touhouResultModal.classList.add('hidden');
    renderer.clearVfx();
    floatText.clear();
    document.body.dataset.mode = 'sandbox';
    world.startSpellPractice(spellId, prefs.touhouDifficulty);
    deps.resetHudTransientKeys();
    document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.labsim === 'touhou');
    });
    deps.updateHud(world.getHudTelemetry());
  }

  function syncTouhouArchive(tel: HudTelemetry): void {
    const th = tel.touhou;
    if (!th || tel.mode !== 'touhou' || th.practiceSpellId !== null) return;
    if (deps.isAutoPilotEnabled() && startOverlay.classList.contains('hidden')) {
      touhouRunUsedAi = true;
    }
    const events = world.drainTouhouArchiveEvents();
    const res = recordTouhouProgress(archive, {
      difficulty: th.difficulty,
      isExtra: th.isExtra,
      score: th.score,
      stagePhase: th.stagePhase,
      continued: th.continued,
      usedAi: touhouRunUsedAi,
      seenSpells: events.seen,
      capturedSpells: events.captured,
    });
    if (res.newlyUnlockedMainClear) {
      syncDevReleaseUi();
    }
    if (res.dirty) archiveDirty = true;

    const phaseChanged = th.stagePhase !== lastTouhouPhase;
    lastTouhouPhase = th.stagePhase;
    if (th.stagePhase === 'victory') {
      const clearKey = `${th.difficulty}:${th.isExtra ? 1 : 0}:${th.score}:${th.continueCount}:${touhouRunUsedAi ? 1 : 0}`;
      if (clearKey !== lastTouhouClearRecordKey) {
        lastTouhouClearRecordKey = clearKey;
        let flags = 0;
        if (!th.continued) flags |= TOUHOU_BADGE_1CC;
        if (th.spellsSeenRun > 0 && th.spellsCapturedRun >= th.spellsSeenRun) flags |= TOUHOU_BADGE_FS;
        if (th.isExtra) flags |= TOUHOU_BADGE_EX;
        if (
          recordTouhouClearEntry(
            archive,
            {
              score: th.score,
              char: tel.playerCharacterId,
              diff: toTouhouDiffShort(th.difficulty, th.isExtra),
              stage: 'ALL',
              flags,
              cont: th.continueCount,
              spell: [th.spellsCapturedRun, th.spellsSeenRun],
              graze: tel.grazeCount,
              lives: th.spareLives,
              bombs: th.bombs,
              ts: Math.floor(Date.now() / 1000),
            },
            touhouRunUsedAi,
          )
        ) {
          archiveDirty = true;
        }
      }
    }
    if (
      phaseChanged &&
      (th.stagePhase === 'stage_clear' || th.stagePhase === 'victory' || th.stagePhase === 'game_over')
    ) {
      flushArchiveIfDirty();
    }
  }

  function renderArchiveTab(tel: HudTelemetry): void {
    statMaxDepth.textContent = String(tel.career.maxDepthReached);
    statMaxGraze.textContent = String(tel.career.maxGrazeCount);
    statTotalKills.textContent = String(tel.career.totalKillsAllTime);

    const highestMs = Math.max(200, Math.ceil(tel.career.maxDepthReached / 50) * 50);
    const badgeTiers: number[] = [];
    for (let m = 50; m <= Math.min(400, highestMs); m += 50) badgeTiers.push(m);
    milestoneWallEl.innerHTML = badgeTiers
      .map((m) => {
        const ok = tel.career.milestonesCleared.includes(m) || tel.career.maxDepthReached > m;
        return `<span class="ms-badge ${ok ? 'cleared' : ''}">${ok ? '✦ ' : ''}${m}层里程碑</span>`;
      })
      .join('');

    const renderRecordCard = (
      title: string,
      rec: (typeof archive.touhouRecords)[TouhouDifficulty],
      isExtraCard = false,
    ): string => {
      const manualBadge = rec.oneCC ? '★ 1CC' : rec.cleared ? '✓ 通关' : '未通关';
      const aiBadge = rec.aiOneCC ? '🤖 AI 1CC' : rec.aiCleared ? '🤖 通关' : '未通关';
      const manualHit = rec.cleared || rec.oneCC;
      const aiHit = rec.aiCleared || rec.aiOneCC;
      const cardCls = manualHit ? 'cleared' : aiHit ? 'ai-only' : '';
      return `
        <div class="th-rec-card ${cardCls} ${isExtraCard ? 'is-extra' : ''}">
          <div class="th-rec-head"><span>${title}</span></div>
          <div class="th-rec-row manual ${manualHit ? 'hit' : ''}">
            <div class="th-rec-row-top">
              <span class="rec-tag manual">🎮 手动</span>
              <span class="${manualHit ? 'gold' : 'muted'}">${manualBadge}</span>
            </div>
            <span class="th-rec-score ${rec.hiScore > 0 ? 'gold' : 'muted'}">${rec.hiScore.toLocaleString()}</span>
          </div>
          <div class="th-rec-row ai ${aiHit ? 'hit' : ''}">
            <div class="th-rec-row-top">
              <span class="rec-tag ai">🤖 AI</span>
              <span class="${aiHit ? 'cyan' : 'muted'}">${aiBadge}</span>
            </div>
            <span class="th-rec-score ${rec.aiHiScore > 0 ? 'cyan' : 'muted'}">${rec.aiHiScore.toLocaleString()}</span>
          </div>
        </div>
      `;
    };
    const nextTouhouRecordHtml = [
      ...TOUHOU_DIFFICULTY_KEYS.map((d) => renderRecordCard(TOUHOU_DIFFICULTIES[d].label, archive.touhouRecords[d], false)),
      renderRecordCard('★ Extra 7面', archive.touhouExtraRecord, true),
    ].join('');
    if (nextTouhouRecordHtml !== lastTouhouRecordHtml) {
      lastTouhouRecordHtml = nextTouhouRecordHtml;
      touhouRecordGridEl.innerHTML = nextTouhouRecordHtml;
    }

    const resolveWeaponShort = (id: string): string => {
      const idx = catalog.weaponById.get(id);
      return idx !== undefined ? (catalog.weapons[idx]?.shortName ?? id) : id;
    };
    const fmtShortDate = (tsSec: number): string => {
      const d = new Date(tsSec * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const renderTouhouTopRow = (
      r: (typeof archive.touhouManualTop)[number],
      rankLabel: string,
      isAi: boolean,
    ): string => {
      const badges: string[] = [];
      if (r.flags & TOUHOU_BADGE_1CC) badges.push('<span class="hof-badge">1CC</span>');
      if (r.flags & TOUHOU_BADGE_FS) badges.push('<span class="hof-badge">FS</span>');
      if (r.flags & TOUHOU_BADGE_EX) badges.push('<span class="hof-badge cyan">EX</span>');
      return `
        <div class="hof-row ${isAi ? 'is-ai' : ''}">
          <div class="hof-main">
            <span class="hof-rank">${rankLabel}</span>
            <span class="hof-score ${isAi ? 'cyan' : 'gold'}">${r.score.toLocaleString()}</span>
            <span>${escapeHtml(deps.resolveCharName(r.char))} · ${escapeHtml(r.diff)}</span>
            ${badges.join('')}
          </div>
          <span class="hof-meta">符卡 ${r.spell[0]}/${r.spell[1]} · 擦${r.graze} · ${fmtShortDate(r.ts)}</span>
        </div>`;
    };
    const thRows: string[] = archive.touhouManualTop.map((r, i) => renderTouhouTopRow(r, `#${i + 1}`, false));
    if (archive.touhouAiBest) {
      thRows.push(renderTouhouTopRow(archive.touhouAiBest, '🤖AI', true));
    }
    const nextTouhouTopHtml =
      thRows.length > 0
        ? thRows.join('')
        : '<div class="hof-empty">暂无东方通关记录（手动通关计入 Top-10，AI 观战仅记最高 1 条）</div>';
    if (nextTouhouTopHtml !== lastTouhouTopHtml) {
      lastTouhouTopHtml = nextTouhouTopHtml;
      touhouTopListEl.innerHTML = nextTouhouTopHtml;
    }

    const nextIncTopHtml =
      archive.incrementalTop.length > 0
        ? archive.incrementalTop
            .map((r, i) => {
              const mvpText = r.mvpW.length > 0 ? r.mvpW.map(resolveWeaponShort).join('+') : '主武';
              const durMin = Math.floor(r.dur / 60);
              const durSec = r.dur % 60;
              const durStr = durMin > 0 ? `${durMin}m${String(durSec).padStart(2, '0')}s` : `${durSec}s`;
              return `
            <div class="hof-row ${r.auto ? 'is-ai' : ''}">
              <div class="hof-main">
                <span class="hof-rank">#${i + 1}</span>
                <span class="hof-score cyan">第${r.depth}层</span>
                <span>${escapeHtml(deps.resolveCharName(r.char))} · ${escapeHtml(mvpText)}</span>
                <span class="hof-badge ${r.auto ? 'cyan' : ''}">${r.auto ? '托管' : '手操'}</span>
              </div>
              <span class="hof-meta">GP ${formatBigNum(r.gp[0], r.gp[1])} · ${durStr} · ${fmtShortDate(r.ts)}</span>
            </div>`;
            })
            .join('')
        : '<div class="hof-empty">暂无增量通关/重构记录（每达 50 层里程碑或棱镜重构自动收录 Top-10）</div>';
    if (nextIncTopHtml !== lastIncTopHtml) {
      lastIncTopHtml = nextIncTopHtml;
      incrementalTopListEl.innerHTML = nextIncTopHtml;
    }

    const unlocked = isExtraUnlocked();
    const visibleSpells = unlocked ? ALL_TOUHOU_SPELLS_WITH_EXTRA : ALL_TOUHOU_SPELLS;
    const seenSet = new Set(archive.spellsSeen);
    const manualCapSet = new Set(archive.spellsCaptured);
    const aiCapSet = new Set(archive.aiSpellsCaptured);
    const manualCount = visibleSpells.filter((sp) => manualCapSet.has(sp.spellId)).length;
    const aiOnlyCount = visibleSpells.filter(
      (sp) => !manualCapSet.has(sp.spellId) && aiCapSet.has(sp.spellId),
    ).length;
    lblSpellBookCount.textContent =
      aiOnlyCount > 0
        ? `🎮 ${manualCount} / 🤖 ${manualCount + aiOnlyCount} · 共 ${visibleSpells.length}`
        : `🎮 ${manualCount}/${visibleSpells.length}`;
    const spellRenderKey = `${devUnlockActive ? 1 : 0}|${unlocked ? 1 : 0}|${archive.spellsSeen.join(',')}|${archive.spellsCaptured.join(',')}|${archive.aiSpellsCaptured.join(',')}`;
    if (spellRenderKey !== lastSpellArchiveRenderKey) {
      lastSpellArchiveRenderKey = spellRenderKey;
      spellArchiveGridEl.innerHTML = '';
      for (const sp of visibleSpells) {
        const manualCap = manualCapSet.has(sp.spellId);
        const aiCap = aiCapSet.has(sp.spellId);
        const seen = manualCap || aiCap || seenSet.has(sp.spellId);
        const row = document.createElement('div');
        row.className = `spell-card-item ${manualCap ? 'captured' : aiCap ? 'ai-captured' : ''}`;
        const stageTag = sp.isExtra ? (sp.isMidbossPhase ? 'EX 中Boss' : 'EX 隐藏关底') : `Stage ${sp.stageNumber}`;
        const icon = manualCap ? '★ ' : aiCap ? '🤖 ' : seen ? '◇ ' : '';
        const statusLabel = manualCap
          ? aiCap
            ? '🎮 手动收取 · 🤖 AI已收'
            : '🎮 手动无伤收取'
          : aiCap
            ? '🤖 AI 观战收取'
            : seen
              ? '已遭遇'
              : '待挑战';
        row.innerHTML = `
          <div class="spell-card-info">
            <strong>${icon}${sp.spellName}</strong>
            <span>${stageTag} · ${sp.bossDisplayName} · ${statusLabel}</span>
          </div>
        `;
        if (devUnlockActive) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mini-btn cyan-outline spell-practice-btn';
          btn.dataset.practiceSpell = sp.spellId;
          btn.textContent = '🎯 单练';
          row.append(btn);
        }
        spellArchiveGridEl.append(row);
      }
    }

    const nextWeaponDpsHtml = tel.weaponStats
      .map((ws) => {
        const pct = Math.round(ws.shareFrac * 1000) / 10;
        return `
          <div class="dps-row" style="--w-col:${cssColor(ws.colorHex)}">
            <span class="dps-name" style="color:${cssColor(ws.colorHex)}">${ws.shortName}</span>
            <div class="dps-bar-track"><div class="dps-bar-fill" style="width:${Math.max(1, pct)}%"></div></div>
            <span class="dps-val">${pct.toFixed(1)}% · ${ws.damageText}</span>
          </div>
        `;
      })
      .join('');
    if (nextWeaponDpsHtml !== lastWeaponDpsHtml) {
      lastWeaponDpsHtml = nextWeaponDpsHtml;
      weaponDpsListEl.innerHTML = nextWeaponDpsHtml;
    }
  }

  function onHudTick(now: number, hudTel: HudTelemetry): void {
    if ((archiveDirty || (runDirty && world.mode === 'arcade' && arcadeSessionActive)) && now - lastDirtyRetryMs >= 30_000) {
      lastDirtyRetryMs = now;
      if (archiveDirty) flushArchiveIfDirty();
      if (runDirty && world.mode === 'arcade' && arcadeSessionActive) {
        persistArcadeIfNeeded('重试', false);
      }
    }
    if (world.mode === 'arcade' && arcadeSessionActive && !world.paused) {
      if (deps.isAutoPilotEnabled() && startOverlay.classList.contains('hidden')) {
        incrementalRunUsedAi = true;
      }
      if (world.depth >= 50 && Math.floor(world.depth / 50) > Math.floor(lastSavedDepth / 50)) {
        recordCurrentIncrementalClear(hudTel);
        persistArcadeIfNeeded('里程碑', true);
      } else if (
        now - lastAutoSaveMs >= INCREMENTAL_AUTO_SAVE_MS &&
        (runDirty || world.depth !== lastSavedDepth || world.totalKills !== lastSavedKills)
      ) {
        scheduleIdleIncrementalSave();
      }
    }
  }

  function flushOnExit(): void {
    if (world.mode === 'arcade') persistArcadeIfNeeded('退页');
    flushArchiveIfDirty();
  }

  function markIncrementalRestart(): void {
    incrementalRunStartMs = Date.now();
    incrementalRunUsedAi = deps.isAutoPilotEnabled();
  }

  // ---- Wire Title Hub, Mode Navigation, Archive Spell Practice & Save Transfer ----
  refreshContinueButton();
  document.querySelectorAll<HTMLButtonElement>('.thdiff-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.thdiff === prefs.touhouDifficulty);
    btn.addEventListener('click', () => {
      prefs.touhouDifficulty = btn.dataset.thdiff as TouhouDifficulty;
      savePrefs(prefs);
      document.querySelectorAll<HTMLButtonElement>('.thdiff-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.thdiff === prefs.touhouDifficulty);
      });
    });
  });

  btnStartContinue.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    switchMode('arcade', { savedState: loadSavedRun() });
  });
  document.getElementById('start-arcade')!.addEventListener('click', () => {
    const existing = loadSavedRun();
    if (existing && existing.depth > 1) {
      if (!window.confirm(`检测到已有第 ${existing.depth} 层增量存档，确定要覆盖并从第 1 层重新开始吗？`)) {
        return;
      }
    }
    startOverlay.classList.add('hidden');
    switchMode('arcade');
  });
  document.getElementById('start-touhou')!.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    switchMode('touhou', { touhouDifficulty: prefs.touhouDifficulty });
  });
  btnStartTouhouExtra.addEventListener('click', launchTouhouExtra);
  btnLabLaunchExtra.addEventListener('click', launchTouhouExtra);
  btnLabDevToggle.addEventListener('click', () => {
    devUnlockActive = !devUnlockActive;
    saveDevUnlockFlag(devUnlockActive);
    syncDevReleaseUi();
    renderArchiveTab(world.getHudTelemetry());
  });
  devModePillEl.addEventListener('click', (e) => {
    if (!IS_DEV_BUILD && !devUnlockActive) return;
    e.stopPropagation();
    devUnlockActive = !devUnlockActive;
    saveDevUnlockFlag(devUnlockActive);
    syncDevReleaseUi();
  });
  startBadgeEl.addEventListener('click', () => {
    secretBadgeClicks++;
    if (secretBadgeClicks >= 5) {
      secretBadgeClicks = 0;
      devUnlockActive = !devUnlockActive;
      saveDevUnlockFlag(devUnlockActive);
      syncDevReleaseUi();
    }
  });
  document.getElementById('start-sandbox')!.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    switchMode('sandbox');
  });

  document.getElementById('btn-mode-hub')!.addEventListener('click', openTitleHub);
  document.getElementById('btn-th-hub')!.addEventListener('click', openTitleHub);
  document.getElementById('pt-hub-btn')!.addEventListener('click', openTitleHub);
  document.getElementById('btn-th-back-hub')!.addEventListener('click', openTitleHub);

  btnModeSandbox.addEventListener('click', () => switchMode('sandbox'));
  btnModeArcade.addEventListener('click', () => switchMode('arcade', { savedState: loadSavedRun() }));
  document.getElementById('btn-switch-to-lab')!.addEventListener('click', () => {
    switchMode('sandbox');
    deps.updateHud(world.getHudTelemetry());
  });

  document.getElementById('btn-lab-practice-spell')!.addEventListener('click', () => {
    if (selLabSpell.value) launchSpellPractice(selLabSpell.value);
  });

  spellArchiveGridEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-practice-spell]');
    if (!btn || !btn.dataset.practiceSpell) return;
    e.stopPropagation();
    launchSpellPractice(btn.dataset.practiceSpell);
  });

  document.getElementById('btn-export-save')!.addEventListener('click', async () => {
    const runData = arcadeSessionActive && world.mode === 'arcade' ? world.exportSaveState() : loadSavedRun();
    const code = exportTransferCode(runData, archive);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(code);
        lblSaveStatus.textContent = '存档码已复制到剪贴板';
        window.alert('存档码已复制到剪贴板！（已包含增量进度、东方档案与 Top-10 荣誉榜）');
        return;
      }
    } catch {
      // Fallback to prompt copy
    }
    window.prompt('请手动全选复制以下存档码：', code);
  });

  document.getElementById('btn-import-save')!.addEventListener('click', () => {
    const raw = window.prompt('请粘贴以 SM1. 开头的存档码（导入前会自动备份当前本地存档）：');
    if (!raw || !raw.trim()) return;
    const res = importTransferCode(raw);
    if (!res.ok) {
      const msg =
        res.error === 'checksum_mismatch'
          ? '存档码校验失败（可能复制不完整或被修改），已取消导入。'
          : '存档码格式无效，请确认完整复制了 SM1. 开头的字符串。';
      window.alert(msg);
      return;
    }

    const atomicRes = applyAtomicTransferImport({
      run: res.run,
      archive: res.archive,
      runSaveMgr,
      targetArchive: archive,
      applyRunToWorld:
        res.run && arcadeSessionActive && world.mode === 'arcade'
          ? (cleanRun) => {
              if (!world.importSaveState(cleanRun)) return false;
              if (cleanRun.playerCharacterId && cleanRun.playerCharacterId !== prefs.playerCharId) {
                deps.applyPlayerSelection(cleanRun.playerCharacterId, prefs.playerTier, true);
              }
              lastSavedDepth = world.depth;
              lastSavedKills = world.totalKills;
              markIncrementalRestart();
              return true;
            }
          : undefined,
    });

    if (!atomicRes.ok) {
      const failText =
        atomicRes.reason === 'invalid_payload'
          ? '存档数据校验失败，已取消导入。'
          : formatStorageFailureText(atomicRes.reason);
      showStorageFailureAlert(failText);
      if (atomicRes.storageMayBeDirty) {
        window.alert(
          `存档导入失败且本地主槽回滚失败（${failText}）：当前内存游戏状态未变，但本地主槽可能已被部分写入，刷新页面前请先点击「恢复备份」或重新导出存档码。`,
        );
      } else {
        window.alert(`存档导入已取消并回滚（${failText}），当前游戏状态与本地存档均未受影响。`);
      }
      return;
    }

    runDirty = false;
    archiveDirty = false;
    clearStorageFailureAlertIfClean();
    refreshContinueButton();
    syncDevReleaseUi();
    const tel = world.getHudTelemetry();
    deps.syncDynamicPanels(tel);
    deps.updateHud(tel);

    const anyBackup = atomicRes.runBackupUpdated || atomicRes.archiveBackupUpdated;
    lblSaveStatus.textContent = anyBackup ? '存档码导入成功（旧档已备份）' : '存档码导入成功';
    window.alert(
      anyBackup
        ? '存档导入成功！如发现导错，可点击「恢复备份」一键回退。'
        : '存档导入成功！',
    );
  });

  document.getElementById('btn-restore-backup')!.addEventListener('click', () => {
    if (!runSaveMgr.hasBackup()) {
      window.alert('当前没有可恢复的本地备份。');
      return;
    }
    if (!window.confirm('确认恢复到上一次重要节点或导入前的本地备份吗？')) return;
    const restored = runSaveMgr.restoreBackup();
    Object.assign(archive, restored.archive);
    archiveDirty = false;
    if (restored.run && arcadeSessionActive && world.mode === 'arcade') {
      world.importSaveState(restored.run);
      if (restored.run.playerCharacterId && restored.run.playerCharacterId !== prefs.playerCharId) {
        deps.applyPlayerSelection(restored.run.playerCharacterId, prefs.playerTier, true);
      }
      lastSavedDepth = world.depth;
      lastSavedKills = world.totalKills;
      markIncrementalRestart();
    }
    refreshContinueButton();
    syncDevReleaseUi();
    const tel = world.getHudTelemetry();
    deps.syncDynamicPanels(tel);
    deps.updateHud(tel);
    lblSaveStatus.textContent = '已恢复本地备份';
  });

  document.getElementById('btn-clear-save')!.addEventListener('click', () => {
    if (!window.confirm('确定要清除本地【增量推进】存档吗？（东方档案与符卡记录保留）')) return;
    runSaveMgr.clearRun();
    arcadeSessionActive = false;
    refreshContinueButton();
    lblSaveStatus.textContent = '增量存档已清除';
  });

  return {
    isDevUnlockActive: () => devUnlockActive,
    isTouhouRunUsedAi: () => touhouRunUsedAi,
    markTouhouRunUsedAi: () => {
      touhouRunUsedAi = true;
    },
    isExtraUnlocked,
    loadSavedRun,
    flushArchiveIfDirty,
    recordCurrentIncrementalClear,
    persistArcadeIfNeeded,
    scheduleIdleIncrementalSave,
    refreshContinueButton,
    openTitleHub,
    switchMode,
    syncDevReleaseUi,
    launchTouhouExtra,
    launchSpellPractice,
    syncTouhouArchive,
    renderArchiveTab,
    onHudTick,
    flushOnExit,
    markIncrementalRestart,
  };
}

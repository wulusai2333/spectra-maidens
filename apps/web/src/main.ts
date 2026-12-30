import './styles.css';
import { createInstanceLayer, createRenderSnapshot, FIXED_DT, formatBigNum, SPRITE_AVATAR_A, SPRITE_MAJOR_A } from '@danmaku/core';
import {
  ALL_TOUHOU_SPELLS,
  ALL_TOUHOU_SPELLS_WITH_EXTRA,
  ALL_TOUHOU_STAGES,
  EXTRA_TOUHOU_SPELLS,
  GameWorld,
  getPrestigeUpgradeCost,
  PRESTIGE_UPGRADE_DEFS,
  rosterSpriteSlot,
  SuperAutoPilot,
  TOUHOU_DIFFICULTIES,
  type AutoPlayPreset,
  type BuffStrategy,
  type EvolutionMode,
  type GameMode,
  type GameSaveState,
  type HudTelemetry,
  type LabRuleSim,
  type TouhouDifficulty,
} from '@danmaku/engine';
import { buildDefaultCatalog } from '@danmaku/content';
import {
  characterToBaseMetrics,
  findRosterCharacter,
  parsePixelRosterManifest,
  pickEncounterCharacter,
  PIXEL_ROSTER_TIERS,
  resolveCharacterPortraitUrl,
  resolveCharacterRuntimeSprite,
  resolveCharacterSpriteUrl,
  WebGLDanmakuRenderer,
  type PixelRosterCharacter,
  type PixelRosterManifest,
  type PixelRosterTier,
} from '@danmaku/render-webgl';
import { ArcadeAudioEngine } from '@danmaku/audio';
import { InputController } from './input';
import { FloatingTextOverlay } from './floating-text';
import {
  exportTransferCode,
  getTouhouRecordForRun,
  hasClearedMainTouhouRecord,
  importTransferCode,
  INCREMENTAL_AUTO_SAVE_MS,
  loadArchive,
  recordIncrementalClearEntry,
  recordTouhouClearEntry,
  recordTouhouProgress,
  requestPersistentStorage,
  RunSaveManager,
  saveArchive,
  TOUHOU_BADGE_1CC,
  TOUHOU_BADGE_EX,
  TOUHOU_BADGE_FS,
  TOUHOU_DIFFICULTY_KEYS,
  toTouhouDiffShort,
} from './archive';
const PREFS_STORAGE_KEY = 'prism-danmaku:prefs:v1';
const DEV_UNLOCK_KEY = 'prism-danmaku:dev_unlock:v1';
const IS_DEV_BUILD = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
const ASSET_BASE = (((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) || './').replace(/\/?$/, '/');

function assetUrl(url: string): string {
  if (!url || /^(https?:|data:|blob:)/i.test(url)) return url;
  return `${ASSET_BASE}${url.replace(/^\/+/, '')}`;
}

function rebaseRosterManifest(manifest: PixelRosterManifest): PixelRosterManifest {
  const mapTierRecord = (rec?: Readonly<Partial<Record<PixelRosterTier, string>>>) => {
    if (!rec) return undefined;
    const out: Partial<Record<PixelRosterTier, string>> = {};
    for (const t of PIXEL_ROSTER_TIERS) {
      if (rec[t]) out[t] = assetUrl(rec[t]!);
    }
    return out;
  };
  return {
    ...manifest,
    characters: manifest.characters.map((ch) => ({
      ...ch,
      sprite: assetUrl(ch.sprite),
      portrait: assetUrl(ch.portrait),
      portraits: mapTierRecord(ch.portraits),
      variants: mapTierRecord(ch.variants) ?? {},
      sheets: mapTierRecord(ch.sheets),
    })),
  };
}

function loadDevUnlockFlag(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('dev') === '1') return true;
    if (params.get('release') === '1') return false;
    const saved = window.localStorage.getItem(DEV_UNLOCK_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Ignore storage / URL errors
  }
  return IS_DEV_BUILD;
}

function saveDevUnlockFlag(on: boolean): void {
  try {
    window.localStorage.setItem(DEV_UNLOCK_KEY, on ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

interface UserPrefs {
  bgmVol: number;
  sfxVol: number;
  muted: boolean;
  bulletVisPct: number;
  enemyVisPct: number;
  fxIntensityPct: number;
  alwaysShowHitbox: boolean;
  bloomEnabled: boolean;
  useLineArtSprites: boolean;
  afterimagesEnabled: boolean;
  cutinsEnabled: boolean;
  floatTextEnabled: boolean;
  dragSensPct: number;
  qualityTier: 'low' | 'medium' | 'high';
  autoEvolutionMode: EvolutionMode;
  buffStrategy: BuffStrategy;
  playerCharId: string;
  playerTier: PixelRosterTier;
  bossPinId: string;
  touhouDifficulty: TouhouDifficulty;
}

const runSaveMgr = new RunSaveManager();

function loadSavedRun(): GameSaveState | null {
  return runSaveMgr.loadRun();
}

function detectMobileDevice(): boolean {
  const coarse = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const uaMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i.test(navigator.userAgent || '');
  const narrow = typeof window !== 'undefined' && window.innerWidth <= 820;
  return Boolean(coarse || uaMobile || narrow);
}

function isWeChatOrInAppBrowser(): boolean {
  return typeof navigator !== 'undefined' && /MicroMessenger|QQ\//i.test(navigator.userAgent || '');
}

function loadPrefs(): UserPrefs {
  const isMobile = detectMobileDevice();
  const defaults: UserPrefs = {
    bgmVol: 36,
    sfxVol: 44,
    muted: false,
    bulletVisPct: 100,
    enemyVisPct: 48,
    fxIntensityPct: 100,
    alwaysShowHitbox: false,
    bloomEnabled: true,
    useLineArtSprites: true,
    afterimagesEnabled: true,
    cutinsEnabled: true,
    floatTextEnabled: true,
    dragSensPct: 100,
    qualityTier: isMobile ? 'medium' : 'high',
    autoEvolutionMode: 'important',
    buffStrategy: 'offense',
    playerCharId: 'deepseek',
    playerTier: 'q',
    bossPinId: 'auto',
    touhouDifficulty: 'normal',
  };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<UserPrefs>;
    return {
      bgmVol: typeof p.bgmVol === 'number' ? Math.max(0, Math.min(100, p.bgmVol)) : defaults.bgmVol,
      sfxVol: typeof p.sfxVol === 'number' ? Math.max(0, Math.min(100, p.sfxVol)) : defaults.sfxVol,
      muted: !!p.muted,
      bulletVisPct: typeof p.bulletVisPct === 'number' ? Math.max(15, Math.min(100, p.bulletVisPct)) : defaults.bulletVisPct,
      enemyVisPct: typeof p.enemyVisPct === 'number' ? Math.max(30, Math.min(80, p.enemyVisPct)) : defaults.enemyVisPct,
      fxIntensityPct: typeof p.fxIntensityPct === 'number' ? Math.max(25, Math.min(100, p.fxIntensityPct)) : defaults.fxIntensityPct,
      alwaysShowHitbox: !!p.alwaysShowHitbox,
      bloomEnabled: p.bloomEnabled ?? defaults.bloomEnabled,
      useLineArtSprites: p.useLineArtSprites ?? defaults.useLineArtSprites,
      afterimagesEnabled: p.afterimagesEnabled ?? defaults.afterimagesEnabled,
      cutinsEnabled: p.cutinsEnabled ?? defaults.cutinsEnabled,
      floatTextEnabled: p.floatTextEnabled ?? defaults.floatTextEnabled,
      dragSensPct: typeof p.dragSensPct === 'number' ? Math.max(60, Math.min(200, p.dragSensPct)) : defaults.dragSensPct,
      qualityTier: p.qualityTier === 'low' || p.qualityTier === 'medium' || p.qualityTier === 'high' ? p.qualityTier : defaults.qualityTier,
      autoEvolutionMode:
        p.autoEvolutionMode === 'important' || p.autoEvolutionMode === 'auto' || p.autoEvolutionMode === 'manual'
          ? p.autoEvolutionMode
          : defaults.autoEvolutionMode,
      buffStrategy:
        p.buffStrategy === 'offense' || p.buffStrategy === 'cadence' || p.buffStrategy === 'graze' || p.buffStrategy === 'balanced' || p.buffStrategy === 'random'
          ? p.buffStrategy
          : defaults.buffStrategy,
      playerCharId: typeof p.playerCharId === 'string' && p.playerCharId.length > 0 ? p.playerCharId : defaults.playerCharId,
      playerTier: p.playerTier === 'q' || p.playerTier === 'chibi' || p.playerTier === 'adult' ? p.playerTier : defaults.playerTier,
      bossPinId: typeof p.bossPinId === 'string' && p.bossPinId.length > 0 ? p.bossPinId : defaults.bossPinId,
      touhouDifficulty: p.touhouDifficulty === 'easy' || p.touhouDifficulty === 'normal' || p.touhouDifficulty === 'hard' || p.touhouDifficulty === 'lunatic' ? p.touhouDifficulty : defaults.touhouDifficulty,
    };
  } catch {
    return defaults;
  }
}

function savePrefs(prefs: UserPrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

function cssColor(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
}

function formatScore9(score: number): string {
  return Math.max(0, Math.floor(score)).toLocaleString('en-US').padStart(9, '0');
}

function bootstrap(): void {
  const syncMobileAttr = () => {
    document.body.dataset.mobile = detectMobileDevice() ? '1' : '0';
  };
  syncMobileAttr();

  const bootLoaderEl = document.getElementById('boot-loader')!;
  const bootStatusEl = document.getElementById('boot-status')!;
  const bootBarFillEl = document.getElementById('boot-bar-fill')!;
  const bootCountEl = document.getElementById('boot-count')!;
  const bootPctEl = document.getElementById('boot-pct')!;
  const bootWechatTipEl = document.getElementById('boot-wechat-tip')!;
  const bootActionsEl = document.getElementById('boot-actions')!;
  const btnBootRetry = document.getElementById('btn-boot-retry')!;
  const btnBootSkip = document.getElementById('btn-boot-skip')!;
  if (isWeChatOrInAppBrowser()) {
    bootWechatTipEl.classList.remove('hidden');
  }

  let bootReady = false;
  const setBootProgress = (done: number, total: number, statusText: string) => {
    const safeTotal = Math.max(1, total);
    const pct = Math.min(100, Math.round((done / safeTotal) * 100));
    bootBarFillEl.style.width = `${Math.max(4, pct)}%`;
    bootCountEl.textContent = `${Math.min(done, safeTotal)} / ${safeTotal}`;
    bootPctEl.textContent = `${pct}%`;
    bootStatusEl.textContent = statusText;
  };
  const dismissBootLoader = () => {
    if (bootReady) return;
    bootReady = true;
    bootLoaderEl.classList.add('fade-out');
    window.setTimeout(() => bootLoaderEl.classList.add('hidden'), 260);
  };

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const textCanvas = document.getElementById('text-canvas') as HTMLCanvasElement;
  const catalog = buildDefaultCatalog();
  const world = new GameWorld(catalog, { mode: 'sandbox', seed: 2026 });
  const autoPilot = new SuperAutoPilot();
  let autoPilotEnabled = false;
  let touhouRunUsedAi = false;
  let apConfirmPrevPaused = false;
  let renderer: WebGLDanmakuRenderer;
  try {
    renderer = new WebGLDanmakuRenderer(canvas);
  } catch (err) {
    bootStatusEl.textContent = `当前浏览器不支持 WebGL2 渲染（${err instanceof Error ? err.message : 'WebGL2 unavailable'}），请更换 Chrome / Safari / Edge 等现代浏览器打开。`;
    bootBarFillEl.style.width = '100%';
    bootPctEl.textContent = 'ERR';
    return;
  }
  const floatText = new FloatingTextOverlay(textCanvas);
  const audio = new ArcadeAudioEngine();

  const snapshot = createRenderSnapshot({
    sigils: 256,
    units: 1024,
    beams: 4096,
    allied: 16384,
    hostile: 4096,
    orbitals: 64,
    pickups: 512,
  });
  if (!snapshot.pickups) {
    (snapshot as { pickups: ReturnType<typeof createInstanceLayer> }).pickups = createInstanceLayer(512);
  }

  requestPersistentStorage();
  const prefs = loadPrefs();
  const archive = loadArchive();
  world.setPlayerCharacter(prefs.playerCharId);

  let timeScale = 1.0;
  let lastHudSyncMs = 0;
  let lastAutoSaveMs = performance.now();
  let lastSavedDepth = 1;
  let lastSavedKills = 0;
  let arcadeSessionActive = false;
  let archiveDirty = false;
  let lastTouhouPhase = '';
  let lastTouhouClearRecordKey = '';
  let idleSaveHandle: number | null = null;
  let incrementalRunStartMs = Date.now();
  let incrementalRunUsedAi = false;
  let activeWeaponFilter: 'all' | 'sub' | 'ascended' = 'all';

  function escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ---- DOM References ----
  const startOverlay = document.getElementById('start-overlay')!;
  const btnStartContinue = document.getElementById('start-continue')!;
  const lblSaveStatus = document.getElementById('lbl-save-status')!;
  const rngBgmVol = document.getElementById('rng-bgm-vol') as HTMLInputElement;
  const lblBgmVol = document.getElementById('lbl-bgm-vol')!;
  const rngSfxVol = document.getElementById('rng-sfx-vol') as HTMLInputElement;
  const lblSfxVol = document.getElementById('lbl-sfx-vol')!;
  const lblQuality = document.getElementById('lbl-quality')!;
  const btnAlwaysHitbox = document.getElementById('btn-always-hitbox')!;
  const btnLineArtSprites = document.getElementById('btn-lineart-sprites')!;
  const btnAfterimages = document.getElementById('btn-afterimages')!;
  const btnCutinToggle = document.getElementById('btn-cutin-toggle')!;
  const btnArtToggleSprites = document.getElementById('btn-art-toggle-sprites')!;
  const btnArtToggleAfterimage = document.getElementById('btn-art-toggle-afterimage')!;
  const btnArtToggleCutin = document.getElementById('btn-art-toggle-cutin')!;
  const btnBloomToggle = document.getElementById('btn-bloom-toggle')!;
  const btnFloatText = document.getElementById('btn-float-text')!;
  const rngDragSens = document.getElementById('rng-drag-sens') as HTMLInputElement;
  const lblDragSens = document.getElementById('lbl-drag-sens')!;
  const rngEnemyVis = document.getElementById('rng-enemy-vis') as HTMLInputElement;
  const lblEnemyVis = document.getElementById('lbl-enemy-vis')!;
  const rngFxIntensity = document.getElementById('rng-fx-intensity') as HTMLInputElement;
  const lblFxIntensity = document.getElementById('lbl-fx-intensity')!;
  const utilityModal = document.getElementById('utility-modal')!;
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

  const leftWing = document.getElementById('left-wing')!;
  const rightWing = document.getElementById('right-wing')!;
  const weaponListEl = document.getElementById('weapon-list')!;
  const arcadeLoadoutSummaryEl = document.getElementById('arcade-loadout-summary')!;
  const synergyListEl = document.getElementById('synergy-list')!;
  const bossBanner = document.getElementById('boss-banner')!;
  const bossNameEl = document.getElementById('boss-name')!;
  const bossPhaseEl = document.getElementById('boss-phase')!;
  const bossSpellBadgeEl = document.getElementById('boss-spell-badge')!;
  const bossHpFill = document.getElementById('boss-hp-fill')!;
  const bossCutinEl = document.getElementById('boss-cutin')!;
  const bossCutinImgEl = document.getElementById('boss-cutin-img') as HTMLImageElement;
  const bossCutinTagEl = document.getElementById('boss-cutin-tag')!;
  const bossCutinNameEl = document.getElementById('boss-cutin-name')!;
  const bossCutinSubEl = document.getElementById('boss-cutin-sub')!;
  const playerCutinEl = document.getElementById('player-cutin')!;
  const playerCutinTagEl = document.getElementById('player-cutin-tag')!;
  const playerCutinImgEl = document.getElementById('player-cutin-img') as HTMLImageElement;
  const playerCutinNameEl = document.getElementById('player-cutin-name')!;
  const playerCutinSubEl = document.getElementById('player-cutin-sub')!;
  const startBadgeEl = document.getElementById('start-badge')!;
  const devModePillEl = document.getElementById('dev-mode-pill')!;
  const btnStartTouhouExtra = document.getElementById('start-touhou-extra') as HTMLButtonElement;
  const btnLabLaunchExtra = document.getElementById('btn-lab-launch-extra') as HTMLButtonElement;
  const btnLabDevToggle = document.getElementById('btn-lab-dev-toggle') as HTMLButtonElement;
  const lblLabSpell = document.getElementById('lbl-lab-spell')!;
  const lblSpellBookHint = document.getElementById('lbl-spell-book-hint')!;

  // Touhou HUD & Overlay DOM refs
  const touhouPanel = document.getElementById('touhou-panel')!;
  const thDiffBadge = document.getElementById('th-diff-badge')!;
  const thStageTitle = document.getElementById('th-stage-title')!;
  const thStageSub = document.getElementById('th-stage-sub')!;
  const thHiScoreLabelEl = document.getElementById('th-hiscore-label')!;
  const thHiScoreEl = document.getElementById('th-hiscore')!;
  const thScoreEl = document.getElementById('th-score')!;
  const thLivesStars = document.getElementById('th-lives-stars')!;
  const thLifePieces = document.getElementById('th-life-pieces')!;
  const thBombsStars = document.getElementById('th-bombs-stars')!;
  const thBombPieces = document.getElementById('th-bomb-pieces')!;
  const thPowerEl = document.getElementById('th-power')!;
  const thPowerFill = document.getElementById('th-power-fill')!;
  const thGrazeEl = document.getElementById('th-graze')!;
  const thSpellsEl = document.getElementById('th-spells')!;
  const touhouSpellResultEl = document.getElementById('touhou-spell-result')!;
  const touhouDialogueEl = document.getElementById('touhou-dialogue')!;
  const touhouDlgPortraitEl = document.getElementById('touhou-dlg-portrait') as HTMLImageElement;
  const touhouDlgTagEl = document.getElementById('touhou-dlg-tag')!;
  const touhouDlgSpeakerEl = document.getElementById('touhou-dlg-speaker')!;
  const touhouDlgTextEl = document.getElementById('touhou-dlg-text')!;
  const touhouResultModal = document.getElementById('touhou-result-modal')!;
  const thResBadge = document.getElementById('th-res-badge')!;
  const thResTitle = document.getElementById('th-res-title')!;
  const thResEnding = document.getElementById('th-res-ending')!;
  const thResStats = document.getElementById('th-res-stats')!;
  const btnThContinue = document.getElementById('btn-th-continue')!;
  const btnThNextStage = document.getElementById('btn-th-next-stage')!;

  // Incremental v2 Hit-Warning, Farm & Prestige refs
  const hitwarnPipsEl = document.getElementById('hitwarn-pips')!;
  const hitwarnStatusEl = document.getElementById('hitwarn-status')!;
  const ceasefireBarRow = document.getElementById('ceasefire-bar-row')!;
  const barCeasefire = document.getElementById('bar-ceasefire')!;
  const btnFarmDepth = document.getElementById('btn-farm-depth')!;
  const btnOpenPrestige = document.getElementById('btn-open-prestige')!;
  const lblPrestigeShards = document.getElementById('lbl-prestige-shards')!;
  const lblPrestigeHint = document.getElementById('lbl-prestige-hint')!;
  const lblPrestigeMeta = document.getElementById('lbl-prestige-meta')!;
  const btnDoPrestige = document.getElementById('btn-do-prestige') as HTMLButtonElement;
  const prestigeUpgradeListEl = document.getElementById('prestige-upgrade-list')!;
  const labLockedNotice = document.getElementById('lab-locked-notice')!;
  const labControlsWrap = document.getElementById('lab-controls-wrap')!;
  const selLabSpell = document.getElementById('sel-lab-spell') as HTMLSelectElement;

  let lastBossCutinKey = '';
  let bossCutinTimer: number | null = null;
  let playerCutinTimer: number | null = null;
  let prevOverdriveActive = false;
  let lastResultModalKey = '';

  // Roster UI DOM refs
  const hudCharSpriteEl = document.getElementById('hud-char-sprite') as HTMLImageElement;
  const hudCharNameEl = document.getElementById('hud-char-name')!;
  const hudCharTierEl = document.getElementById('hud-char-tier')!;
  const startCharSpriteEl = document.getElementById('start-char-sprite') as HTMLImageElement;
  const startCharNameEl = document.getElementById('start-char-name')!;
  const selLabBoss = document.getElementById('sel-lab-boss') as HTMLSelectElement;
  const rosterGridEl = document.getElementById('roster-grid')!;
  const rosterDetailEl = document.getElementById('roster-detail')!;
  const rosterDetailNameEl = document.getElementById('roster-detail-name')!;
  const rosterDetailBadgesEl = document.getElementById('roster-detail-badges')!;
  const rosterCombatProfileEl = document.getElementById('roster-combat-profile')!;
  const rosterDetailPortraitEl = document.getElementById('roster-detail-portrait') as HTMLImageElement;
  const rosterPreviewQEl = document.getElementById('roster-preview-q')!;
  const rosterPreviewChibiEl = document.getElementById('roster-preview-chibi')!;
  const rosterPreviewAdultEl = document.getElementById('roster-preview-adult')!;
  const btnRosterSetPlayer = document.getElementById('btn-roster-set-player')!;
  const btnRosterSetBoss = document.getElementById('btn-roster-set-boss')!;
  const btnRosterPreviewCutin = document.getElementById('btn-roster-preview-cutin')!;
  const spellBanner = document.getElementById('spell-banner')!;
  const autopilotBadge = document.getElementById('autopilot-badge')!;
  const autopilotTacticEl = document.getElementById('autopilot-tactic')!;
  const btnThAutopilot = document.getElementById('btn-th-autopilot')!;
  const btnIncAutopilot = document.getElementById('btn-inc-autopilot')!;
  const btnHubAutopilot = document.getElementById('btn-hub-autopilot')!;
  const ptAutopilotBtn = document.getElementById('pt-autopilot-btn')!;
  const autopilotConfirmModal = document.getElementById('autopilot-confirm-modal')!;
  const apConfirmDescEl = document.getElementById('ap-confirm-desc')!;
  const apConfirmWarnEl = document.getElementById('ap-confirm-warn')!;
  const btnApConfirm = document.getElementById('btn-ap-confirm')!;
  const btnApCancel = document.getElementById('btn-ap-cancel')!;
  const evolutionModal = document.getElementById('evolution-modal')!;
  const evoCardsEl = document.getElementById('evo-cards')!;
  const btnEvolution = document.getElementById('btn-evolution')!;
  const btnEvoMode = document.getElementById('btn-evo-mode')!;
  const lblAutoLast = document.getElementById('lbl-auto-last')!;
  const lblAutoNext = document.getElementById('lbl-auto-next')!;
  const barAutoSave = document.getElementById('bar-auto-save')!;
  const buffStripEl = document.getElementById('buff-strip')!;
  const arcadePresetRow = document.getElementById('arcade-preset-row')!;

  const valDepth = document.getElementById('val-depth')!;
  const valMilestone = document.getElementById('val-milestone')!;
  const valDps = document.getElementById('val-dps')!;
  const valGp = document.getElementById('val-gp')!;
  const valGraze = document.getElementById('val-graze')!;
  const valGrazeCnt = document.getElementById('val-graze-cnt')!;
  const valScale = document.getElementById('val-scale')!;
  const valBeams = document.getElementById('val-beams')!;
  const barOverdrive = document.getElementById('bar-overdrive')!;

  const ptMetric1Lbl = document.getElementById('pt-metric1-lbl')!;
  const ptMetric2Lbl = document.getElementById('pt-metric2-lbl')!;
  const ptDepth = document.getElementById('pt-depth')!;
  const ptMs = document.getElementById('pt-ms')!;
  const ptKills = document.getElementById('pt-kills')!;
  const ptGraze = document.getElementById('pt-graze')!;

  const btnModeSandbox = document.getElementById('btn-mode-sandbox')!;
  const btnModeArcade = document.getElementById('btn-mode-arcade')!;
  const sandboxLevelRow = document.getElementById('sandbox-level-row')!;
  const rngSandboxLv = document.getElementById('rng-sandbox-lv') as HTMLInputElement;
  const lblSandboxLv = document.getElementById('lbl-sandbox-lv')!;
  const rngOpacity = document.getElementById('rng-opacity') as HTMLInputElement;
  const lblOpacity = document.getElementById('lbl-opacity')!;
  const lblSpeed = document.getElementById('lbl-speed')!;
  const lblHpScale = document.getElementById('lbl-hp-scale')!;
  const sandboxHpRow = document.getElementById('sandbox-hp-row')!;
  const btnPause = document.getElementById('btn-pause')!;
  const btnThPause = document.getElementById('btn-th-pause')!;
  const btnMute = document.getElementById('btn-mute')!;
  const btnThMute = document.getElementById('btn-th-mute')!;
  const ptMuteBtn = document.getElementById('pt-mute-btn')!;
  const btnAutoOd = document.getElementById('btn-auto-od')!;

  const isAnyBlockingOverlayOpen = (): boolean =>
    !bootLoaderEl.classList.contains('hidden') ||
    !startOverlay.classList.contains('hidden') ||
    !evolutionModal.classList.contains('hidden') ||
    !utilityModal.classList.contains('hidden') ||
    !touhouResultModal.classList.contains('hidden') ||
    !autopilotConfirmModal.classList.contains('hidden');

  const input = new InputController(canvas, () => renderer.viewport, {
    onAudioUnlock: () => audio.unlock(),
    onToggleMute: () => toggleMute(),
    onTogglePause: () => togglePause(),
    onEscape: () => {
      if (!autopilotConfirmModal.classList.contains('hidden')) {
        closeAutoPilotConfirm(false);
        return true;
      }
      if (!utilityModal.classList.contains('hidden')) {
        utilityModal.classList.add('hidden');
        return true;
      }
      return false;
    },
    onEvolutionPick: (idx) => handleEvolutionChoice(idx),
    isGameplayBlocked: isAnyBlockingOverlayOpen,
  });

  function applyMuteUi(muted: boolean): void {
    audio.setMuted(muted);
    const label = muted ? '🔇' : '🔊';
    btnMute.textContent = label;
    btnThMute.textContent = label;
    ptMuteBtn.textContent = label;
  }
  applyMuteUi(prefs.muted);

  function toggleMute(): void {
    prefs.muted = !audio.isMuted();
    applyMuteUi(prefs.muted);
    savePrefs(prefs);
  }

  function togglePause(): void {
    if (isAnyBlockingOverlayOpen()) return;
    world.paused = !world.paused;
    const label = world.paused ? '继续' : '暂停';
    btnPause.textContent = label;
    btnThPause.textContent = label;
    audio.setState(world.paused, snapshot.majorEncounterActive, snapshot.tierLevel);
  }

  function applyAutoPilotUi(): void {
    const on = autoPilotEnabled;
    const panelText = on ? '🤖 AI 观战: 开' : '🤖 AI 观战: 关';
    btnThAutopilot.textContent = panelText;
    btnIncAutopilot.textContent = panelText;
    btnHubAutopilot.textContent = on ? '🤖 斗蛐蛐: 开' : '🤖 斗蛐蛐: 关';
    btnThAutopilot.classList.toggle('active', on);
    btnIncAutopilot.classList.toggle('active', on);
    btnHubAutopilot.classList.toggle('active', on);
    ptAutopilotBtn.classList.toggle('active', on);
    autopilotBadge.classList.toggle('hidden', !on || !startOverlay.classList.contains('hidden'));
    if (on) {
      input.clearAll();
      autopilotTacticEl.textContent = autoPilot.tactic;
    }
  }

  function setAutoPilotEnabled(on: boolean): void {
    autoPilotEnabled = on;
    autoPilot.reset();
    if (on && world.mode === 'touhou' && startOverlay.classList.contains('hidden')) {
      touhouRunUsedAi = true;
    }
    if (autoPilotEnabled && world.mode === 'arcade' && world.getHudTelemetry().pendingEvolutionChoices) {
      world.chooseEvolution(0);
      evolutionModal.classList.add('hidden');
    }
    applyAutoPilotUi();
  }

  function openAutoPilotConfirm(): void {
    if (!autopilotConfirmModal.classList.contains('hidden')) return;
    input.clearAll();
    const inLiveGameplay = startOverlay.classList.contains('hidden');
    apConfirmPrevPaused = world.paused;
    if (inLiveGameplay && !world.paused) {
      world.paused = true;
      audio.setState(true, snapshot.majorEncounterActive, snapshot.tierLevel);
    }

    const inManualTouhou =
      inLiveGameplay &&
      world.mode === 'touhou' &&
      !touhouRunUsedAi &&
      world.touhou.stagePhase !== 'victory' &&
      world.touhou.stagePhase !== 'game_over';

    if (inManualTouhou) {
      apConfirmDescEl.textContent =
        '开启后超级 AI 将接管移动、穿弹、擦弹、冲线收点与 10 帧决死（纯合法输入，随时可点按钮关闭）。';
      apConfirmWarnEl.textContent =
        '⚠ 当前正处于【🎮 手动东方挑战】，一旦开启 AI 观战，本局的通关、1CC 与收符成绩将切换归入「🤖 AI 观战记录」，不再计入手动通关档案！';
      apConfirmWarnEl.classList.remove('hidden');
    } else {
      apConfirmDescEl.textContent =
        '开启后超级 AI 将全自动接管移动、穿弹微操、激光闪避、冲顶收点与 10 帧决死（纯合法输入，战斗中可随时一键关闭）。';
      apConfirmWarnEl.textContent =
        '提示：东方模式中「🎮 手动通关」与「🤖 AI 观战通关」会用独立标识分开记录，互不覆盖。';
      apConfirmWarnEl.classList.remove('hidden');
    }
    autopilotConfirmModal.classList.remove('hidden');
  }

  function closeAutoPilotConfirm(confirmEnable: boolean): void {
    if (autopilotConfirmModal.classList.contains('hidden')) return;
    autopilotConfirmModal.classList.add('hidden');
    const inLiveGameplay = startOverlay.classList.contains('hidden');
    if (inLiveGameplay) {
      world.paused = apConfirmPrevPaused;
      audio.setState(world.paused, snapshot.majorEncounterActive, snapshot.tierLevel);
    }
    if (confirmEnable) {
      setAutoPilotEnabled(true);
      updateHud(world.getHudTelemetry());
    }
  }

  function toggleAutoPilot(): void {
    if (autoPilotEnabled) {
      setAutoPilotEnabled(false);
    } else {
      openAutoPilotConfirm();
    }
  }

  btnApConfirm.addEventListener('click', () => {
    audio.unlock();
    closeAutoPilotConfirm(true);
  });
  btnApCancel.addEventListener('click', () => closeAutoPilotConfirm(false));
  autopilotConfirmModal.addEventListener('click', (e) => {
    if (e.target === autopilotConfirmModal) closeAutoPilotConfirm(false);
  });

  btnThAutopilot.addEventListener('click', toggleAutoPilot);
  btnIncAutopilot.addEventListener('click', toggleAutoPilot);
  btnHubAutopilot.addEventListener('click', toggleAutoPilot);
  ptAutopilotBtn.addEventListener('click', toggleAutoPilot);
  applyAutoPilotUi();

  function flushArchiveIfDirty(): void {
    if (!archiveDirty) return;
    if (saveArchive(archive)) { archiveDirty = false; }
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
        auto: incrementalRunUsedAi || autoPilotEnabled ? 1 : 0,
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
      lastAutoSaveMs = performance.now();
      lastSavedDepth = world.depth;
      lastSavedKills = world.totalKills;
      lblSaveStatus.textContent = `已存档 (${reason} · 第${world.depth}层)`;
      refreshContinueButton();
    } else if (res.reason === 'tab_conflict') {
      lblSaveStatus.textContent = '⚠ 其他标签页有更新进度，已暂停覆盖';
    }
  }

  function scheduleIdleIncrementalSave(): void {
    if (idleSaveHandle !== null) return;
    const flush = () => {
      idleSaveHandle = null;
      if (world.mode !== 'arcade' || !arcadeSessionActive || world.paused) return;
      if (world.depth === lastSavedDepth && world.totalKills === lastSavedKills) return;
      persistArcadeIfNeeded('定时', false);
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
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
    applyAutoPilotUi();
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
    lastBossCutinKey = '';
    lastResultModalKey = '';
    lastTouhouPhase = '';
    lastTouhouClearRecordKey = '';
    touhouResultModal.classList.add('hidden');
    touhouDialogueEl.classList.add('hidden');
    touhouSpellResultEl.classList.add('hidden');

    if (mode === 'arcade' && opts.savedState) {
      world.importSaveState(opts.savedState);
      if (opts.savedState.playerCharacterId && opts.savedState.playerCharacterId !== prefs.playerCharId) {
        applyPlayerSelection(opts.savedState.playerCharacterId, prefs.playerTier, true);
      }
      arcadeSessionActive = true;
      lastSavedDepth = world.depth;
      lastSavedKills = world.totalKills;
      incrementalRunStartMs = Date.now();
      incrementalRunUsedAi = autoPilotEnabled;
    } else if (mode === 'touhou') {
      const diff = opts.touhouDifficulty ?? prefs.touhouDifficulty;
      prefs.touhouDifficulty = diff;
      savePrefs(prefs);
      world.setPlayerCharacter(prefs.playerCharId);
      world.reset('touhou', diff);
      touhouRunUsedAi = autoPilotEnabled;
    } else {
      world.setPlayerCharacter(prefs.playerCharId);
      world.reset(mode);
      if (mode === 'arcade') arcadeSessionActive = true;
      lastSavedDepth = 1;
      lastSavedKills = 0;
      incrementalRunStartMs = Date.now();
      incrementalRunUsedAi = autoPilotEnabled;
    }

    document.body.dataset.mode = mode;
    world.setAutoEvolutionMode(prefs.autoEvolutionMode);
    world.setBuffStrategy(prefs.buffStrategy);
    world.paused = false;
    btnPause.textContent = '暂停';
    btnThPause.textContent = '暂停';
    btnModeSandbox.classList.toggle('active', mode === 'sandbox');
    btnModeArcade.classList.toggle('active', mode === 'arcade');
    sandboxLevelRow.classList.toggle('hidden', mode !== 'sandbox');
    sandboxHpRow.classList.toggle('hidden', mode !== 'sandbox');
    arcadePresetRow.classList.toggle('hidden', mode !== 'arcade');
    touhouPanel.classList.toggle('hidden', mode !== 'touhou');

    document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === world.autoPlayPreset);
    });
    btnAutoOd.textContent = `自动秘仪: ${world.autoOverdrive ? '开' : '关'}`;
    btnAutoOd.classList.toggle('active', world.autoOverdrive);
    syncDynamicPanels(world.getHudTelemetry());
  }

  let lastBombCutinTickSeen = -1;
  let devUnlockActive = loadDevUnlockFlag();
  let secretBadgeClicks = 0;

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
      ? (IS_DEV_BUILD ? 'DEV · 全内容可测' : '🔓 隐藏开关已开')
      : (IS_DEV_BUILD ? '发布版预览 · 锁定' : '发布版');
    devModePillEl.style.opacity = (!IS_DEV_BUILD && !devUnlockActive) ? '0.45' : '1';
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

    // Strict runtime isolation when switching to Release-locked state!
    if (!devUnlockActive) {
      if (!document.getElementById('utab-lab')!.classList.contains('hidden')) {
        openUtilityTab('stats');
      }
      if (world.mode === 'sandbox') {
        arcadeSessionActive = false;
        world.reset('arcade');
        world.paused = true;
        document.body.dataset.mode = 'arcade';
        startOverlay.classList.remove('hidden');
        updateHud(world.getHudTelemetry());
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
    touhouRunUsedAi = autoPilotEnabled;
    lastBossCutinKey = '';
    lastResultModalKey = '';
    lastTouhouPhase = '';
    lastTouhouClearRecordKey = '';
    lastBombCutinTickSeen = -1;
    btnModeSandbox.classList.remove('active');
    btnModeArcade.classList.remove('active');
    sandboxLevelRow.classList.add('hidden');
    sandboxHpRow.classList.add('hidden');
    arcadePresetRow.classList.add('hidden');
    touhouPanel.classList.remove('hidden');
    updateHud(world.getHudTelemetry());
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
    lastBossCutinKey = '';
    document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.labsim === 'touhou');
    });
    updateHud(world.getHudTelemetry());
  }

  let renderedEvoOfferKey = '';
  function handleEvolutionChoice(idx: number): boolean {
    if (world.pendingAscendedChoices) {
      const ok = world.chooseAscendedReward(idx);
      if (ok) {
        renderedEvoOfferKey = '';
        evolutionModal.classList.add('hidden');
        audio.setState(false, snapshot.majorEncounterActive, snapshot.tierLevel);
        persistArcadeIfNeeded('进阶大招');
        syncDynamicPanels(world.getHudTelemetry());
      }
      return ok;
    }
    if (!world.evolution.pendingChoices) return false;
    const ok = world.chooseEvolution(idx);
    if (ok) {
      renderedEvoOfferKey = '';
      evolutionModal.classList.add('hidden');
      audio.setState(false, snapshot.majorEncounterActive, snapshot.tierLevel);
      persistArcadeIfNeeded('进化');
      syncDynamicPanels(world.getHudTelemetry());
    }
    return ok;
  }

  function renderEvolutionModal(tel: HudTelemetry): void {
    const isAscendedCeremony = !!(tel.pendingAscendedChoices && tel.pendingAscendedChoices.length > 0);
    const choices = isAscendedCeremony ? tel.pendingAscendedChoices : tel.pendingEvolutionChoices;
    if (!choices || choices.length === 0) {
      if (!evolutionModal.classList.contains('hidden')) {
        evolutionModal.classList.add('hidden');
        renderedEvoOfferKey = '';
      }
      return;
    }
    const key = (isAscendedCeremony ? 'ASC:' : 'EVO:') + choices.map((c) => c.choiceId).join('|');
    if (key === renderedEvoOfferKey) return;
    renderedEvoOfferKey = key;

    const modalTitle = evolutionModal.querySelector('h2');
    if (modalTitle) {
      modalTitle.textContent = isAscendedCeremony
        ? `★ 大 Boss 突破仪式 · 免费挑选进阶重装 (${tel.ascendedWeaponsEquipped + 1}/${tel.ascendedWeaponCap})`
        : '✦ 重要武装晋升 · 三选一';
    }

    input.clearAll();
    audio.setState(true, snapshot.majorEncounterActive, snapshot.tierLevel);
    evoCardsEl.innerHTML = '';
    choices.forEach((c, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'evo-card';
      card.style.setProperty('--c-col', cssColor(c.colorHex));
      card.innerHTML = `
        <div class="evo-card-top">
          <span class="evo-key">${idx + 1}</span>
          <span class="evo-tag">${c.tag}</span>
        </div>
        <div class="evo-title">${c.title}</div>
        <div class="evo-desc">${c.description}</div>
      `;
      card.addEventListener('click', () => {
        audio.unlock();
        handleEvolutionChoice(idx);
      });
      evoCardsEl.append(card);
    });
    evolutionModal.classList.remove('hidden');
  }

  function applyPreset(preset: 'all' | 'prism_tesla' | 'astral'): void {
    if (world.mode !== 'sandbox') return;
    audio.unlock();
    if (preset === 'all') {
      world.enableAllWeapons(true);
    } else if (preset === 'prism_tesla') {
      world.enableAllWeapons(false);
      world.toggleWeapon('weapon.prism_cannon');
      world.toggleWeapon('weapon.arc_cannon');
    } else {
      world.enableAllWeapons(false);
      world.toggleWeapon('weapon.sakura_dance');
      world.toggleWeapon('weapon.star_kaleidoscope');
      world.toggleWeapon('weapon.spirit_orbs');
      world.toggleWeapon('weapon.starlight_pulse');
    }
    syncDynamicPanels(world.getHudTelemetry());
  }

  // ---- Build Weapon & Synergy DOM ONCE ----
  interface WeaponCardRefs {
    readonly item: HTMLDivElement;
    readonly lvEl: HTMLSpanElement;
    readonly lockEl: HTMLDivElement;
    readonly slotTagEl: HTMLSpanElement;
    readonly upRow: HTMLDivElement;
    readonly upBtn: HTMLButtonElement;
    readonly branchRow: HTMLDivElement | null;
    readonly branchBtns: HTMLButtonElement[];
  }
  interface SynergyCardRefs {
    readonly item: HTMLDivElement;
    readonly titleEl: HTMLSpanElement;
  }

  const weaponRefs: WeaponCardRefs[] = [];
  const synergyRefs: SynergyCardRefs[] = [];

  function mountStaticPanels(tel: HudTelemetry): void {
    weaponListEl.innerHTML = '';
    weaponRefs.length = 0;

    for (const w of tel.weapons) {
      const col = cssColor(w.colorHex);
      const item = document.createElement('div');
      item.className = 'weapon-item';
      item.style.setProperty('--w-col', col);

      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.className = 'weapon-top weapon-toggle';
      const leftSpan = document.createElement('span');
      leftSpan.className = 'weapon-name-wrap';
      const slotTagEl = document.createElement('span');
      slotTagEl.className = `weapon-slot-tag ${w.slotClass}`;
      slotTagEl.textContent = w.slotClass === 'ascended' ? '进阶' : '副武';
      leftSpan.innerHTML = `<span class="weapon-dot"></span><span>${w.name}</span>`;
      leftSpan.append(slotTagEl);
      const lvEl = document.createElement('span');
      lvEl.className = 'weapon-lv';
      topBtn.append(leftSpan, lvEl);

      topBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        topBtn.blur();
        audio.unlock();
        input.clearAll();
        world.toggleWeapon(w.id);
        syncDynamicPanels(world.getHudTelemetry());
      });
      item.append(topBtn);

      const lockEl = document.createElement('div');
      lockEl.className = 'weapon-lock-note hidden';
      item.append(lockEl);

      const upRow = document.createElement('div');
      upRow.className = 'weapon-action-row hidden';
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'manual-up-btn';
      upBtn.textContent = '+1';
      upBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        upBtn.blur();
        audio.unlock();
        if (world.manualUpgradeWeapon(w.id, 1) > 0) {
          syncDynamicPanels(world.getHudTelemetry());
        }
      });
      upRow.append(upBtn);
      item.append(upRow);

      let branchRow: HTMLDivElement | null = null;
      const branchBtns: HTMLButtonElement[] = [];
      if (w.branches.length > 0) {
        branchRow = document.createElement('div');
        branchRow.className = 'branch-row';
        w.branches.forEach((b, bIdx) => {
          const bBtn = document.createElement('button');
          bBtn.type = 'button';
          bBtn.className = 'branch-btn';
          bBtn.textContent = b.shortTag;
          bBtn.title = `${b.name}：${b.description}`;
          bBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            bBtn.blur();
            audio.unlock();
            input.clearAll();
            if (world.mode === 'sandbox') {
              world.unlockWeaponBranch(w.id, bIdx, true);
              syncDynamicPanels(world.getHudTelemetry());
            }
          });
          branchRow!.append(bBtn);
          branchBtns.push(bBtn);
        });
        item.append(branchRow);
      }

      weaponListEl.append(item);
      weaponRefs.push({ item, lvEl, lockEl, slotTagEl, upRow, upBtn, branchRow, branchBtns });
    }

    synergyListEl.innerHTML = '';
    synergyRefs.length = 0;
    for (const s of tel.synergies) {
      const item = document.createElement('div');
      item.className = 'syn-item';
      item.style.setProperty('--s-col', cssColor(s.colorHex));
      const head = document.createElement('div');
      head.className = 'syn-head';
      const titleEl = document.createElement('span');
      const reqEl = document.createElement('span');
      reqEl.className = 'syn-req';
      reqEl.textContent = s.requirementLabel;
      head.append(titleEl, reqEl);
      const desc = document.createElement('div');
      desc.className = 'syn-desc';
      desc.textContent = s.description;
      item.append(head, desc);
      synergyListEl.append(item);
      synergyRefs.push({ item, titleEl });
    }

    syncDevReleaseUi();
    syncDynamicPanels(tel);
  }

  let lastLoadoutSummaryHtml = '';

  arcadeLoadoutSummaryEl.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-sig-up]');
    if (!target) return;
    e.stopPropagation();
    target.blur();
    audio.unlock();
    const times = Number(target.dataset.sigUp) || 1;
    if (world.manualUpgradeSignature(times) > 0) {
      syncDynamicPanels(world.getHudTelemetry());
    }
  });

  function syncDynamicPanels(tel: HudTelemetry): void {
    if (tel.mode === 'arcade') {
      const sig = tel.characterSignature;
      const sigCol = cssColor(sig.colorHex);
      const overflowNote = sig.overflowDmgMul > 1.02 ? ` · 溢出转伤 ×${sig.overflowDmgMul.toFixed(2)}` : '';
      const nextBossHint = tel.nextAscendedBossDepth > 0 ? `过${tel.nextAscendedBossDepth}层Boss+1` : '已全满';
      const upCls = sig.canAffordUpgrade ? 'manual-up-btn affordable' : 'manual-up-btn';
      const summaryHtml = `
        <div class="sig-weapon-card" style="--sig-col:${sigCol}">
          <div class="sig-weapon-head">
            <span>★ ${sig.weaponName} · Lv.${sig.level}</span>
            <span class="sig-weapon-badge">${sig.passiveTag}</span>
          </div>
          <div class="sig-weapon-meta">
            <span>专属主武 (${sig.displayName.split(' ')[0]})</span>
            <span>节拍 ${sig.effectiveCdSec.toFixed(2)}s${overflowNote}</span>
          </div>
          <div class="sig-weapon-actions">
            <button type="button" data-sig-up="1" class="${upCls}" ${sig.canAffordUpgrade ? '' : 'disabled'}>+1 (${sig.upgradeCostText}GP)</button>
            <button type="button" data-sig-up="5" class="${upCls}" ${sig.canAffordUpgrade ? '' : 'disabled'}>+5</button>
          </div>
        </div>
        <div class="slot-quota-row">
          <div class="slot-quota-pill"><span>副武器槽</span><strong>${tel.subWeaponsEquipped}/${tel.subWeaponCap} (上限3)</strong></div>
          <div class="slot-quota-pill ascended"><span>进阶槽(${nextBossHint})</span><strong>${tel.ascendedWeaponsEquipped}/${tel.ascendedWeaponCap}</strong></div>
        </div>
      `;
      if (summaryHtml !== lastLoadoutSummaryHtml) {
        lastLoadoutSummaryHtml = summaryHtml;
        arcadeLoadoutSummaryEl.innerHTML = summaryHtml;
      }
    }

    for (let i = 0; i < tel.weapons.length; i++) {
      const w = tel.weapons[i]!;
      const ref = weaponRefs[i];
      if (!ref) continue;
      const visible = activeWeaponFilter === 'all' || w.slotClass === activeWeaponFilter;
      ref.item.classList.toggle('hidden', !visible);
      ref.item.classList.toggle('active', w.owned && w.enabled);
      const isLocked = tel.mode === 'arcade' && !!w.lockedReason && !(w.owned && w.enabled);
      ref.item.classList.toggle('locked', isLocked);

      const slotTagText = w.slotClass === 'ascended'
        ? (tel.mode === 'arcade' ? `进阶 ${w.effectiveCdSec.toFixed(1)}s` : '进阶')
        : '副武';
      if (ref.slotTagEl.textContent !== slotTagText) ref.slotTagEl.textContent = slotTagText;

      const statusText = w.owned
        ? (w.enabled ? `Lv.${w.level}` : '已停用 (点击装备)')
        : isLocked
          ? '🔒 未解锁'
          : (w.isTarget ? `攒钱中 (${w.unlockCost}GP)` : `解锁 ${w.unlockCost}GP`);
      if (ref.lvEl.textContent !== statusText) ref.lvEl.textContent = statusText;

      ref.lockEl.classList.toggle('hidden', !isLocked);
      if (isLocked && ref.lockEl.textContent !== `🔒 ${w.lockedReason}`) {
        ref.lockEl.textContent = `🔒 ${w.lockedReason}`;
      }

      const showManualUp = tel.mode === 'arcade' && !isLocked && (w.owned || w.canAffordUpgrade);
      ref.upRow.classList.toggle('hidden', !showManualUp);
      if (showManualUp) {
        const nextLabel = w.owned ? `+1 (${w.upgradeCostText}GP)` : `立即解锁 (${w.upgradeCostText}GP)`;
        if (ref.upBtn.textContent !== nextLabel) ref.upBtn.textContent = nextLabel;
        ref.upBtn.disabled = !w.canAffordUpgrade;
        ref.upBtn.classList.toggle('affordable', w.canAffordUpgrade);
      }

      if (ref.branchRow) {
        const showBranches = tel.mode === 'sandbox' || w.owned;
        ref.branchRow.classList.toggle('hidden', !showBranches);
        for (let b = 0; b < ref.branchBtns.length; b++) {
          const unlocked = (w.branchMask & (1 << b)) !== 0;
          const btn = ref.branchBtns[b]!;
          btn.classList.toggle('selected', unlocked);
          const tag = w.branches[b]!.shortTag;
          const label = unlocked ? `✦${tag}` : tag;
          if (btn.textContent !== label) btn.textContent = label;
        }
      }
    }

    for (let i = 0; i < tel.synergies.length; i++) {
      const s = tel.synergies[i]!;
      const ref = synergyRefs[i];
      if (!ref) continue;
      ref.item.classList.toggle('active', s.active);
      const nextTitle = `${s.active ? '✦ ' : ''}${s.name}`;
      if (ref.titleEl.textContent !== nextTitle) ref.titleEl.textContent = nextTitle;
    }
  }

  function renderPrestigeTab(tel: HudTelemetry): void {
    const p = tel.prestige;
    lblPrestigeShards.textContent = String(p.shards);
    lblPrestigeMeta.textContent = `累计重构 ${p.rebirthCount} 次 · 历史总结晶 ${p.totalShardsEarned}`;
    if (p.canRebirth) {
      lblPrestigeHint.textContent = `当前第 ${tel.depth} 层，重构可获得 +${p.pendingShards} 棱镜结晶`;
      btnDoPrestige.disabled = false;
      btnDoPrestige.textContent = `✨ 立即重构 (+${p.pendingShards} 结晶)`;
    } else {
      lblPrestigeHint.textContent = tel.mode === 'arcade'
        ? `推进至 50 层以上解锁重构（当前 ${tel.depth}/50 层）`
        : '请在【增量推进】模式中推进至 50 层以上触发重构';
      btnDoPrestige.disabled = true;
      btnDoPrestige.textContent = '✨ 未达 50 层';
    }

    prestigeUpgradeListEl.innerHTML = '';
    for (const def of PRESTIGE_UPGRADE_DEFS) {
      const lv = p.upgrades[def.key] ?? 0;
      const maxed = lv >= def.maxLevel;
      const cost = getPrestigeUpgradeCost(def, lv);
      const canBuy = !maxed && p.shards >= cost;
      const card = document.createElement('div');
      card.className = 'prestige-card';
      card.innerHTML = `
        <div class="prestige-card-head">
          <span style="color:${cssColor(def.colorHex)}">${def.name}</span>
          <span>Lv.${lv}/${def.maxLevel}</span>
        </div>
        <p>${def.description}</p>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mini-btn ${canBuy ? 'gold' : ''}`;
      btn.disabled = !canBuy;
      btn.textContent = maxed ? '✓ 已满级' : `升级 (${cost} 结晶)`;
      btn.addEventListener('click', () => {
        audio.unlock();
        if (world.buyPrestigeUpgrade(def.key)) {
          persistArcadeIfNeeded('重构升级');
          renderPrestigeTab(world.getHudTelemetry());
        }
      });
      card.append(btn);
      prestigeUpgradeListEl.append(card);
    }
  }

  let lastSpellArchiveRenderKey = '';
  let lastTouhouRecordHtml = '';
  let lastTouhouTopHtml = '';
  let lastIncTopHtml = '';
  let lastWeaponDpsHtml = '';

  spellArchiveGridEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-practice-spell]');
    if (!btn || !btn.dataset.practiceSpell) return;
    e.stopPropagation();
    launchSpellPractice(btn.dataset.practiceSpell);
  });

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

    // Touhou 4-Difficulty + Extra 7 records with separated Manual vs AI badges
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

    const resolveCharName = (id: string): string =>
      (rosterManifest ? findRosterCharacter(rosterManifest, id)?.name : null) ?? id;
    const resolveWeaponShort = (id: string): string => {
      const idx = catalog.weaponById.get(id);
      return idx !== undefined ? (catalog.weapons[idx]?.shortName ?? id) : id;
    };
    const fmtShortDate = (tsSec: number): string => {
      const d = new Date(tsSec * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const renderTouhouTopRow = (r: (typeof archive.touhouManualTop)[number], rankLabel: string, isAi: boolean): string => {
      const badges: string[] = [];
      if (r.flags & TOUHOU_BADGE_1CC) badges.push('<span class="hof-badge">1CC</span>');
      if (r.flags & TOUHOU_BADGE_FS) badges.push('<span class="hof-badge">FS</span>');
      if (r.flags & TOUHOU_BADGE_EX) badges.push('<span class="hof-badge cyan">EX</span>');
      return `
        <div class="hof-row ${isAi ? 'is-ai' : ''}">
          <div class="hof-main">
            <span class="hof-rank">${rankLabel}</span>
            <span class="hof-score ${isAi ? 'cyan' : 'gold'}">${r.score.toLocaleString()}</span>
            <span>${escapeHtml(resolveCharName(r.char))} · ${escapeHtml(r.diff)}</span>
            ${badges.join('')}
          </div>
          <span class="hof-meta">符卡 ${r.spell[0]}/${r.spell[1]} · 擦${r.graze} · ${fmtShortDate(r.ts)}</span>
        </div>`;
    };
    const thRows: string[] = archive.touhouManualTop.map((r, i) => renderTouhouTopRow(r, `#${i + 1}`, false));
    if (archive.touhouAiBest) {
      thRows.push(renderTouhouTopRow(archive.touhouAiBest, '🤖AI', true));
    }
    const nextTouhouTopHtml = thRows.length > 0
      ? thRows.join('')
      : '<div class="hof-empty">暂无东方通关记录（手动通关计入 Top-10，AI 观战仅记最高 1 条）</div>';
    if (nextTouhouTopHtml !== lastTouhouTopHtml) {
      lastTouhouTopHtml = nextTouhouTopHtml;
      touhouTopListEl.innerHTML = nextTouhouTopHtml;
    }

    const nextIncTopHtml = archive.incrementalTop.length > 0
      ? archive.incrementalTop.map((r, i) => {
          const mvpText = r.mvpW.length > 0 ? r.mvpW.map(resolveWeaponShort).join('+') : '主武';
          const durMin = Math.floor(r.dur / 60);
          const durSec = r.dur % 60;
          const durStr = durMin > 0 ? `${durMin}m${String(durSec).padStart(2, '0')}s` : `${durSec}s`;
          return `
            <div class="hof-row ${r.auto ? 'is-ai' : ''}">
              <div class="hof-main">
                <span class="hof-rank">#${i + 1}</span>
                <span class="hof-score cyan">第${r.depth}层</span>
                <span>${escapeHtml(resolveCharName(r.char))} · ${escapeHtml(mvpText)}</span>
                <span class="hof-badge ${r.auto ? 'cyan' : ''}">${r.auto ? '托管' : '手操'}</span>
              </div>
              <span class="hof-meta">GP ${formatBigNum(r.gp[0], r.gp[1])} · ${durStr} · ${fmtShortDate(r.ts)}</span>
            </div>`;
        }).join('')
      : '<div class="hof-empty">暂无增量通关/重构记录（每达 50 层里程碑或棱镜重构自动收录 Top-10）</div>';
    if (nextIncTopHtml !== lastIncTopHtml) {
      lastIncTopHtml = nextIncTopHtml;
      incrementalTopListEl.innerHTML = nextIncTopHtml;
    }

    // 18 Main + 8 Extra Spell Card Collection + One-Click Lab Practice!
    // Only rebuild DOM when spells/lock state actually changes so 100ms HUD ticks never destroy buttons mid-click!
    const unlocked = isExtraUnlocked();
    const visibleSpells = unlocked ? ALL_TOUHOU_SPELLS_WITH_EXTRA : ALL_TOUHOU_SPELLS;
    const seenSet = new Set(archive.spellsSeen);
    const manualCapSet = new Set(archive.spellsCaptured);
    const aiCapSet = new Set(archive.aiSpellsCaptured);
    const manualCount = visibleSpells.filter((sp) => manualCapSet.has(sp.spellId)).length;
    const aiOnlyCount = visibleSpells.filter((sp) => !manualCapSet.has(sp.spellId) && aiCapSet.has(sp.spellId)).length;
    lblSpellBookCount.textContent = aiOnlyCount > 0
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
          ? (aiCap ? '🎮 手动收取 · 🤖 AI已收' : '🎮 手动无伤收取')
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

  function syncTouhouArchive(tel: HudTelemetry): void {
    const th = tel.touhou;
    if (!th || tel.mode !== 'touhou' || th.practiceSpellId !== null) return;
    if (autoPilotEnabled && startOverlay.classList.contains('hidden')) {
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

    // Zero in-combat disk I/O: flush Touhou archive ONLY on Boss clear / stage_clear / victory / game_over!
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
    if (phaseChanged && (th.stagePhase === 'stage_clear' || th.stagePhase === 'victory' || th.stagePhase === 'game_over')) {
      flushArchiveIfDirty();
    }
  }

  function updateHud(tel: HudTelemetry): void {
    syncTouhouArchive(tel);

    // 1. Update Incremental / Lab Right Panel
    valDepth.textContent = String(tel.depth);
    valMilestone.textContent = tel.farmCurrentDepth ? `驻留刷层中 (${tel.nextMilestone}层门)` : `目标 ${tel.nextMilestone} 层`;
    valDps.textContent = tel.dpsText;
    valGp.textContent = `GP ${tel.gpText}`;
    valGraze.textContent = `×${tel.grazeMult.toFixed(2)}`;
    valGrazeCnt.textContent = `${tel.grazeCount} 次${tel.focusActive ? ' · 精准中' : ''}`;
    valScale.textContent = `${tel.playerBulletCount} 弹`;
    valBeams.textContent = `光束 ${tel.beamCount} · 球 ${tel.pickupCount}`;
    barOverdrive.style.width = `${Math.round(tel.overdriveFrac * 100)}%`;

    // Hit Warning Pips (replaces HP/Shield bars!)
    const inCease = tel.ceasefireTicks > 0;
    const pipsHtml = Array.from({ length: tel.hitWarnMax }, (_, i) => {
      const cls = inCease ? 'hitwarn-pip ceasefire' : (i < tel.hitWarnCount ? 'hitwarn-pip hit' : 'hitwarn-pip');
      return `<span class="${cls}"></span>`;
    }).join('');
    if (hitwarnPipsEl.innerHTML !== pipsHtml) hitwarnPipsEl.innerHTML = pipsHtml;
    const warnStatus = inCease
      ? `⚡ 停火 ${(tel.ceasefireTicks / 60).toFixed(1)}s`
      : tel.hitWarnCount > 0
        ? `${tel.hitWarnCount}/${tel.hitWarnMax} (-${Math.round(tel.debuffDamagePenaltyFrac * 100)}%攻)`
        : `0/${tel.hitWarnMax} · 满火力`;
    if (hitwarnStatusEl.textContent !== warnStatus) hitwarnStatusEl.textContent = warnStatus;
    ceasefireBarRow.classList.toggle('hidden', !inCease);
    if (inCease) {
      barCeasefire.style.width = `${Math.round((tel.ceasefireTicks / Math.max(1, tel.ceasefireTotalTicks)) * 100)}%`;
    }

    btnFarmDepth.textContent = tel.farmCurrentDepth ? '推进: 驻留刷层' : '推进: 自动破层';
    btnFarmDepth.classList.toggle('active', tel.farmCurrentDepth);
    btnOpenPrestige.textContent = tel.prestige.canRebirth
      ? `✨ 重构 (+${tel.prestige.pendingShards}晶)`
      : `✨ 棱镜重构 (${tel.prestige.shards}晶)`;
    btnOpenPrestige.classList.toggle('active', tel.prestige.canRebirth);

    // 2. Portrait Top Bar adapts per mode
    const th = tel.touhou;
    if (th && tel.mode === 'touhou') {
      ptMetric1Lbl.textContent = `S${th.stageNumber}`;
      ptDepth.textContent = `★${th.spareLives}`;
      ptMs.textContent = ` ✦${th.bombs}`;
      ptMetric2Lbl.textContent = 'P';
      ptKills.textContent = th.power.toFixed(2);
      ptGraze.textContent = String(tel.grazeCount);
    } else {
      ptMetric1Lbl.textContent = '层';
      ptDepth.textContent = String(tel.depth);
      ptMs.textContent = `/${tel.nextMilestone}`;
      ptMetric2Lbl.textContent = '受击';
      ptKills.textContent = inCease ? '停火' : `${tel.hitWarnCount}/${tel.hitWarnMax}`;
      ptGraze.textContent = `×${tel.grazeMult.toFixed(2)}`;
    }

    // 3. Touhou Arcade Panel & Overlays
    if (th) {
      const rec = getTouhouRecordForRun(archive, th.difficulty, th.isExtra);
      const trackHiScore = touhouRunUsedAi ? rec.aiHiScore : rec.hiScore;
      thDiffBadge.textContent = `东方 · ${th.difficultyLabel}`;
      thStageTitle.textContent = th.practiceSpellId ? `单卡练习 · Stage ${th.stageNumber}` : th.stageTitle;
      thStageSub.textContent = th.stageSubtitle;
      thHiScoreLabelEl.textContent = touhouRunUsedAi ? 'AI HISCORE' : 'HISCORE';
      thHiScoreEl.textContent = formatScore9(Math.max(trackHiScore, th.score));
      thScoreEl.textContent = formatScore9(th.score);
      thLivesStars.textContent = '★'.repeat(Math.max(0, th.spareLives)) || '— (最后一条命!)';
      thLifePieces.textContent = `${'●'.repeat(th.lifePieces)}${'○'.repeat(3 - th.lifePieces)} ${th.lifePieces}/3`;
      thBombsStars.textContent = '✦'.repeat(Math.max(0, th.bombs)) || '—';
      thBombPieces.textContent = `${'●'.repeat(th.bombPieces)}${'○'.repeat(3 - th.bombPieces)} ${th.bombPieces}/3`;
      thPowerEl.textContent = `${th.power.toFixed(2)} / 4.00`;
      thPowerFill.style.width = `${Math.round(((th.power - 1) / 3) * 100)}%`;
      thGrazeEl.textContent = String(tel.grazeCount);
      thSpellsEl.textContent = `${th.spellsCapturedRun}/${th.spellsSeenRun}`;

      // Spell Card Result Toast
      if (th.lastSpellResultText) {
        touhouSpellResultEl.classList.remove('hidden');
        touhouSpellResultEl.classList.toggle('failed', !th.lastSpellResultSuccess);
        touhouSpellResultEl.textContent = th.lastSpellResultText;
      } else {
        touhouSpellResultEl.classList.add('hidden');
      }

      // Pre-Boss 2-Line Dialogue Box (tier-matched overflowing standing portrait!)
      if (th.stagePhase === 'dialogue' && th.dialogueSpeaker) {
        touhouDialogueEl.classList.remove('hidden');
        const isBossSpeaking = th.dialogueSpeaker === 'boss';
        touhouDialogueEl.classList.toggle('speaker-player', !isBossSpeaking);
        const speakerChar = isBossSpeaking
          ? (rosterManifest ? findRosterCharacter(rosterManifest, th.bossCharacterId) : null)
          : getActivePlayerChar();
        const speakerTier: PixelRosterTier = isBossSpeaking ? th.bossTier : prefs.playerTier;
        const rimHex = speakerChar ? cssColor(speakerChar.magicCircleRimHex) : (isBossSpeaking ? '#facc15' : '#4ec0ff');
        const coreHex = speakerChar ? cssColor(speakerChar.magicCircleCoreHex) : '#f8fafc';
        touhouDialogueEl.style.setProperty('--dlg-rim', rimHex);
        touhouDialogueEl.style.setProperty('--dlg-core', coreHex);
        if (speakerChar) {
          const portUrl = resolveCharacterPortraitUrl(speakerChar, speakerTier);
          if (portUrl && touhouDlgPortraitEl.getAttribute('src') !== portUrl) {
            touhouDlgPortraitEl.src = portUrl;
          }
          touhouDlgPortraitEl.alt = speakerChar.name;
        }
        const dlgProgress = th.dialogueTotalLines > 1 ? ` (${th.dialogueLineIndex + 1}/${th.dialogueTotalLines})` : '';
        touhouDlgTagEl.textContent = isBossSpeaking
          ? (th.isExtra
              ? `✦ EXTRA BOSS · ${TIER_LABELS[speakerTier]}${dlgProgress}`
              : `✦ STAGE ${th.stageNumber} BOSS · ${TIER_LABELS[speakerTier]}${dlgProgress}`)
          : `✦ 自机对话 · ${TIER_LABELS[speakerTier]}${dlgProgress}`;
        touhouDlgSpeakerEl.textContent = isBossSpeaking
          ? th.bossDisplayName
          : (speakerChar?.name ?? '自机');
        touhouDlgTextEl.textContent = th.dialogueText;
      } else {
        touhouDialogueEl.classList.add('hidden');
      }

      // Stage Clear / Game Over / 1CC Victory Scorecard Modal
      if (th.lastBombCutinTick > 0 && th.lastBombCutinTick !== lastBombCutinTickSeen) {
        lastBombCutinTickSeen = th.lastBombCutinTick;
        showPlayerOverdriveCutin('✦ 灵击宣言 · SPELL BOMB', th.lastBombCutinName, th.lastBombCutinColor);
      }

      const showRes = tel.mode === 'touhou' && (th.stagePhase === 'game_over' || th.stagePhase === 'victory');
      if (showRes) {
        const resKey = `${th.stagePhase}:${th.stageNumber}:${th.score}:${th.continueCount}:${touhouRunUsedAi ? 1 : 0}`;
        if (resKey !== lastResultModalKey) {
          lastResultModalKey = resKey;
          input.clearAll();
          const modeTagPrefix = touhouRunUsedAi ? '🤖 AI 观战 · ' : '🎮 手动挑战 · ';
          if (th.stagePhase === 'victory') {
            const baseBadge = th.endingBadge || (th.continued ? 'ALL CLEAR' : '★ ALL CLEAR · 1CC ★');
            thResBadge.textContent = `${modeTagPrefix}${baseBadge}`;
            thResTitle.textContent = touhouRunUsedAi
              ? (th.continued ? '🤖 AI 观战通关（续关）' : (th.isExtra ? '🤖 AI 观战 · Extra 7面一币制霸！' : '🤖 AI 观战 · 6 面一币通关（AI 1CC）！'))
              : (th.endingTitle || (th.continued ? '6 面全破关！（续关通关）' : '恭喜手动一币通关（1CC）！'));
            if (th.endingLines && th.endingLines.length > 0) {
              thResEnding.innerHTML = th.endingLines.map((line) => `<p>${line}</p>`).join('');
              thResEnding.classList.remove('hidden');
            } else {
              thResEnding.classList.add('hidden');
            }
            btnThContinue.classList.add('hidden');
          } else {
            thResBadge.textContent = `${modeTagPrefix}${th.isExtra ? 'GAME OVER · EXTRA 7面' : `GAME OVER · Stage ${th.stageNumber}`}`;
            thResTitle.textContent = '残机耗尽！要续关再战吗？';
            thResEnding.classList.add('hidden');
            btnThContinue.classList.remove('hidden');
          }
          btnThNextStage.classList.add('hidden');
          const modePillHtml = touhouRunUsedAi
            ? '<span class="th-res-mode-pill ai">🤖 AI 观战代打（独立计入 AI 档案）</span>'
            : '<span class="th-res-mode-pill manual">🎮 玩家纯手动（计入手通档案）</span>';
          thResStats.innerHTML = `
            <div class="th-res-mode-row">通关模式：${modePillHtml}</div>
            <div>难度：<strong>${th.isExtra ? 'Extra 7面 · 极限' : th.difficultyLabel}</strong></div>
            <div>最终得分：<strong class="gold">${th.score.toLocaleString()}</strong></div>
            <div>符卡收取：<strong class="cyan">${th.spellsCapturedRun} / ${th.spellsSeenRun}</strong></div>
            <div>总擦弹：<strong class="pink">${tel.grazeCount}</strong></div>
            <div>续关次数：<strong>${th.continueCount}</strong></div>
            <div>剩余残机/雷：<strong>★${th.spareLives} / ✦${th.bombs}</strong></div>
          `;
          touhouResultModal.classList.remove('hidden');
        }
      } else if (!touhouResultModal.classList.contains('hidden')) {
        touhouResultModal.classList.add('hidden');
        lastResultModalKey = '';
      }
    } else {
      touhouSpellResultEl.classList.add('hidden');
      touhouDialogueEl.classList.add('hidden');
    }

    // 4. Boss Banner + Q-tier Forced Touhou Boss Appearance + Cut-In
    if (tel.bossActive) {
      let bossChar: PixelRosterCharacter | null = null;
      let forceTier: PixelRosterTier | undefined;
      if (th && rosterManifest) {
        bossChar = findRosterCharacter(rosterManifest, th.bossCharacterId);
        forceTier = th.bossTier; // Confirmed Q-tier for all 6 Touhou Stage Bosses!
      } else {
        bossChar = getActiveBossChar(tel.bossName, tel.depth);
        if (tel.bossName.includes('糖包') || tel.bossName.includes('降智龙')) {
          forceTier = 'q';
        }
      }
      if (bossChar) {
        applyBossAppearance(bossChar, false, forceTier);
      }
      const bossPrefix = tel.bossName.split('·')[0]?.trim() || tel.bossName;
      const bossDisplayName = th ? th.bossDisplayName : (bossChar ? `${bossPrefix} · ${bossChar.name}` : tel.bossName);

      bossBanner.classList.remove('hidden');
      bossBanner.classList.toggle('is-invuln', tel.bossInvulnerable);
      bossNameEl.textContent = bossDisplayName;
      bossPhaseEl.textContent = tel.bossPhaseLabel;
      bossHpFill.style.width = `${Math.round(tel.bossHpFrac * 100)}%`;

      if (th && th.isSpellCard) {
        bossSpellBadgeEl.classList.remove('hidden');
        bossSpellBadgeEl.classList.toggle('failed', th.spellFailed);
        bossSpellBadgeEl.textContent = th.spellFailed ? 'BONUS FAILED' : `BONUS ${th.spellBonusValue.toLocaleString()}`;
      } else {
        bossSpellBadgeEl.classList.add('hidden');
      }

      const cutinKey = `${tel.bossName}#${tel.bossPhaseIndex}#${bossChar?.id ?? ''}#${th?.bossTier ?? ''}#${th?.spellId ?? ''}`;
      if (cutinKey !== lastBossCutinKey) {
        lastBossCutinKey = cutinKey;
        const shouldCutin = prefs.cutinsEnabled && (!th || th.isSpellCard || tel.bossPhaseIndex === 0);
        if (shouldCutin) {
          showBossCutin(bossChar, bossDisplayName, tel.bossPhaseLabel, false, forceTier ?? prefs.playerTier);
        }
      }
    } else {
      bossBanner.classList.add('hidden');
      bossBanner.classList.remove('is-invuln');
      bossSpellBadgeEl.classList.add('hidden');
      lastBossCutinKey = '';
    }

    if (tel.spellBannerAlpha > 0.02 && tel.spellBannerText) {
      spellBanner.classList.remove('hidden');
      spellBanner.textContent = tel.spellBannerText;
      spellBanner.style.opacity = tel.spellBannerAlpha.toFixed(2);
    } else {
      spellBanner.classList.add('hidden');
    }

    // 5. Evolution Modal (Incremental / Lab only)
    const evoText = tel.mode === 'sandbox'
      ? `测试进化三选一`
      : `进化三选一 ◆${tel.evolutionCredits}/${tel.maxEvolutionCredits}`;
    if (btnEvolution.textContent !== evoText) btnEvolution.textContent = evoText;
    btnEvolution.classList.toggle('active', tel.evolutionCredits > 0);
    let evoTel = tel;
    const shouldAutoPopModal =
      tel.mode === 'arcade' &&
      !tel.pendingEvolutionChoices &&
      !world.paused &&
      ((tel.autoEvolutionMode === 'important' && tel.hasImportantEvolution) ||
        (tel.autoEvolutionMode === 'modal' && tel.evolutionCredits > 0));
    if (shouldAutoPopModal) {
      if (world.openEvolutionModal(false)) {
        evoTel = world.getHudTelemetry();
      }
    }
    if (autoPilotEnabled && evoTel.mode === 'arcade' && evoTel.pendingEvolutionChoices) {
      world.chooseEvolution(0);
      evoTel = world.getHudTelemetry();
    }
    renderEvolutionModal(evoTel);
    autopilotBadge.classList.toggle('hidden', !autoPilotEnabled || !startOverlay.classList.contains('hidden'));
    if (autoPilotEnabled) {
      autopilotTacticEl.textContent = autoPilot.tactic;
    }

    if (lblAutoLast.textContent !== tel.lastAutoPurchaseText) lblAutoLast.textContent = tel.lastAutoPurchaseText;
    if (lblAutoNext.textContent !== tel.nextAutoPurchaseText) lblAutoNext.textContent = tel.nextAutoPurchaseText;
    barAutoSave.style.width = `${Math.round(tel.targetSaveProgress01 * 100)}%`;

    const buffChips: string[] = [];
    if (tel.purifyMagnetTicks > 0) buffChips.push(`全屏磁力 ${(tel.purifyMagnetTicks / 60).toFixed(0)}s`);
    if (tel.momentumStreak > 0) buffChips.push(`连胜${tel.momentumStreak} (-${tel.momentumStreak * 3}%推进)`);
    if (tel.milestoneBonusMult > 1.01) buffChips.push(`里程碑×${tel.milestoneBonusMult.toFixed(2)}`);
    if (tel.buffs.damageStacks > 0) buffChips.push(`全伤×${Math.pow(1.16, tel.buffs.damageStacks).toFixed(2)}`);
    if (tel.buffs.fireRateStacks > 0) buffChips.push(`射速×${Math.pow(1.10, tel.buffs.fireRateStacks).toFixed(2)}`);
    if (tel.buffs.grazeOverdriveStacks > 0) buffChips.push(`擦弹+${tel.buffs.grazeOverdriveStacks * 35}%`);
    if (tel.buffs.beamSplitStacks > 0) buffChips.push(`分叉+${Math.min(3, tel.buffs.beamSplitStacks)}`);
    const nextBuffHtml = buffChips.map((b) => `<span class="buff-chip">${b}</span>`).join('');
    if (buffStripEl.innerHTML !== nextBuffHtml) buffStripEl.innerHTML = nextBuffHtml;

    // 6. Update Utility Modal live ONLY when visible
    if (!utilityModal.classList.contains('hidden')) {
      const inLab = tel.mode === 'sandbox';
      labLockedNotice.classList.toggle('hidden', inLab);
      labControlsWrap.style.opacity = inLab ? '1' : '0.45';
      labControlsWrap.style.pointerEvents = inLab ? 'auto' : 'none';
      if (!document.getElementById('utab-stats')!.classList.contains('hidden')) {
        renderArchiveTab(tel);
      }
      if (!document.getElementById('utab-prestige')!.classList.contains('hidden')) {
        renderPrestigeTab(tel);
      }
    }

    syncDynamicPanels(tel);
  }

  // ---- Wire Three-Pillar Title Hub & Mode Navigation ----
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
    updateHud(world.getHudTelemetry());
  });

  // Touhou Result & Dialogue interactions
  touhouDialogueEl.addEventListener('click', () => {
    audio.unlock();
    world.advanceTouhouDialogue();
    updateHud(world.getHudTelemetry());
  });
  btnThContinue.addEventListener('click', () => {
    audio.unlock();
    if (world.continueTouhouRun()) {
      touhouResultModal.classList.add('hidden');
      lastResultModalKey = '';
    }
  });
  document.getElementById('btn-th-retry')!.addEventListener('click', () => {
    touhouResultModal.classList.add('hidden');
    switchMode('touhou', { touhouDifficulty: prefs.touhouDifficulty });
  });
  document.getElementById('btn-th-bomb')!.addEventListener('click', () => {
    audio.unlock();
    world.triggerOverdriveRitual();
  });
  btnThPause.addEventListener('click', () => { audio.unlock(); togglePause(); });
  btnThMute.addEventListener('click', () => { audio.unlock(); toggleMute(); });

  // Incremental Farm & Prestige controls
  btnFarmDepth.addEventListener('click', () => {
    world.setFarmCurrentDepth(!world.farmCurrentDepth);
    persistArcadeIfNeeded('驻留切换');
    updateHud(world.getHudTelemetry());
  });
  btnOpenPrestige.addEventListener('click', () => openUtilityTab('prestige'));
  btnDoPrestige.addEventListener('click', () => {
    const tel = world.getHudTelemetry();
    if (!tel.prestige.canRebirth) return;
    if (!window.confirm(`确认进行「棱镜重构」？\n将重置当前深度回到第 1 层，并永久获得 +${tel.prestige.pendingShards} 棱镜结晶！`)) {
      return;
    }
    audio.unlock();
    recordCurrentIncrementalClear(tel);
    if (world.performPrestigeRebirth() > 0) {
      incrementalRunStartMs = Date.now();
      incrementalRunUsedAi = autoPilotEnabled;
      persistArcadeIfNeeded('棱镜重构', true);
      updateHud(world.getHudTelemetry());
    }
  });

  // Lab Rule Simulator & Spell Practice buttons
  document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (world.mode !== 'sandbox') return;
      const sim = btn.dataset.labsim as LabRuleSim;
      world.setLabRuleSim(sim);
      document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.labsim === sim);
      });
      updateHud(world.getHudTelemetry());
    });
  });
  document.getElementById('btn-lab-practice-spell')!.addEventListener('click', () => {
    if (selLabSpell.value) launchSpellPractice(selLabSpell.value);
  });

  document.getElementById('btn-all-on')!.addEventListener('click', () => applyPreset('all'));
  document.getElementById('btn-prism-tesla')!.addEventListener('click', () => applyPreset('prism_tesla'));
  document.getElementById('btn-astral-all')!.addEventListener('click', () => applyPreset('astral'));
  document.getElementById('pb-all-on')!.addEventListener('click', () => applyPreset('all'));
  document.getElementById('pb-prism-tesla')!.addEventListener('click', () => applyPreset('prism_tesla'));

  rngSandboxLv.addEventListener('input', () => {
    if (world.mode !== 'sandbox') return;
    const lv = Number(rngSandboxLv.value);
    lblSandboxLv.textContent = `Lv.${lv}`;
    world.setAllWeaponLevels(lv);
    syncDynamicPanels(world.getHudTelemetry());
  });

  // ---- Visual & Audio Settings ----
  rngOpacity.value = String(prefs.bulletVisPct);
  lblOpacity.textContent = `${prefs.bulletVisPct}%`;
  renderer.playerBulletOpacity = prefs.bulletVisPct / 100;
  rngOpacity.addEventListener('input', () => {
    const pct = Number(rngOpacity.value);
    prefs.bulletVisPct = pct;
    lblOpacity.textContent = `${pct}%`;
    renderer.playerBulletOpacity = pct / 100;
    savePrefs(prefs);
  });

  rngEnemyVis.value = String(prefs.enemyVisPct);
  lblEnemyVis.textContent = `${prefs.enemyVisPct}%`;
  renderer.enemyVisibility = prefs.enemyVisPct / 100;
  rngEnemyVis.addEventListener('input', () => {
    const pct = Number(rngEnemyVis.value);
    prefs.enemyVisPct = pct;
    lblEnemyVis.textContent = `${pct}%`;
    renderer.enemyVisibility = pct / 100;
    savePrefs(prefs);
  });

  rngFxIntensity.value = String(prefs.fxIntensityPct);
  lblFxIntensity.textContent = `${prefs.fxIntensityPct}%`;
  renderer.fxIntensity = prefs.fxIntensityPct / 100;
  rngFxIntensity.addEventListener('input', () => {
    const pct = Number(rngFxIntensity.value);
    prefs.fxIntensityPct = pct;
    lblFxIntensity.textContent = `${pct}%`;
    renderer.fxIntensity = pct / 100;
    savePrefs(prefs);
  });

  rngBgmVol.value = String(prefs.bgmVol);
  lblBgmVol.textContent = `${prefs.bgmVol}%`;
  rngSfxVol.value = String(prefs.sfxVol);
  lblSfxVol.textContent = `${prefs.sfxVol}%`;
  audio.setVolumes(prefs.bgmVol / 100, prefs.sfxVol / 100);
  rngBgmVol.addEventListener('input', () => {
    prefs.bgmVol = Number(rngBgmVol.value);
    lblBgmVol.textContent = `${prefs.bgmVol}%`;
    audio.setVolumes(prefs.bgmVol / 100, prefs.sfxVol / 100);
    savePrefs(prefs);
  });
  rngSfxVol.addEventListener('input', () => {
    prefs.sfxVol = Number(rngSfxVol.value);
    lblSfxVol.textContent = `${prefs.sfxVol}%`;
    audio.setVolumes(prefs.bgmVol / 100, prefs.sfxVol / 100);
    savePrefs(prefs);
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
    if (res.run) {
      runSaveMgr.saveRun(res.run, { updateBackup: true, forceOverwrite: true });
      if (arcadeSessionActive && world.mode === 'arcade') {
        world.importSaveState(res.run);
        if (res.run.playerCharacterId && res.run.playerCharacterId !== prefs.playerCharId) {
          applyPlayerSelection(res.run.playerCharacterId, prefs.playerTier, true);
        }
        lastSavedDepth = world.depth;
        lastSavedKills = world.totalKills;
        incrementalRunStartMs = Date.now();
        incrementalRunUsedAi = autoPilotEnabled;
      }
    }
    if (res.archive) {
      Object.assign(archive, res.archive);
      saveArchive(archive, undefined, { skipMerge: true });
      archiveDirty = false;
    }
    refreshContinueButton();
    syncDevReleaseUi();
    const tel = world.getHudTelemetry();
    syncDynamicPanels(tel);
    updateHud(tel);
    lblSaveStatus.textContent = '存档码导入成功（旧档已备份）';
    window.alert('存档导入成功！如发现导错，可点击「恢复备份」一键回退。');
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
        applyPlayerSelection(restored.run.playerCharacterId, prefs.playerTier, true);
      }
      lastSavedDepth = world.depth;
      lastSavedKills = world.totalKills;
      incrementalRunStartMs = Date.now();
      incrementalRunUsedAi = autoPilotEnabled;
    }
    refreshContinueButton();
    syncDevReleaseUi();
    const tel = world.getHudTelemetry();
    syncDynamicPanels(tel);
    updateHud(tel);
    lblSaveStatus.textContent = '已恢复本地备份';
  });

  document.getElementById('btn-clear-save')!.addEventListener('click', () => {
    if (!window.confirm('确定要清除本地【增量推进】存档吗？（东方档案与符卡记录保留）')) return;
    runSaveMgr.clearRun();
    arcadeSessionActive = false;
    refreshContinueButton();
    lblSaveStatus.textContent = '增量存档已清除';
  });

  const qualityLabels: Record<'low' | 'medium' | 'high', string> = { low: '低', medium: '中', high: '高' };
  const applyQuality = (tier: 'low' | 'medium' | 'high') => {
    prefs.qualityTier = tier;
    renderer.qualityTier = tier;
    lblQuality.textContent = qualityLabels[tier];
    document.querySelectorAll<HTMLButtonElement>('.quality-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.quality === tier);
    });
  };
  applyQuality(prefs.qualityTier);
  document.querySelectorAll<HTMLButtonElement>('.quality-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyQuality(btn.dataset.quality as 'low' | 'medium' | 'high');
      savePrefs(prefs);
    });
  });

  const applyHitboxToggle = (on: boolean) => {
    prefs.alwaysShowHitbox = on;
    renderer.alwaysShowHitbox = on;
    btnAlwaysHitbox.textContent = `常显判定点: ${on ? '开' : '关'}`;
    btnAlwaysHitbox.classList.toggle('active', on);
  };
  applyHitboxToggle(prefs.alwaysShowHitbox);
  btnAlwaysHitbox.addEventListener('click', () => { applyHitboxToggle(!prefs.alwaysShowHitbox); savePrefs(prefs); });

  const applyBloomToggle = (on: boolean) => {
    prefs.bloomEnabled = on;
    renderer.bloomEnabled = on;
    btnBloomToggle.textContent = `选择性辉光: ${on ? '开' : '关'}`;
    btnBloomToggle.classList.toggle('active', on);
  };
  applyBloomToggle(prefs.bloomEnabled);
  btnBloomToggle.addEventListener('click', () => { applyBloomToggle(!prefs.bloomEnabled); savePrefs(prefs); });

  const applyLineArtSpritesToggle = (on: boolean) => {
    prefs.useLineArtSprites = on;
    renderer.useLineArtSprites = on;
    btnLineArtSprites.textContent = `角色像素精灵: ${on ? '开' : '关 (几何体)'}`;
    btnLineArtSprites.classList.toggle('active', on);
    btnArtToggleSprites.textContent = `像素精灵: ${on ? '开' : '关'}`;
    btnArtToggleSprites.classList.toggle('active', on);
  };
  applyLineArtSpritesToggle(prefs.useLineArtSprites);
  const toggleSprites = () => { applyLineArtSpritesToggle(!prefs.useLineArtSprites); savePrefs(prefs); };
  btnLineArtSprites.addEventListener('click', toggleSprites);
  btnArtToggleSprites.addEventListener('click', toggleSprites);

  const applyAfterimagesToggle = (on: boolean) => {
    prefs.afterimagesEnabled = on;
    renderer.afterimagesEnabled = on;
    btnAfterimages.textContent = `角色主题残影: ${on ? '开' : '关'}`;
    btnAfterimages.classList.toggle('active', on);
    btnArtToggleAfterimage.textContent = `主题残影: ${on ? '开' : '关'}`;
    btnArtToggleAfterimage.classList.toggle('active', on);
  };
  applyAfterimagesToggle(prefs.afterimagesEnabled);
  const toggleAfterimages = () => { applyAfterimagesToggle(!prefs.afterimagesEnabled); savePrefs(prefs); };
  btnAfterimages.addEventListener('click', toggleAfterimages);
  btnArtToggleAfterimage.addEventListener('click', toggleAfterimages);

  const applyCutinsToggle = (on: boolean) => {
    prefs.cutinsEnabled = on;
    if (!on) {
      bossCutinEl.classList.add('hidden');
      playerCutinEl.classList.add('hidden');
    }
    btnCutinToggle.textContent = `立绘 Cut-in 演出: ${on ? '开' : '关'}`;
    btnCutinToggle.classList.toggle('active', on);
    btnArtToggleCutin.textContent = `立绘Cut-in: ${on ? '开' : '关'}`;
    btnArtToggleCutin.classList.toggle('active', on);
  };
  applyCutinsToggle(prefs.cutinsEnabled);
  const toggleCutins = () => { applyCutinsToggle(!prefs.cutinsEnabled); savePrefs(prefs); };
  btnCutinToggle.addEventListener('click', toggleCutins);
  btnArtToggleCutin.addEventListener('click', toggleCutins);

  // ---- 18×3 Roster Dress-Up, Dynamic 8-Frame Gallery & Cut-In Controller ----
  const TIER_LABELS: Record<PixelRosterTier, string> = {
    q: 'Q版（二头身）',
    chibi: '少女版',
    adult: '成女版（正常比例）',
  };

  interface RosterCardRef {
    readonly id: string;
    readonly btn: HTMLButtonElement;
    readonly img: HTMLImageElement;
    readonly tagsEl: HTMLDivElement;
  }

  let rosterManifest: PixelRosterManifest | null = null;
  let gallerySelectedId = prefs.playerCharId;
  let appliedBossId = '';
  let appliedBossTier: PixelRosterTier | '' = '';
  const rosterCardRefs: RosterCardRef[] = [];

  function getActivePlayerChar(): PixelRosterCharacter | null {
    if (!rosterManifest) return null;
    return findRosterCharacter(rosterManifest, prefs.playerCharId) ?? rosterManifest.characters[0] ?? null;
  }

  function getActiveBossChar(encounterName = '50层主宰', depth = 50): PixelRosterCharacter | null {
    if (!rosterManifest) return null;
    if (encounterName.includes('糖包')) {
      return findRosterCharacter(rosterManifest, 'doubao') ?? rosterManifest.characters[0] ?? null;
    }
    if (encounterName.includes('降智龙')) {
      return findRosterCharacter(rosterManifest, 'gpt') ?? rosterManifest.characters[0] ?? null;
    }
    const pinned = prefs.bossPinId === 'auto' ? null : prefs.bossPinId;
    return pickEncounterCharacter(rosterManifest, encounterName, depth, pinned);
  }

  function applyBossAppearance(bossChar: PixelRosterCharacter, force = false, overrideTier?: PixelRosterTier): void {
    const useTier = overrideTier ?? prefs.playerTier;
    if (!force && bossChar.id === appliedBossId && useTier === appliedBossTier) return;
    appliedBossId = bossChar.id;
    appliedBossTier = useTier;
    const runtime = resolveCharacterRuntimeSprite(bossChar, useTier);
    void renderer.applySlotAppearance(SPRITE_MAJOR_A, runtime.url, characterToBaseMetrics(bossChar, 'major', useTier));
  }

  function showBossCutin(
    bossChar: PixelRosterCharacter | null,
    title: string,
    subtitle: string,
    previewOnTop: boolean,
    tier: PixelRosterTier = prefs.playerTier,
  ): void {
    const rim = bossChar ? cssColor(bossChar.magicCircleRimHex) : '#c38aff';
    const core = bossChar ? cssColor(bossChar.magicCircleCoreHex) : '#faf0ff';
    bossCutinEl.style.setProperty('--cutin-rim', rim);
    bossCutinEl.style.setProperty('--cutin-core', core);
    if (bossChar) {
      const portUrl = resolveCharacterPortraitUrl(bossChar, tier);
      if (portUrl) {
        bossCutinImgEl.src = portUrl;
        bossCutinImgEl.alt = bossChar.name;
      }
    }
    bossCutinTagEl.textContent = previewOnTop ? '✦ 登场立绘预览 · CUT-IN' : '✦ BOSS 降临 · 符卡宣言';
    bossCutinNameEl.textContent = title;
    bossCutinSubEl.textContent = subtitle;
    bossCutinEl.classList.toggle('preview-top', previewOnTop);
    bossCutinEl.classList.add('hidden');
    void bossCutinEl.offsetWidth;
    bossCutinEl.classList.remove('hidden');
    if (bossCutinTimer !== null) window.clearTimeout(bossCutinTimer);
    bossCutinTimer = window.setTimeout(() => {
      bossCutinEl.classList.add('hidden');
      bossCutinEl.classList.remove('preview-top');
    }, 5100);
  }

  function showPlayerOverdriveCutin(
    tagText = '✦ 秘仪超载 · OVERDRIVE',
    subText = '全弹幕极速解放',
    colorHexOverride?: number,
  ): void {
    if (!prefs.cutinsEnabled) return;
    const playerChar = getActivePlayerChar();
    if (!playerChar) return;
    const portUrl = resolveCharacterPortraitUrl(playerChar, prefs.playerTier);
    if (!portUrl) return;
    playerCutinEl.style.setProperty('--cutin-rim', cssColor(colorHexOverride ?? playerChar.magicCircleRimHex));
    playerCutinEl.style.setProperty('--cutin-core', cssColor(playerChar.magicCircleCoreHex));
    playerCutinImgEl.src = portUrl;
    playerCutinImgEl.alt = playerChar.name;
    playerCutinTagEl.textContent = tagText;
    playerCutinNameEl.textContent = playerChar.name;
    playerCutinSubEl.textContent = subText;
    playerCutinEl.classList.add('hidden');
    void playerCutinEl.offsetWidth;
    playerCutinEl.classList.remove('hidden');
    if (playerCutinTimer !== null) window.clearTimeout(playerCutinTimer);
    playerCutinTimer = window.setTimeout(() => {
      playerCutinEl.classList.add('hidden');
    }, 3500);
  }

  function syncRosterUi(): void {
    if (!rosterManifest) return;
    const playerChar = getActivePlayerChar();
    const detailChar = findRosterCharacter(rosterManifest, gallerySelectedId) ?? playerChar;
    const tier = prefs.playerTier;

    if (playerChar) {
      const pUrl = resolveCharacterSpriteUrl(playerChar, tier);
      if (hudCharSpriteEl.getAttribute('src') !== pUrl) hudCharSpriteEl.src = pUrl;
      hudCharNameEl.textContent = playerChar.name;
      hudCharTierEl.textContent = TIER_LABELS[tier];
      if (startCharSpriteEl.getAttribute('src') !== pUrl) startCharSpriteEl.src = pUrl;
      startCharNameEl.textContent = playerChar.name;
    }

    document.querySelectorAll<HTMLButtonElement>('.rtier-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.rtier === tier);
    });
    document.querySelectorAll<HTMLButtonElement>('.stier-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.stier === tier);
    });
    document.querySelectorAll<HTMLButtonElement>('.roster-tier-card').forEach((b) => {
      b.classList.toggle('active', b.dataset.previewTier === tier);
    });

    if (detailChar) {
      const accent = cssColor(detailChar.magicCircleRimHex);
      rosterDetailEl.style.setProperty('--rc-col', accent);
      rosterDetailNameEl.textContent = detailChar.name;
      const detailPortUrl = resolveCharacterPortraitUrl(detailChar, tier);
      if (detailPortUrl) {
        rosterDetailPortraitEl.src = detailPortUrl;
        rosterDetailPortraitEl.alt = `${detailChar.name} 立绘`;
      }
      // 8-frame live animated CSS sprite sheet preview inside Gallery (only update URL when changed to prevent flicker!)
      const applyPreviewSheet = (el: HTMLElement, tierKey: PixelRosterTier) => {
        const hasSheet = Boolean(detailChar.sheets?.[tierKey]);
        const url = detailChar.sheets?.[tierKey] ?? resolveCharacterSpriteUrl(detailChar, tierKey);
        el.classList.toggle('static-only', !hasSheet);
        if (el.dataset.bgUrl !== url) {
          el.dataset.bgUrl = url;
          el.style.backgroundImage = `url("${url}")`;
        }
      };
      applyPreviewSheet(rosterPreviewQEl, 'q');
      applyPreviewSheet(rosterPreviewChibiEl, 'chibi');
      applyPreviewSheet(rosterPreviewAdultEl, 'adult');

      const badges: string[] = [];
      if (detailChar.sheets?.[tier]) badges.push('<span class="roster-role-badge player">8帧动态</span>');
      if (detailChar.id === prefs.playerCharId) badges.push('<span class="roster-role-badge player">当前自机</span>');
      if (prefs.bossPinId === detailChar.id) badges.push('<span class="roster-role-badge boss">指定Boss</span>');
      rosterDetailBadgesEl.innerHTML = badges.join('');

      const combatIdx = catalog.characterById.get(detailChar.id);
      const combatDef = combatIdx !== undefined ? catalog.characters[combatIdx] : undefined;
      if (combatDef) {
        const formationMap: Record<string, string> = {
          wing: '翼展随行子机',
          forward: '前置菱阵子机',
          column: '贴身秩序双列',
          spear: '突前尖锋子机',
          ring: '环绕旋转灵球',
          twin: '双子镜像子机',
        };
        const st = combatDef.stats ?? { speed: 4, focusDps: 4, coverage: 4, grazeControl: 4, crowdClear: 4, bossPressure: 4 };
        const statBar = (label: string, val: number) => {
          const pct = Math.max(10, Math.min(100, Math.round((val / 5) * 100)));
          return `<div class="rcp-stat-row"><span>${label}</span><div class="rcp-stat-bar"><div class="rcp-stat-fill" style="width:${pct}%"></div></div><strong>${val}.0</strong></div>`;
        };
        const bossSpells = ALL_TOUHOU_SPELLS_WITH_EXTRA.filter((sp) => sp.bossCharacterId === detailChar.id);
        const midStages = ALL_TOUHOU_STAGES.filter((s) => s.midboss.characterId === detailChar.id);
        const seenSet = new Set(archive.spellsSeen);
        const capSet = new Set(archive.spellsCaptured);
        const aiCapSet = new Set(archive.aiSpellsCaptured);
        let bossCodexHtml = '';
        if (bossSpells.length > 0 || midStages.length > 0) {
          const capCount = bossSpells.filter((sp) => capSet.has(sp.spellId)).length;
          const aiOnlyCapCount = bossSpells.filter((sp) => !capSet.has(sp.spellId) && aiCapSet.has(sp.spellId)).length;
          const roleLabels: string[] = [];
          const mainStage = ALL_TOUHOU_STAGES.find((s) => !s.isExtra && s.bossCharacterId === detailChar.id);
          if (mainStage) roleLabels.push(`Stage ${mainStage.stageNumber} 关底 Boss`);
          if (detailChar.id === 'doubao') roleLabels.push('Extra 7面终主 · 糖包 / 增量 200层');
          if (detailChar.id === 'gpt') roleLabels.push('Extra 7面中Boss · 降智龙 / 增量 250层');
          for (const ms of midStages) {
            if (!ms.isExtra) roleLabels.push(`Stage ${ms.stageNumber} 少女中Boss`);
          }
          const chips = bossSpells
            .map((sp) => {
              const isCap = capSet.has(sp.spellId);
              const isAiCap = aiCapSet.has(sp.spellId);
              const isSeen = seenSet.has(sp.spellId);
              const unlockedExtra = !sp.isExtra || devUnlockActive || isExtraUnlocked();
              const cls = isCap ? 'captured' : isAiCap ? 'ai-captured' : isSeen ? 'seen' : '';
              const icon = isCap ? '★' : isAiCap ? '🤖' : isSeen ? '◇' : '·';
              const label = unlockedExtra || isSeen ? sp.spellName : '？？？【隐藏 Extra 符卡】';
              const tipSuffix = isCap ? '（🎮 手动收取）' : isAiCap ? '（🤖 AI 观战收取）' : '';
              return `<span class="rcp-spell-chip ${cls}" title="${sp.bossDisplayName}${tipSuffix}">${icon} ${label}</span>`;
            })
            .join('');
          const capSummary = aiOnlyCapCount > 0
            ? `收符 🎮${capCount} / 🤖${capCount + aiOnlyCapCount} / ${bossSpells.length}`
            : `收符 🎮${capCount}/${bossSpells.length}`;
          bossCodexHtml = `
            <div class="rcp-boss-codex">
              <div class="rcp-boss-codex-head">
                <span>⚔ 敌方登场档案：${roleLabels.join(' · ')}</span>
                ${bossSpells.length > 0 ? `<span>${capSummary}</span>` : ''}
              </div>
              ${chips ? `<div class="rcp-spell-list">${chips}</div>` : `<div class="rcp-lore">中 Boss 招牌弹幕：${midStages.map((ms) => ms.midboss.spellTitle).join(' / ')}</div>`}
            </div>
          `;
        } else {
          bossCodexHtml = `
            <div class="rcp-boss-codex">
              <div class="rcp-boss-codex-head">
                <span>⚔ 敌方生态位：道中 Q 版精锐 &amp; 增量 50+ 层成女大 Boss 轮换</span>
              </div>
            </div>
          `;
        }
        rosterCombatProfileEl.style.setProperty('--rc-col', cssColor(combatDef.themeColor));
        rosterCombatProfileEl.innerHTML = `
          <div class="rcp-title-row">
            <strong>${combatDef.title}</strong>
            <span class="roster-role-badge player">${combatDef.incremental.passiveTag}</span>
          </div>
          ${combatDef.quote ? `<div class="rcp-quote">${combatDef.quote}</div>` : ''}
          <div>${combatDef.summary}</div>
          ${combatDef.lore ? `<div class="rcp-lore">${combatDef.lore}</div>` : ''}
          <div class="rcp-stats-grid">
            ${statBar('高速机动', st.speed)}
            ${statBar('集中火力', st.focusDps)}
            ${statBar('弹幕覆盖', st.coverage)}
            ${statBar('擦弹容错', st.grazeControl)}
            ${statBar('清杂效率', st.crowdClear)}
            ${statBar('攻坚压制', st.bossPressure)}
          </div>
          <div class="rcp-grid">
            <div class="rcp-box">
              <small>增量专属主武 (Slot 0)</small>
              <span>★ ${combatDef.incremental.signatureWeaponName}</span>
            </div>
            <div class="rcp-box">
              <small>东方子机 &amp; 专属灵击</small>
              <span>${formationMap[combatDef.touhou.optionFormation] ?? '标准子机'} · ${combatDef.touhou.bombName.split('「')[0]}</span>
            </div>
          </div>
          ${bossCodexHtml}
        `;
      } else {
        rosterCombatProfileEl.innerHTML = '';
      }

      const isEquipped = detailChar.id === prefs.playerCharId;
      btnRosterSetPlayer.textContent = isEquipped ? '✓ 当前自机出战中' : '✦ 设为自机出战';
      btnRosterSetPlayer.classList.toggle('active', isEquipped);
    }

    for (const ref of rosterCardRefs) {
      const ch = findRosterCharacter(rosterManifest, ref.id);
      if (!ch) continue;
      const url = resolveCharacterSpriteUrl(ch, tier);
      if (ref.img.getAttribute('src') !== url) ref.img.src = url;
      ref.btn.classList.toggle('selected', ref.id === gallerySelectedId);
      const tags: string[] = [];
      if (ref.id === prefs.playerCharId) tags.push('<span class="roster-card-tag p">自机</span>');
      if (prefs.bossPinId === ref.id) tags.push('<span class="roster-card-tag b">Boss</span>');
      const nextTags = tags.join('');
      if (ref.tagsEl.innerHTML !== nextTags) ref.tagsEl.innerHTML = nextTags;
    }

    if (selLabBoss.value !== prefs.bossPinId) {
      selLabBoss.value = prefs.bossPinId;
    }
  }

  function applyPlayerSelection(
    charId: string,
    tier: PixelRosterTier,
    persist = true,
    syncGallerySelection = true,
  ): void {
    prefs.playerCharId = charId;
    prefs.playerTier = tier;
    if (syncGallerySelection) gallerySelectedId = charId;
    world.setPlayerCharacter(charId);
    if (persist) savePrefs(prefs);

    const playerChar = getActivePlayerChar();
    if (playerChar) {
      const runtime = resolveCharacterRuntimeSprite(playerChar, tier);
      void renderer.applySlotAppearance(SPRITE_AVATAR_A, runtime.url, characterToBaseMetrics(playerChar, 'avatar', tier));
    }
    const tel = world.getHudTelemetry();
    if (!tel.touhou) {
      const bossChar = getActiveBossChar(tel.bossActive ? tel.bossName : '50层主宰', tel.bossActive ? tel.depth : 50);
      if (bossChar) applyBossAppearance(bossChar, true);
    }
    syncDynamicPanels(tel);
    syncRosterUi();
  }

  function stepPlayerCharacter(delta: number): void {
    if (!rosterManifest || rosterManifest.characters.length === 0) return;
    const list = rosterManifest.characters;
    const curIdx = Math.max(0, list.findIndex((c) => c.id === prefs.playerCharId));
    const next = list[(curIdx + delta + list.length) % list.length]!;
    applyPlayerSelection(next.id, prefs.playerTier, true);
  }

  function cyclePlayerTier(): void {
    const idx = PIXEL_ROSTER_TIERS.indexOf(prefs.playerTier);
    const nextTier = PIXEL_ROSTER_TIERS[(idx + 1) % PIXEL_ROSTER_TIERS.length]!;
    applyPlayerSelection(prefs.playerCharId, nextTier, true);
  }

  function mountRosterManifest(manifest: PixelRosterManifest): void {
    rosterManifest = manifest;
    if (!findRosterCharacter(manifest, prefs.playerCharId)) prefs.playerCharId = manifest.characters[0]!.id;
    if (prefs.bossPinId !== 'auto' && !findRosterCharacter(manifest, prefs.bossPinId)) prefs.bossPinId = 'auto';
    gallerySelectedId = prefs.playerCharId;

    selLabBoss.innerHTML = '<option value="auto">自动轮换（50/100/150/200+ 全员）</option>';
    for (const ch of manifest.characters) {
      const opt = document.createElement('option');
      opt.value = ch.id;
      opt.textContent = ch.name;
      selLabBoss.append(opt);
    }
    selLabBoss.value = prefs.bossPinId;

    rosterGridEl.innerHTML = '';
    rosterCardRefs.length = 0;
    for (const ch of manifest.characters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'roster-card';
      btn.style.setProperty('--rc-col', cssColor(ch.magicCircleRimHex));
      btn.title = `${ch.name}（单击预览，双击直接出战）`;

      const img = document.createElement('img');
      img.className = 'pixel-sprite';
      img.src = resolveCharacterSpriteUrl(ch, prefs.playerTier);
      img.alt = ch.name;
      img.loading = 'lazy';

      const nameEl = document.createElement('span');
      nameEl.className = 'roster-card-name';
      nameEl.textContent = ch.name.split(' ')[0] || ch.name;

      const tagsEl = document.createElement('div');
      tagsEl.className = 'roster-card-tags';

      btn.append(img, nameEl, tagsEl);
      btn.addEventListener('click', () => { gallerySelectedId = ch.id; syncRosterUi(); });
      btn.addEventListener('dblclick', () => { applyPlayerSelection(ch.id, prefs.playerTier, true); });
      rosterGridEl.append(btn);
      rosterCardRefs.push({ id: ch.id, btn, img, tagsEl });
    }

    applyPlayerSelection(prefs.playerCharId, prefs.playerTier, false);
  }

  // Startup Resource Preloader: loads manifests + all 54 runtime pixel sprite sheets via a
  // polite 6-connection pool with 1x auto-retry before unlocking gameplay!
  let failedPreloadTasks: Array<() => Promise<boolean>> = [];

  async function runStartupPreload(): Promise<void> {
    bootActionsEl.classList.add('hidden');
    failedPreloadTasks = [];
    const slowTimer = window.setTimeout(() => {
      if (!bootReady) bootActionsEl.classList.remove('hidden');
    }, 9000);

    const totalBase = 3; // rig-manifest + 2 default fallback sprites + pixel-roster.json
    let doneCount = 0;
    let totalCount = totalBase + 54;
    setBootProgress(0, totalCount, '正在读取角色清单与基础精灵…');

    const loadWithRetry = async (fn: () => Promise<boolean>): Promise<boolean> => {
      const ok1 = await fn();
      if (ok1) return true;
      await new Promise((r) => window.setTimeout(r, 250));
      return fn();
    };

    const [, , , rosterRaw] = await Promise.all([
      renderer.loadSpriteTexture(SPRITE_AVATAR_A, assetUrl('/assets/sprites/player_whale_pixel.png'), true).finally(() => {
        doneCount++;
        setBootProgress(doneCount, totalCount, '正在装载默认角色与基础贴图…');
      }),
      renderer.loadSpriteTexture(SPRITE_MAJOR_A, assetUrl('/assets/sprites/boss_dragon_pixel.png'), true).finally(() => {
        doneCount++;
        setBootProgress(doneCount, totalCount, '正在装载默认角色与基础贴图…');
      }),
      renderer.loadRigManifest(assetUrl('/assets/sprites/rig-manifest.json')).finally(() => {
        doneCount++;
        setBootProgress(doneCount, totalCount, '正在解析像素角色清单…');
      }),
      fetch(assetUrl('/assets/sprites/pixel-roster.json'))
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ]);

    const parsed = parsePixelRosterManifest(rosterRaw);
    if (!parsed) {
      window.clearTimeout(slowTimer);
      setBootProgress(doneCount, totalCount, '角色清单读取失败，可重试或以纯几何 SDF 模式先玩');
      bootActionsEl.classList.remove('hidden');
      return;
    }

    const rebased = rebaseRosterManifest(parsed);
    mountRosterManifest(rebased);

    const jobs: Array<{ label: string; run: () => Promise<boolean> }> = [];
    // Prioritize active player's chosen character first, then Q -> Chibi -> Adult tiers
    const activeChar = findRosterCharacter(rebased, prefs.playerCharId);
    const seenSlots = new Set<number>();
    const enqueueSlot = (ch: PixelRosterCharacter, tier: PixelRosterTier) => {
      const slotId = rosterSpriteSlot(ch.id, tier);
      if (slotId <= 0 || seenSlots.has(slotId)) return;
      seenSlots.add(slotId);
      const runtime = resolveCharacterRuntimeSprite(ch, tier);
      const metrics = characterToBaseMetrics(ch, 'major', tier);
      jobs.push({
        label: `${ch.name.split(' ')[0] || ch.id} (${tier === 'q' ? 'Q版' : tier === 'chibi' ? '少女' : '成女'})`,
        run: () => renderer.applySlotAppearance(slotId, runtime.url, metrics),
      });
    };
    if (activeChar) {
      enqueueSlot(activeChar, prefs.playerTier);
      for (const t of PIXEL_ROSTER_TIERS) enqueueSlot(activeChar, t);
    }
    for (const tier of PIXEL_ROSTER_TIERS) {
      for (const ch of rebased.characters) enqueueSlot(ch, tier);
    }

    totalCount = totalBase + jobs.length;
    setBootProgress(doneCount, totalCount, `正在预热 ${jobs.length} 套 8 帧像素精灵表…`);

    const concurrency = detectMobileDevice() ? 5 : 6;
    let cursor = 0;
    const worker = async () => {
      while (cursor < jobs.length) {
        const job = jobs[cursor++]!;
        const ok = await loadWithRetry(job.run);
        if (!ok) failedPreloadTasks.push(job.run);
        doneCount++;
        setBootProgress(doneCount, totalCount, `正在预热像素精灵：${job.label}`);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    window.clearTimeout(slowTimer);

    // Ensure selected avatar & current boss slots are bound with loaded textures
    applyPlayerSelection(prefs.playerCharId, prefs.playerTier, false);

    if (failedPreloadTasks.length === 0) {
      setBootProgress(totalCount, totalCount, '全部 54 套动态像素精灵加载完成，欢迎进入幻想棱镜！');
      window.setTimeout(dismissBootLoader, 180);
    } else {
      setBootProgress(
        totalCount - failedPreloadTasks.length,
        totalCount,
        `已加载 ${totalCount - failedPreloadTasks.length}/${totalCount} 项（${failedPreloadTasks.length} 项网络超时，可重试或直接进入）`,
      );
      bootActionsEl.classList.remove('hidden');
    }
  }

  btnBootRetry.addEventListener('click', () => {
    if (failedPreloadTasks.length === 0 && !rosterManifest) {
      void runStartupPreload();
      return;
    }
    const pending = failedPreloadTasks.slice();
    failedPreloadTasks = [];
    bootActionsEl.classList.add('hidden');
    void (async () => {
      let okCount = 0;
      for (const fn of pending) {
        const ok = await fn();
        if (ok) okCount++;
        else failedPreloadTasks.push(fn);
        setBootProgress(okCount, pending.length, `正在重试剩余资源 (${okCount}/${pending.length})…`);
      }
      if (failedPreloadTasks.length === 0) {
        setBootProgress(pending.length, pending.length, '全部资源重试成功！');
        window.setTimeout(dismissBootLoader, 160);
      } else {
        setBootProgress(okCount, pending.length, `仍有 ${failedPreloadTasks.length} 项超时，可直接进入游戏（缺失项自动用几何兜底）`);
        bootActionsEl.classList.remove('hidden');
      }
    })();
  });
  btnBootSkip.addEventListener('click', () => dismissBootLoader());

  void runStartupPreload();

  // Wire HUD, Title Hub, Gallery, and Lab controls
  document.getElementById('btn-hud-prev-char')!.addEventListener('click', () => stepPlayerCharacter(-1));
  document.getElementById('btn-hud-next-char')!.addEventListener('click', () => stepPlayerCharacter(1));
  document.getElementById('btn-hud-cycle-tier')!.addEventListener('click', () => cyclePlayerTier());
  document.getElementById('btn-start-prev-char')!.addEventListener('click', () => stepPlayerCharacter(-1));
  document.getElementById('btn-start-next-char')!.addEventListener('click', () => stepPlayerCharacter(1));
  document.getElementById('btn-start-gallery')!.addEventListener('click', () => openUtilityTab('art'));
  document.getElementById('btn-start-archive')!.addEventListener('click', () => openUtilityTab('stats'));

  document.querySelectorAll<HTMLButtonElement>('.rtier-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tier = btn.dataset.rtier as PixelRosterTier;
      if (tier) applyPlayerSelection(prefs.playerCharId, tier, true, false);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.stier-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tier = btn.dataset.stier as PixelRosterTier;
      if (tier) applyPlayerSelection(prefs.playerCharId, tier, true, false);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.roster-tier-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tier = btn.dataset.previewTier as PixelRosterTier;
      if (tier) applyPlayerSelection(prefs.playerCharId, tier, true, false);
    });
  });

  btnRosterSetPlayer.addEventListener('click', () => applyPlayerSelection(gallerySelectedId, prefs.playerTier, true));
  btnRosterSetBoss.addEventListener('click', () => {
    if (!devUnlockActive) return;
    audio.unlock();
    prefs.bossPinId = gallerySelectedId;
    savePrefs(prefs);
    const bossChar = getActiveBossChar('50层主宰', 50);
    if (bossChar) applyBossAppearance(bossChar, true);
    syncRosterUi();
    utilityModal.classList.add('hidden');
    startOverlay.classList.add('hidden');
    if (world.mode !== 'sandbox') switchMode('sandbox');
    lastBossCutinKey = '';
    world.spawnSandboxFormation('boss');
  });
  btnRosterPreviewCutin.addEventListener('click', () => {
    if (!rosterManifest) return;
    const ch = findRosterCharacter(rosterManifest, gallerySelectedId) ?? getActivePlayerChar();
    if (!ch) return;
    showBossCutin(ch, ch.name, `${TIER_LABELS[prefs.playerTier]} · 登场立绘试看`, true);
  });

  selLabBoss.addEventListener('change', () => {
    prefs.bossPinId = selLabBoss.value || 'auto';
    savePrefs(prefs);
    const tel = world.getHudTelemetry();
    const bossChar = getActiveBossChar(tel.bossActive ? tel.bossName : '50层主宰', tel.bossActive ? tel.depth : 50);
    if (bossChar) applyBossAppearance(bossChar, true);
    syncRosterUi();
  });
  document.getElementById('btn-lab-spawn-boss')!.addEventListener('click', () => {
    if (world.mode !== 'sandbox') return;
    audio.unlock();
    utilityModal.classList.add('hidden');
    startOverlay.classList.add('hidden');
    lastBossCutinKey = '';
    world.spawnSandboxFormation('boss');
  });

  const applyFloatTextToggle = (on: boolean) => {
    prefs.floatTextEnabled = on;
    floatText.enabled = on;
    if (!on) floatText.clear();
    btnFloatText.textContent = `伤害飘字: ${on ? '开' : '关'}`;
    btnFloatText.classList.toggle('active', on);
  };
  applyFloatTextToggle(prefs.floatTextEnabled);
  btnFloatText.addEventListener('click', () => { applyFloatTextToggle(!prefs.floatTextEnabled); savePrefs(prefs); });

  rngDragSens.value = String(prefs.dragSensPct);
  lblDragSens.textContent = `${(prefs.dragSensPct / 100).toFixed(1)}×`;
  input.dragSensitivity = prefs.dragSensPct / 100;
  rngDragSens.addEventListener('input', () => {
    prefs.dragSensPct = Number(rngDragSens.value);
    lblDragSens.textContent = `${(prefs.dragSensPct / 100).toFixed(1)}×`;
    input.dragSensitivity = prefs.dragSensPct / 100;
    savePrefs(prefs);
  });

  document.querySelectorAll<HTMLButtonElement>('.wcat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeWeaponFilter = (btn.dataset.wcat as 'all' | 'sub' | 'ascended') || 'all';
      document.querySelectorAll('.wcat-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      syncDynamicPanels(world.getHudTelemetry());
    });
  });

  type UtilTab = 'stats' | 'prestige' | 'lab' | 'art' | 'settings';
  const openUtilityTab = (tab: UtilTab) => {
    const safeTab: UtilTab = tab === 'lab' && !devUnlockActive ? 'stats' : tab;
    input.clearAll();
    utilityModal.classList.remove('hidden');
    document.querySelectorAll<HTMLButtonElement>('.util-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.utab === safeTab);
    });
    for (const t of ['stats', 'prestige', 'lab', 'art', 'settings'] as const) {
      document.getElementById(`utab-${t}`)!.classList.toggle('hidden', safeTab !== t);
    }
    updateHud(world.getHudTelemetry());
  };
  document.getElementById('btn-open-stats')!.addEventListener('click', () => openUtilityTab('stats'));
  document.getElementById('btn-open-lab')!.addEventListener('click', () => openUtilityTab('lab'));
  document.getElementById('btn-open-art')!.addEventListener('click', () => openUtilityTab('art'));
  document.getElementById('btn-open-settings')!.addEventListener('click', () => openUtilityTab('settings'));
  document.getElementById('btn-th-stats')!.addEventListener('click', () => openUtilityTab('stats'));
  document.getElementById('btn-th-art')!.addEventListener('click', () => openUtilityTab('art'));
  document.getElementById('btn-th-settings')!.addEventListener('click', () => openUtilityTab('settings'));
  document.getElementById('pt-stats-btn')!.addEventListener('click', () => openUtilityTab('stats'));
  document.getElementById('btn-close-util')!.addEventListener('click', () => utilityModal.classList.add('hidden'));
  utilityModal.addEventListener('click', (e) => {
    if (e.target === utilityModal) utilityModal.classList.add('hidden');
  });
  document.querySelectorAll<HTMLButtonElement>('.util-tab').forEach((btn) => {
    btn.addEventListener('click', () => openUtilityTab(btn.dataset.utab as UtilTab));
  });

  btnPause.addEventListener('click', () => { audio.unlock(); togglePause(); });
  btnMute.addEventListener('click', () => { audio.unlock(); toggleMute(); });
  ptMuteBtn.addEventListener('click', () => { audio.unlock(); toggleMute(); });

  const triggerOd = () => { audio.unlock(); world.triggerOverdriveRitual(true); };
  document.getElementById('btn-overdrive')!.addEventListener('click', triggerOd);
  document.getElementById('pb-overdrive')!.addEventListener('click', triggerOd);
  btnAutoOd.addEventListener('click', () => {
    world.autoOverdrive = !world.autoOverdrive;
    btnAutoOd.textContent = `自动秘仪: ${world.autoOverdrive ? '开' : '关'}`;
    btnAutoOd.classList.toggle('active', world.autoOverdrive);
  });

  btnEvolution.addEventListener('click', () => {
    audio.unlock();
    input.clearAll();
    const opened = world.openEvolutionModal(world.mode === 'sandbox');
    if (opened) renderEvolutionModal(world.getHudTelemetry());
  });

  const evoModeLabels: Record<EvolutionMode, string> = {
    important: '进化: 仅重要',
    auto: '进化: 自动托管',
    manual: '进化: 手动',
    modal: '进化: 全弹窗',
  };
  world.setAutoEvolutionMode(prefs.autoEvolutionMode);
  world.setBuffStrategy(prefs.buffStrategy);
  btnEvoMode.textContent = evoModeLabels[prefs.autoEvolutionMode];
  btnEvoMode.classList.toggle('active', prefs.autoEvolutionMode === 'important' || prefs.autoEvolutionMode === 'auto');
  btnEvoMode.addEventListener('click', () => {
    const order: EvolutionMode[] = ['important', 'auto', 'manual'];
    const curIdx = order.indexOf(world.autoEvolutionMode);
    const next = order[(curIdx >= 0 ? curIdx + 1 : 0) % order.length]!;
    prefs.autoEvolutionMode = next;
    world.setAutoEvolutionMode(next);
    btnEvoMode.textContent = evoModeLabels[next];
    btnEvoMode.classList.toggle('active', next === 'important' || next === 'auto');
    savePrefs(prefs);
  });

  const syncBuffStrategyUi = (strat: BuffStrategy) => {
    document.querySelectorAll<HTMLButtonElement>('.buffstrat-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.buffstrat === strat);
    });
  };
  syncBuffStrategyUi(prefs.buffStrategy);
  document.querySelectorAll<HTMLButtonElement>('.buffstrat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const strat = (btn.dataset.buffstrat as BuffStrategy) || 'offense';
      prefs.buffStrategy = strat;
      world.setBuffStrategy(strat);
      syncBuffStrategyUi(strat);
      savePrefs(prefs);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = (btn.dataset.preset as AutoPlayPreset) || 'core_carry';
      world.setAutoPlayPreset(preset);
      document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Lab-only Spawn / HP Scale / Speed buttons (strictly gated to Lab mode!)
  document.querySelectorAll<HTMLButtonElement>('.spawn-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (world.mode !== 'sandbox') return;
      audio.unlock();
      const kind = btn.dataset.spawn as
        | 'mixed'
        | 'swarm'
        | 'elite'
        | 'boss'
        | 'boss100'
        | 'boss150'
        | 'boss200'
        | 'boss_sugar'
        | 'boss_derp'
        | 'shield_sniper'
        | 'portal_blink'
        | 'dummies';
      document.querySelectorAll('.spawn-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      world.spawnSandboxFormation(kind);
    });
  });
  document.getElementById('pb-boss')!.addEventListener('click', () => {
    if (world.mode !== 'sandbox') return;
    audio.unlock();
    world.spawnSandboxFormation('boss');
  });

  document.querySelectorAll<HTMLButtonElement>('.hp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (world.mode !== 'sandbox') return;
      const scale = Number(btn.dataset.hpscale) || 1;
      world.setSandboxHpScale(scale);
      lblHpScale.textContent = `${scale}×`;
      document.querySelectorAll('.hp-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      world.spawnSandboxFormation(world.sandboxFormation);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (world.mode !== 'sandbox') return;
      timeScale = Number(btn.dataset.spd) || 1;
      lblSpeed.textContent = `${timeScale}×`;
      document.querySelectorAll('.spd-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Portrait thumb-friendly Focus button & drawer toggle
  const ptFocusBtn = document.getElementById('pt-focus-btn')!;
  ptFocusBtn.addEventListener('pointerdown', () => { input.touchFocusHeld = true; ptFocusBtn.classList.add('active'); });
  const releaseFocus = () => { input.touchFocusHeld = false; ptFocusBtn.classList.remove('active'); };
  ptFocusBtn.addEventListener('pointerup', releaseFocus);
  ptFocusBtn.addEventListener('pointercancel', releaseFocus);
  ptFocusBtn.addEventListener('pointerleave', releaseFocus);

  let mobileDrawerStep = 0;
  document.getElementById('pt-panel-btn')!.addEventListener('click', () => {
    if (world.mode === 'touhou') {
      mobileDrawerStep = mobileDrawerStep === 2 ? 0 : 2;
    } else {
      mobileDrawerStep = (mobileDrawerStep + 1) % 3;
    }
    leftWing.classList.toggle('mobile-open', mobileDrawerStep === 1);
    rightWing.classList.toggle('mobile-open', mobileDrawerStep === 2);
  });

  // Reliable exit auto-save (mobile visibilitychange + pagehide + beforeunload)
  const flushOnExit = () => {
    if (world.mode === 'arcade') persistArcadeIfNeeded('退页');
    flushArchiveIfDirty();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnExit();
  });
  window.addEventListener('pagehide', flushOnExit);
  window.addEventListener('beforeunload', flushOnExit);

  const onResize = () => {
    syncMobileAttr();
    const w = window.visualViewport?.width ?? window.innerWidth;
    const h = window.visualViewport?.height ?? window.innerHeight;
    renderer.resize(w, h, window.devicePixelRatio);
    floatText.resize(w, h, window.devicePixelRatio);
  };
  window.addEventListener('resize', onResize);
  window.visualViewport?.addEventListener('resize', onResize);
  onResize();

  world.reset(devUnlockActive ? 'sandbox' : 'arcade');
  if (!devUnlockActive) {
    world.paused = true;
    document.body.dataset.mode = 'arcade';
  }
  mountStaticPanels(world.getHudTelemetry());

  document.querySelectorAll<HTMLButtonElement>('.hud-wing button, .portrait-top button, .portrait-bottom button').forEach((btn) => {
    btn.addEventListener('click', () => btn.blur());
  });

  // ---- Main Fixed-60Hz Loop ----
  let lastNow = performance.now();
  let accumulator = 0;
  let hasPublishedSnapshot = false;

  function frame(now: number): void {
    const rawDt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    let steps = 0;

    if (!world.paused) {
      accumulator += rawDt * (world.mode === 'sandbox' ? timeScale : 1.0);
      const maxCatchup = 4;
      while (accumulator >= FIXED_DT && steps < maxCatchup) {
        const humanInput = input.sample();
        const inp = autoPilotEnabled ? autoPilot.computeInput(world).input : humanInput;
        world.step(inp);
        accumulator -= FIXED_DT;
        steps++;
      }
      if (steps === maxCatchup) accumulator = 0;
    }

    const shouldPublish = !hasPublishedSnapshot || steps > 0 || world.paused;
    if (shouldPublish) {
      world.publishSnapshot(snapshot);
      hasPublishedSnapshot = true;
    } else {
      snapshot.cues.length = 0;
    }
    if (snapshot.avatar.overdriveActive && !prevOverdriveActive && world.mode !== 'touhou') {
      showPlayerOverdriveCutin();
    }
    prevOverdriveActive = snapshot.avatar.overdriveActive;
    const activeBossDefId =
      world.activeBossRow >= 0 && world.enemies.pool.alive[world.activeBossRow] === 1
        ? catalog.enemies[world.enemies.defId[world.activeBossRow]!]?.def.id
        : '';
    const extraBgmActive =
      (world.mode === 'touhou' && world.touhou.stageIndex === 6) ||
      (world.mode === 'sandbox' && world.touhou.practiceSpellId !== null && world.touhou.stageIndex === 6) ||
      activeBossDefId === 'enemy.boss_hidden_sugar_bao' ||
      activeBossDefId === 'enemy.boss_hidden_derp_dragon';
    audio.setState(world.paused, snapshot.majorEncounterActive, snapshot.tierLevel, extraBgmActive);
    const renderDt = world.paused ? 0 : rawDt * (world.mode === 'sandbox' ? timeScale : 1.0);
    if (snapshot.cues.length > 0) {
      audio.ingestCues(snapshot.cues);
      floatText.ingestCues(snapshot.cues);
    }
    renderer.render(snapshot, renderDt);
    floatText.render(renderer.viewport, renderDt);

    if (now - lastHudSyncMs >= 100) {
      lastHudSyncMs = now;
      const hudTel = world.getHudTelemetry();
      updateHud(hudTel);
      if (world.mode === 'arcade' && arcadeSessionActive && !world.paused) {
        if (autoPilotEnabled && startOverlay.classList.contains('hidden')) {
          incrementalRunUsedAi = true;
        }
        // Save synchronously ONLY on 50-layer milestone crossings; otherwise >=5 min idle fallback
        if (world.depth >= 50 && Math.floor(world.depth / 50) > Math.floor(lastSavedDepth / 50)) {
          recordCurrentIncrementalClear(hudTel);
          persistArcadeIfNeeded('里程碑', true);
        } else if (
          now - lastAutoSaveMs >= INCREMENTAL_AUTO_SAVE_MS &&
          (world.depth !== lastSavedDepth || world.totalKills !== lastSavedKills)
        ) {
          scheduleIdleIncrementalSave();
        }
      }
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

bootstrap();

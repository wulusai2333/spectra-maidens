import './styles.css';
import { createRenderSnapshot, FIXED_DT, SPRITE_AVATAR_A, SPRITE_MAJOR_A } from '@danmaku/core';
import { GameWorld, type GameSaveState, type HudTelemetry } from '@danmaku/engine';
import { buildDefaultCatalog } from '@danmaku/content';
import { WebGLDanmakuRenderer } from '@danmaku/render-webgl';
import { ArcadeAudioEngine } from '@danmaku/audio';
import { InputController } from './input';
import { FloatingTextOverlay } from './floating-text';

const SAVE_STORAGE_KEY = 'prism-danmaku:save:v1';
const PREFS_STORAGE_KEY = 'prism-danmaku:prefs:v1';

interface UserPrefs {
  bgmVol: number;
  sfxVol: number;
  bulletVisPct: number;
  enemyVisPct: number;
  fxIntensityPct: number;
  alwaysShowHitbox: boolean;
  bloomEnabled: boolean;
  useLineArtSprites: boolean;
  spriteBackdropOn: boolean;
  floatTextEnabled: boolean;
  dragSensPct: number;
  qualityTier: 'low' | 'medium' | 'high';
  autoEvolutionMode: 'modal' | 'auto' | 'manual';
}

function loadSavedRun(): GameSaveState | null {
  try {
    const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameSaveState;
    if (parsed && parsed.version === 1 && Number.isFinite(parsed.depth) && parsed.depth >= 1) {
      return parsed;
    }
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
  return null;
}

function saveRunToStorage(state: GameSaveState): boolean {
  try {
    window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function loadPrefs(): UserPrefs {
  const defaults: UserPrefs = {
    bgmVol: 36,
    sfxVol: 44,
    bulletVisPct: 100,
    enemyVisPct: 48,
    fxIntensityPct: 100,
    alwaysShowHitbox: false,
    bloomEnabled: true,
    useLineArtSprites: true,
    spriteBackdropOn: true,
    floatTextEnabled: true,
    dragSensPct: 100,
    qualityTier: 'high',
    autoEvolutionMode: 'modal',
  };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<UserPrefs>;
    return {
      bgmVol: typeof p.bgmVol === 'number' ? Math.max(0, Math.min(100, p.bgmVol)) : defaults.bgmVol,
      sfxVol: typeof p.sfxVol === 'number' ? Math.max(0, Math.min(100, p.sfxVol)) : defaults.sfxVol,
      bulletVisPct: typeof p.bulletVisPct === 'number' ? Math.max(15, Math.min(100, p.bulletVisPct)) : defaults.bulletVisPct,
      enemyVisPct: typeof p.enemyVisPct === 'number' ? Math.max(30, Math.min(80, p.enemyVisPct)) : defaults.enemyVisPct,
      fxIntensityPct: typeof p.fxIntensityPct === 'number' ? Math.max(25, Math.min(100, p.fxIntensityPct)) : defaults.fxIntensityPct,
      alwaysShowHitbox: !!p.alwaysShowHitbox,
      bloomEnabled: p.bloomEnabled ?? defaults.bloomEnabled,
      useLineArtSprites: p.useLineArtSprites ?? defaults.useLineArtSprites,
      spriteBackdropOn: p.spriteBackdropOn ?? defaults.spriteBackdropOn,
      floatTextEnabled: p.floatTextEnabled ?? defaults.floatTextEnabled,
      dragSensPct: typeof p.dragSensPct === 'number' ? Math.max(60, Math.min(200, p.dragSensPct)) : defaults.dragSensPct,
      qualityTier: p.qualityTier === 'low' || p.qualityTier === 'medium' || p.qualityTier === 'high' ? p.qualityTier : defaults.qualityTier,
      autoEvolutionMode: p.autoEvolutionMode === 'auto' || p.autoEvolutionMode === 'manual' || p.autoEvolutionMode === 'modal' ? p.autoEvolutionMode : defaults.autoEvolutionMode,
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

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const textCanvas = document.getElementById('text-canvas') as HTMLCanvasElement;
  const catalog = buildDefaultCatalog();
  const world = new GameWorld(catalog, { mode: 'sandbox', seed: 2026 });
  const renderer = new WebGLDanmakuRenderer(canvas);
  // Load Route A transparent neon line-art sprites + Sprite Rig manifest (seamless fallback until atlas PNGs are present)
  void renderer.loadSpriteTexture(SPRITE_AVATAR_A, '/assets/sprites/player_whale_sprite.png');
  void renderer.loadSpriteTexture(SPRITE_MAJOR_A, '/assets/sprites/boss_dragon_sprite.png');
  void renderer.loadRigManifest('/assets/sprites/rig-manifest.json');
  const floatText = new FloatingTextOverlay(textCanvas);
  const audio = new ArcadeAudioEngine();

  const snapshot = createRenderSnapshot({
    sigils: 256,
    units: 1024,
    beams: 4096,
    allied: 16384,
    hostile: 4096,
    orbitals: 64,
  });

  const input = new InputController(canvas, () => renderer.viewport, {
    onAudioUnlock: () => audio.unlock(),
    onToggleMute: () => toggleMute(),
    onTogglePause: () => togglePause(),
    onEvolutionPick: (idx) => handleEvolutionChoice(idx),
  });

  let timeScale = 1.0;
  let lastHudSyncMs = 0;
  let lastAutoSaveMs = performance.now();
  let lastSavedDepth = 1;
  const prefs = loadPrefs();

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
  const btnSpriteBackdrop = document.getElementById('btn-sprite-backdrop')!;
  const btnArtToggleSprites = document.getElementById('btn-art-toggle-sprites')!;
  const btnArtToggleBackdrop = document.getElementById('btn-art-toggle-backdrop')!;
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
  let activeWeaponFilter: 'all' | 'signature' | 'astral' | 'classic' = 'all';
  const leftWing = document.getElementById('left-wing')!;
  const rightWing = document.getElementById('right-wing')!;
  const weaponListEl = document.getElementById('weapon-list')!;
  const synergyListEl = document.getElementById('synergy-list')!;
  const bossBanner = document.getElementById('boss-banner')!;
  const bossNameEl = document.getElementById('boss-name')!;
  const bossPhaseEl = document.getElementById('boss-phase')!;
  const bossHpFill = document.getElementById('boss-hp-fill')!;
  const bossCutinEl = document.getElementById('boss-cutin')!;
  const bossCutinNameEl = document.getElementById('boss-cutin-name')!;
  const bossCutinSubEl = document.getElementById('boss-cutin-sub')!;
  let lastBossCutinKey = '';
  let bossCutinTimer: number | null = null;
  const spellBanner = document.getElementById('spell-banner')!;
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
  const barShield = document.getElementById('bar-shield')!;
  const barHp = document.getElementById('bar-hp')!;
  const barOverdrive = document.getElementById('bar-overdrive')!;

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
  const btnMute = document.getElementById('btn-mute')!;
  const ptMuteBtn = document.getElementById('pt-mute-btn')!;
  const btnAutoOd = document.getElementById('btn-auto-od')!;

  function toggleMute(): void {
    const next = !audio.isMuted();
    audio.setMuted(next);
    const label = next ? '🔇' : '🔊';
    btnMute.textContent = label;
    ptMuteBtn.textContent = label;
  }

  function togglePause(): void {
    world.paused = !world.paused;
    btnPause.textContent = world.paused ? '继续' : '暂停';
    audio.setState(world.paused, snapshot.majorEncounterActive);
  }

  function persistArcadeIfNeeded(reason: string): void {
    if (world.mode !== 'arcade') return;
    if (saveRunToStorage(world.exportSaveState())) {
      lastAutoSaveMs = performance.now();
      lastSavedDepth = world.depth;
      lblSaveStatus.textContent = `已存档 (${reason} · 第${world.depth}层)`;
    }
  }

  function switchMode(mode: 'sandbox' | 'arcade', savedState?: GameSaveState | null): void {
    audio.unlock();
    renderer.clearVfx();
    floatText.clear();
    if (mode === 'arcade' && savedState) {
      world.importSaveState(savedState);
      lastSavedDepth = world.depth;
    } else {
      world.reset(mode);
      lastSavedDepth = 1;
    }
    world.setAutoEvolutionMode(prefs.autoEvolutionMode);
    world.paused = false;
    btnPause.textContent = '暂停';
    btnModeSandbox.classList.toggle('active', mode === 'sandbox');
    btnModeArcade.classList.toggle('active', mode === 'arcade');
    sandboxLevelRow.classList.toggle('hidden', mode !== 'sandbox');
    sandboxHpRow.classList.toggle('hidden', mode !== 'sandbox');
    arcadePresetRow.classList.toggle('hidden', mode !== 'arcade');
    // Sync preset active button with restored world state
    document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === world.autoPlayPreset);
    });
    btnAutoOd.textContent = `自动秘仪: ${world.autoOverdrive ? '开' : '关'}`;
    btnAutoOd.classList.toggle('active', world.autoOverdrive);
    syncDynamicPanels(world.getHudTelemetry());
  }

  let renderedEvoOfferKey = '';
  function handleEvolutionChoice(idx: number): boolean {
    if (!world.evolution.pendingChoices) return false;
    const ok = world.chooseEvolution(idx);
    if (ok) {
      renderedEvoOfferKey = '';
      evolutionModal.classList.add('hidden');
      audio.setState(false, snapshot.majorEncounterActive);
      persistArcadeIfNeeded('进化');
      syncDynamicPanels(world.getHudTelemetry());
    }
    return ok;
  }

  function renderEvolutionModal(tel: HudTelemetry): void {
    const choices = tel.pendingEvolutionChoices;
    if (!choices || choices.length === 0) {
      if (!evolutionModal.classList.contains('hidden')) {
        evolutionModal.classList.add('hidden');
        renderedEvoOfferKey = '';
      }
      return;
    }
    const key = choices.map((c) => c.choiceId).join('|');
    if (key === renderedEvoOfferKey) return;
    renderedEvoOfferKey = key;

    input.clearAll();
    audio.setState(true, snapshot.majorEncounterActive);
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
    audio.unlock();
    if (world.mode !== 'sandbox') switchMode('sandbox');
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

  // ---- Build Weapon & Synergy DOM ONCE (NEVER destroy/recreate DOM during gameplay — 100% reliable clicks!) ----
  interface WeaponCardRefs {
    readonly item: HTMLDivElement;
    readonly lvEl: HTMLSpanElement;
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

      // Entire top bar is one button so clicking name, dot, OR level badge ALWAYS toggles cleanly!
      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.className = 'weapon-top weapon-toggle';
      const leftSpan = document.createElement('span');
      leftSpan.className = 'weapon-name-wrap';
      leftSpan.innerHTML = `<span class="weapon-dot"></span><span>${w.name}</span>`;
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
            // In Sandbox: multi-toggle branch ON/OFF so all branches can stack simultaneously!
            // In Arcade: branches are unlocked permanently via Evolution 3-choice (no overwrite!)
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
      weaponRefs.push({ item, lvEl, branchRow, branchBtns });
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

    syncDynamicPanels(tel);
  }

  function syncDynamicPanels(tel: HudTelemetry): void {
    for (let i = 0; i < tel.weapons.length; i++) {
      const w = tel.weapons[i]!;
      const ref = weaponRefs[i];
      if (!ref) continue;
      const wCat = catalog.weapons[i]!.category;
      const visible = activeWeaponFilter === 'all' || wCat === activeWeaponFilter;
      ref.item.classList.toggle('hidden', !visible);
      ref.item.classList.toggle('active', w.owned && w.enabled);
      const statusText = w.owned
        ? (w.enabled ? `Lv.${w.level}` : '已停用')
        : (w.isTarget ? `攒钱中 (${w.unlockCost}GP)` : `解锁 ${w.unlockCost}GP`);
      if (ref.lvEl.textContent !== statusText) ref.lvEl.textContent = statusText;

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

  function updateHud(tel: HudTelemetry): void {
    valDepth.textContent = String(tel.depth);
    valMilestone.textContent = `里程碑 ${tel.nextMilestone} 层`;
    valDps.textContent = tel.dpsText;
    valGp.textContent = `GP ${tel.gpText}`;
    valGraze.textContent = `×${tel.grazeMult.toFixed(2)}`;
    valGrazeCnt.textContent = `${tel.grazeCount} 次${tel.focusActive ? ' · 精准中' : ''}`;
    valScale.textContent = `${tel.playerBulletCount} 弹`;
    valBeams.textContent = `光束/雷 ${tel.beamCount} · 敌 ${tel.enemyCount}`;

    barShield.style.width = `${Math.round(tel.shieldFrac * 100)}%`;
    barHp.style.width = `${Math.round(tel.hpFrac * 100)}%`;
    barOverdrive.style.width = `${Math.round(tel.overdriveFrac * 100)}%`;

    ptDepth.textContent = String(tel.depth);
    ptMs.textContent = `/${tel.nextMilestone}`;
    ptKills.textContent = String(tel.kills);
    ptGraze.textContent = `×${tel.grazeMult.toFixed(2)}`;

    if (tel.bossActive) {
      bossBanner.classList.remove('hidden');
      bossBanner.classList.toggle('is-invuln', tel.bossInvulnerable);
      bossNameEl.textContent = tel.bossName;
      bossPhaseEl.textContent = tel.bossPhaseLabel;
      bossHpFill.style.width = `${Math.round(tel.bossHpFrac * 100)}%`;

      // Trigger Boss holographic transparent line-art cut-in portrait on encounter start & phase shifts!
      const cutinKey = `${tel.bossName}#${tel.bossPhaseIndex}`;
      if (cutinKey !== lastBossCutinKey) {
        lastBossCutinKey = cutinKey;
        bossCutinNameEl.textContent = tel.bossName;
        bossCutinSubEl.textContent = tel.bossPhaseLabel;
        bossCutinEl.classList.add('hidden');
        void bossCutinEl.offsetWidth; // Restart CSS animation cleanly
        bossCutinEl.classList.remove('hidden');
        if (bossCutinTimer !== null) window.clearTimeout(bossCutinTimer);
        bossCutinTimer = window.setTimeout(() => {
          bossCutinEl.classList.add('hidden');
        }, 2550);
      }
    } else {
      bossBanner.classList.add('hidden');
      bossBanner.classList.remove('is-invuln');
      lastBossCutinKey = '';
    }

    if (tel.spellBannerAlpha > 0.02 && tel.spellBannerText) {
      spellBanner.classList.remove('hidden');
      spellBanner.textContent = tel.spellBannerText;
      spellBanner.style.opacity = tel.spellBannerAlpha.toFixed(2);
    } else {
      spellBanner.classList.add('hidden');
    }

    // Evolution credit badge & mode-respecting auto-open in Arcade mode
    const evoText = tel.mode === 'sandbox'
      ? `测试进化三选一`
      : `进化三选一 ◆${tel.evolutionCredits}/${tel.maxEvolutionCredits}`;
    if (btnEvolution.textContent !== evoText) btnEvolution.textContent = evoText;
    btnEvolution.classList.toggle('active', tel.evolutionCredits > 0);
    if (
      tel.mode === 'arcade' &&
      tel.autoEvolutionMode === 'modal' &&
      tel.evolutionCredits > 0 &&
      !tel.pendingEvolutionChoices &&
      !world.paused
    ) {
      world.openEvolutionModal(false);
    }
    renderEvolutionModal(world.getHudTelemetry());

    // Auto-investment brief (Arcade mode)
    if (lblAutoLast.textContent !== tel.lastAutoPurchaseText) {
      lblAutoLast.textContent = tel.lastAutoPurchaseText;
    }
    if (lblAutoNext.textContent !== tel.nextAutoPurchaseText) {
      lblAutoNext.textContent = tel.nextAutoPurchaseText;
    }
    barAutoSave.style.width = `${Math.round(tel.targetSaveProgress01 * 100)}%`;

    // Buff chips (includes Momentum streak!)
    const buffChips: string[] = [];
    if (tel.momentumStreak > 0) buffChips.push(`连胜${tel.momentumStreak} (-${tel.momentumStreak * 3}%推进)`);
    if (tel.milestoneBonusMult > 1.01) buffChips.push(`里程碑×${tel.milestoneBonusMult.toFixed(2)}`);
    if (tel.buffs.damageStacks > 0) buffChips.push(`全伤+${tel.buffs.damageStacks * 24}%`);
    if (tel.buffs.fireRateStacks > 0) buffChips.push(`射速×${Math.pow(1.16, tel.buffs.fireRateStacks).toFixed(2)}`);
    if (tel.buffs.shieldStacks > 0) buffChips.push(`坚盾×${tel.buffs.shieldStacks}`);
    if (tel.buffs.grazeOverdriveStacks > 0) buffChips.push(`擦弹+${tel.buffs.grazeOverdriveStacks * 35}%`);
    if (tel.buffs.beamSplitStacks > 0) buffChips.push(`分叉+${tel.buffs.beamSplitStacks}`);
    const nextBuffHtml = buffChips.map((b) => `<span class="buff-chip">${b}</span>`).join('');
    if (buffStripEl.innerHTML !== nextBuffHtml) buffStripEl.innerHTML = nextBuffHtml;

    // Update Stats & DPS breakdown modal live only when open (zero wasted DOM work!)
    if (!utilityModal.classList.contains('hidden')) {
      statMaxDepth.textContent = String(tel.career.maxDepthReached);
      statMaxGraze.textContent = String(tel.career.maxGrazeCount);
      statTotalKills.textContent = String(tel.career.totalKillsAllTime);
      const badgeTiers = [50, 100, 150, 200];
      milestoneWallEl.innerHTML = badgeTiers
        .map((m) => {
          const ok = tel.career.milestonesCleared.includes(m) || tel.career.maxDepthReached > m;
          return `<span class="ms-badge ${ok ? 'cleared' : ''}">${ok ? '✦ ' : ''}${m}层里程碑</span>`;
        })
        .join('');
      weaponDpsListEl.innerHTML = tel.weaponStats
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
    }

    syncDynamicPanels(tel);
  }

  // ---- Wire Controls & Restore Persisted Preferences ----
  const existingSave = loadSavedRun();
  if (existingSave) {
    btnStartContinue.textContent = `继续上次无尽进度（第 ${existingSave.depth} 层 · Lv.${existingSave.level}）`;
    btnStartContinue.classList.remove('hidden');
  }
  btnStartContinue.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    switchMode('arcade', loadSavedRun());
  });
  document.getElementById('start-sandbox')!.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    switchMode('sandbox');
  });
  document.getElementById('start-arcade')!.addEventListener('click', () => {
    startOverlay.classList.add('hidden');
    switchMode('arcade');
  });

  btnModeSandbox.addEventListener('click', () => switchMode('sandbox'));
  btnModeArcade.addEventListener('click', () => switchMode('arcade'));
  document.getElementById('btn-all-on')!.addEventListener('click', () => applyPreset('all'));
  document.getElementById('btn-prism-tesla')!.addEventListener('click', () => applyPreset('prism_tesla'));
  document.getElementById('btn-astral-all')!.addEventListener('click', () => applyPreset('astral'));
  document.getElementById('pb-all-on')!.addEventListener('click', () => applyPreset('all'));
  document.getElementById('pb-prism-tesla')!.addEventListener('click', () => applyPreset('prism_tesla'));

  rngSandboxLv.addEventListener('input', () => {
    const lv = Number(rngSandboxLv.value);
    lblSandboxLv.textContent = `Lv.${lv}`;
    world.setAllWeaponLevels(lv);
    syncDynamicPanels(world.getHudTelemetry());
  });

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
      const q = btn.dataset.quality as 'low' | 'medium' | 'high';
      applyQuality(q);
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
  btnAlwaysHitbox.addEventListener('click', () => {
    applyHitboxToggle(!prefs.alwaysShowHitbox);
    savePrefs(prefs);
  });

  const applyBloomToggle = (on: boolean) => {
    prefs.bloomEnabled = on;
    renderer.bloomEnabled = on;
    btnBloomToggle.textContent = `选择性辉光: ${on ? '开' : '关'}`;
    btnBloomToggle.classList.toggle('active', on);
  };
  applyBloomToggle(prefs.bloomEnabled);
  btnBloomToggle.addEventListener('click', () => {
    applyBloomToggle(!prefs.bloomEnabled);
    savePrefs(prefs);
  });

  const applyLineArtSpritesToggle = (on: boolean) => {
    prefs.useLineArtSprites = on;
    renderer.useLineArtSprites = on;
    btnLineArtSprites.textContent = `线稿精灵通道: ${on ? '开' : '关'}`;
    btnLineArtSprites.classList.toggle('active', on);
    btnArtToggleSprites.textContent = `线稿精灵: ${on ? '开' : '关 (原几何体)'}`;
    btnArtToggleSprites.classList.toggle('active', on);
  };
  applyLineArtSpritesToggle(prefs.useLineArtSprites);
  const toggleSprites = () => {
    applyLineArtSpritesToggle(!prefs.useLineArtSprites);
    savePrefs(prefs);
  };
  btnLineArtSprites.addEventListener('click', toggleSprites);
  btnArtToggleSprites.addEventListener('click', toggleSprites);

  const applySpriteBackdropToggle = (on: boolean) => {
    prefs.spriteBackdropOn = on;
    renderer.spriteBackdropOpacity = on ? 1.0 : 0.0;
    btnSpriteBackdrop.textContent = `半透明底壳衬底: ${on ? '开' : '纯空心线稿'}`;
    btnSpriteBackdrop.classList.toggle('active', on);
    btnArtToggleBackdrop.textContent = on ? '底壳衬底: 暗色半透明 (防穿帮)' : '底壳衬底: 0% 纯空心透明线稿';
    btnArtToggleBackdrop.classList.toggle('active', on);
  };
  applySpriteBackdropToggle(prefs.spriteBackdropOn);
  const toggleBackdrop = () => {
    applySpriteBackdropToggle(!prefs.spriteBackdropOn);
    savePrefs(prefs);
  };
  btnSpriteBackdrop.addEventListener('click', toggleBackdrop);
  btnArtToggleBackdrop.addEventListener('click', toggleBackdrop);

  const applyFloatTextToggle = (on: boolean) => {
    prefs.floatTextEnabled = on;
    floatText.enabled = on;
    if (!on) floatText.clear();
    btnFloatText.textContent = `伤害飘字: ${on ? '开' : '关'}`;
    btnFloatText.classList.toggle('active', on);
  };
  applyFloatTextToggle(prefs.floatTextEnabled);
  btnFloatText.addEventListener('click', () => {
    applyFloatTextToggle(!prefs.floatTextEnabled);
    savePrefs(prefs);
  });

  rngDragSens.value = String(prefs.dragSensPct);
  lblDragSens.textContent = `${(prefs.dragSensPct / 100).toFixed(1)}×`;
  input.dragSensitivity = prefs.dragSensPct / 100;
  rngDragSens.addEventListener('input', () => {
    prefs.dragSensPct = Number(rngDragSens.value);
    lblDragSens.textContent = `${(prefs.dragSensPct / 100).toFixed(1)}×`;
    input.dragSensitivity = prefs.dragSensPct / 100;
    savePrefs(prefs);
  });

  // Weapon category quick filter (All / Signature / Astral / Classic)
  document.querySelectorAll<HTMLButtonElement>('.wcat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeWeaponFilter = (btn.dataset.wcat as 'all' | 'signature' | 'astral' | 'classic') || 'all';
      document.querySelectorAll('.wcat-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      syncDynamicPanels(world.getHudTelemetry());
    });
  });

  // Unified Utility Modal (Stats / Lab / Art Preview / Settings)
  const openUtilityTab = (tab: 'stats' | 'lab' | 'art' | 'settings') => {
    input.clearAll();
    utilityModal.classList.remove('hidden');
    document.querySelectorAll<HTMLButtonElement>('.util-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.utab === tab);
    });
    document.getElementById('utab-stats')!.classList.toggle('hidden', tab !== 'stats');
    document.getElementById('utab-lab')!.classList.toggle('hidden', tab !== 'lab');
    document.getElementById('utab-art')!.classList.toggle('hidden', tab !== 'art');
    document.getElementById('utab-settings')!.classList.toggle('hidden', tab !== 'settings');
    updateHud(world.getHudTelemetry());
  };
  document.getElementById('btn-open-stats')!.addEventListener('click', () => openUtilityTab('stats'));
  document.getElementById('btn-open-lab')!.addEventListener('click', () => openUtilityTab('lab'));
  document.getElementById('btn-open-art')!.addEventListener('click', () => openUtilityTab('art'));
  document.getElementById('btn-open-settings')!.addEventListener('click', () => openUtilityTab('settings'));
  document.getElementById('btn-art-spawn-boss')!.addEventListener('click', () => {
    audio.unlock();
    utilityModal.classList.add('hidden');
    startOverlay.classList.add('hidden');
    if (world.mode !== 'sandbox') switchMode('sandbox');
    world.spawnSandboxFormation('boss');
  });
  document.getElementById('pt-stats-btn')!.addEventListener('click', () => openUtilityTab('stats'));
  document.getElementById('btn-close-util')!.addEventListener('click', () => utilityModal.classList.add('hidden'));
  utilityModal.addEventListener('click', (e) => {
    if (e.target === utilityModal) utilityModal.classList.add('hidden');
  });
  document.querySelectorAll<HTMLButtonElement>('.util-tab').forEach((btn) => {
    btn.addEventListener('click', () => openUtilityTab(btn.dataset.utab as 'stats' | 'lab' | 'art' | 'settings'));
  });

  btnPause.addEventListener('click', () => { audio.unlock(); togglePause(); });
  btnMute.addEventListener('click', () => { audio.unlock(); toggleMute(); });
  ptMuteBtn.addEventListener('click', () => { audio.unlock(); toggleMute(); });

  const triggerOd = () => {
    audio.unlock();
    world.triggerOverdriveRitual();
  };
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

  const evoModeLabels: Record<'modal' | 'auto' | 'manual', string> = {
    modal: '进化: 弹窗',
    auto: '进化: 自动托管',
    manual: '进化: 手动',
  };
  world.setAutoEvolutionMode(prefs.autoEvolutionMode);
  btnEvoMode.textContent = evoModeLabels[prefs.autoEvolutionMode];
  btnEvoMode.classList.toggle('active', prefs.autoEvolutionMode === 'auto');
  btnEvoMode.addEventListener('click', () => {
    const order: ('modal' | 'auto' | 'manual')[] = ['modal', 'auto', 'manual'];
    const next = order[(order.indexOf(world.autoEvolutionMode) + 1) % order.length]!;
    prefs.autoEvolutionMode = next;
    world.setAutoEvolutionMode(next);
    btnEvoMode.textContent = evoModeLabels[next];
    btnEvoMode.classList.toggle('active', next === 'auto');
    savePrefs(prefs);
  });

  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset as 'balanced' | 'offense' | 'afk_defense' | 'prism_tesla';
      world.setAutoPlayPreset(preset);
      document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Spawn buttons
  document.querySelectorAll<HTMLButtonElement>('.spawn-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock();
      const kind = btn.dataset.spawn as 'mixed' | 'swarm' | 'elite' | 'boss' | 'boss100' | 'boss150' | 'boss200' | 'shield_sniper' | 'portal_blink' | 'dummies';
      document.querySelectorAll('.spawn-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      world.spawnSandboxFormation(kind);
    });
  });
  document.getElementById('pb-boss')!.addEventListener('click', () => {
    audio.unlock();
    world.spawnSandboxFormation('boss');
  });

  // Sandbox enemy durability multiplier (0.5x / 1x / 3x / 10x)
  document.querySelectorAll<HTMLButtonElement>('.hp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scale = Number(btn.dataset.hpscale) || 1;
      world.setSandboxHpScale(scale);
      lblHpScale.textContent = `${scale}×`;
      document.querySelectorAll('.hp-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (world.mode === 'sandbox') {
        world.spawnSandboxFormation(world.sandboxFormation);
      }
    });
  });

  // Time scale buttons (0.25x slow-mo to inspect Prism refraction & Tesla fractal arcs!)
  document.querySelectorAll<HTMLButtonElement>('.spd-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      timeScale = Number(btn.dataset.spd) || 1;
      lblSpeed.textContent = `${timeScale}×`;
      document.querySelectorAll('.spd-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Portrait focus button (press-and-hold slow precision!)
  const ptFocusBtn = document.getElementById('pt-focus-btn')!;
  ptFocusBtn.addEventListener('pointerdown', () => { input.touchFocusHeld = true; ptFocusBtn.classList.add('active'); });
  const releaseFocus = () => { input.touchFocusHeld = false; ptFocusBtn.classList.remove('active'); };
  ptFocusBtn.addEventListener('pointerup', releaseFocus);
  ptFocusBtn.addEventListener('pointercancel', releaseFocus);
  ptFocusBtn.addEventListener('pointerleave', releaseFocus);

  // Portrait panel drawer toggle
  let mobileDrawerStep = 0; // 0 closed, 1 left weapons, 2 right stats
  document.getElementById('pt-panel-btn')!.addEventListener('click', () => {
    mobileDrawerStep = (mobileDrawerStep + 1) % 3;
    leftWing.classList.toggle('mobile-open', mobileDrawerStep === 1);
    rightWing.classList.toggle('mobile-open', mobileDrawerStep === 2);
  });

  // Keep viewport crisp on any resize / orientation change!
  const onResize = () => {
    renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    floatText.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  };
  window.addEventListener('resize', onResize);
  onResize();

  // Initial panel mount ONCE & demo render behind title overlay
  world.reset('sandbox');
  mountStaticPanels(world.getHudTelemetry());

  // Blur any HUD button after click so Spacebar never re-triggers a focused button
  document.querySelectorAll<HTMLButtonElement>('.hud-wing button, .portrait-top button, .portrait-bottom button').forEach((btn) => {
    btn.addEventListener('click', () => btn.blur());
  });

  // ---- Main Fixed-60Hz Loop ----
  let lastNow = performance.now();
  let accumulator = 0;

  function frame(now: number): void {
    const rawDt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;

    if (!world.paused) {
      accumulator += rawDt * timeScale;
      let steps = 0;
      const maxCatchup = 4;
      while (accumulator >= FIXED_DT && steps < maxCatchup) {
        const inp = input.sample();
        world.step(inp);
        accumulator -= FIXED_DT;
        steps++;
      }
      if (steps === maxCatchup) accumulator = 0;
    }

    world.publishSnapshot(snapshot);
    audio.setState(world.paused, snapshot.majorEncounterActive, snapshot.tierLevel);
    audio.ingestCues(snapshot.cues);
    renderer.render(snapshot, rawDt * timeScale);
    floatText.ingestCues(snapshot.cues);
    floatText.render(renderer.viewport, rawDt * timeScale);

    if (now - lastHudSyncMs >= 100) {
      lastHudSyncMs = now;
      updateHud(world.getHudTelemetry());
      if (world.mode === 'arcade' && !world.paused) {
        if (world.depth > lastSavedDepth) {
          persistArcadeIfNeeded('破层');
        } else if (now - lastAutoSaveMs >= 15000) {
          persistArcadeIfNeeded('定时');
        }
      }
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

bootstrap();

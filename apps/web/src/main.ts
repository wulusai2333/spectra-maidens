import './styles.css';
import { createInstanceLayer, createRenderSnapshot, FIXED_DT } from '@danmaku/core';
import { GameWorld, SuperAutoPilot, type LabRuleSim } from '@danmaku/engine';
import { buildDefaultCatalog } from '@danmaku/content';
import { WebGLDanmakuRenderer } from '@danmaku/render-webgl';
import { ArcadeAudioEngine } from '@danmaku/audio';
import { InputController } from './input';
import { FloatingTextOverlay } from './floating-text';
import { loadArchive, requestPersistentStorage } from './archive';
import { detectMobileDevice, loadPrefs } from './prefs';
import { createSettingsController, type SettingsController } from './settings-controller';
import { createRosterController, type RosterController } from './roster-controller';
import { createModeArchiveBridge, type ModeArchiveBridge } from './mode-archive-bridge';
import { createHudController, type HudController } from './hud-controller';

function bootstrap(): void {
  const syncMobileAttr = () => {
    document.body.dataset.mobile = detectMobileDevice() ? '1' : '0';
  };
  syncMobileAttr();

  const bootLoaderEl = document.getElementById('boot-loader')!;
  const bootStatusEl = document.getElementById('boot-status')!;
  const bootBarFillEl = document.getElementById('boot-bar-fill')!;
  const bootPctEl = document.getElementById('boot-pct')!;

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const textCanvas = document.getElementById('text-canvas') as HTMLCanvasElement;
  const catalog = buildDefaultCatalog();
  const world = new GameWorld(catalog, { mode: 'sandbox', seed: 2026 });
  const autoPilot = new SuperAutoPilot();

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

  const startOverlay = document.getElementById('start-overlay')!;
  const evolutionModal = document.getElementById('evolution-modal')!;
  const utilityModal = document.getElementById('utility-modal')!;
  const touhouResultModal = document.getElementById('touhou-result-modal')!;
  const autopilotConfirmModal = document.getElementById('autopilot-confirm-modal')!;
  const leftWing = document.getElementById('left-wing')!;
  const rightWing = document.getElementById('right-wing')!;
  const lblSpeed = document.getElementById('lbl-speed')!;
  const lblHpScale = document.getElementById('lbl-hp-scale')!;
  const btnAutoOd = document.getElementById('btn-auto-od')!;

  const isAnyBlockingOverlayOpen = (): boolean =>
    !bootLoaderEl.classList.contains('hidden') ||
    !startOverlay.classList.contains('hidden') ||
    !evolutionModal.classList.contains('hidden') ||
    !utilityModal.classList.contains('hidden') ||
    !touhouResultModal.classList.contains('hidden') ||
    !autopilotConfirmModal.classList.contains('hidden');

  let settings!: SettingsController;
  let roster!: RosterController;
  let bridge!: ModeArchiveBridge;
  let hud!: HudController;

  const input = new InputController(canvas, () => renderer.viewport, {
    onAudioUnlock: () => audio.unlock(),
    onToggleMute: () => settings.toggleMute(),
    onTogglePause: () => settings.togglePause(),
    onEscape: () => {
      if (!autopilotConfirmModal.classList.contains('hidden')) {
        settings.closeAutoPilotConfirm(false);
        return true;
      }
      if (!utilityModal.classList.contains('hidden')) {
        utilityModal.classList.add('hidden');
        return true;
      }
      return false;
    },
    onEvolutionPick: (idx) => hud.handleEvolutionChoice(idx),
    isGameplayBlocked: isAnyBlockingOverlayOpen,
  });

  settings = createSettingsController({
    world,
    autoPilot,
    renderer,
    floatText,
    audio,
    input,
    snapshot,
    prefs,
    isAnyBlockingOverlayOpen,
    isDevUnlockActive: () => bridge.isDevUnlockActive(),
    isTouhouRunUsedAi: () => bridge.isTouhouRunUsedAi(),
    markTouhouRunUsedAi: () => bridge.markTouhouRunUsedAi(),
    updateHud: (tel) => hud.updateHud(tel),
  });

  roster = createRosterController({
    catalog,
    world,
    renderer,
    audio,
    prefs,
    archive,
    isDevUnlockActive: () => bridge.isDevUnlockActive(),
    isExtraUnlocked: () => bridge.isExtraUnlocked(),
    syncDynamicPanels: (tel) => hud.syncDynamicPanels(tel),
    openUtilityTab: (tab) => settings.openUtilityTab(tab),
    switchMode: (mode) => bridge.switchMode(mode),
    resetBossCutinKey: () => hud.resetBossCutinKey(),
  });

  bridge = createModeArchiveBridge({
    catalog,
    world,
    autoPilot,
    renderer,
    floatText,
    audio,
    input,
    prefs,
    archive,
    isAutoPilotEnabled: () => settings.isAutoPilotEnabled(),
    applyAutoPilotUi: () => settings.applyAutoPilotUi(),
    syncPauseLabels: (paused) => settings.syncPauseLabels(paused),
    openUtilityTab: (tab) => settings.openUtilityTab(tab),
    applyPlayerSelection: (charId, tier, persist, syncGallery) =>
      roster.applyPlayerSelection(charId, tier, persist, syncGallery),
    resolveCharName: (id) => roster.findCharacter(id)?.name ?? id,
    resetHudTransientKeys: (opts) => hud.resetTransientKeys(opts),
    syncDynamicPanels: (tel) => hud.syncDynamicPanels(tel),
    updateHud: (tel) => hud.updateHud(tel),
  });

  hud = createHudController({
    world,
    autoPilot,
    audio,
    input,
    snapshot,
    prefs,
    archive,
    roster,
    isAutoPilotEnabled: () => settings.isAutoPilotEnabled(),
    isTouhouRunUsedAi: () => bridge.isTouhouRunUsedAi(),
    syncTouhouArchive: (tel) => bridge.syncTouhouArchive(tel),
    renderArchiveTab: (tel) => bridge.renderArchiveTab(tel),
    syncDevReleaseUi: () => bridge.syncDevReleaseUi(),
    persistArcadeIfNeeded: (reason, updateBackup) => bridge.persistArcadeIfNeeded(reason, updateBackup),
    recordCurrentIncrementalClear: (tel) => bridge.recordCurrentIncrementalClear(tel),
    markIncrementalRestart: () => bridge.markIncrementalRestart(),
    openUtilityTab: (tab) => settings.openUtilityTab(tab),
    switchMode: (mode, opts) => bridge.switchMode(mode, opts),
  });

  // ---- Overdrive, Sandbox Controls, Mobile Controls & Lifecycle ----
  let timeScale = 1.0;

  const triggerOd = () => {
    audio.unlock();
    world.triggerOverdriveRitual(true);
  };
  document.getElementById('btn-overdrive')!.addEventListener('click', triggerOd);
  document.getElementById('pb-overdrive')!.addEventListener('click', triggerOd);
  btnAutoOd.addEventListener('click', () => {
    world.autoOverdrive = !world.autoOverdrive;
    btnAutoOd.textContent = `自动秘仪: ${world.autoOverdrive ? '开' : '关'}`;
    btnAutoOd.classList.toggle('active', world.autoOverdrive);
  });

  document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (world.mode !== 'sandbox') return;
      const sim = btn.dataset.labsim as LabRuleSim;
      world.setLabRuleSim(sim);
      document.querySelectorAll<HTMLButtonElement>('.labsim-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.labsim === sim);
      });
      hud.updateHud(world.getHudTelemetry());
    });
  });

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

  const ptFocusBtn = document.getElementById('pt-focus-btn')!;
  ptFocusBtn.addEventListener('pointerdown', () => {
    input.touchFocusHeld = true;
    ptFocusBtn.classList.add('active');
  });
  const releaseFocus = () => {
    input.touchFocusHeld = false;
    ptFocusBtn.classList.remove('active');
  };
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

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') bridge.flushOnExit();
  });
  window.addEventListener('pagehide', () => bridge.flushOnExit());
  window.addEventListener('beforeunload', () => bridge.flushOnExit());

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

  world.reset(bridge.isDevUnlockActive() ? 'sandbox' : 'arcade');
  if (!bridge.isDevUnlockActive()) {
    world.paused = true;
    document.body.dataset.mode = 'arcade';
  }
  hud.mountStaticPanels(world.getHudTelemetry());
  void roster.runStartupPreload();

  document
    .querySelectorAll<HTMLButtonElement>('.hud-wing button, .portrait-top button, .portrait-bottom button')
    .forEach((btn) => {
      btn.addEventListener('click', () => btn.blur());
    });

  // ---- Main Fixed-60Hz Loop ----
  let lastNow = performance.now();
  let accumulator = 0;
  let hasPublishedSnapshot = false;
  let prevOverdriveActive = false;
  let lastHudSyncMs = 0;

  function frame(now: number): void {
    const rawDt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    let steps = 0;

    if (!world.paused) {
      accumulator += rawDt * (world.mode === 'sandbox' ? timeScale : 1.0);
      const maxCatchup = 4;
      while (accumulator >= FIXED_DT && steps < maxCatchup) {
        const humanInput = input.sample();
        const inp = settings.isAutoPilotEnabled() ? autoPilot.computeInput(world).input : humanInput;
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
      roster.showPlayerOverdriveCutin();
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
      hud.updateHud(hudTel);
      bridge.onHudTick(now, hudTel);
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

bootstrap();

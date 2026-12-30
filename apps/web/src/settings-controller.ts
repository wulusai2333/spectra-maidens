import type { createRenderSnapshot } from '@danmaku/core';
import type { GameWorld, HudTelemetry, SuperAutoPilot } from '@danmaku/engine';
import type { WebGLDanmakuRenderer } from '@danmaku/render-webgl';
import type { ArcadeAudioEngine } from '@danmaku/audio';
import type { InputController } from './input';
import type { FloatingTextOverlay } from './floating-text';
import { savePrefs, type UserPrefs } from './prefs';

export type UtilTab = 'stats' | 'prestige' | 'lab' | 'art' | 'settings';

export interface SettingsControllerDeps {
  world: GameWorld;
  autoPilot: SuperAutoPilot;
  renderer: WebGLDanmakuRenderer;
  floatText: FloatingTextOverlay;
  audio: ArcadeAudioEngine;
  input: InputController;
  snapshot: ReturnType<typeof createRenderSnapshot>;
  prefs: UserPrefs;
  isAnyBlockingOverlayOpen: () => boolean;
  isDevUnlockActive: () => boolean;
  isTouhouRunUsedAi: () => boolean;
  markTouhouRunUsedAi: () => void;
  updateHud: (tel: HudTelemetry) => void;
}

export interface SettingsController {
  isAutoPilotEnabled: () => boolean;
  applyAutoPilotUi: () => void;
  setAutoPilotEnabled: (on: boolean) => void;
  openAutoPilotConfirm: () => void;
  closeAutoPilotConfirm: (confirmEnable: boolean) => void;
  toggleAutoPilot: () => void;
  toggleMute: () => void;
  togglePause: () => void;
  syncPauseLabels: (paused: boolean) => void;
  openUtilityTab: (tab: UtilTab) => void;
}

export function createSettingsController(deps: SettingsControllerDeps): SettingsController {
  const { world, autoPilot, renderer, floatText, audio, input, snapshot, prefs } = deps;

  const startOverlay = document.getElementById('start-overlay')!;
  const utilityModal = document.getElementById('utility-modal')!;
  const evolutionModal = document.getElementById('evolution-modal')!;
  const bossCutinEl = document.getElementById('boss-cutin')!;
  const playerCutinEl = document.getElementById('player-cutin')!;

  const rngBgmVol = document.getElementById('rng-bgm-vol') as HTMLInputElement;
  const lblBgmVol = document.getElementById('lbl-bgm-vol')!;
  const rngSfxVol = document.getElementById('rng-sfx-vol') as HTMLInputElement;
  const lblSfxVol = document.getElementById('lbl-sfx-vol')!;
  const rngOpacity = document.getElementById('rng-opacity') as HTMLInputElement;
  const lblOpacity = document.getElementById('lbl-opacity')!;
  const rngEnemyVis = document.getElementById('rng-enemy-vis') as HTMLInputElement;
  const lblEnemyVis = document.getElementById('lbl-enemy-vis')!;
  const rngFxIntensity = document.getElementById('rng-fx-intensity') as HTMLInputElement;
  const lblFxIntensity = document.getElementById('lbl-fx-intensity')!;
  const rngDragSens = document.getElementById('rng-drag-sens') as HTMLInputElement;
  const lblDragSens = document.getElementById('lbl-drag-sens')!;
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

  const btnPause = document.getElementById('btn-pause')!;
  const btnThPause = document.getElementById('btn-th-pause')!;
  const btnMute = document.getElementById('btn-mute')!;
  const btnThMute = document.getElementById('btn-th-mute')!;
  const ptMuteBtn = document.getElementById('pt-mute-btn')!;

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

  let autoPilotEnabled = false;
  let apConfirmPrevPaused = false;

  // ---- Mute & Pause ----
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

  function syncPauseLabels(paused: boolean): void {
    const label = paused ? '继续' : '暂停';
    btnPause.textContent = label;
    btnThPause.textContent = label;
  }

  function togglePause(): void {
    if (deps.isAnyBlockingOverlayOpen()) return;
    world.paused = !world.paused;
    syncPauseLabels(world.paused);
    audio.setState(world.paused, snapshot.majorEncounterActive, snapshot.tierLevel);
  }

  btnPause.addEventListener('click', () => {
    audio.unlock();
    togglePause();
  });
  btnThPause.addEventListener('click', () => {
    audio.unlock();
    togglePause();
  });
  btnMute.addEventListener('click', () => {
    audio.unlock();
    toggleMute();
  });
  btnThMute.addEventListener('click', () => {
    audio.unlock();
    toggleMute();
  });
  ptMuteBtn.addEventListener('click', () => {
    audio.unlock();
    toggleMute();
  });

  // ---- Autopilot UI & Confirm Modal ----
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
      deps.markTouhouRunUsedAi();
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
      !deps.isTouhouRunUsedAi() &&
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
      deps.updateHud(world.getHudTelemetry());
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

  // ---- Visual & Audio Sliders ----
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

  // ---- Quality & Visual Toggles ----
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
    btnLineArtSprites.textContent = `角色像素精灵: ${on ? '开' : '关 (几何体)'}`;
    btnLineArtSprites.classList.toggle('active', on);
    btnArtToggleSprites.textContent = `像素精灵: ${on ? '开' : '关'}`;
    btnArtToggleSprites.classList.toggle('active', on);
  };
  applyLineArtSpritesToggle(prefs.useLineArtSprites);
  const toggleSprites = () => {
    applyLineArtSpritesToggle(!prefs.useLineArtSprites);
    savePrefs(prefs);
  };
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
  const toggleAfterimages = () => {
    applyAfterimagesToggle(!prefs.afterimagesEnabled);
    savePrefs(prefs);
  };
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
  const toggleCutins = () => {
    applyCutinsToggle(!prefs.cutinsEnabled);
    savePrefs(prefs);
  };
  btnCutinToggle.addEventListener('click', toggleCutins);
  btnArtToggleCutin.addEventListener('click', toggleCutins);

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

  // ---- Utility Modal Tab Switcher ----
  const openUtilityTab = (tab: UtilTab) => {
    const safeTab: UtilTab = tab === 'lab' && !deps.isDevUnlockActive() ? 'stats' : tab;
    input.clearAll();
    utilityModal.classList.remove('hidden');
    document.querySelectorAll<HTMLButtonElement>('.util-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.utab === safeTab);
    });
    for (const t of ['stats', 'prestige', 'lab', 'art', 'settings'] as const) {
      document.getElementById(`utab-${t}`)!.classList.toggle('hidden', safeTab !== t);
    }
    deps.updateHud(world.getHudTelemetry());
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

  return {
    isAutoPilotEnabled: () => autoPilotEnabled,
    applyAutoPilotUi,
    setAutoPilotEnabled,
    openAutoPilotConfirm,
    closeAutoPilotConfirm,
    toggleAutoPilot,
    toggleMute,
    togglePause,
    syncPauseLabels,
    openUtilityTab,
  };
}

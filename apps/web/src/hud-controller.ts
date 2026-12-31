import type { createRenderSnapshot } from '@danmaku/core';
import {
  getPrestigeUpgradeCost,
  PRESTIGE_UPGRADE_DEFS,
  type AutoPlayPreset,
  type BuffStrategy,
  type EvolutionMode,
  type GameMode,
  type GameWorld,
  type HudTelemetry,
  type SuperAutoPilot,
  type TouhouDifficulty,
} from '@danmaku/engine';
import {
  resolveCharacterPortraitUrl,
  type PixelRosterCharacter,
  type PixelRosterTier,
} from '@danmaku/render-webgl';
import type { ArcadeAudioEngine } from '@danmaku/audio';
import type { InputController } from './input';
import { getTouhouRecordForRun, type loadArchive } from './archive';
import { cssColor, formatScore9, savePrefs, type UserPrefs } from './prefs';
import { TIER_LABELS, type RosterController } from './roster-controller';
import type { UtilTab } from './settings-controller';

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

export interface HudControllerDeps {
  world: GameWorld;
  autoPilot: SuperAutoPilot;
  audio: ArcadeAudioEngine;
  input: InputController;
  snapshot: ReturnType<typeof createRenderSnapshot>;
  prefs: UserPrefs;
  archive: ReturnType<typeof loadArchive>;
  roster: RosterController;
  isAutoPilotEnabled: () => boolean;
  isTouhouRunUsedAi: () => boolean;
  syncTouhouArchive: (tel: HudTelemetry) => void;
  renderArchiveTab: (tel: HudTelemetry) => void;
  syncDevReleaseUi: () => void;
  persistArcadeIfNeeded: (reason: string, updateBackup?: boolean) => void;
  recordCurrentIncrementalClear: (tel: HudTelemetry) => void;
  markIncrementalRestart: () => void;
  openUtilityTab: (tab: UtilTab) => void;
  switchMode: (
    mode: GameMode,
    opts?: { touhouDifficulty?: TouhouDifficulty },
  ) => void;
}

export interface HudController {
  resetTransientKeys: (opts?: { resetBombCutin?: boolean }) => void;
  resetBossCutinKey: () => void;
  handleEvolutionChoice: (idx: number) => boolean;
  renderEvolutionModal: (tel: HudTelemetry) => void;
  applyPreset: (preset: 'all' | 'prism_tesla' | 'astral') => void;
  mountStaticPanels: (tel: HudTelemetry) => void;
  syncDynamicPanels: (tel: HudTelemetry) => void;
  renderPrestigeTab: (tel: HudTelemetry) => void;
  updateHud: (tel: HudTelemetry) => void;
}

export function createHudController(deps: HudControllerDeps): HudController {
  const { world, autoPilot, audio, input, snapshot, prefs, archive, roster } = deps;

  const startOverlay = document.getElementById('start-overlay')!;
  const utilityModal = document.getElementById('utility-modal')!;
  const weaponListEl = document.getElementById('weapon-list')!;
  const arcadeLoadoutSummaryEl = document.getElementById('arcade-loadout-summary')!;
  const synergyListEl = document.getElementById('synergy-list')!;

  const bossBanner = document.getElementById('boss-banner')!;
  const bossNameEl = document.getElementById('boss-name')!;
  const bossPhaseEl = document.getElementById('boss-phase')!;
  const bossSpellBadgeEl = document.getElementById('boss-spell-badge')!;
  const bossHpFill = document.getElementById('boss-hp-fill')!;
  const spellBanner = document.getElementById('spell-banner')!;
  const autopilotBadge = document.getElementById('autopilot-badge')!;
  const autopilotTacticEl = document.getElementById('autopilot-tactic')!;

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

  const evolutionModal = document.getElementById('evolution-modal')!;
  const evoCardsEl = document.getElementById('evo-cards')!;
  const btnEvolution = document.getElementById('btn-evolution')!;
  const btnEvoMode = document.getElementById('btn-evo-mode')!;
  const lblAutoLast = document.getElementById('lbl-auto-last')!;
  const lblAutoNext = document.getElementById('lbl-auto-next')!;
  const barAutoSave = document.getElementById('bar-auto-save')!;
  const buffStripEl = document.getElementById('buff-strip')!;

  const valDepth = document.getElementById('val-depth')!;
  const valMilestone = document.getElementById('val-milestone')!;
  const valDps = document.getElementById('val-dps')!;
  const valGp = document.getElementById('val-gp')!;
  const valGraze = document.getElementById('val-graze')!;
  const valGrazeCnt = document.getElementById('val-graze-cnt')!;
  const valScale = document.getElementById('val-scale')!;
  const valBeams = document.getElementById('val-beams')!;
  const barOverdrive = document.getElementById('bar-overdrive')!;
  const btnOverdrive = document.getElementById('btn-overdrive') as HTMLButtonElement | null;
  const pbOverdrive = document.getElementById('pb-overdrive') as HTMLButtonElement | null;
  const btnThBomb = document.getElementById('btn-th-bomb') as HTMLButtonElement | null;

  const ptMetric1Lbl = document.getElementById('pt-metric1-lbl')!;
  const ptMetric2Lbl = document.getElementById('pt-metric2-lbl')!;
  const ptDepth = document.getElementById('pt-depth')!;
  const ptMs = document.getElementById('pt-ms')!;
  const ptKills = document.getElementById('pt-kills')!;
  const ptGraze = document.getElementById('pt-graze')!;

  const rngSandboxLv = document.getElementById('rng-sandbox-lv') as HTMLInputElement;
  const lblSandboxLv = document.getElementById('lbl-sandbox-lv')!;

  let activeWeaponFilter: 'all' | 'sub' | 'ascended' = 'all';
  let renderedEvoOfferKey = '';
  let lastLoadoutSummaryHtml = '';
  let lastBossCutinKey = '';
  let lastResultModalKey = '';
  let lastBombCutinTickSeen = -1;

  const weaponRefs: WeaponCardRefs[] = [];
  const synergyRefs: SynergyCardRefs[] = [];

  function resetTransientKeys(opts?: { resetBombCutin?: boolean }): void {
    lastBossCutinKey = '';
    lastResultModalKey = '';
    if (opts?.resetBombCutin) {
      lastBombCutinTickSeen = -1;
    }
  }

  function handleEvolutionChoice(idx: number): boolean {
    if (world.pendingAscendedChoices) {
      const ok = world.chooseAscendedReward(idx);
      if (ok) {
        renderedEvoOfferKey = '';
        evolutionModal.classList.add('hidden');
        audio.setState(false, snapshot.majorEncounterActive, snapshot.tierLevel);
        deps.persistArcadeIfNeeded('进阶大招');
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
      deps.persistArcadeIfNeeded('进化');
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

    deps.syncDevReleaseUi();
    syncDynamicPanels(tel);
  }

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

      const slotTagText =
        w.slotClass === 'ascended'
          ? tel.mode === 'arcade'
            ? `进阶 ${w.effectiveCdSec.toFixed(1)}s`
            : '进阶'
          : '副武';
      if (ref.slotTagEl.textContent !== slotTagText) ref.slotTagEl.textContent = slotTagText;

      const statusText = w.owned
        ? w.enabled
          ? `Lv.${w.level}`
          : '已停用 (点击装备)'
        : isLocked
          ? '🔒 未解锁'
          : w.isTarget
            ? `攒钱中 (${w.unlockCost}GP)`
            : `解锁 ${w.unlockCost}GP`;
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
      lblPrestigeHint.textContent =
        tel.mode === 'arcade'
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
          deps.persistArcadeIfNeeded('重构升级');
          renderPrestigeTab(world.getHudTelemetry());
        }
      });
      card.append(btn);
      prestigeUpgradeListEl.append(card);
    }
  }

  function updateHud(tel: HudTelemetry): void {
    deps.syncTouhouArchive(tel);

    valDepth.textContent = String(tel.depth);
    valMilestone.textContent = tel.farmCurrentDepth
      ? `驻留刷层中 (${tel.nextMilestone}层门)`
      : `目标 ${tel.nextMilestone} 层`;
    valDps.textContent = tel.dpsText;
    valGp.textContent = `GP ${tel.gpText}`;
    valGraze.textContent = `×${tel.grazeMult.toFixed(2)}`;
    valGrazeCnt.textContent = `${tel.grazeCount} 次${tel.focusActive ? ' · 精准中' : ''}`;
    valScale.textContent = `${tel.playerBulletCount} 弹`;
    valBeams.textContent = `光束 ${tel.beamCount} · 球 ${tel.pickupCount}`;
    barOverdrive.style.width = `${Math.round(tel.overdriveFrac * 100)}%`;
    const touhouFrozen =
      tel.touhou !== null &&
      (tel.touhou.stagePhase === 'dialogue' ||
        tel.touhou.stagePhase === 'game_over' ||
        tel.touhou.stagePhase === 'victory' ||
        tel.touhou.stagePhase === 'stage_clear');
    const odDisabled = tel.paused || touhouFrozen;
    if (btnOverdrive) btnOverdrive.disabled = odDisabled;
    if (pbOverdrive) pbOverdrive.disabled = odDisabled;
    if (btnThBomb) btnThBomb.disabled = odDisabled || (tel.touhou !== null && tel.touhou.bombs <= 0);

    const inCease = tel.ceasefireTicks > 0;
    const pipsHtml = Array.from({ length: tel.hitWarnMax }, (_, i) => {
      const cls = inCease ? 'hitwarn-pip ceasefire' : i < tel.hitWarnCount ? 'hitwarn-pip hit' : 'hitwarn-pip';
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

    const touhouUsedAi = deps.isTouhouRunUsedAi();
    if (th) {
      const rec = getTouhouRecordForRun(archive, th.difficulty, th.isExtra);
      const trackHiScore = touhouUsedAi ? rec.aiHiScore : rec.hiScore;
      thDiffBadge.textContent = `东方 · ${th.difficultyLabel}`;
      thStageTitle.textContent = th.practiceSpellId ? `单卡练习 · Stage ${th.stageNumber}` : th.stageTitle;
      thStageSub.textContent = th.stageSubtitle;
      thHiScoreLabelEl.textContent = touhouUsedAi ? 'AI HISCORE' : 'HISCORE';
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

      if (th.lastSpellResultText) {
        touhouSpellResultEl.classList.remove('hidden');
        touhouSpellResultEl.classList.toggle('failed', !th.lastSpellResultSuccess);
        touhouSpellResultEl.textContent = th.lastSpellResultText;
      } else {
        touhouSpellResultEl.classList.add('hidden');
      }

      if (th.stagePhase === 'dialogue' && th.dialogueSpeaker) {
        touhouDialogueEl.classList.remove('hidden');
        const isBossSpeaking = th.dialogueSpeaker === 'boss';
        touhouDialogueEl.classList.toggle('speaker-player', !isBossSpeaking);
        const speakerChar = isBossSpeaking ? roster.findCharacter(th.bossCharacterId) : roster.getActivePlayerChar();
        const speakerTier: PixelRosterTier = isBossSpeaking ? th.bossTier : prefs.playerTier;
        const rimHex = speakerChar ? cssColor(speakerChar.magicCircleRimHex) : isBossSpeaking ? '#facc15' : '#4ec0ff';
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
          ? th.isExtra
            ? `✦ EXTRA BOSS · ${TIER_LABELS[speakerTier]}${dlgProgress}`
            : `✦ STAGE ${th.stageNumber} BOSS · ${TIER_LABELS[speakerTier]}${dlgProgress}`
          : `✦ 自机对话 · ${TIER_LABELS[speakerTier]}${dlgProgress}`;
        touhouDlgSpeakerEl.textContent = isBossSpeaking ? th.bossDisplayName : (speakerChar?.name ?? '自机');
        touhouDlgTextEl.textContent = th.dialogueText;
      } else {
        touhouDialogueEl.classList.add('hidden');
      }

      if (th.lastBombCutinTick > 0 && th.lastBombCutinTick !== lastBombCutinTickSeen) {
        lastBombCutinTickSeen = th.lastBombCutinTick;
        roster.showPlayerOverdriveCutin('✦ 灵击宣言 · SPELL BOMB', th.lastBombCutinName, th.lastBombCutinColor);
      }

      const showRes = tel.mode === 'touhou' && (th.stagePhase === 'game_over' || th.stagePhase === 'victory');
      if (showRes) {
        const resKey = `${th.stagePhase}:${th.stageNumber}:${th.score}:${th.continueCount}:${touhouUsedAi ? 1 : 0}`;
        if (resKey !== lastResultModalKey) {
          lastResultModalKey = resKey;
          input.clearAll();
          const modeTagPrefix = touhouUsedAi ? '🤖 AI 观战 · ' : '🎮 手动挑战 · ';
          if (th.stagePhase === 'victory') {
            const baseBadge = th.endingBadge || (th.continued ? 'ALL CLEAR' : '★ ALL CLEAR · 1CC ★');
            thResBadge.textContent = `${modeTagPrefix}${baseBadge}`;
            thResTitle.textContent = touhouUsedAi
              ? th.continued
                ? '🤖 AI 观战通关（续关）'
                : th.isExtra
                  ? '🤖 AI 观战 · Extra 7面一币制霸！'
                  : '🤖 AI 观战 · 6 面一币通关（AI 1CC）！'
              : th.endingTitle || (th.continued ? '6 面全破关！（续关通关）' : '恭喜手动一币通关（1CC）！');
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
          const modePillHtml = touhouUsedAi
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

    if (tel.bossActive) {
      let bossChar: PixelRosterCharacter | null = null;
      let forceTier: PixelRosterTier | undefined;
      if (th && roster.getManifest()) {
        bossChar = roster.findCharacter(th.bossCharacterId);
        forceTier = th.bossTier;
      } else {
        bossChar = roster.getActiveBossChar(tel.bossName, tel.depth);
        if (tel.bossName.includes('糖包') || tel.bossName.includes('降智龙')) {
          forceTier = 'q';
        }
      }
      if (bossChar) {
        roster.applyBossAppearance(bossChar, false, forceTier);
      }
      const bossPrefix = tel.bossName.split('·')[0]?.trim() || tel.bossName;
      const bossDisplayName = th ? th.bossDisplayName : bossChar ? `${bossPrefix} · ${bossChar.name}` : tel.bossName;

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
          roster.showBossCutin(bossChar, bossDisplayName, tel.bossPhaseLabel, false, forceTier ?? prefs.playerTier);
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

    const evoText =
      tel.mode === 'sandbox' ? `测试进化三选一` : `进化三选一 ◆${tel.evolutionCredits}/${tel.maxEvolutionCredits}`;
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
    const apOn = deps.isAutoPilotEnabled();
    if (apOn && evoTel.mode === 'arcade' && evoTel.pendingEvolutionChoices) {
      world.chooseEvolution(0);
      evoTel = world.getHudTelemetry();
    }
    renderEvolutionModal(evoTel);
    autopilotBadge.classList.toggle('hidden', !apOn || !startOverlay.classList.contains('hidden'));
    if (apOn) {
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
    if (tel.buffs.fireRateStacks > 0) buffChips.push(`射速×${Math.pow(1.1, tel.buffs.fireRateStacks).toFixed(2)}`);
    if (tel.buffs.grazeOverdriveStacks > 0) buffChips.push(`擦弹+${tel.buffs.grazeOverdriveStacks * 35}%`);
    if (tel.buffs.beamSplitStacks > 0) buffChips.push(`分叉+${Math.min(3, tel.buffs.beamSplitStacks)}`);
    const nextBuffHtml = buffChips.map((b) => `<span class="buff-chip">${b}</span>`).join('');
    if (buffStripEl.innerHTML !== nextBuffHtml) buffStripEl.innerHTML = nextBuffHtml;

    if (!utilityModal.classList.contains('hidden')) {
      const inLab = tel.mode === 'sandbox';
      labLockedNotice.classList.toggle('hidden', inLab);
      labControlsWrap.style.opacity = inLab ? '1' : '0.45';
      labControlsWrap.style.pointerEvents = inLab ? 'auto' : 'none';
      if (!document.getElementById('utab-stats')!.classList.contains('hidden')) {
        deps.renderArchiveTab(tel);
      }
      if (!document.getElementById('utab-prestige')!.classList.contains('hidden')) {
        renderPrestigeTab(tel);
      }
    }

    syncDynamicPanels(tel);
  }

  // ---- Wire Loadout, Evolution, Farm/Prestige, Touhou Dialogue/Result, Sandbox Presets ----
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

  document.querySelectorAll<HTMLButtonElement>('.wcat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeWeaponFilter = (btn.dataset.wcat as 'all' | 'sub' | 'ascended') || 'all';
      document.querySelectorAll('.wcat-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      syncDynamicPanels(world.getHudTelemetry());
    });
  });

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
    deps.switchMode('touhou', { touhouDifficulty: prefs.touhouDifficulty });
  });
  document.getElementById('btn-th-bomb')!.addEventListener('click', () => {
    audio.unlock();
    world.triggerOverdriveRitual();
  });

  btnFarmDepth.addEventListener('click', () => {
    world.setFarmCurrentDepth(!world.farmCurrentDepth);
    deps.persistArcadeIfNeeded('驻留切换');
    updateHud(world.getHudTelemetry());
  });
  btnOpenPrestige.addEventListener('click', () => deps.openUtilityTab('prestige'));
  btnDoPrestige.addEventListener('click', () => {
    const tel = world.getHudTelemetry();
    if (!tel.prestige.canRebirth) return;
    if (
      !window.confirm(
        `确认进行「棱镜重构」？\n将重置当前深度回到第 1 层，并永久获得 +${tel.prestige.pendingShards} 棱镜结晶！`,
      )
    ) {
      return;
    }
    audio.unlock();
    deps.recordCurrentIncrementalClear(tel);
    if (world.performPrestigeRebirth() > 0) {
      deps.markIncrementalRestart();
      deps.persistArcadeIfNeeded('棱镜重构', true);
      updateHud(world.getHudTelemetry());
    }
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

  return {
    resetTransientKeys,
    resetBossCutinKey: () => {
      lastBossCutinKey = '';
    },
    handleEvolutionChoice,
    renderEvolutionModal,
    applyPreset,
    mountStaticPanels,
    syncDynamicPanels,
    renderPrestigeTab,
    updateHud,
  };
}

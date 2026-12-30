import { SPRITE_AVATAR_A, SPRITE_MAJOR_A } from '@danmaku/core';
import {
  ALL_TOUHOU_SPELLS_WITH_EXTRA,
  ALL_TOUHOU_STAGES,
  rosterSpriteSlot,
  type GameMode,
  type GameWorld,
  type HudTelemetry,
} from '@danmaku/engine';
import type { buildDefaultCatalog } from '@danmaku/content';
import {
  characterToBaseMetrics,
  findRosterCharacter,
  parsePixelRosterManifest,
  pickEncounterCharacter,
  PIXEL_ROSTER_TIERS,
  resolveCharacterPortraitUrl,
  resolveCharacterRuntimeSprite,
  resolveCharacterSpriteUrl,
  type PixelRosterCharacter,
  type PixelRosterManifest,
  type PixelRosterTier,
  type WebGLDanmakuRenderer,
} from '@danmaku/render-webgl';
import type { ArcadeAudioEngine } from '@danmaku/audio';
import type { loadArchive } from './archive';
import {
  assetUrl,
  cssColor,
  detectMobileDevice,
  isWeChatOrInAppBrowser,
  rebaseRosterManifest,
  savePrefs,
  type UserPrefs,
} from './prefs';
import type { UtilTab } from './settings-controller';

export const TIER_LABELS: Record<PixelRosterTier, string> = {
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

export interface RosterControllerDeps {
  catalog: ReturnType<typeof buildDefaultCatalog>;
  world: GameWorld;
  renderer: WebGLDanmakuRenderer;
  audio: ArcadeAudioEngine;
  prefs: UserPrefs;
  archive: ReturnType<typeof loadArchive>;
  isDevUnlockActive: () => boolean;
  isExtraUnlocked: () => boolean;
  syncDynamicPanels: (tel: HudTelemetry) => void;
  openUtilityTab: (tab: UtilTab) => void;
  switchMode: (mode: GameMode) => void;
  resetBossCutinKey: () => void;
}

export interface RosterController {
  getManifest: () => PixelRosterManifest | null;
  findCharacter: (id: string) => PixelRosterCharacter | null;
  getActivePlayerChar: () => PixelRosterCharacter | null;
  getActiveBossChar: (encounterName?: string, depth?: number) => PixelRosterCharacter | null;
  applyBossAppearance: (bossChar: PixelRosterCharacter, force?: boolean, overrideTier?: PixelRosterTier) => void;
  showBossCutin: (
    bossChar: PixelRosterCharacter | null,
    title: string,
    subtitle: string,
    previewOnTop: boolean,
    tier?: PixelRosterTier,
  ) => void;
  showPlayerOverdriveCutin: (tagText?: string, subText?: string, colorHexOverride?: number) => void;
  syncRosterUi: () => void;
  applyPlayerSelection: (
    charId: string,
    tier: PixelRosterTier,
    persist?: boolean,
    syncGallerySelection?: boolean,
  ) => void;
  stepPlayerCharacter: (delta: number) => void;
  cyclePlayerTier: () => void;
  runStartupPreload: () => Promise<void>;
}

export function createRosterController(deps: RosterControllerDeps): RosterController {
  const { catalog, world, renderer, audio, prefs, archive } = deps;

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

  const startOverlay = document.getElementById('start-overlay')!;
  const utilityModal = document.getElementById('utility-modal')!;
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

  let bootReady = false;
  let rosterManifest: PixelRosterManifest | null = null;
  let gallerySelectedId = prefs.playerCharId;
  let appliedBossId = '';
  let appliedBossTier: PixelRosterTier | '' = '';
  let bossCutinTimer: number | null = null;
  let playerCutinTimer: number | null = null;
  const rosterCardRefs: RosterCardRef[] = [];
  let failedPreloadTasks: Array<() => Promise<boolean>> = [];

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

  function applyBossAppearance(
    bossChar: PixelRosterCharacter,
    force = false,
    overrideTier?: PixelRosterTier,
  ): void {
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
        const st = combatDef.stats ?? {
          speed: 4,
          focusDps: 4,
          coverage: 4,
          grazeControl: 4,
          crowdClear: 4,
          bossPressure: 4,
        };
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
          const devUnlock = deps.isDevUnlockActive();
          const extraUnlocked = deps.isExtraUnlocked();
          const chips = bossSpells
            .map((sp) => {
              const isCap = capSet.has(sp.spellId);
              const isAiCap = aiCapSet.has(sp.spellId);
              const isSeen = seenSet.has(sp.spellId);
              const unlockedExtra = !sp.isExtra || devUnlock || extraUnlocked;
              const cls = isCap ? 'captured' : isAiCap ? 'ai-captured' : isSeen ? 'seen' : '';
              const icon = isCap ? '★' : isAiCap ? '🤖' : isSeen ? '◇' : '·';
              const label = unlockedExtra || isSeen ? sp.spellName : '？？？【隐藏 Extra 符卡】';
              const tipSuffix = isCap ? '（🎮 手动收取）' : isAiCap ? '（🤖 AI 观战收取）' : '';
              return `<span class="rcp-spell-chip ${cls}" title="${sp.bossDisplayName}${tipSuffix}">${icon} ${label}</span>`;
            })
            .join('');
          const capSummary =
            aiOnlyCapCount > 0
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
    deps.syncDynamicPanels(tel);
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
      btn.addEventListener('click', () => {
        gallerySelectedId = ch.id;
        syncRosterUi();
      });
      btn.addEventListener('dblclick', () => {
        applyPlayerSelection(ch.id, prefs.playerTier, true);
      });
      rosterGridEl.append(btn);
      rosterCardRefs.push({ id: ch.id, btn, img, tagsEl });
    }

    applyPlayerSelection(prefs.playerCharId, prefs.playerTier, false);
  }

  async function runStartupPreload(): Promise<void> {
    bootActionsEl.classList.add('hidden');
    failedPreloadTasks = [];
    const slowTimer = window.setTimeout(() => {
      if (!bootReady) bootActionsEl.classList.remove('hidden');
    }, 9000);

    const totalBase = 3;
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

  // ---- Wire Boot Loader, HUD/Title/Gallery/Lab Roster Controls ----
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
        setBootProgress(
          okCount,
          pending.length,
          `仍有 ${failedPreloadTasks.length} 项超时，可直接进入游戏（缺失项自动用几何兜底）`,
        );
        bootActionsEl.classList.remove('hidden');
      }
    })();
  });
  btnBootSkip.addEventListener('click', () => dismissBootLoader());

  document.getElementById('btn-hud-prev-char')!.addEventListener('click', () => stepPlayerCharacter(-1));
  document.getElementById('btn-hud-next-char')!.addEventListener('click', () => stepPlayerCharacter(1));
  document.getElementById('btn-hud-cycle-tier')!.addEventListener('click', () => cyclePlayerTier());
  document.getElementById('btn-start-prev-char')!.addEventListener('click', () => stepPlayerCharacter(-1));
  document.getElementById('btn-start-next-char')!.addEventListener('click', () => stepPlayerCharacter(1));
  document.getElementById('btn-start-gallery')!.addEventListener('click', () => deps.openUtilityTab('art'));
  document.getElementById('btn-start-archive')!.addEventListener('click', () => deps.openUtilityTab('stats'));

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
    if (!deps.isDevUnlockActive()) return;
    audio.unlock();
    prefs.bossPinId = gallerySelectedId;
    savePrefs(prefs);
    const bossChar = getActiveBossChar('50层主宰', 50);
    if (bossChar) applyBossAppearance(bossChar, true);
    syncRosterUi();
    utilityModal.classList.add('hidden');
    startOverlay.classList.add('hidden');
    if (world.mode !== 'sandbox') deps.switchMode('sandbox');
    deps.resetBossCutinKey();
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
    deps.resetBossCutinKey();
    world.spawnSandboxFormation('boss');
  });

  return {
    getManifest: () => rosterManifest,
    findCharacter: (id: string) => (rosterManifest ? findRosterCharacter(rosterManifest, id) : null),
    getActivePlayerChar,
    getActiveBossChar,
    applyBossAppearance,
    showBossCutin,
    showPlayerOverdriveCutin,
    syncRosterUi,
    applyPlayerSelection,
    stepPlayerCharacter,
    cyclePlayerTier,
    runStartupPreload,
  };
}

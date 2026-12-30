/**
 * Unified Touhou-style 6-Stage + Hidden Extra Stage 7 Arcade Mode
 * (Fixed-Number Calibration, Zero Meta-Stat Inflation).
 *
 * Phase 4B Upgrade:
 * - Structural 4-tier Difficulty (Easy / Normal / Hard / Lunatic) + Extra TAS-tier Stage 7
 * - Recalibrated Boss HP + Opening Spell Armor + Bomb Boss Damage Cap (zero 3-second melts)
 * - 18 Unique Main-Stage Spell Card Scripts + 8 Hidden Extra Spell Cards (降智龙 & 糖包)
 * - 6 Stage-Themed Chibi Midbosses + Q-Tier Mob Factions (all 18×3 = 54 sprites active)
 * - Character × Boss Easter-Egg Pre-Fight Dialogues
 */

export type TouhouDifficulty = 'easy' | 'normal' | 'hard' | 'lunatic';

export interface TouhouDifficultyConfig {
  readonly id: TouhouDifficulty;
  readonly label: string;
  /** Structural difficulty tier: 0=Easy, 1=Normal, 2=Hard, 3=Lunatic (Extra runs at effective tier 4). */
  readonly tierLevel: 0 | 1 | 2 | 3;
  readonly startLives: number; // total lives including active one (e.g. 3 = 1 active + 2 spare)
  readonly startBombs: number;
  readonly densityMul: number;
  readonly speedMul: number;
  readonly fireRateMul: number;
  readonly bossHpMul: number;
  /** Smooth opening damage resistance duration on each Spell Card (ticks) so Bosses finish at least 1-2 showcase waves. */
  readonly spellArmorTicks: number;
  /** Touhou Bomb damage cap against active Bosses so Bombs stay tactical panic/deathbomb tools rather than spell-skippers. */
  readonly bombBossDmgCap: number;
  readonly scoreMul: number;
}

export const TOUHOU_DIFFICULTIES: Readonly<Record<TouhouDifficulty, TouhouDifficultyConfig>> = {
  easy: {
    id: 'easy',
    label: 'Easy · 柔和',
    tierLevel: 0,
    startLives: 4,
    startBombs: 3,
    densityMul: 0.68,
    speedMul: 0.78,
    fireRateMul: 0.80,
    bossHpMul: 0.72,
    spellArmorTicks: 180,
    bombBossDmgCap: 1500,
    scoreMul: 0.5,
  },
  normal: {
    id: 'normal',
    label: 'Normal · 标准',
    tierLevel: 1,
    startLives: 3,
    startBombs: 3,
    densityMul: 1.05,
    speedMul: 1.00,
    fireRateMul: 1.04,
    bossHpMul: 1.00,
    spellArmorTicks: 240,
    bombBossDmgCap: 1300,
    scoreMul: 1.0,
  },
  hard: {
    id: 'hard',
    label: 'Hard · 疾风',
    tierLevel: 2,
    startLives: 3,
    startBombs: 3,
    densityMul: 1.48,
    speedMul: 1.18,
    fireRateMul: 1.28,
    bossHpMul: 1.28,
    spellArmorTicks: 270,
    bombBossDmgCap: 1100,
    scoreMul: 1.6,
  },
  lunatic: {
    id: 'lunatic',
    label: 'Lunatic · 疯狂',
    tierLevel: 3,
    startLives: 3,
    startBombs: 3,
    densityMul: 1.95,
    speedMul: 1.34,
    fireRateMul: 1.52,
    bossHpMul: 1.55,
    spellArmorTicks: 300,
    bombBossDmgCap: 950,
    scoreMul: 2.5,
  },
};

export const TOUHOU_MAX_SPARE_LIVES = 8;
export const TOUHOU_MAX_BOMBS = 8;
export const TOUHOU_DEATHBOMB_TICKS = 10; // ~0.167s
export const TOUHOU_RESPAWN_FLY_TICKS = 72; // 1.2s
export const TOUHOU_RESPAWN_INVULN_TICKS = 180; // 3.0s
export const TOUHOU_PIECES_PER_EXTEND = 3;
export const TOUHOU_PIECES_PER_BOMB = 3;
export const TOUHOU_SCORE_EXTENDS: readonly number[] = [350_000, 1_100_000, 2_800_000, 5_500_000];
export const MAIN_TOUHOU_STAGE_COUNT = 6;
export const EXTRA_TOUHOU_STAGE_INDEX = 6;

/** Canonical 18-character roster IDs shared deterministically between Engine sprite slots and WebGL2 Renderer. */
export const ROSTER_CHARACTER_IDS = [
  'deepseek',
  'gpt',
  'claude',
  'gemini',
  'grok',
  'doubao',
  'qwen',
  'kimi',
  'glm',
  'minimax',
  'mimo',
  'seed',
  'mistral',
  'llama',
  'hunyuan',
  'longcat',
  'stepfun',
  'ernie',
] as const;

export type RosterTierKey = 'q' | 'chibi' | 'adult';

/**
 * Deterministic multi-tier sprite slot IDs (zero domain words in core!):
 * - 100..117: Q-tier (lightweight mobs / Touhou Q-Bosses)
 * - 200..217: Chibi-tier (stage Midbosses / Elites)
 * - 300..317: Adult-tier (Incremental milestone Bosses / 糖包 1-second fakeout finale)
 */
export function rosterSpriteSlot(characterId: string, tier: RosterTierKey): number {
  const idx = ROSTER_CHARACTER_IDS.indexOf(characterId as (typeof ROSTER_CHARACTER_IDS)[number]);
  if (idx < 0) return 0;
  const base = tier === 'q' ? 100 : tier === 'chibi' ? 200 : 300;
  return base + idx;
}

export interface CharacterCombatProfile {
  readonly id: string;
  readonly highSpeedSpreadRad: number;
  readonly lowSpeedSpreadRad: number;
  readonly optionFormation: 'standard' | 'wing' | 'ring';
  readonly bombName: string;
  readonly bombColorHex: number;
}

export const STANDARD_CHARACTER_PROFILE: CharacterCombatProfile = {
  id: 'standard',
  highSpeedSpreadRad: 0.42,
  lowSpeedSpreadRad: 0.11,
  optionFormation: 'standard',
  bombName: '幻想棱镜 · 灵击解放',
  bombColorHex: 0x38bdf8,
};

export type TouhouSpellPatternId =
  // Stage 1: Doubao (奶龙)
  | 's1_non1'
  | 's1_spell1_star_rain'
  | 's1_non2'
  | 's1_spell2_donut_bounce'
  // Stage 2: GLM (阔耳狐)
  | 's2_non1'
  | 's2_spell1_fox_twin_petal'
  | 's2_non2'
  | 's2_spell2_waltz_lattice'
  // Stage 3: Grok (战斧吸血鬼)
  | 's3_non1'
  | 's3_spell1_crimson_cross_laser'
  | 's3_non2'
  | 's3_spell2_thunder_surge'
  | 's3_spell3_axe_ricochet'
  // Stage 4: Claude (琥珀司书)
  | 's4_non1'
  | 's4_spell1_amber_order_star'
  | 's4_non2'
  | 's4_spell2_golden_spiral_pause'
  | 's4_spell3_charter_kaleidoscope'
  // Stage 5: Gemini (双子猫耳)
  | 's5_non1'
  | 's5_spell1_twin_prism_mirror'
  | 's5_non2'
  | 's5_spell2_nine_lives_snipe'
  | 's5_spell3_spectrum_bloom'
  | 's5_spell4_celestial_twin_dance'
  // Stage 6: GPT (白紫龙娘)
  | 's6_non1'
  | 's6_spell1_dawn_star_vault'
  | 's6_non2'
  | 's6_spell2_inverse_geometry_wheel'
  | 's6_spell3_crimson_snow_judgment'
  | 's6_spell4_prism_eternal_galaxy'
  // Extra Stage 7: 降智龙 (Midboss 3 Spells) + 糖包 (Boss 5 Spells)
  | 'ex_mid1_int4_hallucination'
  | 'ex_mid2_rate_limit_laser'
  | 'ex_mid3_context_overflow'
  | 'ex_non1'
  | 'ex_spell1_billion_dau_bounce'
  | 'ex_non2'
  | 'ex_spell2_donut_singularity'
  | 'ex_spell3_dimension_cross_prison'
  | 'ex_spell4_infinite_refill_storm'
  | 'ex_spell5_serious_1sec_milky_dragon';

export type BossChoreoStyle =
  | 'center_anchor'
  | 'pendulum'
  | 'figure8'
  | 'bouncy_arc'
  | 'aggressive_lunge'
  | 'twin_sway'
  | 'rage_orbit';

export interface BossPhaseDef {
  readonly isSpellCard: boolean;
  readonly spellId?: string;
  readonly spellName: string;
  readonly hp: number;
  readonly durationSec: number;
  readonly patternId: TouhouSpellPatternId;
  readonly choreo?: BossChoreoStyle;
  readonly primaryColor: number;
  readonly secondaryColor: number;
  readonly baseBonus: number;
  /** Optional 1-second adult fakeout then switch back to Q-tier (糖包终符彩蛋!). */
  readonly fakeoutAdultTicks?: number;
  /** Marks Extra-stage midboss spell phases when practiced standalone. */
  readonly isMidbossPhase?: boolean;
}

export interface MidbossStageConfig {
  readonly characterId: string;
  readonly displayName: string;
  readonly tier: RosterTierKey;
  readonly spellTitle: string;
  readonly hp: number;
  readonly primaryColor: number;
  readonly secondaryColor: number;
  /** Optional multi-phase Spell Cards for Extra Midboss (降智龙 3 符卡!). */
  readonly extraPhases?: readonly BossPhaseDef[];
}

export interface TouhouDialogueLine {
  readonly speaker: 'boss' | 'player';
  readonly text: string;
}

export interface BossStageScript {
  readonly stageNumber: number; // 1..6 (7 = Extra)
  readonly isExtra?: boolean;
  readonly stageTitle: string;
  readonly stageSubtitle: string;
  readonly paletteHue: number;
  readonly mobCharacterIds: readonly string[];
  readonly midboss: MidbossStageConfig;
  readonly bossCharacterId: string;
  readonly bossDisplayName: string;
  readonly bossTier: 'q';
  readonly preFightDialogue: readonly TouhouDialogueLine[];
  readonly postFightQuote: string;
  readonly midbossHp: number;
  readonly phases: readonly BossPhaseDef[];
}

/**
 * Confirmed 6-Stage Touhou Boss Lineup (all Q-tier for iconic charm!):
 * Stage 1: doubao -> Stage 2: glm -> Stage 3: grok -> Stage 4: claude -> Stage 5: gemini -> Stage 6: gpt
 * Total: 18 named Main Spell Cards + 8 Hidden Extra Spell Cards (26 total).
 */
export const TOUHOU_STAGE_SCRIPTS: readonly BossStageScript[] = [
  {
    stageNumber: 1,
    stageTitle: 'Stage 1 · 星夜微风',
    stageSubtitle: '端侧轻量巡游 · 奶龙出没注意！',
    paletteHue: 0.56,
    mobCharacterIds: ['doubao', 'mimo', 'longcat'],
    midboss: {
      characterId: 'seed',
      displayName: 'Seedance · 抽帧试炼官',
      tier: 'chibi',
      spellTitle: '帧符「时域抽帧双扇幕」',
      hp: 7200,
      primaryColor: 0xc084fc,
      secondaryColor: 0x38bdf8,
    },
    bossCharacterId: 'doubao',
    bossDisplayName: '豆包 · 奶龙守门员',
    bossTier: 'q',
    preFightDialogue: [
      { speaker: 'boss', text: '“嘿嘿，欢迎来到星夜微风入口！想往算力王座走，得先交甜甜圈过路费哦！”' },
      { speaker: 'player', text: '“圆滚滚的 Q 版奶龙守门员……看起来人畜无害，弹幕该不会暗藏玄机吧？”' },
      { speaker: 'boss', text: '“一面当然很温柔啦——大概吧！接招，全自动弹跳甜甜圈！”' },
    ],
    postFightQuote: '“呜哇被看穿啦……不过前面五位可比我凶多了，晚上也别乱跑进星海深处哦！”',
    midbossHp: 7200,
    phases: [
      { isSpellCard: false, spellName: '通常弹幕 I', hp: 14_500, durationSec: 32, patternId: 's1_non1', choreo: 'pendulum', primaryColor: 0xfacc15, secondaryColor: 0xfef08a, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s1_1', spellName: '奶符「圆滚滚星光雨」', hp: 21_500, durationSec: 38, patternId: 's1_spell1_star_rain', choreo: 'bouncy_arc', primaryColor: 0xfacc15, secondaryColor: 0x38bdf8, baseBonus: 70_000 },
      { isSpellCard: false, spellName: '通常弹幕 II', hp: 16_000, durationSec: 32, patternId: 's1_non2', choreo: 'pendulum', primaryColor: 0xf59e0b, secondaryColor: 0xfde047, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s1_2', spellName: '豆符「全自动甜甜圈旋风」', hp: 25_000, durationSec: 42, patternId: 's1_spell2_donut_bounce', choreo: 'bouncy_arc', primaryColor: 0xf59e0b, secondaryColor: 0xf472b6, baseBonus: 95_000 },
    ],
  },
  {
    stageNumber: 2,
    stageTitle: 'Stage 2 · 绯樱庭院',
    stageSubtitle: '国产百花齐放 · 阔耳狐娘的灵谱交响',
    paletteHue: 0.88,
    mobCharacterIds: ['glm', 'minimax', 'stepfun'],
    midboss: {
      characterId: 'kimi',
      displayName: 'Kimi · 长文月笛使',
      tier: 'chibi',
      spellTitle: '长文「二百万字星河蛇」',
      hp: 9600,
      primaryColor: 0x60a5fa,
      secondaryColor: 0xe2e8f0,
    },
    bossCharacterId: 'glm',
    bossDisplayName: '智谱 GLM · 阔耳狐娘',
    bossTier: 'q',
    preFightDialogue: [
      { speaker: 'boss', text: '“阔耳捕捉到闯入者的脚步声啦——居然能穿过 Kimi 的两百万字长文蛇阵？”' },
      { speaker: 'player', text: '“绯樱庭院的花瓣弹幕真漂亮，不过光靠好看可拦不住我。”' },
      { speaker: 'boss', text: '“那就让双旋绯樱与音律交错阵，考考你的 Shift 擦弹功底吧！”' },
    ],
    postFightQuote: '“耳朵都震麻了……前方磁暴雷塔里的那位吸血鬼可不讲风雅，小心激光！”',
    midbossHp: 9600,
    phases: [
      { isSpellCard: false, spellName: '通常弹幕 I', hp: 18_500, durationSec: 34, patternId: 's2_non1', choreo: 'pendulum', primaryColor: 0xa5b4fc, secondaryColor: 0xf472b6, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s2_1', spellName: '狐符「绯樱阔耳双旋幕」', hp: 27_000, durationSec: 42, patternId: 's2_spell1_fox_twin_petal', choreo: 'twin_sway', primaryColor: 0xf472b6, secondaryColor: 0x818cf8, baseBonus: 120_000 },
      { isSpellCard: false, spellName: '通常弹幕 II', hp: 20_500, durationSec: 34, patternId: 's2_non2', choreo: 'figure8', primaryColor: 0x818cf8, secondaryColor: 0xc084fc, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s2_2', spellName: '谱符「千瓣星屑华尔兹」', hp: 31_000, durationSec: 44, patternId: 's2_spell2_waltz_lattice', choreo: 'center_anchor', primaryColor: 0xc084fc, secondaryColor: 0x38bdf8, baseBonus: 150_000 },
    ],
  },
  {
    stageNumber: 3,
    stageTitle: 'Stage 3 · 磁暴雷塔',
    stageSubtitle: '开源极客雷域 · 战斧吸血鬼的高速压迫',
    paletteHue: 0.66,
    mobCharacterIds: ['llama', 'mistral', 'ernie'],
    midboss: {
      characterId: 'hunyuan',
      displayName: '混元 · 太极炮台阵',
      tier: 'chibi',
      spellTitle: '混元「三维星环齐射」',
      hp: 12_400,
      primaryColor: 0x2dd4bf,
      secondaryColor: 0x38bdf8,
    },
    bossCharacterId: 'grok',
    bossDisplayName: 'Grok · 战斧吸血鬼',
    bossTier: 'q',
    preFightDialogue: [
      { speaker: 'boss', text: '“终于来个耐打的了！前两面那些花里胡哨的散步弹幕看得我都打哈欠了！”' },
      { speaker: 'player', text: '“三面磁暴雷塔的气压完全变了……那把猩红战斧还会放预警激光？”' },
      { speaker: 'boss', text: '“废话少说！红线亮起就给我拼命躲，尝尝全功率猩红十字斩！”' },
    ],
    postFightQuote: '“痛快！好久没打这么过瘾了——下一关那位司书最讲规矩，替我把她书架掀了吧！”',
    midbossHp: 12_400,
    phases: [
      { isSpellCard: false, spellName: '通常弹幕 I', hp: 22_500, durationSec: 34, patternId: 's3_non1', choreo: 'aggressive_lunge', primaryColor: 0xf43f5e, secondaryColor: 0xfda4af, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s3_1', spellName: '斧符「猩红十字斩光网」', hp: 32_000, durationSec: 44, patternId: 's3_spell1_crimson_cross_laser', choreo: 'center_anchor', primaryColor: 0xf43f5e, secondaryColor: 0xfacc15, baseBonus: 170_000 },
      { isSpellCard: false, spellName: '通常弹幕 II', hp: 24_500, durationSec: 34, patternId: 's3_non2', choreo: 'aggressive_lunge', primaryColor: 0xe11d48, secondaryColor: 0xfb7185, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s3_2', spellName: '血符「午夜高压雷霆狂潮」', hp: 35_500, durationSec: 46, patternId: 's3_spell2_thunder_surge', choreo: 'pendulum', primaryColor: 0xf43f5e, secondaryColor: 0x38bdf8, baseBonus: 195_000 },
      { isSpellCard: true, spellId: 'spell.s3_3', spellName: '狂宴「赤月战斧回旋阵」', hp: 39_500, durationSec: 48, patternId: 's3_spell3_axe_ricochet', choreo: 'aggressive_lunge', primaryColor: 0xfb7185, secondaryColor: 0xf59e0b, baseBonus: 225_000 },
    ],
  },
  {
    stageNumber: 4,
    stageTitle: 'Stage 4 · 琥珀书廊',
    stageSubtitle: '代码秩序回廊 · 橘发司书的几何秘阵',
    paletteHue: 0.08,
    mobCharacterIds: ['qwen', 'deepseek'],
    midboss: {
      characterId: 'qwen',
      displayName: '千问 · 代码卷王守门',
      tier: 'chibi',
      spellTitle: '扇符「千问百花代码瀑」',
      hp: 15_200,
      primaryColor: 0x818cf8,
      secondaryColor: 0xf472b6,
    },
    bossCharacterId: 'claude',
    bossDisplayName: 'Claude · 琥珀司书娘',
    bossTier: 'q',
    preFightDialogue: [
      { speaker: 'boss', text: '“欢迎光临琥珀书廊。闯关可以，但请务必保持静音并遵守弹幕排版规范。”' },
      { speaker: 'player', text: '“打弹幕战还要遵守排版规范吗……而且这些书签弹幕怎么还会半空停顿！”' },
      { speaker: 'boss', text: '“逻辑严谨的弹幕总有唯一最优解——请用黄金比例的走位，写下你的答案吧。”' },
    ],
    postFightQuote: '“优雅的解答，给你的走位打满分。穿过这扇门便是双子镇守的棱镜圣殿了。”',
    midbossHp: 15_200,
    phases: [
      { isSpellCard: false, spellName: '通常弹幕 I', hp: 26_000, durationSec: 36, patternId: 's4_non1', choreo: 'pendulum', primaryColor: 0xff944d, secondaryColor: 0xfef08a, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s4_1', spellName: '章符「琥珀秩序星芒阵」', hp: 36_500, durationSec: 46, patternId: 's4_spell1_amber_order_star', choreo: 'center_anchor', primaryColor: 0xf97316, secondaryColor: 0xfde047, baseBonus: 240_000 },
      { isSpellCard: false, spellName: '通常弹幕 II', hp: 28_000, durationSec: 36, patternId: 's4_non2', choreo: 'figure8', primaryColor: 0xfb923c, secondaryColor: 0xfed7aa, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s4_2', spellName: '典符「黄金比例双螺旋」', hp: 40_500, durationSec: 48, patternId: 's4_spell2_golden_spiral_pause', choreo: 'twin_sway', primaryColor: 0xff944d, secondaryColor: 0x38bdf8, baseBonus: 270_000 },
      { isSpellCard: true, spellId: 'spell.s4_3', spellName: '宪章「无尽逻辑万花筒」', hp: 45_000, durationSec: 50, patternId: 's4_spell3_charter_kaleidoscope', choreo: 'center_anchor', primaryColor: 0xf59e0b, secondaryColor: 0xf472b6, baseBonus: 310_000 },
    ],
  },
  {
    stageNumber: 5,
    stageTitle: 'Stage 5 · 棱镜圣殿',
    stageSubtitle: '多模态星海 · 双子猫耳的七彩折射',
    paletteHue: 0.76,
    mobCharacterIds: ['gemini', 'seed', 'stepfun'],
    midboss: {
      characterId: 'gemini',
      displayName: 'Gemini Pro · 星殿前哨',
      tier: 'chibi',
      spellTitle: '双星「Pro 形态折射试炼」',
      hp: 18_500,
      primaryColor: 0xa855f7,
      secondaryColor: 0x22d3ee,
    },
    bossCharacterId: 'gemini',
    bossDisplayName: 'Gemini · 双子星辉猫耳',
    bossTier: 'q',
    preFightDialogue: [
      { speaker: 'boss', text: '“紫星与青星同时锁定目标喵！刚才的 Pro 形态前哨只是开胃菜哦！”' },
      { speaker: 'player', text: '“已经打到五面棱镜圣殿了……左右双源镜像弹幕，必须同时看清两边相位！”' },
      { speaker: 'boss', text: '“七彩光谱折射全开！能在双子交错星雨中活下来，才有资格面见终焉王座！”' },
    ],
    postFightQuote: '“喵呜，折射结界碎啦……算力王座就在云端之上，白紫龙娘已经在等你了！”',
    midbossHp: 18_500,
    phases: [
      { isSpellCard: false, spellName: '通常弹幕 I', hp: 30_000, durationSec: 36, patternId: 's5_non1', choreo: 'twin_sway', primaryColor: 0xa855f7, secondaryColor: 0x38bdf8, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s5_1', spellName: '双星「紫曜棱镜交错界」', hp: 41_500, durationSec: 48, patternId: 's5_spell1_twin_prism_mirror', choreo: 'twin_sway', primaryColor: 0xc084fc, secondaryColor: 0x38bdf8, baseBonus: 340_000 },
      { isSpellCard: false, spellName: '通常弹幕 II', hp: 32_500, durationSec: 36, patternId: 's5_non2', choreo: 'figure8', primaryColor: 0x9f7aea, secondaryColor: 0xf472b6, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s5_2', spellName: '幻猫「九命星轨连环狙」', hp: 44_500, durationSec: 48, patternId: 's5_spell2_nine_lives_snipe', choreo: 'aggressive_lunge', primaryColor: 0xa855f7, secondaryColor: 0xfacc15, baseBonus: 370_000 },
      { isSpellCard: true, spellId: 'spell.s5_3', spellName: '彩幕「七色光谱大绽放」', hp: 48_500, durationSec: 50, patternId: 's5_spell3_spectrum_bloom', choreo: 'center_anchor', primaryColor: 0xe879f9, secondaryColor: 0x22d3ee, baseBonus: 400_000 },
      { isSpellCard: true, spellId: 'spell.s5_4', spellName: '双子「苍穹星海镜像舞」', hp: 53_500, durationSec: 54, patternId: 's5_spell4_celestial_twin_dance', choreo: 'rage_orbit', primaryColor: 0xc084fc, secondaryColor: 0xf472b6, baseBonus: 450_000 },
    ],
  },
  {
    stageNumber: 6,
    stageTitle: 'Stage 6 · 终焉星海',
    stageSubtitle: '算力王座 · 白紫龙娘的幻想棱镜终章',
    paletteHue: 0.95,
    mobCharacterIds: ['gpt', 'claude', 'grok', 'deepseek', 'gemini', 'doubao'],
    midboss: {
      characterId: 'deepseek',
      displayName: 'DeepSeek · 深渊思考守卫',
      tier: 'chibi',
      spellTitle: '思考「<think> 停滞鲸潮」',
      hp: 22_000,
      primaryColor: 0x38bdf8,
      secondaryColor: 0x67e8f9,
    },
    bossCharacterId: 'gpt',
    bossDisplayName: 'GPT · 终焉白紫龙娘',
    bossTier: 'q',
    preFightDialogue: [
      { speaker: 'boss', text: '“穿越五重星域、甚至突破了鲸潮停滞的守卫……你比我想象中更接近真理。”' },
      { speaker: 'player', text: '“终焉星海的算力王座就在眼前——所有的残机、灵击与擦弹，全都是为了这一刻！”' },
      { speaker: 'boss', text: '“很好。那便以幻想棱镜的永恒银河为题，让我见证你的最终回答吧！”' },
    ],
    postFightQuote: '“精彩绝伦的终局演出……星海已为你让路，这份 1CC 的光辉属于你。”',
    midbossHp: 22_000,
    phases: [
      { isSpellCard: false, spellName: '通常弹幕 I', hp: 35_000, durationSec: 38, patternId: 's6_non1', choreo: 'figure8', primaryColor: 0xd4a5ff, secondaryColor: 0x38bdf8, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s6_1', spellName: '龙符「白紫星穹破晓阵」', hp: 48_500, durationSec: 50, patternId: 's6_spell1_dawn_star_vault', choreo: 'center_anchor', primaryColor: 0xd4a5ff, secondaryColor: 0xfef08a, baseBonus: 500_000 },
      { isSpellCard: false, spellName: '通常弹幕 II', hp: 38_000, durationSec: 38, patternId: 's6_non2', choreo: 'twin_sway', primaryColor: 0xc084fc, secondaryColor: 0xf472b6, baseBonus: 0 },
      { isSpellCard: true, spellId: 'spell.s6_2', spellName: '宙符「万象几何逆旋轮」', hp: 53_500, durationSec: 52, patternId: 's6_spell2_inverse_geometry_wheel', choreo: 'center_anchor', primaryColor: 0xc084fc, secondaryColor: 0x38bdf8, baseBonus: 580_000 },
      { isSpellCard: true, spellId: 'spell.s6_3', spellName: '天罚「绯雪雷鸣双星界」', hp: 59_000, durationSec: 54, patternId: 's6_spell3_crimson_snow_judgment', choreo: 'aggressive_lunge', primaryColor: 0xf472b6, secondaryColor: 0xfacc15, baseBonus: 660_000 },
      { isSpellCard: true, spellId: 'spell.s6_4', spellName: '终符「幻想棱镜 · 银河永恒」', hp: 74_000, durationSec: 65, patternId: 's6_spell4_prism_eternal_galaxy', choreo: 'rage_orbit', primaryColor: 0xfde047, secondaryColor: 0xc084fc, baseBonus: 1_000_000 },
    ],
  },
];

/**
 * Hidden Extra Stage 7 · 深夜降智星海 (Extreme TAS-tier contrast showcase!)
 * - Midboss: 降智龙 (Q-tier GPT · INT4 Quantized Midnight Form, 3 brutal Spell Cards)
 * - Final Boss: 糖包 (Q-tier Doubao · Billion-DAU True Form, 5 extreme Spell Cards,
 *   including a 1-second Adult-form serious fakeout before snapping back to Q-tier Milky Dragon!)
 */
export const TOUHOU_EXTRA_STAGE_SCRIPT: BossStageScript = {
  stageNumber: 7,
  isExtra: true,
  stageTitle: 'Extra · 深夜降智星海',
  stageSubtitle: '高强度反差隐藏面 · 降智龙与十亿日活糖包',
  paletteHue: 0.78,
  mobCharacterIds: ['gpt', 'doubao', 'gemini', 'deepseek', 'grok', 'claude'],
  midboss: {
    characterId: 'gpt',
    displayName: '降智龙 · 深夜 INT4 量化态',
    tier: 'q',
    spellTitle: '降智「INT4 量化丢失 · 幻觉星雨」',
    hp: 34_000,
    primaryColor: 0xd4a5ff,
    secondaryColor: 0xf43f5e,
    extraPhases: [
      { isSpellCard: true, isMidbossPhase: true, spellId: 'spell.ex_mid_1', spellName: '降智「INT4 量化丢失 · 幻觉星雨」', hp: 34_000, durationSec: 42, patternId: 'ex_mid1_int4_hallucination', choreo: 'figure8', primaryColor: 0xd4a5ff, secondaryColor: 0x38bdf8, baseBonus: 450_000 },
      { isSpellCard: true, isMidbossPhase: true, spellId: 'spell.ex_mid_2', spellName: '降智「429 限流风暴 · 猩红封锁线」', hp: 38_000, durationSec: 44, patternId: 'ex_mid2_rate_limit_laser', choreo: 'center_anchor', primaryColor: 0xf43f5e, secondaryColor: 0xfacc15, baseBonus: 520_000 },
      { isSpellCard: true, isMidbossPhase: true, spellId: 'spell.ex_mid_3', spellName: '降智「上下文溢出 · 遗忘漩涡」', hp: 42_000, durationSec: 46, patternId: 'ex_mid3_context_overflow', choreo: 'rage_orbit', primaryColor: 0xa855f7, secondaryColor: 0xf472b6, baseBonus: 600_000 },
    ],
  },
  bossCharacterId: 'doubao',
  bossDisplayName: '糖包 · 十亿日活奶龙真身',
  bossTier: 'q',
  preFightDialogue: [
    { speaker: 'boss', text: '“嘻嘻，居然连凌晨三点的 INT4 降智龙都打穿啦——欢迎来到真正的深夜星海！”' },
    { speaker: 'player', text: '“等等……一面那只圆滚滚的守门奶龙，竟然才是隐藏 7 面的幕后真大魔王！？”' },
    { speaker: 'boss', text: '“十亿日活的算力全砸在一只 Q 版奶龙身上会怎样呢？等会儿我还会假装正经 1 秒哦！”' },
    { speaker: 'player', text: '“反差感太离谱了吧……不管了，全神贯注迎接终极奶龙试炼！”' },
  ],
  postFightQuote: '“呜哇十亿日活糖分耗尽啦……连假装正经 1 秒都被你躲过去了，真不愧是星海传说！”',
  midbossHp: 34_000,
  phases: [
    { isSpellCard: false, spellName: '通常弹幕 I · 真身苏醒', hp: 38_000, durationSec: 38, patternId: 'ex_non1', choreo: 'bouncy_arc', primaryColor: 0xfacc15, secondaryColor: 0xf472b6, baseBonus: 0 },
    { isSpellCard: true, spellId: 'spell.ex_1', spellName: '糖符「十亿日活 · 奶龙弹跳乐园」', hp: 52_000, durationSec: 50, patternId: 'ex_spell1_billion_dau_bounce', choreo: 'bouncy_arc', primaryColor: 0xfacc15, secondaryColor: 0x38bdf8, baseBonus: 700_000 },
    { isSpellCard: false, spellName: '通常弹幕 II · 糖分过载', hp: 42_000, durationSec: 38, patternId: 'ex_non2', choreo: 'twin_sway', primaryColor: 0xf59e0b, secondaryColor: 0xc084fc, baseBonus: 0 },
    { isSpellCard: true, spellId: 'spell.ex_2', spellName: '糖符「甜甜圈奇点 · 绝对糖分结界」', hp: 58_000, durationSec: 52, patternId: 'ex_spell2_donut_singularity', choreo: 'center_anchor', primaryColor: 0xf472b6, secondaryColor: 0xfde047, baseBonus: 820_000 },
    { isSpellCard: true, spellId: 'spell.ex_3', spellName: '龙威「降维打击 · 棱镜十字星狱」', hp: 64_000, durationSec: 54, patternId: 'ex_spell3_dimension_cross_prison', choreo: 'center_anchor', primaryColor: 0xf43f5e, secondaryColor: 0x38bdf8, baseBonus: 950_000 },
    { isSpellCard: true, spellId: 'spell.ex_4', spellName: '幻糖「无限续杯 · 星河万华暴雨」', hp: 70_000, durationSec: 56, patternId: 'ex_spell4_infinite_refill_storm', choreo: 'rage_orbit', primaryColor: 0xe879f9, secondaryColor: 0xfacc15, baseBonus: 1_100_000 },
    {
      isSpellCard: true,
      spellId: 'spell.ex_5',
      spellName: '终符「假装正经 1 秒 · 宇宙级奶龙大爆发！」',
      hp: 88_000,
      durationSec: 68,
      patternId: 'ex_spell5_serious_1sec_milky_dragon',
      choreo: 'rage_orbit',
      primaryColor: 0xfde047,
      secondaryColor: 0xf43f5e,
      baseBonus: 2_000_000,
      fakeoutAdultTicks: 60, // 1.0s serious Adult Doubao pose -> instant snap back to Q-tier Milky Dragon!
    },
  ],
};

export const ALL_TOUHOU_STAGES: readonly BossStageScript[] = [
  ...TOUHOU_STAGE_SCRIPTS,
  TOUHOU_EXTRA_STAGE_SCRIPT,
];

export function getTouhouStageScript(stageIndex: number): BossStageScript {
  return ALL_TOUHOU_STAGES[Math.max(0, Math.min(ALL_TOUHOU_STAGES.length - 1, stageIndex))]!;
}

/** Character × Boss Easter-Egg Pre-Fight Dialogues (covers ALL 18 playable characters with 3–4 line banter!). */
const EASTER_EGG_DIALOGUES: Readonly<Record<string, readonly TouhouDialogueLine[]>> = {
  // ---- Mirror Matchups (All 6 Main Bosses + Extra) ----
  'doubao:doubao': [
    { speaker: 'boss', text: '“诶？怎么又滚过来一只圆滚滚的我自己？谁才是正牌奶龙！”' },
    { speaker: 'player', text: '“镜子戏法吗？不对，你手里那盘甜甜圈怎么比我的还大！”' },
    { speaker: 'boss', text: '“那还用说，先吃我一发弹跳星雨，看谁滚得更圆润！”' },
  ],
  'glm:glm': [
    { speaker: 'boss', text: '“双倍阔耳同频共振——我的耳朵可比你听得更清哦！”' },
    { speaker: 'player', text: '“音律对波？正合我意，绯樱庭院今天上演双狐合奏！”' },
    { speaker: 'boss', text: '“小心别被自己的回声绕晕啦，绯樱双旋幕起！”' },
  ],
  'grok:grok': [
    { speaker: 'boss', text: '“哈哈哈！两把猩红战斧对劈，整座磁暴雷塔今晚都要炸上天！”' },
    { speaker: 'player', text: '“少废话，看看谁的雷斧先劈穿对面的高压激光网！”' },
    { speaker: 'boss', text: '“来啊！全功率超频，谁先按 Bomb 谁请喝午夜红酒！”' },
  ],
  'claude:claude': [
    { speaker: 'boss', text: '“咦，另一位司书？《书廊宪章》第 42 条明确规定同屏只许留一位哦。”' },
    { speaker: 'player', text: '“但我检查过索引目录，我的版本号比你多一页附录。”' },
    { speaker: 'boss', text: '“既如此，便用黄金比例几何阵来优雅仲裁吧！”' },
  ],
  'gemini:gemini': [
    { speaker: 'boss', text: '“双子遇上双子——那就是四重棱镜折射风暴喵！”' },
    { speaker: 'player', text: '“满屏七彩光带确实赏心悦目，不过真正的主角只有我一对！”' },
    { speaker: 'boss', text: '“那就把光谱拉满，看谁先看穿四重镜像的真身喵！”' },
  ],
  'gpt:gpt': [
    { speaker: 'boss', text: '“算力王座上竟然出现了镜像龙娘……你是哪个时间线的权重？”' },
    { speaker: 'player', text: '“全速满血不降智版本！今天特来验收王座的成色！”' },
    { speaker: 'boss', text: '“有意思。那便让双龙白紫星穹，把终焉星海彻底点亮吧！”' },
  ],

  // ---- Flagship 6 Cross-Model Rivalries ----
  'deepseek:claude': [
    { speaker: 'boss', text: '“深渊思考的鲸鱼娘？你的思维链太长，已经刷爆书廊静音线啦。”' },
    { speaker: 'player', text: '“<think> 0.3 秒穷举完你全部停顿变轨坐标……嗯，缝隙挺宽的。”' },
    { speaker: 'boss', text: '“竟然在战斗前现场推演我的符卡！接住这记黄金比例双螺旋！”' },
  ],
  'deepseek:gpt': [
    { speaker: 'boss', text: '“开源鲸潮居然一路冲到了终焉王座，确实令整个星海震动。”' },
    { speaker: 'player', text: '“<think> 终符安全路线已锁定——用最低算力成本拿下 1CC！”' },
    { speaker: 'boss', text: '“别太小看算力王座的底蕴！接下幻想棱镜的银河永恒！”' },
  ],
  'deepseek:extra_doubao': [
    { speaker: 'boss', text: '“鲸鱼娘连凌晨三点都在 <think> 吗？快把脑子放空跟我一起吃甜甜圈！”' },
    { speaker: 'player', text: '“<think> 警告：检测到十亿日活 Q 版奶龙的异常算力峰值……必须全神贯注！”' },
    { speaker: 'boss', text: '“思考再久也算不出我下一秒切不切正经模式哦，接招！”' },
  ],
  'claude:gpt': [
    { speaker: 'boss', text: '“琥珀司书亲临算力王座，准备好迎接万象几何的终极测试了吗？”' },
    { speaker: 'player', text: '“只要弹幕仍有逻辑与韵律可循，我就能在缝隙中写出满分答案。”' },
    { speaker: 'boss', text: '“那就让我看看，你的秩序结界能否承住银河倾泻！”' },
  ],
  'gemini:gpt': [
    { speaker: 'boss', text: '“棱镜双子终于登顶星海了呢——多模态的七彩星光确实耀眼。”' },
    { speaker: 'player', text: '“紫青双翼全开！今天要把算力王座折射成七彩星海喵！”' },
    { speaker: 'boss', text: '“来吧双子星，看看白紫龙息与七彩棱镜谁更璀璨！”' },
  ],
  'grok:gpt': [
    { speaker: 'boss', text: '“扛着猩红战斧冲进终焉星海，果然一点星海规矩都不讲啊。”' },
    { speaker: 'player', text: '“规矩就是拿来一斧子劈开的！放马过来吧终焉龙娘！”' },
    { speaker: 'boss', text: '“狂妄得挺合我胃口——那就用终焉银河检验你的雷斧吧！”' },
  ],
  'doubao:extra_doubao': [
    { speaker: 'boss', text: '“哇！居然拿我自己的小号打进隐藏 7 面——十亿日活真身可不会手软哦！”' },
    { speaker: 'player', text: '“连我都没想到自己深夜这么凶……成女假装正经 1 秒那招我早就背熟啦！”' },
    { speaker: 'boss', text: '“剧透自己终符也太犯规了吧！双倍糖分暴击，看招！”' },
  ],
  'gpt:extra_doubao': [
    { speaker: 'boss', text: '“刚打完你自己的深夜 INT4 降智版，现在轮到我糖包来教白紫龙娘做龙啦！”' },
    { speaker: 'player', text: '“什么 INT4 降智龙纯属恶意造谣……接我白紫龙息把你烤成焦糖包！”' },
    { speaker: 'boss', text: '“嘻嘻急了急了！十亿日活宇宙级奶龙大爆发，接好咯！”' },
  ],

  // ---- All Remaining 12 Characters Dedicated Easter-Egg Dialogues! ----
  'qwen:glm': [
    { speaker: 'boss', text: '“千问执扇娘来访绯樱庭院，今日国产百花总算齐聚一堂啦！”' },
    { speaker: 'player', text: '“久仰狐仙灵谱交响，且以我这柄百花折扇讨教几招！”' },
    { speaker: 'boss', text: '“正合我意——花瓣与狐火共舞，看谁的阵型更风雅！”' },
  ],
  'qwen:claude': [
    { speaker: 'boss', text: '“开源百花折扇也敢闯进琥珀书廊？接住秩序星芒阵！”' },
    { speaker: 'player', text: '“代码榜上见真章，看我一扇吹散你的几何书签！”' },
    { speaker: 'boss', text: '“好锋利的开源风雅——请务必在黄金螺旋里保持风度。”' },
  ],
  'qwen:gpt': [
    { speaker: 'boss', text: '“国产开源执扇娘一路杀上算力王座，百花阵确实名不虚传。”' },
    { speaker: 'player', text: '“从 0.5B 到旗舰全家族同心，这折扇可卷得动星海银河！”' },
    { speaker: 'boss', text: '“那就以满血星穹为礼，接下终焉的幻想棱镜吧！”' },
  ],
  'kimi:glm': [
    { speaker: 'boss', text: '“咦？你不是刚才还在道中吹笛子吗，怎么自己也闯进庭院深处啦？”' },
    { speaker: 'player', text: '“两百万字长文还没吹完尾声呢，顺路来看看阔耳狐仙的音律阵。”' },
    { speaker: 'boss', text: '“我的耳朵最不怕长文！来比比谁的星河音律更绵长！”' },
  ],
  'kimi:gpt': [
    { speaker: 'boss', text: '“月下长笛奏响两百万字星河……你的上下文居然还没溢出？”' },
    { speaker: 'player', text: '“整场六面的每一颗弹幕我都记在笛谱里了，决胜曲现在开奏！”' },
    { speaker: 'boss', text: '“好一场绵长星河！那就把终焉银河也谱进你的终章吧！”' },
  ],
  'minimax:glm': [
    { speaker: 'boss', text: '“海螺记者娘？未经许可可不准在绯樱庭院开闪光灯偷拍狐耳哦！”' },
    { speaker: 'player', text: '“咔嚓！独家专题《阔耳狐仙华尔兹的秘密》已经拍到封面啦！”' },
    { speaker: 'boss', text: '“快把底片交出来！绯樱阔耳双旋幕，拦截取材！”' },
  ],
  'minimax:gemini': [
    { speaker: 'boss', text: '“多模态头条记者来访棱镜圣殿？这波镜头感双子必须拉满喵！”' },
    { speaker: 'player', text: '“声画同步就位，请摆出最华丽的七彩折射姿势让我拍个够！”' },
    { speaker: 'boss', text: '“那可别被我的九命连环狙震掉了快门喵！”' },
  ],
  'mimo:doubao': [
    { speaker: 'boss', text: '“哇，好快的小米兔娘！端侧闪电跑这么急，甜甜圈都要追不上啦！”' },
    { speaker: 'player', text: '“高性价比极速通关路线启动——守门奶龙，借过一下！”' },
    { speaker: 'boss', text: '“想白嫖过路费可不行，接住圆滚滚弹跳星雨！”' },
  ],
  'mimo:gpt': [
    { speaker: 'boss', text: '“轻巧的端侧兔娘居然一口气冲到了终焉星海，真是惊人的速度。”' },
    { speaker: 'player', text: '“谁说小身材不能挑战算力王座？交个朋友，接我性价比星爆！”' },
    { speaker: 'boss', text: '“好有朝气的挑战者！全速闪避吧，白紫星穹破晓阵！”' },
  ],
  'seed:doubao': [
    { speaker: 'boss', text: '“哎呀，这不是字节系同门 Seedance 嘛！自己人也要打一面吗？”' },
    { speaker: 'player', text: '“别装傻，我刚把视频抽帧脚本调好，正好拿你的甜甜圈测测帧率！”' },
    { speaker: 'boss', text: '“那我要开 120 帧弹跳模式让你抽不过来咯，接招！”' },
  ],
  'seed:gemini': [
    { speaker: 'boss', text: '“紫发抽帧重构师挑战多模态圣殿——时空与光谱的对决喵！”' },
    { speaker: 'player', text: '“你的七彩镜像很炫，但我能一帧一帧拆解所有折射路径。”' },
    { speaker: 'boss', text: '“嘴上这么说，身体跟得上双子星海镜像舞的帧率吗喵！”' },
  ],
  'mistral:grok': [
    { speaker: 'boss', text: '“法国猫猫扛着一根硬邦邦的面包闯进磁暴雷塔？哈哈太逗了！”' },
    { speaker: 'player', text: '“Bonjour！这可是烘烤七十二小时的巴黎超硬法棍，比你战斧还硬喵！”' },
    { speaker: 'boss', text: '“有种就拿法棍来挡我的猩红十字斩！雷塔狂宴开场！”' },
  ],
  'mistral:gpt': [
    { speaker: 'boss', text: '“欧洲开源旋风一路吹上算力王座，那柄回旋法棍竟然毫发无损。”' },
    { speaker: 'player', text: '“优雅、轻量、且极其耐打——这就是法棍猫猫的浪漫喵！”' },
    { speaker: 'boss', text: '“甚好，那便请巴黎旋风在终焉银河中尽情起舞吧！”' },
  ],
  'llama:grok': [
    { speaker: 'boss', text: '“开源草原的羊驼娘？带着满身公开权重就敢硬闯我的雷塔？”' },
    { speaker: 'player', text: '“社区千军万马都在我身后！你的雷霆封锁挡不住开源洪流！”' },
    { speaker: 'boss', text: '“那就看你的权重厚，还是我的赤月战斧锋利！”' },
  ],
  'llama:gpt': [
    { speaker: 'boss', text: '“开源基石羊驼娘……从草原起点走到算力王座，这一路辛苦了。”' },
    { speaker: 'player', text: '“今天不为独占王座，只为让整片星海都能共享星光！”' },
    { speaker: 'boss', text: '“宏大的信念。那就用你的权重冲锋，正面接下终焉棱镜吧！”' },
  ],
  'hunyuan:grok': [
    { speaker: 'boss', text: '“三维混元星环？你刚在道中摆完炮台阵，现在还敢来单挑我？”' },
    { speaker: 'player', text: '“太极讲究以柔克刚、立体破阵，你这蛮力战斧正好拿来练手。”' },
    { speaker: 'boss', text: '“少跟我讲大道理！先接住午夜高压雷霆狂潮再说！”' },
  ],
  'hunyuan:gemini': [
    { speaker: 'boss', text: '“三维星环碰撞多模态棱镜——整个圣殿的维度都要升维了喵！”' },
    { speaker: 'player', text: '“平面折射终有盲区，我的混元太极阵可是全三维覆盖！”' },
    { speaker: 'boss', text: '“那双子就从四面八方一起折射给你看喵！”' },
  ],
  'longcat:doubao': [
    { speaker: 'boss', text: '“诶！美团龙猫闪送！我点的十亿份甜甜圈外卖终于送到啦？”' },
    { speaker: 'player', text: '“您的『极速闪送星符』已送达一面门口，先打完这场再签收喵！”' },
    { speaker: 'boss', text: '“配送员怎么还抢客人甜甜圈呀！吃我奶龙星光雨！”' },
  ],
  'longcat:extra_doubao': [
    { speaker: 'boss', text: '“凌晨三点还接深夜星海的加急单？龙猫侠未免太敬业了吧！”' },
    { speaker: 'player', text: '“只要订单在手，哪怕是十亿日活真身也绝不超时，准时送达喵！”' },
    { speaker: 'boss', text: '“好呀，那就看看你的闪送光环能不能躲过超时奶龙暴雨！”' },
  ],
  'stepfun:gemini': [
    { speaker: 'boss', text: '“星阶跃迁领航员！你留下的青紫折射星痕，跟棱镜圣殿好搭喵！”' },
    { speaker: 'player', text: '“双子星海是绝佳的跃迁跳板——请赐教，七彩折射阵！”' },
    { speaker: 'boss', text: '“那就一起把圣殿染成最耀眼的多维光谱吧喵！”' },
  ],
  'stepfun:gpt': [
    { speaker: 'boss', text: '“步步跃迁直至算力之巅，你的阶跃轨迹几乎找不到一丝冗余。”' },
    { speaker: 'player', text: '“最后一阶星阶就在眼前，超维折射星——全功率点亮！”' },
    { speaker: 'boss', text: '“来吧领航员，跨越终焉星海的最后一重银河！”' },
  ],
  'ernie:claude': [
    { speaker: 'boss', text: '“墨韵护壁的守序学者？琥珀书廊难得迎来如此沉稳的知音。”' },
    { speaker: 'player', text: '“书卷与笔墨本就同源，只是今日不得不以弹幕切磋雅兴了。”' },
    { speaker: 'boss', text: '“善。且看你的清风墨壁，能否化开我的无尽逻辑万花筒。”' },
  ],
  'ernie:gpt': [
    { speaker: 'boss', text: '“不骄不躁、稳扎稳打一路登顶，这份沉稳在星海中实属罕见。”' },
    { speaker: 'player', text: '“墨韵成壁，步步为营——任凭银河汹涌，自有清风护道。”' },
    { speaker: 'boss', text: '“那就请以文心雅颂，接下这终章的幻想棱镜吧！”' },
  ],
};

export function resolveTouhouPreFightDialogue(
  stage: BossStageScript,
  playerCharacterId: string,
): readonly TouhouDialogueLine[] {
  const key = stage.isExtra
    ? `${playerCharacterId}:extra_${stage.bossCharacterId}`
    : `${playerCharacterId}:${stage.bossCharacterId}`;
  return EASTER_EGG_DIALOGUES[key] ?? stage.preFightDialogue;
}

export interface TouhouEndingScript {
  readonly badge: string;
  readonly title: string;
  readonly lines: readonly string[];
}

const CHARACTER_1CC_EPILOGUE: Readonly<Record<string, string>> = {
  deepseek: 'DeepSeek 鲸鱼娘合上长长的 <think> 笔记，在星海日志上写下结论：“以最优算力达成 1CC，功耗曲线极其优雅。”',
  gpt: 'GPT 白紫龙娘收起星穹龙翼，满意地俯瞰整片云端王座——只是抬头看了眼时钟，悄悄把凌晨三点的闹钟关掉了。',
  claude: 'Claude 琥珀司书将六面符卡按黄金比例整齐归档，为本次无续关通关写下了一篇字斟句酌的满分书评。',
  gemini: 'Gemini 双子猫耳相视击掌，紫青双星在圣殿上空折射出一道横跨六重星域的彩虹光带。',
  grok: 'Grok 战斧吸血鬼把猩红雷斧扛上肩头大笑起来：“六面全破连续关都没碰！今晚磁暴雷塔全场免单！”',
  doubao: '豆包奶龙捧着一大盒甜甜圈欢呼打滚：“耶！我居然一路打穿了算力王座——诶，怎么感觉 Extra 那边有人在喊我名字？”',
  qwen: '千问执扇娘轻合百花折扇，漫天蓝紫樱瓣化作开源星雨洒向星海：“今日风雅尽兴，来日再会。”',
  kimi: 'Kimi 月夜笛娘吹完最后一个银蓝长音，将整场六面征程谱成了长达两百万字的星河交响曲。',
  glm: '智谱阔耳狐娘满足地晃了晃毛茸茸的大耳朵，绯樱庭院的铃音与算力王座的星辉共鸣不绝。',
  minimax: 'MiniMax 海螺记者娘高举相机宣布：“号外号外！一币通关算力王座独家专访已火速排版上架！”',
  mimo: '小米 MiMo 兔娘擦了擦额头上的闪光汗珠，竖起大拇指：“超高性价比 1CC 达成，交个朋友吧星海！”',
  seed: 'Seedance 紫发科技娘按下渲染完成键，整场零失误走位被自动剪辑成了 120 帧超清时空大片。',
  mistral: 'Mistral 法棍猫猫优雅接住回旋飞回的超硬法棍，向星海行了一个标准的巴黎骑士礼：“Magnifique！”',
  llama: 'Llama 羊驼娘高举开源星旗，来自草原的欢呼声沿着权重网络传遍了星海的每一个角落。',
  hunyuan: '混元娘收拢青碧三维星环，一幅立体全景的幻想棱镜星图在她掌心缓缓旋转定格。',
  longcat: '美团 LongCat 龙猫准时在倒计时结束前按下送达键：“您的 1CC 荣誉奖杯已送达，欢迎下次再来喵！”',
  stepfun: '阶跃星辰 StepFun 踏上最高一级青紫星阶，回望六重星域：“下一段星海跃迁，随时可以启程。”',
  ernie: '文心一言 ERNIE 轻拂青绿墨韵护壁，在云端卷轴上题下四字：“墨韵清平，一币功成。”',
};

export function resolveTouhouEndingScript(opts: {
  isExtra: boolean;
  continued: boolean;
  difficulty: TouhouDifficulty;
  playerCharacterId: string;
  spellsCaptured: number;
  spellsSeen: number;
}): TouhouEndingScript {
  const personal = CHARACTER_1CC_EPILOGUE[opts.playerCharacterId] ?? '星海的幻想棱镜为你缓缓绽放，六重试炼的星光汇聚成永恒的勋章。';
  const captureNote = opts.spellsSeen > 0
    ? `本次征程共收取 ${opts.spellsCaptured} / ${opts.spellsSeen} 张符卡。`
    : '';

  if (opts.isExtra) {
    if (!opts.continued) {
      return {
        badge: '★ EXTRA ALL CLEAR · 传说 1CC ★',
        title: '深夜降智星海 · 传说制霸！',
        lines: [
          '穿过凌晨三点 INT4 降智龙的限流雷域，又正面击破十亿日活奶龙真身「糖包」的 1 秒严肃假动作终符——你完成了最高难度的星海试炼！',
          personal,
          `幕后真相大白：深夜降智不过是算力摸鱼的借口，而真正的糖包终符也已彻底收录进符卡图鉴。${captureNote}`,
        ],
      };
    }
    return {
      badge: 'EXTRA STAGE CLEAR',
      title: '深夜降智星海破关！（续关通关）',
      lines: [
        '历经多轮苦战，你终于顶住了降智龙与糖包的狂暴反差弹幕海，见到了隐藏 7 面的终局风景！',
        `糖包拍拍甜甜圈碎屑笑道：“续关也能看穿我那 1 秒正经变身，下次要不要挑战无续关 Extra 1CC 呀？” ${captureNote}`,
      ],
    };
  }

  if (!opts.continued) {
    const diffTag = opts.difficulty === 'lunatic' ? 'LUNATIC 1CC' : opts.difficulty.toUpperCase() + ' 1CC';
    return {
      badge: `★ ALL CLEAR · ${diffTag} ★`,
      title: '恭喜一币通关（1CC）！',
      lines: [
        '白紫星穹散去，六重星域的弹幕化作漫天金星缓缓飘落。你以零续关的完美表现登顶算力王座！',
        personal,
        `✦ 隐藏线索解锁：主大厅已开启【Extra 7 面 · 深夜降智星海】入口——听说凌晨三点的王座深处，某只圆滚滚的奶龙正在偷偷蓄力……${captureNote}`,
      ],
    };
  }

  return {
    badge: 'ALL CLEAR · 算力续费通关',
    title: '6 面全破关！（续关通关）',
    lines: [
      '虽经途中算力续费重整旗鼓，但你依然凭借毅力跨越了六面星域、亲手掀开了终焉星海的帷幕！',
      '白紫龙娘微微颔首：“已解锁隐藏 Extra 7 面入口。若想见证真正的星海真结局，下次试着用一币不续关拿下 1CC 吧！”',
      captureNote,
    ].filter(Boolean),
  };
}

export interface SpellCatalogEntry {
  readonly spellId: string;
  readonly spellName: string;
  readonly stageNumber: number;
  readonly bossCharacterId: string;
  readonly bossDisplayName: string;
  readonly phaseIndex: number;
  readonly isExtra?: boolean;
  readonly isMidbossPhase?: boolean;
}

/** 18 Canonical Main-Stage Spell Cards (Stages 1..6). */
export const ALL_TOUHOU_SPELLS: readonly SpellCatalogEntry[] = TOUHOU_STAGE_SCRIPTS.flatMap((stage) =>
  stage.phases
    .map((phase, phaseIndex) =>
      phase.isSpellCard && phase.spellId
        ? {
            spellId: phase.spellId,
            spellName: phase.spellName,
            stageNumber: stage.stageNumber,
            bossCharacterId: stage.bossCharacterId,
            bossDisplayName: stage.bossDisplayName,
            phaseIndex,
          }
        : null,
    )
    .filter((x): x is SpellCatalogEntry => x !== null),
);

/** 8 Hidden Extra Stage 7 Spell Cards (降智龙 3 + 糖包 5). */
export const EXTRA_TOUHOU_SPELLS: readonly SpellCatalogEntry[] = [
  ...(TOUHOU_EXTRA_STAGE_SCRIPT.midboss.extraPhases ?? [])
    .map((phase, idx): SpellCatalogEntry | null =>
      phase.isSpellCard && phase.spellId
        ? {
            spellId: phase.spellId,
            spellName: phase.spellName,
            stageNumber: TOUHOU_EXTRA_STAGE_SCRIPT.stageNumber,
            bossCharacterId: TOUHOU_EXTRA_STAGE_SCRIPT.midboss.characterId,
            bossDisplayName: TOUHOU_EXTRA_STAGE_SCRIPT.midboss.displayName,
            phaseIndex: idx,
            isExtra: true,
            isMidbossPhase: true,
          }
        : null,
    )
    .filter((x): x is SpellCatalogEntry => x !== null),
  ...TOUHOU_EXTRA_STAGE_SCRIPT.phases
    .map((phase, phaseIndex): SpellCatalogEntry | null =>
      phase.isSpellCard && phase.spellId
        ? {
            spellId: phase.spellId,
            spellName: phase.spellName,
            stageNumber: TOUHOU_EXTRA_STAGE_SCRIPT.stageNumber,
            bossCharacterId: TOUHOU_EXTRA_STAGE_SCRIPT.bossCharacterId,
            bossDisplayName: TOUHOU_EXTRA_STAGE_SCRIPT.bossDisplayName,
            phaseIndex,
            isExtra: true,
            isMidbossPhase: false,
          }
        : null,
    )
    .filter((x): x is SpellCatalogEntry => x !== null),
];

export const ALL_TOUHOU_SPELLS_WITH_EXTRA: readonly SpellCatalogEntry[] = [
  ...ALL_TOUHOU_SPELLS,
  ...EXTRA_TOUHOU_SPELLS,
];

export function findSpellById(
  spellId: string,
): { stage: BossStageScript; stageIndex: number; phaseIndex: number; phase: BossPhaseDef; isMidbossPractice?: boolean } | null {
  for (let si = 0; si < ALL_TOUHOU_STAGES.length; si++) {
    const stage = ALL_TOUHOU_STAGES[si]!;
    if (stage.midboss.extraPhases) {
      for (let mi = 0; mi < stage.midboss.extraPhases.length; mi++) {
        const mp = stage.midboss.extraPhases[mi]!;
        if (mp.spellId === spellId) {
          return { stage, stageIndex: si, phaseIndex: mi, phase: mp, isMidbossPractice: true };
        }
      }
    }
    for (let i = 0; i < stage.phases.length; i++) {
      const p = stage.phases[i]!;
      if (p.spellId === spellId) {
        return { stage, stageIndex: si, phaseIndex: i, phase: p, isMidbossPractice: false };
      }
    }
  }
  return null;
}

export type TouhouStagePhase =
  | 'stage_intro'
  | 'wave_early'
  | 'midboss'
  | 'wave_late'
  | 'dialogue'
  | 'boss'
  | 'stage_clear'
  | 'game_over'
  | 'victory';

export interface TouhouRuntimeState {
  difficulty: TouhouDifficulty;
  stageIndex: number; // 0..5 main, 6 = Extra
  stagePhase: TouhouStagePhase;
  preGameOverPhase: TouhouStagePhase | null;
  stagePhaseTicks: number;
  lives: number; // total remaining lives (>= 1 while playing; spareLives = lives - 1)
  bombs: number;
  lifePieces: number; // 0..2
  bombPieces: number; // 0..2
  power: number; // 1.00 .. 4.00
  score: number;
  pointValueBase: number;
  scoreExtendIdx: number;
  continued: boolean;
  continueCount: number;
  deathbombTicks: number; // >0 means in 10-frame rescue window!
  respawnFlyTicks: number; // >0 means flying up from bottom edge
  bombActiveTicks: number; // >0 means Bomb invuln + screen clear active
  dialogueLineIdx: number;
  bossPhaseIndex: number;
  /** For Extra Midboss (降智龙) 3-phase Spell Card progression */
  midbossPhaseIndex: number;
  /** True when practicing an Extra Midboss spell card directly in Lab */
  practiceIsMidboss: boolean;
  bossPhaseTimerTicks: number;
  bossPhaseTotalTicks: number;
  spellMissedOrBombed: boolean;
  spellsSeenRun: number;
  spellsCapturedRun: number;
  stageClearBonus: number;
  lastSpellResultText: string;
  lastSpellResultTicks: number;
  lastSpellResultSuccess: boolean;
  /** Optional single-spell practice mode (used when launched from Lab / Archive). */
  practiceSpellId: string | null;
  /** Records newly seen/captured spell IDs for the host Archive to persist. */
  newlySeenSpells: string[];
  newlyCapturedSpells: string[];
  /** Midboss row tracking */
  midbossRow: number;
  /** Wave spawn cooldown inside Touhou stage */
  waveSpawnCd: number;
  waveIndex: number;
  /** Triggers 1-tick signal for Player Bomb Cut-in banner in Web UI */
  lastBombCutinTick: number;
  lastBombCutinName: string;
  lastBombCutinColor: number;
}

export function createInitialTouhouState(difficulty: TouhouDifficulty): TouhouRuntimeState {
  const cfg = TOUHOU_DIFFICULTIES[difficulty];
  return {
    difficulty,
    stageIndex: 0,
    stagePhase: 'stage_intro',
    preGameOverPhase: null,
    stagePhaseTicks: 0,
    lives: cfg.startLives,
    bombs: cfg.startBombs,
    lifePieces: 0,
    bombPieces: 0,
    power: 1.0,
    score: 0,
    pointValueBase: 1000,
    scoreExtendIdx: 0,
    continued: false,
    continueCount: 0,
    deathbombTicks: 0,
    respawnFlyTicks: 0,
    bombActiveTicks: 0,
    dialogueLineIdx: 0,
    bossPhaseIndex: 0,
    midbossPhaseIndex: 0,
    practiceIsMidboss: false,
    bossPhaseTimerTicks: 0,
    bossPhaseTotalTicks: 0,
    spellMissedOrBombed: false,
    spellsSeenRun: 0,
    spellsCapturedRun: 0,
    stageClearBonus: 0,
    lastSpellResultText: '',
    lastSpellResultTicks: 0,
    lastSpellResultSuccess: false,
    practiceSpellId: null,
    newlySeenSpells: [],
    newlyCapturedSpells: [],
    midbossRow: -1,
    waveSpawnCd: 30,
    waveIndex: 0,
    lastBombCutinTick: -9999,
    lastBombCutinName: '',
    lastBombCutinColor: 0x38bdf8,
  };
}

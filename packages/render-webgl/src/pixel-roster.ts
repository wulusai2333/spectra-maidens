import type { RigBaseMetrics } from './sprite-rig';

export type PixelRosterTier = 'q' | 'chibi' | 'adult';

export const PIXEL_ROSTER_TIERS: readonly PixelRosterTier[] = ['q', 'chibi', 'adult'];

export interface PixelRosterTierInfo {
  readonly label: string;
  readonly count: number;
}

export interface PixelRosterCharacter {
  readonly id: string;
  readonly name: string;
  readonly sprite: string;
  readonly portrait: string;
  readonly portraits?: Readonly<Partial<Record<PixelRosterTier, string>>>;
  readonly defaultTier: PixelRosterTier;
  readonly variants: Readonly<Partial<Record<PixelRosterTier, string>>>;
  readonly sheets?: Readonly<Partial<Record<PixelRosterTier, string>>>;
  readonly sheetGrid?: readonly [number, number];
  readonly sheetCellPx?: number;
  readonly sizePx: number;
  readonly pixelArt: boolean;
  readonly visualOffsetX: number;
  readonly visualOffsetY: number;
  readonly breathScaleAmp: number;
  readonly breathFreqRad: number;
  readonly afterimageHex: number;
  readonly afterimageAlpha: number;
  readonly magicCircleRadius: number;
  readonly magicCircleCoreHex: number;
  readonly magicCircleRimHex: number;
}

export interface PixelRosterManifest {
  readonly schemaVersion: 3;
  readonly spriteSizePx: number;
  readonly sheetCellPx?: number;
  readonly tiers: Readonly<Record<PixelRosterTier, PixelRosterTierInfo>>;
  readonly portraitCount: number;
  readonly characters: readonly PixelRosterCharacter[];
}

/** Curated endless milestone Boss rotation across all 18 characters (50, 100, 150, 200, 250...). */
export const DEFAULT_BOSS_ROTATION_IDS: readonly string[] = [
  'gpt',
  'claude',
  'grok',
  'gemini',
  'kimi',
  'qwen',
  'seed',
  'glm',
  'minimax',
  'mistral',
  'mimo',
  'hunyuan',
  'stepfun',
  'ernie',
  'llama',
  'longcat',
  'doubao',
  'deepseek',
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteNum(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function parseTier(v: unknown): PixelRosterTier {
  return v === 'q' || v === 'chibi' || v === 'adult' ? v : 'q';
}

/**
 * Parses and validates `pixel-roster.json` (`schemaVersion: 3`).
 * Returns `null` if the payload is malformed so the caller can safely keep default sprites.
 */
export function parsePixelRosterManifest(raw: unknown): PixelRosterManifest | null {
  if (!isRecord(raw) || raw.schemaVersion !== 3 || !Array.isArray(raw.characters)) {
    return null;
  }

  const spriteSizePx = Math.max(16, Math.round(finiteNum(raw.spriteSizePx, 80)));
  const manifestSheetCellPx = typeof raw.sheetCellPx === 'number' && Number.isFinite(raw.sheetCellPx)
    ? Math.max(16, Math.round(raw.sheetCellPx))
    : undefined;
  const rawTiers = isRecord(raw.tiers) ? raw.tiers : {};
  const defaultTierLabels: Record<PixelRosterTier, string> = {
    q: 'Q版（二头身）',
    chibi: '少女版',
    adult: '成女版（正常比例）',
  };

  const tiers: Record<PixelRosterTier, PixelRosterTierInfo> = {
    q: { label: defaultTierLabels.q, count: 0 },
    chibi: { label: defaultTierLabels.chibi, count: 0 },
    adult: { label: defaultTierLabels.adult, count: 0 },
  };

  for (const tier of PIXEL_ROSTER_TIERS) {
    const entry = rawTiers[tier];
    if (isRecord(entry)) {
      tiers[tier] = {
        label: typeof entry.label === 'string' && entry.label.length > 0 ? entry.label : defaultTierLabels[tier],
        count: Math.max(0, Math.round(finiteNum(entry.count, 0))),
      };
    }
  }

  const characters: PixelRosterCharacter[] = [];
  for (const entry of raw.characters) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0) continue;
    const rawVariants = isRecord(entry.variants) ? entry.variants : {};
    const variants: Partial<Record<PixelRosterTier, string>> = {};
    for (const tier of PIXEL_ROSTER_TIERS) {
      const url = rawVariants[tier];
      if (typeof url === 'string' && url.length > 0) {
        variants[tier] = url;
      }
    }
    const rawSheets = isRecord(entry.sheets) ? entry.sheets : null;
    let sheets: Partial<Record<PixelRosterTier, string>> | undefined;
    if (rawSheets) {
      const sMap: Partial<Record<PixelRosterTier, string>> = {};
      let sCount = 0;
      for (const tier of PIXEL_ROSTER_TIERS) {
        const url = rawSheets[tier];
        if (typeof url === 'string' && url.length > 0) {
          sMap[tier] = url;
          sCount++;
        }
      }
      if (sCount > 0) sheets = sMap;
    }
    let sheetGrid: readonly [number, number] | undefined;
    if (Array.isArray(entry.sheetGrid) && entry.sheetGrid.length >= 2) {
      const cols = Math.max(1, Math.round(finiteNum(entry.sheetGrid[0], 4)));
      const rows = Math.max(1, Math.round(finiteNum(entry.sheetGrid[1], 2)));
      sheetGrid = [cols, rows];
    }
    const rawPortraits = isRecord(entry.portraits) ? entry.portraits : null;
    let portraits: Partial<Record<PixelRosterTier, string>> | undefined;
    if (rawPortraits) {
      const pMap: Partial<Record<PixelRosterTier, string>> = {};
      let pCount = 0;
      for (const tier of PIXEL_ROSTER_TIERS) {
        const url = rawPortraits[tier];
        if (typeof url === 'string' && url.length > 0) {
          pMap[tier] = url;
          pCount++;
        }
      }
      if (pCount > 0) portraits = pMap;
    }
    const defaultTier = parseTier(entry.defaultTier);
    const sprite = typeof entry.sprite === 'string' && entry.sprite.length > 0
      ? entry.sprite
      : (variants[defaultTier] ?? variants.q ?? variants.chibi ?? variants.adult ?? '');
    if (!sprite) continue;

    const entrySheetCellPx = typeof entry.sheetCellPx === 'number' && Number.isFinite(entry.sheetCellPx)
      ? Math.max(16, Math.round(entry.sheetCellPx))
      : manifestSheetCellPx;

    characters.push({
      id: entry.id,
      name: typeof entry.name === 'string' && entry.name.length > 0 ? entry.name : entry.id,
      sprite,
      portrait: typeof entry.portrait === 'string' ? entry.portrait : '',
      portraits,
      defaultTier,
      variants,
      sheets,
      sheetGrid,
      sheetCellPx: entrySheetCellPx,
      sizePx: Math.max(16, Math.round(finiteNum(entry.sizePx, spriteSizePx))),
      pixelArt: entry.pixelArt !== false,
      visualOffsetX: finiteNum(entry.visualOffsetX, 0),
      visualOffsetY: finiteNum(entry.visualOffsetY, 0),
      breathScaleAmp: finiteNum(entry.breathScaleAmp, 0.025),
      breathFreqRad: finiteNum(entry.breathFreqRad, 4.4),
      afterimageHex: Math.round(finiteNum(entry.afterimageHex, 0x5fd2ff)) & 0xffffff,
      afterimageAlpha: Math.max(0, Math.min(2, finiteNum(entry.afterimageAlpha, 1.0))),
      magicCircleRadius: Math.max(24, finiteNum(entry.magicCircleRadius, 76)),
      magicCircleCoreHex: Math.round(finiteNum(entry.magicCircleCoreHex, 0xe0f7ff)) & 0xffffff,
      magicCircleRimHex: Math.round(finiteNum(entry.magicCircleRimHex, 0x4ec0ff)) & 0xffffff,
    });
  }

  if (characters.length === 0) return null;

  const portraitCount = Math.max(
    0,
    Math.round(finiteNum(raw.portraitCount, characters.filter((c) => c.portrait.length > 0).length)),
  );

  return {
    schemaVersion: 3,
    spriteSizePx,
    sheetCellPx: manifestSheetCellPx,
    tiers,
    portraitCount,
    characters,
  };
}

export function findRosterCharacter(
  roster: PixelRosterManifest,
  id: string | null | undefined,
): PixelRosterCharacter | null {
  if (!id) return null;
  return roster.characters.find((c) => c.id === id) ?? null;
}

export function resolveCharacterSpriteUrl(
  character: PixelRosterCharacter,
  tier: PixelRosterTier,
): string {
  return character.variants[tier]
    ?? character.variants[character.defaultTier]
    ?? character.variants.q
    ?? character.variants.chibi
    ?? character.variants.adult
    ?? character.sprite;
}

export function resolveCharacterPortraitUrl(
  character: PixelRosterCharacter,
  tier: PixelRosterTier,
): string {
  return character.portraits?.[tier]
    ?? character.portrait
    ?? character.portraits?.adult
    ?? character.portraits?.chibi
    ?? character.portraits?.q
    ?? '';
}

export interface ResolvedRuntimeSprite {
  readonly url: string;
  readonly sheetCols: number;
  readonly sheetRows: number;
  readonly sheetPadScale: number;
  readonly animated: boolean;
}

/**
 * Resolves the best runtime texture for a character + tier:
 * uses the animated 4x2 sprite sheet when available, otherwise seamlessly falls back to the static 80px sprite.
 */
export function resolveCharacterRuntimeSprite(
  character: PixelRosterCharacter,
  tier: PixelRosterTier,
): ResolvedRuntimeSprite {
  const sheetUrl = character.sheets?.[tier];
  if (sheetUrl && sheetUrl.length > 0) {
    const cellPx = character.sheetCellPx ?? character.sizePx;
    const sheetPadScale = character.sizePx > 0 ? cellPx / character.sizePx : 1.0;
    return {
      url: sheetUrl,
      sheetCols: character.sheetGrid?.[0] ?? 4,
      sheetRows: character.sheetGrid?.[1] ?? 2,
      sheetPadScale,
      animated: true,
    };
  }
  return {
    url: resolveCharacterSpriteUrl(character, tier),
    sheetCols: 1,
    sheetRows: 1,
    sheetPadScale: 1.0,
    animated: false,
  };
}

export function characterToBaseMetrics(
  character: PixelRosterCharacter,
  role: 'avatar' | 'major',
  tier?: PixelRosterTier,
): Partial<RigBaseMetrics> {
  const resolved = tier ? resolveCharacterRuntimeSprite(character, tier) : null;
  const sheetCols = resolved?.sheetCols ?? 1;
  const sheetRows = resolved?.sheetRows ?? 1;
  const sheetPadScale = resolved?.sheetPadScale ?? 1.0;
  if (role === 'major') {
    return {
      pixelArt: character.pixelArt,
      visualOffsetX: 0,
      visualOffsetY: 0,
      breathScaleAmp: 0.024,
      breathFreqRad: 3.6,
      afterimageHex: character.afterimageHex,
      afterimageAlpha: character.afterimageAlpha,
      magicCircleRadius: character.magicCircleRadius,
      magicCircleCoreHex: character.magicCircleCoreHex,
      magicCircleRimHex: character.magicCircleRimHex,
      sheetCols,
      sheetRows,
      sheetFps: 8,
      sheetPadScale,
    };
  }
  return {
    pixelArt: character.pixelArt,
    focusAlpha: 0.95,
    visualOffsetX: character.visualOffsetX,
    visualOffsetY: character.visualOffsetY,
    breathScaleAmp: character.breathScaleAmp,
    breathFreqRad: character.breathFreqRad,
    afterimageHex: character.afterimageHex,
    afterimageAlpha: character.afterimageAlpha,
    magicCircleRadius: character.magicCircleRadius,
    magicCircleCoreHex: character.magicCircleCoreHex,
    magicCircleRimHex: character.magicCircleRimHex,
    sheetCols,
    sheetRows,
    sheetFps: 8,
    sheetPadScale,
  };
}

/**
 * Deterministically picks which roster character presents a milestone major encounter.
 * - If `pinnedId` is provided (e.g. Sandbox Lab manual override), uses that character directly.
 * - Otherwise maps depth / encounter label (`50层`, `百层`, `150层`, `200层`, or `floor((depth-1)/50)`)
 *   through the curated 18-character rotation pool.
 */
export function pickEncounterCharacter(
  roster: PixelRosterManifest,
  encounterName: string,
  depth: number,
  pinnedId?: string | null,
): PixelRosterCharacter | null {
  if (roster.characters.length === 0) return null;

  const pinned = findRosterCharacter(roster, pinnedId);
  if (pinned) return pinned;

  let slotIndex = 0;
  if (encounterName.includes('200层') || encounterName.includes('终主')) {
    slotIndex = 3;
  } else if (encounterName.includes('150层') || encounterName.includes('霸主')) {
    slotIndex = 2;
  } else if (encounterName.includes('百层') || encounterName.includes('100层') || encounterName.includes('领主')) {
    slotIndex = 1;
  } else if (encounterName.includes('50层') || encounterName.includes('主宰')) {
    slotIndex = 0;
  } else if (depth >= 50) {
    slotIndex = Math.max(0, Math.floor(depth / 50) - 1);
  }

  // Beyond 200 (e.g., 250, 300...), cycle through the full 18-character roster by depth bucket
  if (depth >= 250) {
    slotIndex = Math.floor(depth / 50) - 1;
  }

  const targetId = DEFAULT_BOSS_ROTATION_IDS[slotIndex % DEFAULT_BOSS_ROTATION_IDS.length];
  return findRosterCharacter(roster, targetId)
    ?? roster.characters[slotIndex % roster.characters.length]
    ?? roster.characters[0]!;
}

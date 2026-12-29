import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  characterToBaseMetrics,
  findRosterCharacter,
  parsePixelRosterManifest,
  pickEncounterCharacter,
  PIXEL_ROSTER_TIERS,
  resolveCharacterRuntimeSprite,
  resolveCharacterSpriteUrl,
} from '../src/pixel-roster';

const PUBLIC_ROOT = path.resolve(__dirname, '../../../apps/web/public');
const ROSTER_PATH = path.join(PUBLIC_ROOT, 'assets/sprites/pixel-roster.json');

function loadRealRoster() {
  const raw = JSON.parse(fs.readFileSync(ROSTER_PATH, 'utf8')) as unknown;
  const manifest = parsePixelRosterManifest(raw);
  expect(manifest).not.toBeNull();
  return manifest!;
}

describe('Pixel Roster manifest, appearance mapping, and Boss rotation', () => {
  it('parses production pixel-roster.json with all 18 characters × 3 tiers and 18 portraits on disk', () => {
    const roster = loadRealRoster();

    expect(roster.schemaVersion).toBe(3);
    expect(roster.spriteSizePx).toBe(80);
    expect(roster.characters).toHaveLength(18);
    expect(roster.portraitCount).toBe(18);

    const seen = new Set<string>();
    for (const ch of roster.characters) {
      expect(seen.has(ch.id)).toBe(false);
      seen.add(ch.id);
      expect(ch.pixelArt).toBe(true);
      expect(ch.portrait).toMatch(/^\/assets\/portraits\/roster\/[a-z]+\.webp$/);
      expect(fs.existsSync(path.join(PUBLIC_ROOT, ch.portrait.slice(1)))).toBe(true);

      for (const tier of PIXEL_ROSTER_TIERS) {
        const url = resolveCharacterSpriteUrl(ch, tier);
        expect(url).toContain(`/${tier}/${ch.id}_${tier}.png`);
        expect(fs.existsSync(path.join(PUBLIC_ROOT, url.slice(1)))).toBe(true);
      }
    }
  });

  it('rejects malformed roster manifests gracefully by returning null', () => {
    expect(parsePixelRosterManifest(null)).toBeNull();
    expect(parsePixelRosterManifest({})).toBeNull();
    expect(parsePixelRosterManifest({ schemaVersion: 2, characters: [] })).toBeNull();
    expect(parsePixelRosterManifest({ schemaVersion: 3, characters: [] })).toBeNull();
  });

  it('maps character visual metrics cleanly for avatar (dual-anchor) vs major boss (centered)', () => {
    const roster = loadRealRoster();
    const deepseek = findRosterCharacter(roster, 'deepseek')!;
    expect(deepseek).not.toBeNull();

    const avatarMetrics = characterToBaseMetrics(deepseek, 'avatar');
    expect(avatarMetrics.pixelArt).toBe(true);
    expect(avatarMetrics.visualOffsetX).toBeCloseTo(0, 4);
    expect(avatarMetrics.visualOffsetY).toBeCloseTo(0, 4);
    expect(avatarMetrics.afterimageHex).toBe(deepseek.afterimageHex);
    expect(avatarMetrics.magicCircleRimHex).toBe(deepseek.magicCircleRimHex);

    const bossMetrics = characterToBaseMetrics(deepseek, 'major', 'q');
    expect(bossMetrics.pixelArt).toBe(true);
    expect(bossMetrics.visualOffsetX).toBe(0);
    expect(bossMetrics.visualOffsetY).toBe(0);
    expect(bossMetrics.afterimageHex).toBe(deepseek.afterimageHex);
    expect(bossMetrics.magicCircleRimHex).toBe(deepseek.magicCircleRimHex);

    // All 18 characters × 3 tiers resolve to their 4x2 torso-anchored padded animated sheets on disk
    expect(roster.sheetCellPx).toBe(96);
    for (const ch of roster.characters) {
      for (const tier of PIXEL_ROSTER_TIERS) {
        const runtime = resolveCharacterRuntimeSprite(ch, tier);
        expect(runtime.animated).toBe(true);
        expect(runtime.sheetCols).toBe(4);
        expect(runtime.sheetRows).toBe(2);
        expect(runtime.sheetPadScale).toBeCloseTo(96 / 80, 4);
        expect(fs.existsSync(path.join(PUBLIC_ROOT, runtime.url.slice(1)))).toBe(true);
      }
    }

    // Characters without sheets seamlessly fall back to static 1x1 sprite
    const staticOnly = { ...deepseek, sheets: undefined };
    const fallbackRuntime = resolveCharacterRuntimeSprite(staticOnly, 'adult');
    expect(fallbackRuntime.animated).toBe(false);
    expect(fallbackRuntime.sheetCols).toBe(1);
    expect(fallbackRuntime.sheetRows).toBe(1);
    expect(fallbackRuntime.sheetPadScale).toBe(1.0);
  });

  it('rotates milestone Boss characters deterministically across 50/100/150/200/250+ and honors pins', () => {
    const roster = loadRealRoster();

    const b50 = pickEncounterCharacter(roster, '50层主宰 · 棱镜炽天使', 50);
    const b100 = pickEncounterCharacter(roster, '百层领主 · 幻月万华主', 100);
    const b150 = pickEncounterCharacter(roster, '150层霸主 · 星穹时律主', 150);
    const b200 = pickEncounterCharacter(roster, '200层终主 · 混沌星渊主', 200);
    const b250 = pickEncounterCharacter(roster, '50层主宰 · 棱镜炽天使', 250);

    expect(b50?.id).toBe('gpt');
    expect(b100?.id).toBe('claude');
    expect(b150?.id).toBe('grok');
    expect(b200?.id).toBe('gemini');
    expect(b250?.id).toBe('kimi');

    // Manual sandbox pin overrides automatic milestone rotation
    const pinned = pickEncounterCharacter(roster, '150层霸主 · 星穹时律主', 150, 'doubao');
    expect(pinned?.id).toBe('doubao');
  });
});

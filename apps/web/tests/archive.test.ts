import { describe, expect, it } from 'vitest';
import {
  createDefaultArchive,
  hasClearedMainTouhouRecord,
  parseArchiveJson,
  recordTouhouProgress,
} from '../src/archive';

describe('Touhou Archive Manual vs AI Record Separation', () => {
  it('migrates legacy v1 archives safely into manual records with clean AI defaults', () => {
    const legacy = JSON.stringify({
      touhouRecords: {
        easy: { hiScore: 123456, cleared: true, oneCC: true },
        normal: { hiScore: 654321, cleared: true, oneCC: false },
      },
      spellsSeen: ['spell.s1_1'],
      spellsCaptured: ['spell.s1_1'],
    });
    const parsed = parseArchiveJson(legacy);
    expect(parsed.touhouRecords.easy).toEqual({
      hiScore: 123456,
      cleared: true,
      oneCC: true,
      aiHiScore: 0,
      aiCleared: false,
      aiOneCC: false,
    });
    expect(parsed.touhouRecords.normal.cleared).toBe(true);
    expect(parsed.touhouRecords.normal.aiCleared).toBe(false);
    expect(parsed.touhouExtraRecord.cleared).toBe(false);
    expect(parsed.touhouExtraRecord.aiCleared).toBe(false);
    expect(parsed.spellsCaptured).toEqual(['spell.s1_1']);
    expect(parsed.aiSpellsCaptured).toEqual([]);
  });

  it('keeps AI clear, 1CC, hiScore, and spell captures strictly separated from manual records', () => {
    const archive = createDefaultArchive();

    // 1. AI Lunatic 1CC run must NOT touch manual cleared/oneCC/hiScore/spellsCaptured
    const aiRes = recordTouhouProgress(archive, {
      difficulty: 'lunatic',
      isExtra: false,
      score: 9_876_543,
      stagePhase: 'victory',
      continued: false,
      usedAi: true,
      seenSpells: ['spell.s1_1', 'spell.s6_final'],
      capturedSpells: ['spell.s1_1', 'spell.s6_final'],
    });
    expect(aiRes.dirty).toBe(true);
    expect(aiRes.newlyUnlockedMainClear).toBe(true);
    expect(hasClearedMainTouhouRecord(archive)).toBe(true);

    const lun = archive.touhouRecords.lunatic;
    expect(lun.aiHiScore).toBe(9_876_543);
    expect(lun.aiCleared).toBe(true);
    expect(lun.aiOneCC).toBe(true);
    expect(lun.hiScore).toBe(0);
    expect(lun.cleared).toBe(false);
    expect(lun.oneCC).toBe(false);
    expect(archive.spellsCaptured).toEqual([]);
    expect(archive.aiSpellsCaptured).toEqual(['spell.s1_1', 'spell.s6_final']);

    // 2. Subsequent manual clear updates ONLY manual fields without overwriting AI records
    const manualRes = recordTouhouProgress(archive, {
      difficulty: 'lunatic',
      isExtra: false,
      score: 4_500_000,
      stagePhase: 'victory',
      continued: true,
      usedAi: false,
      seenSpells: ['spell.s1_1'],
      capturedSpells: ['spell.s1_1'],
    });
    expect(manualRes.dirty).toBe(true);
    expect(lun.hiScore).toBe(4_500_000);
    expect(lun.cleared).toBe(true);
    expect(lun.oneCC).toBe(false);
    expect(lun.aiHiScore).toBe(9_876_543);
    expect(lun.aiOneCC).toBe(true);
    expect(archive.spellsCaptured).toEqual(['spell.s1_1']);
    expect(archive.aiSpellsCaptured).toEqual(['spell.s1_1', 'spell.s6_final']);
  });

  it('tracks Extra 7 clears independently from main 6-stage difficulty records', () => {
    const archive = createDefaultArchive();
    const res = recordTouhouProgress(archive, {
      difficulty: 'lunatic',
      isExtra: true,
      score: 5_120_000,
      stagePhase: 'victory',
      continued: false,
      usedAi: true,
      seenSpells: ['spell.ex_5'],
      capturedSpells: ['spell.ex_5'],
    });
    expect(res.dirty).toBe(true);
    expect(res.newlyUnlockedMainClear).toBe(false);
    expect(archive.touhouExtraRecord.aiCleared).toBe(true);
    expect(archive.touhouExtraRecord.aiOneCC).toBe(true);
    expect(archive.touhouExtraRecord.aiHiScore).toBe(5_120_000);
    expect(archive.touhouExtraRecord.cleared).toBe(false);
    expect(archive.touhouRecords.lunatic.aiCleared).toBe(false);
  });
});

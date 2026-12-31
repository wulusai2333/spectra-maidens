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

  it('caps manual Touhou clears at Top-10, keeps single AI best, and caps Incremental clears at Top-10', async () => {
    const {
      recordTouhouClearEntry,
      recordIncrementalClearEntry,
      exportTransferCode,
      importTransferCode,
      RunSaveManager,
      TOUHOU_BADGE_1CC,
      SAVE_STORAGE_KEY,
    } = await import('../src/archive');
    const archive = createDefaultArchive();

    for (let i = 1; i <= 12; i++) {
      recordTouhouClearEntry(
        archive,
        {
          score: i * 100_000,
          char: 'deepseek',
          diff: 'N',
          stage: 'ALL',
          flags: TOUHOU_BADGE_1CC,
          cont: 0,
          spell: [18, 18],
          graze: 300,
          lives: 2,
          bombs: 1,
          ts: 1_700_000_000 + i,
        },
        false,
      );
    }
    expect(archive.touhouManualTop.length).toBe(10);
    expect(archive.touhouManualTop[0]!.score).toBe(1_200_000);
    expect(archive.touhouManualTop[9]!.score).toBe(300_000);

    recordTouhouClearEntry(
      archive,
      {
        score: 2_000_000,
        char: 'gemini',
        diff: 'L',
        stage: 'ALL',
        flags: TOUHOU_BADGE_1CC,
        cont: 0,
        spell: [18, 18],
        graze: 500,
        lives: 3,
        bombs: 2,
        ts: 1_700_000_100,
      },
      true,
    );
    recordTouhouClearEntry(
      archive,
      {
        score: 1_500_000,
        char: 'gemini',
        diff: 'L',
        stage: 'ALL',
        flags: 0,
        cont: 1,
        spell: [12, 18],
        graze: 400,
        lives: 1,
        bombs: 0,
        ts: 1_700_000_101,
      },
      true,
    );
    expect(archive.touhouAiBest?.score).toBe(2_000_000);

    for (let i = 1; i <= 12; i++) {
      recordIncrementalClearEntry(archive, {
        depth: i * 50,
        char: 'deepseek',
        gp: [1.5, i],
        mvpW: ['weapon.prism_ray'],
        asc: 2,
        evo: 8,
        kills: i * 1000,
        graze: 200,
        dur: 600,
        auto: 0,
        ts: 1_700_000_200 + i,
      });
    }
    expect(archive.incrementalTop.length).toBe(10);
    expect(archive.incrementalTop[0]!.depth).toBe(600);

    // Checksummed transfer code round-trip + tamper detection
    const code = exportTransferCode(null, archive);
    expect(code.startsWith('SM1.')).toBe(true);
    const okRes = importTransferCode(code);
    expect(okRes.ok).toBe(true);
    expect(okRes.archive?.touhouManualTop.length).toBe(10);
    expect(okRes.archive?.touhouAiBest?.score).toBe(2_000_000);
    const badRes = importTransferCode(`${code}X`);
    expect(badRes.ok).toBe(false);
    expect(badRes.error).toBe('checksum_mismatch');

    // Multi-tab overwrite guard prevents an older tab from clobbering a newer tab's save
    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    };
    const tabA = new RunSaveManager();
    const tabB = new RunSaveManager();
    const fakeSave = { version: 1, depth: 50 } as unknown as import('@danmaku/engine').GameSaveState;
    expect(tabA.saveRun(fakeSave, { storage: fakeStorage }).ok).toBe(true);
    // Simulate Tab B having an older timestamp view and Tab A saving again later
    const rawEnv = JSON.parse(mem.get(SAVE_STORAGE_KEY)!);
    rawEnv.savedAt += 5000;
    mem.set(SAVE_STORAGE_KEY, JSON.stringify(rawEnv));
    const conflict = tabB.saveRun({ version: 1, depth: 10 } as unknown as import('@danmaku/engine').GameSaveState, { storage: fakeStorage });
    expect(conflict.ok).toBe(false);
    expect(conflict.reason).toBe('tab_conflict');
  });

  it('preserves backup slots against corrupt primary data, migrates legacy bare saves, and restores cleanly', async () => {
    const {
      ARCHIVE_STORAGE_KEY,
      ARCHIVE_BACKUP_KEY,
      SAVE_STORAGE_KEY,
      SAVE_BACKUP_KEY,
      loadArchive,
      saveArchive,
      RunSaveManager,
      exportTransferCode,
      importTransferCode,
    } = await import('../src/archive');

    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    };

    // 1. Archive fallback from corrupt primary + never overwrite good backup with corrupt primary
    const goodArchive = createDefaultArchive();
    goodArchive.touhouRecords.normal.hiScore = 888_888;
    goodArchive.touhouRecords.normal.cleared = true;
    mem.set(ARCHIVE_BACKUP_KEY, JSON.stringify(goodArchive));
    mem.set(ARCHIVE_STORAGE_KEY, '{corrupted_json');

    const loaded = loadArchive(fakeStorage);
    expect(loaded.touhouRecords.normal.hiScore).toBe(888_888);

    const nextArchive = createDefaultArchive();
    nextArchive.touhouRecords.hard.hiScore = 999_999;
    expect(saveArchive(nextArchive, fakeStorage)).toBe(true);
    // Backup must still be the good archive, NOT '{corrupted_json'
    expect(JSON.parse(mem.get(ARCHIVE_BACKUP_KEY)!).touhouRecords.normal.hiScore).toBe(888_888);

    // 2. Legacy bare GameSaveState migration + backup protection + restoreBackup
    const legacySave = { version: 1, depth: 75, level: 22, savedAtMs: 1_700_000_000_000 } as unknown as import('@danmaku/engine').GameSaveState;
    mem.set(SAVE_STORAGE_KEY, JSON.stringify(legacySave));
    const mgr = new RunSaveManager();
    const migrated = mgr.loadRun(fakeStorage);
    expect(migrated?.depth).toBe(75);

    const newerSave = { version: 1, depth: 100, level: 30 } as unknown as import('@danmaku/engine').GameSaveState;
    expect(mgr.saveRun(newerSave, { updateBackup: true, storage: fakeStorage }).ok).toBe(true);
    expect(mem.has(SAVE_BACKUP_KEY)).toBe(true);

    // Corrupt primary save should not clobber valid SAVE_BACKUP_KEY on subsequent save
    mem.set(SAVE_STORAGE_KEY, '{broken');
    const latestSave = { version: 1, depth: 120, level: 35 } as unknown as import('@danmaku/engine').GameSaveState;
    expect(mgr.saveRun(latestSave, { updateBackup: true, storage: fakeStorage }).ok).toBe(true);
    expect(JSON.parse(mem.get(SAVE_BACKUP_KEY)!).depth).toBe(75);

    const restored = mgr.restoreBackup(fakeStorage);
    expect(restored.run?.depth).toBe(75);
    expect(restored.archive.touhouRecords.normal.hiScore).toBe(888_888);

    // 3. Transfer code round-trip with run payload & malformed code rejection
    const fullCode = exportTransferCode(latestSave, goodArchive);
    const fullRes = importTransferCode(fullCode);
    expect(fullRes.ok).toBe(true);
    expect(fullRes.run?.depth).toBe(120);
    expect(fullRes.archive?.touhouRecords.normal.hiScore).toBe(888_888);
    expect(importTransferCode('BAD.CODE').error).toBe('invalid_format');
  });

  it('[P1-05/P1-08/P1-09] rejects corrupt run payloads, protects valid backups against {}/[] primary & quota errors, and reports storage failures', async () => {
    const {
      ARCHIVE_STORAGE_KEY,
      ARCHIVE_BACKUP_KEY,
      SAVE_STORAGE_KEY,
      SAVE_BACKUP_KEY,
      loadArchive,
      saveArchive,
      saveArchiveWithResult,
      migrateRunSave,
      RunSaveManager,
      exportTransferCode,
      importTransferCode,
    } = await import('../src/archive');

    // 1. P1-05: migrateRunSave & importTransferCode reject weapons:[null] and non-array weapons; loadRun falls back to backup
    expect(migrateRunSave({ version: 1, depth: 10, weapons: [null] })).toBeNull();
    expect(migrateRunSave({ version: 1, depth: 10, weapons: 'bad' })).toBeNull();
    const corruptTransfer = exportTransferCode(
      { version: 1, depth: 10, weapons: [null] } as unknown as import('@danmaku/engine').GameSaveState,
      createDefaultArchive(),
    );
    const corruptImport = importTransferCode(corruptTransfer);
    expect(corruptImport.ok).toBe(false);
    expect(corruptImport.error).toBe('invalid_payload');

    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    };
    mem.set(SAVE_STORAGE_KEY, JSON.stringify({ version: 1, depth: 99, weapons: [null] }));
    mem.set(SAVE_BACKUP_KEY, JSON.stringify({ version: 1, depth: 44, level: 12 }));
    const mgr = new RunSaveManager();
    expect(mgr.loadRun(fakeStorage)?.depth).toBe(44);

    // 2. P1-09 + Legacy v1.0/v1.1 (7141dc7) upgrade compatibility:
    // Complete v1.0 and v1.1 archives MUST load cleanly without losing progress!
    const { isValidArchiveObject } = await import('../src/archive');
    const v11LegacyArchive = {
      touhouRecords: {
        easy: { hiScore: 123_456, cleared: true, oneCC: true, aiHiScore: 0, aiCleared: false, aiOneCC: false },
        normal: { hiScore: 654_321, cleared: true, oneCC: false, aiHiScore: 999_000, aiCleared: true, aiOneCC: true },
        hard: { hiScore: 0, cleared: false, oneCC: false, aiHiScore: 0, aiCleared: false, aiOneCC: false },
        lunatic: { hiScore: 0, cleared: false, oneCC: false, aiHiScore: 0, aiCleared: false, aiOneCC: false },
      },
      touhouExtraRecord: { hiScore: 777_000, cleared: true, oneCC: true, aiHiScore: 0, aiCleared: false, aiOneCC: false },
      spellsSeen: ['spell.s1_1', 'spell.ex_5'],
      spellsCaptured: ['spell.s1_1'],
      aiSpellsCaptured: ['spell.ex_5'],
    };
    expect(isValidArchiveObject(v11LegacyArchive)).toBe(true);
    mem.clear();
    mem.set(ARCHIVE_STORAGE_KEY, JSON.stringify(v11LegacyArchive));
    const loadedV11 = loadArchive(fakeStorage);
    expect(loadedV11.touhouRecords.easy.hiScore).toBe(123_456);
    expect(loadedV11.touhouRecords.normal.aiHiScore).toBe(999_000);
    expect(loadedV11.touhouExtraRecord.cleared).toBe(true);
    expect(loadedV11.spellsCaptured).toEqual(['spell.s1_1']);
    expect(loadedV11.aiSpellsCaptured).toEqual(['spell.ex_5']);
    expect(loadedV11.touhouManualTop).toEqual([]);
    expect(loadedV11.touhouAiBest).toBeNull();
    expect(loadedV11.incrementalTop).toEqual([]);

    const v10LegacyArchive = {
      touhouRecords: v11LegacyArchive.touhouRecords,
      spellsSeen: ['spell.s1_1'],
      spellsCaptured: ['spell.s1_1'],
    };
    expect(isValidArchiveObject(v10LegacyArchive)).toBe(true);
    mem.set(ARCHIVE_STORAGE_KEY, JSON.stringify(v10LegacyArchive));
    expect(loadArchive(fakeStorage).touhouRecords.easy.hiScore).toBe(123_456);

    // Empty {}/[] OR truncated partial-field primary archives must fall back to backup AND never clobber valid backup
    const realBackup = createDefaultArchive();
    realBackup.touhouRecords.lunatic.hiScore = 7_777_777;
    realBackup.touhouRecords.lunatic.cleared = true;
    realBackup.spellsCaptured.push('spell.s6_final');
    const realBackupJson = JSON.stringify(realBackup);

    const truncatedPrimaries = [
      '{}',
      '[]',
      '{"spellsSeen":[]}',
      '{"touhouRecords":{}}',
      '{"touhouRecords":{"easy":[]}}',
      '{"touhouRecords":{"easy":{"hiScore":0,"cleared":false,"oneCC":false}}}',
      JSON.stringify({
        touhouRecords: realBackup.touhouRecords,
        spellsSeen: [],
        spellsCaptured: [],
        touhouExtraRecord: {},
      }),
      JSON.stringify({
        ...v11LegacyArchive,
        touhouManualTop: [], // partial v1.2 missing touhouAiBest & incrementalTop
      }),
    ];

    for (const badPrimary of truncatedPrimaries) {
      mem.set(ARCHIVE_BACKUP_KEY, realBackupJson);
      mem.set(ARCHIVE_STORAGE_KEY, badPrimary);

      const loaded = loadArchive(fakeStorage);
      expect(loaded.touhouRecords.lunatic.hiScore, `primary=${badPrimary}`).toBe(7_777_777);
      expect(loaded.spellsCaptured, `primary=${badPrimary}`).toContain('spell.s6_final');

      // Saving a new archive while primary is invalid/truncated must NOT overwrite ARCHIVE_BACKUP_KEY
      const nextStore = createDefaultArchive();
      nextStore.touhouRecords.easy.hiScore = 123_456;
      const saveRes = saveArchiveWithResult(nextStore, fakeStorage);
      expect(saveRes.ok).toBe(true);
      expect(saveRes.backupUpdated).toBe(false);
      expect(mem.get(ARCHIVE_BACKUP_KEY)).toBe(realBackupJson);
    }

    // 3. P1-08: Null storage & QuotaExceededError must fail explicitly without touching valid backups
    expect(mgr.saveRun({ version: 1, depth: 50 } as unknown as import('@danmaku/engine').GameSaveState, { storage: null })).toEqual({
      ok: false,
      reason: 'storage_unavailable',
      backupUpdated: false,
    });
    expect(saveArchiveWithResult(createDefaultArchive(), null)).toEqual({
      ok: false,
      reason: 'storage_unavailable',
      backupUpdated: false,
    });

    const quotaStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: () => {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    };
    mem.set(ARCHIVE_BACKUP_KEY, realBackupJson);
    mem.set(ARCHIVE_STORAGE_KEY, realBackupJson);
    const quotaArchRes = saveArchiveWithResult(createDefaultArchive(), quotaStorage);
    expect(quotaArchRes).toEqual({ ok: false, reason: 'quota_exceeded', backupUpdated: false });
    expect(saveArchive(createDefaultArchive(), quotaStorage)).toBe(false);
    expect(mem.get(ARCHIVE_BACKUP_KEY)).toBe(realBackupJson);

    const quotaRunRes = mgr.saveRun(
      { version: 1, depth: 80 } as unknown as import('@danmaku/engine').GameSaveState,
      { updateBackup: true, forceOverwrite: true, storage: quotaStorage },
    );
    expect(quotaRunRes).toEqual({ ok: false, reason: 'quota_exceeded', backupUpdated: false });

    // 4. P1-08 Atomic transfer import: if archive slot fails after run slot succeeds, BOTH storage AND memory roll back!
    const { applyAtomicTransferImport } = await import('../src/archive');
    const atomicMem = new Map<string, string>();
    const initialRunJson = JSON.stringify({
      v: 1,
      tabId: 'init',
      savedAt: 1000,
      data: { version: 1, depth: 25, level: 8 },
    });
    const initialArch = createDefaultArchive();
    initialArch.touhouRecords.normal.hiScore = 500_000;
    const initialArchJson = JSON.stringify(initialArch);
    atomicMem.set(SAVE_STORAGE_KEY, initialRunJson);
    atomicMem.set(ARCHIVE_STORAGE_KEY, initialArchJson);

    let failArchiveWrite = true;
    const partialFailStorage = {
      getItem: (k: string) => atomicMem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failArchiveWrite && k === ARCHIVE_STORAGE_KEY) {
          const err = new Error('Quota exceeded on archive');
          err.name = 'QuotaExceededError';
          throw err;
        }
        atomicMem.set(k, v);
      },
      removeItem: (k: string) => {
        atomicMem.delete(k);
      },
    };

    const incomingArch = createDefaultArchive();
    incomingArch.touhouRecords.lunatic.hiScore = 9_999_999;
    const liveArchive = parseArchiveJson(initialArchJson);
    let worldAppliedDepth = 25;

    const failedAtomic = applyAtomicTransferImport({
      run: { version: 1, depth: 120, level: 40 } as unknown as import('@danmaku/engine').GameSaveState,
      archive: incomingArch,
      runSaveMgr: new RunSaveManager(),
      targetArchive: liveArchive,
      applyRunToWorld: (r) => {
        worldAppliedDepth = r.depth;
        return true;
      },
      storage: partialFailStorage,
    });
    expect(failedAtomic.ok).toBe(false);
    expect(failedAtomic.reason).toBe('quota_exceeded');
    expect(failedAtomic.rolledBack).toBe(true);
    expect(failedAtomic.storageMayBeDirty).toBe(false);
    // Storage AND in-memory state must be 100% rolled back to pre-import state!
    expect(atomicMem.get(SAVE_STORAGE_KEY)).toBe(initialRunJson);
    expect(atomicMem.has(SAVE_BACKUP_KEY)).toBe(false);
    expect(atomicMem.get(ARCHIVE_STORAGE_KEY)).toBe(initialArchJson);
    expect(liveArchive.touhouRecords.normal.hiScore).toBe(500_000);
    expect(liveArchive.touhouRecords.lunatic.hiScore).toBe(0);
    expect(worldAppliedDepth).toBe(25);

    // If rollback ITSELF fails after run write succeeded and archive write failed, report rolledBack=false & storageMayBeDirty=true!
    let runWriteCount = 0;
    const rollbackFailStorage = {
      getItem: (k: string) => atomicMem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === ARCHIVE_STORAGE_KEY) {
          const err = new Error('Quota exceeded on archive');
          err.name = 'QuotaExceededError';
          throw err;
        }
        if (k === SAVE_STORAGE_KEY) {
          runWriteCount++;
          if (runWriteCount >= 2) {
            const err = new Error('Quota exceeded on rollback');
            err.name = 'QuotaExceededError';
            throw err;
          }
        }
        atomicMem.set(k, v);
      },
      removeItem: () => {
        throw new Error('removeItem blocked');
      },
    };
    const dirtyRollbackRes = applyAtomicTransferImport({
      run: { version: 1, depth: 120, level: 40 } as unknown as import('@danmaku/engine').GameSaveState,
      archive: incomingArch,
      runSaveMgr: new RunSaveManager(),
      targetArchive: liveArchive,
      applyRunToWorld: (r) => {
        worldAppliedDepth = r.depth;
        return true;
      },
      storage: rollbackFailStorage,
    });
    expect(dirtyRollbackRes.ok).toBe(false);
    expect(dirtyRollbackRes.rolledBack).toBe(false);
    expect(dirtyRollbackRes.storageMayBeDirty).toBe(true);
    // In-memory state is STILL untouched!
    expect(liveArchive.touhouRecords.lunatic.hiScore).toBe(0);
    expect(worldAppliedDepth).toBe(25);

    // Reset atomicMem and verify clean success path
    atomicMem.set(SAVE_STORAGE_KEY, initialRunJson);
    atomicMem.delete(SAVE_BACKUP_KEY);
    atomicMem.set(ARCHIVE_STORAGE_KEY, initialArchJson);

    // When storage succeeds, both slots and in-memory state commit atomically
    failArchiveWrite = false;
    const okAtomic = applyAtomicTransferImport({
      run: { version: 1, depth: 120, level: 40 } as unknown as import('@danmaku/engine').GameSaveState,
      archive: incomingArch,
      runSaveMgr: new RunSaveManager(),
      targetArchive: liveArchive,
      applyRunToWorld: (r) => {
        worldAppliedDepth = r.depth;
        return true;
      },
      storage: partialFailStorage,
    });
    expect(okAtomic.ok).toBe(true);
    expect(okAtomic.runBackupUpdated).toBe(true);
    expect(okAtomic.archiveBackupUpdated).toBe(true);
    expect(worldAppliedDepth).toBe(120);
    expect(liveArchive.touhouRecords.lunatic.hiScore).toBe(9_999_999);
    expect(JSON.parse(atomicMem.get(SAVE_STORAGE_KEY)!).data.depth).toBe(120);
    expect(JSON.parse(atomicMem.get(ARCHIVE_STORAGE_KEY)!).touhouRecords.lunatic.hiScore).toBe(9_999_999);
  });
});

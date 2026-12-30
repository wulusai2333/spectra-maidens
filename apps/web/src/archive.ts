import type { TouhouDifficulty } from '@danmaku/engine';

export const ARCHIVE_STORAGE_KEY = 'prism-danmaku:archive:v1';

export const TOUHOU_DIFFICULTY_KEYS: readonly TouhouDifficulty[] = [
  'easy',
  'normal',
  'hard',
  'lunatic',
];

export interface TouhouDifficultyRecord {
  /** Pure manual run (AI spectator never enabled during run) */
  hiScore: number;
  cleared: boolean;
  oneCC: boolean;
  /** AI spectator run (AI spectator enabled at any point during run) */
  aiHiScore: number;
  aiCleared: boolean;
  aiOneCC: boolean;
}

export interface ArchiveStore {
  touhouRecords: Record<TouhouDifficulty, TouhouDifficultyRecord>;
  touhouExtraRecord: TouhouDifficultyRecord;
  spellsSeen: string[];
  /** Pure manual no-miss/no-bomb spell captures */
  spellsCaptured: string[];
  /** AI-assisted spell captures (kept separate from manual captures) */
  aiSpellsCaptured: string[];
}

export function createEmptyDifficultyRecord(): TouhouDifficultyRecord {
  return {
    hiScore: 0,
    cleared: false,
    oneCC: false,
    aiHiScore: 0,
    aiCleared: false,
    aiOneCC: false,
  };
}

export function createDefaultArchive(): ArchiveStore {
  return {
    touhouRecords: {
      easy: createEmptyDifficultyRecord(),
      normal: createEmptyDifficultyRecord(),
      hard: createEmptyDifficultyRecord(),
      lunatic: createEmptyDifficultyRecord(),
    },
    touhouExtraRecord: createEmptyDifficultyRecord(),
    spellsSeen: [],
    spellsCaptured: [],
    aiSpellsCaptured: [],
  };
}

function sanitizeDifficultyRecord(rec?: Partial<TouhouDifficultyRecord> | null): TouhouDifficultyRecord {
  if (!rec) return createEmptyDifficultyRecord();
  return {
    hiScore: Number.isFinite(rec.hiScore) ? Math.max(0, Math.floor(rec.hiScore!)) : 0,
    cleared: !!rec.cleared,
    oneCC: !!rec.oneCC,
    aiHiScore: Number.isFinite(rec.aiHiScore) ? Math.max(0, Math.floor(rec.aiHiScore!)) : 0,
    aiCleared: !!rec.aiCleared,
    aiOneCC: !!rec.aiOneCC,
  };
}

export function parseArchiveJson(raw: string | null): ArchiveStore {
  const def = createDefaultArchive();
  if (!raw) return def;
  try {
    const p = JSON.parse(raw) as Partial<ArchiveStore>;
    const out = createDefaultArchive();
    if (p.touhouRecords) {
      for (const d of TOUHOU_DIFFICULTY_KEYS) {
        out.touhouRecords[d] = sanitizeDifficultyRecord(p.touhouRecords[d]);
      }
    }
    if (p.touhouExtraRecord) {
      out.touhouExtraRecord = sanitizeDifficultyRecord(p.touhouExtraRecord);
    }
    if (Array.isArray(p.spellsSeen)) {
      out.spellsSeen = p.spellsSeen.filter((s): s is string => typeof s === 'string');
    }
    if (Array.isArray(p.spellsCaptured)) {
      out.spellsCaptured = p.spellsCaptured.filter((s): s is string => typeof s === 'string');
    }
    if (Array.isArray(p.aiSpellsCaptured)) {
      out.aiSpellsCaptured = p.aiSpellsCaptured.filter((s): s is string => typeof s === 'string');
    }
    return out;
  } catch {
    return def;
  }
}

export function loadArchive(storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null): ArchiveStore {
  if (!storage) return createDefaultArchive();
  try {
    return parseArchiveJson(storage.getItem(ARCHIVE_STORAGE_KEY));
  } catch {
    return createDefaultArchive();
  }
}

export function saveArchive(
  store: ArchiveStore,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage errors
  }
}

export function hasClearedMainTouhouRecord(archive: ArchiveStore): boolean {
  return TOUHOU_DIFFICULTY_KEYS.some(
    (d) => archive.touhouRecords[d].cleared || archive.touhouRecords[d].aiCleared,
  );
}

export function getTouhouRecordForRun(
  archive: ArchiveStore,
  difficulty: TouhouDifficulty,
  isExtra: boolean,
): TouhouDifficultyRecord {
  return isExtra ? archive.touhouExtraRecord : archive.touhouRecords[difficulty];
}

export interface TouhouProgressSyncInput {
  readonly difficulty: TouhouDifficulty;
  readonly isExtra: boolean;
  readonly score: number;
  readonly stagePhase: string;
  readonly continued: boolean;
  readonly usedAi: boolean;
  readonly seenSpells: readonly string[];
  readonly capturedSpells: readonly string[];
}

export interface TouhouProgressSyncResult {
  readonly dirty: boolean;
  readonly newlyUnlockedMainClear: boolean;
}

/**
 * Merges live Touhou run progress into the persistent archive while strictly
 * segregating pure-manual records from AI-spectator-assisted records.
 */
export function recordTouhouProgress(
  archive: ArchiveStore,
  input: TouhouProgressSyncInput,
): TouhouProgressSyncResult {
  let dirty = false;
  let newlyUnlockedMainClear = false;

  for (const s of input.seenSpells) {
    if (!archive.spellsSeen.includes(s)) {
      archive.spellsSeen.push(s);
      dirty = true;
    }
  }

  const targetCaptureList = input.usedAi ? archive.aiSpellsCaptured : archive.spellsCaptured;
  for (const s of input.capturedSpells) {
    if (!targetCaptureList.includes(s)) {
      targetCaptureList.push(s);
      dirty = true;
    }
  }

  const rec = getTouhouRecordForRun(archive, input.difficulty, input.isExtra);
  const safeScore = Number.isFinite(input.score) ? Math.max(0, Math.floor(input.score)) : 0;

  if (input.usedAi) {
    if (safeScore > rec.aiHiScore) {
      rec.aiHiScore = safeScore;
      dirty = true;
    }
    if (input.stagePhase === 'victory') {
      if (!rec.aiCleared) {
        rec.aiCleared = true;
        dirty = true;
        if (!input.isExtra) newlyUnlockedMainClear = true;
      }
      if (!input.continued && !rec.aiOneCC) {
        rec.aiOneCC = true;
        dirty = true;
      }
    }
  } else {
    if (safeScore > rec.hiScore) {
      rec.hiScore = safeScore;
      dirty = true;
    }
    if (input.stagePhase === 'victory') {
      if (!rec.cleared) {
        rec.cleared = true;
        dirty = true;
        if (!input.isExtra) newlyUnlockedMainClear = true;
      }
      if (!input.continued && !rec.oneCC) {
        rec.oneCC = true;
        dirty = true;
      }
    }
  }

  return { dirty, newlyUnlockedMainClear };
}

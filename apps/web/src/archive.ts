import {
  validateAndNormalizeSaveState,
  type GameSaveState,
  type TouhouDifficulty,
} from '@danmaku/engine';

export const ARCHIVE_STORAGE_KEY = 'prism-danmaku:archive:v1';
export const ARCHIVE_BACKUP_KEY = 'prism-danmaku:archive:v1:backup';
export const SAVE_STORAGE_KEY = 'prism-danmaku:save:v1';
export const SAVE_BACKUP_KEY = 'prism-danmaku:save:v1:backup';
export const INCREMENTAL_AUTO_SAVE_MS = 5 * 60 * 1000; // >= 5 minutes idle fallback
export const MAX_CLEAR_RECORDS = 10;

export const TOUHOU_BADGE_1CC = 1 << 0; // 0 continues clear
export const TOUHOU_BADGE_NM = 1 << 1;  // No Miss
export const TOUHOU_BADGE_NB = 1 << 2;  // No Bomb
export const TOUHOU_BADGE_FS = 1 << 3;  // Full Spell capture
export const TOUHOU_BADGE_EX = 1 << 4;  // Extra stage clear

export type TouhouDiffShort = 'E' | 'N' | 'H' | 'L' | 'EX';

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

/** Compact (~120B) Touhou clear record for the Top-10 manual board or single AI best slot. */
export interface TouhouClearRecord {
  readonly score: number;
  readonly char: string;
  readonly diff: TouhouDiffShort;
  readonly stage: number | 'ALL';
  readonly flags: number;
  readonly cont: number;
  readonly spell: readonly [captured: number, total: number];
  readonly graze: number;
  readonly lives: number;
  readonly bombs: number;
  readonly ts: number; // Unix seconds
}

/** Compact (~130B) Incremental clear/prestige record for the Top-10 build monument board. */
export interface IncrementalClearRecord {
  readonly depth: number;
  readonly char: string;
  readonly gp: readonly [m: number, e: number];
  readonly mvpW: readonly string[]; // Top 1-2 weapon short IDs
  readonly asc: number;
  readonly evo: number;
  readonly kills: number;
  readonly graze: number;
  readonly dur: number; // Run duration in seconds
  readonly auto: 0 | 1; // 1 = AI autopilot enabled, 0 = manual
  readonly ts: number;  // Unix seconds
}

export interface ArchiveStore {
  touhouRecords: Record<TouhouDifficulty, TouhouDifficultyRecord>;
  touhouExtraRecord: TouhouDifficultyRecord;
  spellsSeen: string[];
  /** Pure manual no-miss/no-bomb spell captures */
  spellsCaptured: string[];
  /** AI-assisted spell captures (kept separate from manual captures) */
  aiSpellsCaptured: string[];
  /** Top-10 pure-manual Touhou clear leaderboard */
  touhouManualTop: TouhouClearRecord[];
  /** Single highest-score AI spectator Touhou record */
  touhouAiBest: TouhouClearRecord | null;
  /** Top-10 Incremental prestige / milestone clear records */
  incrementalTop: IncrementalClearRecord[];
}

export interface StoredRunEnvelope {
  readonly v: 1;
  readonly tabId: string;
  readonly savedAt: number; // Unix ms
  readonly data: GameSaveState;
}

export interface RunSaveResult {
  readonly ok: boolean;
  readonly reason?: 'tab_conflict' | 'storage_unavailable' | 'quota_exceeded' | 'storage_error';
  readonly backupUpdated?: boolean;
}

export interface ArchiveSaveResult {
  readonly ok: boolean;
  readonly reason?: 'storage_unavailable' | 'quota_exceeded' | 'storage_error';
  readonly backupUpdated?: boolean;
}

export interface TransferImportResult {
  readonly ok: boolean;
  readonly error?: 'invalid_format' | 'checksum_mismatch' | 'invalid_payload';
  readonly run?: GameSaveState | null;
  readonly archive?: ArchiveStore;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function requestPersistentStorage(): void {
  try {
    if (typeof navigator !== 'undefined') {
      void navigator.storage?.persist?.();
    }
  } catch {
    // Ignore unsupported browsers / restricted contexts
  }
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
    touhouManualTop: [],
    touhouAiBest: null,
    incrementalTop: [],
  };
}

function clampInt(val: unknown, min: number, max: number, fallback = min): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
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

export function toTouhouDiffShort(diff: TouhouDifficulty, isExtra: boolean): TouhouDiffShort {
  if (isExtra) return 'EX';
  switch (diff) {
    case 'easy': return 'E';
    case 'hard': return 'H';
    case 'lunatic': return 'L';
    default: return 'N';
  }
}

function sanitizeTouhouClearRecord(raw: unknown): TouhouClearRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const score = clampInt(r.score, 0, Number.MAX_SAFE_INTEGER, -1);
  const char = typeof r.char === 'string' && r.char.length > 0 ? r.char.slice(0, 32) : '';
  if (score < 0 || !char) return null;
  const diffRaw = r.diff;
  const diff: TouhouDiffShort =
    diffRaw === 'E' || diffRaw === 'N' || diffRaw === 'H' || diffRaw === 'L' || diffRaw === 'EX'
      ? diffRaw
      : 'N';
  const stage: number | 'ALL' = r.stage === 'ALL' ? 'ALL' : clampInt(r.stage, 1, 7, 1);
  const spRaw = Array.isArray(r.spell) ? r.spell : [0, 0];
  const cap = clampInt(spRaw[0], 0, 999, 0);
  const tot = Math.max(cap, clampInt(spRaw[1], 0, 999, cap));
  return {
    score,
    char,
    diff,
    stage,
    flags: clampInt(r.flags, 0, 0xffff, 0),
    cont: clampInt(r.cont, 0, 999, 0),
    spell: [cap, tot],
    graze: clampInt(r.graze, 0, Number.MAX_SAFE_INTEGER, 0),
    lives: clampInt(r.lives, 0, 99, 0),
    bombs: clampInt(r.bombs, 0, 99, 0),
    ts: clampInt(r.ts, 0, 9_999_999_999, Math.floor(Date.now() / 1000)),
  };
}

function sanitizeIncrementalClearRecord(raw: unknown): IncrementalClearRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const depth = clampInt(r.depth, 1, 1_000_000, 0);
  const char = typeof r.char === 'string' && r.char.length > 0 ? r.char.slice(0, 32) : '';
  if (depth < 1 || !char) return null;
  const gpRaw = Array.isArray(r.gp) ? r.gp : [0, 0];
  const gpM = Number.isFinite(Number(gpRaw[0])) ? Math.max(0, Number(gpRaw[0])) : 0;
  const gpE = clampInt(gpRaw[1], -999_999, 999_999, 0);
  const mvpW = Array.isArray(r.mvpW)
    ? r.mvpW
        .filter((x): x is string => typeof x === 'string' && x.length > 0)
        .slice(0, 2)
        .map((x) => x.slice(0, 48))
    : [];
  return {
    depth,
    char,
    gp: [gpM, gpE],
    mvpW,
    asc: clampInt(r.asc, 0, 99, 0),
    evo: clampInt(r.evo, 0, 9999, 0),
    kills: clampInt(r.kills, 0, Number.MAX_SAFE_INTEGER, 0),
    graze: clampInt(r.graze, 0, Number.MAX_SAFE_INTEGER, 0),
    dur: clampInt(r.dur, 0, 999_999_999, 0),
    auto: r.auto === 1 || r.auto === true ? 1 : 0,
    ts: clampInt(r.ts, 0, 9_999_999_999, Math.floor(Date.now() / 1000)),
  };
}

function compareBigTuple(a: readonly [number, number], b: readonly [number, number]): number {
  if (a[0] === 0 && b[0] === 0) return 0;
  if (a[0] === 0) return -1;
  if (b[0] === 0) return 1;
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[0] - b[0];
}

function sortAndTrimTouhouTop(list: readonly TouhouClearRecord[]): TouhouClearRecord[] {
  const seen = new Set<string>();
  const deduped: TouhouClearRecord[] = [];
  for (const item of list) {
    const sig = `${item.ts}:${item.score}:${item.char}:${item.diff}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    deduped.push(item);
  }
  deduped.sort((a, b) => b.score - a.score || b.ts - a.ts);
  return deduped.slice(0, MAX_CLEAR_RECORDS);
}

function sortAndTrimIncrementalTop(list: readonly IncrementalClearRecord[]): IncrementalClearRecord[] {
  const seen = new Set<string>();
  const deduped: IncrementalClearRecord[] = [];
  for (const item of list) {
    const sig = `${item.ts}:${item.depth}:${item.char}:${item.gp[0]}e${item.gp[1]}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    deduped.push(item);
  }
  deduped.sort(
    (a, b) =>
      b.depth - a.depth ||
      compareBigTuple(b.gp, a.gp) ||
      a.dur - b.dur ||
      b.ts - a.ts,
  );
  return deduped.slice(0, MAX_CLEAR_RECORDS);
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
    if (Array.isArray(p.touhouManualTop)) {
      out.touhouManualTop = sortAndTrimTouhouTop(
        p.touhouManualTop.map(sanitizeTouhouClearRecord).filter((x): x is TouhouClearRecord => x !== null),
      );
    }
    if (p.touhouAiBest) {
      out.touhouAiBest = sanitizeTouhouClearRecord(p.touhouAiBest);
    }
    if (Array.isArray(p.incrementalTop)) {
      out.incrementalTop = sortAndTrimIncrementalTop(
        p.incrementalTop.map(sanitizeIncrementalClearRecord).filter((x): x is IncrementalClearRecord => x !== null),
      );
    }
    return out;
  } catch {
    return def;
  }
}

function mergeDiffRec(a: TouhouDifficultyRecord, b: TouhouDifficultyRecord): TouhouDifficultyRecord {
  return {
    hiScore: Math.max(a.hiScore, b.hiScore),
    cleared: a.cleared || b.cleared,
    oneCC: a.oneCC || b.oneCC,
    aiHiScore: Math.max(a.aiHiScore, b.aiHiScore),
    aiCleared: a.aiCleared || b.aiCleared,
    aiOneCC: a.aiOneCC || b.aiOneCC,
  };
}

function mergeUniqueStrings(a: readonly string[], b: readonly string[]): string[] {
  const out = [...a];
  const seen = new Set(out);
  for (const s of b) {
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

/** Monotonic archive merge so concurrent tabs never clobber each other's records. */
export function mergeArchives(base: ArchiveStore, incoming: ArchiveStore): ArchiveStore {
  const out = createDefaultArchive();
  for (const d of TOUHOU_DIFFICULTY_KEYS) {
    out.touhouRecords[d] = mergeDiffRec(base.touhouRecords[d], incoming.touhouRecords[d]);
  }
  out.touhouExtraRecord = mergeDiffRec(base.touhouExtraRecord, incoming.touhouExtraRecord);
  out.spellsSeen = mergeUniqueStrings(base.spellsSeen, incoming.spellsSeen);
  out.spellsCaptured = mergeUniqueStrings(base.spellsCaptured, incoming.spellsCaptured);
  out.aiSpellsCaptured = mergeUniqueStrings(base.aiSpellsCaptured, incoming.aiSpellsCaptured);
  out.touhouManualTop = sortAndTrimTouhouTop([...base.touhouManualTop, ...incoming.touhouManualTop]);
  if (base.touhouAiBest && incoming.touhouAiBest) {
    out.touhouAiBest =
      incoming.touhouAiBest.score >= base.touhouAiBest.score
        ? incoming.touhouAiBest
        : base.touhouAiBest;
  } else {
    out.touhouAiBest = base.touhouAiBest ?? incoming.touhouAiBest;
  }
  out.incrementalTop = sortAndTrimIncrementalTop([...base.incrementalTop, ...incoming.incrementalTop]);
  return out;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function classifyStorageError(err: unknown): 'quota_exceeded' | 'storage_error' {
  if (err && typeof err === 'object') {
    const e = err as { name?: string; code?: number };
    if (
      e.name === 'QuotaExceededError' ||
      e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      e.code === 22 ||
      e.code === 1014
    ) {
      return 'quota_exceeded';
    }
  }
  return 'storage_error';
}

function isValidDifficultyRecordObject(val: unknown): boolean {
  if (!isPlainObject(val)) return false;
  if (typeof val.hiScore !== 'number' || !Number.isFinite(val.hiScore) || val.hiScore < 0) return false;
  if (typeof val.cleared !== 'boolean' || typeof val.oneCC !== 'boolean') return false;
  if (
    val.aiHiScore !== undefined &&
    (typeof val.aiHiScore !== 'number' || !Number.isFinite(val.aiHiScore) || val.aiHiScore < 0)
  ) {
    return false;
  }
  if (val.aiCleared !== undefined && typeof val.aiCleared !== 'boolean') return false;
  if (val.aiOneCC !== undefined && typeof val.aiOneCC !== 'boolean') return false;
  return true;
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((x) => typeof x === 'string');
}

/**
 * Strictly validates that a parsed JSON value conforms to a complete ArchiveStore schema generation:
 * - v1.0 legacy: `touhouRecords` (4 valid difficulties) + `spellsSeen` + `spellsCaptured`
 * - v1.1 (`7141dc7`): v1.0 + `touhouExtraRecord` + `aiSpellsCaptured` (without Top-10 leaderboard fields)
 * - v1.2 (current): v1.1 + `touhouManualTop` + `touhouAiBest` + `incrementalTop`
 * Rejects empty objects `{}`, arrays `[]`, and truncated/partial objects like
 * `{"spellsSeen":[]}`, `{"touhouRecords":{}}`, `{"touhouRecords":{"easy":[]}}`, or partial v1.1/v1.2 schemas
 * so corrupted primary slots reliably fall back to backup without ever clobbering it.
 */
export function isValidArchiveObject(raw: unknown): raw is ArchiveStore {
  if (!isPlainObject(raw)) return false;
  if (!isPlainObject(raw.touhouRecords)) return false;
  for (const diff of TOUHOU_DIFFICULTY_KEYS) {
    if (!isValidDifficultyRecordObject(raw.touhouRecords[diff])) {
      return false;
    }
  }
  if (!isStringArray(raw.spellsSeen)) return false;
  if (!isStringArray(raw.spellsCaptured)) return false;

  const hasV11Extra = raw.touhouExtraRecord !== undefined;
  const hasV11AiSpells = raw.aiSpellsCaptured !== undefined;
  const hasAnyV11Field = hasV11Extra || hasV11AiSpells;

  const hasV12ManualTop = raw.touhouManualTop !== undefined;
  const hasV12AiBest = raw.touhouAiBest !== undefined;
  const hasV12IncTop = raw.incrementalTop !== undefined;
  const hasAnyV12Field = hasV12ManualTop || hasV12AiBest || hasV12IncTop;

  // If either v1.1 or v1.2 fields are present, BOTH v1.1 fields must be present & valid
  if (hasAnyV11Field || hasAnyV12Field) {
    if (!isValidDifficultyRecordObject(raw.touhouExtraRecord)) return false;
    if (!isStringArray(raw.aiSpellsCaptured)) return false;
  }

  // If ANY v1.2 leaderboard field is present, ALL 3 v1.2 fields must be present & valid
  if (hasAnyV12Field) {
    if (!Array.isArray(raw.touhouManualTop) || !raw.touhouManualTop.every((x) => isPlainObject(x))) {
      return false;
    }
    if (!Array.isArray(raw.incrementalTop) || !raw.incrementalTop.every((x) => isPlainObject(x))) {
      return false;
    }
    if (raw.touhouAiBest !== null && !isPlainObject(raw.touhouAiBest)) {
      return false;
    }
  }
  return true;
}

export function loadArchive(
  storage: Pick<Storage, 'getItem'> | null = getDefaultStorage(),
): ArchiveStore {
  if (!storage) return createDefaultArchive();
  try {
    const primaryRaw = storage.getItem(ARCHIVE_STORAGE_KEY);
    if (primaryRaw) {
      const parsedPrimary: unknown = JSON.parse(primaryRaw);
      if (isValidArchiveObject(parsedPrimary)) {
        return parseArchiveJson(primaryRaw);
      }
    }
  } catch {
    // Primary corrupted, fall back to backup slot below
  }
  try {
    const backupRaw = storage.getItem(ARCHIVE_BACKUP_KEY);
    if (backupRaw) {
      const parsedBackup: unknown = JSON.parse(backupRaw);
      if (isValidArchiveObject(parsedBackup)) {
        return parseArchiveJson(backupRaw);
      }
    }
  } catch {
    // Ignore
  }
  return createDefaultArchive();
}

export function saveArchiveWithResult(
  store: ArchiveStore,
  storage: Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'getItem'>> | null = getDefaultStorage(),
  opts: { skipMerge?: boolean } = {},
): ArchiveSaveResult {
  if (!storage) return { ok: false, reason: 'storage_unavailable', backupUpdated: false };
  try {
    let toWrite = store;
    let prevRaw: string | null = null;
    let prevValid = false;
    try {
      prevRaw = typeof storage.getItem === 'function' ? storage.getItem(ARCHIVE_STORAGE_KEY) : null;
      if (prevRaw) {
        const parsedPrev: unknown = JSON.parse(prevRaw);
        prevValid = isValidArchiveObject(parsedPrev);
      }
    } catch {
      prevValid = false;
    }

    if (prevValid && prevRaw && !opts.skipMerge) {
      toWrite = mergeArchives(parseArchiveJson(prevRaw), store);
    }

    // Write primary FIRST so a failed/quota-exceeded primary write NEVER clobbers the existing valid backup.
    storage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(toWrite));
    if (toWrite !== store) {
      // Reflect merged monotonic records back into caller's in-memory store only after primary succeeds
      Object.assign(store, toWrite);
    }

    let backupUpdated = false;
    if (prevValid && prevRaw) {
      try {
        storage.setItem(ARCHIVE_BACKUP_KEY, prevRaw);
        backupUpdated = true;
      } catch {
        // Best-effort backup; never block primary save under tight quota
      }
    }
    return { ok: true, backupUpdated };
  } catch (err) {
    return { ok: false, reason: classifyStorageError(err), backupUpdated: false };
  }
}

export function saveArchive(
  store: ArchiveStore,
  storage: Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'getItem'>> | null = getDefaultStorage(),
  opts: { skipMerge?: boolean } = {},
): boolean {
  return saveArchiveWithResult(store, storage, opts).ok;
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

/**
 * Records a Touhou clear into the compact Top-10 manual board (if manual)
 * or updates the single highest-score AI spectator slot (if AI was used).
 */
export function recordTouhouClearEntry(
  archive: ArchiveStore,
  entry: TouhouClearRecord,
  usedAi: boolean,
): boolean {
  const clean = sanitizeTouhouClearRecord(entry);
  if (!clean) return false;

  if (usedAi) {
    if (!archive.touhouAiBest || clean.score > archive.touhouAiBest.score) {
      archive.touhouAiBest = clean;
      return true;
    }
    return false;
  }

  archive.touhouManualTop = sortAndTrimTouhouTop([...archive.touhouManualTop, clean]);
  return true;
}

/** Records an Incremental prestige/milestone run into the compact Top-10 board. */
export function recordIncrementalClearEntry(
  archive: ArchiveStore,
  entry: IncrementalClearRecord,
): boolean {
  const clean = sanitizeIncrementalClearRecord(entry);
  if (!clean) return false;
  archive.incrementalTop = sortAndTrimIncrementalTop([...archive.incrementalTop, clean]);
  return true;
}

// ---------------------------------------------------------------------------
// Versioned Run Save Manager (Multi-Tab Guard + Backup Slot + Migration)
// ---------------------------------------------------------------------------

export function migrateRunSave(raw: unknown): GameSaveState | null {
  // Future v1 -> v2 schema migrations plug in here before final strict validation
  return validateAndNormalizeSaveState(raw);
}

function createTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().slice(0, 8);
    }
  } catch {
    // Fallback below
  }
  return Math.random().toString(36).slice(2, 10);
}

export class RunSaveManager {
  readonly tabId = createTabId();
  private lastKnownSavedAt = 0;

  private parseEnvelope(rawJson: string | null): StoredRunEnvelope | null {
    if (!rawJson) return null;
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && 'data' in parsed && 'tabId' in parsed) {
        const data = migrateRunSave(parsed.data);
        if (!data) return null;
        return {
          v: 1,
          tabId: typeof parsed.tabId === 'string' ? parsed.tabId : '',
          savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, 0),
          data,
        };
      }
      // Seamless migration for legacy bare GameSaveState stored directly under SAVE_STORAGE_KEY
      const legacy = migrateRunSave(parsed);
      if (!legacy) return null;
      return {
        v: 1,
        tabId: '',
        savedAt: clampInt(legacy.savedAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
        data: legacy,
      };
    } catch {
      return null;
    }
  }

  loadRun(storage: Pick<Storage, 'getItem'> | null = getDefaultStorage()): GameSaveState | null {
    if (!storage) return null;
    try {
      const primary = this.parseEnvelope(storage.getItem(SAVE_STORAGE_KEY));
      if (primary) {
        this.lastKnownSavedAt = Math.max(this.lastKnownSavedAt, primary.savedAt);
        return primary.data;
      }
      const backup = this.parseEnvelope(storage.getItem(SAVE_BACKUP_KEY));
      if (backup) {
        this.lastKnownSavedAt = Math.max(this.lastKnownSavedAt, backup.savedAt);
        return backup.data;
      }
    } catch {
      // Ignore storage restrictions
    }
    return null;
  }

  saveRun(
    state: GameSaveState,
    opts: {
      updateBackup?: boolean;
      forceOverwrite?: boolean;
      storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    } = {},
  ): RunSaveResult {
    const storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
    if (!storage) return { ok: false, reason: 'storage_unavailable', backupUpdated: false };

    const cleanState = validateAndNormalizeSaveState(state);
    if (!cleanState) return { ok: false, reason: 'storage_error', backupUpdated: false };

    try {
      const prevRaw = storage.getItem(SAVE_STORAGE_KEY);
      const existing = prevRaw ? this.parseEnvelope(prevRaw) : null;
      if (!opts.forceOverwrite && existing) {
        if (
          existing.tabId &&
          existing.tabId !== this.tabId &&
          existing.savedAt > this.lastKnownSavedAt
        ) {
          return { ok: false, reason: 'tab_conflict', backupUpdated: false };
        }
      }

      const now = Date.now();
      const envelope: StoredRunEnvelope = {
        v: 1,
        tabId: this.tabId,
        savedAt: now,
        data: cleanState,
      };
      const serialized = JSON.stringify(envelope);

      // Write primary FIRST so a quota/storage failure never overwrites an existing valid backup.
      storage.setItem(SAVE_STORAGE_KEY, serialized);
      this.lastKnownSavedAt = now;

      let backupUpdated = false;
      if (opts.updateBackup && prevRaw && existing) {
        try {
          storage.setItem(SAVE_BACKUP_KEY, prevRaw);
          backupUpdated = true;
        } catch {
          // Best-effort backup; never fail primary save under tight quota
        }
      }
      return { ok: true, backupUpdated };
    } catch (err) {
      return { ok: false, reason: classifyStorageError(err), backupUpdated: false };
    }
  }

  clearRun(storage: Pick<Storage, 'removeItem'> | null = getDefaultStorage()): void {
    if (!storage) return;
    try {
      storage.removeItem(SAVE_STORAGE_KEY);
      storage.removeItem(SAVE_BACKUP_KEY);
      this.lastKnownSavedAt = 0;
    } catch {
      // Ignore
    }
  }

  hasBackup(storage: Pick<Storage, 'getItem'> | null = getDefaultStorage()): boolean {
    if (!storage) return false;
    try {
      return Boolean(storage.getItem(SAVE_BACKUP_KEY) || storage.getItem(ARCHIVE_BACKUP_KEY));
    } catch {
      return false;
    }
  }

  resetKnownSavedAt(): void {
    this.lastKnownSavedAt = 0;
  }

  restoreBackup(storage: StorageLike | null = getDefaultStorage()): {
    run: GameSaveState | null;
    archive: ArchiveStore;
  } {
    if (storage) {
      try {
        const runBk = storage.getItem(SAVE_BACKUP_KEY);
        if (runBk) storage.setItem(SAVE_STORAGE_KEY, runBk);
        const archBk = storage.getItem(ARCHIVE_BACKUP_KEY);
        if (archBk) storage.setItem(ARCHIVE_STORAGE_KEY, archBk);
      } catch {
        // Ignore
      }
    }
    this.lastKnownSavedAt = 0;
    return {
      run: this.loadRun(storage),
      archive: loadArchive(storage),
    };
  }
}

// ---------------------------------------------------------------------------
// Checksummed Transfer Code: SM1.<8hex>.<base64>
// ---------------------------------------------------------------------------

function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

function fromBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function exportTransferCode(run: GameSaveState | null, archive: ArchiveStore): string {
  const payload = {
    v: 1,
    exportedAt: Math.floor(Date.now() / 1000),
    run,
    archive,
  };
  const b64 = toBase64Utf8(JSON.stringify(payload));
  const checksum = fnv1a32Hex(b64);
  return `SM1.${checksum}.${b64}`;
}

export function importTransferCode(code: string): TransferImportResult {
  const trimmed = code.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'SM1') {
    return { ok: false, error: 'invalid_format' };
  }
  const [, expectedHash, b64] = parts as [string, string, string];
  if (fnv1a32Hex(b64) !== expectedHash.toLowerCase()) {
    return { ok: false, error: 'checksum_mismatch' };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fromBase64Utf8(b64)) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'invalid_payload' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'invalid_payload' };
  }
  const run = parsed.run ? migrateRunSave(parsed.run) : null;
  if (parsed.run && !run) {
    return { ok: false, error: 'invalid_payload' };
  }
  if (parsed.archive !== undefined && !isValidArchiveObject(parsed.archive)) {
    return { ok: false, error: 'invalid_payload' };
  }
  const archive = parsed.archive
    ? parseArchiveJson(JSON.stringify(parsed.archive))
    : createDefaultArchive();
  return { ok: true, run, archive };
}

export interface AtomicTransferImportResult {
  readonly ok: boolean;
  readonly reason?: 'invalid_payload' | 'tab_conflict' | 'storage_unavailable' | 'quota_exceeded' | 'storage_error';
  readonly runBackupUpdated: boolean;
  readonly archiveBackupUpdated: boolean;
  /** True ONLY when every modified storage key was cleanly restored after a write failure. */
  readonly rolledBack: boolean;
  /** True when at least one storage slot was modified and rollback subsequently failed. */
  readonly storageMayBeDirty: boolean;
}

/**
 * Persists an imported transfer bundle (run + archive) atomically:
 * validates payloads up front, snapshots existing storage slots, writes both slots,
 * and rolls back storage without mutating in-memory world/archive state if either write fails.
 * Reports exact rollback success so callers never claim storage is untouched if rollback also failed.
 */
export function applyAtomicTransferImport(opts: {
  readonly run: GameSaveState | null | undefined;
  readonly archive: ArchiveStore | undefined;
  readonly runSaveMgr: RunSaveManager;
  readonly targetArchive: ArchiveStore;
  readonly applyRunToWorld?: (run: GameSaveState) => boolean;
  readonly storage?: StorageLike | null;
}): AtomicTransferImportResult {
  const storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
  if (!storage) {
    return {
      ok: false,
      reason: 'storage_unavailable',
      runBackupUpdated: false,
      archiveBackupUpdated: false,
      rolledBack: false,
      storageMayBeDirty: false,
    };
  }

  let cleanRun: GameSaveState | null = null;
  if (opts.run) {
    cleanRun = migrateRunSave(opts.run);
    if (!cleanRun) {
      return {
        ok: false,
        reason: 'invalid_payload',
        runBackupUpdated: false,
        archiveBackupUpdated: false,
        rolledBack: false,
        storageMayBeDirty: false,
      };
    }
  }

  let cleanArchive: ArchiveStore | null = null;
  if (opts.archive) {
    if (!isValidArchiveObject(opts.archive)) {
      return {
        ok: false,
        reason: 'invalid_payload',
        runBackupUpdated: false,
        archiveBackupUpdated: false,
        rolledBack: false,
        storageMayBeDirty: false,
      };
    }
    cleanArchive = parseArchiveJson(JSON.stringify(opts.archive));
  }

  let prevRunPrimary: string | null = null;
  let prevRunBackup: string | null = null;
  let prevArchPrimary: string | null = null;
  let prevArchBackup: string | null = null;
  try {
    prevRunPrimary = storage.getItem(SAVE_STORAGE_KEY);
    prevRunBackup = storage.getItem(SAVE_BACKUP_KEY);
    prevArchPrimary = storage.getItem(ARCHIVE_STORAGE_KEY);
    prevArchBackup = storage.getItem(ARCHIVE_BACKUP_KEY);
  } catch (err) {
    return {
      ok: false,
      reason: classifyStorageError(err),
      runBackupUpdated: false,
      archiveBackupUpdated: false,
      rolledBack: false,
      storageMayBeDirty: false,
    };
  }

  const restoreKey = (key: string, prev: string | null): boolean => {
    try {
      if (prev === null) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, prev);
      }
      return true;
    } catch {
      return false;
    }
  };

  let runTouched = false;
  let archiveTouched = false;

  const rollbackStorage = (): boolean => {
    let allRestored = true;
    if (runTouched) {
      if (!restoreKey(SAVE_STORAGE_KEY, prevRunPrimary)) allRestored = false;
      if (!restoreKey(SAVE_BACKUP_KEY, prevRunBackup)) allRestored = false;
    }
    if (archiveTouched) {
      if (!restoreKey(ARCHIVE_STORAGE_KEY, prevArchPrimary)) allRestored = false;
      if (!restoreKey(ARCHIVE_BACKUP_KEY, prevArchBackup)) allRestored = false;
    }
    opts.runSaveMgr.resetKnownSavedAt();
    return allRestored;
  };

  let runBackupUpdated = false;
  if (cleanRun) {
    const runRes = opts.runSaveMgr.saveRun(cleanRun, {
      updateBackup: true,
      forceOverwrite: true,
      storage,
    });
    if (!runRes.ok) {
      return {
        ok: false,
        reason: runRes.reason ?? 'storage_error',
        runBackupUpdated: false,
        archiveBackupUpdated: false,
        rolledBack: true,
        storageMayBeDirty: false,
      };
    }
    runTouched = true;
    runBackupUpdated = !!runRes.backupUpdated;
  }

  let archiveBackupUpdated = false;
  if (cleanArchive) {
    const archRes = saveArchiveWithResult(cleanArchive, storage, { skipMerge: true });
    if (!archRes.ok) {
      const rolledBack = rollbackStorage();
      return {
        ok: false,
        reason: archRes.reason ?? 'storage_error',
        runBackupUpdated: false,
        archiveBackupUpdated: false,
        rolledBack,
        storageMayBeDirty: runTouched && !rolledBack,
      };
    }
    archiveTouched = true;
    archiveBackupUpdated = !!archRes.backupUpdated;
  }

  // Only mutate in-memory world & archive AFTER all storage writes succeed
  if (cleanRun && opts.applyRunToWorld) {
    if (!opts.applyRunToWorld(cleanRun)) {
      const rolledBack = rollbackStorage();
      return {
        ok: false,
        reason: 'invalid_payload',
        runBackupUpdated: false,
        archiveBackupUpdated: false,
        rolledBack,
        storageMayBeDirty: (runTouched || archiveTouched) && !rolledBack,
      };
    }
  }
  if (cleanArchive) {
    Object.assign(opts.targetArchive, cleanArchive);
  }

  return {
    ok: true,
    runBackupUpdated,
    archiveBackupUpdated,
    rolledBack: false,
    storageMayBeDirty: false,
  };
}

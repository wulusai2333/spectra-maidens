import {
  PIXEL_ROSTER_TIERS,
  type PixelRosterManifest,
  type PixelRosterTier,
} from '@danmaku/render-webgl';
import type { BuffStrategy, EvolutionMode, TouhouDifficulty } from '@danmaku/engine';

export const PREFS_STORAGE_KEY = 'prism-danmaku:prefs:v1';
export const DEV_UNLOCK_KEY = 'prism-danmaku:dev_unlock:v1';
export const IS_DEV_BUILD = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
export const ASSET_BASE = (
  ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) || './'
).replace(/\/?$/, '/');

export interface UserPrefs {
  bgmVol: number;
  sfxVol: number;
  muted: boolean;
  bulletVisPct: number;
  enemyVisPct: number;
  fxIntensityPct: number;
  alwaysShowHitbox: boolean;
  bloomEnabled: boolean;
  useLineArtSprites: boolean;
  afterimagesEnabled: boolean;
  cutinsEnabled: boolean;
  floatTextEnabled: boolean;
  dragSensPct: number;
  qualityTier: 'low' | 'medium' | 'high';
  autoEvolutionMode: EvolutionMode;
  buffStrategy: BuffStrategy;
  playerCharId: string;
  playerTier: PixelRosterTier;
  bossPinId: string;
  touhouDifficulty: TouhouDifficulty;
}

export function assetUrl(url: string): string {
  if (!url || /^(https?:|data:|blob:)/i.test(url)) return url;
  return `${ASSET_BASE}${url.replace(/^\/+/, '')}`;
}

export function rebaseRosterManifest(manifest: PixelRosterManifest): PixelRosterManifest {
  const mapTierRecord = (rec?: Readonly<Partial<Record<PixelRosterTier, string>>>) => {
    if (!rec) return undefined;
    const out: Partial<Record<PixelRosterTier, string>> = {};
    for (const t of PIXEL_ROSTER_TIERS) {
      if (rec[t]) out[t] = assetUrl(rec[t]!);
    }
    return out;
  };
  return {
    ...manifest,
    characters: manifest.characters.map((ch) => ({
      ...ch,
      sprite: assetUrl(ch.sprite),
      portrait: assetUrl(ch.portrait),
      portraits: mapTierRecord(ch.portraits),
      variants: mapTierRecord(ch.variants) ?? {},
      sheets: mapTierRecord(ch.sheets),
    })),
  };
}

export function loadDevUnlockFlag(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('dev') === '1') return true;
    if (params.get('release') === '1') return false;
    const saved = window.localStorage.getItem(DEV_UNLOCK_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Ignore storage / URL errors
  }
  return IS_DEV_BUILD;
}

export function saveDevUnlockFlag(on: boolean): void {
  try {
    window.localStorage.setItem(DEV_UNLOCK_KEY, on ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function detectMobileDevice(): boolean {
  const coarse =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(pointer: coarse)').matches;
  const uaMobile =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i.test(navigator.userAgent || '');
  const narrow = typeof window !== 'undefined' && window.innerWidth <= 820;
  return Boolean(coarse || uaMobile || narrow);
}

export function isWeChatOrInAppBrowser(): boolean {
  return typeof navigator !== 'undefined' && /MicroMessenger|QQ\//i.test(navigator.userAgent || '');
}

export function loadPrefs(): UserPrefs {
  const isMobile = detectMobileDevice();
  const defaults: UserPrefs = {
    bgmVol: 36,
    sfxVol: 44,
    muted: false,
    bulletVisPct: 100,
    enemyVisPct: 48,
    fxIntensityPct: 100,
    alwaysShowHitbox: false,
    bloomEnabled: true,
    useLineArtSprites: true,
    afterimagesEnabled: true,
    cutinsEnabled: true,
    floatTextEnabled: true,
    dragSensPct: 100,
    qualityTier: isMobile ? 'medium' : 'high',
    autoEvolutionMode: 'important',
    buffStrategy: 'offense',
    playerCharId: 'deepseek',
    playerTier: 'q',
    bossPinId: 'auto',
    touhouDifficulty: 'normal',
  };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<UserPrefs>;
    return {
      bgmVol: typeof p.bgmVol === 'number' ? Math.max(0, Math.min(100, p.bgmVol)) : defaults.bgmVol,
      sfxVol: typeof p.sfxVol === 'number' ? Math.max(0, Math.min(100, p.sfxVol)) : defaults.sfxVol,
      muted: !!p.muted,
      bulletVisPct:
        typeof p.bulletVisPct === 'number'
          ? Math.max(15, Math.min(100, p.bulletVisPct))
          : defaults.bulletVisPct,
      enemyVisPct:
        typeof p.enemyVisPct === 'number'
          ? Math.max(30, Math.min(80, p.enemyVisPct))
          : defaults.enemyVisPct,
      fxIntensityPct:
        typeof p.fxIntensityPct === 'number'
          ? Math.max(25, Math.min(100, p.fxIntensityPct))
          : defaults.fxIntensityPct,
      alwaysShowHitbox: !!p.alwaysShowHitbox,
      bloomEnabled: p.bloomEnabled ?? defaults.bloomEnabled,
      useLineArtSprites: p.useLineArtSprites ?? defaults.useLineArtSprites,
      afterimagesEnabled: p.afterimagesEnabled ?? defaults.afterimagesEnabled,
      cutinsEnabled: p.cutinsEnabled ?? defaults.cutinsEnabled,
      floatTextEnabled: p.floatTextEnabled ?? defaults.floatTextEnabled,
      dragSensPct:
        typeof p.dragSensPct === 'number'
          ? Math.max(60, Math.min(200, p.dragSensPct))
          : defaults.dragSensPct,
      qualityTier:
        p.qualityTier === 'low' || p.qualityTier === 'medium' || p.qualityTier === 'high'
          ? p.qualityTier
          : defaults.qualityTier,
      autoEvolutionMode:
        p.autoEvolutionMode === 'important' ||
        p.autoEvolutionMode === 'auto' ||
        p.autoEvolutionMode === 'manual'
          ? p.autoEvolutionMode
          : defaults.autoEvolutionMode,
      buffStrategy:
        p.buffStrategy === 'offense' ||
        p.buffStrategy === 'cadence' ||
        p.buffStrategy === 'graze' ||
        p.buffStrategy === 'balanced' ||
        p.buffStrategy === 'random'
          ? p.buffStrategy
          : defaults.buffStrategy,
      playerCharId:
        typeof p.playerCharId === 'string' && p.playerCharId.length > 0
          ? p.playerCharId
          : defaults.playerCharId,
      playerTier:
        p.playerTier === 'q' || p.playerTier === 'chibi' || p.playerTier === 'adult'
          ? p.playerTier
          : defaults.playerTier,
      bossPinId:
        typeof p.bossPinId === 'string' && p.bossPinId.length > 0
          ? p.bossPinId
          : defaults.bossPinId,
      touhouDifficulty:
        p.touhouDifficulty === 'easy' ||
        p.touhouDifficulty === 'normal' ||
        p.touhouDifficulty === 'hard' ||
        p.touhouDifficulty === 'lunatic'
          ? p.touhouDifficulty
          : defaults.touhouDifficulty,
    };
  } catch {
    return defaults;
  }
}

export function savePrefs(prefs: UserPrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

export function cssColor(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
}

export function formatScore9(score: number): string {
  return Math.max(0, Math.floor(score)).toLocaleString('en-US').padStart(9, '0');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

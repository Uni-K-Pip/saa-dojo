// 設定（設定変更イベントの最新値から求める）
import { mockLetter, type HeldOutPool } from '../../../scripts/lib/pools.mjs';
import { compareEvents, type AppEvent } from './events';

export type ThemeSetting = 'system' | 'light' | 'dark';
export type FontSizeSetting = 'small' | 'medium' | 'large' | 'xlarge';

export interface Settings {
  /** 試験日（YYYY-MM-DD） */
  examDate: string | null;
  /** 1日の目標（問題数）。null なら試験日から逆算する */
  dailyGoal: number | null;
  theme: ThemeSetting;
  fontSize: FontSizeSetting;
  /** 本文の文の終わりと表の行に、「くわしい説明」の印を出すか */
  factMarks: boolean;
  unlockMockA: boolean;
  unlockMockB: boolean;
  unlockMockC: boolean;
  /** フラッシュカードの1日あたりの新しいカード数 */
  newCardsPerDay: number;
}

export const DEFAULT_SETTINGS: Settings = {
  examDate: null,
  dailyGoal: null,
  theme: 'system',
  fontSize: 'medium',
  factMarks: true,
  unlockMockA: false,
  unlockMockB: false,
  unlockMockC: false,
  newCardsPerDay: 20,
};

export type SettingKey = keyof Settings;

/** 保留模試の解放の設定名 */
export const unlockKey = (pool: HeldOutPool) => `unlockMock${mockLetter(pool)}` as 'unlockMockA' | 'unlockMockB' | 'unlockMockC';

/** 暦にある日付か。日付の欄に年を打っている途中の値（0002 年など）も通す（無視すると、欄が前の値に戻って年を打てない） */
const isDate = (v: unknown): v is string => {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Date は 0〜99 年を 1900 年代と読むので、うるう年の周期（400 年）でずらして月の日数を求める
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate();
};
const isCount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;

// 不正な値は無視する（他の端末・新しい版の値でも壊れないように）
const PARSERS: { [K in SettingKey]: (v: unknown) => Settings[K] | undefined } = {
  examDate: (v) => (v === null || isDate(v) ? v : undefined),
  dailyGoal: (v) => (v === null || isCount(v, 500) ? v : undefined),
  theme: (v) => (v === 'system' || v === 'light' || v === 'dark' ? v : undefined),
  fontSize: (v) => (v === 'small' || v === 'medium' || v === 'large' || v === 'xlarge' ? v : undefined),
  factMarks: (v) => (typeof v === 'boolean' ? v : undefined),
  unlockMockA: (v) => (typeof v === 'boolean' ? v : undefined),
  unlockMockB: (v) => (typeof v === 'boolean' ? v : undefined),
  unlockMockC: (v) => (typeof v === 'boolean' ? v : undefined),
  newCardsPerDay: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 200 ? v : undefined),
};

export function deriveSettings(events: readonly AppEvent[]): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS };
  const list = events.filter((e) => e.type === 'setting').sort(compareEvents);
  for (const e of list) {
    if (e.type !== 'setting' || !Object.prototype.hasOwnProperty.call(PARSERS, e.key)) continue;
    const key = e.key as SettingKey;
    const v = PARSERS[key](e.value);
    if (v !== undefined) (s as unknown as Record<string, unknown>)[key] = v;
  }
  return s;
}

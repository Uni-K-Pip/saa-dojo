export type HeldOutPool = 'mockA' | 'mockB' | 'mockC';
export type Pool = 'basics' | 'practice' | HeldOutPool;
export const HELD_OUT_POOLS: readonly HeldOutPool[];
export const POOLS: readonly Pool[];
export const READINESS_POOLS: readonly HeldOutPool[];
export const MOCK_COMPOSITION: Record<number, number>;
export function isHeldOutPool(pool: string): pool is HeldOutPool;
export function mockLetter(pool: HeldOutPool): string;
export function mockFileKey(pool: HeldOutPool): string;
export function isMockShown(
  pool: HeldOutPool,
  questions: readonly { pool: string; domain: number; status: string }[],
  composition?: Record<number, number>,
): boolean;
export function largestRemainder<K extends string | number>(total: number, weights: readonly (readonly [K, number])[]): Map<K, number>;

export interface FixedMockPlan {
  /** 出題する問題（タスク内は ID 順。毎回同じ組み合わせ） */
  ids: string[];
  /** 本番形式（65 問、ドメイン別 20/17/15/13）で組めるか */
  ready: boolean;
  /** 検証済みの問題数 / プール全体の問題数 */
  verified: number;
  total: number;
  /** ドメイン別の出題数と必要数 */
  byDomain: { domain: number; count: number; need: number }[];
}

export function planFixedMock(
  index: readonly { id: string; pool: string; domain: number; taskStatement: string; status: string }[],
  kind: HeldOutPool,
  composition?: Record<number, number>,
): FixedMockPlan;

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

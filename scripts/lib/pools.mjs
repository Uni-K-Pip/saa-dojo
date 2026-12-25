// 問題のプール。保留模試（演習・ランダム模試・復習に出さない問題）の一覧は、ここだけに置く。

/** 保留模試のプール */
export const HELD_OUT_POOLS = ['mockA', 'mockB', 'mockC'];

export const POOLS = ['basics', 'practice', ...HELD_OUT_POOLS];

/** 合格準備度の条件 1 に数える保留模試（app-spec 5 章）。組めないあいだも「準備中」として画面に出す。
 *  ほかの保留模試は、本番形式を組めるようになるまで画面に出さない */
export const READINESS_POOLS = ['mockA', 'mockB'];

/** 本番の 65 問のドメイン別の数（30/26/24/20%） */
export const MOCK_COMPOSITION = { 1: 20, 2: 17, 3: 15, 4: 13 };

export const isHeldOutPool = (pool) => HELD_OUT_POOLS.includes(pool);

/** 'mockA' → 'A' */
export const mockLetter = (pool) => pool.slice('mock'.length);

/** 問題の本文を書き出すファイルのキー。'mockA' → 'mock-a' */
export const mockFileKey = (pool) => `mock-${mockLetter(pool).toLowerCase()}`;

/** その保留模試を画面に出すか。questions は出力する問題（domain・pool・status を持つ） */
export function isMockShown(pool, questions, composition = MOCK_COMPOSITION) {
  if (READINESS_POOLS.includes(pool)) return true;
  const verified = questions.filter((q) => q.pool === pool && q.status === 'verified');
  return Object.entries(composition).every(([d, need]) => verified.filter((q) => q.domain === Number(d)).length >= need);
}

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

/** 最大剰余法。total を重みに比例して配分する（重みの合計より多くは配らない）。 */
export function largestRemainder(total, weights) {
  const out = new Map(weights.map(([k]) => [k, 0]));
  const sum = weights.reduce((n, [, w]) => n + Math.max(0, w), 0);
  const want = Math.min(Math.max(0, total), sum);
  if (want === 0) return out;
  const raw = weights.map(([k, w], i) => ({ k, i, exact: (want * Math.max(0, w)) / sum }));
  let assigned = 0;
  for (const r of raw) {
    const f = Math.floor(r.exact);
    out.set(r.k, f);
    assigned += f;
  }
  const order = [...raw].sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)) || a.i - b.i);
  for (let i = 0; assigned < want; i = (i + 1) % order.length) {
    const r = order[i];
    out.set(r.k, out.get(r.k) + 1);
    assigned++;
  }
  return out;
}

/**
 * 保留模試の構成。検証済み（verified）の問題だけを使う。
 * 各ドメインの枠を、タスクごとの問題数に比例して配分し（最大剰余法）、タスクの中は ID 順に取る。
 */
export function planFixedMock(index, kind, composition = MOCK_COMPOSITION) {
  const all = index.filter((q) => q.pool === kind);
  const pool = all.filter((q) => q.status === 'verified').sort((a, b) => (a.id < b.id ? -1 : 1));
  const ids = [];
  const byDomain = [];
  for (const d of Object.keys(composition).map(Number).sort((a, b) => a - b)) {
    const need = composition[d] ?? 0;
    const inDomain = pool.filter((q) => q.domain === d);
    const tasks = [...new Set(inDomain.map((q) => q.taskStatement))].sort();
    const quota = largestRemainder(
      need,
      tasks.map((t) => [t, inDomain.filter((q) => q.taskStatement === t).length]),
    );
    let count = 0;
    for (const t of tasks) {
      const take = inDomain.filter((q) => q.taskStatement === t).slice(0, quota.get(t) ?? 0);
      ids.push(...take.map((q) => q.id));
      count += take.length;
    }
    byDomain.push({ domain: d, count, need });
  }
  const size = Object.values(composition).reduce((n, x) => n + x, 0);
  const ready = ids.length === size && byDomain.every((b) => b.count === b.need);
  return { ids, ready, verified: pool.length, total: all.length, byDomain };
}

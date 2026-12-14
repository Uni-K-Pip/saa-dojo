// @vitest-environment node
// 実物のシナリオで、規則の文を変えると、その規則を使うシナリオだけが未検証に戻ることを確かめます。
// validate・ビルドと同じ道筋（checkSimFiles の項目を materialStatuses に渡す）を通します。
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { materialHash, materialHashInput, materialStatuses } from '../../../scripts/lib/material-status.mjs';
import { MaterialStatusSchema } from '../../../scripts/lib/schema.mjs';
import { checkSimFiles, simContext } from '../../../scripts/lib/sim.mjs';
import { SIMULATORS } from '../../../scripts/lib/sims/index.mjs';
import { loadContent } from '../../../scripts/validate.mjs';
import { computeMaterialCoverage } from '../../../scripts/coverage.mjs';

const root = path.resolve(import.meta.dirname, '../../..');
const content = loadContent({ root });
const ctx = simContext({
  lessons: content.lessons,
  catalogEntries: content.catalog.entries,
  catalogStatus: content.catalog.status.data,
});

describe('読み方の検証状態', () => {
  const [item] = content.simreads;
  const record = { status: 'verified', checkedAt: '2026-01-01', hash: materialHash('simreads', item.data) };

  it('読み方の id だけを simreads の記録の鍵として受け付ける', () => {
    expect(MaterialStatusSchema.safeParse({ simreads: { [item.data.id]: record } }).success).toBe(true);
    const invalid = MaterialStatusSchema.safeParse({ simreads: { 'sim-trace-public-route': record } });
    expect(invalid.error.issues[0].message).toBe('シミュレーターの読み方の id ではない');
  });

  it('読み方の文と裏づけの変更を、それぞれ読み方のハッシュに反映する', () => {
    const records = { ...statusFile, simreads: { [item.data.id]: record } };
    const readingState = (data) => materialStatuses(records, 'simreads', [{ ...item, data }]).get(data.id);
    expect(readingState(item.data)).toMatchObject({ status: 'verified', stale: false });
    for (const field of ['lines', 'factRefs', 'lessonRefs']) {
      expect(readingState({ ...item.data, [field]: [...item.data[field], '変更'] })).toMatchObject({ status: 'pending', stale: true });
    }
  });

  it('coverage は読み方の検証状態を独立して数える', () => {
    const current = computeMaterialCoverage(content).status.find(({ section }) => section === 'simreads');
    expect(current).toMatchObject({ label: 'シミュレーターの読み方', total: 1 });
    const reviewed = { ...content, materialStatus: { data: { ...statusFile, simreads: { [item.data.id]: record } } } };
    expect(computeMaterialCoverage(reviewed).status.find(({ section }) => section === 'simreads'))
      .toMatchObject({ total: 1, verified: 1, pending: 0, unrecorded: 0, stale: 0 });
  });
});
const check = () => checkSimFiles(content.sims, ctx).items;

const items = check();
// 今の内容がすべて検証済みだったことにする記録（実物の記録の状態に左右されないように、ここで作る）
const statusFile = {
  sims: Object.fromEntries(items.map((item) => [
    item.data.id,
    { status: 'verified', checkedAt: '2026-01-01', hash: materialHash('sims', materialHashInput('sims', item)) },
  ])),
};

/** シナリオがその規則を使うか（どれかの実行が使う、または文に差し込んでいる） */
function usesRule({ data }, ruleId) {
  const { engine, intro, predict, explain } = data;
  const texts = [intro, predict.text, explain.initial, ...Object.values(explain.toggles)];
  return Object.values(engine.runs).some((run) => run.rules.includes(ruleId))
    || texts.some((text) => text.includes(`{{rule:${ruleId}}}`));
}

/** 規則の表を 1 項目だけ差し替えて調べ、未検証に戻ったシナリオの id を返します（表は元に戻します） */
function staleAfter(engine, ruleId, patch) {
  const original = engine.RULES[ruleId];
  engine.RULES[ruleId] = { ...original, ...patch(original) };
  try {
    return [...materialStatuses(statusFile, 'sims', check())]
      .filter(([, { status, stale }]) => status === 'pending' && stale)
      .map(([id]) => id)
      .sort();
  } finally {
    engine.RULES[ruleId] = original;
  }
}

const changeLast = (text) => `${text.slice(0, -1)}${text.endsWith('□') ? '■' : '□'}`;
const PATCHES = {
  text: ({ text }) => ({ text: changeLast(text) }),
  label: ({ label }) => ({ label: changeLast(label) }),
  // 事実の本文に含まれる文字列のまま短くする（validate のエラーにはならず、ハッシュだけが変わる）
  evidence: ({ evidence }) => ({ evidence: [evidence[0].slice(0, -1), ...evidence.slice(1)] }),
};

describe('シナリオの検証状態と規則の表', () => {
  it('変える前は、どのシナリオも検証済みになる', () => {
    expect(items).toHaveLength(content.sims.length);
    expect([...materialStatuses(statusFile, 'sims', items).values()].filter(({ status }) => status !== 'verified')).toEqual([]);
  });

  it.each(SIMULATORS.map(({ id, engine }) => [id, engine]))(
    '%s: 規則の文・見出し・根拠の文字列を変えると、使うシナリオだけが未検証に戻る',
    (sim, engine) => {
      const own = items.filter((item) => item.sim === sim);
      let flipped = 0;
      let kept = 0;
      for (const [ruleId, rule] of Object.entries(engine.RULES)) {
        const users = own.filter((item) => usesRule(item, ruleId)).map(({ data }) => data.id).sort();
        for (const [field, patch] of Object.entries(PATCHES)) {
          if (rule[field] === undefined) continue;
          expect(staleAfter(engine, ruleId, patch), `${ruleId} の ${field}`).toEqual(users);
        }
        flipped += users.length;
        kept += own.length - users.length;
      }
      // 「戻る」と「戻らない」の両方を実際に通ったこと
      expect(flipped).toBeGreaterThan(0);
      expect(kept).toBeGreaterThan(0);
    },
    60_000,
  );

  it('組み立てる前のシナリオの JSON は受け付けない', () => {
    const [raw] = content.sims;
    expect(() => materialHashInput('sims', raw)).toThrow('checkSimFiles');
    expect(() => materialStatuses(statusFile, 'sims', content.sims)).toThrow('checkSimFiles');
    expect(materialHashInput('sims', items[0])).toBe(items[0].data);
  });
});

// @vitest-environment node
// coverage は、画面に出していない保留模試を出題対象に数えない
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeCoverage, renderMarkdown } from '../../../scripts/coverage.mjs';
import { loadContent } from '../../../scripts/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const NOTICE = 'mockC は、検証済みの問題が足りないので、画面に出ていません。';
const need = { 1: 20, 2: 17, 3: 15, 4: 13 };

/** 教材の mockC を、保留模試 A を写した見本 65 問に置き換える。verified は検証済みにする数 */
function contentWithMockC(verified, extra = 0) {
  const content = loadContent({ root });
  content.questions = content.questions.filter(({ data }) => data.pool !== 'mockC');
  const base = computeCoverage(content);
  const sample = Object.entries(need).flatMap(([d, n]) =>
    content.questions.filter(({ data }) => data.pool === 'mockA' && data.domain === Number(d)).slice(0, n),
  );
  const status = { ...content.reviewStatus.data };
  const added = [...sample, ...sample.slice(0, extra)].map(({ rel, data }, i) => {
    const id = `sample-mockc-${i}`;
    status[id] = { status: i < verified ? 'verified' : 'pending' };
    // 65 問を超える分は、全部の事実を指す（数えてしまうと、事実の到達が変わる）
    const factRefs = i < 65 ? data.factRefs : content.catalog.entries.flatMap((e) => e.data.facts.map((f) => f.id));
    return { rel, data: { ...data, id, pool: 'mockC', factRefs } };
  });
  content.questions = [...content.questions, ...added];
  content.reviewStatus = { ...content.reviewStatus, data: status };
  return { base, cov: computeCoverage(content) };
}

const mockTotal = (cov) => cov.mock.reduce((n, m) => n + m.mockC, 0);

describe('coverage の mockC', () => {
  it.each([
    ['65 問とも未検証', 0],
    ['1 問だけ未検証', 64],
  ])('%s: 出題対象に数えず、表は検証済みの数で不足を出す', (_name, verified) => {
    const { base, cov } = contentWithMockC(verified);
    expect(cov.totals.questions).toBe(base.totals.questions);
    expect(cov.totals.pools.mockC).toBe(0);
    expect(cov.overall).toEqual(base.overall);
    expect(cov.services.rows).toEqual(base.services.rows);
    expect(mockTotal(cov)).toBe(verified);
    const text = renderMarkdown(cov);
    expect(text).toContain(NOTICE);
    expect(text).toMatch(/\| \*\*計\*\* \| 65 \|/);
    expect(text).toMatch(/\| D4 \| 13 \|.*\| 不足 \d+ \|/);
  });

  it('検証済み 65 問に未検証が 1 問混ざっても、数えるのは 65 問', () => {
    const { base, cov } = contentWithMockC(65, 1);
    expect(cov.totals.questions).toBe(base.totals.questions + 65);
    expect(cov.materials).toEqual(contentWithMockC(65).cov.materials);
  });

  it('65 問とも検証済み: 出題対象に数え、表は OK になる', () => {
    const { base, cov } = contentWithMockC(65);
    expect(cov.totals.questions).toBe(base.totals.questions + 65);
    expect(cov.totals.pools.mockC).toBe(65);
    expect(mockTotal(cov)).toBe(65);
    expect(cov.mock.map((m) => m.mockC)).toEqual(Object.values(need));
    expect(renderMarkdown(cov)).not.toContain(NOTICE);
  });
});

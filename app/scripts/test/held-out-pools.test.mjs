// @vitest-environment node
// 3 本目の保留模試（mockC）の検査と書き出し。見本の問題はテストの中で作り、content/ には置かない
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as schema from '../../../scripts/lib/schema.mjs';
import { checkContent, loadContent } from '../../../scripts/validate.mjs';
import { buildOutputs, parseContent } from '../lib/content-build.mjs';
import { buildCourseOutput } from '../lib/course-build.mjs';

const repoContent = new URL('../../../content/saa-c03/', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, repoContent), 'utf8');
// ドメインごとの問題のひな形（図鑑への参照は外す）
const templates = [1, 2, 3, 4].map((d) => {
  const dir = new URL(`questions/d${d}/${d}.1/`, repoContent);
  const { factRefs: _factRefs, ...q } = JSON.parse(fs.readFileSync(new URL(fs.readdirSync(dir).sort()[0], dir), 'utf8'));
  return q;
});

/** perDomain はドメイン 1〜4 の mockC の問題数 */
function source(perDomain) {
  const questions = perDomain.flatMap((n, k) =>
    Array.from({ length: n }, (_, i) => ({ ...templates[k], id: `saa-${k + 1}.1-zz-${String(i + 1).padStart(3, '0')}`, createdBy: 'zz', pool: 'mockC' })),
  );
  const status = Object.fromEntries(questions.map((q) => [q.id, { status: 'verified', checkedAt: '2026-11-04' }]));
  return [
    { rel: 'blueprint.json', text: read('blueprint.json') },
    { rel: 'review-status.json', text: JSON.stringify(status) },
    ...questions.map((q) => ({ rel: `questions/d${q.domain}/${q.taskStatement}/${q.id}.json`, text: JSON.stringify(q) })),
  ];
}

const tmp = [];
afterEach(() => {
  for (const root of tmp.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe.each([
  [0, [0, 0, 0, 0], false],
  [64, [20, 17, 15, 12], false],
  [65, [20, 17, 15, 13], true],
  [66, [21, 17, 15, 13], true],
])('mockC が %i 問', (count, perDomain, shown) => {
  it('検査は mockC という値を受け付ける', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saa-pool-'));
    tmp.push(root);
    for (const { rel, text } of source(perDomain)) {
      const dest = path.join(root, 'content', 'saa-c03', rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, text);
    }
    const content = loadContent({ root });
    checkContent(content);
    expect(content.questions.filter(({ data }) => data.pool === 'mockC')).toHaveLength(count);
    // 見本は同じ問題の写しなので、内容の重複の指摘は見ない
    expect(content.issues.filter(({ level, code }) => level === 'error' && code.startsWith('question'))).toEqual([]);
  });

  it('件数に入れるのは、本番形式を組めるときだけ。本文は 1 問でもあれば書き出す', () => {
    const parsed = parseContent(source(perDomain), schema);
    expect(parsed.errors).toEqual([]);
    const { manifest, files } = buildOutputs(parsed, schema);
    expect(manifest.counts.questions.mockC).toBe(shown ? count : undefined);
    expect(manifest.counts.verified).toBe(shown ? count : 0);
    const file = manifest.files['mock-c'];
    expect(file ? JSON.parse(files.find(({ rel }) => rel === file.path).text).length : 0).toBe(count);
  });

  it('コースの mockC の項目は、本番形式を組めるときだけ残す', () => {
    const questions = perDomain.flatMap((n, k) => Array.from({ length: n }, () => ({ pool: 'mockC', domain: k + 1, status: 'verified' })));
    const items = [{ kind: 'mock', mock: 'random' }, { kind: 'mock', mock: 'mockA' }, { kind: 'mock', mock: 'mockC' }];
    const parsed = { lessons: [], course: { data: { stages: [{ id: 's1', units: [{ id: 'u01', items }] }] } } };
    expect(buildCourseOutput(parsed, questions).stages[0].units[0].items.map((i) => i.mock)).toEqual(
      shown ? ['random', 'mockA', 'mockC'] : ['random', 'mockA'],
    );
  });
});

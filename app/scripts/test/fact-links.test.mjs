// @vitest-environment node
// 文と図鑑の事実の対応（fact-links.json）: スキーマ、検査、画面に出してよい対応の選び方、ビルドの出力
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { checkContent, loadContent } from '../../../scripts/validate.mjs';
import { computeMaterialCoverage } from '../../../scripts/coverage.mjs';
import * as schema from '../../../scripts/lib/schema.mjs';
import { catalogHash } from '../../../scripts/lib/catalog.mjs';
import { materialHash } from '../../../scripts/lib/material-status.mjs';
import { buildContent } from '../lib/content-build.mjs';

const repoContent = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), 'content', 'saa-c03');
const read = (rel) => fs.readFileSync(path.join(repoContent, rel), 'utf8');

const FIRST = '保存先は、**読み取りの頻度**で選びます。';
const SECOND = 'よく読むデータは、標準の保存先に置きます。';
const ROW = '| 標準の保存先 | よく読むデータ |';
const body = `\n## 選び方\n\n${FIRST}${SECOND}\n\n| 保存先 | 用途 |\n|---|---|\n${ROW}\n`;
const front = {
  id: 'cheatsheet-storage-test', title: '保存先の早見表', order: 1, taskStatements: ['4.1'], services: [], createdBy: 'v1',
};
const card = { id: 'fc-tst-001', front: 'よく読むデータの保存先は？', back: '標準の保存先。読み取りの料金がかからない。', taskStatements: ['4.1'], services: [], tags: [] };
const term = { term: '保存先', en: 'storage', definition: 'データを置く場所のことです（十分な長さ）。', services: [], related: [] };
const SOURCE = { title: 'Amazon S3 User Guide', url: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html' };
const fact = (id, over = {}) => ({
  id, title: `題 ${id}`, kind: 'feature', depth: 'core', sources: [SOURCE], checkedAt: '2026-12-01',
  text: `${id} の本文。データの保存先を選ぶときの決め手になる説明を、四十字より長く書いておくための文である。`, ...over,
});
const FACTS = [fact('s3.first'), fact('s3.second'), fact('s3.minor', { depth: 'detail' })];
const entry = {
  id: 's3', tier: 1, summary: 'オブジェクトを保存するサービスである。容量を先に決めずに使え、使った分だけ料金がかかる。', facts: FACTS, references: [SOURCE], createdBy: 'v1', createdAt: '2026-12-01',
};

const at = (text) => body.indexOf(text) + text.length;
const sentence = (text, facts, tail = text.slice(-8)) => ({ start: body.indexOf(text), end: at(text), tail, facts });
const links = (over = {}) => ({
  facts: Object.fromEntries(FACTS.map((f) => [f.id, catalogHash('fact', f)])),
  lessons: {},
  cheatsheets: {
    [front.id]: {
      hash: materialHash('cheatsheets', { ...front, body }),
      marks: [
        sentence(FIRST, ['s3.first'], 'の頻度で選びます。'),
        sentence(SECOND, ['s3.second', 's3.minor']),
        { row: true, start: body.indexOf(ROW), end: at(ROW), at: at('| 標準の保存先'), tail: '標準の保存先', facts: ['s3.first'] },
      ],
    },
  },
  guides: {},
  flashcards: { [card.id]: { hash: materialHash('flashcards', card), answer: ['s3.first'], facts: ['s3.first', 's3.second'] } },
  glossary: { [term.term]: { hash: materialHash('glossary', term), facts: ['s3.second'] } },
  ...over,
});
/** 早見表の印だけを差し替える */
const withMarks = (change) => {
  const data = links();
  const record = data.cheatsheets[front.id];
  record.marks = change(record.marks);
  return data;
};
const rec = (hash, status = 'verified') => ({ status, checkedAt: '2026-12-02', hash });
const materialStatus = (over = {}) => ({
  cheatsheets: { [front.id]: rec(materialHash('cheatsheets', { ...front, body })) },
  flashcards: { [card.id]: rec(materialHash('flashcards', card)) },
  glossary: { [term.term]: rec(materialHash('glossary', term)) },
  ...over,
});
const catalogStatus = (facts = FACTS, over = {}) => ({
  s3: rec(catalogHash('entry', entry)), ...Object.fromEntries(facts.map((f) => [f.id, rec(catalogHash('fact', f))])), ...over,
});

const tmp = [];
afterEach(() => {
  for (const root of tmp.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function fixture({ data = links(), text = body, facts = FACTS, material = materialStatus(), catalog = catalogStatus(facts) } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saa-fact-links-'));
  tmp.push(root);
  const contentDir = path.join(root, 'content', 'saa-c03');
  const files = {
    'blueprint.json': read('blueprint.json'), 'services.json': read('services.json'), 'review-status.json': {},
    [`cheatsheets/${front.id}.md`]: `---\n${YAML.stringify(front)}---\n${text}`,
    'flashcards/tst.json': { deck: 'tst', title: '試しのデッキ', createdBy: 'v1', cards: [card] },
    'glossary/test.json': { createdBy: 'v1', entries: [term] },
    'catalog/services/s3.json': { ...entry, facts },
    'catalog-status.json': catalog,
    'material-status.json': material,
    'fact-links.json': data,
  };
  for (const [rel, value] of Object.entries(files)) {
    const dest = path.join(contentDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof value === 'string' ? value : JSON.stringify(value));
  }
  return { root, contentDir, outDir: path.join(root, 'out') };
}
const loaded = (opts) => loadContent({ root: fixture(opts).root });
const issues = (opts) => checkContent(loaded(opts)).issues.filter((i) => i.code.startsWith('fact-links') || i.file?.endsWith('fact-links.json') || i.rel?.endsWith('fact-links.json'));
const messages = (opts) => issues(opts).map((i) => `${i.level}: ${i.message}`);
function build(opts) {
  const dirs = fixture(opts);
  const built = buildContent({ ...dirs, schema });
  return { ...built, output: (key) => JSON.parse(fs.readFileSync(path.join(dirs.outDir, built.manifest.files[key].path), 'utf8')) };
}
const outputs = ({ output }) => ({ marks: output('docs')[0].marks, card: output('flashcards')[0].cards[0].facts, term: output('glossary')[0].facts });

describe('正しい対応', () => {
  it('検査は何も出さず、印と事実だけを教材のデータに添える（検査のための欄は出さない）', () => {
    expect(messages()).toEqual([]);
    const built = build();
    expect(built.errors).toEqual([]);
    const { marks, card: cardFacts, term: termFacts } = outputs(built);
    expect(marks.map(({ facts }) => facts)).toEqual([['s3.first'], ['s3.second', 's3.minor'], ['s3.first']]);
    expect(marks[0]).toEqual({ start: body.indexOf(FIRST), end: at(FIRST), facts: ['s3.first'] });
    expect(marks[2]).toEqual({ row: true, start: body.indexOf(ROW), end: at(ROW), at: at('| 標準の保存先'), facts: ['s3.first'] });
    expect(cardFacts).toEqual(['s3.first', 's3.second']);
    expect(termFacts).toEqual(['s3.second']);
  });

  it('対応のない教材には欄を足さない', () => {
    const built = build({ data: links({ cheatsheets: {}, flashcards: {}, glossary: {} }) });
    expect(built.output('docs')[0]).not.toHaveProperty('marks');
    expect(built.output('flashcards')[0].cards[0]).not.toHaveProperty('facts');
    expect(built.output('glossary')[0]).not.toHaveProperty('facts');
  });
});

describe('エラーにする対応（ビルドも止まる）', () => {
  const answered = links();
  answered.flashcards[card.id].answer = ['s3.minor'];
  const unknownFact = withMarks(([first]) => [{ ...first, facts: ['s3.nothing'] }]);
  unknownFact.facts['s3.nothing'] = '0123456789ab';
  const unhashed = links();
  delete unhashed.facts['s3.minor'];
  it.each([
    ['1 つの印に同じ事実が 2 つ', withMarks(([first]) => [{ ...first, facts: ['s3.first', 's3.first'] }]), /同じ事実が 2 つ以上/],
    ['知らない区分', links({ labs: {} }), /定義にないキー|Unrecognized/],
    ['行でない印の at', withMarks(([first]) => [{ ...first, at: first.end }]), /at は、表の行/],
    ['ない早見表', links({ cheatsheets: { 'cheatsheet-none': links().cheatsheets[front.id] } }), /cheatsheet-none: この早見表はありません/],
    ['ないカード', links({ flashcards: { 'fc-tst-999': links().flashcards[card.id] } }), /fc-tst-999: このカードはありません/],
    ['ない用語', links({ glossary: { ない語: links().glossary[term.term] } }), /ない語: この用語はありません/],
    ['ない事実', unknownFact, /図鑑にない事実を指しています: s3\.nothing/],
    ['ハッシュのない事実', unhashed, /ハッシュが facts にありません: s3\.minor/],
    ['カードの answer が facts にない', answered, /answer の事実が facts にありません: s3\.minor/],
    ['位置が本文の外', withMarks(([first]) => [{ ...first, end: body.length + 1 }]), /位置が本文の外/],
    ['tail が 1 字ずれる', withMarks(([first]) => [{ ...first, end: first.end - 1 }]), /tail が本文と合いません/],
    ['印が重なる', withMarks(([first, second]) => [first, { ...second, start: second.start - 3 }]), /範囲が重なっています/],
    ['並びが違う', withMarks(([first, second]) => [second, first]), /本文の順に並んでいません/],
  ])('%s', (_name, data, message) => {
    const found = messages({ data });
    expect(found.join('\n')).toMatch(message);
    expect(found.every((m) => m.startsWith('error'))).toBe(true);
    expect(build({ data }).ok).toBe(false);
  });

  it('文字は合っていても画面に置けない位置は、ビルドが止める', () => {
    const heading = withMarks(() => [sentence('選び方', ['s3.first'], '選び方')]);
    expect(messages({ data: heading })).toEqual([]);
    const built = build({ data: heading });
    expect(built.ok).toBe(false);
    expect(built.errors.join('\n')).toMatch(/画面に置けません.*見出し/);
  });
});

describe('警告にして、出さない対応', () => {
  it('対応を作ったあとに本文が変わった教材は、位置を見ずに、印を全部外す', () => {
    const text = body.replace('標準の保存先に', '既定の保存先に');
    const material = materialStatus({ cheatsheets: { [front.id]: rec(materialHash('cheatsheets', { ...front, body: text })) } });
    expect(messages({ text, material })).toEqual([expect.stringMatching(/^warning: 早見表 cheatsheet-storage-test: 対応を作ったあとに内容が変わりました/)]);
    expect(outputs(build({ text, material })).marks).toBeUndefined();
  });

  it('検証済みでない教材・カード・用語には出さない', () => {
    const material = {};
    expect(messages({ material })).toHaveLength(3);
    expect(outputs(build({ material }))).toEqual({ marks: undefined, card: undefined, term: undefined });
  });

  it('中身が変わった事実は、検証済みに戻っていても外し、空になった印も外す', () => {
    const facts = [FACTS[0], { ...FACTS[1], text: `${FACTS[1].text}あとから足した説明である。` }, FACTS[2]];
    expect(messages({ facts })).toHaveLength(3); // 教材ごとに 1 行
    const out = outputs(build({ facts }));
    expect(out.marks.map((m) => m.facts)).toEqual([['s3.first'], ['s3.minor'], ['s3.first']]);
    expect(out.card).toEqual(['s3.first']);
    expect(out.term).toBeUndefined();
  });

  it('検証済みでなくなった事実を外し、出さないサービスの事実も外す', () => {
    const catalog = catalogStatus(FACTS, { 's3.first': rec(catalogHash('fact', FACTS[0]), 'needs-fix') });
    expect(outputs(build({ catalog })).marks.map((m) => m.facts)).toEqual([['s3.second', 's3.minor']]);
    const hidden = catalogStatus(FACTS, { s3: rec(catalogHash('entry', entry), 'rejected') });
    expect(outputs(build({ catalog: hidden }))).toEqual({ marks: undefined, card: undefined, term: undefined });
  });
});

describe('coverage', () => {
  const coverage = (opts) => computeMaterialCoverage(loaded(opts));
  it('画面に出す対応だけを到達に数え、想起にはカードの答えだけを数える', () => {
    const { facts, factLinks } = coverage();
    expect(facts.reach.tier1).toEqual({ total: 2, reached: 2, percent: 100 });
    expect(facts.recall.tier1).toEqual({ total: 2, reached: 1, percent: 50 });
    expect(factLinks.rows.find((r) => r.section === 'cheatsheets')).toEqual({
      section: 'cheatsheets', materials: 1, total: 1, marks: 3, perMaterial: { median: 3, max: 3 }, perMark: { median: 1, max: 2 }, facts: 3, core: 2,
    });
    expect(factLinks.all).toMatchObject({ materials: 3, total: 3, marks: 5, core: 2 });
    expect(coverage({ material: {} }).facts.reach.tier1.reached).toBe(0);
  });
});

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
import { questionLinkHash } from '../../../scripts/lib/fact-links.mjs';
import { MOCK_COMPOSITION } from '../../../scripts/lib/pools.mjs';
import { placeQuestionMarks } from '../../../scripts/lib/question-marks.mjs';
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
function fixture({ data = links(), questions = [], review = {}, text = body, facts = FACTS, material = materialStatus(), catalog = catalogStatus(facts) } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saa-fact-links-'));
  tmp.push(root);
  const contentDir = path.join(root, 'content', 'saa-c03');
  const files = {
    'blueprint.json': read('blueprint.json'), 'services.json': read('services.json'), 'review-status.json': review,
    ...Object.fromEntries(questions.map((q) => [`questions/${q.pool === 'basics' ? 'basics' : 'd1/1.1'}/${q.id}.json`, q])),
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

const part1 = '最初の説明です。';
const part2 = '次の説明です。';
const explanation = part1 + part2 + '\n\n' + '最後の段落では保存先を選ぶ理由と補足を説明します。'.repeat(3);
const question = {
  ...JSON.parse(read('questions/d1/1.1/saa-1.1-ex-001.json')),
  services: ['Amazon S3'], explanation, factRefs: ['s3.extra'], lessonRefs: [],
};
const qFacts = [...FACTS, fact('s3.extra'), fact('s3.mock'), fact('s3.legacy')];
const mark1 = { start: 0, end: part1.length, tail: part1, facts: ['s3.first'] };
const mark2 = { start: part1.length, end: part1.length + part2.length, tail: part2, facts: ['s3.second'] };
const recordFor = (q, over = {}) => ({
  hash: questionLinkHash(q), options: { a: ['s3.first'], c: ['s3.second'] }, marks: [mark2], answer: ['s3.second'], ...over,
});
function questionFixture(over = {}, questions = [question]) {
  const data = links({
    facts: Object.fromEntries(qFacts.map((f) => [f.id, catalogHash('fact', f)])),
    cheatsheets: {}, flashcards: {}, glossary: {},
    questions: { [question.id]: recordFor(question, over) },
  });
  const review = Object.fromEntries(questions.map((q) => [q.id, { status: 'verified', checkedAt: '2026-12-02' }]));
  return { data, questions, review, facts: qFacts };
}

describe('問題の理由と解説の対応', () => {
  it('ハッシュは問題文、選択肢の全項目、解説だけで決まる', () => {
    const hash = questionLinkHash(question);
    expect(hash).toMatch(/^[0-9a-f]{12}$/);
    expect(questionLinkHash({ ...question, tags: [], references: [], keyPoints: [], factRefs: [] })).toBe(hash);
    for (const field of ['stem', 'explanation']) expect(questionLinkHash({ ...question, [field]: '変更' })).not.toBe(hash);
    for (const field of ['id', 'text', 'correct', 'rationale']) {
      const options = question.options.map((o, i) => i === 0 ? { ...o, [field]: field === 'correct' ? !o.correct : '変更' } : o);
      expect(questionLinkHash({ ...question, options })).not.toBe(hash);
    }
  });

  it.each([
    ['空の記録', { options: {}, marks: [], answer: [] }],
    ['選択肢に 0 件', { options: { a: [] } }],
    ['選択肢に 4 件', { options: { a: qFacts.slice(0, 4).map((f) => f.id) } }],
    ['選択肢に同じ事実', { options: { a: ['s3.first', 's3.first'] } }],
    ['解説に同じ事実', { marks: [{ ...mark1, facts: ['s3.first', 's3.first'] }] }],
    ['解説に 4 件', { marks: [{ ...mark1, facts: qFacts.slice(0, 4).map((f) => f.id) }] }],
    ['決め手に同じ事実', { answer: ['s3.second', 's3.second'] }],
    ['決め手に 4 件', { answer: qFacts.slice(0, 4).map((f) => f.id) }],
    ['表の印', { marks: [{ ...mark2, row: true, at: mark2.end }] }],
    ['選択肢の範囲外', { options: { g: ['s3.first'] } }],
  ])('スキーマで断る（%s）', (_name, over) => {
    const opts = questionFixture(over);
    expect(schema.FactLinksSchema.safeParse(opts.data).success).toBe(false);
    expect(issues(opts)).toContainEqual(expect.objectContaining({ level: 'error', code: 'fact-links' }));
  });

  it.each([
    ['ない選択肢', { options: { f: ['s3.first'] } }, /選択肢はありません: f/],
    ['ない事実', { options: { a: ['s3.none'] } }, /図鑑にない事実/],
    ['対応にない決め手', { answer: ['s3.extra'] }, /answer の事実/],
    ['位置が解説の外', { marks: [{ ...mark1, end: explanation.length + 1 }] }, /解説の外/],
    ['段落をまたぐ', { marks: [{ ...mark1, end: explanation.length, tail: '説明します。' }] }, /段落/],
    ['文の途中', { marks: [{ ...mark2, start: mark2.start + 1 }] }, /始めの位置が文の途中/],
    ['文の途中で終わる', { marks: [{ ...mark1, end: 3, tail: part1.slice(0, 3) }] }, /終わりの位置が文の途中/],
    ['末尾の違い', { marks: [{ ...mark2, tail: '異なります。' }] }, /tail/],
    ['重なる範囲', { marks: [{ ...mark2, start: 0 }, mark2] }, /重なって/],
    ['順が逆', { marks: [mark2, mark1] }, /順に並んで/],
  ])('%s は検査もビルドも止める', (_name, over, message) => {
    const opts = questionFixture(over);
    expect(issues(opts)).toContainEqual(expect.objectContaining({ level: 'error', code: 'fact-links', message: expect.stringMatching(message) }));
    expect(build(opts).ok).toBe(false);
  });

  it('文の終わりのあとの閉じ括弧までを、1 つの文として印を置ける', () => {
    const text = '【S3 を使います。】次に設定を確認します。';
    const end = text.indexOf('次に');
    expect(placeQuestionMarks(text, [{ start: 0, end, tail: '使います。】' }, { start: end, end: text.length, tail: '確認します。' }]).problems).toEqual([]);
  });

  it.each(['】', '」', ')', ' 」'])('閉じ括弧「%s」の手前で終わる印と、そこから始まる印は断る', (closer) => {
    const text = `S3 を使います。${closer}次に設定を確認します。`;
    const split = text.indexOf(closer);
    expect(placeQuestionMarks(text, [{ start: 0, end: split }]).problems).toEqual([expect.stringMatching(/終わりの位置が文の途中/)]);
    expect(placeQuestionMarks(text, [{ start: split, end: text.length }]).problems).toEqual([expect.stringMatching(/始めの位置が文の途中/)]);
    expect(placeQuestionMarks(text, [{ start: 0, end: split + closer.length }]).problems).toEqual([]);
  });

  it('ない問題とハッシュのない事実を断る', () => {
    expect(messages(questionFixture({}, [])).join()).toMatch(/この問題はありません/);
    const opts = questionFixture();
    delete opts.data.facts['s3.first'];
    expect(messages(opts).join()).toMatch(/ハッシュが facts にありません: s3.first/);
  });

  it('問題のファイルの形が違うときは、そのエラーだけを出し、対応の問題がないとは言わない', () => {
    const broken = questionFixture({}, [{ ...question, difficulty: '形が違う' }]);
    expect(messages(broken).join()).not.toMatch(/この問題はありません/);
    const { ok, errors } = build(broken);
    expect(ok).toBe(false);
    expect(JSON.stringify(errors)).not.toMatch(/この問題はありません/);
  });

  it('演習・基礎・模試は本文だけに印が入り、一覧・対応のない問題には入らない', () => {
    const mock = { ...question, id: 'saa-1.1-ex-002', pool: 'mockA' };
    const basics = { ...question, id: 'saa-basics-ex-001', domain: 0, taskStatement: 'basics', knowledgeRefs: ['basics-K1'], pool: 'basics' };
    const opts = questionFixture({}, [question, mock, basics, { ...question, id: 'saa-1.1-ex-003' }]);
    for (const q of [mock, basics]) opts.data.questions[q.id] = recordFor(q);
    expect(messages(opts)).toEqual([]);
    const built = build(opts);
    expect(built.errors).toEqual([]);
    for (const key of ['practice-d1', 'basics', 'mock-a']) {
      expect(built.output(key)[0].factLinks).toEqual({
        options: { a: ['s3.first'], c: ['s3.second'] },
        marks: [{ start: mark2.start, end: mark2.end, facts: ['s3.second'] }],
      });
    }
    expect(built.output('practice-d1')[1]).not.toHaveProperty('factLinks');
    for (const row of built.output('index')) expect(row).not.toHaveProperty('factLinks');
  });

  it('古い形式を読める。本文の変更後は位置を見ずに外し、未検証の問題も外す', () => {
    const old = questionFixture();
    delete old.data.questions;
    expect(messages(old)).toEqual([]);
    expect(build(old).output('practice-d1')[0]).not.toHaveProperty('factLinks');
    const changed = questionFixture({}, [{ ...question, explanation: '変更後の説明です。'.repeat(10) }]);
    const pending = { ...questionFixture(), review: {} };
    for (const opts of [changed, pending]) {
      expect(issues(opts)).toEqual([expect.objectContaining({ level: 'warning', code: 'fact-links-stale' })]);
      expect(build(opts).output('practice-d1')[0]).not.toHaveProperty('factLinks');
    }
  });

  it('変更・未検証の事実だけを外し、空の選択肢・文・決め手・問題を残さない。外した事実は factRefs からも外す', () => {
    const opts = questionFixture({}, [{ ...question, factRefs: ['s3.first', 's3.second'] }]);
    opts.facts = qFacts.map((f) => f.id === 's3.second' ? { ...f, text: f.text + '追記。' } : f);
    expect(issues(opts)).toEqual([expect.objectContaining({ level: 'warning', code: 'fact-links-stale-fact' })]);
    expect(build(opts).output('practice-d1')[0]).toMatchObject({ factLinks: { options: { a: ['s3.first'] }, marks: [] }, factRefs: ['s3.first'] });
    expect(computeMaterialCoverage(loaded(opts)).facts.recall.tier1.reached).toBe(0);
    opts.catalog = catalogStatus(opts.facts);
    delete opts.catalog['s3.first'];
    expect(issues(opts)).toHaveLength(1);
    for (const key of ['factLinks', 'factRefs']) expect(build(opts).output('practice-d1')[0]).not.toHaveProperty(key);
    expect(computeMaterialCoverage(loaded(opts)).facts).toMatchObject({ reach: { tier1: { reached: 0 } }, recall: { tier1: { reached: 0 } } });
  });

  it('外した事実は、問題の文が変わっても、未検証に戻っても factRefs から戻さない。問題ファイルに書かれた数は変えない', () => {
    const referred = { ...question, factRefs: ['s3.first', 's3.second'] };
    const changed = questionFixture({}, [{ ...referred, explanation: '変更後の説明です。'.repeat(10) }]);
    const pending = { ...questionFixture({}, [referred]), review: {} };
    for (const opts of [changed, pending]) {
      opts.facts = qFacts.map((f) => f.id === 's3.second' ? { ...f, text: f.text + '追記。' } : f);
      expect(build(opts).output('practice-d1')[0]).toMatchObject({ factRefs: ['s3.first'] });
      expect(computeMaterialCoverage(loaded(opts)).facts).toMatchObject({ recall: { tier1: { reached: 1 } }, questionFacts: 2 });
    }
  });

  it('誤答の理由と補足は到達だけ、決め手は想起にも数え、対応がない問題だけ factRefs を使う', () => {
    const mock = { ...question, id: 'saa-1.1-ex-002', pool: 'mockA' };
    const legacy = { ...question, id: 'saa-1.1-ex-003', factRefs: ['s3.legacy'] };
    const hidden = { ...question, id: 'saa-1.1-ex-004', pool: 'mockC' };
    const opts = questionFixture({ options: { a: ['s3.first'] }, marks: [mark2] }, [question, mock, legacy, hidden]);
    opts.data.questions[mock.id] = recordFor(mock, { options: { c: ['s3.mock'] }, marks: [], answer: ['s3.mock'] });
    opts.data.questions[hidden.id] = recordFor(hidden, { options: { c: ['s3.extra'] }, marks: [], answer: ['s3.extra'] });
    const { facts, factLinks } = computeMaterialCoverage(loaded(opts));
    expect(facts.reach.tier1).toEqual({ total: 5, reached: 4, percent: 80 });
    expect(facts.recall.tier1.reached).toBe(3);
    expect(facts.recall.tier1WithoutMocks.reached).toBe(2);
    expect(factLinks.rows.find((r) => r.section === 'questions')).toEqual({
      section: 'questions', materials: 2, total: 3, marks: 3, perMaterial: { median: 1.5, max: 2 }, perMark: { median: 1, max: 1 }, facts: 3, core: 3,
    });
    expect(facts.questionFacts).toBe(2);
    delete opts.data.questions[mock.id];
    const fallback = computeMaterialCoverage(loaded(opts)).facts;
    expect(fallback.recall.tier1.reached).toBe(3);
    expect(fallback.recall.tier1WithoutMocks.reached).toBe(2);
  });

  it.each([
    ['65 問を組めるときは出題する問題だけ', true, 1],
    ['準備中は未検証を含む問題', false, 3],
  ])('保留模試 A は%sを到達と想起に数える', (_name, ready, reached) => {
    const selected = { ...question, pool: 'mockA', factRefs: [] };
    const reserve = { ...selected, id: 'saa-1.1-ex-099' };
    const pending = { ...selected, id: 'saa-1.1-ex-002', factRefs: ['s3.extra'] };
    const opts = questionFixture({ options: { a: ['s3.mock'] }, marks: [], answer: ['s3.mock'] }, [selected, reserve, pending]);
    opts.data.questions[reserve.id] = recordFor(reserve, { options: { a: ['s3.legacy'] }, marks: [], answer: ['s3.legacy'] });
    delete opts.review[pending.id];
    const content = loaded(opts);
    for (const [domain, need] of Object.entries(MOCK_COMPOSITION)) {
      const taskStatement = `${domain}.1`;
      const count = need - (domain === '1' || (domain === '4' && !ready) ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const id = `saa-${taskStatement}-ex-${String(i + 10).padStart(3, '0')}`;
        content.questions.push({ data: { ...selected, id, domain: Number(domain), taskStatement } });
        content.reviewStatus.data[id] = { status: 'verified' };
      }
    }
    const questionRefs = [selected.id, reserve.id, pending.id];
    const listItem = { id: 'test', name: '確認用', questionRefs };
    content.coverageLists = { data: { comparisons: [listItem], patterns: [listItem], pitfalls: [listItem] } };
    const { facts, lists, factLinks } = computeMaterialCoverage(content);
    expect(facts.reach.tier1.reached).toBe(reached);
    expect(facts.recall.tier1.reached).toBe(reached);
    expect(facts.recall.tier1WithoutMocks.reached).toBe(0);
    expect(factLinks.rows.find((r) => r.section === 'questions')).toMatchObject({ materials: ready ? 1 : 2 });
    for (const list of [lists.comparisons, lists.patterns, lists.pitfalls]) {
      expect(list.rows[0].questions).toBe(reached);
    }
  });
});

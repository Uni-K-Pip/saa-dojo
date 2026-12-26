// 文（表は行）・カード・用語・問題と、そのもとになった図鑑の事実の対応（content/saa-c03/fact-links.json）の共通処理。
// 画面に出してよい対応を選ぶ関数を 1 つ（checkFactLinks）にして、validate・ビルド・coverage が同じ物を使う。
// 形は schema.mjs の FactLinksSchema。設計は docs/learning-design.md の 6 章（【L-19】）。
import crypto from 'node:crypto';
import { placeOptionMarks, placeQuestionMarks } from './question-marks.mjs';
import { catalogHash, effectiveStatus, stableStringify } from './catalog.mjs';
import { MATERIAL_SECTIONS, materialHash, materialHashInput, materialKeyOf, materialStatuses } from './material-status.mjs';

export const FACT_LINKS_FILE = 'fact-links.json';
/** 本文の中に印を置く区分と、下に 1 行を置く区分 */
export const MARKED_SECTIONS = ['lessons', 'cheatsheets', 'guides'];
export const LISTED_SECTIONS = ['flashcards', 'glossary'];
const HIDDEN = new Set(['needs-fix', 'rejected']);
const LISTED_MAX = 5; // 警告に並べる id の数

// 記法の記号（強調・コード・リンク・引用・表の区切り・エスケープ）と空白を除いた文字。位置のずれを見るだけなので、
// 画面に出る記号も両方から同じように除く。画面と同じ解析での確かめは、ビルドが行う（app/src/components/fact-marks.mjs）
const plain = (text) => text
  .replace(/\]\((?:\\.|[^()\\]|\((?:\\.|[^()\\])*\))*\)/g, '')
  .replace(/&(amp|lt|gt|quot);/g, (_m, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[name])
  .replace(/[\s*_`~[\]>|\\]+/g, '');

/** 問題の対応を作り直すのは、問題文・選択肢（理由を含む）・解説を直したときだけ。 */
export function questionLinkHash({ stem, options, explanation }) {
  const subject = { stem, options: options.map(({ id, text, correct, rationale }) => ({ id, text, correct, rationale })), explanation };
  return crypto.createHash('sha256').update(stableStringify(subject)).digest('hex').slice(0, 12);
}

/** 印を置く位置 */
export const markPoint = (mark) => mark.at ?? mark.end;

/** 本文と印の位置の食い違い。本文が対応を作った時と同じ（ハッシュが合う）ときだけ呼ぶ */
function positionProblems(body, marks) {
  const problems = [];
  let previous = null;
  for (const [i, mark] of marks.entries()) {
    const { start, end, row, tail } = mark;
    const at = markPoint(mark);
    const where = `marks[${i}]（${start}〜${end}「${tail}」）`;
    if (start >= end || end > body.length || at <= start || at > end) {
      problems.push(`${where}: 位置が本文の外か、始めと終わりが逆です（本文は ${body.length} 字）`);
      continue;
    }
    if (row && body.slice(start, end).includes('\n')) problems.push(`${where}: 表の行の範囲に改行があります`);
    const before = plain(body.slice(body.lastIndexOf('\n\n', at - 1) + 1, at));
    if (/\s/.test(body[at - 1]) || !before.endsWith(plain(tail))) problems.push(`${where}: tail が本文と合いません（本文は「${body.slice(Math.max(0, at - 12), at).replace(/\s+/g, ' ')}」）`);
    if (previous && start < previous.start) problems.push(`${where}: 印が本文の順に並んでいません`);
    else if (previous && start < previous.end) problems.push(`${where}: 前の印と範囲が重なっています`);
    previous = mark;
  }
  return problems;
}

const listOf = (ids) => ids.slice(0, LISTED_MAX).join(', ') + (ids.length > LISTED_MAX ? ` ほか ${ids.length - LISTED_MAX} 件` : '');

/**
 * 対応の検査と、画面に出してよい対応。
 *   data: スキーマに通った fact-links.json の中身（なければ null）
 *   items: existingMaterialItems の値、materialStatus: material-status.json の中身
 *   questions: [{ rel, data }]、reviewStatus: review-status.json の中身
 *   catalogEntries: [{ data }]、catalogStatus: catalog-status.json の中身
 *   presentIds: 区分ごとの鍵の集合（ファイルはあるがスキーマに通らなかった教材を含む。省略可）
 * 戻り値: { issues: [{ level, code, rel, message }], links, droppedRefs }
 *   links は区分ごとの Map。lessons・cheatsheets・guides は id → [{ start, end, at?, row?, facts }]、
 *   flashcards は id → { facts, answer }、glossary は用語 → { facts }、questions は id → { options, marks, answer }。
 *   検証済みでない教材、対応を作ったあとに変わった教材、変わったか検証済みでなくなった事実は入らない
 *   droppedRefs は、問題の id → 対応から外した事実の集合（問題そのものの factRefs からも外すため。withoutDroppedRefs に渡す）
 */
export function checkFactLinks({ data, items, materialStatus, questions = [], reviewStatus, catalogEntries, catalogStatus, presentIds = {} }) {
  const issues = [];
  const links = Object.fromEntries([...MARKED_SECTIONS, ...LISTED_SECTIONS, 'questions'].map((section) => [section, new Map()]));
  const droppedRefs = new Map();
  if (!data) return { issues, links, droppedRefs };
  const error = (message) => issues.push({ level: 'error', code: 'fact-links', rel: FACT_LINKS_FILE, message });
  const warn = (code, message) => issues.push({ level: 'warning', code, rel: FACT_LINKS_FILE, message });

  // 今も出してよい事実: 検証済みで、対応を作った時と中身が同じ。エントリごと出さないサービスの事実は、画面で開けないので外す
  const known = new Set();
  const usable = new Set();
  for (const { data: entry } of catalogEntries) {
    const hidden = HIDDEN.has(effectiveStatus(catalogStatus, entry.id, 'entry', entry).status);
    for (const fact of entry.facts) {
      known.add(fact.id);
      if (!hidden && data.facts[fact.id] === catalogHash('fact', fact) && effectiveStatus(catalogStatus, fact.id, 'fact', fact).status === 'verified') usable.add(fact.id);
    }
  }
  const unknown = Object.keys(data.facts).filter((id) => !known.has(id));
  if (unknown.length) error(`facts: 図鑑にない事実があります: ${listOf(unknown)}`);

  const keep = (ids) => ids.filter((id) => usable.has(id));
  const keepMarks = (marks) => marks.flatMap(({ tail: _tail, facts, ...place }) => {
    const kept = keep(facts);
    return kept.length ? [{ ...place, facts: kept }] : [];
  });

  for (const section of Object.keys(links)) {
    const records = Object.entries(data[section] ?? {});
    if (!records.length) continue;
    const question = section === 'questions';
    const marked = MARKED_SECTIONS.includes(section);
    const label = question ? '問題' : MATERIAL_SECTIONS[section].label;
    const rows = question ? questions : items[section];
    const byKey = new Map(rows.map((item) => [materialKeyOf(section, item.data), item]));
    const statuses = question ? null : materialStatuses(materialStatus, section, rows);
    for (const [key, record] of records) {
      const name = `${section}.${key}`;
      const pointed = new Set(record.facts ?? record.marks.flatMap((mark) => mark.facts));
      if (question) for (const id of Object.values(record.options).flat()) pointed.add(id);
      const used = [...new Set([...pointed, ...(record.answer ?? [])])];
      const missing = used.filter((id) => !known.has(id));
      if (missing.length) error(`${name}: 図鑑にない事実を指しています: ${listOf(missing)}`);
      const unhashed = used.filter((id) => known.has(id) && !Object.hasOwn(data.facts, id));
      if (unhashed.length) error(`${name}: 事実のハッシュが facts にありません: ${listOf(unhashed)}`);
      const outside = (record.answer ?? []).filter((id) => !pointed.has(id));
      if (outside.length) error(`${name}: answer の事実が ${question ? 'options と marks' : 'facts'} にありません: ${listOf(outside)}`);

      const item = byKey.get(key);
      if (!item) {
        if (!presentIds[section]?.has(key)) error(`${name}: この${label}はありません`);
        continue;
      }
      if (question) {
        if (missing.length || unhashed.length || outside.length) continue;
        const { missing: missingOptions } = placeOptionMarks(item.data.options.map((o) => o.id), record.options);
        if (missingOptions.length) {
          error(`${name}: この選択肢はありません: ${listOf(missingOptions)}`);
          continue;
        }
      }
      const dropped = used.filter((id) => Object.hasOwn(data.facts, id) && known.has(id) && !usable.has(id));
      // 問題の文があとで変わっても、確かめ直すまで、外した事実を factRefs から戻さない
      if (question && dropped.length) droppedRefs.set(key, new Set(dropped));
      const hash = question ? questionLinkHash(item.data) : materialHash(section, materialHashInput(section, item));
      if (record.hash !== hash) {
        warn('fact-links-stale', `${label} ${key}: 対応を作ったあとに内容が変わりました。作り直すまで、くわしい説明の印を出しません`);
        continue;
      }
      if (marked || question) {
        const problems = question ? placeQuestionMarks(item.data.explanation, record.marks).problems : positionProblems(item.body, record.marks);
        for (const message of problems) error(`${name}: ${message}`);
        if (problems.length) continue;
      }
      const status = question ? reviewStatus?.[key]?.status : statuses.get(key).status;
      if (status !== 'verified') {
        warn('fact-links-stale', `${label} ${key}: 検証済みではありません。検証済みになるまで、くわしい説明の印を出しません`);
        continue;
      }
      if (dropped.length) warn('fact-links-stale-fact', `${label} ${key}: 対応を作ったあとに変わったか、検証済みでなくなった事実 ${dropped.length} 件を、くわしい説明から外します: ${listOf(dropped)}`);
      if (question) {
        const options = Object.fromEntries(Object.entries(record.options).map(([id, facts]) => [id, keep(facts)]).filter(([, facts]) => facts.length));
        const marks = keepMarks(record.marks);
        if (Object.keys(options).length || marks.length) links.questions.set(key, { options, marks, answer: keep(record.answer) });
      } else if (marked) {
        const marks = keepMarks(record.marks);
        if (marks.length) links[section].set(key, marks);
      } else {
        const facts = keep(record.facts);
        if (facts.length) links[section].set(key, record.answer ? { facts, answer: keep(record.answer) } : { facts });
      }
    }
  }
  return { issues, links, droppedRefs };
}

/** 問題の factRefs から、対応から外した事実を除く。印が全部外れた問題で、同じ事実を、画面の一覧と集計に戻さない */
export function withoutDroppedRefs(question, droppedRefs) {
  const dropped = droppedRefs.get(question.id);
  if (!dropped || !question.factRefs) return question;
  const factRefs = question.factRefs.filter((id) => !dropped.has(id));
  return { ...question, factRefs: factRefs.length ? factRefs : undefined };
}

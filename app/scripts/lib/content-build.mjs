// コンテンツの読み込み・検証・分割出力。
// 検証に使うスキーマ（リポジトリ直下の scripts/lib/schema.mjs）は引数で受け取る。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';
import { buildServiceIndex, normName, registrySummary } from '../../../scripts/lib/service-registry.mjs';
import { existingMaterialItems, isExistingShown, materialKeyOf } from '../../../scripts/lib/material-status.mjs';
import { simReadingItems } from '../../../scripts/lib/sim.mjs';
import { buildCatalogOutputs, checkCatalogForBuild } from './catalog-build.mjs';
import { buildDiagramOutputs, checkDiagramsForBuild } from './diagram-build.mjs';
import { buildArtifactOutputs, checkArtifactsForBuild } from './artifact-build.mjs';
import { buildSimOutputs, checkSimsForBuild } from './sim-build.mjs';
import { checkMaterialsForBuild, excludedRefWarnings, existingStatuses } from './material-build.mjs';
import { factMarkProblems, inspectMarkdown } from './markdown-crosscheck.mjs';
import { placeOptionMarks, placeQuestionMarks } from '../../../scripts/lib/question-marks.mjs';
import { FACT_LINKS_FILE, MARKED_SECTIONS, checkFactLinks, withoutDroppedRefs } from '../../../scripts/lib/fact-links.mjs';
import { CourseSchema } from '../../../scripts/lib/course.mjs';
import { buildCourseOutput, checkCourseForBuild } from './course-build.mjs';
import { labPatternTexts } from '../../../scripts/lib/lab-pattern.mjs';
import { buildLabPatternOutputs, checkLabsAndPatternsForBuild } from './lab-pattern-build.mjs';
import { PRECACHE_MAX_BYTES } from './precache-limit.mjs';
import { HELD_OUT_POOLS, isHeldOutPool, isMockShown, mockFileKey } from '../../../scripts/lib/pools.mjs';

export const FORMAT = 'saa-dojo-content';
export const FORMAT_VERSION = 1;
export const HIDDEN_STATUSES = new Set(['needs-fix', 'rejected']);
const IGNORED_FILES = new Set(['.gitkeep', '.DS_Store', 'Thumbs.db']);
// 本文中の問題 ID（レッスンの「確認問題」節など）
const QUESTION_ID_IN_TEXT = /saa-(?:basics|[1-4]\.[1-5])-[a-z][a-z0-9]{0,5}-\d{3}/g;

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- ファイルの走査 ----------
export function walkFiles(dir, rel = '') {
  const out = [];
  const entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
  entries.sort((a, b) => cmp(a.name, b.name));
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkFiles(dir, r));
    else if (!IGNORED_FILES.has(e.name)) out.push(r);
  }
  return out;
}

export function readContentFiles(contentDir) {
  return walkFiles(contentDir).map((rel) => ({
    rel,
    text: fs.readFileSync(path.join(contentDir, ...rel.split('/')), 'utf8'),
  }));
}

// content/saa-c03 からの相対パスを種類に分類する。規則に合わなければ null。
export function classify(rel) {
  const p = rel.split('/');
  const n = p.length;
  const file = p[n - 1];
  const ext = path.posix.extname(file);
  const domainDir = /^d([1-4])$/.exec(p[1] ?? '');
  if (rel === 'blueprint.json') return { kind: 'blueprint' };
  if (rel === 'course.json') return { kind: 'course' };
  if (rel === 'services.json') return { kind: 'registry' };
  if (rel === 'review-status.json') return { kind: 'review-status' };
  if (rel === 'catalog-status.json') return { kind: 'catalog-status' };
  if (rel === 'catalog-needs.json') return { kind: 'catalog-needs' };
  if (rel === 'material-status.json') return { kind: 'material-status' };
  if (rel === FACT_LINKS_FILE) return { kind: 'fact-links' };
  if (rel === 'coverage-lists.json') return { kind: 'coverage-lists' }; // coverage の入力。ビルドは読まない（検査は validate）
  if (p[0] === 'catalog' && n === 3 && ext === '.json') {
    if (p[1] === 'services') return { kind: 'catalog-entry' };
    if (p[1] === 'comparisons') return { kind: 'catalog-comparison' };
  }
  if (p[0] === 'diagrams' && n === 2 && ext === '.json') return { kind: 'diagram' };
  if (p[0] === 'artifacts' && n === 2 && ext === '.json') return { kind: 'artifact' };
  if (p[0] === 'sims' && n === 3 && ext === '.json') return { kind: 'sim', sim: p[1] };
  if (p[0] === 'labs' && n === 2 && ext === '.md') return { kind: 'lab' };
  if (p[0] === 'patterns' && n === 2 && ext === '.md') return { kind: 'pattern' };
  if (p[0] === 'questions' && ext === '.json') {
    if (n === 3 && p[1] === 'basics') return { kind: 'question' };
    if (n === 4 && domainDir && /^[1-4]\.[1-5]$/.test(p[2])) return { kind: 'question' };
  }
  if (p[0] === 'lessons' && ext === '.md' && n === 3 && (p[1] === 'basics' || domainDir)) return { kind: 'lesson' };
  if (p[0] === 'flashcards' && n === 2 && ext === '.json') return { kind: 'deck' };
  if (p[0] === 'glossary' && n === 2 && ext === '.json') return { kind: 'glossary' };
  if (p[0] === 'cheatsheets' && n === 2 && ext === '.md') return { kind: 'doc', docKind: 'cheatsheet' };
  if (p[0] === 'guides' && n === 2 && ext === '.md') return { kind: 'doc', docKind: 'guide' };
  return null;
}

export function parseFrontMatter(text) {
  const m = /^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { error: '先頭に YAML front matter がありません' };
  const doc = YAML.parseDocument(m[1] ?? '');
  if (doc.errors.length > 0) return { error: `front matter の YAML が不正です: ${doc.errors[0].message.split('\n')[0]}` };
  const data = doc.toJS();
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { error: 'front matter がキーと値の組になっていません' };
  }
  return { data, body: text.slice(m[0].length) };
}

function zodMessages(error) {
  return error.issues.map((i) => `${i.path.length ? i.path.join('.') : '(全体)'}: ${i.message}`);
}

// ---------- 読み込みと検証 ----------
export function parseContent(files, schema) {
  const errors = [];
  const warnings = [];
  const err = (rel, msg) => errors.push(`${rel}: ${msg}`);
  const warn = (rel, msg) => warnings.push(`${rel}: ${msg}`);
  const parsed = {
    blueprint: null,
    course: null,
    registry: null, // サービス台帳（services.json）。なければ services 欄の表記をそのまま出力する
    questions: [],
    lessons: [],
    docs: [],
    decks: [],
    glossaries: [],
    reviewStatus: {},
    reviewStatusPresent: false,
    // サービス図鑑のエントリ・比較・検証状態。catalog-needs.json は検査だけで出力しない
    catalogEntries: [],
    catalogComparisons: [],
    catalogStatus: {},
    catalogStatusPresent: false,
    catalogNeeds: null,
    // 図（content/saa-c03/diagrams）。スキーマに通ったものだけ
    diagrams: [],
    // 教材の検証状態（material-status.json）。なければ、どの図も未検証
    materialStatus: null,
    materialStatusPresent: false,
    // 文と図鑑の事実の対応（fact-links.json）。なければ、くわしい説明の印を出さない
    factLinks: null,
    // 実物（content/saa-c03/artifacts）。スキーマに通ったものだけ
    artifacts: [],
    labs: [],
    patterns: [],
    sims: [],
    simreads: simReadingItems(),
    // 区分ごとのファイル名（スキーマに通らなかったものを含む。検証状態の記録の検査で使う）
    materialStems: {
      diagrams: new Set(), artifacts: new Set(), labs: new Set(), patterns: new Set(), sims: new Set(),
      lessons: new Set(), cheatsheets: new Set(), guides: new Set(), flashcards: new Set(), glossary: new Set(), questions: new Set(),
    },
  };

  const validate = (s, value, rel) => {
    const r = s.safeParse(value);
    if (r.success) return r.data;
    for (const m of zodMessages(r.error).slice(0, 10)) err(rel, m);
    return null;
  };
  const normalize = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n');
  const json = (rel, text) => {
    try {
      return { value: JSON.parse(text) };
    } catch (e) {
      err(rel, `JSON として読めません: ${e.message}`);
      return null;
    }
  };
  const markdown = (rel, text) => {
    const fm = parseFrontMatter(text);
    if (fm.error) {
      err(rel, fm.error);
      return null;
    }
    return fm;
  };

  const sorted = [...files].sort((a, b) => cmp(a.rel, b.rel));
  for (const { rel, text: raw } of sorted) {
    const cls = classify(rel);
    if (!cls) {
      warn(rel, '配置の規則に合わないファイルのため読み飛ばしました');
      continue;
    }
    const text = normalize(raw);
    switch (cls.kind) {
      case 'blueprint': {
        const j = json(rel, text);
        if (j) parsed.blueprint = validate(schema.BlueprintSchema, j.value, rel);
        break;
      }
      case 'registry': {
        const j = json(rel, text);
        if (j && schema.ServiceRegistrySchema) parsed.registry = validate(schema.ServiceRegistrySchema, j.value, rel);
        break;
      }
      case 'review-status': {
        parsed.reviewStatusPresent = true;
        const j = json(rel, text);
        const data = j && validate(schema.ReviewStatusSchema, j.value, rel);
        if (data) parsed.reviewStatus = data;
        break;
      }
      case 'catalog-status': {
        parsed.catalogStatusPresent = true;
        const j = json(rel, text);
        const data = j && schema.CatalogStatusSchema && validate(schema.CatalogStatusSchema, j.value, rel);
        if (data) parsed.catalogStatus = data;
        break;
      }
      case 'material-status': {
        parsed.materialStatusPresent = true;
        const j = json(rel, text);
        const data = j && schema.MaterialStatusSchema && validate(schema.MaterialStatusSchema, j.value, rel);
        if (data) parsed.materialStatus = data;
        break;
      }
      case 'fact-links': {
        const j = json(rel, text);
        if (j) parsed.factLinks = validate(schema.FactLinksSchema, j.value, rel);
        break;
      }
      case 'catalog-needs': {
        const j = json(rel, text);
        const data = j && schema.CatalogNeedsSchema && validate(schema.CatalogNeedsSchema, j.value, rel);
        if (data) parsed.catalogNeeds = { rel, data };
        break;
      }
      case 'catalog-entry': {
        const j = json(rel, text);
        const data = j && schema.CatalogEntrySchema && validate(schema.CatalogEntrySchema, j.value, rel);
        if (data) parsed.catalogEntries.push({ rel, data });
        break;
      }
      case 'catalog-comparison': {
        const j = json(rel, text);
        const data = j && schema.CatalogComparisonSchema && validate(schema.CatalogComparisonSchema, j.value, rel);
        if (data) parsed.catalogComparisons.push({ rel, data });
        break;
      }
      case 'course': {
        const j = json(rel, text);
        const data = j && validate(CourseSchema, j.value, rel);
        if (data) parsed.course = { rel, data };
        break;
      }
      case 'sim': {
        parsed.materialStems.sims.add(path.posix.basename(rel, '.json'));
        const j = json(rel, text);
        if (j) parsed.sims.push({ rel, sim: cls.sim, data: j.value });
        break;
      }
      case 'artifact': {
        parsed.materialStems.artifacts.add(path.posix.basename(rel, '.json'));
        const j = json(rel, text);
        const data = j && schema.ArtifactSchema && validate(schema.ArtifactSchema, j.value, rel);
        if (data) parsed.artifacts.push({ rel, data });
        break;
      }
      case 'lab':
      case 'pattern': {
        const section = `${cls.kind}s`;
        parsed.materialStems[section].add(path.posix.basename(rel, '.md'));
        const fm = markdown(rel, text);
        const data = fm && validate(cls.kind === 'lab' ? schema.LabFrontSchema : schema.PatternFrontSchema, fm.data, rel);
        if (data) parsed[section].push({ rel, data, body: fm.body });
        break;
      }
      case 'diagram': {
        parsed.materialStems.diagrams.add(path.posix.basename(rel, '.json'));
        const j = json(rel, text);
        const data = j && schema.DiagramSchema && validate(schema.DiagramSchema, j.value, rel);
        if (data) parsed.diagrams.push({ rel, data });
        break;
      }
      case 'question': {
        const j = json(rel, text);
        if (typeof j?.value?.id === 'string') parsed.materialStems.questions.add(j.value.id);
        const data = j && validate(schema.QuestionSchema, j.value, rel);
        if (data) parsed.questions.push({ rel, data });
        break;
      }
      case 'lesson': {
        const fm = markdown(rel, text);
        if (typeof fm?.data?.id === 'string') parsed.materialStems.lessons.add(fm.data.id);
        const data = fm && validate(schema.LessonFrontSchema, fm.data, rel);
        if (data) parsed.lessons.push({ rel, data, body: fm.body });
        break;
      }
      case 'doc': {
        const fm = markdown(rel, text);
        if (typeof fm?.data?.id === 'string') parsed.materialStems[`${cls.docKind}s`].add(fm.data.id);
        const data = fm && validate(schema.DocFrontSchema, fm.data, rel);
        if (data) parsed.docs.push({ rel, data, body: fm.body, docKind: cls.docKind });
        break;
      }
      case 'deck': {
        const j = json(rel, text);
        for (const card of Array.isArray(j?.value?.cards) ? j.value.cards : []) if (typeof card?.id === 'string') parsed.materialStems.flashcards.add(card.id);
        const data = j && validate(schema.FlashcardDeckSchema, j.value, rel);
        if (data) parsed.decks.push({ rel, data });
        break;
      }
      case 'glossary': {
        const j = json(rel, text);
        for (const e of Array.isArray(j?.value?.entries) ? j.value.entries : []) if (typeof e?.term === 'string') parsed.materialStems.glossary.add(e.term);
        const data = j && validate(schema.GlossaryFileSchema, j.value, rel);
        if (data) parsed.glossaries.push({ rel, data });
        break;
      }
      default:
        break;
    }
  }
  if (!files.some((f) => f.rel === 'blueprint.json')) err('blueprint.json', 'ファイルがありません');
  if (!parsed.reviewStatusPresent) warn('review-status.json', 'ファイルがないため、すべての問題を未検証として扱います');

  crossCheck(parsed, err, warn);
  return { ...parsed, errors, warnings };
}

// ファイルをまたぐ整合性（アプリが壊れるものはエラー、それ以外は警告）
function crossCheck(parsed, err, warn) {
  const seen = new Map();
  const claim = (id, rel) => {
    if (seen.has(id)) err(rel, `id ${id} が ${seen.get(id)} と重複しています`);
    else seen.set(id, rel);
  };
  for (const q of parsed.questions) claim(q.data.id, q.rel);
  for (const l of parsed.lessons) claim(l.data.id, l.rel);
  for (const d of parsed.docs) claim(d.data.id, d.rel);
  for (const { rel, data } of [...parsed.labs, ...parsed.patterns]) claim(data.id, rel);
  for (const d of parsed.decks) {
    claim(`deck:${d.data.deck}`, d.rel);
    for (const c of d.data.cards) claim(c.id, d.rel);
  }

  for (const { rel, data } of parsed.sims) if (typeof data?.id === 'string') claim(data.id, rel);
  parsed.checkedSims = checkSimsForBuild(parsed);
  for (const { level, rel, message } of parsed.checkedSims.issues) {
    (level === 'error' ? err : warn)(rel, message);
  }

  const bp = parsed.blueprint;
  if (!bp) return;
  // 台帳から作る索引は、出力と同じ条件（台帳と blueprint がそろったとき）で 1 回だけ作って使い回す
  const serviceIndex = parsed.registry ? buildServiceIndex(bp, parsed.registry) : null;
  // 台帳の不整合は validate がエラーにする。ビルドは警告にとどめ、解決できる表記だけを正規名に直す
  if (parsed.registry) for (const msg of serviceIndex.problems) warn('services.json', msg);
  // サービス図鑑: 参照切れ・ファイル名と id の不一致はエラー、それ以外は警告
  const catalog = checkCatalogForBuild(parsed, serviceIndex);
  const splitMsg = (m) => {
    const i = m.indexOf(': ');
    return [m.slice(0, i), m.slice(i + 2)];
  };
  for (const m of catalog.errors) err(...splitMsg(m));
  for (const m of catalog.warnings) warn(...splitMsg(m));
  // 図: スキーマと checkDiagram のエラーでビルドを止める（レイアウトの警告は警告のまま）
  const diagrams = checkDiagramsForBuild(parsed, serviceIndex);
  for (const m of diagrams.errors) err(...splitMsg(m));
  for (const m of diagrams.warnings) warn(...splitMsg(m));
  // 実物: 図と同じく、検査のエラーでビルドを止める
  const artifacts = checkArtifactsForBuild(parsed);
  for (const m of artifacts.errors) err(...splitMsg(m));
  for (const m of artifacts.warnings) warn(...splitMsg(m));
  // 教材の検証状態
  const materials = checkMaterialsForBuild(parsed, serviceIndex);
  for (const m of materials.errors) err(...splitMsg(m));
  for (const m of materials.warnings) warn(...splitMsg(m));
  const inspectBody = ({ rel, body }) => {
    const { differences, checkIds } = inspectMarkdown(body);
    for (const { line, message } of differences) err(rel, `本文 ${line} 行目: ${message}`);
    return checkIds;
  };
  for (const lesson of parsed.lessons) lesson.checkIds = inspectBody(lesson);
  for (const item of [...parsed.docs, ...labPatternTexts(parsed)]) inspectBody(item);
  checkFactLinksForBuild(parsed, err, warn);
  const course = checkCourseForBuild(parsed, HIDDEN_STATUSES, materials.statuses);
  for (const m of course.errors) err(parsed.course.rel, m);
  for (const w of course.warnings) warn(parsed.course.rel, w.message);
  const taskIds = new Set(['basics']);
  const itemIds = new Set(bp.basics.items.map((i) => i.id));
  for (const d of bp.domains) {
    for (const t of d.taskStatements) {
      taskIds.add(t.id);
      for (const i of t.items) itemIds.add(i.id);
    }
  }
  const labsAndPatterns = checkLabsAndPatternsForBuild(parsed, { itemIds, taskIds });
  for (const m of labsAndPatterns.errors) err(...splitMsg(m));
  for (const m of labsAndPatterns.warnings) warn(...splitMsg(m));
  for (const { rel, data: q } of parsed.questions) {
    if (!taskIds.has(q.taskStatement)) err(rel, `taskStatement ${q.taskStatement} が blueprint にありません`);
    const bad = q.knowledgeRefs.filter((r) => !itemIds.has(r));
    if (bad.length) err(rel, `knowledgeRefs が blueprint にありません: ${bad.join(', ')}`);
  }
  for (const { rel, data: l } of parsed.lessons) {
    if (!taskIds.has(l.taskStatement)) err(rel, `taskStatement ${l.taskStatement} が blueprint にありません`);
  }
  const lessonIds = new Set(parsed.lessons.map((l) => l.data.id));
  for (const { rel, data: q } of parsed.questions) {
    const missing = q.lessonRefs.filter((r) => !lessonIds.has(r));
    if (missing.length) warn(rel, `lessonRefs のレッスンがまだありません: ${missing.join(', ')}`);
  }
  const questionIds = new Set(parsed.questions.map((q) => q.data.id));
  const unknown = Object.keys(parsed.reviewStatus).filter((id) => !questionIds.has(id));
  if (unknown.length) warn('review-status.json', `存在しない問題の記録があります: ${unknown.slice(0, 5).join(', ')}`);
}

// 文と図鑑の事実の対応の検査（判定は scripts/lib/fact-links.mjs。validate・coverage と同じ）。
// 出してよい印の全部を、画面と同じ解析で実際に置けるかも確かめ、置けない印があればビルドを止める
function checkFactLinksForBuild(parsed, err, warn) {
  const items = existingMaterialItems(parsed);
  const { issues, links, droppedRefs } = checkFactLinks({
    data: parsed.factLinks,
    questions: parsed.questions,
    reviewStatus: parsed.reviewStatus,
    items,
    materialStatus: parsed.materialStatus,
    catalogEntries: parsed.catalogEntries,
    catalogStatus: parsed.catalogStatus,
    presentIds: parsed.materialStems,
  });
  for (const { level, rel, message } of issues) (level === 'error' ? err : warn)(rel, message);
  for (const section of MARKED_SECTIONS) {
    for (const { rel, data, body } of items[section]) {
      const marks = links[section].get(data.id);
      if (marks) for (const message of factMarkProblems(body, marks)) err(rel, `くわしい説明の印を画面に置けません: ${message}`);
    }
  }
  for (const { rel, data } of parsed.questions) {
    const question = links.questions.get(data.id);
    if (!question) continue;
    const { missing } = placeOptionMarks(data.options.map((o) => o.id), question.options);
    const { problems } = placeQuestionMarks(data.explanation, question.marks);
    for (const id of missing) problems.push(`選択肢 ${id} がありません`);
    for (const message of problems) err(rel, `くわしい説明の印を画面に置けません: ${message}`);
  }
  parsed.checkedFactLinks = links;
  parsed.droppedRefs = droppedRefs;
}

// ---------- 出力の組み立て ----------
export function hashOf(text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
}

function blueprintSummary(bp, schema) {
  return {
    exam: bp.exam,
    checkedAt: bp.checkedAt,
    domains: bp.domains.map((d) => ({
      id: d.id,
      nameJa: d.nameJa,
      nameEn: d.nameEn,
      weightPercent: d.weightPercent,
      tasks: d.taskStatements.map((t) => ({
        id: t.id,
        domain: d.id,
        titleJa: t.titleJa,
        titleEn: t.titleEn,
        items: t.items,
        keyServices: t.keyServices,
      })),
    })),
    basics: { titleJa: bp.basics.titleJa, items: bp.basics.items },
    services: bp.services.inScope,
    mockComposition: schema.MOCK_COMPOSITION,
    qualifiers: schema.QUALIFIERS,
  };
}

const questionMeta = (q) => ({
  id: q.id,
  domain: q.domain,
  taskStatement: q.taskStatement,
  knowledgeRefs: q.knowledgeRefs,
  services: q.services,
  qualifier: q.qualifier,
  difficulty: q.difficulty,
  type: q.type,
  pool: q.pool,
  status: q.status,
  lessonRefs: q.lessonRefs,
  needsSourceCheck: q.needsSourceCheck,
  ...(q.pool === 'practice' ? { createdAt: q.createdAt } : {}),
});

// includeUnverified: 未検証（pending）の図も出す（npm run dev 用。既定は出さない）
export function buildOutputs(parsed, schema, { includeUnverified = false } = {}) {
  // services 欄を台帳の正規名に直す（重複は除き、順序は保つ）。台帳がなければ書かれた表記のまま出力する。
  // 試験範囲のサービスに解決できない表記は、そのまま残す（検出は validate の役目）。
  const serviceIndex = parsed.registry && parsed.blueprint ? buildServiceIndex(parsed.blueprint, parsed.registry) : null;
  const canon = (names) => (serviceIndex ? [...new Set(names.map((n) => serviceIndex.canonicalize(n)))] : names);
  const statusOf = (id) => parsed.reviewStatus[id]?.status ?? 'pending';
  const excluded = { 'needs-fix': 0, rejected: 0 };
  const questions = [];
  for (const { data } of parsed.questions) {
    const status = statusOf(data.id);
    if (HIDDEN_STATUSES.has(status)) {
      excluded[status]++;
      continue;
    }
    const links = parsed.checkedFactLinks?.questions.get(data.id);
    const extra = links ? { factLinks: { options: links.options, marks: links.marks } } : {};
    questions.push({ ...withoutDroppedRefs(data, parsed.droppedRefs ?? new Map()), services: canon(data.services), status, ...extra });
  }
  questions.sort((a, b) => cmp(a.id, b.id));
  const byPool = (pool) => questions.filter((q) => q.pool === pool);
  const practice = byPool('practice');
  const visible = new Map(questions.map((q) => [q.id, q]));

  // 既存の教材の検証状態。未検証もそのまま出し、出さないもの（カードと用語の needs-fix・rejected）は isExistingShown が決める
  const existing = existingStatuses(parsed);
  const statusIn = (section, key) => existing[section].get(key)?.status ?? 'pending';
  // 状態ごとの数は項目の数から作る（同じ鍵の項目が複数あっても、1 件にまとめない）
  const existingItems = existingMaterialItems(parsed);
  const existingStatus = Object.fromEntries(Object.keys(existing).map((section) => {
    const counts = { verified: 0, pending: 0, 'needs-fix': 0, rejected: 0 };
    for (const { data } of existingItems[section]) counts[statusIn(section, materialKeyOf(section, data))]++;
    return [section, counts];
  }));
  const flashcardsExcluded = { 'needs-fix': 0, rejected: 0 };
  const glossaryExcluded = { 'needs-fix': 0, rejected: 0 };

  const lessons = [...parsed.lessons].sort(
    (a, b) =>
      a.data.domain - b.data.domain ||
      cmp(a.data.taskStatement, b.data.taskStatement) ||
      a.data.order - b.data.order ||
      cmp(a.data.id, b.data.id),
  );
  // レッスンの確認問題: lessonRefs で参照している問題と、本文で ID を挙げている問題（保留模試は除く）。
  // quizLessonRefs がある問題は、そこに書いたレッスン（決め手を説明している物）だけに並べる。
  // 基礎レッスンには基礎の問題だけを並べ、基礎講座の画面の「回答済み」の数とそろえる。
  // どちらの条件も、本文で挙げている問題にも当てる
  const lessonQuestions = ({ id, domain }, body) => {
    const asked = questions.filter((q) => (q.quizLessonRefs ?? q.lessonRefs).includes(id));
    return bodyQuestions(body, new Set(asked.map((q) => q.id))).filter((qid) => {
      const q = visible.get(qid);
      return (q.quizLessonRefs?.includes(id) ?? true) && (domain !== 0 || q.pool === 'basics');
    });
  };
  const bodyQuestions = (body, ids = new Set()) => {
    for (const m of body.matchAll(QUESTION_ID_IN_TEXT)) if (visible.has(m[0])) ids.add(m[0]);
    return [...ids].filter((qid) => {
      const pool = visible.get(qid)?.pool;
      return pool === 'practice' || pool === 'basics';
    }).sort();
  };

  // 出してよい、くわしい説明の印と事実（検査のときに選んだもの）。ない教材には欄を足さない
  const factLinks = parsed.checkedFactLinks;
  const marksOf = (section, id) => {
    const marks = factLinks?.[section].get(id);
    return marks ? { marks } : {};
  };
  const factsOf = (section, key) => {
    const facts = factLinks?.[section].get(key)?.facts;
    return facts ? { facts } : {};
  };

  const files = [];
  const add = (key, name, data) => files.push({ key, name, data });

  add('blueprint', 'blueprint', parsed.blueprint ? blueprintSummary(parsed.blueprint, schema) : null);
  add('index', 'question-index', questions.map(questionMeta));
  for (const d of [1, 2, 3, 4]) add(`practice-d${d}`, `practice-d${d}`, practice.filter((q) => q.domain === d));
  add('basics', 'basics-questions', byPool('basics'));
  // 保留模試は、問題があるプールだけを書き出す。まだ画面に出さないプールも本文は含める
  // （一度出したあとで 1 問が欠けても、受けた回の解説が読めるように）
  for (const pool of HELD_OUT_POOLS) {
    if (byPool(pool).length) add(mockFileKey(pool), mockFileKey(pool), byPool(pool));
  }
  add(
    'lessons',
    'lessons',
    lessons.map(({ data, body, checkIds = [] }) => ({
      id: data.id,
      title: data.title,
      domain: data.domain,
      taskStatement: data.taskStatement,
      order: data.order,
      knowledgeRefs: data.knowledgeRefs,
      services: canon(data.services),
      estimatedMinutes: data.estimatedMinutes,
      questionIds: lessonQuestions(data, body),
      checkIds,
      status: statusIn('lessons', data.id),
    })),
  );
  for (const { data, body } of lessons) add(`lesson:${data.id}`, `lessons/${data.id}`, { id: data.id, body, ...marksOf('lessons', data.id) });
  const decks = [...parsed.decks]
    .map((d) => ({
      ...d.data,
      cards: d.data.cards.flatMap((c) => {
        const status = statusIn('flashcards', c.id);
        if (!isExistingShown('flashcards', status)) {
          flashcardsExcluded[status]++;
          return [];
        }
        return [{ ...c, services: canon(c.services), status, ...factsOf('flashcards', c.id) }];
      }),
    }))
    .filter((d) => d.cards.length > 0)
    .sort((a, b) => cmp(a.deck, b.deck));
  add('flashcards', 'flashcards', decks);
  // 出さない用語は、ほかの語の related からも外す（押しても説明が出ない関連のボタンを残さない）
  const hiddenTerms = new Set(parsed.glossaries.flatMap((g) => g.data.entries)
    .filter((e) => !isExistingShown('glossary', statusIn('glossary', e.term))).map((e) => normName(e.term)));
  const glossary = parsed.glossaries
    .flatMap((g) => g.data.entries)
    .flatMap((e) => {
      const status = statusIn('glossary', e.term);
      if (!isExistingShown('glossary', status)) {
        glossaryExcluded[status]++;
        return [];
      }
      return [{ ...e, services: canon(e.services), related: e.related.filter((r) => !hiddenTerms.has(normName(r))), status, ...factsOf('glossary', e.term) }];
    })
    .sort((a, b) => a.term.localeCompare(b.term, 'ja') || cmp(a.en, b.en));
  add('glossary', 'glossary', glossary);
  const docs = [...parsed.docs]
    .map(({ data, body, docKind }) => ({ ...data, services: canon(data.services), kind: docKind, body, status: statusIn(`${docKind}s`, data.id), ...marksOf(`${docKind}s`, data.id) }))
    .sort((a, b) => cmp(a.kind, b.kind) || a.order - b.order || cmp(a.id, b.id));
  add('docs', 'docs', docs);
  const services = serviceIndex ? registrySummary(serviceIndex) : null;
  if (services) add('services', 'services', services);
  // サービス図鑑（台帳があるときだけ。検証状態は effectiveStatus で決め、needs-fix・rejected は出さない）
  const catalog = buildCatalogOutputs(parsed, serviceIndex, {
    canon,
    practice,
    lessons: lessons.map(({ data }) => ({ id: data.id, services: canon(data.services) })),
    docs: docs.map((d) => ({ id: d.id, services: d.services })),
    decks,
    glossary,
    blueprint: parsed.blueprint,
  });
  if (catalog) {
    add('catalog-index', 'catalog-index', catalog.index);
    for (const e of catalog.entries) add(`catalog:${e.id}`, `catalog/${e.id}`, e.data);
    add('catalog-compare', 'catalog-compare', catalog.comparisons);
  }
  // 図（レイアウト済みの scene）。一覧は diagram-index、1 枚ずつは diagram:<id>。
  // 検証済みの図だけを出す（includeUnverified のときは未検証も）。needs-fix・rejected は出さない
  const diagrams = buildDiagramOutputs(parsed, serviceIndex, { includeUnverified });
  add('diagram-index', 'diagram-index', diagrams.index);
  for (const scene of diagrams.scenes) add(`diagram:${scene.id}`, `diagrams/${scene.id}`, scene);
  // 実物（表示用に整えたもの）。一覧は artifact-index、1 件ずつは artifact:<id>。図と同じ規則で絞る
  const artifacts = buildArtifactOutputs(parsed, { includeUnverified });
  add('artifact-index', 'artifact-index', artifacts.index);
  for (const item of artifacts.items) add(`artifact:${item.id}`, `artifacts/${item.id}`, item);
  const sims = buildSimOutputs(parsed, { includeUnverified });
  add('sim-index', 'sim-index', sims.index);
  for (const item of sims.items) add(`sim:${item.id}`, `sims/${item.id}`, item);
  const materialOptions = { includeUnverified, diagramIds: new Set(diagrams.index.map(({ id }) => id)), canon, questionIds: bodyQuestions };
  const labs = buildLabPatternOutputs(parsed, 'labs', materialOptions);
  add('lab-index', 'lab-index', labs.index);
  for (const item of labs.items) add(`lab:${item.id}`, `labs/${item.id}`, item);
  const patterns = buildLabPatternOutputs(parsed, 'patterns', materialOptions);
  add('pattern-index', 'pattern-index', patterns.index);
  for (const item of patterns.items) add(`pattern:${item.id}`, `patterns/${item.id}`, item);
  if (parsed.course) add('course', 'course', buildCourseOutput(parsed, questions, {
    labIds: new Set(labs.index.map(({ id }) => id)),
    patternIds: new Set(patterns.index.map(({ id }) => id)),
    simIds: new Set(sims.index.flatMap(({ scenarios }) => scenarios.map(({ id }) => id))),
  }));

  const out = [];
  const manifestFiles = {};
  for (const f of files) {
    const text = JSON.stringify(f.data);
    const hash = hashOf(text);
    const rel = `${f.name}.${hash}.json`;
    manifestFiles[f.key] = { path: rel, hash, bytes: Buffer.byteLength(text) };
    out.push({ rel, text });
  }
  const contentHash = hashOf(
    Object.keys(manifestFiles)
      .sort()
      .map((k) => `${k}:${manifestFiles[k].hash}`)
      .join('\n'),
  );
  const count = (pool) => byPool(pool).length;
  // まだ画面に出さない保留模試の問題は、件数にも入れない
  const shownPools = new Set(HELD_OUT_POOLS.filter((pool) => isMockShown(pool, questions)));
  const counted = questions.filter((q) => !isHeldOutPool(q.pool) || shownPools.has(q.pool));
  const manifest = {
    format: FORMAT,
    version: FORMAT_VERSION,
    exam: schema.EXAM,
    contentHash,
    includeUnverified,
    counts: {
      questions: {
        practice: count('practice'),
        basics: count('basics'),
        ...Object.fromEntries([...shownPools].map((pool) => [pool, count(pool)])),
      },
      verified: counted.filter((q) => q.status === 'verified').length,
      pending: counted.filter((q) => q.status === 'pending').length,
      excluded,
      lessons: lessons.filter((l) => l.data.domain !== 0).length,
      basicsLessons: lessons.filter((l) => l.data.domain === 0).length,
      decks: decks.length,
      flashcards: decks.reduce((n, d) => n + d.cards.length, 0),
      flashcardsExcluded,
      glossary: glossary.length,
      glossaryExcluded,
      // 既存の教材の状態ごとの数（出さなかったカードと用語を含む）
      existingStatus,
      cheatsheets: docs.filter((d) => d.kind === 'cheatsheet').length,
      guides: docs.filter((d) => d.kind === 'guide').length,
      services: services ? services.length : 0,
      catalogEntries: catalog?.counts.catalogEntries ?? 0,
      catalogFacts: catalog?.counts.catalogFacts ?? 0,
      comparisons: catalog?.counts.comparisons ?? 0,
      catalogFactStatus: catalog?.counts.catalogFactStatus ?? { verified: 0, pending: 0 },
      diagrams: diagrams.scenes.length,
      diagramsExcluded: diagrams.excluded,
      artifacts: artifacts.items.length,
      artifactsExcluded: artifacts.excluded,
      sims: sims.items.length,
      simsExcluded: sims.excluded,
      labs: labs.items.length,
      labsExcluded: labs.excluded,
      patterns: patterns.items.length,
      patternsExcluded: patterns.excluded,
      courseUnits: parsed.course?.data.stages.reduce((total, stage) => total + stage.units.length, 0) ?? 0,
    },
    files: manifestFiles,
  };
  out.push(...buildPacks(out));
  out.push({ rel: 'manifest.json', text: JSON.stringify(manifest, null, 2) });
  return { files: out, manifest, warnings: excludedRefWarnings(parsed, { includeUnverified, serviceIndex }) };
}

// オフライン用の準備で、小さいファイルを 1 個ずつ取らずに済むように、ファイルの多いフォルダーを 1 つにまとめた写しを作る。
// 使うのは Service Worker だけ（src/sw/fetch-ahead.ts）。画面は 1 件ずつのファイルを読むので、manifest には載せない。
export const PACK_MIN_FILES = 10;
export function buildPacks(files) {
  const dirs = new Map();
  for (const { rel, text } of files) {
    const dir = path.posix.dirname(rel);
    if (dir === '.') continue;
    if (!dirs.has(dir)) dirs.set(dir, {});
    dirs.get(dir)[rel] = text;
  }
  return [...dirs]
    .filter(([, texts]) => Object.keys(texts).length >= PACK_MIN_FILES)
    .map(([dir, texts]) => {
      const text = JSON.stringify(texts);
      return { rel: `packs/${dir}.${hashOf(text)}.json`, text };
    })
    // 上限を超える写しは控えに入れられず、公開用のビルドが止まる。写しがなくても 1 件ずつ取れるので、作らない
    .filter(({ text }) => Buffer.byteLength(text) <= PRECACHE_MAX_BYTES);
}

// ---------- 書き出し ----------
// 以前の出力を消してから書く。見知らぬ内容のディレクトリは消さない。
export function writeOutputs(outDir, built) {
  if (fs.existsSync(outDir)) {
    const entries = fs.readdirSync(outDir);
    const manifestPath = path.join(outDir, 'manifest.json');
    let ours = entries.length === 0;
    if (!ours && fs.existsSync(manifestPath)) {
      try {
        ours = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).format === FORMAT;
      } catch {
        ours = false;
      }
    }
    if (!ours) throw new Error(`${outDir} はコンテンツの出力先ではないようです（manifest.json がありません）。中身を確認してください`);
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  for (const f of built.files) {
    const target = path.join(outDir, ...f.rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.text);
  }
}

export function buildContent({ contentDir, outDir, schema, includeUnverified = false }) {
  const parsed = parseContent(readContentFiles(contentDir), schema);
  if (parsed.errors.length > 0 || !parsed.blueprint) {
    return { ok: false, errors: parsed.errors, warnings: parsed.warnings, manifest: null };
  }
  const built = buildOutputs(parsed, schema, { includeUnverified });
  writeOutputs(outDir, built);
  return { ok: true, errors: [], warnings: [...parsed.warnings, ...built.warnings], manifest: built.manifest };
}

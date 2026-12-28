// コンテンツのスキーマ。validate.mjs / coverage.mjs が使い、app 側の型もこれに合わせる。
// 互換性を保つため、項目の削除・必須化はしない（任意項目の追加のみ）。
import { z } from 'zod';
import { MOCK_COMPOSITION, POOLS } from './pools.mjs';
import { QUESTION_ID } from './question-id.mjs';

export { QUESTION_ID } from './question-id.mjs';

export const EXAM = 'SAA-C03';
export const CONTENT_ROOT = 'content/saa-c03';

// 出典として認める AWS 公式ドメイン（サブドメインを含む）
export const ALLOWED_REF_HOSTS = ['docs.aws.amazon.com', 'aws.amazon.com', 'd1.awsstatic.com'];

export const SESSION_ID = /^[a-z][a-z0-9]{0,5}$/;
export const TASK_ID = /^(basics|[1-4]\.[1-5])$/;
// 出題範囲の項目ID。例: 1.1-K3（知識）、1.1-S2（スキル）、basics-K4（基礎講座）
export const ITEM_ID = /^(basics|[1-4]\.[1-5])-[KS]\d{1,2}$/;
export const LESSON_ID = /^lesson-(basics|[1-4]\.[1-5])-[a-z0-9-]{2,40}$/;
export const DOC_ID = /^(cheatsheet|guide)-[a-z0-9-]{2,40}$/;
export const FLASHCARD_ID = /^fc-([a-z][a-z0-9]{0,5})-(\d{3})$/;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
// サービス台帳（services.json）の id
export const SERVICE_ID = /^[a-z][a-z0-9-]{1,39}$/;
// 図鑑の事実（<サービスid>.<スラッグ>）と比較（cmp-…）
export const FACT_ID = /^([a-z][a-z0-9-]{1,39})\.([a-z0-9][a-z0-9-]{1,39})$/;
export const COMPARISON_ID = /^cmp-[a-z0-9][a-z0-9-]{1,60}$/;
export const FACT_KINDS = ['feature', 'constraint', 'quota', 'pricing', 'integration'];
export const FACT_DEPTHS = ['core', 'detail'];
export const FACT_RECHECKS = ['default-value', 'end-of-life'];
export const REVIEW_STATUSES = ['verified', 'pending', 'needs-fix', 'rejected'];

// 判断軸: 問題文の制約語が何を最優先しているか
export const QUALIFIERS = ['cost', 'operational', 'availability', 'performance', 'security', 'minimal-change', 'other'];
export const PATTERN_QUALIFIERS = QUALIFIERS.filter((qualifier) => qualifier !== 'other');
// basics: 基礎講座の確認問題 / practice: 演習 / mockA・mockB・mockC: 保留模試（演習には出さない）
export { MOCK_COMPOSITION, POOLS };

export function hostAllowed(url) {
  try {
    const host = new URL(url).hostname;
    return ALLOWED_REF_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export function domainOfTask(task) {
  return task === 'basics' ? 0 : Number(task[0]);
}

const sessionId = z.string().regex(SESSION_ID);
const taskId = z.string().regex(TASK_ID);
const itemId = z.string().regex(ITEM_ID);
const serviceName = z.string().min(2).max(80);

export const OptionSchema = z
  .object({
    id: z.enum(['a', 'b', 'c', 'd', 'e', 'f']),
    text: z.string().min(2).max(300),
    correct: z.boolean(),
    rationale: z.string().min(15).max(700),
  })
  .strict();

export const ReferenceSchema = z
  .object({
    title: z.string().min(2).max(200),
    url: z.string().url().refine(hostAllowed, { message: '出典は AWS 公式ドメインの URL にする' }),
  })
  .strict();

export const QuestionSchema = z
  .object({
    id: z.string().regex(QUESTION_ID),
    exam: z.literal(EXAM),
    domain: z.number().int().min(0).max(4),
    taskStatement: taskId,
    knowledgeRefs: z.array(itemId).min(1).max(4),
    services: z.array(serviceName).min(1).max(8),
    qualifier: z.enum(QUALIFIERS),
    tags: z.array(z.string().min(1).max(40)).max(10),
    difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    type: z.enum(['single', 'multiple']),
    selectCount: z.number().int().min(1).max(3),
    stem: z.string().min(60).max(700),
    options: z.array(OptionSchema).min(4).max(6),
    explanation: z.string().min(80).max(2500),
    keyPoints: z.array(z.string().min(6).max(200)).min(1).max(5),
    references: z.array(ReferenceSchema).min(1).max(4),
    lessonRefs: z.array(z.string().regex(LESSON_ID)).max(4),
    // 任意。この問題を確認問題に並べるレッスン（決め手を説明している物）。書かなければ lessonRefs の全部、空ならどこにも並べない
    quizLessonRefs: z.array(z.string().regex(LESSON_ID)).max(3).optional(),
    // 図鑑の事実への参照（任意）。既存の問題には、その問題を直す機会に書き足す
    factRefs: z.array(z.string().regex(FACT_ID)).max(6).optional(),
    pool: z.enum(POOLS),
    needsSourceCheck: z.boolean(),
    createdBy: sessionId,
    createdAt: z.string().regex(DATE),
  })
  .strict()
  .superRefine((q, ctx) => {
    const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    const m = QUESTION_ID.exec(q.id);
    if (m) {
      if (m[1] !== q.taskStatement) issue(`id のタスク ${m[1]} と taskStatement ${q.taskStatement} が違う`);
      if (m[2] !== q.createdBy) issue(`id のセッション ${m[2]} と createdBy ${q.createdBy} が違う`);
    }
    if (q.domain !== domainOfTask(q.taskStatement)) issue(`domain ${q.domain} が taskStatement ${q.taskStatement} と合わない`);
    if ((q.taskStatement === 'basics') !== (q.pool === 'basics')) issue('基礎講座の問題は pool=basics、それ以外は basics 以外にする');
    if (q.quizLessonRefs) {
      if (q.pool !== 'practice') issue('quizLessonRefs は演習の問題だけに書く');
      if (q.quizLessonRefs.length >= q.lessonRefs.length || q.quizLessonRefs.some((id) => !q.lessonRefs.includes(id))) issue('quizLessonRefs は lessonRefs の一部にする（全部に並べるなら書かない）');
      if (q.quizLessonRefs.some((id) => id.startsWith('lesson-basics-'))) issue('quizLessonRefs は基礎レッスンを指さない（基礎レッスンに並ぶのは基礎の問題だけ）');
    }
    for (const ref of q.knowledgeRefs) {
      if (!ref.startsWith(`${q.taskStatement}-`)) issue(`knowledgeRefs ${ref} が taskStatement ${q.taskStatement} の項目ではない`);
    }
    const ids = q.options.map((o) => o.id);
    const expected = ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, ids.length);
    if (ids.join() !== expected.join()) issue(`選択肢の id は a から順に付ける（実際: ${ids.join(',')}）`);
    const nCorrect = q.options.filter((o) => o.correct).length;
    if (q.type === 'single') {
      if (q.selectCount !== 1) issue('single は selectCount=1');
      if (nCorrect !== 1) issue(`single の正解は1つ（実際: ${nCorrect}）`);
      if (q.options.length !== 4) issue('single の選択肢は4つ');
    } else {
      if (q.selectCount < 2) issue('multiple は selectCount>=2');
      if (nCorrect !== q.selectCount) issue(`正解数 ${nCorrect} が selectCount ${q.selectCount} と違う`);
      if (q.options.length < 5) issue('multiple の選択肢は5つ以上');
    }
  });

export const LessonFrontSchema = z
  .object({
    id: z.string().regex(LESSON_ID),
    title: z.string().min(2).max(80),
    domain: z.number().int().min(0).max(4),
    taskStatement: taskId,
    order: z.number().int().min(0).max(999),
    knowledgeRefs: z.array(itemId).max(40),
    services: z.array(serviceName).max(40),
    estimatedMinutes: z.number().int().min(3).max(90),
    createdBy: sessionId,
  })
  .strict()
  .superRefine((l, ctx) => {
    if (l.domain !== domainOfTask(l.taskStatement)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `domain ${l.domain} が taskStatement ${l.taskStatement} と合わない` });
    }
  });

// 比較早見表・試験戦略や受験手続きのガイド（Markdown の front matter）
export const DocFrontSchema = z
  .object({
    id: z.string().regex(DOC_ID),
    title: z.string().min(2).max(80),
    order: z.number().int().min(0).max(999),
    taskStatements: z.array(taskId).max(20),
    services: z.array(serviceName).max(40),
    createdBy: sessionId,
  })
  .strict();

export const FlashcardSchema = z
  .object({
    id: z.string().regex(FLASHCARD_ID),
    front: z.string().min(2).max(200),
    back: z.string().min(2).max(600),
    taskStatements: z.array(taskId).max(5),
    services: z.array(serviceName).max(6),
    tags: z.array(z.string().min(1).max(40)).max(8),
  })
  .strict();

export const FlashcardDeckSchema = z
  .object({
    deck: z.string().regex(/^[a-z0-9-]{2,40}$/),
    title: z.string().min(2).max(80),
    createdBy: sessionId,
    cards: z.array(FlashcardSchema).min(1),
  })
  .strict();

export const GlossaryEntrySchema = z
  .object({
    term: z.string().min(1).max(80),
    en: z.string().min(1).max(120),
    definition: z.string().min(10).max(600),
    services: z.array(serviceName).max(6),
    related: z.array(z.string().min(1).max(80)).max(8),
  })
  .strict();

export const GlossaryFileSchema = z
  .object({
    createdBy: sessionId,
    entries: z.array(GlossaryEntrySchema).min(1),
  })
  .strict();

const BlueprintItemSchema = z
  .object({
    id: itemId,
    kind: z.enum(['knowledge', 'skill']),
    textJa: z.string().min(4).max(300),
  })
  .strict();

const TaskStatementSchema = z
  .object({
    id: z.string().regex(/^[1-4]\.[1-5]$/),
    titleEn: z.string().min(4),
    titleJa: z.string().min(4),
    items: z.array(BlueprintItemSchema).min(1),
    keyServices: z.array(serviceName),
  })
  .strict();

export const BlueprintSchema = z
  .object({
    exam: z
      .object({
        code: z.literal(EXAM),
        nameEn: z.string(),
        nameJa: z.string(),
        questionsTotal: z.number().int(),
        questionsScored: z.number().int(),
        durationMinutes: z.number().int(),
        passingScore: z.number().int(),
        scoreRange: z.string(),
        questionTypes: z.array(z.string()),
      })
      .strict(),
    checkedAt: z.string().regex(DATE),
    domains: z
      .array(
        z
          .object({
            id: z.number().int().min(1).max(4),
            nameEn: z.string(),
            nameJa: z.string(),
            weightPercent: z.number(),
            taskStatements: z.array(TaskStatementSchema).min(1),
          })
          .strict(),
      )
      .length(4),
    basics: z
      .object({
        titleJa: z.string(),
        items: z.array(BlueprintItemSchema).min(1),
      })
      .strict(),
    services: z
      .object({
        inScope: z.array(z.object({ category: z.string(), services: z.array(serviceName) }).strict()),
        outOfScope: z.array(serviceName),
      })
      .strict(),
    sources: z.array(z.object({ title: z.string(), url: z.string().url() }).strict()),
  })
  .strict();

// 検証結果（アプリはこの状態で出題を絞る）。キーは問題 id。
export const ReviewStatusSchema = z.record(
  z.string().regex(QUESTION_ID),
  z
    .object({
      status: z.enum(REVIEW_STATUSES),
      checkedAt: z.string().regex(DATE),
    })
    .strict(),
);

// サービス台帳（services.json）。1 つのサービスに 1 つの id と 1 つの正規名を決め、別の表記を aliases に持つ。
export const ServiceRegistrySchema = z
  .object({
    checkedAt: z.string().regex(DATE),
    services: z
      .array(
        z
          .object({
            id: z.string().regex(SERVICE_ID),
            name: serviceName,
            short: z.string().min(1).max(30).optional(),
            aliases: z.array(serviceName),
            category: z.string().min(1).max(40),
            hostedBy: z.string().regex(SERVICE_ID).optional(),
            note: z.string().min(1).max(400).optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

// ---------------------------------------------------------------- サービス図鑑（docs/service-catalog-design.md の 3・4 章）

const serviceId = z.string().regex(SERVICE_ID);
const factId = z.string().regex(FACT_ID);
const shortLine = (max) => z.string().min(4).max(max);
const unique = (list) => new Set(list).size === list.length;

// 図鑑の事実。1件に1つの対象について書き、出典で確かめた日を checkedAt に入れる
export const CatalogFactSchema = z
  .object({
    id: factId,
    title: z.string().min(2).max(60),
    kind: z.enum(FACT_KINDS),
    text: z.string().min(40).max(400),
    examPoint: shortLine(150).optional(),
    trap: shortLine(150).optional(),
    depth: z.enum(FACT_DEPTHS),
    services: z.array(serviceName).max(4).optional(),
    tags: z.array(z.string().min(1).max(20)).max(6).optional(),
    sources: z.array(ReferenceSchema).min(1).max(3),
    checkedAt: z.string().regex(DATE),
    recheck: z.enum(FACT_RECHECKS).optional(),
  })
  .strict();

// 選ばれる決め手・選ばれない条件の1項目
const CatalogPointSchema = z
  .object({
    text: z.string().min(10).max(120),
    factRefs: z.array(factId).max(6).optional(),
    alternatives: z.array(serviceId).max(6).optional(),
  })
  .strict();

// 1エントリの事実の件数の上限（docs/service-catalog-design.md の U-16）。例外のサービスだけ、下の表に書く
export const CATALOG_FACT_LIMIT = 100;
export const CATALOG_FACT_LIMIT_BY_ENTRY = Object.freeze({ s3: 150, ec2: 150, vpc: 150 });
export const catalogFactLimit = (entryId) => (Object.hasOwn(CATALOG_FACT_LIMIT_BY_ENTRY, entryId) ? CATALOG_FACT_LIMIT_BY_ENTRY[entryId] : CATALOG_FACT_LIMIT);

// 図鑑のエントリ（1サービス1ファイル。content/saa-c03/catalog/services/<id>.json）
export const CatalogEntrySchema = z
  .object({
    id: serviceId,
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    summary: z.string().min(40).max(200),
    chooseWhen: z.array(CatalogPointSchema).min(1).max(6).optional(),
    avoidWhen: z.array(CatalogPointSchema).min(1).max(6).optional(),
    facts: z.array(CatalogFactSchema),
    seeAlso: z.array(factId).max(12).optional(),
    lessonRefs: z.array(z.string().regex(LESSON_ID)).max(6).optional(),
    docRefs: z.array(z.string().regex(DOC_ID)).max(6).optional(),
    references: z.array(ReferenceSchema).min(1).max(3),
    createdBy: sessionId,
    createdAt: z.string().regex(DATE),
    updatedAt: z.string().regex(DATE).optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    const limit = catalogFactLimit(e.id);
    if (e.facts.length > limit) issue(`エントリ ${e.id} の事実は ${limit} 件までです（今は ${e.facts.length} 件）`);
    const ids = e.facts.map((f) => f.id);
    for (const id of ids) if (!id.startsWith(`${e.id}.`)) issue(`事実 ${id} の接頭辞がエントリの id ${e.id} と違う`);
    if (!unique(ids)) issue('事実の id が重複している');
    for (const id of e.seeAlso ?? []) if (id.startsWith(`${e.id}.`)) issue(`seeAlso ${id} は自分のエントリの事実（他のエントリの事実だけを書く）`);
  });

// 比較（content/saa-c03/catalog/comparisons/<id>.json）。rows か docRef のどちらか一方を持つ
export const CatalogComparisonSchema = z
  .object({
    id: z.string().regex(COMPARISON_ID),
    title: z.string().min(2).max(80),
    services: z.array(serviceId).min(2).max(3),
    decide: z.array(z.string().min(4).max(150)).min(1).max(5),
    rows: z
      .array(
        z
          .object({
            axis: z.string().min(1).max(40),
            values: z.record(serviceId, z.string().min(1).max(150)),
            factRefs: z.array(factId).max(6).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(12)
      .optional(),
    docRef: z.string().regex(DOC_ID).optional(),
    sources: z.array(ReferenceSchema).min(1).max(3),
    checkedAt: z.string().regex(DATE),
    createdBy: sessionId,
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (!unique(c.services)) issue('services が重複している');
    if (Boolean(c.rows) === Boolean(c.docRef)) issue('rows と docRef のどちらか一方だけを書く');
    const want = [...c.services].sort().join(',');
    for (const r of c.rows ?? []) {
      const got = Object.keys(r.values).sort().join(',');
      if (got !== want) issue(`rows「${r.axis}」の values は services の全員分（${want}）をそろえる（実際: ${got}）`);
    }
  });

// 図鑑の検証状態（content/saa-c03/catalog-status.json）。キーはエントリ id・事実 id・比較 id。
// hash は検証した時点の内容のハッシュ（scripts/lib/catalog.mjs の catalogHash）
export const CatalogStatusSchema = z.record(
  z.string().refine((k) => SERVICE_ID.test(k) || FACT_ID.test(k) || COMPARISON_ID.test(k), { message: 'エントリ・事実・比較の id ではない' }),
  z
    .object({
      status: z.enum(REVIEW_STATUSES),
      checkedAt: z.string().regex(DATE),
      hash: z.string().regex(/^[0-9a-f]{12}$/),
    })
    .strict(),
);

// 監査の不足と、図鑑での対応（content/saa-c03/catalog-needs.json。アプリには出さない）
export const CATALOG_NEED_DECISIONS = ['fact', 'lesson', 'question', 'skip'];
export const CatalogNeedsSchema = z
  .object({
    source: z.string().min(2).max(200),
    items: z.array(
      z
        .object({
          key: z.string().regex(/^saa-(basics|[1-4]\.[1-5])-[a-z][a-z0-9]{0,5}-\d{3}\/[a-f]$/),
          task: taskId,
          side: z.enum(['correct', 'incorrect']),
          gap: z.enum(['none', 'partial']),
          knowledge: z.string().min(4).max(600),
          decision: z.enum(CATALOG_NEED_DECISIONS).optional(),
          factRefs: z.array(factId).max(6).optional(),
          note: z.string().min(2).max(400).optional(),
        })
        .strict()
        .superRefine((it, ctx) => {
          const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
          if (it.decision === 'fact' && !it.factRefs?.length) issue(`${it.key}: decision=fact には factRefs が要る`);
          if (it.decision === 'skip' && !it.note) issue(`${it.key}: decision=skip には note（理由）が要る`);
        }),
    ),
  })
  .strict()
  .superRefine((n, ctx) => {
    const keys = n.items.map((i) => i.key);
    if (!unique(keys)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'key が重複している' });
  });

// ---------------------------------------------------------------- 図（docs/visual-materials-design.md の 4・5 章）
// 構造の形だけをここで確かめる。語彙・参照・上限・ラベルの要否は scripts/lib/diagram.mjs の checkDiagram が見る。

export const DIAGRAM_ID = /^dg-[a-z0-9][a-z0-9-]{1,60}$/;
// 図の中の部品・入れ物・線の id
const diagramItemId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const diagramSide = z.enum(['top', 'bottom', 'left', 'right']);

// root の木の 1 要素。box を持てば入れ物、node を持てば部品、どちらもなく children だけなら見えない並べ枠
const DiagramItemSchema = z.lazy(() =>
  z
    .object({
      id: diagramItemId.optional(),
      node: z.string().regex(SERVICE_ID).optional(),
      box: z.string().regex(SERVICE_ID).optional(),
      label: z.string().min(1).max(20).optional(),
      dir: z.enum(['row', 'col']).optional(),
      align: z.enum(['start', 'center', 'end']).optional(),
      children: z.array(DiagramItemSchema).min(1).max(16).optional(),
    })
    .strict()
    .superRefine((it, ctx) => {
      const issue = (message) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
      if (it.node !== undefined && it.box !== undefined) issue('node と box は同時に書けません');
      if (it.node !== undefined) {
        if (it.id === undefined) issue('部品（node）には id が要ります');
        if (it.children !== undefined || it.dir !== undefined || it.align !== undefined) issue('部品（node）は children・dir・align を持てません');
      } else {
        if (it.box !== undefined && it.id === undefined) issue('入れ物（box）には id が要ります');
        if (it.children === undefined) issue('入れ物と並べ枠には children が要ります');
        if (it.box === undefined && it.label !== undefined) issue('見えない並べ枠は label を持てません');
      }
    }),
);

const DiagramRootSchema = z
  .object({
    dir: z.enum(['row', 'col']).optional(),
    align: z.enum(['start', 'center', 'end']).optional(),
    children: z.array(DiagramItemSchema).min(1).max(16),
  })
  .strict();

const DiagramEdgeSchema = z
  .object({
    id: diagramItemId,
    from: diagramItemId,
    to: diagramItemId,
    kind: z.enum(['request', 'data', 'control', 'blocked']).optional(),
    label: z.string().min(1).max(16).optional(),
    both: z.boolean().optional(),
    fromSide: diagramSide.optional(),
    toSide: diagramSide.optional(),
  })
  .strict();

const DiagramStepSchema = z
  .object({
    text: z.string().min(20).max(200),
    focus: z.array(diagramItemId).max(20).optional(),
    edges: z.array(diagramItemId).max(16).optional(),
    reveal: z.array(diagramItemId).max(30).optional(),
    badgeOn: diagramItemId.optional(),
    marks: z
      .array(z.object({ id: diagramItemId, state: z.enum(['down', 'off', 'standby', 'new', 'promoted']) }).strict())
      .max(20)
      .optional(),
  })
  .strict();

const diagramCommon = {
  id: z.string().regex(DIAGRAM_ID),
  title: z.string().min(4).max(60),
  alt: z.string().min(40).max(600),
  lessonRefs: z.array(z.string().regex(LESSON_ID)).max(6),
  factRefs: z.array(z.string().regex(FACT_ID)).max(12),
  createdBy: sessionId,
};

// 構成図（4.2）
export const ArchitectureDiagramSchema = z
  .object({
    ...diagramCommon,
    type: z.literal('architecture'),
    root: DiagramRootSchema,
    edges: z.array(DiagramEdgeSchema).max(40).optional(),
    steps: z.array(DiagramStepSchema).max(20).optional(),
  })
  .strict();

const decisionAsk = z.object({
  id: diagramItemId,
  ask: z.string().min(4).max(60),
  choices: z.array(z.object({ label: z.string().min(1).max(10), to: diagramItemId }).strict()).min(2).max(4),
}).strict();

const decisionResult = z.object({
  id: diagramItemId,
  result: z.string().min(1).max(24),
  service: z.string().regex(SERVICE_ID).optional(),
  why: z.string().min(10).max(150),
  factRefs: z.array(factId).max(4).optional(),
}).strict();

export const DecisionDiagramSchema = z.object({
  ...diagramCommon,
  type: z.literal('decision'),
  // 範囲の宣言（決めること、前提、扱わないこと）。図の上に出す。docs/content-guide.md 16 章
  scope: z.string().min(20).max(150).optional(),
  start: diagramItemId,
  nodes: z.array(z.union([decisionAsk, decisionResult])).min(2).max(15),
}).strict();

const positionAxis = z.object({
  label: z.string().min(1).max(14),
  low: z.string().min(1).max(4),
  high: z.string().min(1).max(4),
}).strict();
const positionRank = z.number().int().min(1).max(5);

export const PositionDiagramSchema = z.object({
  ...diagramCommon,
  type: z.literal('position'),
  x: positionAxis,
  y: positionAxis.optional(),
  items: z.array(z.object({
    id: diagramItemId,
    label: z.string().min(1).max(30),
    service: z.string().regex(SERVICE_ID).optional(),
    x: positionRank,
    y: positionRank.optional(),
    note: z.string().min(1).max(40).optional(),
  }).strict()).min(2).max(10),
}).strict();

export const TimelineDiagramSchema = z.object({
  ...diagramCommon,
  type: z.literal('timeline'),
  ticks: z.array(z.object({ at: z.number().finite().min(0), label: z.string().min(1).max(6) }).strict()).min(2).max(8),
  lanes: z.array(z.object({
    label: z.string().min(1).max(10),
    spans: z.array(z.object({
      from: z.number().finite(),
      to: z.number().finite(),
      label: z.string().min(1).max(30),
    }).strict()).max(8).optional(),
    marks: z.array(z.object({ at: z.number().finite(), label: z.string().min(1).max(6) }).strict()).max(8).optional(),
  }).strict()).min(1).max(4),
}).strict();

const legendKey = z.string().regex(/^[a-z][a-z0-9-]{0,15}$/);
export const LayersDiagramSchema = z.object({
  ...diagramCommon,
  type: z.literal('layers'),
  columns: z.array(z.string().min(1).max(14)).min(1).max(4).optional(),
  rows: z.array(z.object({
    label: z.string().min(1).max(16),
    cells: z.array(legendKey).min(1).max(4),
    // 行の短い注記（1 行。行の下に「※」を付けて描く。1 行に収まるかは diagram-kinds.mjs の checkLayers が確かめる）
    note: z.string().min(1).max(30).optional(),
  }).strict()).min(1).max(8),
  legend: z.record(legendKey, z.string().min(1).max(8)),
}).strict();

// 図（content/saa-c03/diagrams/<id>.json）
export const DiagramSchema = z.discriminatedUnion('type', [
  ArchitectureDiagramSchema, DecisionDiagramSchema, PositionDiagramSchema, TimelineDiagramSchema, LayersDiagramSchema,
]);

// 実物（content/saa-c03/artifacts/<id>.json。docs/visual-materials-design.md の 6章）
export const ARTIFACT_ID = /^ar-[a-z0-9][a-z0-9-]{1,60}$/;
export const ARTIFACT_KINDS = [
  'iam-policy', 'trust-policy', 'bucket-policy', 'scp', 'key-policy', 'endpoint-policy', 'route-table', 'sg-rules',
  'nacl-rules', 's3-lifecycle', 'scaling-policy', 'dns-records', 'listener-rules', 'queue-settings', 'function-settings',
  'table-design', 'db-settings', 'alarm', 'event-pattern', 'distribution-settings', 'backup-plan', 'template',
];
export const ARTIFACT_FORMATS = ['json', 'table', 'text'];
// 上限（幅 360px で読めることを条件に決めた。表の列とセルの字数、行の字数は折り返して読める範囲）。
// jsonLines・jsonDepth・jsonLineChars（整形後の行数・入れ子の深さ・字下げを含む 1 行の字数）と
// textIndent（text の行頭の空白）は scripts/lib/artifact.mjs が検査する。
// lineChars は、text の字下げを含めた行全体の字数を Zod で検査する別の上限。
export const ARTIFACT_LIMITS = {
  title: [4, 60],
  notes: 5,
  noteText: [10, 120],
  noteLines: 10,
  askText: [10, 120],
  askAnswer: [10, 200],
  columns: [2, 4],
  columnLabel: 16,
  rows: [1, 12],
  cell: 40,
  lines: [1, 30],
  lineChars: 80,
  textIndent: 12,
  jsonLines: 40,
  jsonLineChars: 120,
  jsonDepth: 6,
  path: 100,
};
const L = ARTIFACT_LIMITS;
const ArtifactNoteSchema = z
  .object({
    path: z.string().min(1).max(L.path).optional(),
    row: z.number().int().min(1).optional(),
    lines: z.array(z.number().int().min(1)).min(1).max(L.noteLines).optional(),
    text: z.string().min(L.noteText[0]).max(L.noteText[1]),
  })
  .strict();
// format ごとの本体（document・columns と rows・lines）と注目点の場所（path・row・lines）の組み合わせは、
// わかりやすい文で報告するため、スキーマではなく checkArtifact で検査する
export const ArtifactSchema = z
  .object({
    id: z.string().regex(ARTIFACT_ID),
    kind: z.enum(ARTIFACT_KINDS),
    title: z.string().min(L.title[0]).max(L.title[1]),
    format: z.enum(ARTIFACT_FORMATS),
    document: z.record(z.string(), z.unknown()).optional(),
    columns: z.array(z.string().min(1).max(L.columnLabel)).min(L.columns[0]).max(L.columns[1]).optional(),
    rows: z.array(z.array(z.string().max(L.cell))).min(L.rows[0]).max(L.rows[1]).optional(),
    lines: z.array(z.string().max(L.lineChars)).min(L.lines[0]).max(L.lines[1]).optional(),
    notes: z.array(ArtifactNoteSchema).max(L.notes),
    ask: z.object({ text: z.string().min(L.askText[0]).max(L.askText[1]), answer: z.string().min(L.askAnswer[0]).max(L.askAnswer[1]) }).strict().optional(),
    lessonRefs: z.array(z.string().regex(LESSON_ID)).max(6),
    factRefs: z.array(z.string().regex(FACT_ID)).max(12),
    createdBy: sessionId,
  })
  .strict();

// シミュレーターのシナリオ（docs/sims-design.md の 3 章）
export const SIM_SCENARIO_ID = /^sim-[a-z0-9]+-[a-z0-9][a-z0-9-]*$/;
const simToggleId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const simText = (min, max) => z.string().min(min).max(max);
const simExpect = z.record(z.string(), z.unknown());
const simInlineText = (min, max) => simText(min, max).refine(
  (text) => !/\n[ \t]*\n/.test(text) &&
    !/^(?: {4}|\t| {0,3}(?:#{1,6}(?:\s|$)|>|\x60{3,}|~{3,}|[-+*]\s|\d{1,9}[.)]\s))/m.test(text) &&
    !/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+)$/m.test(text),
  { message: '本文はインラインの Markdown で書いてください' },
);
const simExplain = simInlineText(20, 400);

export const SimScenarioSchema = z.object({
  id: z.string().regex(SIM_SCENARIO_ID),
  title: simText(4, 60),
  intro: simInlineText(20, 300),
  predict: z.object({
    text: simInlineText(10, 120),
    key: z.string().min(1),
    choices: z.array(z.object({
      text: simText(1, 40),
      value: z.union([z.string(), z.number().finite(), z.boolean()]),
    }).strict()).min(2).max(4),
  }).strict(),
  config: z.unknown(),
  toggles: z.array(z.object({
    id: simToggleId,
    label: simText(2, 30),
    set: z.record(z.string(), z.unknown()),
  }).strict()).min(1).max(4),
  expect: z.object({ initial: simExpect, toggles: z.record(simToggleId, simExpect) }).strict(),
  explain: z.object({ initial: simExplain, toggles: z.record(simToggleId, simExplain) }).strict(),
  factRefs: z.array(z.string().regex(FACT_ID)),
  lessonRefs: z.array(z.string().regex(LESSON_ID)),
  createdBy: sessionId,
}).strict().refine((data) => data.factRefs.length + data.lessonRefs.length > 0, {
  message: 'factRefs と lessonRefs を合わせて 1 つ以上指定してください',
});

const cidrInput = z.string();
export const SIM_CONFIG_SCHEMAS = {
  cidr: z.discriminatedUnion('op', [
    z.object({
      op: z.literal('size'), cidr: cidrInput, role: z.enum(['vpc', 'subnet']),
      purpose: z.literal('alb').optional(), inUse: z.number().int().min(0).optional(),
    }).strict(),
    z.object({
      op: z.literal('overlap'), a: cidrInput, b: cidrInput, context: z.enum(['peering', 'subnets']),
    }).strict(),
    z.object({
      op: z.literal('split'), vpc: cidrInput, azs: z.number().int().min(1).max(4),
      tiers: z.array(z.object({
        name: z.string().min(1).max(12).refine((name) => name.trim().length > 0),
        kind: z.enum(['public', 'private', 'isolated']),
      }).strict()).min(1).max(3),
      prefix: z.number().int().min(0).max(32),
    }).strict(),
  ]).superRefine((config, ctx) => {
    if (config.op !== 'size') return;
    if (config.purpose && config.role !== 'subnet') ctx.addIssue({
      code: 'custom', path: ['purpose'], message: 'ALB の条件はサブネットで指定してください',
    });
    if (config.inUse !== undefined && config.purpose !== 'alb') ctx.addIssue({
      code: 'custom', path: ['inUse'], message: '使用中の数は ALB の条件を確かめるときに指定してください',
    });
  }),
  trace: (() => {
    const id = z.string().min(1);
    const label = z.string().min(1);
    const port = z.number().int().min(1).max(65535);
    const ports = z.union([
      z.literal('all'),
      z.object({ from: port, to: port }).strict().refine(({ from, to }) => from <= to, {
        message: 'ポートの範囲は小さい番号から指定してください。',
      }),
    ]);
    const table = (value) => z.record(id, value).refine((entries) => {
      const count = Object.keys(entries).length;
      return count >= 1 && count <= 4;
    }, { message: '項目を 1〜4 個指定してください。' });
    const aclRules = z.array(z.object({
      rule: z.number().int().min(1).max(32766), action: z.enum(['allow', 'deny']), ports, cidr: z.string(),
    }).strict()).max(6).refine((rules) => unique(rules.map(({ rule }) => rule)), {
      message: '同じ向きのネットワーク ACL のルール番号を重複させないでください。',
    });
    const sgRule = z.object({ ports, peer: z.string() }).strict();
    const host = { id, label, subnet: id, ip: z.string() };
    return z.object({
      op: z.literal('trace'),
      vpc: z.object({ cidr: z.string(), igw: z.boolean() }).strict(),
      subnets: z.array(z.object({ id, label: label.max(12), cidr: z.string(), routeTable: id, nacl: id }).strict()).min(1).max(4),
      routeTables: table(z.array(z.object({
        dest: z.string(), target: z.union([z.literal('igw'), z.literal('vpce-s3'), z.string().startsWith('nat:').min(5)]),
      }).strict()).max(5)),
      nacls: table(z.union([z.literal('default'), z.object({ inbound: aclRules, outbound: aclRules }).strict()])),
      securityGroups: table(z.object({
        inbound: z.array(sgRule.refine(({ peer }) => peer !== 'pl-s3', {
          message: 'S3 のプレフィックスリストはアウトバウンドに指定してください。',
        })).max(6),
        outbound: z.array(sgRule).max(6).optional(),
      }).strict()),
      hosts: z.array(z.discriminatedUnion('kind', [
        ...['instance', 'alb', 'rds'].map((kind) => z.object({ ...host, kind: z.literal(kind), sg: id }).strict()),
        z.object({ ...host, kind: z.literal('nat-gateway'), sg: z.undefined().optional() }).strict(),
      ])).min(1).max(6),
      publicIps: z.record(id, z.string()),
      externals: z.array(z.discriminatedUnion('kind', [
        z.object({ id, label, kind: z.literal('internet'), ip: z.string() }).strict(),
        z.object({ id, label, kind: z.literal('s3'), ip: z.undefined().optional() }).strict(),
      ])).max(3).refine((externals) => externals.filter(({ kind }) => kind === 's3').length <= 1, {
        message: 'S3 は 1 つまで指定できます。',
      }),
      flow: z.object({ from: id, to: id, port, clientPort: port.min(1024) }).strict(),
    }).strict();
  })(),
  iam: (() => {
    const account = z.string().regex(/^\d{12}$/);
    const name = z.string().regex(/^[a-z0-9-]{1,32}$/);
    const orgId = z.string().regex(/^o-[a-z0-9]{10,32}$/);
    const tls = z.object({ key: z.literal('aws:SecureTransport'), value: z.boolean() }).strict();
    const orgCondition = z.object({ key: z.literal('aws:PrincipalOrgID'), value: orgId }).strict();
    const statement = z.object({
      effect: z.enum(['Allow', 'Deny']),
      actions: z.array(z.string()).min(1).max(4),
      resources: z.array(z.string()).min(1).max(4),
      condition: tls.optional(),
    }).strict();
    const scp = z.object({
      at: z.enum(['root', 'ou', 'account']),
      statements: z.array(statement.extend({ resources: z.tuple([z.literal('*')]) })).min(1).max(4),
    }).strict();
    const resourceStatement = statement.extend({
      principal: z.union([z.literal('*'), z.object({ arn: z.string() }).strict()]),
      condition: z.discriminatedUnion('key', [tls, orgCondition]).optional(),
    });
    return z.object({
      op: z.literal('evaluate'),
      principal: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('user'), name, account }).strict(),
        z.object({ kind: z.literal('role'), name, account }).strict(),
        z.object({ kind: z.literal('root'), account }).strict(),
      ]),
      org: z.discriminatedUnion('membership', [
        z.object({ membership: z.literal('none') }).strict(),
        z.object({ membership: z.literal('member'), id: orgId }).strict(),
        z.object({ membership: z.literal('management'), id: orgId }).strict(),
      ]),
      request: z.object({ action: z.string(), tls: z.boolean() }).strict(),
      resource: z.object({ arn: z.string(), account }).strict(),
      scps: z.array(scp).min(2).max(3).refine((levels) =>
        ['root,account', 'root,ou,account'].includes(levels.map(({ at }) => at).join(',')), {
        message: 'SCP はルート、OU（任意）、アカウントの順に指定してください。',
      }).nullable(),
      identityPolicy: z.array(statement).max(4),
      boundary: z.array(statement).min(1).max(4).nullable(),
      resourcePolicy: z.array(resourceStatement).min(1).max(4).nullable(),
    }).strict();
  })(),
};
// ミニラボ・設計パターン（Markdown の front matter）
export const LAB_ID = /^lab-[a-z0-9][a-z0-9-]{1,60}$/;
export const PATTERN_ID = /^pattern-[a-z0-9][a-z0-9-]{1,60}$/;

const MaterialFrontSchema = z.object({
  title: z.string().min(2).max(80),
  order: z.number().int().min(0).max(999),
  knowledgeRefs: z.array(itemId).min(1).max(20),
  services: z.array(serviceName).min(1).max(20),
  diagram: z.string().regex(DIAGRAM_ID),
  createdBy: sessionId,
}).strict();

export const LabFrontSchema = MaterialFrontSchema.extend({
  id: z.string().regex(LAB_ID),
  unit: z.string().regex(/^u\d{2}$/),
  estimatedMinutes: z.number().int().min(10).max(25),
});

export const PatternFrontSchema = MaterialFrontSchema.extend({
  id: z.string().regex(PATTERN_ID),
  taskStatements: z.array(taskId).min(1).max(6),
  qualifiers: z.array(z.enum(PATTERN_QUALIFIERS)).min(1).max(3)
    .refine(unique, { message: '判断軸が重複しています' }),
});

// 教材の検証状態（content/saa-c03/material-status.json）。種類ごとの区分 → 教材の id → 記録。
// 区分は省ける。知らない区分はエラーにする（区分を足すときはここに足す）。
// hash は検証した時点の内容のハッシュ（scripts/lib/material-status.mjs の materialHash）
const MaterialStatusRecordSchema = z
  .object({
    status: z.enum(REVIEW_STATUSES),
    checkedAt: z.string().regex(DATE),
    hash: z.string().regex(/^[0-9a-f]{12}$/),
  })
  .strict();
export const MaterialStatusSchema = z
  .object({
    diagrams: z.record(z.string().regex(DIAGRAM_ID, { message: '図の id ではない' }), MaterialStatusRecordSchema).optional(),
    artifacts: z.record(z.string().regex(ARTIFACT_ID, { message: '実物の id ではない' }), MaterialStatusRecordSchema).optional(),
    sims: z.record(z.string().regex(SIM_SCENARIO_ID, { message: 'シナリオの id ではない' }), MaterialStatusRecordSchema).optional(),
    simreads: z.record(z.string().regex(/^simread-[a-z0-9-]+$/, { message: 'シミュレーターの読み方の id ではない' }), MaterialStatusRecordSchema).optional(),
    labs: z.record(z.string().regex(LAB_ID, { message: 'ミニラボの id ではない' }), MaterialStatusRecordSchema).optional(),
    patterns: z.record(z.string().regex(PATTERN_ID, { message: '設計パターンの id ではない' }), MaterialStatusRecordSchema).optional(),
    // 既存の教材。鍵はレッスン・文書・カードの id と、用語（term）
    lessons: z.record(z.string().regex(LESSON_ID, { message: 'レッスンの id ではない' }), MaterialStatusRecordSchema).optional(),
    cheatsheets: z.record(z.string().regex(DOC_ID).startsWith('cheatsheet-', { message: '早見表の id ではない' }), MaterialStatusRecordSchema).optional(),
    guides: z.record(z.string().regex(DOC_ID).startsWith('guide-', { message: 'ガイドの id ではない' }), MaterialStatusRecordSchema).optional(),
    flashcards: z.record(z.string().regex(FLASHCARD_ID, { message: 'カードの id ではない' }), MaterialStatusRecordSchema).optional(),
    glossary: z.record(z.string().min(1).max(80), MaterialStatusRecordSchema).optional(),
  })
  .strict();

// 文と図鑑の事実の対応（content/saa-c03/fact-links.json。道具だけが書く。検査は scripts/lib/fact-links.mjs）。
// 位置は、front matter を除いた本文の文字列の、JavaScript の文字の位置（UTF-16）
const linkedFacts = (min, max = Infinity) => z.array(z.string().regex(FACT_ID)).min(min).max(max)
  .superRefine((ids, ctx) => {
    const repeated = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
    if (repeated.length) ctx.addIssue({ code: 'custom', message: `同じ事実が 2 つ以上あります: ${repeated.join(', ')}` });
  });
const materialHashText = z.string().regex(/^[0-9a-f]{12}$/);
const position = z.number().int().min(0);
const markTail = z.string().min(1).refine((s) => [...s].length <= 12, { message: '12 字までにしてください' });
const FactMarkSchema = z
  .object({
    row: z.literal(true).optional(), // 表の行の印。印を置く位置（第 1 列のセルの終わり）は at
    start: position,
    end: position,
    at: position.optional(),
    tail: markTail, // at の直前の、見える文字
    facts: linkedFacts(1),
  })
  .strict()
  .refine((m) => (m.row === true) === (m.at !== undefined), { message: 'at は、表の行（row）の印にだけ書きます' });
const MarkedBodySchema = z.object({ hash: materialHashText, marks: z.array(FactMarkSchema) }).strict();
const QuestionLinksSchema = z.object({
  hash: materialHashText,
  options: z.record(OptionSchema.shape.id, linkedFacts(1, 3)),
  marks: z.array(z.object({ start: position, end: position, tail: markTail, facts: linkedFacts(1, 3) }).strict()),
  answer: linkedFacts(0, 3),
}).strict().refine((q) => Object.keys(q.options).length || q.marks.length, { message: '選択肢か解説に印が 1 つ以上必要です' });
export const FactLinksSchema = z
  .object({
    facts: z.record(z.string().regex(FACT_ID), materialHashText), // 対応を作った時の、事実の中身のハッシュ
    questions: z.record(QuestionLinksSchema).optional(),
    lessons: z.record(MarkedBodySchema),
    cheatsheets: z.record(MarkedBodySchema),
    guides: z.record(MarkedBodySchema),
    flashcards: z.record(z.object({ hash: materialHashText, answer: linkedFacts(0), facts: linkedFacts(1) }).strict()),
    glossary: z.record(z.object({ hash: materialHashText, facts: linkedFacts(1) }).strict()),
  })
  .strict();

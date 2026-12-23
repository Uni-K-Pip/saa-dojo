// public/data/ の分割 JSON を遅延読み込みする。同じファイルは同じ Promise を返す（React の use() 向け）。
import type {
  BlueprintSummary,
  CatalogComparison,
  CatalogEntry,
  CatalogIndex,
  DiagramIndexEntry,
  AnyDiagramScene,
  ArtifactData,
  ArtifactIndexEntry,
  DocEntry,
  FlashcardDeck,
  GlossaryEntry,
  LabMeta,
  LessonBody,
  LessonMeta,
  Manifest,
  MaterialBody,
  PatternMeta,
  Pool,
  Question,
  QuestionMeta,
  ServiceEntry,
  SimIndexEntry,
  SimScenario,
} from './types';
import type { Course } from './course-types';

export type Fetcher = (path: string) => Promise<unknown>;

const MANIFEST = 'manifest.json';

const defaultFetcher: Fetcher = async (path) => {
  // 一覧だけは名前が変わらないので、毎回サーバーに確かめる（公開の直後に、古い一覧がもうないファイルを指さないように）
  const res = await fetch(`${import.meta.env.BASE_URL}data/${path}`, path === MANIFEST ? { cache: 'no-cache' } : undefined);
  if (!res.ok) throw new Error(`データを読み込めませんでした（${path}: HTTP ${res.status}）`);
  return res.json();
};

let fetcher: Fetcher = defaultFetcher;
const cache = new Map<string, Promise<unknown>>();
// 失敗した読み込みも残す（消すと、use() の描き直しのたびに要求を出し直し、誤りの画面に届かない）。
// 画面を移ったとき（dropFailedContent）と「再試行」（clearContentCache）で消して、取り直せるようにする。
const failed = new Set<string>();
let visit = 0;
let version: string | undefined;

/** テスト用: 読み込み元を差し替え、キャッシュを消す */
export function setContentFetcher(f: Fetcher | null): void {
  fetcher = f ?? defaultFetcher;
  clearContentCache();
}

/** 読み込みに失敗したあとに再試行できるよう、キャッシュを消す */
export function clearContentCache(): void {
  cache.clear();
  failed.clear();
}

/** 画面を移ったあとと、失敗を画面の一部に閉じ込めたあとに呼ぶ。失敗した読み込みだけを忘れ、次に使うときに取り直す */
export function dropFailedContent(): void {
  visit += 1;
  for (const key of failed) cache.delete(key);
  failed.clear();
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    cache.set(key, p);
    const startedIn = visit;
    p.catch(() => {
      if (cache.get(key) !== p) return;
      // 移る前に始めた読み込みの失敗は残さない
      if (startedIn === visit) failed.add(key);
      else cache.delete(key);
      // 一覧が古いせいかもしれないので、次は一覧から取り直す
      if (key !== MANIFEST) cache.delete(MANIFEST);
    });
  }
  return p;
}

export function loadManifest(): Promise<Manifest> {
  return cached(MANIFEST, async () => {
    const m = (await fetcher(MANIFEST)) as Manifest;
    // 取り直した一覧の版が変わっていたら、前の版で読んだものを捨てる（版の違う索引と本文を混ぜない）
    if (version !== undefined && m.contentHash !== version) for (const key of cache.keys()) if (key !== MANIFEST) cache.delete(key);
    version = m.contentHash;
    return m;
  });
}

function loadKey<T>(key: string, fallback: T): Promise<T> {
  return cached(`key:${key}`, async () => {
    const m = await loadManifest();
    const f = m.files[key];
    if (!f) return fallback;
    return ((await fetcher(f.path)) as T) ?? fallback;
  });
}

export const loadBlueprint = () => loadKey<BlueprintSummary | null>('blueprint', null);
export const loadCourse = () => loadKey<Course | null>('course', null);
export const loadQuestionIndex = () => loadKey<QuestionMeta[]>('index', []);
export const loadLessons = () => loadKey<LessonMeta[]>('lessons', []);
export const loadLessonBody = (id: string) => loadKey<LessonBody | null>(`lesson:${id}`, null);
export const loadFlashcards = () => loadKey<FlashcardDeck[]>('flashcards', []);
export const loadGlossary = () => loadKey<GlossaryEntry[]>('glossary', []);
export const loadDocs = () => loadKey<DocEntry[]>('docs', []);
export const loadServices = () => loadKey<ServiceEntry[]>('services', []);
export const loadCatalogIndex = () => loadKey<CatalogIndex>('catalog-index', { services: [], comparisons: [] });
/** 図鑑のエントリ 1 件。エントリがない（準備中・除外）ときは null */
export const loadCatalogEntry = (id: string) => loadKey<CatalogEntry | null>(`catalog:${id}`, null);
export const loadComparisons = () => loadKey<CatalogComparison[]>('catalog-compare', []);
export const loadDiagramIndex = () => loadKey<DiagramIndexEntry[]>('diagram-index', []);
/** レイアウト済みの図 1 枚。ないときは null */
export const loadDiagram = (id: string) => loadKey<AnyDiagramScene | null>(`diagram:${id}`, null);
export const loadArtifactIndex = () => loadKey<ArtifactIndexEntry[]>('artifact-index', []);
/** 実物 1 件（表示用に整えたもの）。ないとき（出力から除かれたときを含む）は null */
export const loadArtifact = (id: string) => loadKey<ArtifactData | null>(`artifact:${id}`, null);
export const loadSimIndex = () => loadKey<SimIndexEntry[]>('sim-index', []);
export const loadSim = (id: string) => loadKey<SimScenario | null>(`sim:${id}`, null);
export const loadLabIndex = () => loadKey<LabMeta[]>('lab-index', []);
export const loadLab = (id: string) => loadKey<MaterialBody | null>(`lab:${id}`, null);
export const loadPatternIndex = () => loadKey<PatternMeta[]>('pattern-index', []);
export const loadPattern = (id: string) => loadKey<MaterialBody | null>(`pattern:${id}`, null);

/** 問題の本文が入っているファイルのキー */
export function questionFileKey(meta: Pick<QuestionMeta, 'pool' | 'domain'>): string {
  const byPool: Record<Pool, string> = {
    practice: `practice-d${meta.domain}`,
    basics: 'basics',
    mockA: 'mock-a',
    mockB: 'mock-b',
  };
  return byPool[meta.pool];
}

export function loadQuestionFile(key: string): Promise<Question[]> {
  return loadKey<Question[]>(key, []);
}

/** 指定したファイル群の問題を ID で引ける Map にする */
export function loadQuestionMap(keys: string[]): Promise<Map<string, Question>> {
  const sorted = [...new Set(keys)].sort();
  return cached(`questions:${sorted.join(',')}`, async () => {
    const lists = await Promise.all(sorted.map((k) => loadQuestionFile(k)));
    return new Map(lists.flat().map((q) => [q.id, q]));
  });
}

/** 問題 ID の一覧から、必要なファイルのキーを求める（索引にない ID は無視） */
export function fileKeysFor(ids: string[], index: QuestionMeta[]): string[] {
  const byId = new Map(index.map((m) => [m.id, m]));
  const keys = new Set<string>();
  for (const id of ids) {
    const m = byId.get(id);
    if (m) keys.add(questionFileKey(m));
  }
  return [...keys].sort();
}

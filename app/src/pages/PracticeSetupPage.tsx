// 演習: 条件と問題数を選んで始める
import { use, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { loadBlueprint, loadQuestionIndex, loadServices } from '../content/loader';
import type { Difficulty, Qualifier, QuestionMeta } from '../content/types';
import { db } from '../db/db';
import { usableEvents } from '../domain/event-check';
import { buildHistory } from '../domain/history';
import { DIFFICULTY_LABELS, QUALIFIER_LABELS } from '../domain/labels';
import { unfinishedMockIds } from '../domain/last-review';
import { randomRng } from '../domain/rng';
import {
  EMPTY_FILTER,
  QUESTION_COUNTS,
  canonicalServiceFilter,
  filterFromQuery,
  filterPractice,
  pickQuestions,
  practicePool,
  type PracticeFilter,
  type StatusFilter,
} from '../domain/selection';
import { SaveError } from '../components/SaveError';
import { useStudy } from '../state/study';
import { useSearchText } from '../state/useSearchText';
import { activeSessions, createPracticeSession } from '../state/sessions';
import { withWordBreaks } from '../components/word-breaks';

const STATUS_LABELS: Record<StatusFilter, string> = {
  unanswered: '未回答',
  wrong: '前回誤答',
  flagged: 'フラグ付き',
  added: 'あとから足された問題',
};

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

function filterChanges(filter: PracticeFilter) {
  return Object.fromEntries(Object.entries(filter).map(([key, values]) => [key, values.join(',') || null]));
}

function ChipGroup<T extends string | number>({
  legend,
  options,
  value,
  onToggle,
  label,
}: {
  legend: string;
  options: readonly T[];
  value: T[];
  onToggle: (v: T) => void;
  label: (v: T) => string;
}) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      <div className="chips">
        {options.map((o) => (
          <label key={String(o)} className="chip" style={{ minHeight: 44 }}>
            <input type="checkbox" checked={value.includes(o)} onChange={() => onToggle(o)} />
            <span>{withWordBreaks(label(o))}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function countBy(pool: QuestionMeta[], key: (q: QuestionMeta) => string[]): [string, number][] {
  const m = new Map<string, number>();
  for (const q of pool) for (const k of key(q)) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export default function PracticeSetupPage() {
  const all = use(loadQuestionIndex());
  const blueprint = use(loadBlueprint());
  const serviceEntries = use(loadServices());
  const { history, events } = useStudy();
  const { params, update, latestParams, text: serviceQuery, setText: setServiceQuery } = useSearchText();
  // 見直しで伏せたランダム模試の問題を、解き直しにも混ぜない。
  const fromReview = params.get('from') === 'last-review';
  const active = useLiveQuery(async () => fromReview ? await activeSessions() : null, [fromReview]);
  const hidden = useMemo(() => active && unfinishedMockIds(active, events), [active, events]);
  const index = useMemo(() => hidden?.size ? all.filter((q) => !hidden.has(q.id)) : all, [all, hidden]);
  const navigate = useNavigate();
  const filter = useMemo(() => canonicalServiceFilter(filterFromQuery(params), serviceEntries), [params, serviceEntries]);
  const countOf = (from: URLSearchParams) => QUESTION_COUNTS.find((n) => String(n) === from.get('count')) ?? 10;
  const count = countOf(params);
  const starting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noQuestions, setNoQuestions] = useState(false);

  const pool = useMemo(() => practicePool(index), [index]);
  const total = useMemo(() => practicePool(all).length, [all]);
  const added = useMemo(() => filterPractice(index, { ...EMPTY_FILTER, statuses: ['added'] }, history).length, [index, history]);
  const statuses: StatusFilter[] = ['unanswered', 'wrong', 'flagged'];
  if (added || filter.statuses.includes('added')) statuses.push('added');
  const matched = useMemo(() => filterPractice(index, filter, history), [index, filter, history]);
  const services = useMemo(() => countBy(pool, (q) => q.services), [pool]);
  const taskCounts = useMemo(() => new Map(countBy(pool, (q) => [q.taskStatement])), [pool]);
  const domains = blueprint?.domains ?? [];
  const allTasks = domains.flatMap((d) => d.tasks);
  const tasks = allTasks.filter((t) => filter.domains.length === 0 || filter.domains.includes(t.domain));
  // 続けて押したときも、まだ表示に反映されていない変更を含めて切り替える。
  const toggleFilter = <K extends keyof PracticeFilter>(key: K, value: PracticeFilter[K][number]) => {
    update((now) => {
      const current = canonicalServiceFilter(filterFromQuery(now), serviceEntries);
      const next = { ...current, [key]: toggle<string | number>(current[key], value) };
      if (next.domains.length && (key === 'domains' || key === 'tasks')) {
        next.tasks = next.tasks.filter((id) => allTasks.some((t) => t.id === id && next.domains.includes(t.domain)));
      }
      return filterChanges(next);
    });
  };
  const query = serviceQuery.trim().toLowerCase();
  const searchResults = services.filter(([s]) => s.toLowerCase().includes(query)).slice(0, 60).map(([s]) => s);
  const visibleServices = [...filter.services.filter((s) => !searchResults.includes(s)), ...searchResults];
  const take = Math.min(count, matched.length);

  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    setBusy(true);
    setNoQuestions(false);
    try {
      // 押した直後でまだ画面に反映されていない条件も含める
      const now = latestParams();
      const latest = canonicalServiceFilter(filterFromQuery(now), serviceEntries);
      // 別の画面の回答や模試も、演習を保存する直前に確かめる。
      const id = await db.transaction('rw', db.sessions, db.events, async () => {
        const eventsNow = usableEvents(await db.events.orderBy('at').toArray());
        const historyNow = buildHistory(eventsNow);
        const hiddenNow = now.get('from') === 'last-review' ? unfinishedMockIds(await activeSessions(), eventsNow) : null;
        const candidates = filterPractice(all, latest, historyNow).filter((q) => !hiddenNow?.has(q.id));
        const ids = pickQuestions(candidates, historyNow, countOf(now), randomRng());
        if (ids.length === 0) return null;
        return createPracticeSession({ mode: 'practice', title: '演習', questionIds: ids, backTo: `/practice${String(now) && `?${now}`}` });
      });
      if (id !== null) {
        navigate(`/session/${id}`);
        return;
      }
      setError('');
      setNoQuestions(true);
    } catch (e) {
      console.error(e);
      setError('演習を始められませんでした。もう一度お試しください。');
    }
    starting.current = false;
    setBusy(false);
  };

  if (fromReview && !hidden) return <div className="page-loading" role="status">読み込み中…</div>;
  return (
    <div>
      <h1>演習</h1>
      <p className="muted">条件と問題数を選んで解きます。選択肢の順番は毎回入れ替わります。</p>
      {total === 0 && !filter.statuses.includes('added') ? (
        <div className="notice warn">演習問題はまだありません。コンテンツが追加されるのをお待ちください。</div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (take > 0) void start();
          }}
        >
          <div className="card">
            <ChipGroup
              legend="ドメイン"
              options={domains.map((d) => d.id)}
              value={filter.domains}
              onToggle={(v) => toggleFilter('domains', v)}
              label={(id) => `${id}. ${domains.find((d) => d.id === id)?.nameJa ?? ''}`}
            />
            <details className="filter">
              <summary>タスク{filter.tasks.length ? `（${filter.tasks.length} 件選択中）` : ''}</summary>
              <ChipGroup
                legend="タスク"
                options={tasks.map((t) => t.id)}
                value={filter.tasks}
                onToggle={(v) => toggleFilter('tasks', v)}
                label={(id) => `${id} ${tasks.find((t) => t.id === id)?.titleJa ?? ''}（${taskCounts.get(id) ?? 0}）`}
              />
            </details>
            <details className="filter">
              <summary>サービス{filter.services.length ? `（${filter.services.length} 件選択中）` : ''}</summary>
              <label className="field">
                <span>サービス名で絞り込む</span>
                <input
                  type="search"
                  value={serviceQuery}
                  onChange={(e) => setServiceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    // サービス名の検索中は Enter で演習を始めない。
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder="例: S3"
                />
              </label>
              <ChipGroup
                legend="サービス"
                options={visibleServices}
                value={filter.services}
                onToggle={(v) => toggleFilter('services', v)}
                label={(s) => `${s}（${services.find(([x]) => x === s)?.[1] ?? 0}）`}
              />
            </details>
            <ChipGroup<Qualifier>
              legend="判断軸"
              options={(blueprint?.qualifiers ?? (Object.keys(QUALIFIER_LABELS) as Qualifier[])).filter((q) => q !== 'other')}
              value={filter.qualifiers}
              onToggle={(v) => toggleFilter('qualifiers', v)}
              label={(q) => QUALIFIER_LABELS[q]}
            />
            <ChipGroup<Difficulty>
              legend="難易度"
              options={[1, 2, 3]}
              value={filter.difficulties}
              onToggle={(v) => toggleFilter('difficulties', v)}
              label={(d) => DIFFICULTY_LABELS[d] ?? String(d)}
            />
            <ChipGroup<StatusFilter>
              legend="回答状況（いずれかに当てはまる問題）"
              options={statuses}
              value={filter.statuses}
              onToggle={(v) => toggleFilter('statuses', v)}
              label={(s) => s === 'added' ? `${STATUS_LABELS[s]}（${added} 問）` : STATUS_LABELS[s]}
            />
            {statuses.includes('added') && <p className="small muted">「あとから足された問題」は、最初に解いた日の翌日以降に作られた未回答の問題です。</p>}
            <fieldset>
              <legend>問題数</legend>
              <div className="chips">
                {QUESTION_COUNTS.map((n) => (
                  <label key={n} className="chip" style={{ minHeight: 44 }}>
                    <input type="radio" name="count" checked={count === n} onChange={() => update({ count: String(n) })} />
                    {n} 問
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <SaveError text={noQuestions && matched.length === 0 ? '条件に合う問題がありません。条件を変えてお試しください。' : error} />
          <div className="sticky-actions">
            <span className="hint" aria-live="polite">
              条件に合う問題: {matched.length} 問（演習問題 全 {total} 問）
              {pool.length < total && <><br /><span>提出前の模試の問題を除いています</span></>}
            </span>
            <button type="button" className="btn" onClick={() => update(filterChanges(EMPTY_FILTER))}>
              条件をクリア
            </button>
            <button type="submit" className="btn primary" disabled={take === 0 || busy}>
              {take > 0 ? `${take} 問を解く` : '該当なし'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

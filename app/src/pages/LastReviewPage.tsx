import { use, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { withWordBreaks } from '../components/word-breaks';
import { loadBlueprint, loadLessons, loadQuestionIndex, loadQuestionMap, questionFileKey } from '../content/loader';
import { db } from '../db/db';
import { domainName, taskIndex } from '../domain/blueprint';
import { lastReviewItems } from '../domain/last-review';
import { relatedLessons } from '../domain/progress';
import { EMPTY_FILTER, filterPractice, filterToQuery } from '../domain/selection';
import { readUnfinishedMockIds } from '../state/sessions';
import { useStudy } from '../state/study';
import { useReturnPosition, useSavedPosition } from '../state/useReturnPosition';

const filters = ['wrong', 'flagged'] as const;
const labels = { wrong: '間違えた問題', flagged: 'フラグを付けた問題' };
const reviewQuery = 'from=last-review';

export default function LastReviewPage() {
  const { history, events } = useStudy();
  const index = use(loadQuestionIndex());
  const local = useLiveQuery(async () => ({ mocks: await db.sessions.where('kind').equals('mock').toArray(), hidden: await readUnfinishedMockIds() }), []);
  if (!local) return <div className="page-loading" role="status">読み込み中…</div>;
  const items = lastReviewItems(index, history, events, local.mocks, local.hidden);
  return <ReviewList items={items} />;
}

function ReviewList({ items }: { items: ReturnType<typeof lastReviewItems> }) {
  const { history } = useStudy();
  const blueprint = use(loadBlueprint());
  const lessons = use(loadLessons());
  const questions = use(loadQuestionMap(items.map(({ q }) => questionFileKey(q))));
  const tasks = taskIndex(blueprint);
  const root = useRef<HTMLDivElement>(null);
  const position = useSavedPosition('practice:last-review');
  const [statuses, setStatuses] = useState(() => {
    const view = position.saved?.view;
    return filters.filter((s) => !Array.isArray(view) || view.includes(s));
  });
  useReturnPosition(position, root, statuses);

  const rows = items.filter((item) => questions.has(item.q.id) && statuses.some((s) => item[s]));
  const retry = filterPractice(rows.map(({ q }) => q), { ...EMPTY_FILTER, statuses }, history);
  const query = `${filterToQuery({ statuses })}&${reviewQuery}`;
  const groups = new Map<number, Map<string, typeof rows>>();
  for (const row of rows) {
    const { domain, taskStatement } = row.q;
    if (!groups.has(domain)) groups.set(domain, new Map());
    const group = groups.get(domain)!;
    if (!group.has(taskStatement)) group.set(taskStatement, []);
    group.get(taskStatement)!.push(row);
  }
  const seen = new Set<string>();

  return (
    <div ref={root}>
      <h1>直前の見直し</h1>
      <p role="status">見直す問題 {rows.length} 問</p>
      <div className="sticky-actions" style={{ position: 'static', justifyContent: 'flex-start', alignItems: 'center' }}>
        <fieldset>
          <legend>見直す問題を選ぶ</legend>
          <div className="chips">
            {filters.map((s) => (
              <label key={s} className="chip" style={{ minHeight: 44 }}>
                <input type="checkbox" checked={statuses.includes(s)}
                  onChange={() => setStatuses((prev) => filters.filter((key) => key === s ? !prev.includes(s) : prev.includes(key)))} />
                {labels[s]}
              </label>
            ))}
          </div>
        </fieldset>
        {retry.length > 0 && (
          <Link className="btn primary" to={`/practice?${query}`}>この問題を解き直す（{retry.length} 問）</Link>
        )}
        {rows.length === 0 && <Link className="btn" to={`/practice?${reviewQuery}`}>演習へ</Link>}
      </div>
      {rows.length === 0 && (
        <p>{statuses.length ? '問題を間違えたり、フラグを付けたりすると、ここに要点が出ます。' : '見直したい問題を上で選んでください。'}</p>
      )}
      {[...groups].map(([domain, group]) => (
        <section key={domain}>
          <h2>{domain > 0 && `${domain}. `}{withWordBreaks(domainName(blueprint, domain))}</h2>
          {[...group].map(([task, entries]) => (
            <div className="card" key={task}>
              {domain > 0 && <h3>{task} {withWordBreaks(tasks.get(task)?.titleJa ?? '')}</h3>}
              <ul className="list" role="list">
                {entries.map(({ q, wrong, flagged }) => {
                  const lesson = relatedLessons(q, lessons)[0];
                  const points = questions.get(q.id)!.keyPoints.filter((point) => {
                    if (seen.has(point)) return false;
                    seen.add(point);
                    return true;
                  });
                  return (
                    <li key={q.id} style={{ breakInside: 'avoid' }}>
                      <div className="meta-row">
                        {wrong && <span className="badge ng">前回まちがい</span>}
                        {flagged && <span className="badge info">フラグ</span>}
                      </div>
                      {points.length > 0 ? (
                        <ul>{points.map((p) => <li key={p}>{withWordBreaks(p)}</li>)}</ul>
                      ) : <p className="small muted">上の問題と同じ要点です。</p>}
                      {lesson && (
                        <Link to={`/lessons/${lesson.id}`} style={{ display: 'inline-block', minHeight: 44, paddingBlock: 8 }}>
                          {withWordBreaks(lesson.title)}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

// 基礎講座: AWS 未経験者向けの基礎レッスンと確認問題
import { use, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { LessonRereadBadge, LessonRereadFilter, NO_REREAD_LESSONS } from '../components/LessonReread';
import { SaveError } from '../components/SaveError';
import { RevisionBadge } from '../components/ReviewStatus';
import { loadBlueprint, loadLessons, loadQuestionIndex } from '../content/loader';
import { lessonRereadCounts } from '../domain/lesson-reread';
import { lessonReadMap, percent, progressOf } from '../domain/progress';
import { randomRng } from '../domain/rng';
import { pickQuestions } from '../domain/selection';
import { createPracticeSession } from '../state/sessions';
import { useStudy } from '../state/study';
import { useSaveAction } from '../state/useSaveAction';
import { withWordBreaks } from '../components/word-breaks';

const QUIZ_LIMIT = 10;

export default function BasicsPage() {
  const lessons = use(loadLessons()).filter((l) => l.domain === 0);
  const index = use(loadQuestionIndex());
  const blueprint = use(loadBlueprint());
  const { events, history } = useStudy();
  const navigate = useNavigate();
  const { busy, error, run } = useSaveAction('確認問題を始められませんでした。もう一度お試しください。');
  const [rereadOnly, setRereadOnly] = useState(false);
  const read = lessonReadMap(events);
  const pool = index.filter((q) => q.pool === 'basics');
  const flagged = pool.filter((q) => history.flags.get(q.id));
  const p = progressOf(pool, history);
  const readCount = lessons.filter((l) => read.has(l.id)).length;
  const reread = lessonRereadCounts(events, lessons);

  const start = (questions: typeof pool, title: string) =>
    run(async () => {
      const ids = pickQuestions(questions, history, QUIZ_LIMIT, randomRng());
      const id = await createPracticeSession({ mode: 'basics', title, questionIds: ids });
      navigate(`/session/${id}`, { state: { backTo: '/basics' } });
    });

  return (
    <div>
      <h1>{withWordBreaks(blueprint?.basics.titleJa ?? '基礎講座')}</h1>
      <p className="muted">
        AWS を触ったことがない人のための基礎です。上から順に読み、各レッスンの確認問題で理解を確かめてください。基礎講座の問題は演習・模擬試験には出ません。
      </p>
      <div className="card">
        <div className="stat-grid">
          <div className="stat">
            <span className="stat-value">
              {readCount} / {lessons.length}
            </span>
            <span className="stat-label">読了したレッスン</span>
          </div>
          <div className="stat">
            <span className="stat-value">
              {p.answered} / {p.total}
            </span>
            <span className="stat-label">回答した確認問題</span>
          </div>
          <div className="stat">
            <span className="stat-value">{percent(p.lastCorrect, p.answered)}%</span>
            <span className="stat-label">最後の回答の正答率</span>
          </div>
        </div>
        {pool.length > 0 && (
          <div className="btn-row">
            <button type="button" className="btn primary" onClick={() => start(pool, '基礎講座の確認問題')} disabled={busy}>
              確認問題を {Math.min(QUIZ_LIMIT, pool.length)} 問解く（未回答を優先）
            </button>
            {flagged.length > 0 && (
              <button type="button" className="btn" onClick={() => start(flagged, '基礎講座のフラグを付けた問題')} disabled={busy}>
                {flagged.length > QUIZ_LIMIT ? `フラグを付けた問題を ${QUIZ_LIMIT} 問解く` : `フラグを付けた ${flagged.length} 問を解く`}
              </button>
            )}
          </div>
        )}
        <SaveError text={error} />
      </div>
      {lessons.some((l) => l.checkIds?.length) && (
        <LessonRereadFilter checked={rereadOnly} onChange={setRereadOnly} count={lessons.filter((l) => reread.has(l.id)).length} />
      )}
      {rereadOnly && reread.size === 0 ? (
        <p className="notice">{NO_REREAD_LESSONS}</p>
      ) : lessons.length === 0 ? (
        <div className="notice warn">基礎講座のレッスンはまだありません。</div>
      ) : (
        <ol className="list card">
          {lessons.map((l, i) => {
            if (rereadOnly && !reread.has(l.id)) return null;
            const qp = progressOf(
              l.questionIds.map((id) => ({ id })),
              history,
            );
            return (
              <li key={l.id} className="row-between">
                <span>
                  <span className="muted">{i + 1}. </span>
                  <Link to={`/lessons/${l.id}`}>{withWordBreaks(l.title)}</Link>
                  {' '}<RevisionBadge status={l.status} />
                  <span className="small muted">
                    {' '}
                    約 {l.estimatedMinutes} 分{l.questionIds.length > 0 ? `・確認問題 ${qp.answered}/${qp.total}` : ''}
                  </span>
                </span>
                {(read.has(l.id) || reread.has(l.id)) && (
                  <span className="meta-row">
                    {read.has(l.id) && <span className="badge ok">読了</span>}
                    <LessonRereadBadge count={reread.get(l.id)} />
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// 演習・復習・基礎講座・レッスンの確認問題を1問ずつ解く画面
import { Suspense, use, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { appendEvent, recordInSession } from '../db/repo';
import { fileKeysFor, loadLessons, loadQuestionIndex, loadQuestionMap } from '../content/loader';
import type { Question } from '../content/types';
import type { Confidence } from '../domain/events';
import { isCorrectSelection, optionOrder } from '../domain/grading';
import { CONFIDENCES } from '../domain/labels';
import type { PracticeResult, PracticeSession } from '../domain/session';
import { AnswerFeedback } from '../components/AnswerFeedback';
import { QuestionView, selectionHint } from '../components/QuestionView';
import { useStudy } from '../state/study';
import { useSaveAction } from '../state/useSaveAction';
import { SaveError } from '../components/SaveError';
import { useCatalogContext } from '../state/useContent';
import { createPracticeSession, updateSession } from '../state/sessions';
import { withWordBreaks } from '../components/word-breaks';

export default function PracticeSessionPage() {
  const { id = '' } = useParams();
  const session = useLiveQuery(async () => (await db.sessions.get(id)) ?? null, [id]);
  if (session === undefined) {
    return (
      <div className="page-loading" role="status">
        読み込み中…
      </div>
    );
  }
  if (!session || session.kind !== 'practice') {
    return (
      <div className="card">
        <h1>セッションが見つかりません</h1>
        <p>このセッションは終了したか、削除されました。</p>
        <Link className="btn" to="/practice">
          演習へ
        </Link>
      </div>
    );
  }
  return <PracticeRunner session={session} />;
}

function PracticeRunner({ session }: { session: PracticeSession }) {
  const index = use(loadQuestionIndex());
  const questions = use(loadQuestionMap(fileKeysFor(session.questionIds, index)));
  const total = session.questionIds.length;
  if (session.index >= total) return <SessionSummary session={session} questions={questions} />;
  const qid = session.questionIds[session.index]!;
  const q = questions.get(qid);
  return (
    <div>
      <div className="row-between">
        <h1 style={{ margin: 0 }}>{withWordBreaks(session.title)}</h1>
        <span className="muted small">
          {session.index + 1} / {total} 問
        </span>
      </div>
      <div className="progress" aria-hidden="true" style={{ margin: '8px 0 12px' }}>
        <span style={{ width: `${(session.index / total) * 100}%` }} />
      </div>
      {q ? (
        <QuestionStep key={`${session.id}/${qid}`} session={session} q={q} position={`問 ${session.index + 1}`} />
      ) : (
        <div className="card">
          <p>この問題（{withWordBreaks(qid)}）は現在のコンテンツにありません。次へ進んでください。</p>
          <NextButton session={session} />
        </div>
      )}
    </div>
  );
}

function NextButton({ session, label }: { session: PracticeSession; label?: string }) {
  const last = session.index + 1 >= session.questionIds.length;
  const next = () =>
    updateSession<PracticeSession>(session.id, (s) => {
      if (s.index !== session.index) return s; // 別の画面で進めたあと
      return { ...s, index: s.index + 1, ...(s.index + 1 >= s.questionIds.length ? { finishedAt: Date.now() } : {}) };
    });
  return (
    <button type="button" className="btn primary" onClick={next}>
      {label ?? (last ? '結果を見る' : '次の問題へ')}
    </button>
  );
}

function PracticeFeedback({ q, order, result, position }: {
  q: Question; order: string[]; result: PracticeResult; position: string;
}) {
  const { history } = useStudy();
  const lessons = use(loadLessons());
  const catalog = useCatalogContext();
  const flagged = history.flags.get(q.id) ?? false;
  return (
    <AnswerFeedback
      q={q}
      order={order}
      selected={result.selected}
      correct={result.correct}
      missReason={history.missReasons.get(result.answerEventId) ?? null}
      onMissReason={(reason) => appendEvent({ type: 'miss-reason', questionId: q.id, answerEventId: result.answerEventId, reason })}
      flagged={flagged}
      onToggleFlag={() => appendEvent({ type: 'flag', questionId: q.id, flagged: !flagged })}
      lessons={lessons}
      catalog={catalog}
      position={position}
    />
  );
}

/**
 * 解説から図鑑などへ移って「戻る」で帰ったときに、読んでいた位置と開いていた解説に戻す。
 * 途中の回を端末から読み終えるまで画面が短く、ブラウザーは位置を戻せないので、履歴の 1 件ごとに控える。
 */
function useReturnPosition(id: string, root: RefObject<HTMLElement | null>) {
  const navigation = useNavigationType();
  const key = `practice-position:${useLocation().key}`;
  const [saved] = useState<{ y: number; open: unknown[] } | null>(() => {
    if (navigation !== 'POP') return null;
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      if (value?.id === id && Number.isFinite(value.y) && Array.isArray(value.open)) return value;
    } catch { /* 読めなければ、ふつうに開く */ }
    return null;
  });
  useLayoutEffect(() => {
    const el = root.current!;
    if (saved) window.scrollTo(0, saved.y);
    return () => {
      const open = Array.from(el.querySelectorAll<HTMLElement>('details[open][data-question]'), (d) => d.dataset.question);
      try {
        sessionStorage.setItem(key, JSON.stringify({ id, y: window.scrollY, open }));
      } catch { /* 控えられない端末でも移動を妨げない */ }
    };
  }, [id, key, root, saved]);
  return saved;
}

type Draft = { selected: string[]; confidence: Confidence | null };

function readDraft(key: string, q: Question): Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    const ids: unknown[] = Array.isArray(saved?.selected) ? saved.selected : [];
    const selected = [...new Set(ids.filter((id): id is string => q.options.some((o) => o.id === id)))];
    return {
      selected: q.type === 'single' && selected.length > 1 ? [] : selected,
      confidence: CONFIDENCES.find((c) => c === saved?.confidence) ?? null,
    };
  } catch {
    return { selected: [], confidence: null };
  }
}

function QuestionStep({ session, q, position }: { session: PracticeSession; q: Question; position: string }) {
  const order = useMemo(() => optionOrder(session.id, q), [session.id, q]);
  const result = session.results[q.id];
  const draftKey = `practice-draft:${session.id}:${q.id}`;
  const [draft] = useState(() => readDraft(draftKey, q));
  const [selected, setSelected] = useState(draft.selected);
  const [confidence, setConfidence] = useState(draft.confidence);
  const { busy, error, run } = useSaveAction('回答を記録できませんでした。もう一度お試しください。');
  const startedAt = useRef(Date.now());
  const topRef = useRef<HTMLDivElement>(null);

  const returned = useReturnPosition(`${session.id}/${q.id}`, topRef);
  const restored = useRef(!!returned && !!result);
  useEffect(() => {
    if (restored.current) {
      restored.current = false;
      return;
    }
    topRef.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
  }, [result ? 'answered' : 'question']);

  useEffect(() => {
    if (result) return;
    try {
      if (selected.length || confidence) sessionStorage.setItem(draftKey, JSON.stringify({ selected, confidence }));
      else sessionStorage.removeItem(draftKey);
    } catch { /* 下書きを保存できない端末でも回答できるようにする */ }
  }, [draftKey, selected, confidence, result]);

  const hint = selectionHint(q, selected.length);
  const ready = !hint && confidence !== null;

  async function submit() {
    if (!ready || !confidence) return;
    const correct = isCorrectSelection(q, selected);
    const durationMs = Date.now() - startedAt.current;
    await run(async () => {
      await recordInSession<PracticeSession>(session.id, (s, make) => {
        if (s.results[q.id]) return null; // 別の画面で回答済み
        const events = make([
          { type: 'answer', questionId: q.id, selected, correct, confidence, mode: session.mode, sessionId: session.id, durationMs },
        ]);
        const result = { selected, confidence, correct, answerEventId: events[0]!.eventId, durationMs };
        return { session: { ...s, results: { ...s.results, [q.id]: result } }, events };
      });
      try {
        sessionStorage.removeItem(draftKey);
      } catch { /* 回答は記録済み */ }
    });
  }

  return (
    <div ref={topRef} tabIndex={-1} style={{ outline: 'none' }}>
      {result ? (
        <div className="card">
          <PracticeFeedback q={q} order={order} result={result} position={position} />
          <div className="sticky-actions">
            <NextButton session={session} />
          </div>
        </div>
      ) : (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <QuestionView
            q={q}
            order={order}
            selected={selected}
            onSelect={setSelected}
            confidence={confidence}
            onConfidence={setConfidence}
            disabled={busy}
            position={position}
          />
          <SaveError text={error} />
          <div className="sticky-actions">
            <span className="hint" aria-live="polite">
              {hint || (confidence === null ? '自信度を選んでください' : '')}
            </span>
            <button type="submit" className="btn primary" disabled={!ready || busy}>
              回答する
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function SummaryRow({ session, id, q, position, defaultOpen }: {
  session: PracticeSession; id: string; q: Question | undefined; position: string; defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const result = session.results[id];
  const row = (
    <>
      <span>
        <span className={`badge ${result?.correct ? 'ok' : 'ng'}`}>{result ? (result.correct ? '正解' : '不正解') : '未回答'}</span>{' '}
        {position}（タスク {q?.taskStatement ?? '—'}）
      </span>{' '}
      <span className="small muted">{withWordBreaks(Array.from(q?.stem ?? id).slice(0, 36).join(''))}…</span>
    </>
  );
  if (!result || !q) return <li className="card row-between">{row}</li>;
  return (
    <li>
      <details className="card" data-question={id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary style={{ cursor: 'pointer', minHeight: 44 }}>{row}</summary>
        {/* 再読み込みの直後は解説の材料を読む間がある。画面全体を読み込み中に替えると、位置が頭へ飛ぶ */}
        {open && (
          <Suspense fallback={<p role="status">読み込み中…</p>}>
            <PracticeFeedback q={q} order={optionOrder(session.id, q)} result={result} position={position} />
          </Suspense>
        )}
      </details>
    </li>
  );
}

function SessionSummary({ session, questions }: { session: PracticeSession; questions: Map<string, Question> }) {
  const navigate = useNavigate();
  const from = useLocation().state?.backTo;
  const section = useRef<HTMLElement>(null);
  const returned = useReturnPosition(`${session.id}/summary`, section);
  const answered = session.questionIds.filter((id) => session.results[id]);
  const correct = answered.filter((id) => session.results[id]?.correct);
  const wrong = answered.filter((id) => !session.results[id]?.correct);
  const fallback = session.mode === 'unit' ? (session.unitId ? `/course/${session.unitId}` : '/course')
    : session.mode === 'review' ? '/review' : session.mode === 'basics' ? '/basics' : session.mode === 'lesson' ? '/roadmap' : '/practice';
  const backTo = typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : fallback;
  async function retryWrong() {
    const newId = await createPracticeSession({ mode: session.mode, unitId: session.unitId, title: `${session.title}（解き直し）`, questionIds: wrong });
    navigate(`/session/${newId}`, { state: { backTo } });
  }
  return (
    <div>
      <h1>{withWordBreaks(session.title)}の結果</h1>
      <div className="card">
        <div className="stat">
          <span className="stat-value">
            {correct.length} / {answered.length} 問正解
          </span>
          <span className="stat-label">正答率 {answered.length ? Math.round((correct.length / answered.length) * 100) : 0}%</span>
        </div>
      </div>
      <section ref={section}>
        <h2>解いた問題</h2>
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {session.questionIds.map((id, i) => (
            <SummaryRow key={id} session={session} id={id} q={questions.get(id)} position={`問 ${i + 1}`} defaultOpen={!!returned?.open.includes(id)} />
          ))}
        </ul>
      </section>
      <div className="btn-row">
        {wrong.length > 0 && (
          <button type="button" className="btn primary" onClick={retryWrong}>
            間違えた {wrong.length} 問を解き直す
          </button>
        )}
        <Link className="btn" to={backTo}>
          {backTo.startsWith('/lessons/') ? 'レッスンに戻る' : '戻る'}
        </Link>
        <Link className="btn" to="/">
          ホームへ
        </Link>
      </div>
    </div>
  );
}

// 模擬試験を解く画面（タイマー、問題一覧からの移動、見直しフラグ、未回答とフラグの一覧、提出）
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { recordInSession } from '../db/repo';
import { fileKeysFor, loadQuestionIndex, loadQuestionMap } from '../content/loader';
import type { Question } from '../content/types';
import { optionOrder } from '../domain/grading';
import { formatDuration, gradeMock } from '../domain/mock';
import type { MockSession } from '../domain/session';
import { QuestionView, selectionHint } from '../components/QuestionView';
import { SaveError } from '../components/SaveError';
import { useHoldUpdateToast } from '../components/toast-hold';
import { canSaveMock, useMockScreen, type MockScreen } from '../state/one-screen';
import { updateSession } from '../state/sessions';
import { useStudy } from '../state/study';
import { useSaveAction } from '../state/useSaveAction';
import { useNow } from '../state/useNow';

export default function MockSessionPage() {
  const { id = '' } = useParams();
  const { events } = useStudy();
  const submitted = events.some((e) => e.type === 'mock-result' && e.sessionId === id);
  if (submitted) return <Navigate to={`/mock/result/${id}`} replace />;
  return <MockAttempt key={id} id={id} />;
}

const loading = <div className="page-loading" role="status">読み込み中…</div>;

function MockAttempt({ id }: { id: string }) {
  const { screen, takeOver } = useMockScreen(id);
  // 引き継ぐ前の読み取り結果が残っていても、新しく読み終えるまで問題を出さない。
  const loaded = useLiveQuery(async () => ({ screen, session: await db.sessions.get(id) }), [id, screen]);
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    notice.current?.focus();
  }, [loaded?.screen]);

  if (screen === 'checking' || loaded?.screen !== screen) return loading;
  const { session } = loaded;
  if (!session || session.kind !== 'mock') {
    return (
      <div className="card">
        <h1>模擬試験が見つかりません</h1>
        <Link className="btn" to="/mock">
          模擬試験へ
        </Link>
      </div>
    );
  }
  if (session.discarded) {
    return (
      <div className="card">
        <h1>{session.title}</h1>
        <p className="notice warn" role="status">
          制限時間が過ぎていて、採点できる回答が 1 問もなかったため、この回は採点せずに終了しました（結果は記録していません）。
        </p>
        <Link className="btn" to="/mock">
          模擬試験へ
        </Link>
      </div>
    );
  }
  if (session.finishedAt !== undefined) return <Navigate to={`/mock/result/${id}`} replace />;
  if (typeof screen === 'string') {
    return (
      <div className="card">
        <h1>{session.title}</h1>
        <p ref={notice} role="status" tabIndex={-1}>
          {screen === 'elsewhere' ? 'この模試は、別の画面で開いています'
            : screen === 'lost' ? '別の画面で続けています' : '模試を開けませんでした。もう一度お試しください。'}
        </p>
        <button type="button" className="btn primary" onClick={takeOver}>
          {screen === 'failed' ? 'もう一度試す' : 'この画面で続ける'}
        </button>
      </div>
    );
  }
  // 教材を待つ間も、この画面の受け持ちは保つ。
  return <Suspense fallback={loading}><MockRunner session={session} screen={screen} /></Suspense>;
}

type View = 'question' | 'review';
type Timing = { qid: string | null; at: number; pausedAt?: number };

function addTime(times: Record<string, number>, { qid, at, pausedAt }: Timing, until: number) {
  const elapsed = Math.min(until, pausedAt ?? until) - at;
  if (qid && elapsed > 0) times[qid] = (times[qid] ?? 0) + elapsed;
}

function MockRunner({ session, screen }: { session: MockSession; screen: MockScreen }) {
  const index = use(loadQuestionIndex());
  const questions = use(loadQuestionMap(fileKeysFor(session.questionIds, index)));
  useHoldUpdateToast();
  const now = useNow(1000);
  const [view, setView] = useState<View>('question');
  const [confirming, setConfirming] = useState(false);
  const { error, run } = useSaveAction('提出できませんでした。もう一度お試しください。');
  const total = session.questionIds.length;
  const currentQid = session.questionIds[Math.min(session.index, total - 1)] ?? null;
  const questionRef = useRef<HTMLDivElement>(null);
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const movingTo = useRef<{ qid: string | null; saving?: Promise<void> } | null>(null);

  useEffect(() => {
    // 見直しから別の問題を選んだとき、保存が反映されるまで前の問題を読み上げない。
    if (view !== 'question' || (movingTo.current && movingTo.current.qid !== currentQid)) return;
    if (!movingTo.current?.saving) movingTo.current = null;
    questionRef.current?.focus({ preventScroll: true });
  }, [view, currentQid]);

  useEffect(() => {
    if (view === 'review') reviewRef.current?.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    (confirming ? dialogRef : submitRef).current?.focus({ preventScroll: true });
  }, [confirming]);

  // 移動の保存待ちにタブを隠したら、保存先が決まるまで中断時刻を控える。
  const timing = useRef<Timing>({ qid: document.visibilityState === 'hidden' ? null : currentQid, at: Date.now() });
  const submitting = useRef(false);
  const missed = useRef<Record<string, number>>({});
  const [timeError, setTimeError] = useState('');
  const deadline = session.startedAt + session.timeLimitMs;

  const withElapsed = useCallback((s: MockSession, measured: Timing, until: number) => {
    const timeSpent = { ...s.timeSpent };
    for (const [id, ms] of Object.entries(missed.current)) timeSpent[id] = (timeSpent[id] ?? 0) + ms;
    addTime(timeSpent, measured, until);
    return { ...s, timeSpent };
  }, []);

  const update = useCallback(
    (fn: (s: MockSession) => MockSession | null) => {
      if (screen.lost) return;
      // 押した時点で保存を始める。引き継ぎより先に並んだ回答はそのまま残す。
      return updateSession<MockSession>(session.id, (s) => canSaveMock(s, screen) ? fn(s) : null);
    },
    [session.id, screen],
  );

  // 時間切れのあとは、提出の保存に失敗していても回答を変えさせない
  const updateAnswer = useCallback(
    (fn: (s: MockSession) => MockSession) => {
      const pressedAt = Date.now(); // 保存を待つあいだに締切を過ぎても、締切の前に選んだ回答は残す
      return update((s) => pressedAt >= s.startedAt + s.timeLimitMs ? null : fn(s));
    },
    [update],
  );

  // 保存を待つ時間を前の問題に足さないように、操作した時刻で区切る。
  const saveTime = useCallback(async (nextQid: string | null, move?: { index: number; from: string | null }) => {
    if (submitting.current || screen.lost) return;
    const measured = timing.current;
    const at = Math.min(Date.now(), deadline);
    if (!move && movingTo.current?.saving) {
      if (nextQid === null && measured.qid) measured.pausedAt ??= at;
      return;
    }
    timing.current = { qid: document.visibilityState === 'hidden' ? null : nextQid, at };
    if (!move && (!measured.qid || at <= measured.at) && !Object.keys(missed.current).length) return;
    try {
      await update((s) => ({ ...withElapsed(s, measured, at), index: move?.index ?? s.index }));
      missed.current = {};
      setTimeError('');
    } catch {
      // 移動できなければ、次の区間も表示中の問題の時間にする。
      if (move) {
        if (timing.current.qid) timing.current.qid = move.from;
        movingTo.current = null;
      }
      addTime(missed.current, measured, at);
      setTimeError(move ? '移動先を保存できませんでした。もう一度お試しください。'
        : '解答時間を保存できませんでした。次の保存か提出のときにもう一度試します。');
    }
  }, [deadline, screen, update, withElapsed]);

  useEffect(() => {
    const onVisibility = () => {
      if (submitting.current) return;
      if (document.visibilityState === 'hidden') return void saveTime(null);
      const { at, pausedAt } = timing.current;
      const resumedAt = Math.min(Date.now(), deadline);
      timing.current = {
        qid: view === 'question' ? movingTo.current?.qid ?? currentQid : null,
        at: pausedAt === undefined ? resumedAt : at + (resumedAt - pausedAt),
      };
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [saveTime, view, currentQid, deadline]);
  useEffect(() => {
    // 引き継がれたあとは保存できないので、解いている間に少しずつ残す。
    const save = () => saveTime(timing.current.qid);
    const timer = screen.id ? setInterval(save, 3000) : undefined;
    const leave = (event: PageTransitionEvent) => {
      // 履歴に画面を残すときは Dexie がこの場で接続を閉じる。
      if (!event.persisted) saveTime(null);
    };
    window.addEventListener('pagehide', leave, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', leave, true);
      save();
    };
  }, [saveTime, screen]);

  const submit = useCallback(
    () =>
      run(async () => {
        if (movingTo.current?.saving) await movingTo.current.saving;
        if (screen.lost) return;
        submitting.current = true;
        try {
          await recordInSession<MockSession>(session.id, (s, make) => {
            if (screen.lost || !canSaveMock(s, screen)) return null;
            const t = Date.now();
            const final = withElapsed(s, timing.current, Math.min(t, deadline));
            const answered = s.questionIds.some((qid) => questions.has(qid) && (s.answers[qid]?.length ?? 0) > 0);
            // 時間切れで未回答なら採点しない（保留模試の初回が 0% で確定するのを防ぐ）
            if (!answered && t >= deadline) return { session: { ...final, finishedAt: t, discarded: true }, events: [] };
            return { session: { ...final, finishedAt: t }, events: make(gradeMock(final, questions, t)) };
          });
        } finally {
          submitting.current = false;
        }
      }),
    [deadline, questions, run, session.id, screen, withElapsed],
  );

  const remaining = deadline - now;
  useEffect(() => {
    if (remaining <= 0) void submit();
  }, [remaining, submit]);

  // 教材から外れた問題は採点しないので、総数、回答済み、未回答、フラグのどれにも数えない
  const items = session.questionIds.map((id, i) => {
    const q = questions.get(id);
    const count = session.answers[id]?.length ?? 0;
    const hint = q?.type === 'multiple' && count > 0 ? selectionHint(q, count) : '';
    return { id, i, included: !!q, answered: !!q && count > 0, flag: !!q && session.flags[id], hint };
  });
  const graded = items.filter((item) => item.included).length;
  const unanswered = items.filter((item) => item.included && !item.answered);
  const answeredCount = graded - unanswered.length;
  const flagged = items.filter((item) => item.flag);
  const mismatches = items.filter((item) => item.hint);

  const goTo = (i: number) => {
    if (submitting.current || movingTo.current?.saving) return;
    const qid = session.questionIds[i] ?? null;
    setView('question');
    setConfirming(false);
    // 前の移動を保存したあと、画面が追いつく前なら、その移動先から移る。
    const from = movingTo.current?.qid ?? currentQid;
    const move = { qid, saving: saveTime(qid, { index: i, from }) };
    movingTo.current = move;
    void move.saving.then(() => {
      if (movingTo.current === move) movingTo.current = qid === currentQid ? null : { qid };
    });
    window.scrollTo?.(0, 0);
  };
  const openReview = () => {
    if (submitting.current || movingTo.current?.saving) return;
    setView('review');
    saveTime(null);
    window.scrollTo?.(0, 0);
  };

  const header = (
    <>
      <div className="row-between" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0, fontSize: '1.15rem' }}>{session.title}</h1>
        <span className={`timer ${remaining < 5 * 60_000 ? 'low' : ''}`} role="timer" aria-label="残り時間">
          残り {formatDuration(remaining)}
        </span>
      </div>
      <SaveError text={error || timeError} />
    </>
  );

  const grid = (
    <div className="nav-grid" role="list" aria-label="問題一覧">
      {items.map(({ id, i, included, answered, flag, hint }) => {
        const cls = [
          answered ? 'answered' : '',
          flag ? 'flagged' : '',
          included ? '' : 'ungraded',
          view === 'question' && i === session.index ? 'current' : '',
        ].join(' ');
        const state = !included ? '採点に含めない' : [answered ? '回答済み' : '未回答', hint, flag && 'フラグあり'].filter(Boolean).join('・');
        return (
          <button key={id} type="button" role="listitem" className={cls} onClick={() => goTo(i)} aria-label={`問 ${i + 1}（${state}）`}>
            {i + 1}
          </button>
        );
      })}
    </div>
  );

  if (view === 'review') {
    const removed = total - graded;
    const mismatchLinks = mismatches.length > 0 && (
      <ul className="chips" style={{ listStyle: 'none', padding: 0 }}>
        {mismatches.map(({ id, i, hint }) => (
          <li key={id}>
            <button type="button" className="btn" onClick={() => goTo(i)}>
              問 {i + 1}　{hint}
            </button>
          </li>
        ))}
      </ul>
    );
    return (
      <div>
        {header}
        <section className="card" aria-labelledby="review-h">
          <h2 ref={reviewRef} tabIndex={-1} id="review-h" style={{ marginTop: 0 }}>
            見直し
          </h2>
          <p>
            回答済み {answeredCount} / {graded} 問 ・ 未回答 {unanswered.length} 問 ・ フラグ {flagged.length} 問
          </p>
          {removed > 0 && <p className="small">教材から外れた {removed} 問は、採点に含めません（回答しなくてかまいません）。上の数には入れず、下の一覧では番号に取り消し線を引いています。</p>}
          {grid}
          {mismatches.length > 0 && <h3>選んだ数が合わない問題</h3>}
          {mismatchLinks}
          <h3>未回答の問題</h3>
          {unanswered.length === 0 ? (
            <p className="muted">ありません。</p>
          ) : (
            <ul className="chips" style={{ listStyle: 'none', padding: 0 }}>
              {unanswered.map(({ id, i }) => (
                <li key={id}>
                  <button type="button" className="btn" onClick={() => goTo(i)}>
                    問 {i + 1}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <h3>見直しフラグを付けた問題</h3>
          {flagged.length === 0 ? (
            <p className="muted">ありません。</p>
          ) : (
            <ul className="chips" style={{ listStyle: 'none', padding: 0 }}>
              {flagged.map(({ id, i }) => (
                <li key={id}>
                  <button type="button" className="btn" onClick={() => goTo(i)}>
                    ⚑ 問 {i + 1}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {confirming ? (
          <div ref={dialogRef} tabIndex={-1} className="notice warn" role="alertdialog" aria-labelledby="confirm-h">
            <p id="confirm-h">
              <strong>提出しますか？</strong>
              {mismatches.length > 0 && ` 選んだ数が合わない ${mismatches.length} 問は、このまま提出すると不正解になります。`}
              {unanswered.length > 0 && ` 未回答が ${unanswered.length} 問あります（不正解として採点します）。`}
              提出すると採点され、この回はやり直せません。
            </p>
            <div className="btn-row">
              <button type="button" className="btn primary" onClick={() => void submit()}>
                提出を確定する
              </button>
              <button type="button" className="btn" onClick={() => setConfirming(false)}>
                キャンセル
              </button>
            </div>
          </div>
        ) : (
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => goTo(session.index)}>
              問題に戻る
            </button>
            <button ref={submitRef} type="button" className="btn primary" onClick={() => setConfirming(true)}>
              提出する
            </button>
          </div>
        )}
      </div>
    );
  }

  const q = currentQid ? questions.get(currentQid) : undefined;
  return (
    <div>
      {header}
      <div className="progress" aria-hidden="true" style={{ marginBottom: 12 }}>
        <span style={{ width: `${(answeredCount / Math.max(1, graded)) * 100}%` }} />
      </div>
      <div key={currentQid} ref={questionRef} tabIndex={-1} style={{ outline: 'none' }} className="card">
        {q ? (
          <MockQuestion session={session} q={q} position={`問 ${session.index + 1} / ${total}`} update={updateAnswer} />
        ) : (
          'この問題は現在のコンテンツにありません。採点には含めません。次へ進んでください。'
        )}
      </div>
      <div className="sticky-actions">
        <button type="button" className="btn" disabled={session.index === 0} onClick={() => goTo(session.index - 1)}>
          ← 前へ
        </button>
        {session.index + 1 < total ? (
          <button type="button" className="btn primary" onClick={() => goTo(session.index + 1)}>
            次へ →
          </button>
        ) : (
          <button type="button" className="btn primary" onClick={openReview}>
            見直しへ
          </button>
        )}
        <button type="button" className="btn" onClick={openReview}>
          見直し・提出
        </button>
      </div>
      <details className="filter">
        <summary style={{ minHeight: 44 }}>問題一覧（回答済み {answeredCount} / {graded}）</summary>
        {grid}
      </details>
    </div>
  );
}

function MockQuestion({
  session,
  q,
  position,
  update,
}: {
  session: MockSession;
  q: Question;
  position: string;
  update: (fn: (s: MockSession) => MockSession) => void;
}) {
  const order = useMemo(() => optionOrder(session.id, q), [session.id, q]);
  const selected = session.answers[q.id] ?? [];
  const flagged = !!session.flags[q.id];
  return (
    <>
      <QuestionView
        q={q}
        order={order}
        selected={selected}
        onSelect={(next) => void update((s) => {
          const ids = typeof next === 'function' ? next(s.answers[q.id] ?? []) : next;
          return { ...s, answers: { ...s.answers, [q.id]: ids } };
        })}
        confidence={session.confidence[q.id] ?? null}
        onConfidence={(c) => void update((s) => ({ ...s, confidence: { ...s.confidence, [q.id]: c } }))}
        position={position}
        confidenceLabel="自信度（任意）"
      />
      <div className="btn-row">
        <button
          type="button"
          className="btn"
          aria-pressed={flagged}
          onClick={() => void update((s) => ({ ...s, flags: { ...s.flags, [q.id]: !s.flags[q.id] } }))}
        >
          {flagged ? '⚑ 見直しフラグを外す' : '⚐ 見直しフラグを付ける'}
        </button>
      </div>
    </>
  );
}

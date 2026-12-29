// 模擬試験の結果: ドメイン別の正答率、1問あたりの時間、全問の解説
import { use, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigationType, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { appendEvent } from '../db/repo';
import { fileKeysFor, loadBlueprint, loadQuestionIndex, loadQuestionMap } from '../content/loader';
import type { QuestionMeta } from '../content/types';
import type { AppEvent, MockResultEvent } from '../domain/events';
import { optionOrder } from '../domain/grading';
import { FULL_MOCK_SIZE, firstAttempt, formatDuration, mockReport, type MockReport } from '../domain/mock';
import { AnswerFeedback } from '../components/AnswerFeedback';
import { useStudy } from '../state/study';
import { useCatalogContext } from '../state/useContent';
import { loadLessons } from '../content/loader';
import { TableWrap } from '../components/TableWrap';
import { mockKindLabel } from '../domain/labels';
import { READINESS_POOLS, isHeldOutPool } from '../../../scripts/lib/pools.mjs';
import { withWordBreaks } from '../components/word-breaks';

export default function MockResultPage() {
  const { id = '' } = useParams();
  const { key } = useLocation();
  const { events } = useStudy();
  const index = use(loadQuestionIndex());
  const report = useMemo(() => mockReport(events, id, index), [events, id, index]);
  const local = useLiveQuery(async () => {
    let flags: Record<string, boolean> = {};
    try {
      const session = await db.sessions.get(id);
      if (session?.kind === 'mock') flags = session.flags ?? {};
    } catch { /* 端末の記録が読めなくても、回答に残っているフラグは表示する */ }
    return { id, flags };
  }, [id]);
  if (!report) {
    return (
      <div className="card">
        <h1>結果が見つかりません</h1>
        <Link className="btn" to="/mock">
          模擬試験へ
        </Link>
      </div>
    );
  }
  // 未回答のフラグもそろってから、絞り込みと開いていた解説を復元する。
  if (local?.id !== id) return <div className="page-loading" role="status">読み込み中…</div>;
  return <MockResultView key={`${id}:${key}`} report={report} index={index} flags={local.flags} />;
}

type Filter = 'all' | 'wrong' | 'flagged' | 'unanswered';

type ResultPosition = { filter: Filter; open: string[]; y: number };

function useResultPosition(sessionId: string) {
  const entry = useLocation().key;
  const key = `mock-result:${sessionId}:${entry}`;
  const navigation = useNavigationType();
  const heading = useRef<HTMLHeadingElement>(null);
  const section = useRef<HTMLElement>(null);
  const [saved] = useState<ResultPosition | null>(() => {
    if (navigation !== 'POP') return null;
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      if (['all', 'wrong', 'flagged', 'unanswered'].includes(value?.filter) && Array.isArray(value.open) && Number.isFinite(value.y)) return value;
    } catch { /* 保存できない端末でも結果は表示する */ }
    return null;
  });
  const [filter, setFilter] = useState<Filter>(saved?.filter ?? 'all');
  const save = useEffectEvent((el: HTMLElement) => {
    const open = Array.from(el.querySelectorAll<HTMLDetailsElement>('details[open][data-question]'), (d) => d.dataset.question);
    try {
      sessionStorage.setItem(key, JSON.stringify({ filter, open, y: window.scrollY }));
    } catch { /* 空き容量がないときも移動を妨げない */ }
  });

  // 教材の読み込みと絞り込みが済んでから解説を開く。離れるときは一覧が消える前に記録する。
  // 「戻る」「進む」では、画面が替わる前にブラウザーが縦の位置を動かすので、その前（popstate）に記録する。
  // 次の画面を読み込んでいるあいだに同じ履歴へ戻ったら、この画面に残るので、次に離れるときにまた記録する。
  useLayoutEffect(() => {
    const el = section.current!;
    if (saved) {
      for (const detail of el.querySelectorAll<HTMLDetailsElement>('details[data-question]')) {
        detail.open = saved.open.includes(detail.dataset.question!);
      }
    } else {
      heading.current?.focus({ preventScroll: true });
    }
    window.scrollTo(0, saved?.y ?? 0);
    let left = false;
    const leave = () => {
      if (!left) save(el);
      left = true;
    };
    const move = () => {
      if ((window.history.state?.key ?? 'default') === entry) left = false;
      else leave();
    };
    window.addEventListener('popstate', move);
    return () => {
      window.removeEventListener('popstate', move);
      leave();
    };
  }, [saved, entry]);
  return { heading, section, filter, setFilter };
}

const OTHER_CONDITIONS = '解いた問題の正誤と自信度は、ほかの条件に入ります。';

function readinessNote(result: MockResultEvent, events: readonly AppEvent[], pct: number) {
  if (!isHeldOutPool(result.kind)) return null;
  if (!READINESS_POOLS.includes(result.kind)) {
    return `${mockKindLabel(result.kind)}の結果は、合格準備度の条件 1（保留模試 A・B の結果）には使いません。${result.answered > 0 ? OTHER_CONDITIONS : ''}`;
  }
  const first = firstAttempt(events, result.kind);
  if (first?.sessionId === result.sessionId) {
    return `初回の結果として合格準備度に反映されます（基準は 80% 以上）。${pct >= 80 ? '基準を満たしました。' : '基準に届きませんでした。'}`;
  }
  if (result.total < FULL_MOCK_SIZE || result.answered === 0) {
    const reason = result.total < FULL_MOCK_SIZE ? `採点できた問題が ${FULL_MOCK_SIZE} 問に満たない` : '1 問も回答していない';
    const retry = first ? '' : `${FULL_MOCK_SIZE} 問がそろった回をもう一度受けて、1 問以上に回答すると、その回を初回として数えます。`;
    return `${reason}ため、合格準備度の条件 1（保留模試 A・B の結果）には使いません。${result.answered > 0 ? OTHER_CONDITIONS : ''}${retry}`;
  }
  return '2回目以降の結果は、合格準備度の条件 1（保留模試 A・B の結果）には使いません。';
}

function MockResultView({ report, index, flags }: { report: MockReport; index: QuestionMeta[]; flags: Record<string, boolean> }) {
  const { result } = report;
  const { events, history } = useStudy();
  const blueprint = use(loadBlueprint());
  const questions = use(loadQuestionMap(fileKeysFor(result.questionIds, index)));
  const missingCount = report.questions.filter(({ questionId }) => !questions.has(questionId)).length;
  const lessons = use(loadLessons());
  const catalog = useCatalogContext();
  const { heading, section, filter, setFilter } = useResultPosition(result.sessionId);
  const pct = Math.round((result.correct / Math.max(1, result.total)) * 100);
  const domainName = (d: number) => blueprint?.domains.find((x) => x.id === d)?.nameJa ?? (d === 0 ? '基礎' : `ドメイン ${d}`);
  const note = readinessNote(result, events, pct);

  const items = report.questions.map((r, i) => ({ ...r, i, reviewFlag: r.answer?.flagged || flags[r.questionId] }));
  const rows = items.filter((r) => {
    if (filter === 'wrong') return !!r.answer && !r.correct;
    if (filter === 'flagged') return r.reviewFlag;
    if (filter === 'unanswered') return !r.answer;
    return true;
  });
  const FILTERS: [Filter, string][] = [
    ['all', `すべて（${report.questions.length}）`],
    ['wrong', `不正解（${report.questions.filter((r) => r.answer && !r.correct).length}）`],
    ['flagged', `フラグ（${items.filter((r) => r.reviewFlag).length}）`],
    ['unanswered', `未回答（${report.questions.filter((r) => !r.answer).length}）`],
  ];

  return (
    <div>
      <h1 ref={heading} tabIndex={-1}>{mockKindLabel(result.kind)}の結果</h1>
      <section className="card">
        <div className="stat-grid">
          <div className="stat">
            <span className="stat-value">{result.total > 0 ? `${pct}%` : '—'}</span>
            <span className="stat-label">
              正答率（{result.correct} / {result.total} 問）
            </span>
          </div>
          <div className="stat">
            <span className="stat-value">
              {result.answered} / {result.total}
            </span>
            <span className="stat-label">回答した問題</span>
          </div>
          <div className="stat">
            <span className="stat-value">{formatDuration(result.elapsedMs)}</span>
            <span className="stat-label">かかった時間（制限 {formatDuration(result.timeLimitMs)}）</span>
          </div>
          <div className="stat">
            <span className="stat-value">{result.total > 0 ? formatDuration(report.averageMs) : '—'}</span>
            <span className="stat-label">1問あたりの平均時間</span>
          </div>
        </div>
        {result.ungraded !== undefined && result.ungraded > 0 && (
          <p className="small">模試の途中で、問題の入れ替えや見直しのために教材から外れた {result.ungraded} 問は、採点できないため点数に含めていません。下の問題の番号は、残りの問題で付け直しています。</p>
        )}
        {note && <p className="small">{note}</p>}
        <p className="small muted">本番の換算スコアとは異なります。正答率は目安として使ってください。</p>
      </section>

      <section className="card" aria-labelledby="domain-h">
        <h2 id="domain-h">ドメイン別</h2>
        <TableWrap>
          <table className="data">
            <thead>
              <tr>
                <th>ドメイン</th>
                <th className="num">正解</th>
                <th className="num">正答率</th>
                <th className="bar-cell" aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {report.byDomain.map((d) => {
                const p = Math.round((d.correct / Math.max(1, d.total)) * 100);
                return (
                  <tr key={d.domain}>
                    <td>
                      {d.domain}. {domainName(d.domain)}
                    </td>
                    <td className="num">
                      {d.correct} / {d.total}
                    </td>
                    <td className="num">{p}%</td>
                    <td className="bar-cell" aria-hidden="true">
                      <div className={`progress ${p >= 70 ? 'ok' : ''}`}>
                        <span style={{ width: `${p}%` }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
        {missingCount > 0 && (
          <p className="small muted">このうち {missingCount} 問は、問題の入れ替えや見直しのため、現在の教材にはありません（正解・不正解は解いたときの記録です）。</p>
        )}
      </section>

      <section ref={section} aria-labelledby="all-h">
        <h2 id="all-h">全問の解説</h2>
        <div className="chips" role="group" aria-label="表示する問題">
          {FILTERS.map(([f, label]) => (
            <label key={f} className="chip">
              <input type="radio" name="result-filter" checked={filter === f} onChange={() => setFilter(f)} />
              {label}
            </label>
          ))}
        </div>
        {rows.length === 0 && <p className="muted">該当する問題はありません。</p>}
        {rows.map(({ questionId, answer, correct, i, reviewFlag }) => {
          const q = questions.get(questionId);
          const badge = <span className={`badge ${correct ? 'ok' : 'ng'}`}>{answer ? (correct ? '正解' : '不正解') : '未回答'}</span>;
          const marker = reviewFlag && <span aria-label="見直しフラグ"> ⚑</span>;
          if (!q) {
            return (
              <div key={questionId} className="card small muted">
                {badge} 問 {i + 1}: この問題（{withWordBreaks(questionId)}）は現在のコンテンツにありません。{marker}
              </div>
            );
          }
          const order = optionOrder(result.sessionId, q);
          const flagged = history.flags.get(q.id) ?? false;
          return (
            <details key={questionId} className="card" data-question={questionId}>
              <summary className="row-between" style={{ cursor: 'pointer' }}>
                <span>
                  {badge} 問 {i + 1}{' '}
                  <span className="small muted">タスク {q.taskStatement}</span>
                  {marker}
                </span>
                <span className="small muted">{answer ? formatDuration(answer.durationMs) : '—'}</span>
              </summary>
              <AnswerFeedback
                q={q}
                order={order}
                selected={answer?.selected ?? []}
                correct={correct}
                unanswered={!answer}
                {...(answer
                  ? {
                      missReason: history.missReasons.get(answer.eventId) ?? null,
                      onMissReason: (reason) =>
                        void appendEvent({ type: 'miss-reason', questionId: q.id, answerEventId: answer.eventId, reason }),
                    }
                  : {})}
                flagged={flagged}
                onToggleFlag={q.pool === 'practice' ? () => void appendEvent({ type: 'flag', questionId: q.id, flagged: !flagged }) : undefined}
                lessons={lessons}
                catalog={catalog}
              />
            </details>
          );
        })}
      </section>
      <div className="btn-row">
        <Link className="btn" to="/mock">
          模擬試験へ戻る
        </Link>
        <Link className="btn" to="/">
          ホームへ
        </Link>
      </div>
    </div>
  );
}

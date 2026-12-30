// 模擬試験: ランダム模試（演習プールから未回答を優先）と保留模試
import { use, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { loadQuestionIndex } from '../content/loader';
import { db } from '../db/db';
import type { MockSession, SessionRecord } from '../domain/session';
import {
  MOCK_SIZES,
  buildFixedMock,
  buildRandomMock,
  firstAttempt,
  fixedMockShortage,
  formatDuration,
  mockResults,
  planFixedMock,
  shownMockPools,
  timeLimitMsFor,
} from '../domain/mock';
import { randomRng } from '../domain/rng';
import { mockKindLabel, mockKindParts } from '../domain/labels';
import { unlockKey } from '../domain/settings';
import { READINESS_POOLS, mockLetter, type HeldOutPool } from '../../../scripts/lib/pools.mjs';
import { activeSessions, createMockSession } from '../state/sessions';
import { useStudy } from '../state/study';
import { useSaveAction } from '../state/useSaveAction';
import { TableWrap } from '../components/TableWrap';
import { SaveError } from '../components/SaveError';
import { Keep } from '../components/Keep';
import { withWordBreaks } from '../components/word-breaks';

function oldestFixed(active: readonly SessionRecord[], kind: HeldOutPool) {
  let oldest: MockSession | undefined;
  for (const s of active) {
    if (s.kind === 'mock' && s.mockKind === kind && (!oldest || s.startedAt < oldest.startedAt)) oldest = s;
  }
  return oldest;
}

/** 日時。枠が狭いときだけ、年の後ろと、日付と時刻の間で折る（数字の途中では折らない） */
function When({ at }: { at: number }) {
  const [date = '', time = ''] = new Date(at).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }).split(' ');
  const year = date.slice(0, date.indexOf('/') + 1);
  return (
    <>
      <span className="keep">
        <span className="digits">{year}</span>
        <span className="digits">{date.slice(year.length)}</span>
      </span>{' '}
      <span className="keep digits">{time}</span>
    </>
  );
}

export default function MockPage() {
  const index = use(loadQuestionIndex());
  const { history, events, settings } = useStudy();
  const navigate = useNavigate();
  const [size, setSize] = useState<number>(65);
  const { busy, error, run } = useSaveAction('模擬試験を始められませんでした。もう一度お試しください。');
  const [confirming, setConfirming] = useState<HeldOutPool | null>(null);
  const active = useLiveQuery(async () => (await activeSessions()).filter((s) => s.kind === 'mock'), []);
  // 別のタブで始めた回が終わっても、以前の開始確認をもう一度表示しない。
  useEffect(() => {
    if (confirming && active && !firstAttempt(events, confirming) && oldestFixed(active, confirming)) setConfirming(null);
  }, [active, confirming, events]);
  const practiceCount = index.filter((q) => q.pool === 'practice').length;
  const results = mockResults(events);
  const pools = shownMockPools(index);
  const uncounted = pools.filter((kind) => !READINESS_POOLS.includes(kind));
  const countedLetters = READINESS_POOLS.map(mockLetter).join('・');

  const startRandom = () =>
    run(async () => {
      const ids = buildRandomMock(index, history, size, randomRng());
      const title = ids.length >= 65 ? 'ランダム模試（本番形式）' : `ランダム模試（${ids.length} 問）`;
      const id = await createMockSession({ mockKind: 'random', title, questionIds: ids, timeLimitMs: timeLimitMsFor(ids.length) });
      navigate(`/mock/session/${id}`);
    });

  async function startFixed(kind: HeldOutPool) {
    if (!planFixedMock(index, kind).ready) return;
    setConfirming(null);
    await run(async () => {
      // 別のタブと同時に始めても重ならないよう、確認と作成をまとめる。
      const id = await db.transaction('rw', db.sessions, async () => {
        const existing = firstAttempt(events, kind) ? undefined : oldestFixed(await activeSessions(), kind);
        if (existing) return existing.id;
        const ids = buildFixedMock(index, kind, randomRng());
        return createMockSession({ mockKind: kind, title: mockKindLabel(kind), questionIds: ids, timeLimitMs: timeLimitMsFor(ids.length) });
      });
      navigate(`/mock/session/${id}`);
    });
  }

  const take = Math.min(size, practiceCount);
  return (
    <div>
      <h1>模擬試験</h1>
      <SaveError text={error} />
      {active && active.length > 0 && (
        <div className="notice warn">
          <p>途中の模擬試験があります。</p>
          <ul className="list">
            {active.map((s) => (
              <li key={s.id} className="row-between">
                <span>{withWordBreaks(s.title)}</span>
                <Link className="btn small primary" to={`/mock/session/${s.id}`}>
                  再開
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <section className="card" aria-labelledby="random-h">
        <h2 id="random-h">ランダム模試</h2>
        <p className="small muted">
          演習問題から、まだ解いていない問題を優先して出題します。本番形式はドメイン 1〜4 を 20・17・15・13 問、130
          分で解きます。採点は提出後にまとめて行います。
        </p>
        <fieldset>
          <legend>問題数</legend>
          <div className="chips">
            {MOCK_SIZES.map((n) => (
              <label key={n} className="chip">
                <input type="radio" name="mock-size" checked={size === n} onChange={() => setSize(n)} />
                {n === 65 ? '本番形式 65 問' : `ミニ ${n} 問`}（{Math.round(timeLimitMsFor(n) / 60000)} 分）
              </label>
            ))}
          </div>
        </fieldset>
        {practiceCount < size && practiceCount > 0 && (
          <p className="notice warn small">
            演習問題が {practiceCount} 問しかないため、{take} 問で実施します。
          </p>
        )}
        <div className="btn-row">
          <button type="button" className="btn primary" disabled={take === 0 || busy} onClick={startRandom}>
            {take > 0 ? `${take} 問で始める` : '演習問題がありません'}
          </button>
        </div>
      </section>

      <section className="card" aria-labelledby="fixed-h">
        <h2 id="fixed-h">保留模試 {pools.map(mockLetter).join('・')}</h2>
        <p className="small muted">
          演習には出てこない本番レベルの問題です。
          {uncounted.length === 0
            ? '初回の結果が合格準備度の判定に使われます。'
            : `${countedLetters} の初回の結果は、合格準備度の条件 1（保留模試 ${countedLetters} の結果）の判定に使われます。${uncounted.map((kind) => `${mockLetter(kind)} の結果は条件 1 には使いません。${mockLetter(kind)} で解いた問題の正誤と自信度は、ほかの条件に入ります。`).join('')}`}
          十分に準備してから、合格準備度の画面で解放してください。
        </p>
        {pools.map((kind) => {
          const plan = planFixedMock(index, kind);
          const unlocked = settings[unlockKey(kind)];
          const counted = READINESS_POOLS.includes(kind);
          const first = firstAttempt(events, kind);
          // 初回が決まる前だけ、途中の回を続けてもらう（2 つ並ぶと、どちらが初回になるかがあとで入れ替わる）
          const existing = first ? undefined : oldestFixed(active ?? [], kind);
          return (
            <div key={kind} style={{ padding: '8px 0', borderTop: '1px solid var(--border)' }}>
              <div className="row-between">
                <span>
                  <strong>{mockKindLabel(kind)}</strong>
                  {plan.ready ? `（${plan.ids.length} 問・${Math.round(timeLimitMsFor(plan.ids.length) / 60000)} 分）` : ''}
                  {first && <span className="small muted"> 初回 {Math.round((first.correct / Math.max(1, first.total)) * 100)}%</span>}
                </span>
                {existing ? (
                  <Link className="btn small primary" to={`/mock/session/${existing.id}`} aria-label={`${mockKindLabel(kind)}を再開`}>
                    再開
                  </Link>
                ) : !plan.ready ? (
                  <span className="badge pending">準備中（問題の検証中）</span>
                ) : !unlocked ? (
                  <Link className="btn small" to="/readiness">
                    🔒 合格準備度の画面で解放
                  </Link>
                ) : confirming === kind ? null : (
                  <button type="button" className="btn small primary" disabled={!active || busy} onClick={() => setConfirming(kind)}>
                    {first ? 'もう一度解く' : '解く'}
                  </button>
                )}
              </div>
              {!plan.ready && (
                <p className="small muted" style={{ margin: '4px 0 0' }}>
                  {fixedMockShortage(plan)}
                </p>
              )}
              {!existing && plan.ready && unlocked && confirming === kind && (
                <div className="notice warn" role="alertdialog" aria-label={`${mockKindLabel(kind)}を始める前の確認`}>
                  <p style={{ marginTop: 0 }}>
                    {plan.ids.length} 問・{Math.round(timeLimitMsFor(plan.ids.length) / 60000)} 分のタイマーは、画面を閉じても止まりません。
                    {!counted
                      ? `この模試の結果は、合格準備度の条件 1（保留模試 ${countedLetters} の結果）には使われません。解いた問題の正誤と自信度は、演習と同じくほかの条件に入ります。`
                      : first
                      ? 'この回は初回ではないため、合格準備度の条件 1（保留模試 A・B の結果）には使われません。'
                      : 'この回が初回として記録され、合格準備度の判定に使われます（あとから取り消せません）。'}
                  </p>
                  <div className="btn-row" style={{ margin: 0 }}>
                    <button type="button" className="btn primary" disabled={busy} onClick={() => void startFixed(kind)}>
                      始める
                    </button>
                    <button type="button" className="btn" onClick={() => setConfirming(null)}>
                      やめる
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>

      <section className="card" aria-labelledby="history-h">
        <h2 id="history-h">これまでの結果</h2>
        {results.length === 0 ? (
          <p className="muted">まだ模擬試験を受けていません。</p>
        ) : (
          <div className="history-wrap">
            <TableWrap>
              {/* 狭い画面では段に並べる（styles.css の .history-wrap）。display を変えると表の意味が落ちるので、role を書いて残す */}
              <table className="data dense" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader">日時</th>
                    <th role="columnheader">種類</th>
                    <th role="columnheader" className="num">正答率</th>
                    <th role="columnheader" className="num">時間</th>
                    <th role="columnheader" />
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {results.slice(0, 20).map((r) => {
                    const duration = formatDuration(r.elapsedMs);
                    // 「分:秒」は時刻と紛れるので、段では必ず「時間」と添える（styles.css）
                    const underHour = duration.split(':').length === 2;
                    return (
                      <tr key={r.eventId} role="row">
                        <td role="cell">
                          <When at={r.at} />
                        </td>
                        <td role="cell">
                          <Keep parts={mockKindParts(r.kind)} />
                          <span className="keep">
                            （<span className="digits">{r.total}</span> 問）
                          </span>
                        </td>
                        <td role="cell" className="num wraps">
                          {r.total > 0 ? <Keep parts={[`${Math.round((r.correct / r.total) * 100)}%`, `（${r.correct}/${r.total}）`]} /> : '—'}
                        </td>
                        <td role="cell" className="num" data-under-hour={underHour || undefined}>
                          {duration}
                        </td>
                        <td role="cell">
                          <Link to={`/mock/result/${r.sessionId}`}>
                            <Keep parts={['結果と', '解説']} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </div>
        )}
      </section>
    </div>
  );
}

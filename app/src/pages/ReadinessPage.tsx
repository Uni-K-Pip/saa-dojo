// 合格準備度: 4つの条件の達成度、ドメイン別の正答率と網羅率、保留模試の解放
import { use, useState } from 'react';
import { Link } from 'react-router';
import { loadBlueprint, loadQuestionIndex } from '../content/loader';
import { appendEvent } from '../db/repo';
import { domainName } from '../domain/blueprint';
import { percent } from '../domain/progress';
import { fixedMockShortage } from '../domain/mock';
import { computeReadiness, conditionPercent, DOMAIN_PASS, readinessPercent, type Condition } from '../domain/readiness';
import { mockKindLabel } from '../domain/labels';
import { unlockKey } from '../domain/settings';
import type { HeldOutPool } from '../../../scripts/lib/pools.mjs';
import { useStudy } from '../state/study';
import { TableWrap } from '../components/TableWrap';
import { Keep } from '../components/Keep';

export function ConditionList({ conditions }: { conditions: Condition[] }) {
  return (
    <ul className="list">
      {conditions.map((c) => {
        const value = conditionPercent(c);
        return (
          <li key={c.id}>
            <div className="row-between">
              <span>
                <span className={`badge ${c.achieved ? 'ok' : 'pending'}`}>{c.achieved ? '達成' : '未達'}</span> {c.label}
              </span>
              <span className="small muted">{value}%</span>
            </div>
            <div
              className={`progress${c.achieved ? ' ok' : ''}`}
              role="progressbar"
              aria-label={c.label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={value}
            >
              <span style={{ width: `${value}%` }} />
            </div>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              {c.detail}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export default function ReadinessPage() {
  const index = use(loadQuestionIndex());
  const blueprint = use(loadBlueprint());
  const { events, history, settings } = useStudy();
  const [confirming, setConfirming] = useState<HeldOutPool | null>(null);
  const r = computeReadiness(events, index, history, blueprint);

  return (
    <div>
      <h1>合格準備度</h1>
      <p className="muted">換算スコアは根拠がないため表示しません。次の4つの条件がそろうことを、受験の目安にしてください。</p>
      <section className="card" aria-labelledby="cond-h">
        <h2 id="cond-h">
          条件の達成: {r.achievedCount} / {r.conditions.length}
        </h2>
        <ConditionList conditions={r.conditions} />
      </section>

      <section className="card" aria-labelledby="dom-h">
        <h2 id="dom-h">ドメイン別</h2>
        <TableWrap>
          <table className="data dense">
            <thead>
              <tr>
                <th>ドメイン</th>
                <th className="num wraps">
                  <Keep parts={['初回', '正答率']} />
                </th>
                <th className="num wraps">
                  <Keep parts={['難易度', '2〜3']} />
                </th>
                <th className="num">網羅率</th>
              </tr>
            </thead>
            <tbody>
              {r.domains.map((d) => (
                <tr key={d.domain}>
                  <td className="name">
                    {d.domain}. {domainName(blueprint, d.domain)}
                  </td>
                  {[d.allFirst, d.hardFirst].map((s, i) => (
                    <td key={i} className="num wraps">
                      {s.answered ? <Keep parts={[
                        i === 0 ? `${percent(s.correct, s.answered)}%` : readinessPercent(s.correct, s.answered, DOMAIN_PASS),
                        `（${s.answered} 問）`,
                      ]} /> : '—'}
                    </td>
                  ))}
                  <td className="num wraps">
                    <Keep parts={[`${percent(d.items.covered, d.items.total)}%`, `（${d.items.covered}/${d.items.total}）`]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <p className="small">
          <Link to="/analysis">弱点分析で詳しく見る</Link>
        </p>
      </section>

      <section className="card" aria-labelledby="unlock-h">
        <h2 id="unlock-h">保留模試の解放</h2>
        <p className="small muted">
          保留模試 A・B は演習に出ない本番レベルの問題で、初回の結果だけが条件 1 の判定に使われます。
          {r.mocks.filter((m) => !m.counted).map((m) => `${mockKindLabel(m.kind)} も演習に出ない問題ですが、結果は条件 1 の判定に使いません。解いた問題の正誤と自信度は、ほかの条件に入ります。`)}
          ほかの条件が達成に近づいてから解放するのがおすすめです。
        </p>
        {r.mocks.map((m) => {
          const unlocked = settings[unlockKey(m.kind)];
          const name = mockKindLabel(m.kind);
          return (
            <div key={m.kind} style={{ padding: '8px 0', borderTop: '1px solid var(--border)' }}>
              <div className="row-between">
                <span>
                  <strong>{name}</strong>
                  {m.plan.ready ? `（${m.available} 問）` : ''}
                  {m.rateText !== null && <span className="small muted"> 初回 {m.rateText}</span>}
                </span>
                {!m.plan.ready ? (
                  <span className="badge pending">準備中（問題の検証中）</span>
                ) : unlocked ? (
                  <Link className="btn small primary" to="/mock">
                    解放済み・模擬試験へ
                  </Link>
                ) : confirming === m.kind ? (
                  <span className="btn-row" style={{ margin: 0 }}>
                    <span className="small">解放しますか？</span>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => {
                        setConfirming(null);
                        void appendEvent({ type: 'setting', key: unlockKey(m.kind), value: true });
                      }}
                    >
                      解放する
                    </button>
                    <button type="button" className="btn small" onClick={() => setConfirming(null)}>
                      やめる
                    </button>
                  </span>
                ) : (
                  <button type="button" className="btn small" onClick={() => setConfirming(m.kind)}>
                    🔒 {name}を解放
                  </button>
                )}
              </div>
              {!m.plan.ready && (
                <p className="small muted" style={{ margin: '4px 0 0' }}>
                  {fixedMockShortage(m.plan)}
                </p>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}

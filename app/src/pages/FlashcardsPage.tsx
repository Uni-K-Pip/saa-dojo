// フラッシュカード（間隔反復つき）
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { loadFlashcards } from '../content/loader';
import type { Flashcard } from '../content/types';
import { appendEvent } from '../db/repo';
import type { FlashcardRating } from '../domain/events';
import { buildFlashcardSchedule, flashcardQueue } from '../domain/flashcards';
import { Rating, formatDays, previewDays, type Grade, type SrsState } from '../domain/srs';
import { useStudy } from '../state/study';
import { useSaveAction } from '../state/useSaveAction';
import { useNow } from '../state/useNow';
import { SaveError } from '../components/SaveError';
import { FactLine } from '../components/FactSheet';
import { ReviewBadge } from '../components/ReviewStatus';
import { withWordBreaks } from '../components/word-breaks';

const RATINGS: { grade: Grade; label: string; key: string }[] = [
  { grade: Rating.Again, label: 'もう一度', key: '1' },
  { grade: Rating.Hard, label: '難しい', key: '2' },
  { grade: Rating.Good, label: '普通', key: '3' },
  { grade: Rating.Easy, label: '簡単', key: '4' },
];

interface ActiveCard {
  id: string;
  /** 選んだときの評価の回数 */
  reviews: number;
}

export default function FlashcardsPage() {
  const decks = use(loadFlashcards());
  const { events, settings } = useStudy();
  const [deck, setDeck] = useState('');
  const [active, setActive] = useState<ActiveCard | null>(null);
  const now = useNow(60_000);
  const schedule = useMemo(() => buildFlashcardSchedule(events), [events]);
  const queue = useMemo(() => flashcardQueue(decks, schedule, now, settings.newCardsPerDay, deck || undefined), [decks, schedule, now, settings.newCardsPerDay, deck]);
  const cards = useMemo(() => new Map(decks.flatMap((d) => d.cards).map((c) => [c.id, c])), [decks]);
  /** 評価を保存しているカード。保存が済むと評価の回数が増え、次のカードに替わる */
  const saving = useRef<ActiveCard | null>(null);
  const next = queue.due[0] ?? queue.fresh[0] ?? null;
  const reviewsOf = (id: string) => schedule.get(id)?.reviews ?? 0;
  // 期限が来ただけでは替えず、出しているカードの評価が増えたとき（別のタブや同期で入った評価も数える）と、
  // 教材の更新でそのカードがなくなったときに、次を選ぶ
  let current = active;
  if (active ? !cards.has(active.id) || reviewsOf(active.id) !== active.reviews : next) {
    current = next && { id: next.id, reviews: reviewsOf(next.id) };
    setActive(current);
  }
  const card = current && cards.get(current.id);
  const save = async (rating: FlashcardRating, durationMs: number) => {
    saving.current = current;
    try {
      await appendEvent({ type: 'flashcard', cardId: current!.id, rating, durationMs });
    } catch (e) {
      saving.current = null;
      throw e;
    }
  };
  const total = decks.reduce((n, d) => n + d.cards.length, 0);

  return (
    <div>
      <h1>フラッシュカード</h1>
      {total === 0 ? (
        <div className="notice warn">フラッシュカードはまだありません。</div>
      ) : (
        <>
          <div className="card">
            <label className="field" style={{ marginTop: 0 }}>
              <span>デッキ</span>
              <select value={deck} onChange={(e) => {
                setDeck(e.target.value);
                // 保存中のカードは、済むまで残す（替えると、戻ったときに同じカードをもう一度評価できてしまう）
                if (saving.current !== current) setActive(null);
              }}>
                <option value="">すべて（{total} 枚）</option>
                {decks.map((d) => (
                  <option key={d.deck} value={d.deck}>
                    {d.title}（{d.cards.length} 枚）
                  </option>
                ))}
              </select>
            </label>
            <p className="small muted" style={{ marginBottom: 0 }}>
              今日の復習 {queue.due.length} 枚・新しいカード {queue.fresh.length} 枚（今日始めた {queue.newToday} / 1日 {settings.newCardsPerDay} 枚まで）・未学習 {queue.unseen} 枚
            </p>
          </div>
          {current && card ? (
            <CardView
              key={`${card.id}:${current.reviews}`}
              card={card}
              state={schedule.get(card.id) ?? null}
              now={now}
              save={save}
            />
          ) : (
            <div className="notice ok">今日のカードは終わりました。新しいカードの上限は設定で変えられます。</div>
          )}
        </>
      )}
    </div>
  );
}

interface CardViewProps {
  card: Flashcard;
  state: SrsState | null;
  now: number;
  save: (rating: FlashcardRating, durationMs: number) => Promise<void>;
}

function CardView({ card, state, now, save }: CardViewProps) {
  const [shown, setShown] = useState(false);
  const { busy, error, run } = useSaveAction('評価を記録できませんでした。もう一度お試しください。');
  const startedAt = useRef(Date.now());
  const preview = useMemo(() => previewDays(state, now), [state, now]);
  const revealRef = useRef<HTMLButtonElement>(null);

  const rate = (grade: Grade) => run(() => save(grade as FlashcardRating, Date.now() - startedAt.current));

  useEffect(() => {
    revealRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, select, textarea') || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      // くわしい説明を開いているあいだは、後ろのカードを評価しない
      if (document.querySelector('dialog[open]')) return;
      if (!shown && (e.key === ' ' || e.key === 'Enter')) {
        if (target?.closest('a[href], area[href], button, summary, audio[controls], video[controls], [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])')) return;
        e.preventDefault();
        setShown(true);
        return;
      }
      const r = shown ? RATINGS.find((x) => x.key === e.key) : undefined;
      if (r) {
        e.preventDefault();
        void rate(r.grade);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="card">
      <div className="flashcard">
        {(state === null || card.status === 'pending') && (
          <p className="meta-row" style={{ margin: 0 }}>
            {state === null && <span className="badge info">新しいカード</span>}
            <ReviewBadge status={card.status} label="カード" />
          </p>
        )}
        <div className="front">{withWordBreaks(card.front)}</div>
        {shown && (
          <div className="back" aria-live="polite">
            {withWordBreaks(card.back)}
          </div>
        )}
        {shown && <FactLine kind="card" facts={card.facts} />}
      </div>
      {!shown ? (
        <div className="btn-row end">
          <button ref={revealRef} type="button" className="btn primary" onClick={() => setShown(true)}>
            答えを見る <span className="kbd">Space</span>
          </button>
        </div>
      ) : (
        <div className="rating-row" role="group" aria-label="思い出せたか評価する">
          {RATINGS.map((r) => (
            <button key={r.grade} type="button" className="btn" disabled={busy} onClick={() => void rate(r.grade)}>
              {r.label}
              <small>
                {formatDays(preview[r.grade])}・<span className="kbd">{r.key}</span>
              </small>
            </button>
          ))}
        </div>
      )}
      <SaveError text={error} />
      {card.services.length > 0 && <p className="small muted">{withWordBreaks(card.services.join('、'))}</p>}
    </div>
  );
}

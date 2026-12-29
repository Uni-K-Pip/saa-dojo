// フラッシュカード（間隔反復つき）
import { use, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { loadFlashcards } from '../content/loader';
import type { Flashcard, FlashcardDeck } from '../content/types';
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
  shown: boolean;
}

function savedCard(key: string, deck: string, decks: FlashcardDeck[]): ActiveCard | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(`flashcards:${key}`) ?? 'null');
    if (saved?.deck !== deck) return null;
    const { id, reviews, shown } = saved;
    if (typeof id !== 'string' || !Number.isInteger(reviews) || typeof shown !== 'boolean') return null;
    if (deck && !decks.find((d) => d.deck === deck)?.cards.some((c) => c.id === id)) return null;
    return { id, reviews, shown };
  } catch { /* 保存できない端末でも次のカードを出す */ }
  return null;
}

export default function FlashcardsPage() {
  const { key, pathname, search, hash, state } = useLocation();
  // URL から直接開いた履歴のキーは毎回 default なので、履歴を増やさず固有のキーを付ける。
  if (key === 'default') return <Navigate replace to={{ pathname, search, hash }} state={state} />;
  return <Flashcards />;
}

function Flashcards() {
  const decks = use(loadFlashcards());
  const { events, settings } = useStudy();
  const { key } = useLocation();
  const navigation = useNavigationType();
  const [params, setParams] = useSearchParams();
  const requested = params.get('deck');
  const urlDeck = decks.find((d) => d.deck === requested)?.deck ?? '';
  const [entry, setEntry] = useState(key);
  const [deck, setDeck] = useState(urlDeck);
  const tick = useNow(60_000);
  // 日付をまたいだ直後に評価しても 1 日の上限を正しく数えるように、記録が増えるたびに時刻を取り直す
  const now = useMemo(() => Date.now(), [tick, events]);
  const schedule = useMemo(() => buildFlashcardSchedule(events), [events]);
  const queue = useMemo(() => flashcardQueue(decks, schedule, now, settings.newCardsPerDay, deck || undefined), [decks, schedule, now, settings.newCardsPerDay, deck]);
  // 別のデッキで 1 日の上限まで始めたあとは、戻っても新しいカードは出さない
  const restore = () => {
    const card = navigation === 'POP' ? savedCard(key, urlDeck, decks) : null;
    return card?.reviews === 0 && queue.newToday >= settings.newCardsPerDay ? null : card;
  };
  const [active, setActive] = useState(restore);
  const cards = useMemo(() => new Map(decks.flatMap((d) => d.cards).map((c) => [c.id, c])), [decks]);
  /** 評価を保存しているカード。保存が済むと評価の回数が増え、次のカードに替わる */
  const saving = useRef<ActiveCard | null>(null);
  const next = queue.due[0] ?? queue.fresh[0] ?? null;
  const reviewsOf = (id: string) => schedule.get(id)?.reviews ?? 0;
  // 期限が来ただけでは替えず、出しているカードの評価が増えたとき（別のタブや同期で入った評価も数える）と、
  // 教材の更新でそのカードがなくなったときに、次を選ぶ
  let current = active;
  if (active ? !cards.has(active.id) || reviewsOf(active.id) !== active.reviews : next) {
    current = next && { id: next.id, reviews: reviewsOf(next.id), shown: false };
    setActive(current);
  }

  function selectDeck(value: string, restored: ActiveCard | null = null) {
    setDeck(value);
    // 保存中はデッキを替えても同じカードを残し、二重の評価を防ぐ。
    if (!current || saving.current !== current) setActive(restored);
  }

  const syncDeck = useEffectEvent(() => {
    if (entry === key && deck === urlDeck) return;
    setEntry(key);
    // この画面でデッキを替えた分の URL が届いただけなら、もう出しているカードと答えを残す
    if (deck === urlDeck && navigation === 'REPLACE') return;
    selectDeck(urlDeck, restore());
  });
  useLayoutEffect(() => { syncDeck(); }, [key, urlDeck]);

  useLayoutEffect(() => {
    // デッキの切り替えと URL の置き換えが両方済んでから、この履歴に保存する。
    if (entry !== key || deck !== urlDeck) return;
    try {
      if (current) sessionStorage.setItem(`flashcards:${key}`, JSON.stringify({ deck, ...current }));
      else sessionStorage.removeItem(`flashcards:${key}`);
    } catch { /* 空き容量がないときも学習を続けられる */ }
  }, [entry, key, deck, urlDeck, current]);

  function changeDeck(value: string) {
    // ルーターの更新を待たずに、選んだデッキのカードを出す。
    selectDeck(value);
    const query = new URLSearchParams(params);
    if (value) query.set('deck', value);
    else query.delete('deck');
    setParams(query, { replace: true });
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
              <select value={deck} onChange={(e) => changeDeck(e.target.value)}>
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
              shown={current.shown}
              reveal={() => setActive({ ...current, shown: true })}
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
  shown: boolean;
  reveal: () => void;
  state: SrsState | null;
  now: number;
  save: (rating: FlashcardRating, durationMs: number) => Promise<void>;
}

function CardView({ card, shown, reveal, state, now, save }: CardViewProps) {
  const { busy, error, run } = useSaveAction('評価を記録できませんでした。もう一度お試しください。');
  const startedAt = useRef(Date.now());
  const preview = useMemo(() => previewDays(state, now), [state, now]);
  const revealRef = useRef<HTMLButtonElement>(null);

  const rate = (grade: Grade) => run(() => save(grade as FlashcardRating, Date.now() - startedAt.current));

  useEffect(() => {
    revealRef.current?.focus({ preventScroll: true });
  }, [shown]);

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
        reveal();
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
          <button ref={revealRef} type="button" className="btn primary" onClick={reveal}>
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

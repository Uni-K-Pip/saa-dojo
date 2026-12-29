// 文・表の行・カード・用語の「くわしい説明」を、画面の下から出す紙。中身は、いまのサービス図鑑のデータから読む
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router';
import { dropFailedContent } from '../content/cache';
import { loadCatalogEntry, loadServices } from '../content/loader';
import { catalogPath } from '../domain/catalog';
import { entryIdsOf, factDetails, groupFacts, type FactDetail } from '../domain/fact-links';
import { HEADER_HEIGHT, shouldRecenter } from './anchor-visibility';
import { withWordBreaks } from './word-breaks';
import './FactSheet.css';

export type FactSheetKind = 'sentence' | 'row' | 'option' | 'card' | 'term';
const SUBJECTS: Record<FactSheetKind, string> = { sentence: 'この文', row: 'この行', option: 'この選択肢', card: 'このカード', term: 'この用語' };

/** 印と、下に置く 1 行の「＋」。文字にしないので、写した文や画面内の検索に混ざらない */
export function PlusIcon() {
  return <span className="fact-plus" aria-hidden="true" />;
}

type Loaded = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; details: FactDetail[] };

function useFactDetails(facts: readonly string[]): [Loaded, () => void] {
  const key = facts.join(' ');
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    const ids = key.split(' ');
    setLoaded({ state: 'loading' });
    Promise.all([loadServices(), Promise.all(entryIdsOf(ids).map((id) => loadCatalogEntry(id)))]).then(
      ([registry, entries]) => {
        if (!live) return;
        const details = factDetails(ids, entries, registry);
        setLoaded(details.length ? { state: 'ready', details } : { state: 'failed' });
      },
      () => {
        // 「もう一度」で取り直せるように、失敗した読み込みを忘れる
        dropFailedContent();
        if (live) setLoaded({ state: 'failed' });
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);
  return [loaded, () => setAttempt((n) => n + 1)];
}

/** 開いているあいだ、後ろの本文が動かないようにする。スクロールバーが消えて本文の幅が変わらないように、その場所を残す */
function useStillPage(): void {
  useLayoutEffect(() => {
    const { style, clientWidth } = document.documentElement;
    const before = { overflow: style.overflow, scrollbarGutter: style.scrollbarGutter };
    if (window.innerWidth > clientWidth) style.scrollbarGutter = 'stable';
    style.overflow = 'hidden';
    return () => {
      Object.assign(style, before);
    };
  }, []);
}

const viewportSize = () => ({ width: window.innerWidth, height: window.innerHeight });

const ANCHOR_GAP = 12;
/**
 * 押した印が紙か上の帯に隠れるときだけ、見える所まで後ろの画面を送る。戻す関数を返す。
 * ページの終わりで送れる量が足りないときは、閉じるまで body を伸ばして、下に余白を作る。
 * 紙の高さは中身を読み込むと変わるので、中身（loaded）が変わるたびに見直す。
 */
function useVisibleAnchor(dialog: RefObject<HTMLDialogElement | null>, anchor: () => Element | null, loaded: Loaded): () => void {
  const before = useRef<number | null>(null);
  const [size, setSize] = useState('');
  useEffect(() => {
    const measure = () => setSize(`${window.innerWidth}x${window.innerHeight}`);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  useLayoutEffect(() => {
    const mark = anchor();
    if (!mark || !dialog.current) return;
    // 下から出る動きの途中でも、offsetHeight は動きに左右されない
    const { top, bottom } = mark.getBoundingClientRect();
    const hidden = Math.max(bottom + ANCHOR_GAP - (window.innerHeight - dialog.current.offsetHeight), Math.min(0, top - HEADER_HEIGHT));
    if (hidden === 0) return;
    before.current ??= window.scrollY;
    document.body.style.minHeight = `${Math.ceil(window.scrollY + hidden + window.innerHeight)}px`;
    window.scrollTo(window.scrollX, window.scrollY + hidden);
  }, [loaded, size]);
  // 閉じたときと、開いたまま別の画面へ移ったときに、余白を外す
  useLayoutEffect(() => () => { document.body.style.minHeight = ''; }, []);
  return () => {
    if (before.current !== null) window.scrollTo(window.scrollX, before.current);
    before.current = null;
  };
}

function FactArticle({ detail, showService, level: Heading, onLeave }: { detail: FactDetail; showService: boolean; level: 'h3' | 'h4'; onLeave: () => void }) {
  const { fact, entryId, slug, serviceName } = detail;
  return (
    <article className="fact-sheet-item">
      {showService && <p className="fact-sheet-service">{withWordBreaks(serviceName)}</p>}
      <Heading>
        {withWordBreaks(fact.title)}
        {fact.depth === 'detail' && <> <span className="badge info">発展</span></>}
      </Heading>
      <p>{withWordBreaks(fact.text)}</p>
      <p className="fact-sheet-source">
        <Link to={catalogPath(entryId, slug)} onClick={(e) => { if (!(e.ctrlKey || e.metaKey || e.shiftKey)) onLeave(); }}>サービス図鑑で出典を見る<span className="visually-hidden">（{fact.title}）</span></Link>
      </p>
    </article>
  );
}

function FactList({ details, onLeave }: { details: FactDetail[]; onLeave: () => void }): ReactNode {
  const groups = groupFacts(details);
  const several = new Set(details.map(({ entryId }) => entryId)).size > 1;
  return groups.map(({ entryId, heading, items }) => (
    <section key={entryId}>
      {heading && <h3 className="fact-sheet-group">{withWordBreaks(heading)}</h3>}
      {items.map((detail) => (
        <FactArticle key={detail.fact.id} detail={detail} showService={several && !heading} level={heading ? 'h4' : 'h3'} onLeave={onLeave} />
      ))}
    </section>
  ));
}

interface Props {
  kind: FactSheetKind;
  facts: readonly string[];
  /** 押した印（隠れるときに、紙の上へ送るため） */
  anchor: () => Element | null;
  /** 閉じたあとに呼ぶ。呼び出し側は紙を外し、押した印へフォーカスを戻す */
  onClose: () => void;
}

/** 開いてすぐは、外側を押しても閉じない（印を続けて 2 回押したときの 2 回目が、外側に当たるため） */
const OUTSIDE_DELAY = 300;

export function FactSheet({ kind, facts, anchor, onClose }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const pressedOutside = useRef(false);
  const openedAt = useRef(Infinity);
  const openedSize = useRef(viewportSize());
  const [loaded, retry] = useFactDetails(facts);
  useStillPage();

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    closeButton.current?.focus({ preventScroll: true });
    openedAt.current = performance.now();
  }, []);
  const restore = useVisibleAnchor(dialog, anchor, loaded);

  // 先に dialog を閉じる（開いたままだと、後ろの印はフォーカスを受け取れない）
  const close = () => {
    const mark = anchor();
    const el = dialog.current;
    if (el?.open && typeof el.close === 'function') el.close();
    restore();
    onClose();
    // 開いている間に画面を回すと、元の位置へ戻しても押した印が隠れる
    const actionsTop = document.querySelector('.sticky-actions')?.getBoundingClientRect().top;
    if (mark && shouldRecenter(mark.getBoundingClientRect(), openedSize.current, viewportSize(), actionsTop)) mark.scrollIntoView({ block: 'center' });
  };

  return (
    <dialog
      ref={dialog}
      className="fact-sheet"
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClose={() => { restore(); onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
      // 紙の外側は dialog 自身への操作として届く。中の文字を選び始めて外で離したときは閉じない
      onPointerDown={(e) => { pressedOutside.current = e.target === e.currentTarget && performance.now() - openedAt.current > OUTSIDE_DELAY; }}
      onClick={(e) => { if (e.target === e.currentTarget && pressedOutside.current) close(); }}
    >
      <div className="fact-sheet-panel">
        <div className="fact-sheet-header">
          <h2 id={titleId}>{SUBJECTS[kind]}のくわしい説明</h2>
          <button type="button" className="btn small" ref={closeButton} onClick={close}>閉じる</button>
        </div>
        {/* 長い説明を、中のリンクへ移らなくても矢印や PageDown で送れるようにする */}
        <div className="fact-sheet-body" role="region" aria-label="説明の本文" tabIndex={0}>
          {loaded.state === 'loading' && <p className="muted" role="status">読み込んでいます…</p>}
          {loaded.state === 'failed' && (
            <>
              <p role="alert">説明を読み込めませんでした。通信できる所で、もう一度試してください。</p>
              {/* 押すとこのボタンは消えるので、フォーカスを「閉じる」へ移してから取り直す */}
              <button type="button" className="btn small" onClick={() => { closeButton.current?.focus(); retry(); }}>もう一度</button>
            </>
          )}
          {loaded.state === 'ready' && <FactList details={loaded.details} onLeave={restore} />}
        </div>
      </div>
    </dialog>
  );
}

/** カードの裏と用語の説明の下に置く 1 行。事実がなければ何も出さない */
export function FactLine({ kind, facts, name }: { kind: 'card' | 'term'; facts?: readonly string[]; name?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!facts?.length) return null;
  const label = `くわしい説明 ${facts.length} 件`;
  return (
    <div className="fact-line">
      <button
        ref={button}
        type="button"
        aria-label={name ? `${name}の${label}` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="fact-mark-circle"><PlusIcon /></span>
        {label}
      </button>
      {open && <FactSheet kind={kind} facts={facts} anchor={() => button.current} onClose={() => { setOpen(false); button.current?.focus({ preventScroll: true }); }} />}
    </div>
  );
}

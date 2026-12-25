// 文・表の行・カード・用語の「くわしい説明」を、画面の下から出す紙。中身は、いまのサービス図鑑のデータから読む
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { dropFailedContent } from '../content/cache';
import { loadCatalogEntry, loadServices } from '../content/loader';
import { catalogPath } from '../domain/catalog';
import { entryIdsOf, factDetails, groupFacts, type FactDetail } from '../domain/fact-links';
import './FactSheet.css';

export type FactSheetKind = 'sentence' | 'row' | 'card' | 'term';
const SUBJECTS: Record<FactSheetKind, string> = { sentence: 'この文', row: 'この行', card: 'このカード', term: 'この用語' };

/** 印と、下に置く 1 行の「＋」。文字にしないので、写した文や画面内の検索に混ざらない */
export function PlusIcon() {
  return (
    <svg className="fact-plus" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <path d="M6 2v8M2 6h8" />
    </svg>
  );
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

function FactArticle({ detail, showService, level: Heading }: { detail: FactDetail; showService: boolean; level: 'h3' | 'h4' }) {
  const { fact, entryId, slug, serviceName } = detail;
  return (
    <article className="fact-sheet-item">
      {showService && <p className="fact-sheet-service">{serviceName}</p>}
      <Heading>
        {fact.title}
        {fact.depth === 'detail' && <> <span className="badge info">発展</span></>}
      </Heading>
      <p>{fact.text}</p>
      <p className="fact-sheet-source">
        <Link to={catalogPath(entryId, slug)}>サービス図鑑で出典を見る<span className="visually-hidden">（{fact.title}）</span></Link>
      </p>
    </article>
  );
}

function FactList({ details }: { details: FactDetail[] }): ReactNode {
  const groups = groupFacts(details);
  const several = new Set(details.map(({ entryId }) => entryId)).size > 1;
  return groups.map(({ entryId, heading, items }) => (
    <section key={entryId}>
      {heading && <h3 className="fact-sheet-group">{heading}</h3>}
      {items.map((detail) => (
        <FactArticle key={detail.fact.id} detail={detail} showService={several && !heading} level={heading ? 'h4' : 'h3'} />
      ))}
    </section>
  ));
}

interface Props {
  kind: FactSheetKind;
  facts: readonly string[];
  /** 閉じたあとに呼ぶ。呼び出し側は紙を外し、押した印へフォーカスを戻す */
  onClose: () => void;
}

export function FactSheet({ kind, facts, onClose }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const pressedOutside = useRef(false);
  const [loaded, retry] = useFactDetails(facts);
  useStillPage();

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    closeButton.current?.focus({ preventScroll: true });
  }, []);

  // 先に dialog を閉じる（開いたままだと、後ろの印はフォーカスを受け取れない）
  const close = () => {
    const el = dialog.current;
    if (el?.open && typeof el.close === 'function') el.close();
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="fact-sheet"
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClose={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
      // 紙の外側は dialog 自身への操作として届く。中の文字を選び始めて外で離したときは閉じない
      onPointerDown={(e) => { pressedOutside.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && pressedOutside.current) close(); }}
    >
      <div className="fact-sheet-panel">
        <div className="fact-sheet-header">
          <h2 id={titleId}>{SUBJECTS[kind]}のくわしい説明</h2>
          <button type="button" className="btn small" ref={closeButton} onClick={close}>閉じる</button>
        </div>
        <div className="fact-sheet-body">
          {loaded.state === 'loading' && <p className="muted" role="status">読み込んでいます…</p>}
          {loaded.state === 'failed' && (
            <>
              <p role="alert">説明を読み込めませんでした。通信できる所で、もう一度試してください。</p>
              {/* 押すとこのボタンは消えるので、フォーカスを「閉じる」へ移してから取り直す */}
              <button type="button" className="btn small" onClick={() => { closeButton.current?.focus(); retry(); }}>もう一度</button>
            </>
          )}
          {loaded.state === 'ready' && <FactList details={loaded.details} />}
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
      {open && <FactSheet kind={kind} facts={facts} onClose={() => { setOpen(false); button.current?.focus({ preventScroll: true }); }} />}
    </div>
  );
}

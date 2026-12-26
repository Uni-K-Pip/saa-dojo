// 本文の「くわしい説明」の印。Markdown と問題の解説に共通で、ここは押したときの動きと色を受け持つ
import { createContext, useContext, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'react-markdown';
import type { FactMark } from '../content/types';
import { FactSheet, PlusIcon } from './FactSheet';

type Mark = Pick<FactMark, 'facts' | 'row'> & { option?: true };
const FactMarksContext = createContext<{ marks: readonly Mark[]; open: number | null; show: (index: number) => void } | null>(null);

/**
 * 本文を包み、開いた印の紙を出す。開いた印はここの状態だけに持ち、本文（children）は描き直さない
 * （描き直すと、答えたその場の確認や表の横の位置に触れる）。
 */
export function FactMarks({ marks, children }: { marks: readonly Mark[]; children: ReactNode }) {
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const value = useMemo(() => ({ marks, open, show: setOpen }), [marks, open]);
  const mark = open === null ? undefined : marks[open];
  // 開いているあいだに、別のタブや同期で「出さない」に変わったら、閉じておく（「出す」に戻したときに、押していないのに開かない）
  if (open !== null && !mark) setOpen(null);
  const pressed = () => root.current?.querySelector<HTMLButtonElement>(`button[data-fact-mark="${open}"]`) ?? null;
  const close = () => {
    setOpen(null);
    pressed()?.focus({ preventScroll: true });
  };
  return (
    <FactMarksContext.Provider value={value}>
      <div ref={root}>{children}</div>
      {mark && <FactSheet kind={mark.option ? 'option' : mark.row ? 'row' : 'sentence'} facts={mark.facts} anchor={pressed} onClose={close} />}
    </FactMarksContext.Provider>
  );
}

const indexOf = (value: unknown) => (typeof value === 'number' ? value : null);

export function FactMarkButton({ node, children, ...props }: ComponentProps<'button'> & ExtraProps) {
  const index = indexOf(node?.properties.dataFactMark);
  if (index === null) return <button {...props}>{children}</button>;
  return <MarkButton index={index} name={`「${String(node?.properties.dataFactName ?? '')}」`} />;
}

export function MarkButton({ index, name }: { index: number; name: string }) {
  const context = useContext(FactMarksContext);
  const mark = context?.marks[index];
  if (!context || !mark) return null;
  return (
    // 印だけが次の行の頭に落ちないように、CSS で改行を禁じる字（見えない。本文には入らない）を前に置く
    <span className="fact-mark-join">
      <button
        type="button"
        className="fact-mark"
        data-fact-mark={index}
        aria-label={`${name}${mark.option ? ' ' : ''}のくわしい説明（${mark.facts.length} 件）`}
        aria-haspopup="dialog"
        aria-expanded={context.open === index}
        onClick={() => context.show(index)}
      >
        <span className="fact-mark-circle"><PlusIcon /></span>
      </button>
    </span>
  );
}

export function FactText({ node, children, ...props }: ComponentProps<'span'> & ExtraProps) {
  const index = indexOf(node?.properties.dataFactText);
  if (index === null) return <span {...props}>{children}</span>;
  return <MarkedText index={index}>{children}</MarkedText>;
}

export function MarkedText({ index, children }: { index: number; children: ReactNode }) {
  const context = useContext(FactMarksContext);
  return <span className={context?.open === index ? 'fact-open' : undefined}>{children}</span>;
}

export function FactRow({ node, children, ...props }: ComponentProps<'tr'> & ExtraProps) {
  const context = useContext(FactMarksContext);
  const index = indexOf(node?.properties.dataFactRow);
  if (index === null) return <tr {...props}>{children}</tr>;
  return <tr className={context?.open === index ? 'fact-open' : undefined}>{children}</tr>;
}

// 本文の「くわしい説明」の印。印を置くのは fact-marks.mjs（remark の段）で、ここは押したときの動きと色を受け持つ
import { createContext, useContext, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'react-markdown';
import type { FactMark } from '../content/types';
import { FactSheet, PlusIcon } from './FactSheet';

const FactMarksContext = createContext<{ marks: readonly FactMark[]; open: number | null; show: (index: number) => void } | null>(null);

/**
 * 本文を包み、開いた印の紙を出す。開いた印はここの状態だけに持ち、本文（children）は描き直さない
 * （描き直すと、答えたその場の確認や表の横の位置に触れる）。
 */
export function FactMarks({ marks, children }: { marks: readonly FactMark[]; children: ReactNode }) {
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const value = useMemo(() => ({ marks, open, show: setOpen }), [marks, open]);
  const mark = open === null ? undefined : marks[open];
  const pressed = () => root.current?.querySelector<HTMLButtonElement>(`button[data-fact-mark="${open}"]`) ?? null;
  const close = () => {
    setOpen(null);
    pressed()?.focus({ preventScroll: true });
  };
  return (
    <FactMarksContext.Provider value={value}>
      <div ref={root}>{children}</div>
      {mark && <FactSheet kind={mark.row ? 'row' : 'sentence'} facts={mark.facts} anchor={pressed} onClose={close} />}
    </FactMarksContext.Provider>
  );
}

const indexOf = (value: unknown) => (typeof value === 'number' ? value : null);

export function FactMarkButton({ node, children, ...props }: ComponentProps<'button'> & ExtraProps) {
  const context = useContext(FactMarksContext);
  const index = indexOf(node?.properties.dataFactMark);
  const mark = index === null ? undefined : context?.marks[index];
  if (!context || index === null || !mark) return <button {...props}>{children}</button>;
  return (
    // 名前は、文の終わりの文字か行の名前（fact-marks.mjs が付ける）。1 つの教材に多く並ぶので、ボタンの一覧で区別できるようにする。
    // 印だけが次の行の頭に落ちないように、CSS で改行を禁じる字（見えない。本文には入らない）を前に置く
    <span className="fact-mark-join">
      <button
        type="button"
        className="fact-mark"
        data-fact-mark={index}
        aria-label={`「${String(node?.properties.dataFactName ?? '')}」のくわしい説明（${mark.facts.length} 件）`}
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
  const context = useContext(FactMarksContext);
  const index = indexOf(node?.properties.dataFactText);
  if (index === null) return <span {...props}>{children}</span>;
  return <span className={context?.open === index ? 'fact-open' : undefined}>{children}</span>;
}

export function FactRow({ node, children, ...props }: ComponentProps<'tr'> & ExtraProps) {
  const context = useContext(FactMarksContext);
  const index = indexOf(node?.properties.dataFactRow);
  if (index === null) return <tr {...props}>{children}</tr>;
  return <tr className={context?.open === index ? 'fact-open' : undefined}>{children}</tr>;
}

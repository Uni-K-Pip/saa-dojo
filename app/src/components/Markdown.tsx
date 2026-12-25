// Markdown の安全な表示（生の HTML は描画しない）。表（GFM）と囲み記事に対応する。
import type { ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { artifactRefOf, diagramRefOf } from '../../../scripts/lib/diagram-refs.mjs';
import type { FactMark } from '../content/types';
import { ArtifactRef } from './ArtifactRef';
import { DiagramRef } from './DiagramRef';
import { FactMarkButton, FactMarks, FactRow, FactText } from './FactMarks';
import { remarkFactMarks } from './fact-marks.mjs';
import { CheckAnswerContext, InlineCheck, InlineCheckOption, InlineCheckReason, type CheckAnswer } from './InlineCheck';
import { rehypeShortFirstCells, remarkCallouts, remarkInlineChecks } from './markdown-plugins';
import { TableWrap } from './TableWrap';

const QUESTION_ID = /^saa-(?:basics|[1-4]\.[1-5])-[a-z][a-z0-9]{0,5}-\d{3}$/;

interface Props {
  children: string;
  /** 本文中の問題 ID（`saa-…`）を差し替えて表示する（null を返せばそのまま） */
  renderQuestionRef?: (id: string) => ReactNode | null;
  onCheckAnswer?: (answer: CheckAnswer) => void;
  /** 文（表は行）の終わりに置く「くわしい説明」の印 */
  marks?: readonly FactMark[];
  /** 印を出すか（設定）。marks を渡すかどうかで切り替えると、本文が作り直されて、答えたその場の確認が消える */
  showMarks?: boolean;
}

function isExternal(href: string | undefined): boolean {
  return !!href && /^https?:\/\//.test(href);
}

const paragraph: Components['p'] = ({ node, children, ...props }) => {
  const image = node?.children.length === 1 ? node.children[0] : undefined;
  if (image?.type === 'element' && image.tagName === 'img' && typeof image.properties.src === 'string') {
    const ref = diagramRefOf(image.properties.src);
    if (ref) return <DiagramRef {...ref} caption={String(image.properties.alt ?? '')} />;
    const artifact = artifactRefOf(image.properties.src);
    if (artifact) return <ArtifactRef {...artifact} caption={String(image.properties.alt ?? '')} />;
  }
  return <p {...props}>{children}</p>;
};

const image: Components['img'] = ({ node: _node, src, alt, ...props }) => {
  if (typeof src === 'string' && diagramRefOf(src)) return <a href={src}>図: {alt}</a>;
  if (typeof src === 'string' && artifactRefOf(src)) return <a href={src}>実物: {alt}</a>;
  return <img src={src} alt={alt} {...props} />;
};

const link: Components['a'] = ({ href, children }) =>
  isExternal(href) ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <a href={href}>{children}</a>
  );

const table: Components['table'] = ({ children }) => (
  <TableWrap>
    <table>{children}</table>
  </TableWrap>
);

export function Markdown({ children, renderQuestionRef, onCheckAnswer, marks, showMarks = true }: Props) {
  const components: Components = {
    p: paragraph,
    img: image,
    section: InlineCheck,
    li: InlineCheckOption,
    div: InlineCheckReason,
    a: link,
    table,
    button: FactMarkButton,
    span: FactText,
    tr: FactRow,
    code: ({ className, children: c }) => {
      const text = typeof c === 'string' ? c : Array.isArray(c) && c.length === 1 && typeof c[0] === 'string' ? c[0] : null;
      if (renderQuestionRef && text && QUESTION_ID.test(text)) {
        const node = renderQuestionRef(text);
        if (node) return <>{node}</>;
      }
      return <code className={className}>{c}</code>;
    },
  };
  const body = (
    <CheckAnswerContext.Provider value={onCheckAnswer}>
      <ReactMarkdown
        // 印は本文の位置で置くので、本文を組み替えるほかの変換より先に置く
        remarkPlugins={[remarkGfm, [remarkFactMarks, showMarks ? marks : undefined], remarkInlineChecks, remarkCallouts]}
        rehypePlugins={[rehypeShortFirstCells]}
        components={components}
        skipHtml
      >
        {children}
      </ReactMarkdown>
    </CheckAnswerContext.Provider>
  );
  return <div className="markdown">{marks?.length ? <FactMarks marks={marks}>{body}</FactMarks> : body}</div>;
}

// 本文の中の図（Markdown の `![キャプション](#/diagrams/<id>)`）。図が読めないときは何も出さず、本文は残す（設計書 1.2 の 5）。
import { lazy, Suspense, use } from 'react';
import { loadDiagram } from '../content/loader';
import type { AnyDiagramScene } from '../content/types';
import { QuietBoundary } from './QuietBoundary';
import { withWordBreaks } from './word-breaks';

const DiagramView = lazy(() => import('./DiagramView'));
type Props = { id: string; step?: number; caption?: string };

export function hasDiagramSteps(scene: AnyDiagramScene, step?: number) {
  return scene.type === 'decision' || (scene.type === 'architecture' && step === undefined && scene.steps.length > 0);
}

const closingBracket: Record<string, string | undefined> = { '（': '）', '「': '」', '『': '』', '(': ')' };

export function splitDiagramAlt(alt: string) {
  const sentences: string[] = [];
  const brackets: string[] = [];
  let start = 0;
  for (let i = 0; i < alt.length; i += 1) {
    const char = alt[i];
    const closer = closingBracket[char];
    if (closer) brackets.push(closer);
    else if (char === brackets.at(-1)) brackets.pop();
    else if (char === '。' && brackets.length === 0) {
      sentences.push(alt.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  const last = alt.slice(start).trim();
  if (last) sentences.push(last);
  return sentences;
}

export function DiagramAltList({ alt }: { alt: string }) {
  return <ul>{splitDiagramAlt(alt).map((sentence, i) => <li key={i}>{withWordBreaks(sentence)}</li>)}</ul>;
}

function LoadedDiagram({ id, step, caption }: Props) {
  const scene = use(loadDiagram(id));
  if (!scene) return null;
  return (
    <>
      {/* /diagrams の画面と同じく、検証済みでない図には札を出す */}
      {scene.status === 'pending' && <p className="meta-row"><span className="badge pending">未検証</span></p>}
      <DiagramView key={id} scene={scene} step={step} caption={caption} />
      {!hasDiagramSteps(scene, step) && (
        <details className="dg-alt">
          <summary>図の内容を文章で読む</summary>
          <DiagramAltList alt={scene.alt} />
        </details>
      )}
    </>
  );
}

export function DiagramRef(props: Props) {
  return (
    <QuietBoundary>
      <Suspense fallback={<p className="small muted">図を読み込んでいます…</p>}>
        <LoadedDiagram {...props} />
      </Suspense>
    </QuietBoundary>
  );
}

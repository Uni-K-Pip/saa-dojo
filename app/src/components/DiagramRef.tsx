// 本文の中の図（Markdown の `![キャプション](#/diagrams/<id>)`）。図が読めないときは何も出さず、本文は残す（設計書 1.2 の 5）。
import { lazy, Suspense, use, useId } from 'react';
import { loadDiagram } from '../content/loader';
import { QuietBoundary } from './QuietBoundary';

const DiagramView = lazy(() => import('./DiagramView'));
type Props = { id: string; step?: number; caption?: string };

function LoadedDiagram({ id, step, caption }: Props) {
  const scene = use(loadDiagram(id));
  const altId = useId();
  if (!scene) return null;
  return (
    <>
      {/* /diagrams の画面と同じく、検証済みでない図には札を出す */}
      {scene.status === 'pending' && <p className="meta-row"><span className="badge pending">未検証</span></p>}
      <DiagramView key={id} scene={scene} step={step} caption={caption} altId={altId} />
      <details className="dg-alt">
        <summary>図の内容を文章で読む</summary>
        <p id={altId}>{scene.alt}</p>
      </details>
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

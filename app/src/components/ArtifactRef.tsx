// 本文の中の実物（Markdown の `![キャプション](#/artifacts/<id>)`）。実物が読めない・出力から除かれたときは何も出さず、本文は残す（設計書 1.2 の 5）。
import { lazy, Suspense, use } from 'react';
import { loadArtifact } from '../content/loader';
import { QuietBoundary } from './QuietBoundary';
import { withWordBreaks } from './word-breaks';

const ArtifactView = lazy(() => import('./ArtifactView'));
type Props = { id: string; caption?: string };

function LoadedArtifact({ id, caption }: Props) {
  const item = use(loadArtifact(id));
  if (!item) return null;
  return (
    <figure className="ar-ref">
      <figcaption>{withWordBreaks(caption || item.title)}</figcaption>
      {caption && caption !== item.title && <p className="small muted">{withWordBreaks(item.title)}</p>}
      <ArtifactView key={item.id} item={item} />
    </figure>
  );
}

export function ArtifactRef(props: Props) {
  return (
    <QuietBoundary>
      <Suspense fallback={<p className="small muted">実物を読み込んでいます…</p>}>
        <LoadedArtifact {...props} />
      </Suspense>
    </QuietBoundary>
  );
}

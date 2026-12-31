// 図の単独表示（/diagrams/:id）と、試作用の一覧（/diagrams）。メニューには出さない（URL で直接開く）。
// ?step=<番号> で、その段階に止めた図を出す（docs/visual-materials-design.md の 4.8）。
// 公開のビルドは検証済みの図だけを持つ。未検証の図（「未検証」の札つき）は、開発用のビルド（npm run dev）でだけ見える。
import { use } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { DiagramAltList, hasDiagramSteps } from '../components/DiagramRef';
import { DiagramView } from '../components/DiagramView';
import { loadDiagram, loadDiagramIndex } from '../content/loader';
import type { DiagramIndexEntry } from '../content/types';

const DIAGRAM_TYPE_LABELS: Record<DiagramIndexEntry['type'], string> = {
  architecture: '構成図',
  decision: '選択フロー',
  position: '位置づけ図',
  timeline: '時間の図',
  layers: '層の図',
};

export function DiagramsPage() {
  const list = use(loadDiagramIndex());
  return (
    <article>
      <h1>図の一覧（試作）</h1>
      {list.length === 0 ? (
        <p>表示できる図はまだありません。図は、検証が済んだものから載せます。</p>
      ) : (
        <ul>
          {list.map((d) => (
            <li key={d.id}>
              <Link to={`/diagrams/${d.id}`}>{d.title}</Link>{' '}
              <span className="small muted">{DIAGRAM_TYPE_LABELS[d.type]}</span>{' '}
              <span className="small muted">{d.steps > 0 ? `段階 ${d.steps}` : '段階なし'}</span>{' '}
              {d.status === 'pending' && <span className="badge pending">未検証</span>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export default function DiagramPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const scene = use(loadDiagram(id));
  if (!scene) {
    return (
      <div className="card">
        <h1>見つかりません</h1>
        <p>指定された図（{id}）は表示できません。図がないか、まだ検証が済んでいない図です。</p>
        <Link className="btn" to="/diagrams">
          図の一覧へ
        </Link>
      </div>
    );
  }
  const raw = params.get('step');
  const step = scene.type === 'architecture' && raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined;
  return (
    <article>
      <p className="small muted" style={{ marginBottom: 0 }}>
        <Link to="/diagrams">図の一覧</Link>
      </p>
      <h1>{scene.title}</h1>
      <p className="meta-row">{scene.status === 'pending' && <span className="badge pending">未検証</span>}</p>
      <DiagramView key={scene.id} scene={scene} step={step} />
      {!hasDiagramSteps(scene, step) && (
        <section className="card" aria-labelledby="dg-alt-h">
          <h2 id="dg-alt-h">図の内容</h2>
          <DiagramAltList alt={scene.alt} />
        </section>
      )}
    </article>
  );
}

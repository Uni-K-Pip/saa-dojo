import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DiagramScene } from '../content/types';
import { Diagram, stepView } from './Diagram';
// @ts-ignore レイアウトのモジュールは JavaScript で、型の宣言がない
import { arrowRects, nodeTextRects } from '../../../scripts/lib/diagram-layout.mjs';

// レイアウト済みの小さな図（scripts/lib/diagram-layout.mjs の出力と同じ形）
const scene: DiagramScene = {
  id: 'dg-test',
  type: 'architecture',
  title: 'テスト用の構成図',
  alt: '利用者は本番のリージョンのアプリケーションを使います。本番が止まると、復旧先のアプリケーションへ切り替えます。',
  width: 200,
  height: 160,
  boxes: [
    { id: 'region-p', kind: 'region', label: '本番', x: 2, y: 60, w: 90, h: 70, depth: 1, parent: null, tag: { x: 54, y: 53, w: 30, h: 14 } },
    { id: 'region-d', kind: 'region', label: '復旧先', x: 108, y: 60, w: 90, h: 70, depth: 1, parent: null, tag: null },
  ],
  nodes: [
    { id: 'user', kind: 'actor', category: 'other', short: null, label: '利用者', x: 72, y: 2, w: 56, h: 42, parent: null, tag: null },
    { id: 'app-p', kind: 'ec2', category: 'compute', short: 'EC2', label: 'アプリ', x: 19, y: 75, w: 56, h: 42, parent: 'region-p', tag: null },
    { id: 'app-d', kind: 'ec2', category: 'compute', short: 'EC2', label: '復旧用', x: 125, y: 75, w: 56, h: 42, parent: 'region-d', tag: { x: 145, y: 68, w: 30, h: 14 } },
  ],
  edges: [
    { id: 'e1', kind: 'request', from: 'user', to: 'app-p', both: false, points: [[90, 44], [90, 52], [47, 52], [47, 75]], label: null, labelAt: null, labelBox: null },
    { id: 'e2', kind: 'request', from: 'user', to: 'app-d', both: false, points: [[110, 44], [110, 52], [153, 52], [153, 75]], label: '切り替え後', labelAt: [131.5, 45.5], labelBox: { x: 103.5, y: 39, w: 56, h: 13 } },
  ],
  steps: [
    { text: '平常時は、本番のリージョンのアプリケーションがリクエストを処理します。', focus: ['user', 'app-p'], edges: ['e1'], reveal: [], marks: [{ id: 'app-d', state: 'standby' }], badgeAt: [99, 48] },
    { text: '本番のリージョンが止まりました。復旧先へ切り替える準備をします。', focus: ['region-p'], edges: [], reveal: [], marks: [{ id: 'region-p', state: 'down' }], badgeAt: [80, 70] },
    { text: '復旧先のアプリケーションへ切り替え、利用者のリクエストを処理します。', focus: ['user', 'app-d'], edges: ['e2'], reveal: ['e2'], marks: [], badgeAt: [119, 48] },
  ],
  status: 'pending',
};

const edgeShown = (container: HTMLElement, id: string) => container.querySelector(`[data-edge-id="${id}"]`) !== null;

describe('Diagram', () => {
  it('題と代替文を SVG に付ける（代替文は 1 か所だけ。desc は使わない）', () => {
    render(<Diagram scene={scene} />);
    const img = screen.getByRole('img');
    expect(img.querySelector('title')?.textContent).toBe(scene.title);
    expect(img.querySelector('desc')).toBeNull();
    expect(img).toHaveAccessibleName(scene.title);
    expect(img).toHaveAccessibleDescription(scene.alt);
    expect(screen.getAllByText(scene.alt)).toHaveLength(1);
    expect(screen.getByText(scene.alt)).toHaveAttribute('aria-hidden', 'true');
  });

  it('全画面の図は、同じ画面の中にある専用の段落を説明に使う', async () => {
    const user = userEvent.setup();
    render(<Diagram scene={scene} />);
    const inlineId = screen.getByRole('img').getAttribute('aria-describedby');
    const expand = screen.getByRole('button', { name: '図を画面いっぱいに広げる' });
    expand.focus();
    await user.keyboard('{Enter}');
    const dialog = within(screen.getByRole('dialog', { name: scene.title }));
    const image = dialog.getByRole('img', { name: scene.title });
    const description = dialog.getByText(scene.alt, { selector: 'p' });
    expect(description.id).not.toBe(inlineId);
    expect(image).toHaveAttribute('aria-describedby', description.id);
    expect(description).toHaveAttribute('aria-hidden', 'true');
    expect(image).toHaveAccessibleDescription(scene.alt);
  });

  it('altId を渡すと、ページ側の代替文の要素を説明に使う', () => {
    render(
      <>
        <Diagram scene={scene} altId="page-alt" />
        <p id="page-alt">ページに出した代替文です。</p>
      </>,
    );
    expect(screen.getByRole('img')).toHaveAccessibleDescription('ページに出した代替文です。');
    expect(screen.queryByText(scene.alt)).not.toBeInTheDocument();
  });

  it('表示の倍率の上限に使う幅を CSS 変数で渡す', () => {
    render(<Diagram scene={scene} />);
    expect(screen.getByRole('img').style.getPropertyValue('--dg-w')).toBe('200');
  });

  it('「次へ」「前へ」で段階の説明と番号が変わる。すべての段階を文章で読める', async () => {
    const user = userEvent.setup();
    render(<Diagram scene={scene} />);
    expect(screen.getByText('0 / 3')).toBeInTheDocument();
    // 端の段階では aria-disabled（フォーカスは外れない。押しても動かない）
    const prev = screen.getByRole('button', { name: '前へ' });
    expect(prev).toHaveAttribute('aria-disabled', 'true');
    expect(prev).not.toBeDisabled();
    await user.click(prev);
    expect(screen.getByText('0 / 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '次へ' }));
    const live = document.querySelector('[aria-live="polite"]')!;
    expect(live.textContent).toBe(`段階 1 / 全 3。${scene.steps[0].text}`);
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    // 段階 1 の印（待機）
    expect(screen.getByText('待機')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(live.textContent).toBe(`段階 2 / 全 3。${scene.steps[1].text}`);
    expect(screen.queryByText('待機')).not.toBeInTheDocument();
    // その段階だけの印（停止）の札が出る
    expect(screen.getByText('停止')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '前へ' }));
    expect(live.textContent).toBe(`段階 1 / 全 3。${scene.steps[0].text}`);
    expect(screen.queryByText('停止')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '次へ' }));
    await user.click(screen.getByRole('button', { name: '次へ' }));
    const next = screen.getByRole('button', { name: '次へ' });
    expect(next).toHaveAttribute('aria-disabled', 'true');
    await user.click(next);
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    const list = screen.getByText('すべての段階を文章で読む').closest('details')!;
    expect(list.querySelectorAll('li')).toHaveLength(3);
  });

  it('reveal の線は、その段階の前では出ない（段階 0 ではすべて見せる）', async () => {
    const user = userEvent.setup();
    const { container } = render(<Diagram scene={scene} />);
    expect(edgeShown(container, 'e2')).toBe(true);
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(edgeShown(container, 'e2')).toBe(false);
    expect(screen.queryByText('切り替え後')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(edgeShown(container, 'e2')).toBe(false);
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(edgeShown(container, 'e2')).toBe(true);
  });

  it('図にフォーカスがあるとき、左右キーで段階を移る', async () => {
    const user = userEvent.setup();
    render(<Diagram scene={scene} />);
    const frame = screen.getByRole('group', { name: `図: ${scene.title}` });
    expect(screen.getByText('図かボタンを選んでいるときは、左右のキーでも段階を移れます。')).toBeVisible();
    frame.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('step を指定すると、その段階で止めて操作と全段階の一覧を隠す', () => {
    const { container } = render(<Diagram scene={scene} step={1} />);
    expect(screen.queryByRole('button', { name: '次へ' })).not.toBeInTheDocument();
    expect(screen.queryByText('すべての段階を文章で読む')).not.toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(`段階 1 / 全 3。${scene.steps[0].text}`);
    expect(edgeShown(container, 'e2')).toBe(false);
  });

  it('段階で薄くするのは、入れ物・入れ物のラベル・部品・線・線のラベルの 5 種だけ（styles.css の薄める規則はこの 5 種に合わせてある）', () => {
    const kinds = ['dg-box', 'dg-box-label', 'dg-node', 'dg-edge', 'dg-edge-label'];
    // 線 e2 を最初から見せて、ラベルのある線が薄くなる段階も作る
    const shown: DiagramScene = { ...scene, steps: scene.steps.map((s) => ({ ...s, reveal: [] })) };
    const seen = new Set<string>();
    for (let step = 1; step <= shown.steps.length; step += 1) {
      const { container, unmount } = render(<Diagram scene={shown} step={step} />);
      for (const el of container.querySelectorAll('.is-dim')) {
        const hit = kinds.filter((k) => el.classList.contains(k));
        expect(hit, el.getAttribute('class') ?? '').toHaveLength(1);
        seen.add(hit[0]);
      }
      unmount();
    }
    expect([...seen].sort()).toEqual([...kinds].sort());
  });

  it('段階 0 で止めた図は「全体を表示しています。」だけを出す', () => {
    render(<Diagram scene={scene} step={0} />);
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('全体を表示しています。');
  });

  it('描く順: 入れ物 → 線 → 入れ物のラベル → 部品 → 線のラベル → 札 → 番号', async () => {
    const user = userEvent.setup();
    const { container } = render(<Diagram scene={scene} />);
    await user.click(screen.getByRole('button', { name: '次へ' }));
    const layers = [...container.querySelectorAll('svg > g')].map((g) => g.getAttribute('class'));
    expect(layers).toEqual([
      'dg-layer-boxes',
      'dg-layer-edges',
      'dg-layer-box-labels',
      'dg-layer-nodes',
      'dg-layer-edge-labels',
      'dg-layer-marks',
      'dg-layer-badges',
    ]);
    // 札はレイアウトが決めた矩形に出す
    const tag = container.querySelector('.dg-tag--standby rect')!;
    expect([tag.getAttribute('x'), tag.getAttribute('y')]).toEqual(['145', '68']);
  });

  it('focus 以外を薄くし、focus の入れ物の中身は薄くしない', () => {
    const v1 = stepView(scene, 1);
    expect(v1.dim.has('app-d')).toBe(true);
    expect(v1.dim.has('app-p')).toBe(false);
    expect(v1.dim.has('region-p')).toBe(false); // focus を含む入れ物
    expect(v1.active.has('e1')).toBe(true);
    const v2 = stepView(scene, 2);
    expect(v2.dim.has('app-p')).toBe(false); // focus の入れ物の中身
    expect(v2.dim.has('user')).toBe(true);
    expect(v2.marks.get('region-p')).toBe('down');
    expect(stepView(scene, 0).dim.size).toBe(0);
  });

  it('入れ物のラベルは、scene の labelBox の位置に描く（ない古いデータは左上）', () => {
    const moved: DiagramScene = {
      ...scene,
      boxes: [{ ...scene.boxes[0], labelBox: { x: 40, y: 61, w: 24, h: 13 } }, scene.boxes[1]],
    };
    const { container } = render(<Diagram scene={moved} step={0} />);
    const labels = container.querySelectorAll('.dg-box-label');
    expect(labels[0].getAttribute('x')).toBe('42');
    expect(labels[0].getAttribute('y')).toBe('71');
    expect(labels[1].getAttribute('x')).toBe('114');
    expect(labels[1].getAttribute('y')).toBe('71');
  });

  it('停止した部品の × は、部品の文字より先（後ろ）に描く', () => {
    const down: DiagramScene = {
      ...scene,
      steps: [{ ...scene.steps[0], marks: [{ id: 'app-p', state: 'down' }] }],
    };
    const { container } = render(<Diagram scene={down} step={1} />);
    const node = container.querySelector('[data-id="app-p"]')!;
    const kids = [...node.children].map((c) => c.getAttribute('class'));
    expect(node.getAttribute('class')).toContain('is-down');
    expect(kids.indexOf('dg-down-x')).toBeGreaterThan(-1);
    expect(kids.indexOf('dg-down-x')).toBeLessThan(kids.indexOf('dg-node-short'));
    expect(kids.indexOf('dg-down-x')).toBeLessThan(kids.indexOf('dg-node-label'));
  });

  // レイアウトが重なりを避けるのに使う矩形（矢じり・部品の文字）が、描く位置と合っていること
  it('矢じりの形は、レイアウトの arrowRects の矩形と同じ', () => {
    const both: DiagramScene = { ...scene, edges: [{ ...scene.edges[0], both: true }, scene.edges[1]] };
    const { container } = render(<Diagram scene={both} />);
    for (const e of both.edges) {
      const polys = [...container.querySelectorAll(`[data-edge-id="${e.id}"] polygon.dg-arrow`)];
      const boxes = polys.map((p) => {
        const pts = p.getAttribute('points')!.trim().split(/\s+/).map((s) => s.split(',').map(Number));
        const xs = pts.map((q) => q[0]);
        const ys = pts.map((q) => q[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      });
      const want = arrowRects(e) as { x: number; y: number; w: number; h: number }[];
      expect(boxes).toHaveLength(want.length);
      boxes.forEach((b, i) => {
        for (const k of ['x', 'y', 'w', 'h'] as const) expect(b[k]).toBeCloseTo(want[i][k], 1);
      });
    }
  });

  it('部品の文字の位置は、レイアウトの nodeTextRects の矩形と同じ（文字の基準線は矩形の上から 9）', () => {
    const { container } = render(<Diagram scene={scene} />);
    for (const n of scene.nodes) {
      const g = container.querySelector(`[data-id="${n.id}"]`)!;
      const ys = [g.querySelector('.dg-node-short'), g.querySelector('.dg-node-label')].filter(Boolean).map((t) => Number(t!.getAttribute('y')));
      const rects = nodeTextRects(n) as { y: number }[];
      expect(ys).toEqual(rects.map((r) => r.y + 9));
    }
  });
});

describe('段階をたどる点', () => {
  const dot = () => document.querySelector('.dg-dot');
  const next = () => screen.getByRole('button', { name: '次へ' });
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  beforeEach(() => {
    vi.stubGlobal('CSS', { supports: (property: string, value: string) => property === 'offset-path' && value.startsWith('path(') });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('最初と固定した段階には出ず、操作後だけ線上に出て、終了後は同じ段階の静止画に戻る', () => {
    vi.useFakeTimers();
    const { rerender } = render(<Diagram scene={scene} />);
    expect(dot()).toBeNull();
    fireEvent.click(next());
    expect(dot()).toHaveAttribute('aria-hidden', 'true');
    expect((dot() as SVGCircleElement).style.offsetPath).toContain(document.querySelector('.dg-line')!.getAttribute('d'));
    expect(document.querySelector('[aria-live]')?.textContent).toBe(`段階 1 / 全 3。${scene.steps[0].text}`);
    advance(649);
    expect(dot()).toBeInTheDocument();
    advance(1);
    expect(dot()).toBeNull();
    const after = screen.getByRole('img').outerHTML;
    rerender(<Diagram scene={scene} step={1} />);
    expect(dot()).toBeNull();
    expect(screen.getByRole('img').outerHTML).toBe(after);
  });

  it('同じ線が続いても前の点は消え、端で同じキーを押しても再生し直さない', async () => {
    const user = userEvent.setup();
    render(<Diagram scene={{ ...scene, steps: [scene.steps[0], scene.steps[0]] }} />);
    await user.click(next());
    const first = dot();
    expect(first).toBeInTheDocument();
    await user.click(next());
    expect(first).not.toBeInTheDocument();
    expect(document.querySelectorAll('.dg-dot')).toHaveLength(1);
    const last = dot();
    await user.keyboard('{ArrowRight}');
    expect(dot()).toBe(last);
    await user.keyboard('{ArrowLeft}');
    expect(last).not.toBeInTheDocument();
    expect(dot()).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(dot()).toBeNull();
  });

  it('線のない段階では止まり、広げても再生しない。広げた図で操作すればその図だけで動く', async () => {
    const user = userEvent.setup();
    render(<Diagram scene={scene} />);
    await user.click(next());
    await user.click(next());
    expect(dot()).toBeNull();
    const expand = screen.getByRole('button', { name: '図を画面いっぱいに広げる' });
    await user.click(expand);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '次へ' }));
    expect(dialog.querySelector('.dg-dot')).toBeInTheDocument();
    expect(document.querySelectorAll('.dg-dot')).toHaveLength(1);
    await user.keyboard('{Escape}');
    await user.click(expand);
    expect(dot()).toBeNull();
  });

  it.each(['(prefers-reduced-motion: reduce)', 'print'])('%s では段階だけが変わる', (media) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === media }));
    render(<Diagram scene={scene} />);
    fireEvent.click(next());
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(dot()).toBeNull();
  });

  it.each([false, undefined])('経路の対応を確認できないとき（%s）は段階だけが変わる', (supported) => {
    vi.stubGlobal('CSS', supported === undefined ? undefined : { supports: () => supported });
    render(<Diagram scene={scene} />);
    fireEvent.click(next());
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(dot()).toBeNull();
  });

  it.each(['元の図', '広げた図'])('%sは印刷が始まると点が消え、印刷後に再生し直さない', (view) => {
    vi.useFakeTimers();
    render(<Diagram scene={scene} />);
    if (view === '広げた図') {
      fireEvent.click(screen.getByRole('button', { name: '図を画面いっぱいに広げる' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '次へ' }));
    } else {
      fireEvent.click(next());
    }
    advance(100);
    expect(dot()).toBeInTheDocument();
    act(() => {
      fireEvent(window, new Event('beforeprint'));
      expect(dot()).toBeNull();
    });
    expect(vi.getTimerCount()).toBe(0);
    fireEvent(window, new Event('afterprint'));
    expect(dot()).toBeNull();
    expect(screen.getAllByText('1 / 3')).not.toHaveLength(0);
  });

  it('段階を変えると前のタイマーを消し、図を離れると新しいタイマーも消す', () => {
    vi.useFakeTimers();
    const { unmount } = render(<Diagram scene={{ ...scene, steps: [scene.steps[0], scene.steps[0]] }} />);
    fireEvent.click(next());
    advance(100);
    fireEvent.click(next());
    expect(vi.getTimerCount()).toBe(1);
    advance(550);
    expect(vi.getTimerCount()).toBe(1);
    expect(dot()).toBeInTheDocument();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('段階の指定順に両方向の線を往復し、点線、二重線、届かない線も含めて合計 2.5 秒以内に収める', () => {
    vi.useFakeTimers();
    const route: DiagramScene = {
      ...scene,
      edges: [
        { ...scene.edges[0], kind: 'blocked' },
        { ...scene.edges[1], both: true },
        { ...scene.edges[0], id: 'e3', kind: 'control' },
        { ...scene.edges[1], id: 'e4', kind: 'data' },
      ],
      steps: [{ ...scene.steps[0], edges: ['e2', 'e3', 'e4', 'e1'] }],
    };
    render(<Diagram scene={route} />);
    fireEvent.click(next());
    const dots = [...document.querySelectorAll<SVGCircleElement>('.dg-dot')];
    expect(dots).toHaveLength(5);
    const paths = dots.map((d) => d.style.offsetPath);
    expect(paths[0]).toContain('M110,51 L110,52 L153,52 L153,68');
    expect(paths[1]).toContain('M153,68 L153,52 L110,52 L110,51');
    for (const [i, id] of ['e3', 'e4', 'e1'].entries()) {
      expect(paths[i + 2]).toContain(document.querySelector(`[data-edge-id="${id}"] .dg-line`)!.getAttribute('d'));
    }
    let elapsed = 0;
    for (const d of dots) {
      const style = d.closest<SVGGElement>('.dg-flow')!.style;
      expect(parseFloat(style.getPropertyValue('--dg-delay'))).toBe(elapsed);
      const duration = parseFloat(style.getPropertyValue('--dg-duration'));
      expect(duration).toBeGreaterThan(0);
      elapsed += duration;
    }
    expect(elapsed).toBeLessThanOrEqual(2500);
    const cross = document.querySelector('.dg-blocked-x')!;
    expect(dots[4].closest('.dg-flow')).toHaveClass('is-blocked');
    expect(dots[4].nextElementSibling).toHaveAttribute('d', cross.getAttribute('d'));
    advance(elapsed - 1);
    expect(dots[4]).toBeInTheDocument();
    advance(1);
    expect(dot()).toBeNull();
    expect(document.querySelector('.dg-stop')).toBeNull();
    expect(cross).toBeInTheDocument();
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { DiagramIndexEntry, DiagramScene } from '../content/types';
import { makeContentFiles } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const scene = (id: string, status: DiagramScene['status']): DiagramScene => ({
  id, type: 'architecture', title: `題 ${id}`, alt: '図の最初の説明です。図の次の説明です。',
  width: 328, height: 100, status, boxes: [], nodes: [], edges: [],
  steps: [{ text: '段階の説明です。', focus: [], edges: [], marks: [], reveal: [], badgeAt: null }],
});
const entry = (s: DiagramScene): DiagramIndexEntry => ({ id: s.id, title: s.title, type: s.type, steps: s.steps.length, status: s.status });

function setup(scenes: DiagramScene[]) {
  useFakeContent(makeContentFiles([], {
    'diagram-index': scenes.map(entry),
    ...Object.fromEntries(scenes.map((s) => [`diagram:${s.id}`, s])),
  }));
}

describe('図の画面', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('図が 0 枚（公開のビルド）のとき、一覧はその旨を出す', async () => {
    setup([]);
    renderApp('/diagrams');
    expect(await screen.findByRole('heading', { name: '図の一覧（試作）', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('表示できる図はまだありません。図は、検証が済んだものから載せます。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '図の一覧（試作）' }).closest('article')?.querySelector('ul')).toBeNull();
  });

  it('一覧では、未検証の図にだけ札を出す', async () => {
    setup([scene('dg-checked', 'verified'), scene('dg-draft', 'pending')]);
    renderApp('/diagrams');
    const draft = await screen.findByRole('link', { name: '題 dg-draft' });
    expect(draft.closest('li')).toHaveTextContent('未検証');
    expect(screen.getByRole('link', { name: '題 dg-checked' }).closest('li')).not.toHaveTextContent('未検証');
  });

  it('出力から除かれた図の id で開くと、表示できない理由と一覧へのリンクを出す', async () => {
    setup([]);
    renderApp('/diagrams/dg-vpc-three-tier');
    expect(await screen.findByRole('heading', { name: '見つかりません' })).toBeInTheDocument();
    expect(screen.getByText('指定された図（dg-vpc-three-tier）は表示できません。図がないか、まだ検証が済んでいない図です。')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '図の一覧へ' })).toHaveAttribute('href', '/diagrams');
  });

  it('検証済みの図には札を出さず、未検証の図には札を出す', async () => {
    setup([scene('dg-checked', 'verified'), scene('dg-draft', 'pending')]);
    const { unmount } = renderApp('/diagrams/dg-checked');
    expect(await screen.findByRole('heading', { name: '題 dg-checked', level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('未検証')).not.toBeInTheDocument();
    unmount();
    renderApp('/diagrams/dg-draft');
    expect(await screen.findByRole('heading', { name: '題 dg-draft', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('未検証')).toHaveClass('badge', 'pending');
  });

  it('段階の一覧がある図では「図の内容」を省き、元の全文は読み上げに使う', async () => {
    const item = scene('dg-test', 'verified');
    setup([item]);
    renderApp(`/diagrams/${item.id}`);
    const image = await screen.findByRole('img', { name: item.title });
    expect(image).toHaveAccessibleDescription(item.alt);
    expect(screen.getByText(item.alt)).toHaveClass('visually-hidden');
    expect(screen.getByText('すべての段階を文章で読む')).toBeVisible();
    expect(screen.queryByRole('heading', { name: /図の内容/ })).not.toBeInTheDocument();
  });

  it.each([undefined, 0, 1])('段階の一覧がない図は「図の内容」に文を並べる（段階 %s）', async (step) => {
    const item = scene('dg-test', 'verified');
    if (step === undefined) item.steps = [];
    setup([item]);
    renderApp(`/diagrams/${item.id}${step === undefined ? '' : `?step=${step}`}`);
    const image = await screen.findByRole('img', { name: item.title });
    expect(image).toHaveAccessibleDescription(item.alt);
    expect(screen.queryByText('すべての段階を文章で読む')).not.toBeInTheDocument();
    const section = screen.getByRole('region', { name: '図の内容' });
    expect(within(section).getAllByRole('listitem').map((entry) => entry.textContent)).toEqual([
      '図の最初の説明です。', '図の次の説明です。',
    ]);
  });
});

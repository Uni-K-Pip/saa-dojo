import { readdirSync, readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
// @ts-expect-error レイアウトと台帳のモジュールは JavaScript で、型の宣言がない
import { layoutAnyDiagram } from '../../../scripts/lib/diagram.mjs';
// @ts-expect-error 同上
import { buildServiceIndex } from '../../../scripts/lib/service-registry.mjs';
import { loadDiagram } from '../content/loader';
import type { AnyDiagramScene } from '../content/types';
import { DiagramRef, splitDiagramAlt } from './DiagramRef';

vi.mock('../content/loader', () => ({ loadDiagram: vi.fn() }));

type DecisionNode = { id: string } & (
  { ask: string; choices: { label: string; to: string }[] } | { result: string; why: string }
);
type Source = { id: string; alt: string } & (
  { type: 'decision'; nodes: DecisionNode[] } | { type: Exclude<AnyDiagramScene['type'], 'decision'> }
);

const dir = new NodeURL('../../../content/saa-c03/', import.meta.url);
const read = (file: string) => JSON.parse(readFileSync(new NodeURL(file, dir), 'utf8'));
const serviceIndex = buildServiceIndex(read('blueprint.json'), read('services.json'));
const sources: Source[] = readdirSync(new NodeURL('diagrams/', dir)).filter((file) => file.endsWith('.json')).sort()
  .map((file) => read(`diagrams/${file}`));

const responsibilityItems = [
  '責任共有モデルで、EC2（インフラ型）、RDS（マネージド型）、Lambda・S3・DynamoDB（抽象化型）の 3 種類について、利用者と AWS の担当を層ごとに比べた図です。',
  '施設とハードウェアは、どれも AWS が受け持ちます。',
  'OS の更新は、EC2 では利用者、RDS と抽象化型では AWS が受け持ちます。',
  'データベースなどのソフトウェアの更新は、EC2 では自分で入れたものを利用者が受け持ち、RDS では AWS が受け持ちます（適用する時間帯は利用者が選びます）。',
  '抽象化型では AWS が受け持ちます。',
  'アプリケーションのコード、通信の許可、データとアクセス権限は、どの種類でも利用者の責任です。',
];

it('全種類の図を教材から読みます', () => {
  expect(sources.length).toBeGreaterThanOrEqual(14);
  expect(sources.filter((item) => item.type === 'decision').length).toBeGreaterThanOrEqual(4);
  expect(new Set(sources.map(({ type }) => type))).toEqual(new Set(['architecture', 'decision', 'position', 'timeline', 'layers']));
});

it.each(sources)('$id を描き、元の全文を読み上げに使います', async (source) => {
  const scene: AnyDiagramScene = { ...layoutAnyDiagram(source, { serviceIndex }), status: 'verified' };
  vi.mocked(loadDiagram).mockReturnValue(Promise.resolve(scene));
  await act(async () => { render(<DiagramRef id={source.id} />); });
  const image = await screen.findByRole('img', { name: scene.title });
  expect(image).toHaveAccessibleDescription(source.alt);
  expect(image.children.length).toBeGreaterThan(1);

  if (source.type !== 'decision') {
    if (scene.type === 'architecture' && scene.steps.length > 0) {
      expect(screen.getByText('すべての段階を文章で読む')).toBeVisible();
      expect(screen.queryByText('図の内容を文章で読む')).not.toBeInTheDocument();
    } else {
      const summary = screen.getByText('図の内容を文章で読む');
      await userEvent.click(summary);
      const items = within(summary.closest('details')!).getAllByRole('listitem');
      const expected = source.id === 'dg-compute-responsibility-layers' ? responsibilityItems : splitDiagramAlt(source.alt);
      expect(items.map((item) => item.textContent)).toEqual(expected);
    }
    return;
  }
  if (scene.type !== 'decision') throw new Error('選び方の図を描けませんでした。');

  expect(screen.queryByText('図の内容を文章で読む')).not.toBeInTheDocument();
  const summary = screen.getByText('すべての分かれ道を文章で読む');
  await userEvent.click(summary);
  const details = summary.closest('details')!;
  const questions = source.nodes.filter((node) => 'ask' in node);
  const headings = within(details).getAllByRole('heading');
  expect(headings).toHaveLength(questions.length);
  const byId = new Map(source.nodes.map((node) => [node.id, node]));
  const numbers = new Map(scene.flow.map(({ id, number }) => [id, number]));

  for (const question of questions) {
    const number = numbers.get(question.id)!;
    const heading = headings[number - 1];
    expect(heading.textContent).toBe(`Q${number} ${question.ask}`);
    const answers = [...heading.nextElementSibling!.children];
    expect(answers).toHaveLength(question.choices.length);
    question.choices.forEach(({ label, to }, i) => {
      const [term, definition] = answers[i].children;
      expect(term.tagName).toBe('DT');
      expect(term.textContent).toBe(label);
      expect(definition.tagName).toBe('DD');
      const target = byId.get(to)!;
      if ('ask' in target) expect(definition.textContent).toBe(`Q${numbers.get(to)} へ進む`);
      else {
        expect(definition.querySelector('strong')?.textContent).toBe(target.result);
        expect(definition.querySelector('p')?.textContent).toBe(target.why);
      }
    });
  }
});

it.each([
  ['説明（かっこの中。「引用。」も含む）です。次の文です。', ['説明（かっこの中。「引用。」も含む）です。', '次の文です。']],
  ['「引用。」を読みます。 最後に句点がない文', ['「引用。」を読みます。', '最後に句点がない文']],
  ['英字 (説明。) と『引用。』を含みます。', ['英字 (説明。) と『引用。』を含みます。']],
])('句点で分け、元の文の表記を残します（%s）', (alt, expected) => {
  expect(splitDiagramAlt(alt)).toEqual(expected);
});

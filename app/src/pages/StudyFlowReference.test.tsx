import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router';
import { beforeEach, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import type { DecisionFlowNode, DecisionScene, GlossaryEntry, SimIndexEntry } from '../content/types';
import { db } from '../db/db';
import { StudyProvider } from '../state/study';
import { answer, event, makeBlueprint, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

beforeEach(resetDb);

function HistoryBack() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => void navigate(-1)}>ブラウザーで戻る</button>;
}

it('関連語のボタンで移動した後に戻ると、入力した検索語と検索結果が戻る', async () => {
  const glossary: GlossaryEntry[] = [
    { term: '災害復旧', en: 'Disaster recovery', definition: '災害からサービスを復旧します。', services: [], related: ['RTO'], status: 'verified' },
    { term: 'RTO', en: 'Recovery Time Objective', definition: '復旧までの目標時間です。', services: [], related: [], status: 'verified' },
  ];
  useFakeContent(makeContentFiles([], { glossary }));
  const user = userEvent.setup();
  render(
    <StudyProvider>
      <MemoryRouter initialEntries={['/menu', '/glossary']}>
        <AppRoutes />
        <HistoryBack />
      </MemoryRouter>
    </StudyProvider>,
  );
  await user.type(await screen.findByRole('searchbox'), 'disaster');
  expect(await screen.findByText('1 件見つかりました')).toBeVisible();
  const related = screen.getByRole('button', { name: '関連: RTO' });
  await user.tab();
  expect(related).toHaveFocus();
  await act(() => user.keyboard('{Enter}'));
  expect(screen.getByRole('searchbox')).toHaveValue('RTO');
  expect(await screen.findByText('復旧までの目標時間です。')).toBeVisible();

  const back = screen.getByRole('button', { name: 'ブラウザーで戻る' });
  await act(() => user.click(back));
  expect(screen.getByRole('searchbox')).toHaveValue('disaster');
  expect(screen.getByText('災害からサービスを復旧します。')).toBeVisible();
  expect(screen.queryByText('復旧までの目標時間です。')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '関連: RTO' })).toBeVisible();
  await act(() => user.click(back));
  expect(await screen.findByRole('heading', { name: 'メニュー' })).toBeVisible();
});

it('もう検索している関連語を押しても履歴を増やさず、1 回戻れば元の語に戻る', async () => {
  const term = (name: string, related: string): GlossaryEntry => (
    { term: name, en: '', definition: `${name} の説明です。`, services: [], related: [related], status: 'verified' }
  );
  useFakeContent(makeContentFiles([], { glossary: [term('RPO', 'RTO'), term('RTO', 'RPO')] }));
  const user = userEvent.setup();
  render(
    <StudyProvider>
      <MemoryRouter initialEntries={['/glossary?q=RPO']}>
        <AppRoutes />
        <HistoryBack />
      </MemoryRouter>
    </StudyProvider>,
  );
  for (let i = 0; i < 2; i++) {
    const related = await screen.findByRole('button', { name: '関連: RTO' });
    await act(() => user.click(related));
    expect(screen.getByRole('searchbox')).toHaveValue('RTO');
  }
  await act(() => user.click(screen.getByRole('button', { name: 'ブラウザーで戻る' })));
  expect(screen.getByRole('searchbox')).toHaveValue('RPO');
});

it('CIDR の3つの操作を切り替えても入力と選択を保持する', async () => {
  const entry: SimIndexEntry = {
    id: 'cidr', name: 'CIDR とサブネット', description: 'アドレスの範囲を確かめます。', notCovered: [],
    scenarios: [{ id: 'sim-cidr-test', title: 'サブネットの大きさ', status: 'verified' }],
  };
  useFakeContent(makeContentFiles([], { 'sim-index': [entry] }));
  renderApp('/sims/cidr');
  const user = userEvent.setup();
  const panel = within(await screen.findByRole('region', { name: '自由に試す' }));
  const select = (name: string) => panel.getByRole('combobox', { name });
  const textbox = (name: string) => panel.getByRole('textbox', { name });
  const slider = (name: string) => panel.getByRole('slider', { name });
  const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
  const operation = (name: string) => user.click(panel.getByRole('button', { name }));

  change(textbox('CIDR'), '10.5.0.0/24');
  change(slider('プレフィックス長'), '25');
  await user.click(panel.getByRole('checkbox', { name: 'ALB の条件を確かめる' }));
  change(panel.getByRole('spinbutton', { name: '使用中のアドレス' }), '7');
  await user.selectOptions(select('種類'), 'vpc');
  await operation('重なり');
  expect(panel.queryByRole('textbox', { name: 'CIDR' })).not.toBeInTheDocument();
  await user.selectOptions(select('場面'), 'subnets');
  change(textbox('範囲 A'), '10.5.0.0/25');
  change(textbox('範囲 B'), '10.5.0.128/25');
  await operation('分割');
  expect(panel.queryByRole('combobox', { name: '場面' })).not.toBeInTheDocument();
  change(textbox('VPC の CIDR'), '10.6.0.0/20');
  await user.selectOptions(select('AZ の数'), '3');
  await user.selectOptions(select('層の数'), '2');
  let tier = within(panel.getByRole('group', { name: '層 2' }));
  change(tier.getByRole('textbox', { name: '名前' }), '処理');
  await user.selectOptions(tier.getByRole('combobox', { name: '種類' }), 'isolated');
  change(slider('サブネットのプレフィックス長'), '27');

  await operation('大きさ');
  expect(panel.queryByRole('textbox', { name: 'VPC の CIDR' })).not.toBeInTheDocument();
  expect(textbox('CIDR')).toHaveValue('10.5.0.0/25');
  expect(slider('プレフィックス長')).toHaveValue('25');
  expect(select('種類')).toHaveValue('vpc');
  await user.selectOptions(select('種類'), 'subnet');
  expect(panel.getByRole('checkbox', { name: 'ALB の条件を確かめる' })).toBeChecked();
  expect(panel.getByRole('spinbutton', { name: '使用中のアドレス' })).toHaveValue(7);
  await operation('重なり');
  expect(select('場面')).toHaveValue('subnets');
  expect(textbox('範囲 A')).toHaveValue('10.5.0.0/25');
  expect(textbox('範囲 B')).toHaveValue('10.5.0.128/25');
  await operation('分割');
  expect(textbox('VPC の CIDR')).toHaveValue('10.6.0.0/20');
  expect(select('AZ の数')).toHaveValue('3');
  expect(select('層の数')).toHaveValue('2');
  tier = within(panel.getByRole('group', { name: '層 2' }));
  expect(tier.getByRole('textbox', { name: '名前' })).toHaveValue('処理');
  expect(tier.getByRole('combobox', { name: '種類' })).toHaveValue('isolated');
  expect(slider('サブネットのプレフィックス長')).toHaveValue('27');
});

it('合格準備度の丸めで、未達の割合を判定の境界に表示しない', async () => {
  const blueprint = makeBlueprint();
  const domain = blueprint.domains[0]!;
  const task = domain.tasks[0]!;
  blueprint.domains = [{ ...domain, tasks: [{ ...task, items: Array.from({ length: 29 }, (_, i) => ({
    ...task.items[0]!, id: `1.1-K${i + 1}`,
  })) }] }];
  const questions = Array.from({ length: 26 }, (_, i) => makeQuestion({
    id: `saa-1.1-t-${i + 1}`, knowledgeRefs: [`1.1-K${i + 1}`], difficulty: i < 23 ? 2 : 1,
  }));
  useFakeContent(makeContentFiles(questions, { blueprint }));
  await db.events.bulkAdd([
    ...questions.map((q, i) => answer(q.id, i < 16)),
    ...Array.from({ length: 29 }, (_, i) => answer(questions[0]!.id, i < 26, { confidence: 'sure' })),
    ...([['mockA', 55, 69], ['mockB', 52, 65]] as const).map(([kind, correct, total]) => event('mock-result', {
      sessionId: kind, kind, questionIds: [], answered: total, correct, total, startedAt: 0, elapsedMs: 0, timeLimitMs: 0,
    })),
  ]);
  renderApp('/readiness');
  const conditions = within(await screen.findByRole('region', { name: '条件の達成: 0 / 4' }));
  expect(conditions.getByText('模試 A: 79.7%・模試 B: 80%').closest('li')).toHaveTextContent('未達');
  expect(conditions.getByText('26 / 29 項目（89.6%）').closest('li')).toHaveTextContent('未達');
  expect(conditions.getByText('「確信」の回答 29 件のうち誤り 3 件（10.3%）').closest('li')).toHaveTextContent('未達');

  const cells = within(screen.getByRole('table')).getAllByRole('cell');
  expect(cells[1]).toHaveTextContent('62%（26 問）');
  expect(cells[2]).toHaveTextContent('69.5%（23 問）');
  expect(cells[3]).toHaveTextContent('90%（26/29）');
  const mocks = within(screen.getByRole('region', { name: '保留模試の解放' }));
  expect(mocks.getByText('初回 79.7%')).toBeVisible();
  expect(mocks.getByText('初回 80%')).toBeVisible();
});

const decisionResult: DecisionFlowNode = {
  id: 'result', kind: 'result', number: null, text: '保存先を選びます', why: 'データを保管するためです。',
  service: null, serviceName: null, choices: [],
};
const decision: DecisionScene = {
  id: 'dg-study-flow', type: 'decision', start: 'q1', title: '保存先を決める図', alt: '条件に合う保存先を選びます。',
  width: 328, height: 120, status: 'verified', shapes: [],
  flow: [
    { ...decisionResult, id: 'q1', kind: 'ask', number: 1, text: '保存しますか？', choices: [{ label: '保存する', to: 'q2' }] },
    { ...decisionResult, id: 'q2', kind: 'ask', number: 2, text: 'すぐに読みますか？', choices: [{ label: 'すぐに読む', to: 'result' }] },
    decisionResult,
  ],
};

async function openDecision() {
  useFakeContent(makeContentFiles([], { [`diagram:${decision.id}`]: decision }));
  const { container } = renderApp(`/diagrams/${decision.id}`);
  const follow = await screen.findByRole('button', { name: '質問に答えてたどる' });
  expect(document.body).toHaveFocus();
  const user = userEvent.setup();
  await user.click(follow);
  expect(follow).toHaveFocus();
  return { follow, user, flow: within(container.querySelector<HTMLElement>('.dg-follow')!) };
}

it('結論に進む前の2問目からも1つ戻れる', async () => {
  const { user, flow } = await openDecision();
  expect(flow.queryByRole('button', { name: '1 つ戻る' })).not.toBeInTheDocument();
  await user.click(flow.getByRole('button', { name: '保存する' }));
  await user.click(flow.getByRole('button', { name: '1 つ戻る' }));
  expect(flow.getByText('Q1 保存しますか？')).toHaveFocus();
});

it('回答・戻る・最初からで新しい文にフォーカスし、表示切り替えでは移さない', async () => {
  const { user, follow, flow } = await openDecision();
  await user.keyboard('{Tab}{Enter}');
  expect(flow.getByText('Q2 すぐに読みますか？')).toHaveFocus();
  await user.keyboard('{Tab}{Enter}');
  expect(flow.getByText('結論: 保存先を選びます').closest('p')).toHaveFocus();
  await user.click(flow.getByRole('button', { name: '1 つ戻る' }));
  expect(flow.getByText('Q2 すぐに読みますか？')).toHaveFocus();
  await user.click(flow.getByRole('button', { name: 'すぐに読む' }));
  await user.click(flow.getByRole('button', { name: '最初から' }));
  expect(flow.getByText('Q1 保存しますか？')).toHaveFocus();

  await user.click(flow.getByRole('button', { name: '保存する' }));
  const all = screen.getByRole('button', { name: '全体' });
  await user.click(all);
  expect(all).toHaveFocus();
  await user.click(follow);
  expect(follow).toHaveFocus();
  expect(screen.getByRole('button', { name: 'すぐに読む' })).toBeVisible();
});

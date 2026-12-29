import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogIndex, FlashcardDeck, ServiceEntry } from '../content/types';
import { db } from '../db/db';
import { buildDrill, drillSources } from '../domain/drill';
import { mulberry32 } from '../domain/rng';
import { dueAt, newState, Rating, review } from '../domain/srs';
import { event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const drillQuestions = [
  '台数を自由に増減したい → Auto Scaling を使う',
  '「台数を自由に 増減したい」 → 台数を自動調整する',
  '台数を自由に　増減したい → 需要に応じて台数を変える',
  'URL のパスで振り分ける → ALB を使う',
  '処理を非同期にする → SQS を使う',
  '応答をキャッシュする → CloudFront を使う',
].map((point, i) => makeQuestion({ id: `saa-1.1-drill-${i}`, keyPoints: [point] }));

const flashcards: FlashcardDeck[] = [
  {
    deck: 'network', title: 'ネットワーク', createdBy: 't', cards: [
      { id: 'fc-router', front: '経路を選ぶのは？', back: 'ルーター', taskStatements: [], services: [], tags: [], status: 'verified' },
      { id: 'fc-dns', front: '名前を解決するのは？', back: 'DNS', taskStatements: [], services: [], tags: [], status: 'verified' },
    ],
  },
  {
    deck: 'storage', title: 'ストレージ', createdBy: 't', cards: [
      { id: 'fc-storage', front: 'オブジェクトを保管するのは？', back: 'Amazon S3', taskStatements: [], services: [], tags: [], status: 'verified' },
    ],
  },
];

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('判断軸ドリル', () => {
  it('同じ問いは一度だけ出し、その問いの別の答えを誤答にしない', () => {
    const sources = drillSources(drillQuestions);
    const items = buildDrill(sources, 10, mulberry32(1));
    const repeated = items.filter((item) => item.cue.includes('台数を自由に'));
    expect(repeated).toHaveLength(1);
    expect(repeated[0]!.choices.filter((choice) => sources.slice(0, 3).some((source) => source.answer === choice)))
      .toEqual([repeated[0]!.answer]);
    expect(items).toHaveLength(4);
  });

  it('開始ボタンの問題数と出題数が一致する', async () => {
    useFakeContent(makeContentFiles(drillQuestions));
    const user = userEvent.setup();
    renderApp('/drill');
    await user.click(await screen.findByRole('button', { name: '4 問で始める' }));
    expect(screen.getByText('1 / 4 問')).toBeInTheDocument();
  });

  it('誤答をそろえられない問いだけなら開始できない', async () => {
    const questions = [...drillQuestions.slice(0, 3), makeQuestion({
      id: 'saa-1.1-drill-7', keyPoints: ['「台数を自由に増減したい」 → 必要な台数に合わせる'],
    })];
    useFakeContent(makeContentFiles(questions));
    renderApp('/drill');
    expect(await screen.findByRole('button', { name: '該当なし' })).toBeDisabled();
  });
});

describe('フラッシュカードの表示', () => {
  async function openCardBeforeReviewIsDue() {
    const reviewedAt = new Date(2026, 10, 4, 12).getTime();
    await db.events.add(event('flashcard', { cardId: 'fc-dns', rating: Rating.Good, durationMs: 0 }, reviewedAt));
    const due = dueAt(review(newState(reviewedAt), reviewedAt, Rating.Good));
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(due - 30_000);
    useFakeContent(makeContentFiles([], { flashcards }));
    const user = userEvent.setup();
    renderApp('/flashcards');
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    expect(screen.getByText('ルーター')).toBeInTheDocument();
    return user;
  }

  it('復習の期限が来ても答えを開いたカードを保ち、評価したら復習を優先する', async () => {
    const user = await openCardBeforeReviewIsDue();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText(/今日の復習 1 枚・新しいカード 2 枚/)).toBeInTheDocument();
    expect(screen.getByText('ルーター')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /もう一度/ }));
    expect(await screen.findByText('名前を解決するのは？')).toBeInTheDocument();
    expect(await db.events.toArray()).toContainEqual(expect.objectContaining({ cardId: 'fc-router', rating: Rating.Again }));
  });

  it('評価の保存に失敗しても表示を保ち、デッキを変えると別のカードを出す', async () => {
    const user = await openCardBeforeReviewIsDue();
    vi.spyOn(db.events, 'bulkAdd').mockRejectedValueOnce(new Error('保存失敗'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: /普通/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('評価を記録できませんでした');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText('ルーター')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /普通/ })).toBeEnabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'デッキ' }), 'storage');
    expect(screen.getByText('オブジェクトを保管するのは？')).toBeInTheDocument();
  });

  it('表示中に新しいカードの枠がなくなっても完了画面に替えない', async () => {
    await openCardBeforeReviewIsDue();
    await db.events.add(event('setting', { key: 'newCardsPerDay', value: 0 }, Date.now()));
    expect(await screen.findByText(/新しいカード 0 枚/)).toBeInTheDocument();
    expect(screen.getByText('ルーター')).toBeInTheDocument();
    expect(screen.queryByText(/今日のカードは終わりました/)).not.toBeInTheDocument();
  });

  it('別のタブで評価したカードは、答えを開いていても次へ進み、二重に記録しない', async () => {
    const user = await openCardBeforeReviewIsDue();
    await db.events.add(event('flashcard', { cardId: 'fc-router', rating: Rating.Good, durationMs: 0 }, Date.now()));
    await waitFor(() => expect(screen.queryByText('ルーター')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /答えを見る/ }));
    await user.click(screen.getByRole('button', { name: /普通/ }));
    await waitFor(async () => expect(await db.events.count()).toBe(3));
    expect((await db.events.toArray()).filter((e) => e.type === 'flashcard' && e.cardId === 'fc-router')).toHaveLength(1);
  });

  it('教材の更新で出しているカードがなくなったら、別のカードを出す', async () => {
    await openCardBeforeReviewIsDue();
    const [network, storage] = flashcards;
    useFakeContent(makeContentFiles([], { flashcards: [{ ...network!, cards: network!.cards.slice(1) }, storage] }));
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(await screen.findByText('名前を解決するのは？')).toBeInTheDocument();
    expect(screen.queryByText('経路を選ぶのは？')).not.toBeInTheDocument();
  });

  it('評価の保存が終わる前にデッキを変えても、同じカードをもう一度評価できず、保存が済めば次へ進む', async () => {
    const user = await openCardBeforeReviewIsDue();
    const save = db.events.bulkAdd.bind(db.events) as (...args: unknown[]) => unknown;
    let finish = () => {};
    const wait = new Promise<void>((resolve) => { finish = resolve; });
    vi.spyOn(db.events, 'bulkAdd').mockImplementationOnce((async (...args: unknown[]) => { await wait; return save(...args); }) as never);
    await user.click(screen.getByRole('button', { name: /普通/ }));
    for (const deck of ['storage', 'network']) {
      await user.selectOptions(screen.getByRole('combobox', { name: 'デッキ' }), deck);
      expect(screen.getByText('経路を選ぶのは？')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /普通/ })).toBeDisabled();
    }
    finish();
    await waitFor(() => expect(screen.queryByText('経路を選ぶのは？')).not.toBeInTheDocument());
    expect((await db.events.toArray()).filter((e) => e.type === 'flashcard' && e.cardId === 'fc-router')).toHaveLength(1);
  });
});

describe('フラッシュカードのキー', () => {
  beforeEach(() => useFakeContent(makeContentFiles([], { flashcards })));

  it('ヘッダーの設定にフォーカスして Enter を押すと設定を開く', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards');
    await screen.findByText('経路を選ぶのは？');
    within(screen.getByRole('banner')).getByRole('link', { name: '設定' }).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: '設定', level: 1 })).toBeInTheDocument();
  });

  it('ボタンや折りたたみのキーを横取りせず、フォーカスがなければ答えを開いて数字で評価できる', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/flashcards');
    await screen.findByText('経路を選ぶのは？');
    const otherButton = document.createElement('button');
    const click = vi.fn();
    otherButton.addEventListener('click', click);
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = '別の説明';
    details.append(summary);
    container.append(otherButton, details);

    otherButton.focus();
    await user.keyboard(' ');
    expect(click).toHaveBeenCalledTimes(1);
    summary.focus();
    expect(fireEvent.keyDown(summary, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(summary, { key: ' ' })).toBe(true);
    expect(screen.queryByText('ルーター')).not.toBeInTheDocument();

    summary.blur();
    await user.keyboard(' ');
    expect(screen.getByText('ルーター')).toBeInTheDocument();
    await user.keyboard('4');
    expect(await screen.findByText('名前を解決するのは？')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByText('DNS')).toBeInTheDocument();
  });
});

describe('演習の検索欄', () => {
  it('検索中と変換確定の Enter は開始せず、開始ボタンの Enter で開始する', async () => {
    useFakeContent(makeContentFiles([makeQuestion({ id: 'saa-1.1-setup-001' })]));
    const user = userEvent.setup();
    renderApp('/practice');
    await user.click(await screen.findByText('サービス', { selector: 'summary' }));
    const search = screen.getByRole('searchbox', { name: 'サービス名で絞り込む' });
    await user.type(search, 'S3');
    fireEvent.compositionStart(search);
    fireEvent.keyDown(search, { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 });
    fireEvent.compositionEnd(search);
    await user.keyboard('{Enter}');
    expect(await db.sessions.count()).toBe(0);
    screen.getByRole('button', { name: '1 問を解く' }).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: '回答する' })).toBeInTheDocument();
    expect(await db.sessions.count()).toBe(1);
  });
});

describe('演習で選んだサービス', () => {
  it('先頭60件にない選択済みサービスを別の検索や検索のクリア後も外せる', async () => {
    const popular = Array.from({ length: 60 }, (_, i) => `Service ${i + 1}`);
    useFakeContent(makeContentFiles([
      makeQuestion({ id: 'saa-1.1-setup-001', services: popular }),
      makeQuestion({ id: 'saa-1.1-setup-002', services: popular }),
      makeQuestion({ id: 'saa-1.1-setup-003', services: ['Amazon Macie'] }),
    ]));
    const user = userEvent.setup();
    renderApp('/practice');
    await user.click(await screen.findByText('サービス', { selector: 'summary' }));
    const search = screen.getByRole('searchbox', { name: 'サービス名で絞り込む' });
    await user.type(search, 'Macie');
    await user.click(screen.getByRole('checkbox', { name: 'Amazon Macie（1）' }));
    await user.clear(search);
    expect(screen.getByRole('checkbox', { name: 'Amazon Macie（1）' })).toBeChecked();
    await user.type(search, 'Service 1');
    const macie = screen.getByRole('checkbox', { name: 'Amazon Macie（1）' });
    expect(macie).toBeChecked();
    await user.click(macie);
    expect(screen.queryByRole('checkbox', { name: 'Amazon Macie（1）' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3 問を解く' })).toBeEnabled();
  });

  it('URL で指定された 0 件のサービスを外せる', async () => {
    useFakeContent(makeContentFiles([makeQuestion({ id: 'saa-1.1-setup-001' })]));
    const user = userEvent.setup();
    renderApp('/practice?services=AWS+Amplify');
    await user.click(await screen.findByText('サービス（1 件選択中）', { selector: 'summary' }));
    expect(screen.getByRole('button', { name: '該当なし' })).toBeDisabled();
    const service = screen.getByRole('checkbox', { name: 'AWS Amplify（0）' });
    expect(service).toBeChecked();
    await user.click(service);
    expect(screen.getByRole('button', { name: '1 問を解く' })).toBeEnabled();
  });

  it('図鑑の集計が非ゼロでも演習に出る問題がなければリンクを出さない', async () => {
    const amplify: ServiceEntry = { id: 'amplify', name: 'AWS Amplify', aliases: [], category: '開発', source: 'inScope' };
    const catalog: CatalogIndex = { services: [{
      ...amplify, children: [], facts: [], tasks: [], comparisons: [],
      related: { lessons: [], docs: [], glossary: 0, flashcards: 0, questions: 1 },
    }], comparisons: [] };
    useFakeContent(makeContentFiles([
      makeQuestion({ id: 'saa-1.1-setup-001' }),
      makeQuestion({ id: 'saa-1.1-setup-002', pool: 'mockA', services: [amplify.name] }),
    ], { services: [amplify], 'catalog-index': catalog }));
    renderApp('/services/amplify');
    const related = await screen.findByRole('region', { name: '関連する教材' });
    expect(within(related).queryByRole('link', { name: 'このサービスの問題を演習する' })).not.toBeInTheDocument();
  });

  it('問題の一覧を読み込めなくても、図鑑の画面を出す', async () => {
    const amplify: ServiceEntry = { id: 'amplify', name: 'AWS Amplify', aliases: [], category: '開発', source: 'inScope' };
    const catalog: CatalogIndex = { services: [{
      ...amplify, children: [], facts: [], tasks: [], comparisons: [],
      related: { lessons: [], docs: [], glossary: 0, flashcards: 2, questions: 1 },
    }], comparisons: [] };
    const files = makeContentFiles([makeQuestion({ id: 'saa-1.1-setup-001', services: [amplify.name] })], { services: [amplify], 'catalog-index': catalog });
    const manifest = files['manifest.json'] as { files: Record<string, { path: string }> };
    delete files[manifest.files.index.path];
    useFakeContent(files);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderApp('/services/amplify');
    const related = await screen.findByRole('region', { name: '関連する教材' });
    expect(within(related).getByText('フラッシュカード: 2 枚')).toBeInTheDocument();
    expect(within(related).queryByText(/演習問題/)).not.toBeInTheDocument();
  });

  it('図鑑と演習の準備で子サービスの別名を同じ条件で数える', async () => {
    const ebs: ServiceEntry = { id: 'ebs', name: 'Amazon EBS', aliases: [], category: 'ストレージ', source: 'inScope' };
    const snapshots: ServiceEntry = {
      id: 'ebs-snapshots', name: 'Amazon EBS Snapshots', aliases: ['EBS Snapshots'],
      category: 'ストレージ', source: 'registry', hostedBy: 'ebs',
    };
    const catalog: CatalogIndex = { services: [{
      ...ebs, children: [{ id: snapshots.id, name: 'EBS Snapshots', aliases: [] }],
      facts: [], tasks: [], comparisons: [],
      related: { lessons: [], docs: [], glossary: 0, flashcards: 0, questions: 0 },
    }], comparisons: [] };
    useFakeContent(makeContentFiles([
      makeQuestion({ id: 'saa-1.1-setup-001', services: [snapshots.name] }),
      makeQuestion({ id: 'saa-1.1-setup-002', services: ['Amazon S3'] }),
    ], { services: [ebs, snapshots], 'catalog-index': catalog }));
    const user = userEvent.setup();
    renderApp('/services/ebs');
    const related = await screen.findByRole('region', { name: '関連する教材' });
    expect(within(related).getByText('演習問題: 1 問')).toBeInTheDocument();
    const practiceLink = within(related).getByRole('link', { name: 'このサービスの問題を演習する' });
    await act(async () => { await user.click(practiceLink); });
    expect(await screen.findByRole('button', { name: '1 問を解く' })).toBeEnabled();
  });
});

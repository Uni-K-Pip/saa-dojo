import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter } from 'react-router';
import { AppRoutes } from '../App';
import { Diagram } from '../components/Diagram';
import type { Course } from '../content/course-types';
import type { DiagramScene, FlashcardDeck } from '../content/types';
import { db } from '../db/db';
import { dueAt, newState, Rating, review } from '../domain/srs';
import { CidrExplore } from '../sims/cidr/CidrExplore';
import { StudyProvider } from '../state/study';
import { event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

beforeEach(resetDb);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('フラッシュカードの履歴', () => {
  const card = { taskStatements: [], services: [], tags: [], status: 'verified' as const };
  const storage: FlashcardDeck = {
    deck: 'storage', title: 'ストレージ', createdBy: 't', cards: [
      { ...card, id: 'fc-s3', front: 'オブジェクトの保存先は？', back: 'Amazon S3', facts: ['s3.bucket'] },
      { ...card, id: 'fc-ebs', front: 'ブロックの保存先は？', back: 'Amazon EBS' },
    ],
  };
  const network: FlashcardDeck = {
    deck: 'network', title: 'ネットワーク', createdBy: 't',
    cards: [{ ...card, id: 'fc-vpc', front: '仮想ネットワークは？', back: 'Amazon VPC' }],
  };

  function openCards() {
    useFakeContent(makeContentFiles([], {
      flashcards: [network, storage],
      services: [{ id: 's3', name: 'Amazon S3', aliases: [], category: 'ストレージ' }],
      'catalog:s3': {
        id: 's3', tier: 1, status: 'verified', summary: 'オブジェクトストレージ', seeAlso: [],
        facts: [{ id: 's3.bucket', title: 'バケット', kind: 'feature', text: '保存先です。', depth: 'core', sources: [], status: 'verified' }],
      },
    }));
    window.history.replaceState(null, '', '#/flashcards');
    render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
    return userEvent.setup();
  }

  const go = (delta: number) => act(async () => {
    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    window.history.go(delta);
    await popped;
  });

  it('デッキ変更後、図鑑を読んでいる間に別の復習が来ても、戻ると同じカードの答えが開いている', async () => {
    const at = new Date(2026, 10, 4, 12).getTime();
    await db.events.add(event('flashcard', { cardId: 'fc-ebs', rating: Rating.Good, durationMs: 0 }, at));
    const due = dueAt(review(newState(at), at, Rating.Good));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(due - 1000);
    const user = openCards();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'デッキ' }), 'storage');
    await user.click(screen.getByRole('button', { name: /答えを見る/ }));
    await user.click(screen.getByRole('button', { name: /くわしい説明/ }));
    await user.click(await screen.findByRole('link', { name: /サービス図鑑で出典を見る/ }));
    await screen.findByRole('heading', { name: 'Amazon S3' });
    vi.setSystemTime(due + 1000);
    await go(-1);
    expect(await screen.findByText(/今日の復習 1 枚/)).toBeVisible();
    expect(screen.getByText('オブジェクトの保存先は？')).toBeVisible();
    expect(screen.getByText('Amazon S3')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: /普通/ }));
    expect(await screen.findByText('ブロックの保存先は？')).toBeVisible();
    expect(screen.getByRole('button', { name: /答えを見る/ })).toBeVisible();
  });

  it('メニューで開いた回と元の回を分け、戻る・進むで答えの表示を切り替える', async () => {
    const user = openCards();
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    await user.click(within(screen.getByRole('banner')).getByRole('link', { name: '設定' }));
    await screen.findByRole('heading', { name: '設定', level: 1 });
    await user.click(screen.getByRole('link', { name: 'フラッシュカード' }));
    expect(await screen.findByRole('button', { name: /答えを見る/ })).toBeVisible();
    await go(-2);
    expect(screen.getByText('Amazon VPC')).toBeVisible();
    await go(2);
    expect(screen.getByRole('button', { name: /答えを見る/ })).toBeVisible();
  });

  it.each(['別のタブで評価済み', 'デッキを移動', '元のデッキを削除', '教材から削除'])('%sの場合はカードを復元しない', async (reason) => {
    const user = openCards();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'デッキ' }), 'storage');
    await user.click(screen.getByRole('button', { name: /答えを見る/ }));
    await user.click(within(screen.getByRole('banner')).getByRole('link', { name: '設定' }));
    await screen.findByRole('heading', { name: '設定', level: 1 });
    if (reason === '別のタブで評価済み') {
      await db.events.add(event('flashcard', { cardId: 'fc-s3', rating: Rating.Good, durationMs: 0 }, Date.now()));
    } else if (reason === '元のデッキを削除') {
      useFakeContent(makeContentFiles([], { flashcards: [{ ...network, cards: [...network.cards, ...storage.cards] }] }));
    } else {
      useFakeContent(makeContentFiles([], { flashcards: [
        { ...network, cards: reason === 'デッキを移動' ? [...network.cards, storage.cards[0]!] : network.cards },
        { ...storage, cards: storage.cards.slice(1) },
      ] }));
    }
    await go(-1);
    expect(await screen.findByText(reason === '元のデッキを削除' ? '仮想ネットワークは？' : 'ブロックの保存先は？')).toBeVisible();
    expect(screen.getByRole('button', { name: /答えを見る/ })).toBeVisible();
  });

  it.each(['破損', '形式違い', '利用不可'])('保存領域が%sでもカードを表示して答えを開ける', async (reason) => {
    const user = openCards();
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    const key = `flashcards:${window.history.state.key}`;
    await user.click(within(screen.getByRole('banner')).getByRole('link', { name: '設定' }));
    await screen.findByRole('heading', { name: '設定', level: 1 });
    if (reason === '利用不可') vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error(); });
    else sessionStorage.setItem(key, reason === '破損' ? '{' : JSON.stringify({ deck: '', id: 'fc-vpc', reviews: 0, shown: 'false' }));
    await go(-1);
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    expect(screen.getByText('Amazon VPC')).toBeVisible();
  });
});

it('ドリルで間違えると正解の記号と両方の選択肢に文字の印を出す', async () => {
  const user = userEvent.setup();
  useFakeContent(makeContentFiles([1, 2, 3, 4].map((i) => makeQuestion({ id: `saa-1.1-t-${i}`, keyPoints: [`条件 ${i} → 設計 ${i}`] }))));
  renderApp('/drill');
  await user.click(await screen.findByRole('button', { name: '4 問で始める' }));
  const choices = () => within(screen.getByRole('group', { name: '選択肢' })).getAllByRole('button');
  const answer = () => screen.getByText(/^条件 \d$/).textContent!.replace('条件', '設計');
  const buttons = choices();
  const correct = buttons.find((b) => b.textContent!.includes(answer()))!;
  const wrong = buttons.find((b) => b !== correct)!;
  expect(within(correct).queryByText('正解')).toBeNull();
  expect(fireEvent.keyDown(window, { key: '1', isComposing: true })).toBe(true);
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(wrong);
  expect(screen.getByRole('status')).toHaveTextContent(`不正解（正解は ${'ABCD'[buttons.indexOf(correct)]}）`);
  expect(within(correct).getByText('正解')).toHaveClass('badge', 'ok');
  expect(within(wrong).getByText('あなたの答え')).toHaveClass('badge', 'ng');
  await user.click(screen.getByRole('button', { name: '次へ' }));
  const right = choices().find((b) => b.textContent!.includes(answer()))!;
  await user.click(right);
  expect(within(screen.getByRole('status')).getByText('正解')).toBeVisible();
  expect(within(right).getByText('正解')).toHaveClass('badge', 'ok');
  expect(screen.queryByText('あなたの答え')).toBeNull();
});

describe('次にやること', () => {
  beforeEach(() => {
    const course: Course = { stages: [{ id: 0, title: '土台', goal: '復習', units: [{
      id: 'u00', title: '振り返り', stage: 0, practiceIds: [], items: [
        { kind: 'doc', ref: 'cheatsheet-iam' }, { kind: 'doc', ref: 'guide-exam' }, { kind: 'analysis' }, { kind: 'drill' },
      ],
    }] }] };
    useFakeContent(makeContentFiles([], { course }));
  });

  it.each(['/', '/course'])('%s で早見表・ガイド・弱点分析を順に済みにでき、見出しにフォーカスが戻る', async (path) => {
    const user = userEvent.setup();
    renderApp(path);
    const card = within(await screen.findByRole('region', { name: '次にやること' }));
    for (const name of ['早見表を読む', 'ガイドを読む', '弱点分析へ']) {
      await card.findByRole('link', { name });
      await user.click(card.getByRole('button', { name: '済みにする' }));
    }
    expect(await card.findByRole('link', { name: '判断軸ドリルへ' })).toBeVisible();
    expect(card.getByRole('heading')).toHaveFocus();
    expect(card.queryByRole('button', { name: '済みにする' })).toBeNull();
    expect(await db.events.orderBy('at').toArray()).toMatchObject(
      ['doc:cheatsheet-iam', 'doc:guide-exam', 'analysis'].map((itemKey) => ({ type: 'course-check', unitId: 'u00', itemKey, done: true })),
    );
  });

  it('記録に失敗したら同じ項目のままやり直せる', async () => {
    const user = userEvent.setup();
    renderApp('/course');
    const card = within(await screen.findByRole('region', { name: '次にやること' }));
    const done = card.getByRole('button', { name: '済みにする' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db.events, 'bulkAdd').mockRejectedValueOnce(new Error('保存失敗'));
    await user.click(done);
    expect(await card.findByRole('alert')).toHaveTextContent('進み具合を記録できませんでした。もう一度お試しください。');
    expect(card.getByRole('link', { name: '早見表を読む' })).toBeVisible();
    await user.click(done);
    expect(await card.findByRole('link', { name: 'ガイドを読む' })).toBeVisible();
    expect(card.queryByRole('alert')).toBeNull();
  });
});

it.each(['lab', 'pattern'])('%s の確認問題を解いて、結果から元の教材に戻れる', async (kind) => {
  const user = userEvent.setup();
  const question = makeQuestion({ id: 'saa-1.1-t-001' });
  const id = `${kind}-storage`;
  const title = '保存先を選ぶ';
  useFakeContent(makeContentFiles([question], {
    [`${kind}-index`]: [{ id, title, unit: 'u01', estimatedMinutes: 10, services: [], taskStatements: ['1.1'], qualifiers: ['cost'], questionIds: [question.id] }],
    [`${kind}:${id}`]: { id, body: `\`${question.id}\` を確認します。` },
  }));
  const path = `/${kind}s/${id}`;
  renderApp(path);
  const start = kind === 'lab' ? `${question.id} を解く` : '確認問題を解く（1 問）';
  await user.click(await screen.findByRole('button', { name: start }));
  await user.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
  await user.click(screen.getByRole('radio', { name: '勘' }));
  await user.click(screen.getByRole('button', { name: '回答する' }));
  await user.click(await screen.findByRole('button', { name: '結果を見る' }));
  const back = await screen.findByRole('link', { name: '戻る' });
  expect(back).toHaveAttribute('href', path);
  await user.click(back);
  expect(await screen.findByRole('heading', { name: title })).toBeVisible();
});

it('構成図は修飾キー付き・変換中・処理済みの矢印を横取りせず、Shift では段階を移れる', () => {
  const scene: DiagramScene = {
    id: 'dg-test', type: 'architecture', title: '構成図', alt: '通信の流れ', status: 'verified',
    width: 200, height: 100, boxes: [], nodes: [], edges: [],
    steps: [{ text: '通信を始めます。', focus: [], edges: [], reveal: [], marks: [], badgeAt: null }],
  };
  render(<Diagram scene={scene} />);
  const next = screen.getByRole('button', { name: '次へ' });
  fireEvent.click(next);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
    expect(fireEvent.keyDown(next, { key: 'ArrowLeft', [modifier]: true })).toBe(true);
    expect(screen.getByText('1 / 1')).toBeVisible();
  }
  const handled = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
  handled.preventDefault();
  fireEvent(next, handled);
  expect(screen.getByText('1 / 1')).toBeVisible();
  fireEvent.keyDown(next, { key: 'ArrowLeft', shiftKey: true });
  expect(screen.getByText('0 / 1')).toBeVisible();
  expect(fireEvent.keyDown(next, { key: 'ArrowRight', altKey: true })).toBe(true);
  expect(screen.getByText('0 / 1')).toBeVisible();
});

it('CIDR の使用中のアドレスを空にしたら結果を消し、0 を入力すると計算する', async () => {
  const user = userEvent.setup();
  render(<CidrExplore />);
  await user.click(screen.getByRole('checkbox', { name: 'ALB の条件を確かめる' }));
  const input = screen.getByRole('spinbutton', { name: '使用中のアドレス' });
  const message = '使用中のアドレスの数を入れてください。';
  await user.clear(input);
  expect(screen.getByText(message)).toHaveClass('cidr-error');
  expect(screen.queryByText(/条件を満たす/)).toBeNull();
  await user.type(input, '0');
  expect(screen.queryByText(message)).toBeNull();
  expect(screen.getByText('このサブネットは条件を満たす')).toBeVisible();
});

// 画面の操作で学習記録を失わない・重ねないこと
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { db } from '../db/db';
import { forgetDeviceId } from '../db/repo';
import type { FlashcardDeck } from '../content/types';
import { makeBackup } from '../domain/backup';
import type { AppEvent } from '../domain/events';
import type { MockSession, PracticeSession } from '../domain/session';
import { deriveSettings } from '../domain/settings';
import { event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const questions = [1, 2, 3, 4, 5].map((i) =>
  makeQuestion({ id: `saa-1.1-t-00${i}`, qualifier: 'cost', keyPoints: [`条件 ${i} → 設計 ${i}`] }),
);
const basics = makeQuestion({ id: 'saa-basics-t-001', pool: 'basics', domain: 0, taskStatement: 'basics', knowledgeRefs: ['basics-K1'], keyPoints: [] });
const flashcards: FlashcardDeck[] = [
  {
    deck: 'd', title: 'デッキ', createdBy: 't',
    cards: ['1', '2'].map((n) => ({ id: `fc-t-00${n}`, front: `表 ${n}`, back: `裏 ${n}`, taskStatements: [], services: [], tags: [], status: 'verified' as const })),
  },
];
const ofType = async (type: AppEvent['type']) => (await db.events.toArray()).filter((e) => e.type === type);
const now = Date.now();
const practice = (over: Partial<PracticeSession> = {}): PracticeSession => ({
  id: 'p1', kind: 'practice', mode: 'practice', title: '演習', questionIds: questions.slice(0, 3).map((q) => q.id), index: 0, results: {}, createdAt: now, updatedAt: now, ...over,
});
const mock = (over: Partial<MockSession> = {}): MockSession => ({
  id: 'm1', kind: 'mock', mockKind: 'random', title: 'ミニ模試', questionIds: questions.map((q) => q.id), index: 0,
  answers: { [questions[0]!.id]: ['a'] }, confidence: {}, flags: {}, timeSpent: {}, startedAt: now, timeLimitMs: 600_000, createdAt: now, updatedAt: now, ...over,
});

beforeEach(async () => {
  await resetDb();
  useFakeContent(makeContentFiles([...questions, basics], { flashcards }));
});

describe('判断軸ドリル', () => {
  it('「もう一度」で解いた回も、1 回ずつ記録する', async () => {
    const user = userEvent.setup();
    renderApp('/drill');
    await user.click(await screen.findByRole('button', { name: '5 問で始める' }));
    for (let round = 1; round <= 2; round++) {
      for (let i = 0; i < 5; i++) {
        await screen.findByText(`${i + 1} / 5 問`);
        await user.keyboard('1');
        await user.click(screen.getByRole('button', { name: i === 4 ? '結果を見る' : '次へ' }));
      }
      await screen.findByRole('heading', { name: '判断軸ドリルの結果' });
      await waitFor(async () => expect(await ofType('drill')).toHaveLength(round));
      if (round === 1) await user.click(screen.getByRole('button', { name: 'もう一度' }));
    }
    const runs = (await ofType('drill')).map((e) => e.type === 'drill' && e.sessionId);
    expect(new Set(runs).size).toBe(2);
  });
});

describe('設定の入力欄', () => {
  const goal = () => screen.getByLabelText(/1日の目標/);
  const cards = () => screen.getByLabelText(/1日あたりの新しいカード/);
  const importSettings = async (user: ReturnType<typeof userEvent.setup>, values: Record<string, unknown>) => {
    const events = Object.entries(values).map(([key, value]) => event('setting', { key, value }));
    await user.upload(screen.getByLabelText('読み込むファイル'), new File([JSON.stringify(makeBackup(events, 'other', now))], 'b.json'));
    await screen.findByText(/件の記録を追加しました/);
  };

  it('バックアップを読み込むと欄も変わり、触れて離れても値を書き換えない', async () => {
    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByLabelText('試験日');
    await importSettings(user, { dailyGoal: 35, newCardsPerDay: 70 });
    await waitFor(() => expect(goal()).toHaveValue(35));
    expect(cards()).toHaveValue(70);
    await user.click(goal());
    await user.click(cards());
    await user.tab();
    expect(deriveSettings(await db.events.toArray())).toMatchObject({ dailyGoal: 35, newCardsPerDay: 70 });
    expect(await db.events.count()).toBe(2);
  });

  it('入力の途中で別の値が届いても、打っている文字を消さない', async () => {
    const user = userEvent.setup();
    renderApp('/settings');
    await screen.findByLabelText('試験日');
    await user.type(goal(), '4');
    await db.events.bulkAdd([event('setting', { key: 'dailyGoal', value: 35 }), event('setting', { key: 'newCardsPerDay', value: 70 })]);
    await waitFor(() => expect(cards()).toHaveValue(70));
    await user.type(goal(), '5');
    expect(goal()).toHaveValue(45);
    await user.tab();
    await waitFor(async () => expect(deriveSettings(await db.events.toArray()).dailyGoal).toBe(45));
    // 範囲の外の値は、いまの設定に戻す
    await user.clear(goal());
    await user.type(goal(), '999');
    await user.tab();
    expect(goal()).toHaveValue(45);
  });
});

describe('形の欠けた記録', () => {
  it('評価の欠けたカードと、問題の一覧の欠けた模試があっても画面が開き、記録そのものは残す', async () => {
    await db.events.bulkAdd([
      event('flashcard', { cardId: 'fc-t-001' }),
      event('mock-result', { sessionId: 'm9', kind: 'random', answered: 1, correct: 1, total: 5, startedAt: 1, elapsedMs: 1, timeLimitMs: 1 }),
    ]);
    for (const [path, heading] of [['/', /ホーム|合格準備度/], ['/flashcards', 'フラッシュカード'], ['/mock/result/m9', /./]] as const) {
      const view = renderApp(path);
      expect((await screen.findAllByRole('heading', { name: heading })).length).toBeGreaterThan(0);
      expect(screen.queryByText('表示中に問題が起きました。')).not.toBeInTheDocument();
      view.unmount();
    }
    expect(await db.events.count()).toBe(2);
    // 書き出しに入る記録なので、件数と書き出しの案内には数える
    const home = renderApp('/');
    expect(await screen.findByText(/学習記録はこの端末のブラウザにだけ/)).toBeInTheDocument();
    home.unmount();
    renderApp('/settings');
    expect(await screen.findByText(/学習記録（2 件）/)).toBeInTheDocument();
  });
});

describe('保存の失敗', () => {
  const full = () => new DOMException('full', 'QuotaExceededError');

  it('カードの評価に失敗したら理由を出し、もう一度押せる', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards');
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    vi.spyOn(db.events, 'bulkAdd').mockRejectedValueOnce(full());
    await user.click(screen.getByRole('button', { name: /普通/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('記録できませんでした');
    await user.click(screen.getByRole('button', { name: /普通/ }));
    expect(await screen.findByText('表 2')).toBeInTheDocument();
    expect(await ofType('flashcard')).toHaveLength(1);
  });

  it('端末の番号を作るところで失敗しても、次は保存できる', async () => {
    const user = userEvent.setup();
    forgetDeviceId();
    renderApp('/flashcards');
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    vi.spyOn(db.meta, 'put').mockRejectedValueOnce(full());
    await user.click(screen.getByRole('button', { name: /普通/ }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: /普通/ }));
    expect(await screen.findByText('表 2')).toBeInTheDocument();
  });

  it.each([
    ['/practice', /問を解く/],
    ['/basics', /確認問題|問を解く|解く/],
    ['/review', /問を復習する/],
    ['/mock', /問で始める/],
  ])('%s の開始に失敗したら理由を出し、もう一度押せる', async (path, name) => {
    await db.events.add(event('answer', { questionId: questions[0]!.id, selected: ['b'], correct: false, confidence: 'guess', mode: 'practice', sessionId: 's', durationMs: 1 }, now - 86_400_000 * 3));
    const user = userEvent.setup();
    renderApp(path);
    const put = vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(full());
    await user.click((await screen.findAllByRole('button', { name }))[0]!);
    expect(await screen.findByRole('alert')).toHaveTextContent('始められませんでした');
    const button = screen.getAllByRole('button', { name })[0]!;
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    await waitFor(async () => expect(await db.sessions.count()).toBe(1));
  });

  it('模試の提出に失敗したら理由を出し、記録を半端に残さず、もう一度提出できる', async () => {
    await db.sessions.put(mock());
    const user = userEvent.setup();
    renderApp('/mock/session/m1');
    await user.click(await screen.findByRole('button', { name: '見直し・提出' }));
    await user.click(screen.getByRole('button', { name: '提出する' }));
    await screen.findByText('提出を確定する');
    const put = db.sessions.put.bind(db.sessions);
    let failed = false;
    vi.spyOn(db.sessions, 'put').mockImplementation(((s: MockSession) => {
      if (s.finishedAt === undefined || failed) return put(s);
      failed = true;
      return Promise.reject(full());
    }) as typeof db.sessions.put);
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('提出できませんでした');
    expect(await db.events.count()).toBe(0);
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));
    expect(await screen.findByRole('heading', { name: /の結果/ })).toBeInTheDocument();
    expect(await ofType('mock-result')).toHaveLength(1);
  });

  it('時間切れの提出に失敗しているあいだは回答を変えられず、次の提出で計った時間も残る', async () => {
    const put = db.sessions.put.bind(db.sessions);
    let broken = true;
    vi.spyOn(db.sessions, 'put').mockImplementation(((s: MockSession) =>
      s.finishedAt !== undefined && broken ? Promise.reject(full()) : put(s)) as typeof db.sessions.put);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await db.sessions.put(mock({ startedAt: Date.now() - 600_000 + 3000 }));
    renderApp('/mock/session/m1');
    const other = await screen.findByRole('radio', { name: /誤りの選択肢1/ });
    expect(await screen.findByRole('alert')).toHaveTextContent('提出できませんでした');
    fireEvent.click(other);
    await new Promise((done) => setTimeout(done, 100));
    expect(await db.sessions.get('m1')).toMatchObject({ answers: { [questions[0]!.id]: ['a'] } });
    broken = false;
    expect(await screen.findByRole('heading', { name: /の結果/ })).toBeInTheDocument();
    const [saved] = await ofType('answer');
    expect(saved).toMatchObject({ selected: ['a'], correct: true });
    expect(saved!.type === 'answer' && saved!.durationMs).toBeGreaterThan(200);
    // 保存できるまで待った時間は、問題の時間に入れない
    expect(saved!.type === 'answer' && saved!.durationMs).toBeLessThanOrEqual(3000);
  });

  it('締切の直前に選んだ回答は、保存が締切のあとになっても残す', async () => {
    await db.sessions.put(mock({ answers: {}, startedAt: Date.now() - 60_000 }));
    renderApp('/mock/session/m1');
    const choice = await screen.findByRole('radio', { name: /正しい選択肢/ });
    const clicked = Date.now();
    const get = db.sessions.get.bind(db.sessions);
    const clock = vi.spyOn(Date, 'now');
    vi.spyOn(db.sessions, 'get').mockImplementation(((id: string) => {
      clock.mockReturnValue(clicked + 600_000); // 保存を待つあいだに締切を過ぎた
      return get(id);
    }) as typeof db.sessions.get);
    fireEvent.click(choice);
    await waitFor(async () => expect((await db.sessions.toArray())[0]).toMatchObject({ answers: { [questions[0]!.id]: ['a'] } }));
  });

  it('演習の回答に失敗したら理由を出し、もう一度回答できる', async () => {
    await db.sessions.put(practice());
    const user = userEvent.setup();
    renderApp('/session/p1');
    await user.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
    await user.click(screen.getByRole('radio', { name: '確信' }));
    vi.spyOn(db.events, 'bulkAdd').mockRejectedValueOnce(full());
    await user.click(screen.getByRole('button', { name: '回答する' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('記録できませんでした');
    await user.click(screen.getByRole('button', { name: '回答する' }));
    expect(await screen.findByText('正解', { selector: '.result-banner span' })).toBeInTheDocument();
    expect(await ofType('answer')).toHaveLength(1);
  });
});

it('回答したあと、同じ問題の別の演習へ直接移っても回答できる', async () => {
  await db.sessions.bulkPut([practice(), practice({ id: 'p2' })]);
  window.location.hash = '#/session/p1';
  render(<App />);
  for (const id of ['p1', 'p2']) {
    window.location.hash = `#/session/${id}`;
    fireEvent.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
    fireEvent.click(screen.getByRole('radio', { name: '確信' }));
    fireEvent.click(screen.getByRole('button', { name: '回答する' }));
    await screen.findByText('正解', { selector: '.result-banner span' });
  }
  expect(await ofType('answer')).toHaveLength(2);
  window.location.hash = '';
});

describe('同じセッションを 2 つの画面で開く', () => {
  const both = (path: string) => [renderApp(path), renderApp(path)].map((v) => within(v.container));

  it('模試を同時に提出しても、結果と回答は 1 回分だけ残る', async () => {
    await db.sessions.put(mock());
    const views = both('/mock/session/m1');
    for (const v of views) {
      fireEvent.click(await v.findByRole('button', { name: '見直し・提出' }));
      fireEvent.click(await v.findByRole('button', { name: '提出する' }));
    }
    const buttons = await Promise.all(views.map((v) => v.findByRole('button', { name: '提出を確定する' })));
    buttons.forEach((b) => fireEvent.click(b));
    for (const v of views) expect(await v.findByRole('heading', { name: /の結果/ })).toBeInTheDocument();
    expect(await ofType('mock-result')).toHaveLength(1);
    expect(await ofType('answer')).toHaveLength(1);
  });

  it('演習を同時に回答しても 1 回分だけ残り、同時に次へ進んでも 1 問だけ進む', async () => {
    await db.sessions.put(practice());
    const views = both('/session/p1');
    for (const v of views) {
      fireEvent.click(await v.findByRole('radio', { name: /正しい選択肢/ }));
      fireEvent.click(v.getByRole('radio', { name: '確信' }));
    }
    views.map((v) => v.getByRole('button', { name: '回答する' })).forEach((b) => fireEvent.click(b));
    const next = await Promise.all(views.map((v) => v.findByRole('button', { name: '次の問題へ' })));
    const [saved] = await ofType('answer');
    expect(await ofType('answer')).toHaveLength(1);
    expect((await db.sessions.get('p1')) as PracticeSession).toMatchObject({ results: { [questions[0]!.id]: { answerEventId: saved!.eventId } } });
    next.forEach((b) => fireEvent.click(b));
    for (const v of views) expect(await v.findByText('2 / 3 問')).toBeInTheDocument();
    expect(await db.sessions.get('p1')).toMatchObject({ index: 1 });
  });
});

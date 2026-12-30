import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router';
import { AppRoutes } from '../App';
import { db } from '../db/db';
import type { MockSession } from '../domain/session';
import * as sessions from '../state/sessions';
import { StudyProvider } from '../state/study';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const multiple = makeQuestion({ id: 'saa-1.1-t-001', type: 'multiple', selectCount: 2 });
const single = makeQuestion({ id: 'saa-1.1-t-002' });
const removed = 'saa-1.1-t-099';
const ids = [multiple.id, single.id, removed];

function mock(over: Partial<MockSession> = {}): MockSession {
  const now = Date.now();
  return {
    id: 'mini', kind: 'mock', mockKind: 'random', title: 'ミニ模試', questionIds: ids, index: 0,
    answers: {}, confidence: {}, flags: {}, timeSpent: {},
    startedAt: now, timeLimitMs: 600_000, createdAt: now, updatedAt: now, ...over,
  };
}

beforeEach(async () => {
  await resetDb();
  sessionStorage.clear();
  useFakeContent(makeContentFiles([multiple, single]));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('保留模試の再開', () => {
  const fixed = [20, 17, 15, 13].flatMap((n, d) =>
    Array.from({ length: n }, (_, i) => makeQuestion({
      id: `saa-${d + 1}.1-ma-${String(i + 1).padStart(3, '0')}`, pool: 'mockA', status: 'verified',
    })),
  );
  const fixedIds = fixed.map((q) => q.id);
  const fixedSection = () => within(screen.getByRole('region', { name: /保留模試/ }));
  const pending = () => {
    const now = Date.now();
    return [
      mock({ id: 'new', mockKind: 'mockA', questionIds: fixedIds, updatedAt: now + 1 }),
      mock({ id: 'old', mockKind: 'mockA', questionIds: fixedIds, startedAt: now - 1000, index: 2 }),
    ];
  };

  beforeEach(async () => {
    useFakeContent(makeContentFiles([single, ...fixed]));
    await db.events.add(event('setting', { key: 'unlockMockA', value: true }));
  });

  it('一覧を読むまでは解けず、同じ種類のうち最初に始めた回へ再開リンクを出す', async () => {
    let release!: () => void;
    const loading = new Promise<void>((resolve) => { release = resolve; });
    const active = sessions.activeSessions;
    vi.spyOn(sessions, 'activeSessions').mockImplementation(async () => { await loading; return active(); });
    await db.sessions.bulkPut([...pending(), mock({ startedAt: Date.now() - 2000 })]);
    renderApp('/mock');
    await screen.findByRole('region', { name: /保留模試/ });
    expect(fixedSection().getByRole('button', { name: '解く' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '1 問で始める' })).toBeEnabled();
    release();
    const resume = await fixedSection().findByRole('link', { name: '保留模試 Aを再開' });
    expect(resume).toHaveAttribute('href', '/mock/session/old');
    expect(resume).toHaveClass('btn', 'small', 'primary');
    expect(fixedSection().queryByRole('button', { name: /解く/ })).toBeNull();
  });

  it('初回の結果があれば、途中の回があっても「もう一度解く」を出す', async () => {
    await db.events.add(event('mock-result', {
      sessionId: 'previous', kind: 'mockA', questionIds: fixedIds, answered: 1, correct: 1, total: 65,
      startedAt: 1, elapsedMs: 1000, timeLimitMs: 7_800_000,
    }));
    await db.sessions.bulkPut(pending());
    renderApp('/mock');
    await screen.findByText('途中の模擬試験があります。');
    await waitFor(() => expect(fixedSection().getByRole('button', { name: 'もう一度解く' })).toBeEnabled());
    expect(fixedSection().queryByRole('link', { name: '保留模試 Aを再開' })).toBeNull();
  });

  it('一覧に反映される前に「始める」を押しても、保存済みの最も古い回に移る', async () => {
    renderApp('/mock');
    const start = await screen.findByRole('button', { name: '解く' });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    const confirm = screen.getByRole('button', { name: '始める' });
    await act(async () => {
      const saving = db.sessions.bulkPut(pending());
      fireEvent.click(confirm);
      await saving;
    });
    await screen.findByRole('timer');
    expect(await db.sessions.count()).toBe(2);
    expect(screen.getByText('問 3 / 65')).toBeVisible();
  });

  it('2画面で同時に始めても保留模試を1回だけ作る', async () => {
    const tabs = [renderApp('/mock'), renderApp('/mock')].map((view) => within(view.container));
    for (const tab of tabs) {
      const start = await tab.findByRole('button', { name: '解く' });
      await waitFor(() => expect(start).toBeEnabled());
      fireEvent.click(start);
    }
    const buttons = tabs.map((tab) => tab.getByRole('button', { name: '始める' }));
    act(() => {
      for (const button of buttons) fireEvent.click(button);
    });
    for (const tab of tabs) await tab.findByRole('timer');
    expect(await db.sessions.count()).toBe(1);
  });
});

describe('模試の回答とフォーカス', () => {
  beforeEach(async () => {
    await db.sessions.put(mock());
    renderApp('/mock/session/mini');
    await screen.findByText('問 1 / 3');
  });

  it('保存を待たずに続けて選んだ2つの回答を残す', async () => {
    const [first, second] = screen.getAllByRole<HTMLInputElement>('checkbox');
    act(() => {
      fireEvent.click(first);
      fireEvent.click(second);
    });
    await waitFor(() => expect(second).toBeChecked());
    expect(first).toBeChecked();
    expect(await db.sessions.get('mini')).toMatchObject({ answers: { [multiple.id]: [first.value, second.value] } });
  });

  it('フラグを続けて2回押すと元に戻る', async () => {
    const flag = screen.getByRole('button', { name: /見直しフラグを付ける/ });
    act(() => {
      fireEvent.click(flag);
      fireEvent.click(flag);
    });
    await waitFor(async () => expect(await db.sessions.get('mini')).toMatchObject({ flags: { [multiple.id]: false } }));
  });

  it('問題を開くたびに問題全体へ移し、選択やタイマーの更新では移さない', async () => {
    const user = userEvent.setup();
    const first = screen.getByText('問 1 / 3').closest('[tabindex="-1"]')!;
    expect(first).toHaveFocus();
    const choice = screen.getAllByRole('checkbox')[0];
    await user.click(choice);
    await waitFor(() => expect(choice).toBeChecked());
    const timer = screen.getByRole('timer');
    const time = timer.textContent;
    await waitFor(() => expect(timer.textContent).not.toBe(time));
    expect(choice).toHaveFocus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await user.click(screen.getByRole('button', { name: /次へ/ }));
    expect((await screen.findByText('問 2 / 3')).closest('[tabindex="-1"]')).toHaveFocus();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    await user.click(screen.getByRole('button', { name: /前へ/ }));
    expect((await screen.findByText('問 1 / 3')).closest('[tabindex="-1"]')).toHaveFocus();
    await user.click(screen.getByText(/問題一覧/));
    await user.click(screen.getByRole('listitem', { name: /問 3/ }));
    expect((await screen.findByText(/採点には含めません/)).closest('[tabindex="-1"]')).toHaveFocus();
  });

  it('見直しの見出し、確認の枠、キャンセル後の提出ボタン、戻った問題へ順に移す', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '見直し・提出' }));
    expect(screen.getByRole('heading', { name: '見直し' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '提出する' }));
    expect(screen.getByRole('alertdialog')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(screen.getByRole('button', { name: '提出する' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '問題に戻る' }));
    expect(screen.getByText('問 1 / 3').closest('[tabindex="-1"]')).toHaveFocus();
  });
});

describe('結果のフラグと表示位置', () => {
  beforeEach(async () => {
    await db.events.bulkAdd([
      { ...answer(single.id, true, { sessionId: 'mini', mode: 'mock' }), flagged: true },
      event('mock-result', {
        sessionId: 'mini', kind: 'random', questionIds: ids, answered: 1, correct: 1, total: 3,
        startedAt: 1, elapsedMs: 60_000, timeLimitMs: 600_000,
      }),
    ]);
  });

  it('未回答でもフラグを数え、採点後に教材から外れた問題にも印を出す', async () => {
    await db.sessions.put(mock({ finishedAt: Date.now(), flags: { [removed]: true } }));
    renderApp('/mock/result/mini');
    await screen.findByRole('heading', { name: '全問の解説' });
    fireEvent.click(screen.getByRole('radio', { name: 'フラグ（2）' }));
    expect(screen.getAllByLabelText('見直しフラグ')).toHaveLength(2);
    expect(screen.getByText(/現在のコンテンツにありません/)).toHaveTextContent(/未回答.*問 3.*⚑/);
    expect(screen.getAllByText('未回答')).toHaveLength(1);
  });

  it.each(['ない', '読めない'])('端末のセッションが%sときも回答の印を使い、結果の見出しに移す', async (state) => {
    if (state === '読めない') vi.spyOn(db.sessions, 'get').mockRejectedValueOnce(new Error('読み込み失敗'));
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    renderApp('/mock/result/mini');
    expect(await screen.findByRole('heading', { level: 1, name: 'ランダム模試の結果' })).toHaveFocus();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    fireEvent.click(screen.getByRole('radio', { name: 'フラグ（1）' }));
    expect(screen.getByLabelText('見直しフラグ')).toBeVisible();
  });

  it('戻ると未回答のフラグの解説を開いてから位置を復元し、見出しに移さない', async () => {
    await db.sessions.put(mock({ finishedAt: Date.now(), flags: { [multiple.id]: true } }));
    function Back() {
      const navigate = useNavigate();
      return <button onClick={() => navigate(-1)}>戻る</button>;
    }
    const user = userEvent.setup();
    render(<StudyProvider><MemoryRouter initialEntries={['/mock/result/mini']}><AppRoutes /><Back /></MemoryRouter></StudyProvider>);
    await screen.findByRole('heading', { name: '全問の解説' });
    await user.click(screen.getByRole('radio', { name: 'フラグ（2）' }));
    const detail = () => document.querySelector<HTMLDetailsElement>(`details[data-question="${multiple.id}"]`)!;
    await user.click(detail().querySelector('summary')!);
    vi.stubGlobal('scrollY', 640);
    await user.click(screen.getByRole('link', { name: '模擬試験へ戻る' }));
    await screen.findByRole('heading', { name: '模擬試験' });
    vi.stubGlobal('scrollY', 0);
    const scroll = vi.spyOn(window, 'scrollTo');
    await user.click(screen.getByRole('button', { name: '戻る' }));
    expect(await screen.findByRole('radio', { name: 'フラグ（2）' })).toBeChecked();
    expect(detail().open).toBe(true);
    expect(scroll).toHaveBeenLastCalledWith(0, 640);
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveFocus();
  });
});

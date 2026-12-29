import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter } from 'react-router';
import { AppRoutes } from '../App';
import { clearContentCache, setContentFetcher } from '../content/loader';
import { db } from '../db/db';
import type { MockSession } from '../domain/session';
import { StudyProvider } from '../state/study';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb } from '../test/render';

const lesson = {
  id: 'lesson-1.1-iam', title: '権限の基本', domain: 1, taskStatement: '1.1', order: 1,
  knowledgeRefs: ['1.1-K1'], services: [], estimatedMinutes: 5, questionIds: [], checkIds: [], status: 'verified',
};
const questions = [2, 2, 3, 2].map((selectCount, i) => {
  const q = makeQuestion({ id: `saa-1.1-t-00${i + 1}`, type: 'multiple', selectCount, lessonRefs: [lesson.id] });
  return { ...q, options: q.options.map((o, j) => ({ ...o, text: `候補 ${o.id}`, correct: j < selectCount })) };
});
const ids = questions.map((q) => q.id);
const files = makeContentFiles(questions, {
  lessons: [lesson], [`lesson:${lesson.id}`]: { id: lesson.id, body: 'レッスンの本文' },
});
/** レッスンの本文の読み込みを待たせるときに入れる */
let lessonWait: Promise<void> | undefined;

beforeEach(async () => {
  await resetDb();
  lessonWait = undefined;
  setContentFetcher(async (path) => {
    if (path.startsWith('lesson:')) await lessonWait;
    return structuredClone(files[path]);
  });
});

describe('模試の複数選択', () => {
  beforeEach(async () => {
    const now = Date.now();
    const removed = 'saa-1.1-t-099';
    const session: MockSession = {
      id: 'mini', kind: 'mock', mockKind: 'random', title: 'ミニ模試', questionIds: [...ids, removed], index: 0,
      answers: { [ids[0]]: ['a'], [ids[1]]: ['a', 'b', 'c'], [ids[2]]: ['a', 'b', 'c'], [ids[3]]: [], [removed]: ['a'] },
      confidence: {}, flags: { [ids[1]]: true }, timeSpent: {},
      startedAt: now, timeLimitMs: 600_000, createdAt: now, updatedAt: now,
    };
    await db.sessions.put(session);
  });

  it('選択数の過不足を提出確認で案内し、見直しの一覧から直せる', async () => {
    const user = userEvent.setup();
    renderApp('/mock/session/mini');
    const review = async () => user.click(await screen.findByRole('button', { name: '見直し・提出' }));
    const submit = () => user.click(screen.getByRole('button', { name: '提出する' }));
    await review();
    expect(screen.getByText('回答済み 3 / 4 問 ・ 未回答 1 問 ・ フラグ 1 問')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /問 1（回答済み.*あと1つ/ })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /問 2（回答済み.*1つ多い/ })).toHaveAccessibleName(/フラグあり/);
    expect(screen.getByRole('listitem', { name: '問 3（回答済み）' })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: '問 4（未回答）' })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: '問 5（採点に含めない）' })).toBeInTheDocument();
    const reviewSection = () => within(screen.getByRole('region', { name: '見直し' }));
    expect(reviewSection().getByRole('button', { name: /問 1.*あと1つ/ })).toBeInTheDocument();
    await user.click(reviewSection().getByRole('button', { name: /問 2.*1つ多い/ }));
    expect(await screen.findByText('問 2 / 5')).toBeInTheDocument();
    await review();
    await submit();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(/選んだ数が合わない 2 問.*不正解/);
    expect(dialog).toHaveTextContent('未回答が 1 問');
    expect(within(dialog).queryByRole('button', { name: /問 2.*1つ多い/ })).not.toBeInTheDocument();
    expect(reviewSection().getByRole('button', { name: /問 2.*1つ多い/ })).toBeVisible();
    await user.click(reviewSection().getByRole('button', { name: /問 1.*あと1つ/ }));
    expect(await screen.findByText('問 1 / 5')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /候補 b/ }));
    await screen.findByRole('checkbox', { name: /候補 b/, checked: true });
    await review();
    expect(screen.getByRole('listitem', { name: '問 1（回答済み）' })).toBeInTheDocument();
    await submit();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('選んだ数が合わない 1 問');

    // 再び不足にして、過不足がある両方の問題をそのまま提出する。
    await user.click(screen.getByRole('listitem', { name: '問 1（回答済み）' }));
    await user.click(await screen.findByRole('checkbox', { name: /候補 b/, checked: true }));
    await screen.findByRole('checkbox', { name: /候補 b/, checked: false });
    await review();
    await submit();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('選んだ数が合わない 2 問');
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));
    expect(await screen.findByText('正答率（1 / 4 問）')).toBeInTheDocument();
    const answers = (await db.events.toArray()).filter((e) => e.type === 'answer');
    expect(answers.sort((a, b) => a.questionId.localeCompare(b.questionId))).toMatchObject([
      { questionId: ids[0], correct: false }, { questionId: ids[1], correct: false }, { questionId: ids[2], correct: true },
    ]);
  });

  it('全部外すとホームでも未回答になる', async () => {
    const user = userEvent.setup();
    renderApp('/mock/session/mini');
    const checked = await screen.findByRole('checkbox', { checked: true });
    await user.click(checked);
    await waitFor(() => expect(checked).not.toBeChecked());
    await user.click(screen.getByRole('link', { name: 'SAA Dojo' }));
    const resume = await screen.findByRole('region', { name: '続きから再開' });
    expect(resume).toHaveTextContent('ミニ模試（2 / 4 問）');
    await user.click(within(resume).getByRole('link', { name: '再開' }));
    await user.click(await screen.findByRole('button', { name: '見直し・提出' }));
    expect(screen.getByText(/回答済み 2 \/ 4 問 ・ 未回答 2 問/)).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: '問 1（未回答）' })).toBeInTheDocument();
  });
});

describe('模試の結果の履歴', () => {
  // 同じ画面を再び開いたときも、use() が待つ教材の読み込みを act の中で完了させる。
  const followLink = (link: HTMLElement) => act(async () => { link.click(); });
  const go = (delta: number) => act(async () => {
    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    window.history.go(delta);
    await popped;
  });
  const goBack = () => go(-1);

  beforeEach(async () => {
    for (const sessionId of ['first', 'second']) {
      await db.events.bulkAdd([
        ...ids.slice(0, 3).map((id, i) => answer(id, i === 2, { sessionId, mode: 'mock', selected: i === 2 ? ['a', 'b', 'c'] : ['a'] })),
        event('mock-result', {
          sessionId, kind: 'random', questionIds: ids, answered: 3, correct: 1, total: 4,
          startedAt: 1_700_000_000_000, elapsedMs: 90_000, timeLimitMs: 480_000,
        }),
      ]);
    }
    // HashRouter でブラウザーの「戻る」を使う。
    sessionStorage.clear();
    window.history.replaceState(null, '', '#/mock/result/first');
    render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
    await screen.findByRole('region', { name: '全問の解説' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('レッスンから戻ると絞り込みと解説を復元してから元の位置に戻る', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: '不正解（2）' }));
    const summaries = document.querySelectorAll('details.card summary');
    expect(summaries).toHaveLength(2);
    for (const summary of summaries) await user.click(summary);
    vi.stubGlobal('scrollY', 1234);
    await followLink(within(summaries[1].closest('details')!).getByRole('link', { name: lesson.title }));
    await screen.findByRole('heading', { name: lesson.title });
    vi.stubGlobal('scrollY', 30);
    clearContentCache();
    const opened: number[] = [];
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      opened.push(document.querySelectorAll('details.card[open]').length);
    });
    await goBack();
    expect(await screen.findByRole('radio', { name: '不正解（2）' })).toBeChecked();
    expect(document.querySelectorAll('details.card[open]')).toHaveLength(2);
    await waitFor(() => expect(scroll).toHaveBeenLastCalledWith(0, 1234));
    expect(opened.at(-1)).toBe(2);

    // 1 問目だけを閉じて移動したら、2 問目だけが開く。
    await user.click(document.querySelector('details.card summary')!);
    vi.stubGlobal('scrollY', 678);
    const second = document.querySelectorAll<HTMLDetailsElement>('details.card')[1];
    await followLink(within(second).getByRole('link', { name: lesson.title }));
    await screen.findByRole('heading', { name: lesson.title });
    vi.stubGlobal('scrollY', 0);
    await goBack();
    await screen.findByRole('region', { name: '全問の解説' });
    const details = document.querySelectorAll<HTMLDetailsElement>('details.card');
    expect(Array.from(details, (d) => d.open)).toEqual([false, true]);
    expect(scroll).toHaveBeenLastCalledWith(0, 678);
  });

  it('「戻る」「進む」で往復しても元の位置に戻る', async () => {
    const user = userEvent.setup();
    await followLink(screen.getByRole('link', { name: '模擬試験へ戻る' }));
    await followLink((await screen.findAllByRole('link', { name: '結果と解説' }))[0]);
    await user.click(await screen.findByRole('radio', { name: '不正解（2）' }));
    vi.stubGlobal('scrollY', 650);
    // ブラウザーは、画面が替わる前に、移る先の縦の位置へ動かす。
    window.addEventListener('popstate', () => vi.stubGlobal('scrollY', 0), { once: true });
    await goBack();
    await screen.findAllByRole('link', { name: '結果と解説' });
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await go(1);
    expect(await screen.findByRole('radio', { name: '不正解（2）' })).toBeChecked();
    expect(scroll).toHaveBeenLastCalledWith(0, 650);
  });

  it('レッスンの読み込み中に戻って結果に残っても、次に離れるときの状態を残す', async () => {
    const user = userEvent.setup();
    lessonWait = new Promise(() => {});
    // 最初に開いた結果と、リンクから開いた結果
    for (const y of [321, 654]) {
      if (y === 654) await followLink((await screen.findAllByRole('link', { name: '結果と解説' }))[0]);
      await user.click((await screen.findByRole('region', { name: '全問の解説' })).querySelector('details.card summary')!);
      await followLink(within(document.querySelector<HTMLElement>('details.card')!).getByRole('link', { name: lesson.title }));
      expect(window.location.hash).toBe(`#/lessons/${lesson.id}`);
      await goBack();
      await user.click(screen.getByRole('radio', { name: '不正解（2）' }));
      vi.stubGlobal('scrollY', y);
      await followLink(screen.getByRole('link', { name: '模擬試験へ戻る' }));
      await screen.findAllByRole('link', { name: '結果と解説' });
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      await goBack();
      expect(await screen.findByRole('radio', { name: '不正解（2）' })).toBeChecked();
      expect(scroll).toHaveBeenLastCalledWith(0, y);
      await followLink(screen.getByRole('link', { name: '模擬試験へ戻る' }));
    }
  });

  it('同じ回も別の回も新しく開くと全問を閉じて先頭から表示する', async () => {
    const user = userEvent.setup();
    const scroll = vi.spyOn(window, 'scrollTo');
    for (const id of ['first', 'second']) {
      await user.click(screen.getByRole('radio', { name: '未回答（1）' }));
      await user.click(document.querySelector('details.card summary')!);
      vi.stubGlobal('scrollY', 500);
      await followLink(screen.getByRole('link', { name: '模擬試験へ戻る' }));
      const links = await screen.findAllByRole('link', { name: '結果と解説' });
      scroll.mockClear();
      await followLink(links.find((l) => l.getAttribute('href') === `#/mock/result/${id}`)!);
      expect(await screen.findByRole('radio', { name: 'すべて（4）' })).toBeChecked();
      expect(document.querySelector('details.card[open]')).toBeNull();
      expect(scroll).toHaveBeenLastCalledWith(0, 0);
    }
  });
});

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter, MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { setContentFetcher } from '../content/loader';
import { db } from '../db/db';
import { optionOrder } from '../domain/grading';
import type { PracticeSession } from '../domain/session';
import { StudyProvider } from '../state/study';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const q = makeQuestion({ id: 'saa-1.1-t-001' });
const other = makeQuestion({ id: 'saa-2.1-t-002', services: ['Amazon EC2'] });
const lesson = {
  id: 'lesson-1.1-iam', title: '権限の基本', domain: 1, taskStatement: '1.1', order: 1,
  knowledgeRefs: ['1.1-K1'], services: [], estimatedMinutes: 5, questionIds: [q.id], checkIds: [], status: 'verified',
};
const lessonPath = `/lessons/${lesson.id}`;
const files = makeContentFiles([q, other], {
  services: [{ id: 's3', name: 'Amazon S3', aliases: ['S3'], category: 'ストレージ', source: 'inScope' }],
  lessons: [lesson], [`lesson:${lesson.id}`]: { id: lesson.id, body: `権限の説明です。\n\n- \`${q.id}\`` },
});
const session: PracticeSession = {
  id: 's1', kind: 'practice', mode: 'practice', title: '演習', questionIds: [q.id], index: 0,
  results: {}, createdAt: 1, updatedAt: 1,
};

beforeEach(async () => {
  await resetDb();
  useFakeContent(files);
});

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

async function finish(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('radio', { name: /誤りの選択肢1/ }));
  await user.click(screen.getByRole('radio', { name: 'たぶん' }));
  await user.click(screen.getByRole('button', { name: '回答する' }));
  await user.click(await screen.findByRole('button', { name: '結果を見る' }));
  await screen.findByRole('heading', { name: '解いた問題' });
}

describe('演習の結果', () => {
  it('回答済みで教材にある行だけを開閉でき、解説からフラグと誤答理由を記録できる', async () => {
    const user = userEvent.setup();
    const result = { selected: ['b'], correct: false, confidence: 'maybe' as const, answerEventId: 'ev1', durationMs: 1000 };
    const removed = 'saa-1.1-t-003';
    const finished: PracticeSession = {
      ...session, questionIds: [q.id, other.id, removed], index: 3, finishedAt: 2,
      results: { [q.id]: result, [removed]: { ...result, correct: true, answerEventId: 'ev2' } },
    };
    await db.sessions.put(finished);
    renderApp('/session/s1');
    await screen.findByRole('heading', { name: '解いた問題' });
    const rows = document.querySelectorAll('details summary');
    expect(rows).toHaveLength(1);
    expect(parseFloat(getComputedStyle(rows[0]).minHeight)).toBeGreaterThanOrEqual(44);
    expect(rows[0]).toHaveTextContent('不正解 問 1（タスク 1.1）');
    expect(rows[0]).toHaveTextContent(Array.from(q.stem).slice(0, 36).join('') + '…');
    expect(screen.getByText('未回答').closest('details')).toBeNull();
    expect(screen.getByText(`${removed}…`).closest('details')).toBeNull();
    expect(screen.queryByText(q.explanation)).not.toBeInTheDocument();
    await user.click(rows[0]);
    expect(await screen.findByText(q.explanation)).toBeVisible();
    const detail = within(rows[0].closest('details')!);
    expect(detail.getByText(q.stem)).toBeVisible();
    expect(detail.getByText('選択肢ごとの理由')).toBeVisible();
    expect(detail.getByRole('status')).toHaveTextContent(`あなたの回答: ${'ABCD'[optionOrder(session.id, q).indexOf('b')]}`);
    await user.click(detail.getByRole('button', { name: /見直しフラグを付ける/ }));
    await user.click(detail.getByRole('radio', { name: '読み落とし' }));
    await waitFor(async () => expect(await db.events.toArray()).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'flag', questionId: q.id, flagged: true }),
      expect.objectContaining({ type: 'miss-reason', questionId: q.id, answerEventId: 'ev1', reason: 'misread' }),
    ])));
    await user.click(rows[0]);
    await waitFor(() => expect(screen.queryByText(q.explanation)).not.toBeInTheDocument());
  });

  it.each(['確認問題を解く（1 問）', `${q.id} を解く`])('「%s」から解いたあとも解き直したあとも、同じレッスンに戻る', async (name) => {
    const user = userEvent.setup();
    renderApp(lessonPath);
    await user.click(await screen.findByRole('button', { name }));
    await finish(user);
    const back = () => screen.getByRole('link', { name: 'レッスンに戻る' });
    expect(back()).toHaveAttribute('href', lessonPath);
    await user.click(screen.getByRole('button', { name: '間違えた 1 問を解き直す' }));
    await finish(user);
    await user.click(back());
    expect(await screen.findByRole('heading', { name: lesson.title })).toBeInTheDocument();
  });

  it.each(['//example.test', 'https://example.test', 1])('戻り先がアプリ内のパスでなければ従来の行き先を使う（%s）', async (backTo) => {
    const finished: PracticeSession = { ...session, mode: 'lesson', index: 1, finishedAt: 2 };
    await db.sessions.put(finished);
    render(<StudyProvider><MemoryRouter initialEntries={[{ pathname: '/session/s1', state: { backTo } }]}>
      <AppRoutes />
    </MemoryRouter></StudyProvider>);
    expect(await screen.findByRole('link', { name: '戻る' })).toHaveAttribute('href', '/roadmap');
  });
});

describe('演習の条件', () => {
  function openPractice(search = '') {
    window.history.replaceState(null, '', `#/practice${search}`);
    return render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
  }
  const params = () => new URLSearchParams(window.location.hash.split('?')[1]);
  const chip = (name: RegExp | string) => screen.getByRole('checkbox', { name });

  it('全種類の条件と問題数を履歴を増やさずに残し、再読み込みと結果からの戻りで復元する', async () => {
    const user = userEvent.setup();
    const first = openPractice();
    const length = window.history.length;
    await screen.findByRole('button', { name: '2 問を解く' });
    await user.click(chip(/^1\. /));
    await user.click(screen.getByText('タスク', { selector: 'summary' }));
    await user.click(chip(/^1\.1 /));
    await user.click(screen.getByText('サービス', { selector: 'summary' }));
    await user.click(chip(/Amazon S3/));
    await user.click(chip('コスト'));
    await user.click(chip('標準'));
    await user.click(chip('未回答'));
    await user.click(screen.getByRole('radio', { name: '20 問' }));
    const search = window.location.hash.slice('#/practice'.length);
    expect(Object.fromEntries(params())).toEqual({
      domains: '1', tasks: '1.1', services: 'Amazon S3', qualifiers: 'cost', difficulties: '2', statuses: 'unanswered', count: '20',
    });
    expect(window.history.length).toBe(length);
    first.unmount();
    openPractice(search);
    expect(await screen.findByRole('radio', { name: '20 問' })).toBeChecked();
    expect(chip('未回答')).toBeChecked();
    await user.click(screen.getByRole('button', { name: '1 問を解く' }));
    await finish(user);
    const back = screen.getByRole('link', { name: '戻る' });
    expect(back).toHaveAttribute('href', `#/practice${search}`);
    await user.click(back);
    expect(await screen.findByRole('button', { name: '該当なし' })).toBeDisabled();
    expect(chip('コスト')).toBeChecked();
    await user.click(screen.getByRole('button', { name: '条件をクリア' }));
    expect(Object.fromEntries(params())).toEqual({ count: '20' });
    expect(screen.getByRole('radio', { name: '20 問' })).toBeChecked();
  });

  it('続けて押した条件を両方残し、最後の選択を外したキーを消す', async () => {
    const user = userEvent.setup();
    openPractice('?services=S3&count=99');
    expect(await screen.findByRole('radio', { name: '10 問' })).toBeChecked();
    await user.click(screen.getByText(/サービス（1 件選択中）/, { selector: 'summary' }));
    expect(chip(/Amazon S3/)).toBeChecked();
    await user.click(chip(/Amazon S3/));
    expect(params().has('services')).toBe(false);
    await act(async () => { chip('基本').click(); chip('標準').click(); chip('フラグ付き').click(); });
    expect(params().get('difficulties')).toBe('1,2');
    expect(params().get('statuses')).toBe('flagged');
    expect(chip('基本')).toBeChecked();
    expect(chip('標準')).toBeChecked();
  });

  it('ドメインを増減しても、対象のタスクだけを残す。ドメインを全部外すときも残す', async () => {
    const user = userEvent.setup();
    openPractice('?domains=1&tasks=1.1');
    await user.click(await screen.findByText(/タスク（1 件選択中）/, { selector: 'summary' }));
    await user.click(chip(/^2\. /));
    expect(chip(/^1\.1 /)).toBeChecked();
    await user.click(chip(/^2\.1 /));
    await user.click(chip(/^1\. /));
    expect(params().get('tasks')).toBe('2.1');
    await user.click(chip(/^2\. /));
    expect(params().has('domains')).toBe(false);
    expect(chip(/^2\.1 /)).toBeChecked();
    expect(chip(/^1\.1 /)).not.toBeChecked();
  });

  it('ドメインの切り替え直後に対象外のタスクを押しても、見えない条件が残らない', async () => {
    const user = userEvent.setup();
    openPractice();
    await user.click(await screen.findByText('タスク', { selector: 'summary' }));
    await act(async () => { chip(/^1\. /).click(); chip(/^2\.1 /).click(); });
    expect(params().get('domains')).toBe('1');
    expect(params().has('tasks')).toBe(false);
    expect(screen.getByRole('button', { name: '1 問を解く' })).toBeEnabled();
  });

  it('知らないタスクや判断軸があっても条件を選び直せる', async () => {
    const user = userEvent.setup();
    openPractice('?tasks=missing&qualifiers=unknown&count=30');
    await user.click(await screen.findByRole('checkbox', { name: /^1\. / }));
    await user.click(screen.getByRole('button', { name: '条件をクリア' }));
    expect(screen.getByRole('button', { name: '2 問を解く' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: '30 問' })).toBeChecked();
  });
});

describe('回答前の下書き', () => {
  const key = `practice-draft:s1:${q.id}`;
  beforeEach(async () => { await db.sessions.put(session); });

  it('同じ問題を開き直すと選択と自信度を復元し、記録に成功したときだけ消す', async () => {
    const user = userEvent.setup();
    const first = renderApp('/session/s1');
    await user.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
    await user.click(screen.getByRole('radio', { name: '確信' }));
    first.unmount();
    renderApp('/session/s1');
    expect(await screen.findByRole('radio', { name: /正しい選択肢/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: '確信' })).toBeChecked();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db.events, 'bulkAdd').mockRejectedValueOnce(new Error('保存失敗'));
    await user.click(screen.getByRole('button', { name: '回答する' }));
    await screen.findByRole('alert');
    expect(sessionStorage.getItem(key)).not.toBeNull();
    await user.click(screen.getByRole('button', { name: '回答する' }));
    await screen.findByRole('button', { name: '結果を見る' });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(await db.events.toArray()).toMatchObject([{ type: 'answer', selected: ['a'], confidence: 'sure' }]);
  });

  it('今の問題にない選択肢、重複、未知の自信度を除く', async () => {
    const user = userEvent.setup();
    useFakeContent(makeContentFiles([{ ...q, type: 'multiple', selectCount: 2 }]));
    sessionStorage.setItem(key, JSON.stringify({ selected: ['b', 'missing', 3, 'b'], confidence: 'unknown' }));
    renderApp('/session/s1');
    expect(await screen.findByRole('checkbox', { name: /誤りの選択肢1/ })).toBeChecked();
    expect(screen.getByText('あと1つ選んでください')).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: /正しい選択肢/ }));
    expect(screen.getByRole('button', { name: '回答する' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: '勘' }));
    expect(screen.getByRole('button', { name: '回答する' })).toBeEnabled();
  });

  it.each(['壊れたデータ', '形式違い', '利用不可', '容量不足'])('下書きが%sでも回答できる', async (reason) => {
    const user = userEvent.setup();
    if (reason === '壊れたデータ') sessionStorage.setItem(key, '{');
    if (reason === '形式違い') sessionStorage.setItem(key, JSON.stringify({ selected: 'a', confidence: ['sure'] }));
    if (reason === '利用不可') vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error(); });
    if (reason === '容量不足') vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error(); });
    renderApp('/session/s1');
    expect(await screen.findByRole('button', { name: '回答する' })).toBeDisabled();
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    await finish(user);
    expect(await db.events.toArray()).toMatchObject([{ type: 'answer', selected: ['b'], confidence: 'maybe' }]);
  });
});

describe('基礎講座の見直し', () => {
  const basics = Array.from({ length: 12 }, (_, i) =>
    makeQuestion({ id: `saa-basics-t-${i}`, domain: 0, pool: 'basics' }));
  beforeEach(async () => {
    useFakeContent(makeContentFiles([...basics, q]));
    await db.events.add(event('flag', { questionId: q.id, flagged: true }));
  });

  it('演習だけにフラグがあってもボタンを出さない', async () => {
    renderApp('/basics');
    await screen.findByRole('button', { name: /確認問題を/ });
    expect(screen.queryByRole('button', { name: /フラグ/ })).not.toBeInTheDocument();
  });

  it.each([1, 10, 11])('基礎講座のフラグ %i 問から未回答を優先して最大 10 問を解く', async (count) => {
    const user = userEvent.setup();
    const ids = basics.slice(0, count).map((b) => b.id);
    await db.events.bulkAdd(ids.map((questionId) => event('flag', { questionId, flagged: true })));
    await db.events.add(answer(ids[0], true, { mode: 'basics' }));
    renderApp('/basics');
    await screen.findByRole('button', { name: /確認問題を/ });
    const name = count > 10 ? 'フラグを付けた問題を 10 問解く' : `フラグを付けた ${count} 問を解く`;
    await user.click(screen.getByRole('button', { name }));
    await screen.findByRole('button', { name: '回答する' });
    const [started] = await db.sessions.toArray();
    expect(started).toMatchObject({ mode: 'basics', title: '基礎講座のフラグを付けた問題' });
    expect(started.questionIds.sort()).toEqual(ids.slice(-10).sort());
  });
});

describe('レッスンから学習コースへ', () => {
  const items = [{ kind: 'lesson', ref: lesson.id }];
  const course = { stages: [
    { units: [{ id: 'u00', title: '別の教材', items: [{ kind: 'doc', ref: lesson.id }] }] },
    { units: [{ id: 'u01', title: 'アクセス管理', items }, { id: 'u02', title: '復習', items }] },
  ] };
  const withCourse = makeContentFiles([q], {
    course, lessons: [lesson], [`lesson:${lesson.id}`]: { id: lesson.id, body: '権限の説明です。' },
  });

  it('コースを待たずに本文を表示し、読み込めたら最初のユニットだけに案内する', async () => {
    let finishLoad!: () => void;
    const pending = new Promise<void>((resolve) => { finishLoad = resolve; });
    setContentFetcher(async (path) => {
      if (path === 'course.json') await pending;
      return structuredClone(withCourse[path]);
    });
    renderApp(lessonPath);
    expect(await screen.findByText('権限の説明です。')).toBeVisible();
    const nav = screen.getByRole('navigation', { name: '前後のレッスン' });
    expect(screen.queryByRole('link', { name: /学習コースで続ける/ })).toBeNull();
    await act(async () => { finishLoad(); });
    const link = screen.getByRole('link', { name: /学習コースで続ける/ });
    expect(link).toHaveAccessibleName('学習コースで続ける: U01 アクセス管理');
    expect(link).toHaveAttribute('href', '/course/u01');
    expect(nav.previousElementSibling).toHaveTextContent('学習コースで続ける');
  });

  it('コースの読み込みに失敗しても本文を読める', async () => {
    setContentFetcher(async (path) => {
      if (path === 'course.json') throw new Error('読み込み失敗');
      return structuredClone(withCourse[path]);
    });
    renderApp(lessonPath);
    expect(await screen.findByText('権限の説明です。')).toBeVisible();
    expect(screen.queryByRole('link', { name: /学習コースで続ける/ })).toBeNull();
  });
});

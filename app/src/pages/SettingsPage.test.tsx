import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import * as repo from '../db/repo';
import { LAST_BACKUP_KEY } from '../db/repo';
import { BACKUP_FORMAT, makeBackup, parseBackup } from '../domain/backup';
import type { AppEvent } from '../domain/events';
import type { MockSession, PracticeSession } from '../domain/session';
import { deriveSettings } from '../domain/settings';
import * as sessions from '../state/sessions';
import { createPracticeSession, dismissPracticeSession } from '../state/sessions';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

describe('書き出し・読み込みの形式', () => {
  const events = [answer('saa-1.1-t-001', true), answer('saa-1.1-t-002', false)];
  it('書き出したものを読み込める', () => {
    const b = makeBackup([...events].reverse(), 'dev-1', Date.UTC(2026, 10, 9));
    expect(b).toMatchObject({ format: BACKUP_FORMAT, version: 1, deviceId: 'dev-1', exportedAt: '2026-11-09T00:00:00.000Z' });
    expect(b.events.map((e) => e.eventId)).toEqual(events.map((e) => e.eventId));
    const r = parseBackup(JSON.stringify(b));
    expect(r).toEqual({ ok: true, events: b.events, skipped: 0 });
  });
  const evs0 = events[0]!;
  it('イベントの配列と改行区切り JSON も受け付け、形の合わない記録は数えて捨てる', () => {
    expect(parseBackup(JSON.stringify([...events, { foo: 1 }]))).toMatchObject({ ok: true, skipped: 1 });
    const nd = events.map((e) => JSON.stringify(e)).join('\n');
    expect(parseBackup(nd)).toMatchObject({ ok: true, skipped: 0 });
    // 1行だけの改行区切り JSON も読める
    expect(parseBackup(`${JSON.stringify(evs0)}\n`)).toEqual({ ok: true, events: [evs0], skipped: 0 });
  });
  it('ほかのファイルや新しい版は拒む', () => {
    expect(parseBackup('')).toMatchObject({ ok: false });
    expect(parseBackup('{"format":"other"}')).toMatchObject({ ok: false });
    expect(parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 99, events: [] }))).toMatchObject({ ok: false, error: expect.stringContaining('新しい形式') });
    expect(parseBackup('not json')).toMatchObject({ ok: false });
  });
});

function readBlob(b: Blob): Promise<string> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsText(b);
  });
}

const questionIds = ['saa-1.1-t-001', 'saa-1.1-t-002'];

function practiceRound(id: string, updatedAt: number): PracticeSession {
  return { id, kind: 'practice', mode: 'practice', title: `演習 ${id}`, questionIds, index: 1, results: {}, createdAt: updatedAt, updatedAt };
}

function mockRound(id: string, updatedAt: number): MockSession {
  return {
    id, kind: 'mock', mockKind: 'random', title: `模試 ${id}`, questionIds, index: 1,
    answers: { [questionIds[0]!]: ['a'] }, confidence: {}, flags: {}, timeSpent: {},
    startedAt: Date.now(), timeLimitMs: 120_000, createdAt: updatedAt, updatedAt,
  };
}

describe('設定画面', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles([makeQuestion({ id: 'saa-1.1-t-001' })]));
  });

  it('試験日・テーマを変えると設定の記録が追加される', async () => {
    const user = userEvent.setup();
    renderApp('/settings');
    const date = await screen.findByLabelText('試験日');
    fireEvent.change(date, { target: { value: '2026-12-20' } });
    await user.click(screen.getByRole('radio', { name: 'ダーク' }));
    await user.type(screen.getByLabelText(/1日の目標/), '25');
    await user.tab();
    await waitFor(async () => expect(deriveSettings(await db.events.toArray())).toMatchObject({ examDate: '2026-12-20', theme: 'dark', dailyGoal: 25 }));
  });

  it('新しいカードの枚数を空にして離れると、元の値に戻して保存しない', async () => {
    const user = userEvent.setup();
    renderApp('/settings');
    const cards = await screen.findByLabelText(/1日あたりの新しいカード/);
    const before = (cards as HTMLInputElement).value;
    await user.clear(cards);
    await user.tab();
    expect(cards).toHaveValue(Number(before));
    // 0 は「新しいカードを出さない」という選択なので保存する
    await user.clear(cards);
    await user.type(cards, '0');
    await user.tab();
    await waitFor(async () => expect((await db.events.toArray()).map((e) => e.type === 'setting' && [e.key, e.value])).toEqual([['newCardsPerDay', 0]]));
  });

  it('試験日を打っている間は保存せず、欄を離れたときに 1 回だけ保存する', async () => {
    renderApp('/settings');
    const date = await screen.findByLabelText('試験日');
    fireEvent.focus(date);
    for (const [key, value] of [['1', '2027-03-01'], ['0', '2027-03-10']] as const) {
      fireEvent.keyDown(date, { key });
      fireEvent.change(date, { target: { value } });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await db.events.count()).toBe(0);
    fireEvent.blur(date);
    await waitFor(async () => expect((await db.events.toArray()).map((e) => e.type === 'setting' && e.value)).toEqual(['2027-03-10']));
    expect(date).toHaveValue('2027-03-10');
  });

  it('試験日を打ったまま欄が取り除かれても、1 回だけ保存する', async () => {
    const { unmount } = renderApp('/settings');
    const date = await screen.findByLabelText('試験日');
    fireEvent.keyDown(date, { key: '0' });
    fireEvent.change(date, { target: { value: '2027-03-10' } });
    unmount();
    await waitFor(async () => expect((await db.events.toArray()).map((e) => e.type === 'setting' && e.value)).toEqual(['2027-03-10']));
  });

  it('試験日を選んだあと、欄を離れなくても、読み込みで変わった値を反映する', async () => {
    renderApp('/settings');
    const date = await screen.findByLabelText('試験日');
    fireEvent.focus(date);
    fireEvent.change(date, { target: { value: '2027-03-10' } });
    await waitFor(async () => expect(deriveSettings(await db.events.toArray()).examDate).toBe('2027-03-10'));
    await db.events.add({ type: 'setting', key: 'examDate', value: '2027-04-20', eventId: 'ev-set-other01', deviceId: 'other', at: Date.now() + 1000 } as AppEvent);
    await waitFor(() => expect(date).toHaveValue('2027-04-20'));
    fireEvent.blur(date);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await db.events.count()).toBe(2);
  });

  it('くわしい説明の印の設定は、知らない値を無視する', () => {
    const at = (value: unknown, n: number) => ({ type: 'setting' as const, key: 'factMarks', value, eventId: `ev-set-00000${n}`, deviceId: 'd', at: n });
    expect(deriveSettings([]).factMarks).toBe(true);
    expect(deriveSettings([at(false, 1)]).factMarks).toBe(false);
    expect(deriveSettings([at(false, 1), at('出す', 2)]).factMarks).toBe(false);
    expect(deriveSettings([at(false, 1), at(true, 2)]).factMarks).toBe(true);
  });

  it('ファイルを選んでから取り込みが終わるまでは、確認済みでも消せない', async () => {
    const user = userEvent.setup();
    const read = FileReader.prototype.readAsText;
    let resume = () => {};
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementationOnce(function (this: FileReader, file) {
      resume = () => read.call(this, file);
    });
    const merge = repo.mergeEvents;
    let finish = () => {};
    const waiting = new Promise<void>((done) => { finish = done; });
    const importing = vi.spyOn(repo, 'mergeEvents').mockImplementationOnce(async (events) => {
      await waiting;
      return merge(events);
    });
    renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: /すべての記録を消す/ }));
    const remove = screen.getByRole('button', { name: '消す' });
    await user.click(screen.getByRole('checkbox', { name: /元に戻せない/ }));
    expect(remove).toBeEnabled();
    const file = new File([JSON.stringify([answer(questionIds[0]!, true)])], 'b.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('読み込むファイル'), file);
    expect(remove).toBeDisabled();
    expect(remove).toHaveAccessibleDescription(/読み込み/);
    expect(screen.getByRole('button', { name: 'ファイルから読み込む' })).toBeDisabled();
    resume();
    await waitFor(() => expect(importing).toHaveBeenCalledOnce());
    expect(remove).toBeDisabled();
    finish();
    await screen.findByText(/1 件の記録を追加しました/);
    expect(remove).toBeEnabled();
    expect(await db.events.count()).toBe(1);
  });

  it('読み込み中に設定を開き直しても消せず、読み込みに失敗したら操作に戻れる', async () => {
    const user = userEvent.setup();
    let fail = () => {};
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementationOnce(function (this: FileReader) {
      fail = () => this.dispatchEvent(new ProgressEvent('error'));
    });
    const page = renderApp('/settings');
    await user.upload(await screen.findByLabelText('読み込むファイル'), new File(['[]'], 'b.json', { type: 'application/json' }));
    page.unmount();
    renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: /すべての記録を消す/ }));
    await user.click(screen.getByRole('checkbox', { name: /元に戻せない/ }));
    const remove = screen.getByRole('button', { name: '消す' });
    try {
      expect(remove).toBeDisabled();
      expect(remove).toHaveAccessibleDescription(/読み込み/);
    } finally {
      fail();
    }
    await waitFor(() => expect(remove).toBeEnabled());
  });

  it('書き出し、読み込み（重複しない）、リセット', async () => {
    const user = userEvent.setup();
    const existing = answer('saa-1.1-t-001', true);
    await db.events.add(existing);
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
      created.push(b as Blob);
      return 'blob:x';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderApp('/settings');

    const download = await screen.findByRole('button', { name: 'JSON で書き出す' });
    expect(screen.getByText(/学習記録（1 件）は、このブラウザに保存されています。/)).toBeVisible();
    await waitFor(() => expect(download).toBeEnabled());
    await user.click(download);
    expect(await screen.findByText('1 件の記録を書き出しました。')).toBeInTheDocument();
    expect(JSON.parse(await readBlob(created[0]!))).toMatchObject({ format: BACKUP_FORMAT, events: [expect.objectContaining({ eventId: existing.eventId })] });
    expect((await db.meta.get(LAST_BACKUP_KEY))?.value).toEqual(expect.any(Number));

    const incoming = answer('saa-1.1-t-001', false);
    const file = new File([JSON.stringify(makeBackup([existing, incoming], 'other', Date.now()))], 'b.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('読み込むファイル'), file);
    expect(await screen.findByText(/1 件の記録を追加しました/)).toBeInTheDocument();
    expect(await db.events.count()).toBe(2);

    sessionStorage.setItem('practice-draft:s:q', '{}');
    await user.click(screen.getByRole('button', { name: 'すべての記録を消す…' }));
    const go = screen.getByRole('button', { name: '消す' });
    expect(go).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: '元に戻せないことを理解しました' }));
    await user.click(go);
    expect(await screen.findByText('すべての記録を消しました。')).toBeInTheDocument();
    expect(sessionStorage.getItem('practice-draft:s:q')).toBeNull();
    expect(await db.events.count()).toBe(0);
  });
});

describe('書き出しとリセットで知らせる途中の回', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles(questionIds.map((id) => makeQuestion({ id }))));
  });

  it('途中の回を調べ終えるまで書き出しと削除を待ち、案内が出てから確認する', async () => {
    const user = userEvent.setup();
    await db.sessions.add(mockRound('本番', 1));
    let finish = () => {};
    const loading = new Promise<void>((done) => { finish = done; });
    const active = sessions.activeSessions;
    vi.spyOn(sessions, 'activeSessions').mockImplementation(async () => { await loading; return active(); });
    renderApp('/settings');
    const download = await screen.findByRole('button', { name: 'JSON で書き出す' });
    expect(download).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /すべての記録を消す/ }));
    const check = screen.getByRole('checkbox', { name: /元に戻せない/ });
    const remove = screen.getByRole('button', { name: '消す' });
    await user.click(check);
    expect(remove).toBeDisabled();
    finish();
    await waitFor(() => expect(download).toHaveAccessibleDescription(/途中の模試 1 回/));
    expect(download).toBeEnabled();
    expect(check).not.toBeChecked();
    expect(remove).toBeDisabled();
    await user.click(check);
    expect(remove).toBeEnabled();
  });

  it('確認のあとに途中の回が同じ件数で入れ替わっても、チェックを外す', async () => {
    const user = userEvent.setup();
    await db.sessions.add(mockRound('一', 1));
    renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: /すべての記録を消す/ }));
    const reset = within(screen.getByRole('group', { name: 'リセットの確認' }));
    await reset.findByRole('link', { name: /模試 一/ });
    const check = reset.getByRole('checkbox');
    const remove = reset.getByRole('button', { name: '消す' });
    await user.click(check);
    expect(remove).toBeEnabled();
    await db.transaction('rw', db.sessions, async () => {
      await db.sessions.delete('一');
      await db.sessions.add(mockRound('二', 2));
    });
    await reset.findByRole('link', { name: /模試 二/ });
    expect(check).not.toBeChecked();
    expect(remove).toBeDisabled();
    expect(await db.sessions.count()).toBe(1);
  });

  it('経過時間だけの保存では確認を保ち、同じ回の問題位置が変わるとチェックを外す', async () => {
    const user = userEvent.setup();
    const mock = { ...mockRound('本番', 1), index: 0 };
    await db.sessions.bulkAdd([mock, practiceRound('基本', 2)]);
    renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: /すべての記録を消す/ }));
    const reset = within(screen.getByRole('group', { name: 'リセットの確認' }));
    const firstQuestion = '続きを開く（模試 本番、1 問目）';
    await reset.findByRole('link', { name: firstQuestion });
    const check = reset.getByRole('checkbox');
    const remove = reset.getByRole('button', { name: '消す' });
    await user.click(check);
    expect(remove).toBeEnabled();

    const timed = { ...mock, timeSpent: { [questionIds[0]!]: 1000 } };
    await repo.saveSession(timed);
    await waitFor(() => expect(reset.getAllByRole('link')[0]).toHaveAccessibleName(firstQuestion));
    expect(check).toBeChecked();
    expect(remove).toBeEnabled();

    await repo.saveSession({ ...timed, index: 1 });
    await reset.findByRole('link', { name: '続きを開く（模試 本番、2 問目）' });
    expect(check).not.toBeChecked();
    expect(remove).toBeDisabled();
  });

  it('消す直前に別の画面で増えた回がまだ表示されていなければ、記録を残して確認し直す', async () => {
    const user = userEvent.setup();
    await db.sessions.add(mockRound('一', 1));
    renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: /すべての記録を消す/ }));
    const reset = within(screen.getByRole('group', { name: 'リセットの確認' }));
    await reset.findByRole('link', { name: /模試 一/ });
    await user.click(reset.getByRole('checkbox'));
    const clear = repo.resetAllData;
    vi.spyOn(repo, 'resetAllData').mockImplementationOnce(async (check) => {
      await db.sessions.add(practiceRound('二', 2));
      return clear(check);
    });
    await user.click(reset.getByRole('button', { name: '消す' }));
    await reset.findByRole('link', { name: /演習 二/ });
    expect(reset.getByRole('checkbox')).not.toBeChecked();
    expect(await db.sessions.count()).toBe(2);
    await user.click(reset.getByRole('checkbox'));
    await user.click(reset.getByRole('button', { name: '消す' }));
    await screen.findByText('すべての記録を消しました。');
    expect(await db.sessions.count()).toBe(0);
  });

  it.each([
    [true, false, '演習 1 回'],
    [false, true, '模試 1 回'],
    [true, true, '演習 1 回と模試 1 回'],
  ])('回の種類に応じた数と説明を出す（%s、%s）', async (practice, mock, rounds) => {
    if (practice) await db.sessions.add(practiceRound('基本', 1));
    if (mock) await db.sessions.add(mockRound('本番', 2));
    renderApp('/settings');

    const backup = within(await screen.findByRole('region', { name: '書き出し・読み込み' }));
    const warning = await backup.findByText(`途中の${rounds}は、ファイルに入りません。`, { exact: false });
    expect(backup.getByRole('button', { name: 'JSON で書き出す' })).toHaveAccessibleDescription(warning.textContent);
    expect(warning.textContent?.includes('演習で答え終わった問題の記録は入ります。')).toBe(practice);
    expect(warning.textContent?.includes('模試の答えは提出するまで入りません。')).toBe(mock);
    expect(backup.getAllByRole('link', { name: /続きを開く/ })).toHaveLength(Number(practice) + Number(mock));
    if (practice) expect(backup.getByRole('link', { name: '続きを開く（演習 基本、2 問目）' })).toHaveAttribute('href', '/session/基本');
    if (mock) expect(backup.getByRole('link', { name: '続きを開く（模試 本番、2 問目）' })).toHaveAttribute('href', '/mock/session/本番');
  });

  it('別の画面での開始と提出を開いたまま反映し、残りが 0 回なら説明もリンクも消す', async () => {
    const user = userEvent.setup();
    const mock = mockRound('提出する回', 1);
    await db.sessions.add(mock);
    const settings = within(renderApp('/settings').container);
    const backup = within(await settings.findByRole('region', { name: '書き出し・読み込み' }));
    const reset = within(settings.getByRole('region', { name: 'リセット' }));
    await backup.findByText(/途中の模試 1 回は、ファイルに入りません/);
    await user.click(reset.getByRole('button', { name: 'すべての記録を消す…' }));
    await reset.findByText(/途中の模試 1 回は、ファイルに入りません/);

    const exam = within(renderApp(`/mock/session/${mock.id}`).container);
    await user.click(await exam.findByRole('button', { name: '見直しへ' }));
    await user.click(exam.getByRole('button', { name: '提出する' }));
    await user.click(exam.getByRole('button', { name: '提出を確定する' }));
    await exam.findByRole('heading', { name: 'ランダム模試の結果' });
    await waitFor(() => {
      for (const section of [backup, reset]) {
        expect(section.queryByText(/ファイルに入りません/)).not.toBeInTheDocument();
        expect(section.queryByRole('link', { name: /続きを開く/ })).not.toBeInTheDocument();
      }
    });

    await createPracticeSession({ mode: 'practice', title: '新しい演習', questionIds });
    expect(await backup.findByRole('link', { name: '続きを開く（新しい演習、1 問目）' })).toBeInTheDocument();
    expect(await reset.findByText(/途中の演習 1 回は、ファイルに入りません/)).toBeInTheDocument();
  });

  it('終了済みと一覧から外した回を除き、新しい 3 回を示す。やめるとすべて残る', async () => {
    const user = userEvent.setup();
    const expired = { ...mockRound('時間切れ', 5), startedAt: Date.now() - 120_000 };
    const active = [practiceRound('一', 1), practiceRound('二', 2), mockRound('三', 3), practiceRound('四', 4), expired];
    const dismissed = practiceRound('一覧から外す回', 6);
    await db.sessions.bulkAdd([...active, dismissed, { ...mockRound('終了済み', 7), finishedAt: 8 }, mockRound('結果を読み込んだ回', 9)]);
    await dismissPracticeSession(dismissed.id);
    await db.events.add(event('mock-result', {
      sessionId: '結果を読み込んだ回', kind: 'random', questionIds, answered: 1, correct: 1, total: 2, elapsedMs: 1000,
    }));
    const before = await db.sessions.toArray();
    renderApp('/settings');
    const backup = within(await screen.findByRole('region', { name: '書き出し・読み込み' }));
    const reset = within(screen.getByRole('region', { name: 'リセット' }));
    const open = reset.getByRole('button', { name: 'すべての記録を消す…' });
    expect(reset.queryByRole('list', { name: '途中の回' })).not.toBeInTheDocument();
    open.focus();
    await user.keyboard('{Enter}');
    const confirmation = reset.getByRole('group', { name: 'リセットの確認' });
    expect(confirmation).toHaveFocus();

    for (const section of [backup, within(confirmation)]) {
      expect(await section.findByText(/途中の演習 3 回と模試 2 回は、ファイルに入りません/)).toBeInTheDocument();
      const links = section.getAllByRole('link', { name: /続きを開く/ });
      expect(links.map((link) => link.getAttribute('href'))).toEqual(['/mock/session/時間切れ', '/session/四', '/mock/session/三']);
      expect(links[0]).toHaveAccessibleDescription('時間切れです。開くと採点されるか、採点できる答えがなければ終了します。');
      expect(links[2]).not.toHaveAccessibleDescription();
      expect(section.getByText('ほか 2 件')).toBeInTheDocument();
    }
    await user.tab();
    expect(within(confirmation).getByRole('link', { name: /時間切れ/ })).toHaveFocus();
    const cancel = within(confirmation).getByRole('button', { name: 'やめる' });
    cancel.focus();
    await user.keyboard('{Enter}');
    expect(reset.queryByRole('group', { name: 'リセットの確認' })).not.toBeInTheDocument();
    expect(reset.getByRole('button', { name: 'すべての記録を消す…' })).toHaveFocus();
    expect(await db.sessions.toArray()).toEqual(before);
  });

  it('書き出しの知らせに数を添え、ファイルには答え終わった演習の記録だけを含める。従来のファイルも読める', async () => {
    const user = userEvent.setup();
    const practice = practiceRound('回答済み', 1);
    const answered = answer(questionIds[0]!, true, { sessionId: practice.id });
    practice.results[answered.questionId] = {
      selected: answered.selected, confidence: 'maybe', correct: true, answerEventId: answered.eventId, durationMs: 30_000,
    };
    await db.sessions.bulkAdd([practice, mockRound('未提出', 2)]);
    await db.events.add(answered);
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      created.push(blob as Blob);
      return 'blob:x';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderApp('/settings');

    const backup = within(await screen.findByRole('region', { name: '書き出し・読み込み' }));
    await backup.findByText(/途中の演習 1 回と模試 1 回は、ファイルに入りません/);
    await user.click(backup.getByRole('button', { name: 'JSON で書き出す' }));
    expect(await backup.findByText('1 件の記録を書き出しました。 途中の演習 1 回と模試 1 回は、ファイルに入りません。')).toBeInTheDocument();
    expect(JSON.parse(await readBlob(created[0]!))).toEqual({
      format: 'saa-dojo-backup', version: 1, exportedAt: expect.any(String), deviceId: expect.any(String), events: [answered],
    });

    const previous = answer(questionIds[1]!, false, { sessionId: '前の回' });
    const file = new File([JSON.stringify({
      format: 'saa-dojo-backup', version: 1, exportedAt: '2026-11-09T00:00:00.000Z', deviceId: 'dev-old', events: [previous],
    })], 'backup.json', { type: 'application/json' });
    await user.upload(backup.getByLabelText('読み込むファイル'), file);
    expect(await backup.findByText(/1 件の記録を追加しました/)).toBeInTheDocument();
    expect(await db.events.get(previous.eventId)).toEqual(previous);
    expect(await db.sessions.count()).toBe(2);
  });
});

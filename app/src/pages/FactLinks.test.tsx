// 文・表の行・カード・用語の「くわしい説明」を開いて読む操作
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { AppRoutes } from '../App';
import { setContentFetcher } from '../content/loader';
import type { CatalogEntry, CatalogFact, DocEntry, FlashcardDeck, GlossaryEntry, LessonMeta, ServiceEntry } from '../content/types';
import { db } from '../db/db';
import type { MockSession, PracticeSession } from '../domain/session';
import type { SettingEvent } from '../domain/events';
import { StudyProvider } from '../state/study';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const fact = (id: string, over: Partial<CatalogFact> = {}): CatalogFact => ({
  id, title: `題 ${id}`, kind: 'feature', text: `本文 ${id}`, depth: 'core', sources: [], checkedAt: '2026-12-01', status: 'verified', ...over,
});
const entry = (id: string, facts: CatalogFact[]): CatalogEntry => ({
  id, tier: 1, status: 'verified', summary: `${id} の概要`, facts, seeAlso: [], references: [], createdBy: 't', createdAt: '2026-12-01',
});
const s3 = entry('s3', [fact('s3.minor', { depth: 'detail' }), fact('s3.a'), fact('s3.b'), fact('s3.c'), fact('s3.d')]);
const ebs = entry('ebs', [fact('ebs.a'), fact('ebs.b')]);
const services: ServiceEntry[] = [
  { id: 's3', name: 'Amazon S3', aliases: [], category: 'ストレージ', source: 'inScope' },
  { id: 'ebs', name: 'Amazon EBS', aliases: [], category: 'ストレージ', source: 'inScope' },
];
const BODY = '一つ目の文です。**二つ目**の文です。\n\n| 保存先 | 用途 |\n|---|---|\n| 標準 | よく読む |\n';
const ROW = '| 標準 | よく読む |';
const range = (text: string) => ({ start: BODY.indexOf(text), end: BODY.indexOf(text) + text.length });
const marks = [
  { ...range('一つ目の文です。'), facts: ['s3.a'] },
  { start: BODY.indexOf('二つ目'), end: BODY.indexOf('二つ目') + '二つ目**の文です。'.length, facts: ['s3.minor', 'ebs.a', 's3.a'] },
  { ...range(ROW), row: true as const, at: BODY.indexOf(ROW) + 4, facts: ['ebs.a', 's3.a', 's3.minor', 's3.b', 'ebs.b', 's3.c'] },
];
const lesson: LessonMeta = {
  id: 'lesson-4.1-a', title: '保存先の選び方', domain: 4, taskStatement: '4.1', order: 1, knowledgeRefs: [], services: [], estimatedMinutes: 5, questionIds: [], checkIds: [], status: 'verified',
};
const doc: DocEntry = { id: 'cheatsheet-a', kind: 'cheatsheet', title: '早見表', order: 1, taskStatements: [], services: [], createdBy: 't', body: BODY, status: 'verified', marks };
const card = { front: '保存先は？', back: 'S3 です', taskStatements: [], services: [], tags: [], status: 'verified' as const };
const decks: FlashcardDeck[] = [{ deck: 'd', title: 'デッキ', createdBy: 't', cards: [{ ...card, id: 'fc-t-001', facts: ['s3.a', 's3.b'] }] }];
const glossary: GlossaryEntry[] = [
  { term: 'バケット', en: 'Bucket', definition: '入れ物のこと。', services: [], related: [], status: 'verified', facts: ['s3.a'] },
  { term: '別の語', en: 'Other', definition: '別の説明。', services: [], related: [], status: 'verified' },
];
const files = (over = {}) => makeContentFiles([], {
  lessons: [lesson], [`lesson:${lesson.id}`]: { id: lesson.id, body: BODY, marks }, docs: [doc], flashcards: decks, glossary, services, 'catalog:s3': s3, 'catalog:ebs': ebs, ...over,
});
const sentenceButtons = () => screen.findAllByRole('button', { name: /文です。」のくわしい説明/ });

beforeEach(async () => {
  await resetDb();
  useFakeContent(files());
});
afterEach(() => { vi.restoreAllMocks(); });

describe('本文の印', () => {
  it('押すと説明が開いて文に色が付き、閉じると押した印に戻る', async () => {
    const user = userEvent.setup();
    renderApp(`/lessons/${lesson.id}`);
    const [first] = await sentenceButtons();
    await user.click(first!);
    const sheet = await screen.findByRole('dialog', { name: 'この文のくわしい説明' });
    expect(await within(sheet).findByRole('heading', { name: '題 s3.a' })).toBeInTheDocument();
    expect(within(sheet).getByText('本文 s3.a')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: /^サービス図鑑で出典を見る/ })).toHaveAttribute('href', '/services/s3?f=a');
    // 1 つのサービスだけなら、名前は添えない
    expect(within(sheet).queryByText('Amazon S3')).not.toBeInTheDocument();
    expect([...document.querySelectorAll('.fact-open')].map((el) => el.textContent)).toEqual(['一つ目の文です。']);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(sheet).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('.fact-open')).toBeNull();
    expect(first).toHaveFocus();
  });

  it('キーボードで開き、Esc で閉じる。強調をまたぐ文の全部に色が付く', async () => {
    const user = userEvent.setup();
    renderApp('/docs/cheatsheet-a');
    const [, second] = await sentenceButtons();
    second!.focus();
    await user.keyboard('{Enter}');
    const sheet = await screen.findByRole('dialog');
    // 中心の説明が先、細かい説明は後ろに札つき。サービスが 2 つ以上なら名前を添える
    expect((await within(sheet).findAllByRole('heading', { level: 3 })).map((h) => h.textContent)).toEqual(['題 ebs.a', '題 s3.a', '題 s3.minor 発展']);
    expect(within(sheet).getAllByText('Amazon S3')).toHaveLength(2);
    expect([...document.querySelectorAll('.fact-open')].map((el) => el.textContent)).toEqual(['二つ目', 'の文です。']);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(second).toHaveFocus();
  });

  it('6 件以上はサービスごとに分け、行の全体に色を付ける。外側を押すと閉じる', async () => {
    // 開いてから 0.3 秒は外側を押しても閉じない。実際の時間に頼ると PC が混んだときに落ちるので、時計を止めて手で進める
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const user = userEvent.setup();
    renderApp('/docs/cheatsheet-a');
    await user.click(await screen.findByRole('button', { name: '「標準」のくわしい説明（6 件）' }));
    const sheet = await screen.findByRole('dialog', { name: 'この行のくわしい説明' });
    expect((await within(sheet).findAllByRole('heading')).map((h) => `${h.tagName} ${h.textContent}`)).toEqual([
      'H2 この行のくわしい説明', 'H3 Amazon EBS', 'H4 題 ebs.a', 'H4 題 ebs.b', 'H3 Amazon S3', 'H4 題 s3.a', 'H4 題 s3.b', 'H4 題 s3.c', 'H4 題 s3.minor 発展',
    ]);
    expect(document.querySelector('.fact-open')?.tagName).toBe('TR');
    // 開いてすぐの 2 回目の操作では閉じない
    await user.click(sheet);
    expect(sheet).toBeInTheDocument();
    clock.mockReturnValue(1301);
    await user.click(within(sheet).getByText('本文 s3.a'));
    expect(sheet).toBeInTheDocument();
    // 中を押し始めて外で離しても閉じない
    fireEvent.pointerDown(within(sheet).getByText('本文 s3.a'));
    fireEvent.click(sheet);
    expect(sheet).toBeInTheDocument();
    await user.click(sheet);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('長い説明の欄は、キーボードで選んで送れる', async () => {
    const user = userEvent.setup();
    renderApp('/docs/cheatsheet-a');
    await user.click((await sentenceButtons())[0]!);
    await within(await screen.findByRole('dialog')).findByText('本文 s3.a');
    await user.tab();
    expect(screen.getByRole('region', { name: '説明の本文' })).toHaveFocus();
  });

  it('開いたまま別の早見表へ移ると、説明は閉じている', async () => {
    useFakeContent(makeContentFiles([], { docs: [doc, { ...doc, id: 'cheatsheet-b', title: '別の早見表' }], services, 'catalog:s3': s3, 'catalog:ebs': ebs }));
    let go: NavigateFunction | undefined;
    const Grab = () => {
      go = useNavigate();
      return null;
    };
    const user = userEvent.setup();
    render(<StudyProvider><MemoryRouter initialEntries={['/docs/cheatsheet-a']}><Grab /><AppRoutes /></MemoryRouter></StudyProvider>);
    await user.click((await sentenceButtons())[0]!);
    await screen.findByRole('dialog');
    await act(async () => { await go!('/docs/cheatsheet-b'); });
    expect(await screen.findByRole('heading', { name: '別の早見表' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('検証済みでなくなった説明は並べない', async () => {
    useFakeContent(files({ 'catalog:ebs': entry('ebs', [fact('ebs.a', { status: 'pending' }), fact('ebs.b')]) }));
    const user = userEvent.setup();
    renderApp('/docs/cheatsheet-a');
    await user.click((await sentenceButtons())[1]!);
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText('本文 s3.a')).toBeInTheDocument();
    expect(within(sheet).queryByText('本文 ebs.a')).not.toBeInTheDocument();
  });

  it('説明を読めないときは、紙の中だけで知らせ、もう一度で取り直せる', async () => {
    const user = userEvent.setup();
    const data = files();
    let online = false;
    setContentFetcher(async (path) => {
      if (!online && path.startsWith('catalog:')) throw new Error('通信できません');
      return structuredClone(data[path]);
    });
    renderApp(`/lessons/${lesson.id}`);
    await user.click((await sentenceButtons())[0]!);
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText(/説明を読み込めませんでした/)).toBeInTheDocument();
    expect(screen.getByText('一つ目の文です。')).toBeInTheDocument();
    online = true;
    await user.click(within(sheet).getByRole('button', { name: 'もう一度' }));
    expect(await within(sheet).findByText('本文 s3.a')).toBeInTheDocument();
  });
});

describe('カードと用語', () => {
  it('カードの裏にだけ 1 行を出す。開いているあいだは、数字のキーで評価しない', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards');
    const show = await screen.findByRole('button', { name: /答えを見る/ });
    expect(screen.queryByRole('button', { name: /くわしい説明/ })).not.toBeInTheDocument();
    await user.click(show);
    const line = screen.getByRole('button', { name: 'くわしい説明 2 件' });
    await user.click(line);
    expect(await screen.findByRole('dialog', { name: 'このカードのくわしい説明' })).toBeInTheDocument();
    await user.keyboard('3');
    await user.keyboard('{Escape}');
    expect(line).toHaveFocus();
    expect(await db.events.count()).toBe(0);
    await user.keyboard('3');
    await waitFor(async () => expect(await db.events.count()).toBe(1));
  });

  it('用語の説明の下に、一覧のある語だけ 1 行を出す', async () => {
    const user = userEvent.setup();
    renderApp('/glossary');
    await user.click(await screen.findByRole('button', { name: 'バケットのくわしい説明 1 件' }));
    const sheet = await screen.findByRole('dialog', { name: 'この用語のくわしい説明' });
    expect(await within(sheet).findByText('本文 s3.a')).toBeInTheDocument();
    expect(document.querySelectorAll('.fact-line')).toHaveLength(1);
  });
});

describe('印を出さない設定', () => {
  const hidden: SettingEvent = { type: 'setting', key: 'factMarks', value: false, eventId: 'ev-set-000001', deviceId: 'd', at: 1 };

  it('既定は「出す」。「出さない」を選ぶと、レッスンと早見表の本文から印だけが消え、「出す」で戻る', async () => {
    const user = userEvent.setup();
    const choose = async (name: string) => {
      const settings = renderApp('/settings');
      const group = await screen.findByRole('group', { name: '文と表の「＋」の印' });
      expect(within(group).getByRole('radio', { name: name === '出す' ? '出さない' : '出す' })).toBeChecked();
      await user.click(within(group).getByRole('radio', { name }));
      await waitFor(() => expect(within(group).getByRole('radio', { name })).toBeChecked());
      settings.unmount();
    };
    const read = async (path: string) => {
      const page = renderApp(path);
      await screen.findByText('よく読む');
      const got = { marks: document.querySelectorAll('.fact-mark').length, text: document.querySelector('.markdown')!.textContent };
      page.unmount();
      return got;
    };
    const paths = [`/lessons/${lesson.id}`, '/docs/cheatsheet-a'];
    await choose('出さない');
    for (const path of paths) expect(await read(path)).toEqual({ marks: 0, text: expect.stringContaining('一つ目の文です。二つ目の文です。') });
    await choose('出す');
    for (const path of paths) expect(await read(path)).toEqual({ marks: 3, text: expect.stringContaining('一つ目の文です。二つ目の文です。') });
  });

  it('「出さない」にしても、カードの裏と用語の説明の 1 行は残る', async () => {
    await db.events.add(hidden);
    const user = userEvent.setup();
    const cards = renderApp('/flashcards');
    await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
    expect(screen.getByRole('button', { name: 'くわしい説明 2 件' })).toBeInTheDocument();
    cards.unmount();
    renderApp('/glossary');
    expect(await screen.findByRole('button', { name: 'バケットのくわしい説明 1 件' })).toBeInTheDocument();
  });

  it('読んでいる途中に、別のタブや同期で設定が変わっても、答えたその場の確認とフォーカスは残る', async () => {
    const check = '\n> **その場の確認**\n> どちらですか？\n>\n> - [x] 標準\n> - [ ] 低頻度\n>\n> よく読むためです。\n';
    useFakeContent(files({ [`lesson:${lesson.id}`]: { id: lesson.id, body: BODY + check, marks } }));
    const user = userEvent.setup();
    renderApp(`/lessons/${lesson.id}`);
    const answer = await screen.findByRole('button', { name: /低頻度/ });
    await user.click(answer);
    expect(document.querySelectorAll('.fact-mark')).toHaveLength(3);
    await act(async () => void (await db.events.add(hidden)));
    await waitFor(() => expect(document.querySelectorAll('.fact-mark')).toHaveLength(0));
    expect(answer).toHaveFocus();
    expect(answer).toHaveTextContent('あなたの答え');
    expect(screen.getByText('よく読むためです。')).toBeVisible();
  });
});

describe('問題の採点後の印', () => {
  const sentence = 'この文の説明です。';
  const base = makeQuestion({ id: 'saa-1.1-t-001', status: 'verified' });
  const q = makeQuestion({
    ...base, type: 'multiple', selectCount: 2,
    options: [...base.options, { id: 'e', text: 'もう一つの正解', correct: true, rationale: 'もう一つの正解になる理由です。' }],
    explanation: '  ' + sentence + '\n次の文です。\n\n' + sentence + ' ',
    factRefs: ['s3.c'],
    factLinks: {
      options: { b: ['s3.b', 's3.c'], e: ['s3.d'] },
      marks: [
        { start: 2, end: 2 + sentence.length, facts: ['s3.a'] },
        { start: 2 + sentence.length + '\n次の文です。\n\n'.length, end: 2 + 2 * sentence.length + '\n次の文です。\n\n'.length, facts: ['s3.b'] },
      ],
    },
  });
  const next = makeQuestion({ id: 'saa-1.1-t-002', factRefs: q.factRefs });
  const catalog = { services, 'catalog:s3': s3, 'catalog-index': { services: [s3], comparisons: [] } };
  const noMarks = () => {
    expect(document.querySelector('.fact-mark')).toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  };

  async function practice() {
    const paths: string[] = [];
    const data = makeContentFiles([q, next], catalog);
    setContentFetcher(async (path) => {
      paths.push(path);
      return structuredClone(data[path]);
    });
    const session: PracticeSession = {
      id: 'practice-links', kind: 'practice', mode: 'practice', title: '演習', questionIds: [q.id, next.id],
      index: 0, results: {}, createdAt: 1, updatedAt: 1,
    };
    await db.sessions.put(session);
    const user = userEvent.setup();
    renderApp('/session/practice-links');
    const choice = await screen.findByRole('checkbox', { name: /もう一つの正解/ });
    noMarks();
    await user.click(choice);
    noMarks();
    await user.click(screen.getByRole('checkbox', { name: /正しい選択肢/ }));
    await user.click(screen.getByRole('radio', { name: '確信' }));
    noMarks();
    await user.click(screen.getByRole('button', { name: '回答する' }));
    await screen.findByRole('heading', { name: '解説' });
    return { user, paths };
  }

  it('複数選択の採点後だけ、並べ替えた理由・文から開く。閉じると元の印に戻り、次の問題に残らない', async () => {
    const { user, paths } = await practice();
    expect(paths).not.toContain('catalog:s3.json');
    expect(document.querySelectorAll('.fact-mark')).toHaveLength(4);
    expect(document.querySelectorAll('.rationale .fact-mark')).toHaveLength(2);
    expect([...document.querySelectorAll('.explanation p')].map((p) => p.textContent)).toEqual([sentence + '\n次の文です。', sentence]);
    expect(screen.queryByRole('link', { name: '題 s3.c' })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/services/s3"]')).toHaveTextContent('Amazon S3');

    // このセッションでは b が E、e が C に並ぶ。
    const option = screen.getByRole('button', { name: '選択肢 E のくわしい説明（2 件）' });
    expect(option.closest('.option-review')).toHaveTextContent('誤りの選択肢1');
    await user.click(option);
    const sheet = await screen.findByRole('dialog', { name: 'この選択肢のくわしい説明' });
    expect(await within(sheet).findByText('本文 s3.b')).toBeInTheDocument();
    expect(within(sheet).getByText('本文 s3.c')).toBeInTheDocument();
    expect(document.querySelector('.fact-open')?.textContent).toBe(q.options[1]!.rationale);
    await user.click(within(sheet).getByRole('button', { name: '閉じる' }));
    expect(option).toHaveFocus();
    expect(document.querySelector('.fact-open')).toBeNull();

    const first = screen.getByRole('button', { name: '「この文の説明です。（1 つ目）」のくわしい説明（1 件）' });
    await user.click(first);
    const explanation = await screen.findByRole('dialog', { name: 'この文のくわしい説明' });
    expect(await within(explanation).findByText('本文 s3.a')).toBeInTheDocument();
    expect(document.querySelector('.fact-open')?.textContent).toBe(sentence);
    await user.keyboard('{Escape}');
    expect(first).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '次の問題へ' }));
    await user.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
    noMarks();
    await user.click(screen.getByRole('radio', { name: '確信' }));
    await user.click(screen.getByRole('button', { name: '回答する' }));
    expect(await screen.findByRole('link', { name: '題 s3.c' })).toHaveAttribute('href', '/services/s3?f=c');
    noMarks();
  });

  it('出さない設定では理由と解説の文字だけを残し、factRefs の事実へのリンクを出す', async () => {
    const hidden: SettingEvent = { type: 'setting', key: 'factMarks', value: false, eventId: 'ev-set-000002', deviceId: 'd', at: 1 };
    await db.events.add(hidden);
    await practice();
    noMarks();
    expect(document.querySelector('.explanation')?.textContent).toBe(sentence + '\n次の文です。' + sentence);
    expect(screen.getByText(q.options[4]!.rationale)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '題 s3.c' })).toHaveAttribute('href', '/services/s3?f=c');
  });

  it('説明を開いたまま「出さない」に変わると閉じ、「出す」に戻しても、押すまで開かない', async () => {
    const { user } = await practice();
    const setting = (value: boolean, at: number): SettingEvent => ({ type: 'setting', key: 'factMarks', value, eventId: `ev-set-00000${at}`, deviceId: 'd', at });
    await user.click(screen.getByRole('button', { name: '選択肢 E のくわしい説明（2 件）' }));
    await screen.findByRole('dialog');
    await act(async () => void (await db.events.add(setting(false, 3))));
    await waitFor(noMarks);
    await act(async () => void (await db.events.add(setting(true, 4))));
    await waitFor(() => expect(document.querySelectorAll('.fact-mark')).toHaveLength(4));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('模試の回答済み・一覧・見直し・提出確認には出さず、結果の解説から開く', async () => {
    const user = userEvent.setup();
    useFakeContent(makeContentFiles([{ ...q, pool: 'mockA' }], catalog));
    const now = Date.now();
    const session: MockSession = {
      id: 'mock-links', kind: 'mock', mockKind: 'mockA', title: '保留模試 A', questionIds: [q.id],
      index: 0, answers: {}, confidence: {}, flags: {}, timeSpent: {},
      startedAt: now, timeLimitMs: 600000, createdAt: now, updatedAt: now,
    };
    await db.sessions.put(session);
    renderApp('/mock/session/mock-links');
    await user.click(await screen.findByRole('checkbox', { name: /もう一つの正解/ }));
    await user.click(screen.getByRole('checkbox', { name: /正しい選択肢/ }));
    await user.click(await screen.findByText('問題一覧（回答済み 1 / 1）'));
    noMarks();
    await user.click(screen.getByRole('button', { name: '見直しへ' }));
    await screen.findByRole('heading', { name: '見直し' });
    noMarks();
    await user.click(screen.getByRole('button', { name: '提出する' }));
    noMarks();
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));
    await screen.findByRole('heading', { name: '全問の解説' });
    await user.click(document.querySelector('details.card summary')!);
    await user.click(screen.getByRole('button', { name: /選択肢 .*くわしい説明（1 件）/ }));
    const sheet = await screen.findByRole('dialog', { name: 'この選択肢のくわしい説明' });
    expect(await within(sheet).findByText('本文 s3.d')).toBeInTheDocument();
  });
});

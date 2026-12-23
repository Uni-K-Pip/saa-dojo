import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { DiagramRef } from '../components/DiagramRef';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb } from '../test/render';
import { clearContentCache, loadDocs, loadGlossary, loadManifest, setContentFetcher } from './loader';
import type { DocEntry, GlossaryEntry } from './types';

const GLOSSARY: GlossaryEntry[] = [
  { term: 'テスト用語', en: 'Test term', definition: 'テスト用の説明です。', services: [], related: [], status: 'verified' },
];
const doc = (body: string): DocEntry[] => [
  { id: 'cheatsheet-t', kind: 'cheatsheet', title: 'テストの早見表', order: 1, taskStatements: [], services: [], createdBy: 't', body, status: 'verified' },
];
const DIAGRAM = '図を読み込んでいます…';
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
// ブラウザーと同じ進み方で確かめるため、act を使わない（act の中で押すと、use() で待っている画面がテストの中では再開しないことがある）
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

let files: Record<string, unknown>;
let requests: string[];
const count = (path: string) => requests.filter((p) => p === path).length;

/** 一覧だけを差し替える（公開で、ファイルの名前が変わった形） */
function publish(path: string, name: string, body: unknown) {
  const manifest = files['manifest.json'] as { files: Record<string, unknown> };
  files['manifest.json'] = { ...manifest, files: { ...manifest.files, [name]: { path, hash: 'x', bytes: 1 } } };
  if (body !== undefined) files[path] = body;
}

describe('コンテンツの読み込みの失敗', () => {
  beforeEach(async () => {
    actEnv.IS_REACT_ACT_ENVIRONMENT = false;
    await resetDb();
    requests = [];
    files = makeContentFiles([makeQuestion({ id: 'saa-1.1-t-001' })]);
    // 本物の通信と同じく、少し待ってから答える（止まらない取り直しがあっても、テストが固まらない）
    setContentFetcher(async (path) => {
      requests.push(path);
      await new Promise((done) => setTimeout(done, 5));
      if (!(path in files)) throw new Error(`not found: ${path}`);
      return structuredClone(files[path]);
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    setContentFetcher(null);
    vi.unstubAllGlobals();
    actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('一覧（manifest.json）は毎回サーバーに確かめ、ほかのファイルはキャッシュを使う', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(url.endsWith('manifest.json') ? { files: { glossary: { path: 'glossary.new.json' } } } : [])));
    vi.stubGlobal('fetch', fetchMock);
    setContentFetcher(null);
    await loadGlossary();
    const [manifest, glossary] = fetchMock.mock.calls;
    expect(manifest?.[0]).toMatch(/manifest\.json$/);
    expect(manifest?.[1]?.cache).toBe('no-cache');
    expect(glossary?.[0]).toMatch(/glossary\.new\.json$/);
    expect(glossary?.[1]?.cache).toBeUndefined();
  });

  it('失敗したら誤りの画面を出し、要求を出し続けない', async () => {
    publish('glossary.old.json', 'glossary', undefined);
    renderApp('/glossary');
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('表示中に問題が起きました');
    const before = requests.length;
    await wait(200);
    expect(requests.length).toBe(before);
    expect(count('glossary.old.json')).toBeLessThanOrEqual(2);
  });

  it('「再試行」で一覧から取り直し、読めれば中身を出す', async () => {
    publish('glossary.old.json', 'glossary', undefined);
    renderApp('/glossary');
    const retry = await screen.findByRole('button', { name: '再試行' }, { timeout: 4000 });
    publish('glossary.new.json', 'glossary', GLOSSARY);
    (retry).click();
    expect(await screen.findByText('テスト用語')).toBeInTheDocument();
  });

  it('別の画面へ移って戻ると、一覧から取り直して読める', async () => {
    publish('glossary.old.json', 'glossary', undefined);
    renderApp('/glossary');
    await screen.findByRole('alert', {}, { timeout: 4000 });
    publish('glossary.new.json', 'glossary', GLOSSARY);
    (screen.getAllByRole('link', { name: /メニュー/ })[0]!).click();
    await screen.findByRole('heading', { name: 'メニュー', level: 1 });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    (screen.getAllByRole('link', { name: /用語集/ })[0]!).click();
    expect(await screen.findByText('テスト用語')).toBeInTheDocument();
  });

  it('本文の中の図の失敗は図だけに閉じ込め、要求を出し続けず、移って戻ると取り直す', async () => {
    publish('docs.json', 'docs', doc('本文です。\n\n![図](#/diagrams/dg-test)\n'));
    publish('dg-test.old.json', 'diagram:dg-test', undefined);
    renderApp('/docs/cheatsheet-t');
    expect(await screen.findByText('本文です。')).toBeInTheDocument();
    await waitFor(() => expect(count('dg-test.old.json')).toBeGreaterThanOrEqual(1));
    await waitFor(() => expect(screen.queryByText(DIAGRAM)).not.toBeInTheDocument(), { timeout: 4000 });
    const before = count('dg-test.old.json');
    await wait(200);
    expect(count('dg-test.old.json')).toBe(before);
    expect(before).toBeGreaterThanOrEqual(1);
    expect(before).toBeLessThanOrEqual(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    publish('dg-test.new.json', 'diagram:dg-test', null);
    (screen.getAllByRole('link', { name: /メニュー/ })[0]!).click();
    await screen.findByRole('heading', { name: 'メニュー', level: 1 });
    (screen.getAllByRole('link', { name: /早見表・ガイド/ })[0]!).click();
    (await screen.findByRole('link', { name: /テストの早見表/ })).click();
    await waitFor(() => expect(count('dg-test.new.json')).toBe(1));
  });

  it('移る前の画面の要求があとから失敗しても、戻ったときに取り直す', async () => {
    publish('docs.json', 'docs', doc('本文です。'));
    publish('glossary.old.json', 'glossary', undefined);
    renderApp('/menu');
    await screen.findByRole('heading', { name: 'メニュー', level: 1 });
    // 画面の外から始めた読み込みが、画面を移ったあとに失敗する
    let fail = () => {};
    const slow = new Promise<never>((_, reject) => { fail = () => reject(new Error('遅い失敗')); });
    setContentFetcher((path) => (path === 'glossary.old.json' ? slow : Promise.resolve(structuredClone(files[path]))));
    const early = loadGlossary().catch(() => 'failed');
    await wait(20);
    (screen.getAllByRole('link', { name: /早見表・ガイド/ })[0]!).click();
    await screen.findByText('テストの早見表');
    fail();
    expect(await early).toBe('failed');
    publish('glossary.new.json', 'glossary', GLOSSARY);
    await expect(loadGlossary()).resolves.toHaveLength(1);
  });

  it('同じ図を使う別の画面へ直接移っても、図を取り直す', async () => {
    function Pages() {
      const [id, setId] = useState('');
      return (
        <ErrorBoundary resetKey={id}>
          <button type="button" onClick={() => setId(id ? 'b' : 'a')}>画面 {id}</button>
          {id && <DiagramRef key={id} id="dg-test" />}
        </ErrorBoundary>
      );
    }
    publish('dg-test.old.json', 'diagram:dg-test', undefined);
    render(<Pages />);
    screen.getByRole('button').click();
    await waitFor(() => expect(count('dg-test.old.json')).toBeGreaterThanOrEqual(1));
    await waitFor(() => expect(screen.queryByText(DIAGRAM)).not.toBeInTheDocument());
    publish('dg-test.new.json', 'diagram:dg-test', null);
    screen.getByRole('button', { name: '画面 a' }).click();
    await screen.findByRole('button', { name: '画面 b' });
    await waitFor(() => expect(count('dg-test.new.json')).toBe(1));
  });

  it('取り直した一覧の版が変わっていたら、前の版で読んだものも取り直す', async () => {
    publish('docs.old.json', 'docs', doc('前の版'));
    publish('glossary.old.json', 'glossary', undefined);
    clearContentCache();
    expect((await loadDocs())[0]?.body).toBe('前の版');
    await expect(loadGlossary()).rejects.toThrow();
    publish('docs.new.json', 'docs', doc('次の版'));
    publish('glossary.new.json', 'glossary', GLOSSARY);
    files['manifest.json'] = { ...(files['manifest.json'] as object), contentHash: 'next' };
    await loadManifest();
    expect((await loadDocs())[0]?.body).toBe('次の版');
    const before = requests.length;
    await loadDocs();
    expect(requests.length).toBe(before);
  });

  it('一覧が一度読めなくても、画面を移れば読める', async () => {
    const manifest = files['manifest.json'];
    delete files['manifest.json'];
    renderApp('/glossary');
    await screen.findByRole('alert', {}, { timeout: 4000 });
    files['manifest.json'] = manifest;
    (screen.getAllByRole('link', { name: /メニュー/ })[0]!).click();
    await screen.findByRole('heading', { name: 'メニュー', level: 1 });
    await expect(loadManifest()).resolves.toHaveProperty('files');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseInlineChecks } from '../../../scripts/lib/inline-check.mjs';
import { loadArtifact, loadDiagram } from '../content/loader';
import type { ArtifactData, DiagramScene } from '../content/types';
import { hashString } from '../domain/rng';
import { Markdown } from './Markdown';

vi.mock('../content/loader', () => ({ loadDiagram: vi.fn(), loadArtifact: vi.fn() }));

const html = (md: string) => renderToStaticMarkup(createElement(Markdown, null, md));

describe('Markdown の囲み記事', () => {
  it('試験のポイント・ひっかけ注意を色付きの枠にする', () => {
    const out = html('> **試験のポイント**\n> 本文です。\n\n> **ひっかけ注意**\n> 注意です。\n\n> ふつうの引用');
    expect(out).toMatch(/<aside class="callout tip" aria-label="試験のポイント">\s*<p class="callout-title">試験のポイント<\/p>\s*<p>本文です。<\/p>/);
    expect(out).toMatch(/<aside class="callout trap" aria-label="ひっかけ注意">\s*<p class="callout-title">ひっかけ注意<\/p>\s*<p>注意です。<\/p>/);
    expect(out).toContain('<blockquote>');
  });

  it('見出しだけの段落と、コロン付きの見出しも扱う', () => {
    const out = html('> **ひっかけ注意：**\n>\n> 段落が分かれた本文');
    expect(out).toMatch(/<p class="callout-title">ひっかけ注意<\/p>\s*<p>段落が分かれた本文<\/p>/);
  });

  it('表を描画し、生の HTML は描画しない', () => {
    const out = html('| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script><b>太字</b>');
    expect(out).toContain('<table>');
    expect(out).toContain('<td>2</td>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<b>');
  });

  it('表の第 1 列の短いセル（6 字まで）にだけ、折り返さない印を付ける', () => {
    const out = html([
      '| 判断軸 | 決め手 |',
      '|---|---|',
      '| **可用性** | 短い |',
      '| コスト最適化 | 六字ちょうど |',
      '| 七字になる見出し | 長い |',
      '|  | 空のセル |',
    ].join('\n'));
    expect(out).toContain('<th class="cell-short">判断軸</th>');
    expect(out).toContain('<th>決め手</th>');
    expect(out).toContain('<td class="cell-short"><strong>可用性</strong></td>');
    expect(out).toContain('<td class="cell-short">コスト最適化</td>');
    expect(out).toContain('<td>七字になる見出し</td>');
    // 第 2 列は、短くても印を付けない。空のセルにも付けない
    expect(out).toContain('<td>短い</td>');
    expect(out).toContain('<td></td>');
    expect(out.match(/cell-short/g)).toHaveLength(3);
    // 3 列までの表だけ。4 列からは付けない
    expect(html('| 項目 | B | C |\n|---|---|---|\n| 前提 | 2 | 3 |').match(/cell-short/g)).toHaveLength(2);
    expect(html('| 項目 | B | C | D |\n|---|---|---|---|\n| 前提 | 2 | 3 | 4 |')).not.toContain('cell-short');
  });

  // 第 1 列にそれぞれの文字列を置いた表を描き、印が付いた文字列を返す
  const marked = (columns: number, firstCells: string[]) => {
    const row = (first: string) => `| ${[first, ...Array(columns - 1).fill('長い説明の文を置く列です')].join(' | ')} |`;
    const out = html([row('見出しの行は数えないほど長い'), `|${'---|'.repeat(columns)}`, ...firstCells.map(row)].join('\n'));
    return [...out.matchAll(/<td class="cell-short">([^<]*)<\/td>/g)].map((match) => match[1]);
  };

  it('2 列の表では、半角を 0.5 字と数えて 6 字まで印を付ける', () => {
    expect(marked(2, [
      'CloudFront', // 半角 10 字 = 5 字
      'ABCDEFGHIJKL', // 半角 12 字 = 6 字
      'ABCDEFGHIJKLM', // 半角 13 字 = 6.5 字
      '全角の六字だ', // 全角 6 字
      '全角では七字だ', // 全角 7 字
      'AWS の利用額', // 半角 4 字（空白を含む）と全角 4 字 = 6 字
      'AWS の利用料金', // 半角 4 字と全角 5 字 = 7 字
      'ﾊﾝｶｸｶﾅﾓﾊﾝﾌﾞﾝ', // 半角カナ 12 字 = 6 字
    ])).toEqual(['CloudFront', 'ABCDEFGHIJKL', '全角の六字だ', 'AWS の利用額', 'ﾊﾝｶｸｶﾅﾓﾊﾝﾌﾞﾝ']);
  });

  it.each([1, 3])('%i 列の表では、半角も 1 字と数える', (columns) => {
    expect(marked(columns, ['Lambda', 'AWS KMS', 'CloudFront', '全角の六字だ'])).toEqual(['Lambda', '全角の六字だ']);
  });

  it('4 列以上の表には印を付けない', () => {
    expect(marked(4, ['AWS', 'CloudFront', '全角の六字だ'])).toEqual([]);
  });

  it('外部リンクは新しいタブで開く', () => {
    const out = html('[AWS](https://docs.aws.amazon.com/)');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });
});

describe('Markdown の図の参照', () => {
  const scene: DiagramScene = {
    id: 'dg-test', type: 'architecture', title: '表示する構成図', alt: '図の最初の説明です。図の次の説明です。',
    width: 328, height: 100, status: 'pending', boxes: [], nodes: [], edges: [],
    steps: [{ text: '段階の説明です。', focus: [], edges: [], marks: [], reveal: [], badgeAt: null }],
  };

  it('段落の画像 1 つを図、キャプション、指定の段階に置き換えます', async () => {
    const data = Promise.resolve(scene);
    vi.mocked(loadDiagram).mockReturnValue(data);
    await act(async () => {
      render(createElement(Markdown, null, '![図のキャプション](#/diagrams/dg-test?step=1)'));
    });
    const image = await screen.findByRole('img', { name: scene.title });
    expect(image).toHaveAccessibleDescription(scene.alt);
    expect(image.closest('figure')?.parentElement?.tagName).toBe('DIV');
    expect(screen.getByText('図のキャプション').tagName).toBe('FIGCAPTION');
    expect(screen.getByText('段階 1 / 全 1。段階の説明です。')).toBeVisible();
    expect(screen.queryByRole('button', { name: '次へ' })).not.toBeInTheDocument();
    expect(screen.queryByText('すべての段階を文章で読む')).not.toBeInTheDocument();
    const summary = screen.getByText('図の内容を文章で読む');
    expect(summary.tagName).toBe('SUMMARY');
    await userEvent.click(summary);
    expect(within(summary.closest('details')!).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '図の最初の説明です。', '図の次の説明です。',
    ]);
    expect(loadDiagram).toHaveBeenCalledWith('dg-test');
  });

  it('文の途中の図の画像だけをリンクにし、ほかの画像も出します', () => {
    render(createElement(Markdown, null, '次の ![構成を見る](#/diagrams/dg-test?step=1) と ![別の画像](example.png) を見ます。'));
    expect(screen.getByRole('link', { name: '図: 構成を見る' })).toHaveAttribute('href', '#/diagrams/dg-test?step=1');
    expect(screen.getByRole('img', { name: '別の画像' })).toHaveAttribute('src', 'example.png');
  });

  it('図がない（ビルドが未検証・要修正・却下の図を出力から除いた）ときは、本文だけを表示します', async () => {
    const missing = Promise.resolve(null);
    vi.mocked(loadDiagram).mockReturnValue(missing);
    await act(async () => {
      render(createElement(Markdown, null, '本文です。\n\n![省かれた図](#/diagrams/dg-missing)'));
    });
    expect(screen.getByText('本文です。')).toBeVisible();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText('図を読み込んでいます…')).not.toBeInTheDocument();
    expect(screen.queryByText('省かれた図')).not.toBeInTheDocument();
  });

  it('図の読み込みに失敗しても、図だけを省いて本文を残します', async () => {
    const failed = Promise.reject(new Error('通信できません'));
    failed.catch(() => undefined);
    vi.mocked(loadDiagram).mockReturnValue(failed);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => {
      render(createElement(Markdown, null, '本文です。\n\n![読めない図](#/diagrams/dg-broken)\n\n続きの本文です。'));
    });
    spy.mockRestore();
    expect(screen.getByText('本文です。')).toBeVisible();
    expect(screen.getByText('続きの本文です。')).toBeVisible();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('段階のある図では段階の一覧を出し、元の全文は読み上げに使います', async () => {
    vi.mocked(loadDiagram).mockReturnValue(Promise.resolve(scene));
    await act(async () => {
      render(createElement(Markdown, null, '![図](#/diagrams/dg-test)'));
    });
    const image = await screen.findByRole('img', { name: scene.title });
    expect(image).toHaveAccessibleDescription(scene.alt);
    expect(screen.getByText(scene.alt)).toHaveClass('visually-hidden');
    expect(screen.queryByText('図の内容を文章で読む')).not.toBeInTheDocument();
    expect(screen.getByText('すべての段階を文章で読む')).toBeVisible();
  });

  it('検証済みでない図には、本文の中でも「未検証」の札を出します', async () => {
    vi.mocked(loadDiagram).mockReturnValue(Promise.resolve(scene));
    await act(async () => {
      render(createElement(Markdown, null, '![図](#/diagrams/dg-test)'));
    });
    await screen.findByRole('img', { name: scene.title });
    expect(screen.getByText('未検証')).toHaveClass('badge', 'pending');
  });

  it('検証済みの図には札を出しません', async () => {
    vi.mocked(loadDiagram).mockReturnValue(Promise.resolve({ ...scene, status: 'verified' }));
    await act(async () => {
      render(createElement(Markdown, null, '![図](#/diagrams/dg-test)'));
    });
    await screen.findByRole('img', { name: scene.title });
    expect(screen.queryByText('未検証')).not.toBeInTheDocument();
  });
});

describe('Markdown の実物の参照', () => {
  const item: ArtifactData = {
    id: 'ar-test', title: '実物の題です', kind: 'sg-rules', kindLabel: 'セキュリティグループのルール', format: 'text', status: 'pending',
    lines: [{ indent: 0, text: '一行目の設定', marks: [1], starts: [1] }],
    notes: [{ n: 1, text: '注目点の説明です。', where: '1 行目' }],
  };

  it('段落の画像 1 つを、その位置に実物として出します', async () => {
    vi.mocked(loadArtifact).mockReturnValue(Promise.resolve(item));
    await act(async () => {
      render(createElement(Markdown, null, '本文です。\n\n![実物のキャプション](#/artifacts/ar-test)'));
    });
    expect(await screen.findByText('実物のキャプション')).toHaveProperty('tagName', 'FIGCAPTION');
    expect(screen.getByRole('group', { name: 'セキュリティグループのルールの本体' })).toHaveTextContent('一行目の設定');
    expect(screen.getByText('未検証')).toHaveClass('badge', 'pending');
    expect(loadArtifact).toHaveBeenCalledWith('ar-test');
  });

  it('文の途中の実物の画像はリンクにします', () => {
    render(createElement(Markdown, null, '次の ![設定を見る](#/artifacts/ar-test) を読みます。'));
    expect(screen.getByRole('link', { name: '実物: 設定を見る' })).toHaveAttribute('href', '#/artifacts/ar-test');
  });

  it('実物がない（出力から除かれた）ときは、本文だけを表示します', async () => {
    vi.mocked(loadArtifact).mockReturnValue(Promise.resolve(null));
    await act(async () => {
      render(createElement(Markdown, null, '本文です。\n\n![省かれた実物](#/artifacts/ar-missing)\n\n続きです。'));
    });
    expect(screen.getByText('本文です。')).toBeVisible();
    expect(screen.getByText('続きです。')).toBeVisible();
    expect(screen.queryByText('省かれた実物')).not.toBeInTheDocument();
    expect(screen.queryByText('実物を読み込んでいます…')).not.toBeInTheDocument();
  });
});

describe('Markdown のその場の確認', () => {
  const example = [
    '> **その場の確認**',
    '> **保存**できますか？',
    '>',
    '> - [ ] できません',
    '> * [X] できます',
    '>',
    '> 保存する仕組みがあるからです。',
  ].join('\n');

  it('選んだ後だけ答えと理由を出し、回答を渡して、もう一度選べます', async () => {
    const user = userEvent.setup();
    const onCheckAnswer = vi.fn();
    const { rerender, unmount } = render(createElement(Markdown, { onCheckAnswer, children: example }));
    const check = within(screen.getByRole('region', { name: 'その場の確認' }));
    expect(check.getByText('保存', { selector: 'strong' })).toBeVisible();
    expect(check.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(check.queryByText('正解')).not.toBeInTheDocument();
    expect(check.queryByText('保存する仕組みがあるからです。')).not.toBeInTheDocument();
    await user.click(check.getByRole('button', { name: 'できません' }));
    expect(check.getByText('あなたの答え')).toBeVisible();
    expect(check.getByText('正解')).toBeVisible();
    expect(check.getByText('不正解です。')).toBeVisible();
    expect(check.getByText('保存する仕組みがあるからです。')).toBeVisible();
    // 押したボタンはフォーカスを持ったまま、もう押せない（aria-disabled）
    expect(check.getByRole('button', { name: /できません/ })).toHaveFocus();
    expect(check.getByRole('button', { name: /できません/ })).toHaveAttribute('aria-disabled', 'true');
    expect(check.getByRole('button', { name: /^できます/ })).toHaveAttribute('aria-disabled', 'true');
    await user.click(check.getByRole('button', { name: /^できます/ }));
    expect(onCheckAnswer).toHaveBeenCalledTimes(1);
    expect(onCheckAnswer).toHaveBeenNthCalledWith(1, { checkId: 'c5e320e13', choice: 1, correct: false });
    rerender(createElement(Markdown, { onCheckAnswer: (a) => onCheckAnswer(a), children: example }));
    expect(check.getByText('不正解です。')).toBeVisible();
    await user.click(check.getByRole('button', { name: 'もう一度' }));
    expect(check.queryByText('保存する仕組みがあるからです。')).not.toBeInTheDocument();
    expect(check.getByRole('button', { name: 'できません' })).toHaveFocus();
    await user.click(check.getByRole('button', { name: 'できます' }));
    expect(check.getByText('正解です。')).toBeVisible();
    expect(onCheckAnswer).toHaveBeenNthCalledWith(2, { checkId: 'c5e320e13', choice: 2, correct: true });
    unmount();
    render(createElement(Markdown, { onCheckAnswer, children: example }));
    expect(screen.queryByText('正解です。')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'できます' })).not.toHaveAttribute('aria-disabled');
  });

  it.each([
    example.replace('[X]', '[ ]'),
    example.replace('> 保存する仕組みがあるからです。', ''),
    example.replace('> * [X]', '> 別の行です。\n> * [X]'),
  ])('形の崩れた確認はふつうの引用を残します（%#）', (markdown) => {
    const { container } = render(createElement(Markdown, null, markdown));
    expect(screen.queryByRole('region', { name: 'その場の確認' })).not.toBeInTheDocument();
    expect(container.querySelector('blockquote')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('確認の回答に検査の questionKey から作った checkId を渡します', async () => {
    const markdown = example.replace('**保存**できますか？', '![データ](example.png)を `snake_case` に保存できますか？');
    const [{ questionKey }] = parseInlineChecks(markdown);
    expect(questionKey).toBe('データを snake_case に保存できますか？');
    const checkId = `c${hashString(questionKey).toString(16).padStart(8, '0')}`;
    const onCheckAnswer = vi.fn();
    render(createElement(Markdown, { onCheckAnswer, children: markdown }));
    expect(screen.getByRole('img', { name: 'データ' })).toBeVisible();
    await userEvent.setup().click(screen.getByRole('button', { name: 'できます' }));
    expect(onCheckAnswer).toHaveBeenCalledWith({ checkId, choice: 2, correct: true });
  });

  it('引用記号のない直後の行は回答前も本文に表示します', () => {
    render(createElement(Markdown, null, `${example}\n引用の外にある本文です。`));
    expect(screen.getByText('引用の外にある本文です。')).toBeVisible();
    expect(screen.queryByText('保存する仕組みがあるからです。')).not.toBeInTheDocument();
  });
});

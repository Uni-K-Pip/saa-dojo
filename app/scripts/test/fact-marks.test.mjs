// 「くわしい説明」の印の置き方（小さな本文と、リポジトリの全部の教材）
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { existingMaterialItems } from '../../../scripts/lib/material-status.mjs';
import { placeQuestionMarks } from '../../../scripts/lib/question-marks.mjs';
import { sentenceMarkNames } from '../../src/components/fact-marks.mjs';
import { MARKED_SECTIONS } from '../../../scripts/lib/fact-links.mjs';
import * as schema from '../../../scripts/lib/schema.mjs';
import { Markdown } from '../../src/components/Markdown';
import { parseContent, readContentFiles } from '../lib/content-build.mjs';
import { factMarkProblems } from '../lib/markdown-crosscheck.mjs';

vi.mock('../../src/content/loader', () => ({
  loadDiagram: () => Promise.resolve(null), loadArtifact: () => Promise.resolve(null),
  loadServices: () => Promise.resolve([]), loadCatalogEntry: () => Promise.resolve(null),
}));

const render = (body, marks) => {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(createElement(Markdown, { marks }, body));
  return root;
};
const FACTS = ['s3.a'];
/** 本文の text の始めから終わりまでの印 */
const mark = (body, text, from = 0) => {
  const start = body.indexOf(text, from);
  return { start, end: start + text.length, facts: FACTS };
};
/** 描いた画面の文字（印は「＋」にする） */
const outline = (root) => {
  for (const button of root.querySelectorAll('.fact-mark-join')) button.replaceWith('＋');
  return root.textContent.replace(/\s+/g, ' ').trim();
};
/** 読み上げの名前の、印ごとに違う所 */
const namesOf = (root) => [...root.querySelectorAll('button')].map((button) => /^「(.*)」のくわしい説明/.exec(button.getAttribute('aria-label'))[1]);
const wrapped = (root) => [...root.querySelectorAll('.markdown span')].filter((span) => !span.className).map((span) => span.textContent);

describe('文の印', () => {
  it('文の終わりに印を置き、その文だけを包む', () => {
    const body = '一つ目の文です。二つ目の文です。三つ目。';
    const root = render(body, [mark(body, '一つ目の文です。'), mark(body, '三つ目。')]);
    expect(wrapped(root)).toEqual(['一つ目の文です。', '三つ目。']);
    expect(root.querySelectorAll('button')[0]).toHaveAccessibleName('「一つ目の文です。」のくわしい説明（1 件）');
    expect(outline(root)).toBe('一つ目の文です。＋二つ目の文です。三つ目。＋');
  });

  it('強調で終わる文では、強調の外に置く。強調の途中の文では、強調の中に置く', () => {
    const body = '**大事な点です。続きです。**';
    const root = render(body, [mark(body, '大事な点です。'), mark(body, '続きです。')]);
    const [inner, outer] = root.querySelectorAll('.fact-mark-join');
    expect(inner.closest('strong')).not.toBeNull();
    expect(outer.closest('strong')).toBeNull();
    expect(outer.previousElementSibling.tagName).toBe('STRONG');
  });

  it('強調・リンク・コードをまたぐ文を、またいだ全部で包む。リンクの中には置かない', () => {
    const body = '前の文。`Get*` は **読み取り** で、[図鑑の説明。](#/services/s3)後ろの文。';
    const at = body.indexOf('](');
    const root = render(body, [{ start: body.indexOf('Get'), end: at, facts: FACTS }]);
    expect(wrapped(root)).toEqual(['Get*', ' は ', '読み取り', ' で、', '図鑑の説明。']);
    const join = root.querySelector('.fact-mark-join');
    expect(join.closest('a')).toBeNull();
    expect(join.previousElementSibling.tagName).toBe('A');
    expect(outline(root)).toBe('前の文。Get* は 読み取り で、図鑑の説明。＋後ろの文。');
  });

  it('コードの両端の空白（表示では除かれる）があっても位置がずれない', () => {
    const body = '名前は `` a`b `` です。次の文です。最後は ` x `';
    const marks = [mark(body, '名前は `` a`b `` です。'), { start: body.indexOf('最後'), end: body.length - 2, facts: FACTS }];
    expect(factMarkProblems(body, marks)).toEqual([]);
    const root = render(body, marks);
    expect(wrapped(root)).toEqual(['名前は ', 'a`b', ' です。', '最後は ', 'x']);
    expect(outline(root)).toBe('名前は a`b です。＋次の文です。最後は x＋');
  });

  it('読み上げの名前は、強調やリンクをまたいだ文の終わりの 12 字', () => {
    const body = '保存先は、**読み取り** の頻度と [料金](#/services/s3) で選びます。';
    expect(render(body, [mark(body, body)]).querySelector('button')).toHaveAccessibleName('「…度と 料金 で選びます。」のくわしい説明（1 件）');
  });

  it('同じ名前になる文だけ、区別できるまで字数を延ばす', () => {
    const body = '東京の保存先は、料金と頻度で選んでください。\n\n大阪の保存先は、料金と頻度で選んでください。\n\n別の文です。';
    const marks = body.split('\n\n').map((text) => mark(body, text));
    expect(namesOf(render(body, marks))).toEqual(['東京の保存先は、料金と頻度で選んでください。', '大阪の保存先は、料金と頻度で選んでください。', '別の文です。']);
    const twice = '同じ文です。\n\n同じ文です。';
    expect(namesOf(render(twice, [mark(twice, '同じ文です。'), mark(twice, '同じ文です。', 1)]))).toEqual(['同じ文です。（1 つ目）', '同じ文です。（2 つ目）']);
  });

  it('文字参照、エスケープ、絵文字、途中の改行があっても位置がずれない', () => {
    const body = '- 記号は A &amp; B と \\*星\\* と 👍 です。\n  次の行の文です。\n- 別の項目です。';
    const marks = ['記号は A &amp; B と \\*星\\* と 👍 です。', '次の行の文です。', '別の項目です。'].map((text) => mark(body, text));
    const root = render(body, marks);
    expect(factMarkProblems(body, marks)).toEqual([]);
    expect(wrapped(root)).toEqual(['記号は A & B と *星* と 👍 です。', '次の行の文です。', '別の項目です。']);
    expect(outline(root)).toBe('記号は A & B と *星* と 👍 です。＋ 次の行の文です。＋ 別の項目です。＋');
  });

  it('囲み記事の文に置き、題の扱いは変えない', () => {
    const body = '> **試験のポイント**\n> 一つ目の文です。\n> 二つ目の文です。';
    const marks = [mark(body, '一つ目の文です。'), mark(body, '二つ目の文です。')];
    expect(factMarkProblems(body, marks)).toEqual([]);
    const aside = render(body, marks).querySelector('aside.callout.tip');
    expect(aside.querySelector('.callout-title').textContent).toBe('試験のポイント');
    expect(outline(aside)).toBe('試験のポイント 一つ目の文です。＋ 二つ目の文です。＋');
  });
});

describe('表の行の印', () => {
  const body = '| 保存先 | 用途 |\n|---|---|\n| **標準** | よく読む |\n| 低頻度 | 月に 1 回 |';
  const row = (line, cell) => {
    const start = body.indexOf(line);
    return { row: true, start, end: start + line.length, at: body.indexOf(cell, start) + cell.length, facts: FACTS };
  };
  it('第 1 列のセルの終わりに置く。短いセルの折り返さない印は残る', () => {
    const marks = [row('| **標準** | よく読む |', '標準'), row('| 低頻度 | 月に 1 回 |', '低頻度')];
    expect(factMarkProblems(body, marks)).toEqual([]);
    const root = render(body, marks);
    expect([...root.querySelectorAll('td:first-child')].map((cell) => [cell.className, cell.querySelectorAll('button').length])).toEqual([['cell-short', 1], ['cell-short', 1]]);
    expect(root.querySelector('button')).toHaveAccessibleName('「標準」のくわしい説明（1 件）');
    expect(root.querySelector('strong button')).toBeNull();
  });

  it('同じ名前の行だけ、次の列の文字を足して区別する', () => {
    const lines = ['| 通信 | 東京の仮想ネットワークを作って使う |', '| 通信 | 分散 |', '| 保存 | 分散 |'];
    const source = `| 分類 | 用途 |\n|---|---|\n${lines.join('\n')}`;
    const marks = lines.map((line) => ({ ...mark(source, line), row: true, at: source.indexOf(line) + 4 }));
    expect(factMarkProblems(source, marks)).toEqual([]);
    expect(namesOf(render(source, marks))).toEqual(['通信、東京の仮想ネットワークを…', '通信、分散', '保存']);
  });

  it('見出しの行、行の一部だけの範囲、第 1 列でない位置は断る', () => {
    expect(factMarkProblems(body, [row('| 保存先 | 用途 |', '保存先')])).toEqual([expect.stringMatching(/表の行/)]);
    expect(factMarkProblems(body, [row('| 低頻度 | 月に', '低頻度')])).toEqual([expect.stringMatching(/行の全体と合いません/)]);
    expect(factMarkProblems(body, [row('| 低頻度 | 月に 1 回 |', '月に 1 回')])).toEqual([expect.stringMatching(/第 1 列/)]);
  });
});

describe('置けない印', () => {
  const check = '> **その場の確認**\n> 保存先はどれですか。\n> - [x] 標準です。\n> - [ ] 低頻度です。\n>\n> 理由の文です。';
  it.each([
    ['見出し', '## 見出しです。\n\n本文です。', '見出しです。'],
    ['その場の確認', check, '理由の文です。'],
    ['コードの枠', '```\nコードです。\n```', 'コードです。'],
    ['囲み記事の題', '> **ひっかけ注意**\n> 本文です。', 'ひっかけ注意'],
    ['図の題', '![図の題です。](#/diagrams/dg-a)', '図の題です。'],
  ])('%s: 理由を返し、画面では飛ばしてほかの印を置く', (_name, body, text) => {
    const source = `${body}\n\n最後の文です。`;
    const marks = [mark(source, text), mark(source, '最後の文です。')];
    expect(factMarkProblems(source, marks)).toHaveLength(1);
    const root = render(source, marks);
    expect(root.querySelectorAll('button.fact-mark')).toHaveLength(1);
    expect(outline(root).endsWith('最後の文です。＋')).toBe(true);
  });

  it('文の途中から始まる範囲は断る。前の文の終わりの閉じ括弧の直後は通す', () => {
    const body = '一つ目（括弧の中です。）二つ目の文です。';
    expect(factMarkProblems(body, [mark(body, '二つ目の文です。')])).toEqual([]);
    expect(factMarkProblems(body, [mark(body, 'つ目の文です。')])).toEqual([expect.stringMatching(/文の途中/)]);
    const callout = '> **ひっかけ注意**\n> 注意の文です。';
    expect(factMarkProblems(callout, [mark(callout, '意の文です。')])).toEqual([expect.stringMatching(/文の途中/)]);
  });

  it('閉じ括弧の直前で終わる印と、閉じ括弧から始まる印は断り、括弧まで含めた印は通す', () => {
    const body = '【保存します。】続けます。';
    expect(factMarkProblems(body, [mark(body, '【保存します。')])).toEqual([expect.stringMatching(/終わりの位置が文の途中/)]);
    expect(factMarkProblems(body, [mark(body, '】続けます。')])).toEqual([expect.stringMatching(/始めの位置が文の途中/)]);
    const whole = mark(body, '【保存します。】');
    expect(factMarkProblems(body, [whole])).toEqual([]);
    expect(outline(render(body, [whole]))).toBe('【保存します。】＋続けます。');
  });

  it('句点と閉じ括弧の間に空白があっても、括弧の手前で終わる印は断る', () => {
    const body = '「保存します。 」続けます。';
    expect(factMarkProblems(body, [mark(body, '「保存します。')])).toEqual([expect.stringMatching(/閉じ括弧の直前/)]);
    expect(factMarkProblems(body, [mark(body, '「保存します。 」'), mark(body, '続けます。')])).toEqual([]);
  });

  it('強調の直後に閉じ括弧が続くときも、画面の文字で終わりを確かめる', () => {
    const body = '「**保存します。**」続けます。';
    expect(factMarkProblems(body, [mark(body, '「**保存します。')])).toEqual([expect.stringMatching(/閉じ括弧の直前/)]);
    expect(factMarkProblems(body, [mark(body, '「**保存します。**」')])).toEqual([]);
  });

  it('コードの途中で終わる文のように、印を足せない位置は断る', () => {
    const body = '`説明です。補足です。`';
    expect(factMarkProblems(body, [mark(body, '説明です。')])).toEqual([expect.stringMatching(/1 つだけ置ける位置/)]);
    expect(factMarkProblems(body, [mark(body, '説明です。補足です。')])).toEqual([]);
  });

  it('強調の閉じ記号を含む終わりと、途中の字でない位置は断る', () => {
    const body = '**大事な点です。** 続き。';
    expect(factMarkProblems(body, [mark(body, '大事な点です。**')])).toHaveLength(1);
    expect(factMarkProblems(body, [mark(body, '**大事な点です。')])).toHaveLength(1);
  });
});

describe('問題の解説の段落と印', () => {
  it('絵文字は UTF-16 で位置を数え、閉じ括弧の後から文をまとめられる。段落内の改行は残す', () => {
    const first = '「絵文字です😀！」';
    const next = 'この文です。\n次の文です。';
    const text = ' \n ' + first + '  ' + next + ' \n\n\n　別の段落です。　\n\n ';
    const result = placeQuestionMarks(text, [mark(text, first), mark(text, next)]);
    expect(result.problems).toEqual([]);
    expect(result.paragraphs).toEqual([
      [{ text: first, index: 0 }, { text: '  ' }, { text: next, index: 1 }],
      [{ text: '別の段落です。' }],
    ]);
    expect(placeQuestionMarks(text, [{ start: 3, end: text.indexOf('😀') + 1 }]).problems).toHaveLength(1);
  });

  it('箇条書きの行では、行の頭から始められる。行の途中からは始められない', () => {
    const text = '次の順に選びます。\n・一つ目の条件\n  ・二つ目の条件。続き';
    const { problems, paragraphs } = placeQuestionMarks(text, [mark(text, '・一つ目の条件'), mark(text, '・二つ目の条件。'), mark(text, '続き')]);
    expect(problems).toEqual([]);
    expect(paragraphs[0].map((p) => p.text)).toEqual(['次の順に選びます。\n', '・一つ目の条件', '\n  ', '・二つ目の条件。', '続き']);
    for (const part of ['一つ目の条件', '条件\n', '順に選びます。']) {
      const start = text.indexOf(part);
      expect(placeQuestionMarks(text, [{ start, end: start + part.trimEnd().length }]).problems).toHaveLength(1);
    }
  });

  it('文末が同じなら名前を延ばし、同じ文は順に番号を付ける', () => {
    const suffix = '同じ文字が十二字続きます。';
    const a = '一番目の' + suffix;
    const b = '二番目の' + suffix;
    expect(sentenceMarkNames([a, b, a])).toEqual([a + '（1 つ目）', b, a + '（2 つ目）']);
  });
});

describe('リポジトリの教材', () => {
  let content;
  beforeAll(() => {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../content/saa-c03');
    content = parseContent(readContentFiles(repo), schema);
  });

  it('全問題の印なしの解説は、これまでの Paragraphs と段落ごとに 1 字も違わない', () => {
    expect(content.questions.length).toBeGreaterThan(0);
    for (const { data: q } of content.questions) {
      const before = q.explanation.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const { paragraphs } = placeQuestionMarks(q.explanation);
      expect(paragraphs.map((parts) => parts.map((p) => p.text).join('')), q.id).toEqual(before);
    }
  });

  it('全部の印が画面に出て、印を除いた画面は、印のない画面と 1 字も違わない', () => {
    expect(content.errors).toEqual([]);
    const items = existingMaterialItems(content);
    const counted = ['.inline-check', '.inline-check-option', 'aside.callout', 'table', 'tr', 'td', 'li', 'p', 'h2', 'h3', 'a', 'code', 'strong', '.cell-short'];
    let materials = 0;
    for (const section of MARKED_SECTIONS) {
      for (const { data, body } of items[section]) {
        materials++;
        const marks = content.checkedFactLinks[section].get(data.id) ?? [];
        const before = render(body);
        const after = render(body, marks);
        const buttons = [...after.querySelectorAll('button.fact-mark')];
        expect(buttons.map((button) => Number(button.dataset.factMark)).sort((a, b) => a - b), data.id).toEqual(marks.map((_mark, i) => i));
        expect(after.querySelectorAll('.inline-check button.fact-mark, a button, h2 button, h3 button, pre button, .callout-title button'), data.id).toHaveLength(0);
        for (const join of after.querySelectorAll('.fact-mark-join')) join.remove();
        expect(after.textContent === before.textContent, `${data.id} の文字が変わった`).toBe(true);
        const shape = (root) => counted.map((selector) => `${selector} ${root.querySelectorAll(selector).length}`);
        expect(shape(after), data.id).toEqual(shape(before));
        // 包みを外すと、属性と並びまで同じ
        for (const span of [...after.querySelectorAll('span:not([class])')]) span.replaceWith(...span.childNodes);
        const root = after.querySelector('.markdown > div');
        if (root && marks.length) root.replaceWith(...root.childNodes);
        after.normalize();
        before.normalize();
        expect(after.innerHTML === before.innerHTML, `${data.id} の形が変わった`).toBe(true);
      }
    }
    expect(materials).toBe(items.lessons.length + items.cheatsheets.length + items.guides.length);
  });
});

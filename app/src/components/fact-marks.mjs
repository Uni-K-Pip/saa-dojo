// 「くわしい説明」の印を、本文の構文木の、データが指す位置に置きます。画面（Markdown.tsx）とビルドの検査が同じ物を使います。
// 本文の文字は変えません。文は、説明する範囲を色付け用の要素で包み、終わりの文字のすぐ後ろに印を足します。
// 表は、行に番号を付け、第 1 列のセルの終わりに印を足します。
// 位置は、front matter を除いた本文の文字列の、文字の位置（UTF-16）です。
import { isInlineCheckBlockquote, parseInlineChecks } from '../../../scripts/lib/inline-check.mjs';
import { CLOSING_BRACKET, SENTENCE_END } from '../../../scripts/lib/question-marks.mjs';
import { calloutOf } from './markdown-callouts.mjs';

const REFERENCES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' };
// 強調と取り消し線は、終わりに来た印を外へ出します。リンクの中には押せる物を置けないので、どこにあっても外へ出します。
const EMPHASIS = new Set(['strong', 'emphasis', 'delete']);
const isBlank = (char) => /\s/.test(char);
const NAME_LENGTH = 12;

const charsIn = (text) => [...text.replace(/\s+/g, ' ').trim()];

/** 読み上げの名前の候補。文の終わりの 12 字から、12 字ずつ延ばす */
function sentenceNames(text) {
  const chars = charsIn(text);
  return Array.from({ length: Math.ceil(chars.length / NAME_LENGTH) }, (_, i) => {
    const length = NAME_LENGTH * (i + 1);
    return chars.length <= length ? chars.join('') : `…${chars.slice(-length).join('')}`;
  });
}

/** 読み上げの名前の候補。行の名前（第 1 列の全部）に、次の列の始めの 12 字を 1 列ずつ足す */
function rowNames(cells) {
  const [first, ...rest] = cells.map(charsIn);
  const heads = rest.filter((chars) => chars.length).map((chars) => chars.slice(0, NAME_LENGTH).join('') + (chars.length > NAME_LENGTH ? '…' : ''));
  return [first.join(''), ...heads.map((_, i) => [first.join(''), ...heads.slice(0, i + 1)].join('、'))];
}

/** 1 つの教材の中で名前が重なる印だけ、重ならなくなるまで次の候補に替える（names の先頭が、使う名前） */
function separateNames(ranges) {
  for (let changed = true; changed;) {
    const count = new Map();
    for (const { names } of ranges) count.set(names[0], (count.get(names[0]) ?? 0) + 1);
    changed = false;
    for (const { names } of ranges) {
      if (count.get(names[0]) < 2 || names.length < 2) continue;
      names.shift();
      changed = true;
    }
  }
  // 同じ文が 2 回出るときのように、候補を使い切っても同じなら、本文の順の番号を足す
  const same = ranges.map(({ names: [name] }) => ranges.filter(({ names }) => names[0] === name));
  ranges.forEach((range, i) => { if (same[i].length > 1) range.names = [`${range.names[0]}（${same[i].indexOf(range) + 1} つ目）`]; });
}

/** 問題の解説でも、Markdown と同じ決まりで文の名前を付ける。 */
export function sentenceMarkNames(sentences) {
  const ranges = sentences.map((text) => ({ names: sentenceNames(text) }));
  separateNames(ranges);
  return ranges.map(({ names }) => names[0]);
}

function decode(reference) {
  const body = reference.slice(1, -1);
  if (body[0] !== '#') return REFERENCES[body];
  const code = /^#x/i.test(body) ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
}

/**
 * 構文木の文字（value）の 1 字ずつが、本文のどこから来たか。戻り値は [{ start, end }]（value と同じ長さ）。
 * エスケープ、文字参照、行の頭の字下げと引用の記号のように、本文にだけある記号は飛ばします。対応が取れなければ null。
 */
function sourceSpans(node, source) {
  let i = node.position?.start.offset;
  let limit = node.position?.end.offset;
  if (i === undefined || limit === undefined) return null;
  const code = node.type === 'inlineCode';
  const { value } = node;
  if (code) {
    const ticks = /^`+/.exec(source.slice(i, limit))[0].length;
    i += ticks;
    limit -= ticks;
    // 両端に 1 つずつある空白は、表示では除かれます
    if (limit - i === value.length + 2) i++;
  }
  const spans = [];
  for (let j = 0; j < value.length;) {
    if (i >= limit) return null;
    const char = value[j];
    if (char === '\n' || (code && char === ' ' && source[i] === '\n')) {
      while (source[i] === ' ' || source[i] === '\t') i++;
      if (source[i] !== '\n') return null;
      spans.push({ start: i, end: i + 1 });
      i++;
      j++;
      // 次の行の頭の、字下げと引用の記号
      i += /^[ \t]*(?:>[ \t]*)*/.exec(source.slice(i, limit))[0].length;
      continue;
    }
    if (!code && source[i] === '\\' && source[i + 1] === char && /[!-/:-@[-`{-~]/.test(char)) {
      spans.push({ start: i, end: i + 2 });
      i += 2;
      j++;
      continue;
    }
    const reference = !code && source[i] === '&' ? /^&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[A-Za-z][A-Za-z\d]*);/.exec(source.slice(i, limit))?.[0] : undefined;
    const decoded = reference && decode(reference);
    if (decoded && value.startsWith(decoded, j)) {
      for (let k = 0; k < decoded.length; k++) spans.push({ start: i, end: i + reference.length });
      i += reference.length;
      j += decoded.length;
      continue;
    }
    if (source[i] !== char) return null;
    spans.push({ start: i, end: i + 1 });
    i++;
    j++;
  }
  return spans;
}

/** 段落やセルの中の、見える文字の並び（画像と HTML は含めない） */
function leavesOf(node, out = []) {
  for (const child of node.children ?? []) {
    if (child.type === 'text' || child.type === 'inlineCode') out.push(child);
    else leavesOf(child, out);
  }
  return out;
}

/** 印を置いてよい所: 段落と、表の見出しでない行。見出し、コード、その場の確認、囲み記事の題は入れません。 */
function placesOf(tree, source) {
  const checks = parseInlineChecks(source);
  const blocks = [];
  const rows = [];
  const visit = (node) => {
    if (node.type === 'heading') return;
    if (node.type === 'blockquote' && checks.some((check) => isInlineCheckBlockquote(node, check))) return;
    if (node.type === 'table') {
      rows.push(...node.children.slice(1));
      return;
    }
    if (node.type === 'paragraph') {
      blocks.push({ node, title: null });
      return;
    }
    const before = blocks.length;
    for (const child of node.children ?? []) visit(child);
    if (node.type === 'blockquote' && calloutOf(node)) blocks[before].title = node.children[0].children[0];
  };
  visit(tree);
  return { blocks, rows };
}

const factMark = ({ index, names }) => ({ type: 'factMark', data: { hName: 'button', hProperties: { dataFactMark: index, dataFactName: names[0] } }, children: [] });
const factText = (index, child) => ({ type: 'factText', data: { hName: 'span', hProperties: { dataFactText: index } }, children: [child] });

/** 中にある印の番号 */
const marksIn = (node) => (node.type === 'factMark' ? [node.data.hProperties.dataFactMark] : (node.children ?? []).flatMap(marksIn));

/** 終わりに並ぶ印を取り除いて返します。 */
function takeLastMarks(parent) {
  const taken = [];
  while (parent.children.at(-1)?.type === 'factMark') taken.unshift(parent.children.pop());
  return taken;
}

/** 中にあるすべての印を取り除いて、順に返します。 */
function takeAllMarks(node) {
  const taken = [];
  node.children = node.children.filter((child) => {
    if (child.type === 'factMark') taken.push(child);
    else if (child.children) taken.push(...takeAllMarks(child));
    return child.type !== 'factMark';
  });
  return taken;
}

/** 範囲（[{ index, start, at, wrap, names }]。本文の順）に合わせて、文字を分けて包み、印を足します。 */
function rebuild(parent, ranges, spansOf) {
  parent.children = parent.children.flatMap((child) => {
    if (child.type !== 'text' && child.type !== 'inlineCode') {
      if (!child.children) return [child];
      rebuild(child, ranges, spansOf);
      if (EMPHASIS.has(child.type)) return [child, ...takeLastMarks(child)];
      if (child.type === 'link' || child.type === 'linkReference') return [child, ...takeAllMarks(child)];
      return [child];
    }
    const spans = spansOf.get(child);
    const own = spans?.length ? ranges.filter(({ start, at }) => start < spans.at(-1).end && at > spans[0].start) : [];
    if (!own.length) return [child];
    if (child.type === 'inlineCode') {
      const [{ index, wrap }] = own;
      return [wrap ? factText(index, child) : child, ...own.filter(({ at }) => at === spans.at(-1).end).map(factMark)];
    }
    const out = [];
    const text = (from, to) => ({ type: 'text', value: child.value.slice(from, to) });
    const indexFrom = (offset) => {
      const found = spans.findIndex((span) => span.start >= offset);
      return found < 0 ? spans.length : found;
    };
    let done = 0;
    for (const range of own) {
      const { index, start, at, wrap } = range;
      const from = wrap ? Math.max(done, indexFrom(start)) : done;
      const to = indexFrom(at);
      if (from > done) out.push(text(done, from));
      if (to > from) out.push(wrap ? factText(index, text(from, to)) : text(from, to));
      if (spans[to - 1].end === at) out.push(factMark(range));
      done = to;
    }
    if (done < spans.length) out.push(text(done, spans.length));
    return out;
  });
}

/**
 * tree に印を置き、置けない印の理由の配列を返します（置けない印は飛ばし、ほかの印は置く）。
 * marks: [{ start, end, at?, row?, facts }]（本文の順）。印の番号は、marks の中の順です。
 */
export function placeFactMarks(tree, source, marks) {
  const problems = [];
  const { blocks, rows } = placesOf(tree, source);
  const targets = new Map(); // 段落かセル → 範囲の配列
  const spansOf = new Map();
  /** 見える文字と、その本文での位置 */
  const charsOf = (container, title) => {
    const skipped = new Set(title ? leavesOf(title) : []);
    return leavesOf(container).filter((leaf) => !skipped.has(leaf)).flatMap((leaf) => {
      if (!spansOf.has(leaf)) spansOf.set(leaf, sourceSpans(leaf, source));
      return (spansOf.get(leaf) ?? []).map((span, i) => ({ ...span, char: leaf.value[i] }));
    });
  };
  const visible = (chars) => chars.filter(({ char }) => !isBlank(char));
  const textOf = (chars) => chars.map(({ char }) => char).join('');
  const inside = (node, offset) => node.position.start.offset <= offset && offset <= node.position.end.offset;

  const failAt = (mark, message) => {
    const at = mark.at ?? mark.end;
    problems.push(`${mark.start}〜${mark.end}「${source.slice(Math.max(0, at - 12), at).replace(/\s+/g, ' ')}」: ${message}`);
  };

  marks.forEach((mark, index) => {
    const at = mark.at ?? mark.end;
    const fail = (message) => failAt(mark, message);
    let container;
    let names;
    if (mark.row) {
      const row = rows.find((node) => inside(node, at));
      if (!row) return void fail('表の行（見出しの行を除く）ではありません');
      const { start, end } = row.position;
      if (source.slice(mark.start, mark.end).trim() !== source.slice(start.offset, end.offset).trim() || !inside(row, mark.end)) return void fail('範囲が表の行の全体と合いません');
      container = row.children[0];
      const chars = charsOf(container);
      if (visible(chars).at(-1)?.end !== at) return void fail('印の位置が、第 1 列のセルの見える最後の文字のすぐ後ろではありません');
      names = rowNames(row.children.map((cell) => leavesOf(cell).map(({ value }) => value).join('')));
      row.data = { ...row.data, hProperties: { ...row.data?.hProperties, dataFactRow: index } };
    } else {
      const block = blocks.find(({ node }) => inside(node, mark.start) && inside(node, at));
      if (!block) return void fail('1 つの段落か箇条書きの項目の中にありません（見出し、その場の確認、コードには置けません）');
      container = block.node;
      const chars = charsOf(container, block.title);
      const shown = visible(chars);
      const first = shown.find(({ start }) => start === mark.start);
      if (!first) return void fail('始めの位置に、見える文字がありません');
      if (!shown.some(({ end }) => end === at)) return void fail('終わりの位置の前に、見える文字がありません');
      const before = textOf(shown.filter(({ start }) => start < mark.start));
      if (CLOSING_BRACKET.test(first.char) || (before && !SENTENCE_END.test(before))) return void fail(`始めの位置が文の途中です（前の文字は「${before.slice(-8)}」）`);
      // 強調やリンクを閉じる記号を飛ばし、画面に出る次の文字で確かめる。
      const next = chars.find(({ start, char }) => start >= at && !isBlank(char));
      if (next && CLOSING_BRACKET.test(next.char)) return void fail('終わりの位置が文の途中です（閉じ括弧の直前）');
      names = sentenceNames(textOf(chars.filter(({ start, end }) => start >= mark.start && end <= at)));
    }
    if (!targets.has(container)) targets.set(container, []);
    targets.get(container).push({ index, start: mark.start, at, wrap: !mark.row, names });
  });
  separateNames([...targets.values()].flat());
  for (const [container, ranges] of targets) {
    rebuild(container, ranges, spansOf);
    // 位置の検査を通っても、コードの途中のように印を足せない所がある。できた印を数えて確かめる
    const made = marksIn(container);
    for (const { index } of ranges) if (made.filter((own) => own === index).length !== 1) failAt(marks[index], '印を 1 つだけ置ける位置ではありません（コードの途中など）');
  }
  return problems;
}

/** 画面用の remark のプラグイン。囲み記事とその場の確認を組み替える前（本文の位置が残っているうち）に使います。 */
export function remarkFactMarks(marks) {
  return (tree, file) => {
    if (marks?.length) placeFactMarks(tree, String(file), marks);
  };
}

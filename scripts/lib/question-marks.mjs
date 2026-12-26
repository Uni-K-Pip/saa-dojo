// Markdown の文と、問題の解説の文で共通。直前の空白は読み飛ばす。
export const CLOSING_BRACKET = /[」』）)】］\]〕》〉]/;
// 閉じ括弧の手前に空白があっても、括弧までを 1 つの文とみなす（改行をまたぐときは別の行）
export const SENTENCE_END = new RegExp(`[。！？](?:[^\\S\\n]*${CLOSING_BRACKET.source})*$`);
const CLOSING_NEXT = new RegExp(`^[^\\S\\n]*${CLOSING_BRACKET.source}`);

/** 選択肢の理由に付ける印。番号は画面に出る順で、説明は選択肢の id から引く。 */
export function placeOptionMarks(order, options = {}) {
  const marks = [];
  const indices = new Map();
  for (const id of order) {
    if (!options[id]) continue;
    indices.set(id, marks.length);
    marks.push({ option: true, facts: options[id] });
  }
  const missing = Object.keys(options).filter((id) => !indices.has(id));
  return { marks, indices, missing };
}

/**
 * 解説の段落に印を置く。位置は trim する前の文字列の UTF-16 の位置。印の番号は marks の添字。
 * 印を始められるのは、段落の頭、行の頭（段落の中の改行のあと。箇条書きの行）、文の終わりのあと。
 * 終えられるのは、文の終わりと、行の終わり（句点のない箇条書きの行）
 */
export function placeQuestionMarks(text, marks = []) {
  const problems = [];
  const blocks = [];
  let from = 0;
  for (const separator of text.matchAll(/\n{2,}|$/g)) {
    const raw = text.slice(from, separator.index);
    const start = from + raw.length - raw.trimStart().length;
    const end = from + raw.trimEnd().length;
    if (start < end) blocks.push({ start, end, cursor: start, parts: [] });
    from = separator.index + separator[0].length;
  }

  for (const [index, { start, end, tail }] of marks.entries()) {
    const fail = (message) => problems.push(`marks[${index}]（${start}〜${end}）: ${message}`);
    const previous = marks[index - 1];
    if (start < 0 || start >= end || end > text.length) {
      fail('位置が解説の外か、始めと終わりが逆です');
      continue;
    }
    const block = blocks.find((b) => b.start <= start && end <= b.end);
    if (!block) {
      fail('範囲が 1 つの段落に収まりません');
      continue;
    }
    const before = text.slice(block.start, start);
    if (previous && start < previous.start) {
      fail('印が解説の順に並んでいません');
    } else if (start < block.cursor) {
      fail('前の印と範囲が重なっています');
    } else if (CLOSING_BRACKET.test(text[start]) || /\s/.test(text[start]) || (before && !/\n\s*$/.test(before) && !SENTENCE_END.test(before.trimEnd()))) {
      fail('始めの位置が文の途中か、空白です');
    } else if (/\s|[\uD800-\uDBFF]/.test(text[end - 1])) {
      fail('終わりの位置が見える文字のすぐ後ろではありません');
    } else if (CLOSING_NEXT.test(text.slice(end, block.end)) || (!SENTENCE_END.test(text.slice(block.start, end)) && /^[^\S\n]*\S/.test(text.slice(end, block.end)))) {
      fail('終わりの位置が文の途中です');
    } else if (tail !== undefined && !text.slice(block.start, end).endsWith(tail)) {
      fail('tail が解説と合いません');
    } else {
      if (block.cursor < start) block.parts.push({ text: text.slice(block.cursor, start) });
      block.parts.push({ text: text.slice(start, end), index });
      block.cursor = end;
    }
  }
  const paragraphs = blocks.map(({ parts, cursor, end }) => {
    if (cursor < end) parts.push({ text: text.slice(cursor, end) });
    return parts;
  });
  return { paragraphs, problems };
}

import type { ReactNode } from 'react';

// 長い半角の語だけを対象にし、前後の日本語や空白も含め、つなげれば元の文に戻るようにする。
const LONG_WORD = /[!-~]{18,}/g;
// :: や :// は最後の記号の後だけ、大文字の連続は ABC|Def で分ける。
// 区切りの先が 1 字だけなら手前に残す（us-east-1 の 1 など）。
const BOUNDARY = /[:/._@?&#=-](?=[A-Za-z0-9]{2})|[a-z0-9](?=[A-Z][A-Za-z0-9])|[A-Z](?=[A-Z][a-z])/g;

export function splitLongWords(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (const match of text.matchAll(LONG_WORD)) {
    const word = match[0];
    let previous = 0;
    for (const boundary of word.matchAll(BOUNDARY)) {
      const at = boundary.index + boundary[0].length;
      if (at - previous < 2) continue;
      parts.push(text.slice(start, match.index + at));
      start = match.index + at;
      previous = at;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** データや読み上げ用の名前には使わず、画面に出すときだけ折り返し候補を足す。 */
export function withWordBreaks(text: string): ReactNode {
  const parts = splitLongWords(text);
  if (parts.length === 1) return text;
  // Chromium が読み上げ名に wbr の分の空白を入れないようにする。Markdown 側でも同じ扱い。
  return parts.flatMap((part, i) => i === 0 ? [part] : [<wbr key={i} aria-hidden="true" />, part]);
}

export const CLOSING_BRACKET: RegExp;
export const SENTENCE_END: RegExp;
export function placeOptionMarks(
  order: readonly string[],
  options?: Record<string, string[]>,
): { marks: { option: true; facts: string[] }[]; indices: Map<string, number>; missing: string[] };
export function placeQuestionMarks(
  text: string,
  marks?: readonly { start: number; end: number; tail?: string }[],
): { paragraphs: { text: string; index?: number }[][]; problems: string[] };

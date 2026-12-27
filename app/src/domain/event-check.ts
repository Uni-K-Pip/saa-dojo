// 画面の計算に使える記録か。読み込みと同期は、知らない形の記録も失わないよう緩い条件（isEventLike）で受け入れるので、
// 項目の欠けた記録は、使うときにここで外す（端末と同期先の記録は消さない。書き出しと同期には元のまま含まれる）。
import type { AppEvent } from './events';

type Fields = Record<string, unknown>;
const text = (e: Fields, ...keys: string[]) => keys.every((k) => typeof e[k] === 'string');
const flag = (e: Fields, key: string) => typeof e[key] === 'boolean';
const count = (e: Fields, ...keys: string[]) => keys.every((k) => Number.isFinite(e[k]));
const texts = (e: Fields, key: string) => {
  const list = e[key];
  return Array.isArray(list) && list.every((x) => typeof x === 'string');
};

// 値の種類（模試の種類や誤答理由など）は、新しい版の値かもしれないので決め打ちしない
const CHECKS = new Map<string, (e: Fields) => boolean>(
  Object.entries({
    answer: (e) => text(e, 'questionId', 'mode') && texts(e, 'selected') && flag(e, 'correct'),
    'miss-reason': (e) => text(e, 'answerEventId', 'reason'),
    flag: (e) => text(e, 'questionId') && flag(e, 'flagged'),
    flashcard: (e) => text(e, 'cardId') && [1, 2, 3, 4].includes(e.rating as number),
    setting: (e) => text(e, 'key'),
    'mock-result': (e) => text(e, 'sessionId', 'kind') && texts(e, 'questionIds') && count(e, 'answered', 'correct', 'total', 'elapsedMs'),
    'lesson-read': (e) => text(e, 'lessonId'),
    'lab-read': (e) => text(e, 'labId'),
    'pattern-read': (e) => text(e, 'patternId'),
    'catalog-read': (e) => text(e, 'serviceId'),
    'check-answer': (e) => text(e, 'lessonId', 'checkId') && flag(e, 'correct'),
    'course-check': (e) => text(e, 'unitId', 'itemKey') && flag(e, 'done'),
    'sim-run': (e) => text(e, 'sim', 'scenarioId', 'run'),
    drill: (e) => text(e, 'sessionId') && count(e, 'correct', 'total'),
  } satisfies Record<AppEvent['type'], (e: Fields) => boolean>),
);

/** 9999 年の終わり。これより先は、日付や復習の間隔を計算できない */
const MAX_TIME = 253_402_300_799_999;

export function usableEvents(events: readonly AppEvent[]): AppEvent[] {
  return events.filter((e) => e.at >= 0 && e.at <= MAX_TIME && (CHECKS.get(e.type)?.(e as unknown as Fields) ?? true));
}

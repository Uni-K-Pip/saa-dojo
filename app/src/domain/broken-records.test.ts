// 読み込みや同期で入った、形の欠けた記録と、ありえない日付
import { describe, expect, it } from 'vitest';
import { answer, event } from '../test/fixtures';
import { parseBackup } from './backup';
import type { AppEvent } from './events';
import { usableEvents } from './event-check';
import { flashcardQueue, buildFlashcardSchedule } from './flashcards';
import { deriveSettings } from './settings';

describe('画面で使う記録', () => {
  it('必要な項目が欠けた記録だけを外し、知らない種類はそのまま通す', () => {
    const good: AppEvent[] = [
      answer('saa-1.1-t-001', true),
      event('flashcard', { cardId: 'c1', rating: 3, durationMs: 1 }),
      event('mock-result', { sessionId: 's', kind: 'mockZ', questionIds: ['q'], answered: 1, correct: 1, total: 1, startedAt: 1, elapsedMs: 1, timeLimitMs: 1 }),
      event('setting', { key: 'theme', value: 'dark' }),
      event('lesson-read', { lessonId: 'l' }),
      event('drill', { sessionId: 's', correct: 1, total: 1, durationMs: 1 }),
      event('check-answer', { lessonId: 'l', checkId: 'c', choice: 1, correct: true }),
      event('course-check', { unitId: 'u', itemKey: 'k', done: true }),
      event('sim-run', { sim: 'cidr', scenarioId: 's', run: 'initial' }),
      event('future-type' as AppEvent['type'], { anything: 1 }),
      event('constructor' as AppEvent['type'], {}),
    ];
    const broken: AppEvent[] = [
      event('flashcard', { cardId: 'c1' }),
      event('flashcard', { cardId: 'c1', rating: 2.5 }),
      event('flashcard', { rating: 3 }),
      event('mock-result', { sessionId: 's', kind: 'random', answered: 1, correct: 1, total: 1, startedAt: 1, elapsedMs: 1 }),
      event('answer', { questionId: 'q', correct: true }),
      event('answer', { selected: ['a'], correct: true, mode: 'practice' }),
      event('setting', { value: 1 }),
      event('flashcard', { cardId: 'c1', rating: 3 }, 1e300),
    ];
    expect(usableEvents([...good, ...broken])).toEqual(good);
  });
});

describe('壊れた行を含む同期のファイル', () => {
  it('読める記録だけを読み込み、読めない行は数える。読める記録がなければ拒む', () => {
    const events = [answer('saa-1.1-t-001', true), answer('saa-1.1-t-002', true)];
    const text = `${JSON.stringify(events[0])}\n{"cut":\n${JSON.stringify(events[1])}\n`;
    expect(parseBackup(text)).toEqual({ ok: true, events, skipped: 1 });
    expect(parseBackup('{"cut":\n{"a":1}')).toMatchObject({ ok: false });
  });
});

describe('設定の値', () => {
  const exam = (...values: unknown[]) => deriveSettings(values.map((value, i) => event('setting', { key: 'examDate', value }, i + 1))).examDate;
  it('暦にない試験日は無視する', () => {
    expect(exam('2027-03-10', '2027-02-30')).toBe('2027-03-10');
    expect(exam('2027-02-29')).toBeNull();
    expect(exam('2027-13-01')).toBeNull();
    expect(exam('2027-00-10')).toBeNull();
    expect(exam('2028-02-29')).toBe('2028-02-29');
    // 日付の欄に年を打っている途中の値。無視すると欄が前の値に戻り、年を打てなくなる
    expect(exam('2027-03-10', '0002-02-28')).toBe('0002-02-28');
  });
  it('オブジェクトの組み込みの名前が key に入っていても例外にしない', () => {
    expect(() => deriveSettings([event('setting', { key: '__proto__', value: 1 }), event('setting', { key: 'toString', value: 1 })])).not.toThrow();
  });
});

describe('先の日付のカードの記録', () => {
  it('明日以降の時刻の記録は、今日の新しいカードの枠に数えない', () => {
    const now = new Date(2026, 10, 1, 9).getTime();
    const card = (id: string) => ({ id, front: id, back: id, taskStatements: [], services: [], tags: [], status: 'verified' as const });
    const decks = [{ deck: 'd', title: 'd', createdBy: 't', cards: [card('a'), card('b'), card('c')] }];
    const rate = (cardId: string, at: number) => event('flashcard', { cardId, rating: 3, durationMs: 1 }, at);
    const queue = flashcardQueue(decks, buildFlashcardSchedule([rate('a', now + 86_400_000), rate('b', now - 1000)]), now, 2);
    expect(queue.newToday).toBe(1);
    expect(queue.fresh.map((c) => c.id)).toEqual(['c']);
  });
});

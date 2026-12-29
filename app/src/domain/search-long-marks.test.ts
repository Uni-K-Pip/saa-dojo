import { describe, expect, it } from 'vitest';
import type { GlossaryEntry } from '../content/types';
import { excerpt, matchesQuery, searchGlossary } from './search';

describe('検索の長音の書き分け', () => {
  it('長音のあるなしが違っても当たる', () => {
    expect(matchesQuery('サーバーレスの実行環境', 'サーバレス')).toBe(true);
    expect(matchesQuery('サーバレスの実行環境', 'サーバーレス')).toBe(true);
  });

  it('短い語は、長音を除いた形では探さない', () => {
    expect(matchesQuery('暗号化するときの設定', 'キー')).toBe(false);
    expect(matchesQuery('出たい', 'データ')).toBe(false);
  });

  it('長音の書き分けが違っても、用語名に当たったものを先に並べる', () => {
    const entry = (term: string, related: string[]): GlossaryEntry =>
      ({ term, en: '', definition: '説明', services: [], related, status: 'verified' }) as unknown as GlossaryEntry;
    const entries = [entry('RDS Proxy', ['サーバーレス', 'クエリ']), entry('サーバーレス', []), entry('クエリ', [])];
    const terms = (query: string) => searchGlossary(entries, query).map((e) => e.term);
    expect(terms('サーバレス')).toEqual(['サーバーレス', 'RDS Proxy']);
    expect(terms('クエリー')).toEqual(['クエリ', 'RDS Proxy']);
  });

  it('長音の書き分けが違っても、当たった所の前後を抜き出す', () => {
    const lead = 'ーデータベースの選び方の話が、ここにしばらく続きます。'.repeat(5);
    expect(excerpt(`${lead}サーバーレスの構成を選ぶ。${lead}`, 'サーバレス')).toContain('サーバーレスの構成');
    expect(excerpt(`${lead}クエリの結果を選ぶ。${lead}`, 'クエリー')).toContain('クエリの結果');
  });
});

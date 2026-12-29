import { describe, expect, it } from 'vitest';
import { matchesQuery } from './search';

describe('検索の長音の書き分け', () => {
  it('長音のあるなしが違っても当たる', () => {
    expect(matchesQuery('サーバーレスの実行環境', 'サーバレス')).toBe(true);
    expect(matchesQuery('サーバレスの実行環境', 'サーバーレス')).toBe(true);
  });

  it('短い語は、長音を除いた形では探さない', () => {
    expect(matchesQuery('暗号化するときの設定', 'キー')).toBe(false);
    expect(matchesQuery('出たい', 'データ')).toBe(false);
  });
});

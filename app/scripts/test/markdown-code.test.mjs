// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { withoutCode } from '../../../scripts/lib/markdown-code.mjs';

const lines = (...value) => value.join('\n');
// 文中のコードを置き換えた NUL は、呼び出し側が数を使わないので、続きを 1 つの印にまとめて比べる
const strip = (markdown) => withoutCode(markdown).replace(/\0+/g, '■');

describe('本文からコードを除く', () => {
  it('内側にバッククォートを含むインラインコードは、同じ数で閉じるまでを除く', () => {
    expect(strip('前 `` a ` b `` 後')).toBe('前 ■ 後');
  });

  it('閉じていないフェンスは、末尾までを除く', () => {
    expect(strip(lines('前', '```', '[中](#/a)', '', '[後](#/b)'))).toBe(lines('前', '', '', '', ''));
  });

  it('内側の短いフェンスでは閉じず、同じ長さ以上のフェンスで閉じる', () => {
    const markdown = lines('````markdown', '```', '[中](#/a)', '```', '````', '[外](#/b)');
    expect(strip(markdown)).toBe(lines('', '', '', '', '', '[外](#/b)'));
  });

  it('空行をまたぐバッククォートの組は、インラインコードとして扱わない', () => {
    const markdown = lines('始まりの `a', '', '終わりの b` です');
    expect(strip(markdown)).toBe(markdown);
    // 空行がなければ改行をまたいで除き、行の数は変えない
    expect(strip(lines('始まりの `a', '終わりの b` です'))).toBe(lines('始まりの ■', '■ です'));
  });
});

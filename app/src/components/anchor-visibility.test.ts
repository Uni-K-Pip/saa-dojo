import { describe, expect, it } from 'vitest';
import { shouldRecenter } from './anchor-visibility';

const phone = { width: 375, height: 800 };
const turned = { width: 800, height: 375 };

describe('説明を閉じたあとに印を中央へ送るか', () => {
  it('画面の大きさが変わっていなければ、半分だけ見えていても送らない', () => {
    expect(shouldRecenter({ top: 790, bottom: 812 }, phone, phone)).toBe(false);
    expect(shouldRecenter({ top: -10, bottom: 12 }, phone, phone)).toBe(false);
  });

  it('大きさが変わり、画面の外か帯・メニューの裏になったら送る', () => {
    expect(shouldRecenter({ top: -261, bottom: -239 }, phone, turned)).toBe(true);
    expect(shouldRecenter({ top: 40, bottom: 62 }, phone, turned)).toBe(true);
    expect(shouldRecenter({ top: 300, bottom: 322 }, phone, turned)).toBe(true);
  });

  it('大きさが変わっても、見えていれば送らない', () => {
    expect(shouldRecenter({ top: 176, bottom: 198 }, phone, turned)).toBe(false);
  });

  it('高さだけが変わっても判定する', () => {
    expect(shouldRecenter({ top: 560, bottom: 582 }, phone, { width: 375, height: 600 })).toBe(true);
  });

  it('操作の帯がある画面では、帯の裏に隠れたときも送る', () => {
    const short = { width: 375, height: 375 };
    const box = { top: 262, bottom: 286 };
    expect(shouldRecenter(box, phone, short)).toBe(false);
    expect(shouldRecenter(box, phone, short, 247)).toBe(true);
    expect(shouldRecenter({ top: 200, bottom: 224 }, phone, short, 247)).toBe(false);
    expect(shouldRecenter(box, phone, phone, 247)).toBe(false);
  });

  it('下のメニューは幅 900px 未満だけ除く', () => {
    const box = { top: 360, bottom: 382 };
    expect(shouldRecenter(box, phone, { width: 899, height: 400 })).toBe(true);
    expect(shouldRecenter(box, phone, { width: 900, height: 400 })).toBe(false);
  });
});

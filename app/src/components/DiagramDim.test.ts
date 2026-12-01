// 構成図の段階表示で薄くした要素の文字（styles.css の --dg-dim-text）が、明るい背景と暗い背景のどちらでも読めること。
// 図形は 0.35 で薄くし、文字は不透明に描くので、薄くした地（地の色を 0.35 で背景に重ねた色）との比を 4.5:1 以上にする。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom の環境では URL が jsdom のものになるので、URL で相対パスを解かず、path で組み立てる
const css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');

/** --dg-bg を含む宣言のまとまり（明るい背景、prefers-color-scheme の暗い背景、data-theme の暗い背景の順）ごとの変数 */
function themes(): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const m of css.matchAll(/--dg-bg:/g)) {
    const block = css.slice(m.index, css.indexOf('}', m.index));
    out.push(Object.fromEntries([...block.matchAll(/(--dg-[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((v) => [v[1], v[2].toLowerCase()])));
  }
  return out;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (alpha: number, fg: number[], bg: number[]) => fg.map((v, i) => alpha * v + (1 - alpha) * bg[i]);
function luminance(c: number[]): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

const DIM_SHAPE = 0.35; // styles.css の .dg-svg .is-dim
const FILLS = ['--dg-bg', '--dg-node-bg', '--dg-sub-pub-fill', '--dg-sub-pri-fill', '--dg-sub-iso-fill', '--dg-onprem-fill'];

describe('薄くした要素の文字', () => {
  const [light, darkMedia, darkTheme] = themes();

  it('明るい背景と暗い背景（2 か所）の変数がそろっている', () => {
    expect(light && darkMedia && darkTheme).toBeTruthy();
    expect(light['--dg-dim-text']).toBeDefined();
    expect(darkMedia['--dg-dim-text']).toBeDefined();
    expect(darkTheme).toEqual(darkMedia);
  });

  it.each([
    ['明るい背景', 0],
    ['暗い背景', 1],
  ])('%sで、薄くした地に対して 4.5:1 以上', (_name, i) => {
    const t = themes()[i];
    const bg = rgb(t['--dg-bg']);
    const text = rgb(t['--dg-dim-text']);
    for (const fill of FILLS) {
      const under = mix(DIM_SHAPE, rgb(t[fill]), bg);
      expect(ratio(text, under), `${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('入れ物のラベル・部品の文字・線のラベルを、不透明度ではなく --dg-dim-text で描く', () => {
    const rule = (selector: string) => {
      const at = css.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return css.slice(at, css.indexOf('}', at));
    };
    for (const sel of ['.dg-svg .dg-box-label.is-dim', '.dg-svg .dg-node.is-dim text', '.dg-svg .dg-edge-label.is-dim text']) {
      expect(rule(sel)).toContain('fill: var(--dg-dim-text)');
    }
    expect(rule('.dg-svg .dg-box-label.is-dim')).toContain('opacity: 1');
    expect(rule('.dg-svg .dg-node.is-dim')).toContain('opacity: 1');
    expect(css).toMatch(/\.dg-svg \.dg-node\.is-dim > rect,\s*\.dg-svg \.dg-node\.is-dim \.dg-down-x \{ opacity: 0\.35; \}/);
  });
});

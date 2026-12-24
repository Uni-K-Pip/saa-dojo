// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as trace from '../../../scripts/lib/sims/trace.mjs';
import { checkTraceReading } from '../../../scripts/lib/sims/trace-reading-check.mjs';

const dir = new URL('../../../content/saa-c03/sims/trace/', import.meta.url);
const scenarios = fs.readdirSync(dir).filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(fs.readFileSync(new URL(name, dir), 'utf8')));

// 段落ごとの確認はシナリオで取り出し、プリセットの実行は入力で拒否します。
const fakeEngine = (change) => ({
  ...trace,
  buildPresetConfig: () => null,
  run(config) {
    if (!config) return { ok: false };
    const result = trace.run(config);
    if (result.ok) change(result.output, config);
    return result;
  },
});

describe('読み方と通信の追跡の全状態', () => {
  it('実教材 8 本とプリセットの全状態で段落 2〜7 と一致する', () => {
    expect(scenarios).toHaveLength(8);
    expect(checkTraceReading({ engine: trace, scenarios })).toMatchObject({
      states: 45023, runs: 38399, rejected: 6624, mismatches: [],
      counts: { internetRoute: 0, markIgw: expect.any(Number) },
    });
  }, 60_000);

  it.each([
    [2, ({ forward }) => { if (forward.at(-1)?.verdict === 'stop') forward.push({ gate: 'arrive', verdict: 'pass' }); }],
    [3, ({ forward }, config) => {
      if (config.externals.some(({ id }) => id === config.flow.from)) forward[0].gate = 'route';
    }],
    [4, (output, config) => {
      if (output.forward.at(-1)?.gate === 'arrive' && config.externals.some(({ id }) => id === config.flow.to)) delete output.return;
    }],
    [5, ({ forward, return: back }) => {
      for (const stage of [...forward, ...back]) if (stage.gate === 'route' && stage.verdict === 'pass') delete stage.route;
    }],
    [6, ({ forward, return: back }) => { for (const stage of [...forward, ...back]) delete stage.model; }],
    [6, ({ forward }) => { for (const stage of forward) if (stage.gate === 'nat') delete stage.model; }],
    [6, ({ forward }) => { for (const stage of forward) if (stage.gate === 'nat' && stage.translate) stage.model = true; }],
    [7, ({ subnetKinds }) => { subnetKinds.pop(); }],
  ])('段落 %i の食い違いをシナリオの状態とともに報告する', (line, change) => {
    const result = checkTraceReading({ engine: fakeEngine(change), scenarios });
    expect(result.mismatches).toContainEqual({ line, label: expect.stringMatching(/^sim-trace-\S+ \S+/), message: expect.any(String) });
  });

  it('食い違いが 20 件に達してもすべての状態と段を数える', () => {
    const engine = {
      ...fakeEngine(({ subnetKinds }) => { subnetKinds.pop(); }),
      buildPresetConfig: () => scenarios[0].config,
    };
    const result = checkTraceReading({ engine, scenarios: [] });
    expect(result).toMatchObject({ states: 44928, runs: 44928, rejected: 0 });
    expect(result.counts.public + result.counts.private + result.counts.isolated).toBe(result.runs * scenarios[0].config.subnets.length);
    expect(result.mismatches).toHaveLength(20);
    expect(result.mismatches[0].label).toContain('プリセット {"port":443');
  });

  it('読み方が 7 段落でなければ例外にする', () => {
    expect(() => checkTraceReading({ engine: { READING: [] }, scenarios: [] })).toThrow('7 段落');
  });
});

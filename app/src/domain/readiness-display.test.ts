import { expect, it } from 'vitest';
import { DOMAIN_PASS, OVERCONFIDENT_MAX, readinessPercent } from './readiness';

it.each([
  [697, 1000, '69.7%'],
  [6999, 10_000, '69.9%'],
  [7, 10, '70%'],
  [7001, 10_000, '70%'],
  [16, 25, '64%'],
])('18 下限 70%% の表示は %i/%i で %s', (correct, total, expected) => {
  expect(readinessPercent(correct, total, DOMAIN_PASS)).toBe(expected);
});

it.each([
  [1001, 10_000, '10.1%'],
  [3, 29, '10.3%'],
  [1, 10, '10%'],
  [999, 10_000, '10%'],
  [0, 0, '0%'],
])('18 上限 10%% の表示は %i/%i で %s', (wrong, total, expected) => {
  expect(readinessPercent(wrong, total, OVERCONFIDENT_MAX, 'max')).toBe(expected);
});

// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkContent, loadContent } from '../../../scripts/validate.mjs';
import * as schema from '../../../scripts/lib/schema.mjs';
import { catalogHash } from '../../../scripts/lib/catalog.mjs';
import { existingMaterialItems, materialHash, materialHashInput } from '../../../scripts/lib/material-status.mjs';
import { simHashSubject } from '../../../scripts/lib/sim.mjs';
import * as cidr from '../../../scripts/lib/sims/cidr.mjs';
import * as trace from '../../../scripts/lib/sims/trace.mjs';
import { SIMULATORS } from '../../../scripts/lib/sims/index.mjs';
import { buildContent } from '../lib/content-build.mjs';

const appDir = fileURLToPath(new URL('../../', import.meta.url));
const source = fileURLToPath(new URL('../../../content/saa-c03/', import.meta.url));
const id = 'sim-cidr-reserved-addresses';
const rel = `sims/cidr/${id}.json`;
const traceId = 'sim-trace-public-route';
const traceRel = `sims/trace/${traceId}.json`;
const readingId = 'simread-trace';
const fixtures = [];
const readSource = (rel) => JSON.parse(fs.readFileSync(path.join(source, rel), 'utf8'));

const scenarios = ['alb-subnet', 'peering-overlap', 'reserved-addresses', 'three-tier-split', 'vpc-size-limits'].map((name) => {
  const file = `sims/cidr/sim-cidr-${name}.json`;
  return [file, readSource(file)];
});
const factIds = new Set([
  ...scenarios.flatMap(([, value]) => value.factRefs),
  ...readSource(traceRel).factRefs,
  ...trace.READING_REFS.factRefs,
  ...Object.values(trace.RULES).flatMap(({ factRef }) => factRef ? [factRef] : []),
]);
const lessonIds = new Set([
  ...scenarios.flatMap(([, value]) => value.lessonRefs),
  ...trace.READING_REFS.lessonRefs,
  ...Object.values(trace.RULES).flatMap(({ lessonRef }) => lessonRef ? [lessonRef] : []),
]);
const catalog = [...new Set([...factIds].map((fact) => fact.split('.')[0]))].map((id) => {
  const file = `catalog/services/${id}.json`;
  const { chooseWhen, avoidWhen, seeAlso, lessonRefs, docRefs, ...entry } = readSource(file);
  return [file, { ...entry, facts: entry.facts.filter(({ id }) => factIds.has(id)) }];
});
const catalogStatus = Object.fromEntries(Object.entries(readSource('catalog-status.json')).filter(([id]) => factIds.has(id)));

function lessonFiles() {
  return [...lessonIds].map((id) => {
    const basics = id.startsWith('lesson-basics-');
    const task = basics ? 'basics' : id.split('-')[1];
    const domain = basics ? 0 : Number(task[0]);
    const folder = basics ? 'basics' : `d${domain}`;
    return [`lessons/${folder}/${id}.md`, `---
id: ${id}
title: VPC とサブネット
domain: ${domain}
taskStatement: '${task}'
order: 1
knowledgeRefs: []
services: []
estimatedMinutes: 3
createdBy: v1
---

VPC を小さなサブネットに分けます。CIDR はアドレスの範囲を表します。
`];
  });
}

afterEach(() => {
  for (const root of fixtures.splice(0)) {
    if (path.relative(appDir, root).startsWith('saa-sim-test-') && path.dirname(root) === path.resolve(appDir)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

describe('読み方の検証とシナリオの出力', () => {
  const readingFile = 'scripts/lib/sims/trace.mjs';
  const warning = (issues) => issues.filter(({ code }) => code === 'sim-reading-unverified');

  it('有効な追跡シナリオがある場合だけ、読み方のソースに未検証の警告を付ける', () => {
    const { write, issues } = fixture();
    expect(warning(issues())).toEqual([]);
    const scenario = readSource(traceRel);
    write(traceRel, { ...scenario, expect: { ...scenario.expect, initial: { stop: '不正な期待値' } } });
    expect(warning(issues())).toEqual([]);
    write(traceRel, scenario);
    expect(warning(issues())).toEqual([{
      level: 'warning', code: 'sim-reading-unverified', file: readingFile,
      message: 'simread-trace が検証済みではありません（未検証）。検証済みになるまで、既定のビルドでは、このシミュレーターのシナリオを出しません',
    }]);
  });

  it('読み方の参照切れがあると validate とビルドでエラーにする', () => {
    const { read, write, issues, build, outDir } = fixture();
    write(traceRel, readSource(traceRel));
    const rel = 'catalog/services/nat-gateway.json';
    const entry = read(rel);
    const factId = 'nat-gateway.source-translation';
    write(rel, { ...entry, facts: entry.facts.filter(({ id }) => id !== factId) });
    const statuses = read('catalog-status.json');
    delete statuses[factId];
    write('catalog-status.json', statuses);
    const message = `${readingId}: factRefs の事実 ${factId} がありません`;
    expect(issues()).toContainEqual({ level: 'error', code: 'sim-reading', file: readingFile, message });
    expect(build(true)).toMatchObject({ ok: false, errors: expect.arrayContaining([`${readingFile}: ${message}`]) });
    expect(fs.existsSync(outDir)).toBe(false);
  });

  it.each([
    ['記録なし', undefined, false, 'pending', '未検証'],
    ['内容が変わった', 'stale', false, 'pending', '未検証'],
    ['検証済み', 'verified', true, 'verified', null],
    ['要修正', 'needs-fix', false, null, '要修正'],
    ['却下', 'rejected', false, null, '却下'],
  ])('読み方が %s のとき、出力・索引・除外数を揃える', (_label, status, normalShown, devReadingStatus, warningLabel) => {
    const { root, write, issues, build, output } = fixture();
    const scenario = readSource(traceRel);
    write(traceRel, scenario);
    const [reading] = loadContent({ root }).simreads;
    const statusFile = { sims: { [traceId]: { status: 'verified', checkedAt: '2026-11-23', hash: materialHash('sims', simHashSubject(scenario, trace)) } } };
    if (status) {
      const hash = status === 'stale' ? '0123456789ab' : materialHash('simreads', reading.data);
      statusFile.simreads = { [readingId]: { status: status === 'stale' ? 'verified' : status, checkedAt: '2026-11-23', hash } };
    }
    write('material-status.json', statusFile);
    expect(warning(issues())).toEqual(warningLabel ? [expect.objectContaining({ message: expect.stringContaining(`（${warningLabel}）`) })] : []);

    for (const includeUnverified of [false, true]) {
      const readingStatus = includeUnverified ? devReadingStatus : normalShown ? 'verified' : null;
      const built = build(includeUnverified);
      expect(built.errors).toEqual([]);
      const { manifest } = built;
      expect(manifest.counts.simsExcluded).toEqual({ pending: includeUnverified ? 0 : 5, 'needs-fix': 0, rejected: 0, reading: readingStatus ? 0 : 1 });
      const index = output(manifest, 'sim-index');
      const entry = index.find(({ id }) => id === 'trace');
      expect(index.find(({ id }) => id === 'cidr')).not.toHaveProperty('readingStatus');
      if (readingStatus) {
        expect(entry).toMatchObject({ readingStatus, scenarios: [{ id: traceId, status: 'verified' }] });
        expect(output(manifest, `sim:${traceId}`).status).toBe('verified');
      } else {
        expect(entry).toEqual({ id: 'trace', name: 'VPC の通信の追跡', description: '', notCovered: [], scenarios: [] });
        expect(manifest.files).not.toHaveProperty(`sim:${traceId}`);
      }
    }
  });

  it('読み方が検証済みでもシナリオ自体が未検証なら既定では出さない', () => {
    const { root, write, build, output } = fixture();
    write(traceRel, readSource(traceRel));
    const [reading] = loadContent({ root }).simreads;
    write('material-status.json', { simreads: { [readingId]: {
      status: 'verified', checkedAt: '2026-11-23', hash: materialHash('simreads', reading.data),
    } } });
    expect(build().manifest.counts.simsExcluded).toEqual({ pending: 6, 'needs-fix': 0, rejected: 0, reading: 0 });
    const { manifest } = build(true);
    expect(output(manifest, 'sim-index').find(({ id }) => id === 'trace')).toMatchObject({
      readingStatus: 'verified', scenarios: [{ id: traceId, status: 'pending' }],
    });
  });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(appDir, 'saa-sim-test-'));
  fixtures.push(root);
  const contentDir = path.join(root, 'content', 'saa-c03');
  const outDir = path.join(root, 'out');
  const read = (file) => JSON.parse(fs.readFileSync(path.join(contentDir, file), 'utf8'));
  const write = (file, value) => {
    const dest = path.join(contentDir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof value === 'string' ? value : JSON.stringify(value));
  };
  for (const [file, value] of [
    ['blueprint.json', readSource('blueprint.json')],
    ['services.json', readSource('services.json')],
    ['review-status.json', {}],
    ['catalog-status.json', catalogStatus],
    ...catalog, ...lessonFiles(), ...scenarios,
  ]) write(file, value);
  return {
    root, read, write, outDir,
    issues: () => checkContent(loadContent({ root })).issues,
    build: (includeUnverified = false) => buildContent({ contentDir, outDir, schema, includeUnverified }),
    output: (manifest, key) => JSON.parse(fs.readFileSync(path.join(outDir, manifest.files[key].path), 'utf8')),
  };
}

const recorded = (value, status = 'verified') => ({
  status, checkedAt: '2026-11-23', hash: materialHash('sims', simHashSubject(value, cidr)),
});

describe('validate とコンテンツのビルド', () => {
  it('除外する未検証シナリオでも期待値が違えばどちらも失敗する', () => {
    const { read, write, issues, build, outDir } = fixture();
    const value = read(rel);
    value.expect.initial.usable = 123;
    write(rel, value);
    const message = /initial の usable: 期待した値 123、エンジンの値 11/;
    expect(issues()).toContainEqual(expect.objectContaining({ level: 'error', code: 'sim-expect', message: expect.stringMatching(message) }));
    expect(build()).toMatchObject({ ok: false, errors: [expect.stringMatching(message)] });
    expect(fs.existsSync(outDir)).toBe(false);
  });

  it('エンジンが計算できない設定（S3 との通信で S3 の IP 範囲に当たりうる CIDR）を失敗にする', () => {
    const { write, issues, build } = fixture();
    const traceRel = 'sims/trace/sim-trace-gateway-endpoint.json';
    const value = readSource(traceRel);
    value.config.securityGroups['sg-app'].outbound = [{ ports: 'all', peer: '52.216.0.0/15' }];
    write(traceRel, value);
    const message = /initial: S3 との通信を追う設定では、S3 の IP 範囲に当たりうる CIDR を扱いません/;
    expect(issues()).toContainEqual(expect.objectContaining({ level: 'error', code: 'sim', message: expect.stringMatching(message) }));
    expect(build()).toMatchObject({ ok: false, errors: expect.arrayContaining([expect.stringMatching(message)]) });
  });

  it('配置、ファイル名、id の重複、存在しない検証記録を検査する', () => {
    const { read, write, issues, build } = fixture();
    const value = read(rel);
    write('sims/unknown/sim-unknown-test.json', { ...value, id: 'sim-unknown-test' });
    write('sims/cidr/sim-other-test.json', { ...value, id: 'sim-other-test' });
    write('sims/cidr/sim-cidr-duplicate.json', value);
    write('material-status.json', { sims: { 'sim-cidr-absent': recorded(value) } });
    const errors = issues().filter(({ level }) => level === 'error');
    expect(errors.map(({ message }) => message)).toEqual(expect.arrayContaining([
      expect.stringContaining('シミュレーター unknown がありません'),
      expect.stringContaining('sim-cidr- で始めてください'),
      expect.stringContaining('ファイル名と id が違います'),
      expect.stringContaining('重複'),
      expect.stringContaining('sims.sim-cidr-absent'),
    ]));
    expect(build().ok).toBe(false);
  });

  it('既定では出さず、includeUnverified では展開済みの未検証シナリオを出す', () => {
    const { write, issues, build, output } = fixture();
    const lessons = [...lessonIds].map((ref) => ({ kind: 'lesson', ref }));
    const simItem = { kind: 'sim', ref: id };
    write('course.json', { stages: [{ id: 0, title: '土台', goal: '基礎を学ぶ', units: [
      { id: 'u00', title: 'ネットワーク', items: [...lessons, simItem] },
    ] }] });
    expect(issues().filter(({ file }) => file.endsWith('/course.json'))).toEqual([
      expect.objectContaining({ level: 'warning', code: 'course-material-unverified', message: expect.stringContaining(id) }),
    ]);

    const normal = build();
    expect(normal.ok).toBe(true);
    expect(normal.manifest.counts).toMatchObject({ sims: 0, simsExcluded: { pending: 5 } });
    // 出せるシナリオがなくても、一覧にはシミュレーターの名前を出す（シナリオは 0 件）。
    // 説明と「扱わないこと」は、検証の済んだシナリオが出るまで出さない
    const empty = output(normal.manifest, 'sim-index');
    expect(empty).toEqual(SIMULATORS.map(({ id, name }) => ({ id, name, description: '', notCovered: [], scenarios: [] })));
    expect(output(normal.manifest, 'course').stages[0].units[0].items).toEqual(lessons);
    expect(normal.manifest.files).not.toHaveProperty(`sim:${id}`);

    const dev = build(true);
    expect(dev.ok).toBe(true);
    expect(dev.manifest.counts).toMatchObject({ sims: 5, simsExcluded: { pending: 0 } });
    expect(output(dev.manifest, 'course').stages[0].units[0].items).toEqual([...lessons, simItem]);
    const [entry] = output(dev.manifest, 'sim-index');
    expect(entry.id).toBe('cidr');
    expect(entry.description).toBe(SIMULATORS[0].description);
    expect(entry.notCovered).toEqual(cidr.NOT_COVERED);
    expect(entry.scenarios.map(({ id }) => id)).toEqual([...entry.scenarios.map(({ id }) => id)].sort());
    expect(entry.scenarios.every(({ status }) => status === 'pending')).toBe(true);
    const item = output(dev.manifest, `sim:${id}`);
    expect(item.status).toBe('pending');
    expect(item.predict.choices.map(({ value }) => value)).toEqual([16, 15, 11, 14]);
    expect(item.explain.initial).toContain('#/services/vpc?f=subnet-reserved-ips');
    expect(item.explain.initial).toContain('残りの 11 個');
    expect(item).not.toHaveProperty('expect');
    expect(item).not.toHaveProperty('engine');
  });

  it('図鑑が表示する未検証の事実にはリンクし、非表示の事実やエントリは文字で出す', () => {
    const { read, write, build, output } = fixture();
    const entry = read('catalog/services/vpc.json');
    const fact = entry.facts.find(({ id }) => id === 'vpc.subnet-reserved-ips');
    const status = read('catalog-status.json');
    const find = () => {
      const result = build(true);
      expect(result.ok).toBe(true);
      return output(result.manifest, `sim:${id}`);
    };
    delete status[fact.id];
    write('catalog-status.json', status);
    expect(find().explain.initial).toContain('#/services/vpc?f=subnet-reserved-ips');

    status[fact.id] = { status: 'needs-fix', checkedAt: '2026-11-23', hash: catalogHash('fact', fact) };
    write('catalog-status.json', status);
    expect(find().explain.initial).toContain('先頭の 4 つと最後の 1 つ');
    expect(find().explain.initial).not.toContain('#/services/');
    delete status[fact.id];

    status[entry.id] = { status: 'rejected', checkedAt: '2026-11-23', hash: catalogHash('entry', entry) };
    write('catalog-status.json', status);
    expect(find().references.every(({ href }) => href.startsWith('#/lessons/'))).toBe(true);
    expect(find().explain.initial).not.toContain('#/services/');
  });

  it('「裏づけ」には検証済みのレッスンだけを出し、未検証のシナリオを出すビルドでも同じにする', () => {
    const { root, read, write, build, output } = fixture();
    const lessonLinks = () => {
      const result = build(true);
      expect(result.ok).toBe(true);
      return output(result.manifest, `sim:${id}`).references.filter(({ href }) => href.startsWith('#/lessons/')).map(({ href }) => href);
    };
    const [lessonId] = read(rel).lessonRefs;
    expect(lessonLinks()).toEqual([]);

    const lesson = existingMaterialItems(loadContent({ root })).lessons.find(({ data }) => data.id === lessonId);
    write('material-status.json', { lessons: { [lessonId]: { status: 'verified', checkedAt: '2026-11-30', hash: materialHash('lessons', materialHashInput('lessons', lesson)) } } });
    expect(lessonLinks()).toEqual([`#/lessons/${lessonId}`]);
  });

  it('規則の文だけが変わると検証済みのシナリオが未検証に戻る', () => {
    const { read, write, issues, build, output } = fixture();
    write('material-status.json', { sims: { [id]: recorded(read(rel)) } });
    const normal = build();
    expect(normal.ok).toBe(true);
    expect(output(normal.manifest, `sim:${id}`).status).toBe('verified');
    expect(issues().some(({ code }) => code === 'sim-unreferenced' || code === 'material-stale-review')).toBe(false);

    const text = cidr.RULES.reserved.text;
    try {
      cidr.RULES.reserved.text += 'という予約です';
      expect(issues()).toContainEqual(expect.objectContaining({
        level: 'warning', code: 'material-stale-review', message: expect.stringContaining(id),
      }));
      expect(build().manifest.counts).toMatchObject({ sims: 0, simsExcluded: { pending: 5 } });
      expect(output(build(true).manifest, `sim:${id}`).status).toBe('pending');
    } finally {
      cidr.RULES.reserved.text = text;
    }
  });

  it('要修正と却下のシナリオは includeUnverified でも出さない', () => {
    const { read, write, build } = fixture();
    const other = 'sim-cidr-vpc-size-limits';
    write('material-status.json', { sims: {
      [id]: recorded(read(rel), 'needs-fix'),
      [other]: recorded(read(`sims/cidr/${other}.json`), 'rejected'),
    } });
    expect(build(true).manifest.counts).toMatchObject({ sims: 3, simsExcluded: { pending: 0, 'needs-fix': 1, rejected: 1 } });
  });
});

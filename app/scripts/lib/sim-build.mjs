// シナリオの検査と、アプリで使うデータの組み立て。
import { effectiveStatus } from '../../../scripts/lib/catalog.mjs';
import { isShown, materialStatuses, selectMaterials } from '../../../scripts/lib/material-status.mjs';
import { checkSimFiles, checkSimReadings, simContext } from '../../../scripts/lib/sim.mjs';
import { SIMULATORS } from '../../../scripts/lib/sims/index.mjs';
import { existingStatuses } from './material-build.mjs';

function visibleFacts(parsed) {
  const links = new Map();
  if (!parsed.registry) return links;
  const referenced = new Set(parsed.sims.flatMap(({ data }) => Array.isArray(data?.factRefs) ? data.factRefs : []));
  const hidden = (id, kind, data) => {
    const { status } = effectiveStatus(parsed.catalogStatus, id, kind, data);
    return status === 'needs-fix' || status === 'rejected';
  };
  for (const { data: entry } of parsed.catalogEntries) {
    const facts = entry.facts.filter(({ id }) => referenced.has(id));
    if (!facts.length || hidden(entry.id, 'entry', entry)) continue;
    for (const fact of facts) {
      if (hidden(fact.id, 'fact', fact)) continue;
      const slug = fact.id.split('.')[1];
      links.set(fact.id, { title: fact.title, href: `#/services/${entry.id}?f=${encodeURIComponent(slug)}` });
    }
  }
  return links;
}

export function checkSimsForBuild(parsed) {
  if (!parsed.sims?.length) return { items: [], issues: [], facts: new Map() };
  const facts = visibleFacts(parsed);
  const ctx = simContext(parsed);
  const { items, issues } = checkSimFiles(parsed.sims, {
    ...ctx,
    factHref: (id) => facts.get(id)?.href,
  });
  return { items, issues: [...issues, ...checkSimReadings(parsed.simreads, parsed.sims, ctx)], facts };
}

export function buildSimOutputs(parsed, { includeUnverified = false } = {}) {
  const { items: checked, facts } = parsed.checkedSims ?? checkSimsForBuild(parsed);
  const { shown, excluded } = selectMaterials(materialStatuses(parsed.materialStatus, 'sims', checked), checked, includeUnverified);
  const readings = materialStatuses(parsed.materialStatus, 'simreads', parsed.simreads);
  const readingStatus = new Map(parsed.simreads.map(({ sim, data }) => [sim, readings.get(data.id).status]));
  const available = shown.filter(({ sim }) => !readingStatus.has(sim) || isShown(readingStatus.get(sim), includeUnverified));
  const lessonTitles = new Map(parsed.lessons.map(({ data }) => [data.id, data.title]));
  // 「裏づけ」には検証済みのレッスンだけを出す（未検証のレッスンは、検証済みの事実と並べると裏づけに見えるため）。
  // 未検証のシナリオも出すビルドでも同じにする（検証の画像は、そのビルドで描く）
  const lessonStatus = existingStatuses(parsed).lessons;
  const items = available.map(({ data, status, sim, texts }) => {
    return {
      id: data.id,
      sim,
      title: data.title,
      status,
      ...texts,
      config: data.config,
      toggles: data.toggles,
      references: [
        ...data.factRefs.flatMap((id) => facts.has(id) ? [facts.get(id)] : []),
        ...data.lessonRefs
          .filter((id) => lessonStatus.get(id)?.status === 'verified')
          .map((id) => ({ title: lessonTitles.get(id), href: `#/lessons/${id}` })),
      ],
    };
  });
  // 出せるシナリオが 0 件のシミュレーターも一覧に入れる（画面は、シミュレーターの名前をこの一覧から取る）。
  // 説明と「扱わないこと」は、シナリオの検証で確かめる文なので、出せるシナリオが 1 件もないあいだは出さない
  const index = SIMULATORS.map(({ id, name, description, engine }) => {
    const scenarios = items.filter(({ sim }) => sim === id).map(({ id, title, status }) => ({ id, title, status }));
    return scenarios.length
      ? { id, name, description, notCovered: engine.NOT_COVERED, scenarios, ...(readingStatus.has(id) && { readingStatus: readingStatus.get(id) }) }
      : { id, name, description: '', notCovered: [], scenarios };
  });
  return { items, index, excluded: { ...excluded, reading: shown.length - available.length } };
}

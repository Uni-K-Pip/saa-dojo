// 「くわしい説明」に並べる図鑑の事実の、順番とサービスごとの分け方
import type { CatalogEntry, CatalogFact, ServiceEntry } from '../content/types';
import { splitFactId } from './catalog';

/** これ以上の件数で、2 つ以上のサービスにまたがるときは、サービスごとに小見出しで分ける */
export const GROUP_FROM = 6;

export interface FactDetail {
  fact: CatalogFact;
  entryId: string;
  slug: string;
  serviceName: string;
}

export interface FactGroup {
  entryId: string;
  /** 小見出しにするサービスの名前。分けないときは null */
  heading: string | null;
  items: FactDetail[];
}

/** 事実の id から、読み込むエントリの id（重複なし、出てきた順） */
export const entryIdsOf = (facts: readonly string[]): string[] => [...new Set(facts.flatMap((id) => splitFactId(id)?.entryId ?? []))];

/** 事実の id を、図鑑の中身に引き当てる（図鑑にないものと、検証済みでないものは捨てる。教材を開いたまま新しい版が公開されると、新しい図鑑を読むことがある）。中心の事実が先で、その中は渡された順 */
export function factDetails(ids: readonly string[], entries: readonly (CatalogEntry | null)[], registry: readonly ServiceEntry[]): FactDetail[] {
  const byId = new Map(entries.flatMap((entry) => entry?.facts.map((fact) => [fact.id, fact] as const) ?? []));
  const names = new Map(registry.map((service) => [service.id, service.name]));
  const found = ids.flatMap((id) => {
    const fact = byId.get(id);
    const parts = splitFactId(id);
    return fact?.status === 'verified' && parts ? [{ fact, ...parts, serviceName: names.get(parts.entryId) ?? parts.entryId }] : [];
  });
  return [...found.filter(({ fact }) => fact.depth === 'core'), ...found.filter(({ fact }) => fact.depth !== 'core')];
}

export function groupFacts(details: readonly FactDetail[]): FactGroup[] {
  const ids = [...new Set(details.map(({ entryId }) => entryId))];
  if (details.length < GROUP_FROM || ids.length < 2) return details.length ? [{ entryId: ids[0], heading: null, items: [...details] }] : [];
  return ids.map((entryId) => {
    const items = details.filter((detail) => detail.entryId === entryId);
    return { entryId, heading: items[0].serviceName, items };
  });
}

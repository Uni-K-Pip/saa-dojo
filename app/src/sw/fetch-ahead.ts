// オフライン用のファイルを、まとめて・同時に取って控えへ入れる（Service Worker の install で、Workbox より先に動かす）。
//
// Workbox は 1 個ずつ順に取るので、300 個を超えると、待ち時間が個数の分だけ積み重なる。
// ここで先に入れておくと、Workbox は控えにある物を飛ばし、足りない物だけを取る。
// 全部そろったかの確かめと、そろわないときに新しい版を捨てる判断は、Workbox に任せる。
//
// 同時に取るだけでは足りない: Chromium は、準備中の Service Worker の取得を同時に 3 個までに絞る。
// そこで、小さい教材は「まとめたファイル」（data/packs/。scripts/lib/content-build.mjs が作る）で取り、
// 控えには 1 件ずつに分けて入れる。画面からは、1 件ずつ取ったときと同じに見える。

export const PACK_DIR = 'data/packs/';
/** 同時に取る数。Chromium では 3 個までに絞られるので、この数が効くのはほかのブラウザー（まだ測っていない） */
const LIMIT = 8;
/** 足りない教材がこれより少ないときは、まとめたファイルを使わずに 1 件ずつ取る（少しの更新で全部を取り直さない） */
const PACK_FROM = 10;

export interface FetchAheadOptions {
  /** 取る URL → 控えの鍵（PrecacheController.getURLsToCacheKeys() の形。どちらも絶対 URL） */
  files: ReadonlyMap<string, string>;
  /** まとめたファイルの URL（data/packs/<フォルダー>.<ハッシュ>.json）。base からの相対 */
  packs: readonly string[];
  base: string;
  cache: Cache;
}

async function get(url: string, mode: RequestCache): Promise<Response> {
  const response = await fetch(url, { cache: mode, credentials: 'same-origin' });
  if (!response.ok || response.redirected) throw new Error(`${response.status} ${url}`);
  return response;
}

/** 全部そろえば true。1 個でも失敗したら、残りを取らずに false を返す（例外は投げない） */
export async function fetchAhead({ files, packs, base, cache }: FetchAheadOptions): Promise<boolean> {
  try {
    // 前の版と中身が同じファイルは鍵も同じなので、取り直さない
    const have = new Set((await cache.keys()).map((request) => request.url));
    const missing = new Map([...files].filter(([, key]) => !have.has(key)));
    const packJobs: (() => Promise<unknown>)[] = [];

    const dataUrl = new URL('data/', base).href;
    for (const pack of packs) {
      const dir = pack.slice(PACK_DIR.length).split('.')[0];
      // まとめたファイルに入るのは、そのフォルダーの直下だけ（入れ子のフォルダーは別になる）
      const prefix = `${dataUrl}${dir}/`;
      const members = [...missing].filter(([url]) => url.startsWith(prefix) && !url.slice(prefix.length).includes('/'));
      if (members.length < PACK_FROM) continue;
      for (const [url] of members) missing.delete(url);
      packJobs.push(async () => {
        const texts = (await (await get(new URL(pack, base).href, 'default')).json()) as Record<string, unknown>;
        // 1 件でも本文（文字列）でなければ、何も入れずにやめる。入れてしまうと、Workbox は取り直さない
        const bodies = members.map(([url, key]) => {
          const text = texts[url.slice(dataUrl.length)];
          if (typeof text !== 'string') throw new Error(`${pack} に ${url} の本文がない`);
          return [key, text] as const;
        });
        await Promise.all(bodies.map(([key, text]) =>
          cache.put(key, new Response(text, { headers: { 'Content-Type': 'application/json' } }))));
      });
    }
    const fileJobs = [...missing].map(([url, key]) => async () => {
      // 鍵に版の印が付く物は、ブラウザーの一時的な控えを使わずに取る（Workbox と同じ）。
      // 本文が途中で切れたら put が失敗し、控えには何も残らない
      await cache.put(key, await get(url, key === url ? 'default' : 'reload'));
    });
    // まとめたファイルは大きいので最後に取る。初めて開いた人の画面が、まだ読み込み中のことがあり、先に取ると回線を取り合う
    const jobs = [...fileJobs, ...packJobs];

    let failed = false;
    const worker = async () => {
      for (let job = jobs.shift(); job && !failed; job = jobs.shift()) {
        await job().catch(() => { failed = true; });
      }
    };
    await Promise.all(Array.from({ length: LIMIT }, worker));
    return !failed;
  } catch {
    return false;
  }
}

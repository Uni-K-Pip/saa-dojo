// 読み込んだコンテンツの Promise を覚える。同じキーには同じ Promise を返す（React の use() 向け）。
// 失敗した読み込みも残す（消すと、use() の描き直しのたびに要求を出し直し、誤りの画面に届かない）。
// 画面を移ったとき（dropFailedContent）と「再試行」（clearContentCache）で消して、取り直せるようにする。

export const MANIFEST = 'manifest.json';

const cache = new Map<string, Promise<unknown>>();
const failed = new Set<string>();
let visit = 0;

export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    cache.set(key, p);
    const startedIn = visit;
    p.catch(() => {
      if (cache.get(key) !== p) return;
      // 移る前に始めた読み込みの失敗は残さない
      if (startedIn === visit) failed.add(key);
      else cache.delete(key);
      // 一覧が古いせいかもしれないので、次は一覧から取り直す
      if (key !== MANIFEST) cache.delete(MANIFEST);
    });
  }
  return p;
}

/** 読み込みに失敗したあとに再試行できるよう、キャッシュを消す */
export function clearContentCache(): void {
  cache.clear();
  failed.clear();
}

/** 失敗の代わりの値を返した読み込みも、失敗と同じように、画面を移ったあとに取り直す */
export function markFailed(key: string): void {
  failed.add(key);
}

/** 一覧だけを残して消す（一覧の版が変わったとき） */
export function keepOnlyManifest(): void {
  for (const key of cache.keys()) if (key !== MANIFEST) cache.delete(key);
  failed.clear();
}

/** 画面を移ったあとと、失敗を画面の一部に閉じ込めたあとに呼ぶ。失敗した読み込みだけを忘れ、次に使うときに取り直す */
export function dropFailedContent(): void {
  visit += 1;
  for (const key of failed) cache.delete(key);
  failed.clear();
}

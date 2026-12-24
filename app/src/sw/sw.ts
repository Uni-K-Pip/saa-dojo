// Service Worker の本体。アプリと全教材を控えに入れ、オフラインでも開けるようにする。
// 登録と更新の知らせは components/UpdateToast.tsx、控えに入れるファイルの一覧は vite.config.ts が決める。
import { cleanupOutdatedCaches, PrecacheController, PrecacheRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { fetchAhead, PACK_DIR } from './fetch-ahead';

declare const self: ServiceWorkerGlobalScope;

// まとめたファイルは取るときだけ使い、控えには入れない
const manifest = self.__WB_MANIFEST as { url: string; revision: string | null }[];
const packs = manifest.map(({ url }) => url).filter((url) => url.startsWith(PACK_DIR));
const controller = new PrecacheController();
controller.addToCacheList(manifest.filter(({ url }) => !url.startsWith(PACK_DIR)));

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(controller.strategy.cacheName);
      await fetchAhead({ files: controller.getURLsToCacheKeys(), packs, base: self.location.href, cache });
      // 足りない物を取り、1 個でも取れなければ install を失敗させる（前の版がそのまま使われる）
      await controller.install(event);
    })(),
  );
});

// 前の版の控えは、新しい版に切り替わるときに消す
self.addEventListener('activate', (event) => void controller.activate(event));
cleanupOutdatedCaches();

// 知らせの「再読み込み」が押されたときだけ、待っている新しい版に切り替える
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

registerRoute(new PrecacheRoute(controller));
registerRoute(new NavigationRoute(controller.createHandlerBoundToURL('index.html')));

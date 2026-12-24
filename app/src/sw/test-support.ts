// Service Worker のテストで使う、控え（Cache）の代わり。使う操作だけを持つ
export function memoryCache() {
  const store = new Map<string, Response>();
  const urlOf = (key: RequestInfo | URL) => (key instanceof Request ? key.url : String(key));
  return {
    store,
    keys: async () => [...store.keys()].map((url) => new Request(url)),
    match: async (key: RequestInfo | URL) => store.get(urlOf(key))?.clone(),
    put: async (key: RequestInfo | URL, response: Response) => {
      // 本物と同じく、本文を最後まで受け取れたときだけ残す
      const body = await response.arrayBuffer();
      store.set(urlOf(key), new Response(body, response));
    },
    delete: async (key: RequestInfo | URL) => store.delete(urlOf(key)),
  };
}

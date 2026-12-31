import { useEffect, useState } from 'react';
import { db } from '../db/db';
import { uuid } from '../domain/events';
import type { MockSession } from '../domain/session';

type LocalMock = MockSession & { screenId?: string };
export type MockScreen = { id?: string; lost: boolean };
type Screen = MockScreen | 'checking' | 'elsewhere' | 'lost' | 'failed';

export function canSaveMock(session: LocalMock, screen: MockScreen) {
  return session.finishedAt === undefined && (screen.id === undefined || session.screenId === screen.id);
}

export function useMockScreen(id: string) {
  const [screen, setScreen] = useState<Screen>(() => navigator.locks ? 'checking' : { lost: false });
  const [request, setRequest] = useState({ steal: false });

  useEffect(() => {
    const locks = navigator.locks;
    if (!locks) return;
    let stopped = false;
    let release: (() => void) | undefined;
    const owner = { id: uuid(), lost: false };

    async function open() {
      // StrictMode の最初の後始末と、直前の画面の解放を先に済ませる。
      await Promise.resolve();
      if (stopped) return;
      try {
        const previous = (await db.sessions.get(id) as LocalMock | undefined)?.screenId;
        if (stopped) return;
        await locks.request(`saa-dojo:mock:${id}`, request.steal ? { steal: true } : { ifAvailable: true }, async (lock) => {
          if (stopped || owner.lost) return;
          if (!lock) {
            setScreen('elsewhere');
            return;
          }
          // 取得の知らせを待つ間に引き継がれていたら、新しい画面の印を上書きしない。
          const status = await db.transaction('rw', db.sessions, async () => {
            const session = await db.sessions.get(id) as LocalMock | undefined;
            if (stopped || owner.lost || session?.kind !== 'mock' || session.finishedAt !== undefined) return;
            if (session.screenId !== previous) return 'elsewhere';
            const marked: LocalMock = { ...session, screenId: owner.id };
            await db.sessions.put(marked);
          });
          if (stopped || owner.lost) return;
          if (status === 'elsewhere') return setScreen('elsewhere');
          setScreen(owner);
          await new Promise<void>((resolve) => { release = resolve; });
        });
      } catch (error) {
        if (stopped) return;
        // steal で request が拒否されても、保持中の処理自体は終わらない。
        owner.lost = true;
        release?.();
        const taken = error instanceof DOMException && error.name === 'AbortError';
        setScreen(taken ? (release ? 'lost' : 'elsewhere') : 'failed');
      }
    }

    const stop = () => {
      stopped = true;
      release?.();
    };
    const hide = () => {
      stop();
      owner.lost = true;
      setScreen('checking');
    };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) setRequest({ steal: false });
    };
    void open();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      stop();
    };
  }, [id, request]);

  function takeOver() {
    setScreen('checking');
    setRequest({ steal: screen !== 'failed' });
  }

  return { screen, takeOver };
}

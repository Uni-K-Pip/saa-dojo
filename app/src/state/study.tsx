// 学習記録（イベントログ）と、そこから求めた履歴・設定を画面に配る
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { AppEvent } from '../domain/events';
import { usableEvents } from '../domain/event-check';
import { buildHistory, type History } from '../domain/history';
import { deriveSettings, type Settings } from '../domain/settings';

export interface StudyState {
  /** 画面の計算に使える記録 */
  events: AppEvent[];
  /** 端末にある記録のすべて（計算に使えない物も含む。書き出しと同期の対象） */
  stored: { count: number; firstAt: number | null };
  history: History;
  settings: Settings;
}

const StudyContext = createContext<StudyState | null>(null);

export function StudyProvider({ children }: { children: ReactNode }) {
  // データベースを開けなかった失敗は useLiveQuery からは届かず、読み込み中のまま止まるので、ここで受けて外側の誤りの画面に渡す
  const [openError, setOpenError] = useState<Error | null>(null);
  useEffect(() => {
    db.open().catch((e: unknown) => setOpenError(e instanceof Error ? e : new Error(String(e))));
  }, []);
  if (openError) throw openError;
  const all = useLiveQuery(async () => db.events.orderBy('at').toArray(), []);
  const value = useMemo<StudyState | null>(
    () => {
      if (!all) return null;
      const events = usableEvents(all);
      return { events, stored: { count: all.length, firstAt: all[0]?.at ?? null }, history: buildHistory(events), settings: deriveSettings(events) };
    },
    [all],
  );
  if (!value) {
    return (
      <div className="page-loading" role="status">
        読み込み中…
      </div>
    );
  }
  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}

export function useStudy(): StudyState {
  const v = useContext(StudyContext);
  if (!v) throw new Error('StudyProvider の外で useStudy が呼ばれました');
  return v;
}

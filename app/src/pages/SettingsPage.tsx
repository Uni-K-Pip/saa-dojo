// 設定: 試験日、1日の目標、テーマ、文字サイズ、くわしい説明の印、フラッシュカード、書き出し・読み込み、リセット、同期
import { Suspense, useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type FocusEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { appendEvent, getAllEvents, getDeviceId, LAST_BACKUP_KEY, mergeEvents, resetAllData, setMeta } from '../db/repo';
import { backupFileName, makeBackup, parseBackup } from '../domain/backup';
import { usableEvents } from '../domain/event-check';
import type { AppEvent } from '../domain/events';
import type { SessionRecord } from '../domain/session';
import type { FontSizeSetting, SettingKey, Settings, ThemeSetting } from '../domain/settings';
import { lazyScreen } from '../components/lazyScreen';
import { activeSessions, sessionPath } from '../state/sessions';
import { useStudy } from '../state/study';
import { useNow } from '../state/useNow';

const SyncSection = lazyScreen(() => import('../components/SyncSection'));

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: '端末に合わせる' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
];
const FONT_SIZES: { value: FontSizeSetting; label: string }[] = [
  { value: 'small', label: '小' },
  { value: 'medium', label: '中' },
  { value: 'large', label: '大' },
  { value: 'xlarge', label: '特大' },
];

function useSetting() {
  const { settings } = useStudy();
  return <K extends SettingKey>(key: K, value: Settings[K]) => {
    if (settings[key] === value) return;
    void appendEvent({ type: 'setting', key, value });
  };
}

/** 日付の欄の中身を直接書き換えるキー（Process は日本語入力がオンのときの打鍵。Alt と矢印はカレンダーを開くので除く） */
const isTyping = (e: KeyboardEvent) => !e.altKey && /^(\d|Process|Backspace|Delete|Arrow(Up|Down|Left|Right))$/.test(e.key);

/**
 * 欄を離れたときに保存する入力欄。読み込みや同期で設定が変わったら、入力の途中でなければ欄にも反映する。
 * picker は、カレンダーから選べる欄。キーで打っている間は待ち、選んだときはその場で保存する
 */
function useDraft(saved: string, commit: (text: string) => boolean, { picker = false } = {}) {
  const typing = useRef(!picker);
  // まだ保存していない入力。「戻る」などで欄が取り除かれると onBlur が届かないことがあるので、そのときに保存する
  const pending = useRef<string | null>(null);
  const latestCommit = useRef(commit);
  useEffect(() => {
    latestCommit.current = commit;
  });
  useEffect(
    () => () => {
      if (pending.current !== null) latestCommit.current(pending.current);
      pending.current = null;
    },
    [],
  );
  const [text, setText] = useState(saved);
  const [shown, setShown] = useState(saved);
  const [editing, setEditing] = useState(false);
  if (saved !== shown && !editing) {
    setShown(saved);
    setText(saved);
  }
  return {
    value: text,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (picker) typing.current = isTyping(e);
    },
    onPointerDown: () => {
      if (picker) typing.current = false;
    },
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      setText(e.target.value);
      const picked = !typing.current && !e.target.validity.badInput;
      setEditing(!picked);
      pending.current = picked || e.target.validity.badInput ? null : e.target.value;
      if (!picked) return;
      setShown(saved);
      if (!commit(e.target.value)) setText(saved);
    },
    onBlur: (e: FocusEvent<HTMLInputElement>) => {
      if (picker) typing.current = false;
      pending.current = null;
      if (!editing) return;
      setEditing(false);
      setShown(saved);
      // 書きかけ（日付の一部だけなど）は値が空として届くので、空欄と区別して元に戻す
      if (e.target.validity.badInput || !commit(text)) setText(saved);
    },
  };
}

function GeneralSection() {
  const { settings } = useStudy();
  const set = useSetting();
  const examDate = useDraft(
    settings.examDate ?? '',
    (text) => {
      if (text && !/^[2-9]\d{3}-/.test(text)) return false; // 年の打ちかけ（0020 年など）
      set('examDate', text || null);
      return true;
    },
    { picker: true },
  );
  const goal = useDraft(settings.dailyGoal ? String(settings.dailyGoal) : '', (text) => {
    const n = Number(text);
    if (text.trim() === '') set('dailyGoal', null);
    else if (Number.isInteger(n) && n >= 1 && n <= 500) set('dailyGoal', n);
    else return false;
    return true;
  });
  const cards = useDraft(String(settings.newCardsPerDay), (text) => {
    const n = Number(text);
    if (text.trim() === '' || !Number.isInteger(n) || n < 0 || n > 200) return false;
    set('newCardsPerDay', n);
    return true;
  });
  return (
    <section className="card" aria-labelledby="general-h">
      <h2 id="general-h">学習</h2>
      <label className="field">
        <span>試験日</span>
        {/* 上限を 4 桁の年にしないと、年の欄が 6 桁まで待ち、続けて打った月と日が年に入る */}
        <input type="date" max="9999-12-31" {...examDate} />
      </label>
      <label className="field">
        <span>1日の目標（問題数。空欄なら試験日から逆算）</span>
        <input type="number" inputMode="numeric" min={1} max={500} {...goal} placeholder="自動" />
      </label>
      <label className="field">
        <span>フラッシュカードの1日あたりの新しいカード</span>
        <input type="number" inputMode="numeric" min={0} max={200} {...cards} />
      </label>
    </section>
  );
}

function AppearanceSection() {
  const { settings } = useStudy();
  const set = useSetting();
  return (
    <section className="card" aria-labelledby="appearance-h">
      <h2 id="appearance-h">表示</h2>
      <fieldset>
        <legend>テーマ</legend>
        <div className="chips">
          {THEMES.map((t) => (
            <label key={t.value} className="chip">
              <input type="radio" name="theme" checked={settings.theme === t.value} onChange={() => set('theme', t.value)} />
              {t.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>文字サイズ</legend>
        <div className="chips">
          {FONT_SIZES.map((f) => (
            <label key={f.value} className="chip">
              <input type="radio" name="font-size" checked={settings.fontSize === f.value} onChange={() => set('fontSize', f.value)} />
              {f.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset aria-describedby="fact-marks-note">
        <legend>文と表の「＋」の印</legend>
        <div className="chips">
          {[true, false].map((shown) => (
            <label key={String(shown)} className="chip">
              <input type="radio" name="fact-marks" checked={settings.factMarks === shown} onChange={() => set('factMarks', shown)} />
              {shown ? '出す' : '出さない'}
            </label>
          ))}
        </div>
        <p id="fact-marks-note" className="small muted">
          レッスン・早見表・ガイドの文と表と、問題に答えたあとの理由と解説に付く印です。押すと、くわしい説明が開きます。「出さない」にしても、フラッシュカードと用語集の「くわしい説明」はそのまま使えます。
        </p>
      </fieldset>
    </section>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = r.onabort = () => reject(r.error);
    r.readAsText(file);
  });
}

function resumableSessions(sessions: readonly SessionRecord[], events: readonly AppEvent[]) {
  // 読み込んだ結果がある模試は、端末に途中の回が残っていても、開くと結果へ移る。
  const submitted = new Set(events.flatMap((e) => e.type === 'mock-result' ? [e.sessionId] : []));
  return sessions.filter((s) => s.kind !== 'mock' || !submitted.has(s.id));
}

function omittedRounds(sessions: readonly SessionRecord[]) {
  const practice = sessions.filter((s) => s.kind === 'practice').length;
  const mock = sessions.length - practice;
  const rounds = [practice && `演習 ${practice} 回`, mock && `模試 ${mock} 回`].filter(Boolean).join('と');
  return rounds ? `途中の${rounds}は、ファイルに入りません。` : '';
}

const RESUME_LIMIT = 3;

function OmittedRounds({ sessions, summaryId }: { sessions: readonly SessionRecord[]; summaryId: string }) {
  const now = useNow();
  return (
    <>
      <p id={summaryId} className="small" role="status">
        {omittedRounds(sessions)}
        {sessions.some((s) => s.kind === 'practice') && ' 演習で答え終わった問題の記録は入ります。'}
        {sessions.some((s) => s.kind === 'mock') && ' 模試の答えは提出するまで入りません。'}
      </p>
      <ul className="list" aria-label="途中の回">
        {sessions.slice(0, RESUME_LIMIT).map((s, i) => {
          const total = s.questionIds.length;
          const position = total ? `${Math.min(s.index + 1, total)} 問目` : '問題なし';
          const expired = s.kind === 'mock' && now >= s.startedAt + s.timeLimitMs;
          const note = expired ? `${summaryId}-${i}` : undefined;
          return (
            <li key={s.id} className="row-between">
              <div>
                {s.title}（{position}）
                {expired && <div id={note} className="small">時間切れです。開くと採点されるか、採点できる答えがなければ終了します。</div>}
              </div>
              <Link className="btn" to={sessionPath(s)} aria-label={`続きを開く（${s.title}、${position}）`} aria-describedby={note}>
                続きを開く
              </Link>
            </li>
          );
        })}
      </ul>
      {sessions.length > RESUME_LIMIT && <p className="small muted">ほか {sessions.length - RESUME_LIMIT} 件</p>}
    </>
  );
}

// 読み込み中にほかの画面へ移って設定を開き直しても、終わるまでリセットを待つ。
let readingFile = false;
const importListeners = new Set<() => void>();

function subscribeImport(listener: () => void) {
  importListeners.add(listener);
  return () => importListeners.delete(listener);
}

function setImporting(value: boolean) {
  readingFile = value;
  for (const listener of importListeners) listener();
}

type BackupState = { sessions: readonly SessionRecord[] | undefined; importing: boolean };

function BackupSection({ sessions, importing }: BackupState) {
  const { stored } = useStudy();
  const summaryId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    void navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(null));
  }, []);

  async function exportAll() {
    const now = Date.now();
    // 別の画面からの提出が、記録と途中の回の読み取りの間に入らないようにする。
    const [events, active] = await db.transaction('r', db.events, db.sessions, () => Promise.all([getAllEvents(), activeSessions()]));
    const backup = makeBackup(events, await getDeviceId(), now);
    download(backupFileName(now), JSON.stringify(backup));
    await setMeta(LAST_BACKUP_KEY, now);
    const omitted = omittedRounds(resumableSessions(active, usableEvents(events)));
    setMessage({ kind: 'ok', text: [`${backup.events.length} 件の記録を書き出しました。`, omitted].filter(Boolean).join(' ') });
  }

  async function importFile(file: File) {
    setImporting(true);
    try {
      const r = parseBackup(await readText(file));
      if (!r.ok) {
        setMessage({ kind: 'error', text: `読み込めませんでした: ${r.error}` });
        return;
      }
      const added = await mergeEvents(r.events);
      setMessage({
        kind: 'ok',
        text: `${added} 件の記録を追加しました（すでにあった記録 ${r.events.length - added} 件${r.skipped ? `・形式の合わない記録 ${r.skipped} 件` : ''}は除きました）。`,
      });
    } catch {
      setMessage({ kind: 'error', text: 'ファイルを読み込めませんでした。' });
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="card" aria-labelledby="backup-h">
      <h2 id="backup-h">書き出し・読み込み</h2>
      <p className="small muted">
        学習記録（{stored.count} 件）は、このブラウザに保存されています。週に1回は書き出すか、下の同期を使ってください。読み込むと、いまの記録に足し合わされます（同じ記録は重複しません）。
      </p>
      {persisted === false && <p className="notice warn small">このブラウザでは保存領域が永続化されていません。空き容量が減ると記録が消されることがあります。</p>}
      {!sessions && <p className="small" role="status">途中の回を確認しています。</p>}
      {sessions && sessions.length > 0 && <OmittedRounds sessions={sessions} summaryId={summaryId} />}
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={!sessions} aria-describedby={sessions?.length ? summaryId : undefined} onClick={() => void exportAll()}>
          JSON で書き出す
        </button>
        <button type="button" className="btn" disabled={importing} onClick={() => fileRef.current?.click()}>
          ファイルから読み込む
        </button>
        <input
          ref={fileRef}
          type="file"
          disabled={importing}
          accept="application/json,.json,.ndjson,.jsonl"
          className="visually-hidden"
          tabIndex={-1}
          aria-label="読み込むファイル"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
      </div>
      {message && (
        <p className={`notice ${message.kind === 'ok' ? 'ok' : 'error'}`} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}

// 経過時間だけの保存でも表示順が変わるため、回と問題位置を ID 順で比べる。
const roundIds = (sessions: readonly SessionRecord[]) => JSON.stringify(sessions.map((s) => [s.id, s.index] as const).sort());

function ResetSection({ sessions, importing }: BackupState) {
  const [step, setStep] = useState<'idle' | 'confirm' | 'done'>('idle');
  const [confirmedIds, setConfirmedIds] = useState<string>();
  const summaryId = useId();
  const reasonId = useId();
  const reason = importing ? 'ファイルの読み込みが終わるまで消せません。' : !sessions ? '途中の回を確認しています。' : '';
  const ids = sessions && roundIds(sessions);
  const agree = confirmedIds !== undefined && confirmedIds === ids;
  if (confirmedIds !== undefined && !agree) setConfirmedIds(undefined);
  const resetButton = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (step === 'confirm') confirmation.current?.focus();
    if (step === 'idle' && returning.current) {
      resetButton.current?.focus();
      returning.current = false;
    }
  }, [step]);
  return (
    <section className="card" aria-labelledby="reset-h">
      <h2 id="reset-h">リセット</h2>
      <p className="small muted">
        この端末の学習記録・設定・途中の演習と模試をすべて消します。元に戻せないので、先に書き出してください。同期を使っている場合、同期先の記録は消えず、次の同期で戻ります。
      </p>
      {step === 'idle' && (
        <button ref={resetButton} type="button" className="btn danger" onClick={() => setStep('confirm')}>
          すべての記録を消す…
        </button>
      )}
      {step === 'confirm' && (
        <div
          ref={confirmation}
          className="notice error"
          tabIndex={-1}
          role="group"
          aria-label="リセットの確認"
          aria-describedby={sessions?.length ? summaryId : undefined}
        >
          {sessions && sessions.length > 0 && <OmittedRounds sessions={sessions} summaryId={summaryId} />}
          {reason && <p className="small" id={reasonId} role="status">{reason}</p>}
          <label className="chip" style={{ minHeight: 44 }}>
            <input type="checkbox" disabled={!sessions} checked={agree} onChange={(e) => setConfirmedIds(e.target.checked ? ids : undefined)} />
            元に戻せないことを理解しました
          </label>
          <div className="btn-row">
            <button
              type="button"
              className="btn danger"
              disabled={!agree || !sessions || importing}
              aria-describedby={reason ? reasonId : undefined}
              onClick={async () => {
                setConfirmedIds(undefined);
                // 一覧の表示が追いつく前に別の画面で始めた回も、確認なしで消さない。
                const cleared = await resetAllData(async () => {
                  const results = await db.events.where('type').equals('mock-result').toArray();
                  return confirmedIds === roundIds(resumableSessions(await activeSessions(), usableEvents(results)));
                });
                if (cleared) setStep('done');
              }}
            >
              消す
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                returning.current = true;
                setStep('idle');
                setConfirmedIds(undefined);
              }}
            >
              やめる
            </button>
          </div>
        </div>
      )}
      {step === 'done' && (
        <p className="notice ok" role="status">
          すべての記録を消しました。
        </p>
      )}
    </section>
  );
}

export default function SettingsPage() {
  const { events } = useStudy();
  const active = useLiveQuery(activeSessions, []);
  const sessions = active && resumableSessions(active, events);
  const importing = useSyncExternalStore(subscribeImport, () => readingFile);
  return (
    <div>
      <h1>設定</h1>
      <GeneralSection />
      <AppearanceSection />
      <BackupSection sessions={sessions} importing={importing} />
      <Suspense fallback={<div className="card">読み込み中…</div>}>
        <SyncSection />
      </Suspense>
      <ResetSection sessions={sessions} importing={importing} />
    </div>
  );
}

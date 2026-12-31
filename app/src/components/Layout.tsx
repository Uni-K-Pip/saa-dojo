import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router';
import { loadManifest } from '../content/loader';
import { ErrorBoundary } from './ErrorBoundary';

export interface NavItem {
  to: string;
  label: string;
  icon: string;
  group: string;
  /** 出力に 1 件以上あるときだけ出す教材（manifest の件数で判定） */
  whenAny?: 'labs' | 'patterns' | 'sims';
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'ホーム', icon: '⌂', group: '' },
  { to: '/course', label: '学習コース', icon: '🧭', group: '学ぶ' },
  { to: '/basics', label: '基礎講座', icon: '🔰', group: '学ぶ' },
  { to: '/roadmap', label: 'ロードマップ', icon: '🗺', group: '学ぶ' },
  { to: '/sims', label: 'シミュレーター', icon: '▦', group: '学ぶ', whenAny: 'sims' },
  { to: '/labs', label: 'ミニラボ', icon: '🧪', group: '学ぶ', whenAny: 'labs' },
  { to: '/patterns', label: '設計パターン', icon: '🧩', group: '学ぶ', whenAny: 'patterns' },
  { to: '/practice', label: '演習', icon: '✎', group: '解く' },
  { to: '/mock', label: '模擬試験', icon: '⏱', group: '解く' },
  { to: '/review', label: '復習', icon: '↻', group: '解く' },
  { to: '/last-review', label: '直前の見直し', icon: '⚑', group: '解く' },
  { to: '/drill', label: '判断軸ドリル', icon: '⚡', group: '解く' },
  { to: '/flashcards', label: 'フラッシュカード', icon: '🃏', group: '覚える' },
  { to: '/services', label: 'サービス図鑑', icon: '☁', group: '調べる' },
  { to: '/glossary', label: '用語集', icon: '📖', group: '調べる' },
  { to: '/docs', label: '早見表・ガイド', icon: '📑', group: '調べる' },
  { to: '/readiness', label: '合格準備度', icon: '🎯', group: '確かめる' },
  { to: '/analysis', label: '弱点分析', icon: '📊', group: '確かめる' },
  { to: '/settings', label: '設定', icon: '⚙', group: 'その他' },
  { to: '/about', label: 'このアプリについて', icon: 'ℹ', group: 'その他' },
];

/** 件数で出し分ける項目を除いたメニュー。manifest が読めないあいだは出さない */
export function useNavItems(): NavItem[] {
  const [counts, setCounts] = useState<Partial<Record<'labs' | 'patterns' | 'sims', number>>>({});
  useEffect(() => {
    let alive = true;
    loadManifest()
      .then((m) => { if (alive) setCounts({ labs: m.counts.labs ?? 0, patterns: m.counts.patterns ?? 0, sims: m.counts.sims ?? 0 }); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return NAV_ITEMS.filter((i) => !i.whenAny || (counts[i.whenAny] ?? 0) > 0);
}

const BOTTOM: { to: string; label: string; icon: string }[] = [
  { to: '/', label: 'ホーム', icon: '⌂' },
  { to: '/course', label: '学ぶ', icon: '🧭' },
  { to: '/practice', label: '演習', icon: '✎' },
  { to: '/review', label: '復習', icon: '↻' },
  { to: '/menu', label: 'メニュー', icon: '☰' },
];

function SideNav() {
  const navItems = useNavItems();
  let lastGroup = '';
  const items: ReactNode[] = [];
  for (const item of navItems) {
    if (item.group && item.group !== lastGroup) {
      items.push(
        <li key={`g-${item.group}`} className="nav-group" aria-hidden="true">
          {item.group}
        </li>,
      );
      lastGroup = item.group;
    }
    items.push(
      <li key={item.to}>
        <NavLink to={item.to} end={item.to === '/'}>
          {item.label}
        </NavLink>
      </li>,
    );
  }
  return (
    <nav className="side-nav" aria-label="メインメニュー">
      <ul>{items}</ul>
    </nav>
  );
}

export function Layout({ toast }: { toast?: ReactNode }) {
  const location = useLocation();
  const navigation = useNavigationType();
  const mainRef = useRef<HTMLElement>(null);
  // 前の画面を下まで読んでいても、次の画面は頭から見せる。「戻る」「進む」ではブラウザーが元の位置に戻すので触らない。
  // 同じ画面の中の移動（検索や絞り込み）では動かさない
  const shownPath = useRef(location.pathname);
  useLayoutEffect(() => {
    if (shownPath.current === location.pathname) return;
    shownPath.current = location.pathname;
    if (navigation !== 'POP') window.scrollTo?.(0, 0);
  }, [location.pathname, navigation]);
  return (
    <div className="app">
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          // URL の # は画面の切り替えに使うので、たどらずにフォーカスだけを移す
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        本文へ移動
      </a>
      <header className="app-header">
        <NavLink to="/" className="brand">
          SAA Dojo
        </NavLink>
        <span className="badge info">非公式</span>
        <span className="header-spacer" />
        <NavLink to="/settings" className="btn small" aria-label="設定">
          ⚙
        </NavLink>
      </header>
      <div className="app-body">
        <SideNav />
        <main id="main" ref={mainRef} className="main" tabIndex={-1}>
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense
              fallback={
                <div className="page-loading" role="status">
                  読み込み中…
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </ErrorBoundary>
          <footer className="app-footer">
            非公式の学習アプリです。Amazon Web Services, Inc. およびその関連会社とは関係ありません。
          </footer>
        </main>
      </div>
      <nav className="bottom-nav" aria-label="主なメニュー">
        {BOTTOM.map((b) => (
          <NavLink key={b.to} to={b.to} end={b.to === '/'}>
            <span className="nav-icon" aria-hidden="true">
              {b.icon}
            </span>
            <span>{b.label}</span>
          </NavLink>
        ))}
      </nav>
      {toast}
    </div>
  );
}

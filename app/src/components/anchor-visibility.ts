// くわしい説明を閉じたあと、押した印を画面の中央へ送るかの判定

/** 上の固定の帯の高さ */
export const HEADER_HEIGHT = 64;
/** 下のメニューの高さ（styles.css の --nav-h） */
export const BOTTOM_NAV_HEIGHT = 60;
/** この幅からは下のメニューを出さない（styles.css のメディアクエリ） */
const WIDE_WIDTH = 900;

export interface ViewportSize {
  width: number;
  height: number;
}

/**
 * 説明を開いている間に画面の大きさが変わり、印が帯やメニューの裏か画面の外になったときだけ true。
 * 大きさが同じなら、元の位置へ戻すだけにする（半分だけ見えていた印を押しても、本文を動かさない）。
 */
export function shouldRecenter(box: { top: number; bottom: number }, opened: ViewportSize, now: ViewportSize): boolean {
  if (opened.width === now.width && opened.height === now.height) return false;
  const bottom = now.height - (now.width < WIDE_WIDTH ? BOTTOM_NAV_HEIGHT : 0);
  return box.top < HEADER_HEIGHT || box.bottom > bottom;
}

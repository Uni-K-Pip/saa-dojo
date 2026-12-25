import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// 保留模試（mockA・mockB・mockC）はテストで開かない

test('演習で1問解く', async ({ page }) => {
  await page.goto('./#/practice');
  await expect(page.getByRole('heading', { name: '演習', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /問を解く$/ }).click();

  await expect(page.getByRole('button', { name: '回答する' })).toBeDisabled();
  const options = page.locator('.options input');
  const multiple = (await options.first().getAttribute('type')) === 'checkbox';
  const hint = page.locator('.sticky-actions .hint');
  // single は1つ、multiple は指定された数だけ選ぶ
  await options.nth(0).check();
  if (multiple) {
    let i = 1;
    while (/あと/.test((await hint.textContent()) ?? '') && i < 6) await options.nth(i++).check();
  }
  await page.getByRole('radio', { name: '確信' }).check();
  await page.getByRole('button', { name: '回答する' }).click();

  await expect(page.locator('.result-banner')).toBeVisible();
  await expect(page.getByRole('heading', { name: '解説' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ChatGPT に聞く' })).toHaveAttribute('href', /^https:\/\/chatgpt\.com\/\?q=/);
});

test('5問のミニ模試を解いて見直し画面を開く', async ({ page }) => {
  await page.goto('./#/mock');
  await page.getByRole('radio', { name: /ミニ 5 問/ }).check();
  await page.getByRole('button', { name: '5 問で始める' }).click();

  for (let i = 1; i <= 5; i++) {
    await expect(page.getByText(`問 ${i} / 5`)).toBeVisible();
    // 回答は保存してから反映されるので、クリックして選択状態を待つ
    const first = page.locator('.options input').first();
    await first.click();
    await expect(first).toBeChecked();
    if (i < 5) await page.getByRole('button', { name: '次へ →' }).click();
  }
  await page.getByRole('button', { name: '見直しへ' }).click();
  await expect(page.getByRole('heading', { name: '見直し', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '提出する' })).toBeVisible();
});

test('ナビからサービス図鑑を開き、S3 を検索して詳細を見る', async ({ page }) => {
  await page.goto('./#/');
  await page.getByRole('link', { name: 'メニュー' }).click();
  await page.getByRole('link', { name: 'サービス図鑑' }).click();
  await expect(page.getByRole('heading', { name: 'サービス図鑑', level: 1 })).toBeVisible();

  await page.getByRole('searchbox', { name: 'サービスを検索' }).fill('S3');
  await page.getByRole('link', { name: 'Amazon S3', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Amazon S3', level: 1 })).toBeVisible();
  // 図鑑の解説がなくても、演習への入口は出る
  await expect(page.getByRole('link', { name: 'このサービスの問題を演習する' })).toBeVisible();
});

type Marked = { id: string; marks?: { row?: true }[] };
/** 印がいちばん多い教材を、ビルドの出力から選ぶ（教材を直すと印が一時的に消えるので、決まった教材を名指ししない） */
async function mostMarked(request: APIRequestContext, kind: 'lesson' | 'doc', row: boolean): Promise<string> {
  const read = async <T>(path: string) => (await (await request.get(`./data/${path}`)).json()) as T;
  const { files } = await read<{ files: Record<string, { path: string }> }>('manifest.json');
  const materials = kind === 'doc'
    ? await read<Marked[]>(files.docs!.path)
    : await Promise.all(Object.entries(files).filter(([key]) => key.startsWith('lesson:')).map(([, file]) => read<Marked>(file.path)));
  const count = ({ marks = [] }: Marked) => marks.filter((mark) => !!mark.row === row).length;
  const best = materials.reduce((a, b) => (count(b) > count(a) ? b : a));
  if (count(best) < 5) throw new Error(`くわしい説明の印（${row ? '表の行' : '文'}）が 5 つ以上ある${kind === 'doc' ? '早見表・ガイド' : 'レッスン'}が、ビルドの出力にありません。content/saa-c03/fact-links.json と npm run validate の警告を確かめてください`);
  return `${kind === 'doc' ? 'docs' : 'lessons'}/${best.id}`;
}
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

test('レッスンの文の終わりの印から説明を開き、閉じると印に戻る', async ({ page, request }) => {
  await page.goto(`./#/${await mostMarked(request, 'lesson', false)}`);
  const mark = page.locator('p .fact-mark, li .fact-mark').nth(3);
  await mark.waitFor();
  const height = page.viewportSize()!.height;
  const placeAt = (y: number) => mark.evaluate((el, top) => window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - top), y);
  await placeAt(120);
  const before = await scrollY(page);
  await mark.click();
  const sheet = page.getByRole('dialog', { name: 'この文のくわしい説明' });
  await expect(sheet.getByRole('link', { name: /サービス図鑑で出典を見る/ }).first()).toBeVisible();
  await expect(page.locator('.fact-open').first()).toBeAttached();
  const bottom = async () => {
    const box = (await sheet.boundingBox())!;
    return Math.round(box.y + box.height);
  };
  await expect.poll(bottom).toBe(height); // 下から出る動きが終わるまで待つ
  expect((await sheet.boundingBox())!.height).toBeLessThanOrEqual(height * 0.7 + 1);
  // 紙の上でも外でも、後ろの本文は動かない
  await page.mouse.move(100, 50);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(200);
  expect(await scrollY(page)).toBe(before);

  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(mark).toBeFocused();
  expect(await scrollY(page)).toBe(before);

  // 外側を押しても閉じる。開いてすぐの 2 回目の操作では閉じない
  await mark.click();
  await page.mouse.click(100, 50);
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(350);
  await page.mouse.click(100, 50);
  await expect(sheet).toHaveCount(0);
  await expect(mark).toBeFocused();

  // 紙に隠れる所の印は、紙のすぐ上に見える所まで送り、閉じると元の位置に戻す
  await placeAt(height - 140);
  const low = await scrollY(page);
  await mark.click();
  await expect(sheet.getByRole('link').first()).toBeVisible();
  await expect.poll(bottom).toBe(height);
  const box = (await mark.boundingBox())!;
  expect(box.y).toBeGreaterThan(56); // 上の帯の下
  expect(box.y + box.height).toBeLessThanOrEqual((await sheet.boundingBox())!.y);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await scrollY(page)).toBe(low);
  await mark.click();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(low);
  await sheet.evaluate((el: HTMLDialogElement) => el.close()); // 画面の操作以外で閉じられたときも戻す
  await expect.poll(() => scrollY(page)).toBe(low);
});

test('ページの終わりでも、カードの「くわしい説明」の行は紙の上に見え、閉じると元に戻る', async ({ page, request }) => {
  const read = async (path: string) => (await request.get(`./data/${path}`)).json();
  const { files } = await read('manifest.json');
  const facts = (await read(files.docs.path)).flatMap(({ marks = [] }: { marks?: { facts: string[] }[] }) => marks.flatMap((mark) => mark.facts)).slice(0, 5);
  expect(facts, '早見表の印の事実').toHaveLength(5);
  // カードの対応のデータの代わり
  await page.route(`**/${files.flashcards.path}`, async (route) => {
    const decks = await (await route.fetch()).json();
    for (const deck of decks) for (const card of deck.cards) card.facts = facts;
    await route.fulfill({ json: decks });
  });
  await page.goto('./#/flashcards');
  await page.getByRole('button', { name: /答えを見る/ }).click();
  const line = page.locator('.fact-line > button');
  await line.waitFor();
  const place = () => page.evaluate(() => [window.scrollY, document.documentElement.scrollHeight]);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const before = await place();
  await line.click();
  const sheet = page.getByRole('dialog', { name: 'このカードのくわしい説明' });
  await expect(sheet.getByRole('link').first()).toBeVisible();
  const bottom = async (of: Locator) => of.boundingBox().then((box) => Math.round(box!.y + box!.height));
  await expect.poll(() => bottom(sheet)).toBe(page.viewportSize()!.height); // 下から出る動きが終わるまで待つ
  expect(await bottom(line)).toBeLessThanOrEqual((await sheet.boundingBox())!.y);
  expect((await place())[1]).toBeGreaterThan(before[1]!); // 送れる量が足りず、余白を足した
  await sheet.getByRole('link').first().click({ modifiers: ['ControlOrMeta'] }); // 別のタブで開いても、画面の大きさが変わっても、見えたまま
  for (const height of [page.viewportSize()!.height, 500, page.viewportSize()!.height]) {
    await page.setViewportSize({ width: page.viewportSize()!.width, height });
    await expect.poll(async () => (await sheet.boundingBox())!.y - await bottom(line)).toBeGreaterThanOrEqual(0);
  }
  await page.keyboard.press('Escape');
  await expect(line).toBeFocused();
  expect(await place()).toEqual(before);
});

test('文の印は最後の文字と同じ行に、表の印は狭い画面で名前の下にあり、写した文に印が混ざらない', async ({ page, request }) => {
  const lesson = await mostMarked(request, 'lesson', false);
  const doc = await mostMarked(request, 'doc', true);
  for (const [path, width] of [[lesson, 320], [lesson, 375], [doc, 320], [doc, 375], [doc, 600], [doc, 1280]] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`./#/${path}`);
    await page.locator('.fact-mark').first().waitFor();
    const result = await page.evaluate(() => {
      const root = document.querySelector('.markdown')!;
      const misplaced: string[] = [];
      const marks = Array.from(root.querySelectorAll('.fact-mark'));
      for (const mark of marks) {
        const cell = mark.closest('td');
        // 印の直前の文字
        const walker = document.createTreeWalker(cell ?? mark.closest('p, li')!, NodeFilter.SHOW_TEXT);
        let last: Text | null = null;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!(mark.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)) break;
          if (node.textContent!.trim()) last = node as Text;
        }
        const end = last!.textContent!.trimEnd().length;
        const range = document.createRange();
        range.setStart(last!, end - 1);
        range.setEnd(last!, end);
        const text = range.getBoundingClientRect();
        const box = mark.getBoundingClientRect();
        const inCell = cell?.getBoundingClientRect();
        const placed = inCell && innerWidth < 600
          ? box.top >= text.bottom - 6 && box.left >= inCell.left && box.right <= inCell.right && box.bottom <= inCell.bottom
          : Math.abs((text.top + text.bottom) / 2 - (box.top + box.bottom) / 2) <= 10;
        if (!placed || box.width < 24 || box.height < 24) misplaced.push(`${cell ? '表' : '文'}: ${last!.textContent!.slice(-12)}`);
      }
      getSelection()!.selectAllChildren(root);
      const copied = getSelection()!.toString();
      // 印のために、表が横にはみ出していないか
      const over = () => Array.from(root.querySelectorAll('.table-wrap'), (wrap) => wrap.scrollWidth - wrap.clientWidth);
      const withMarks = over();
      for (const mark of marks) (mark.parentElement as HTMLElement).style.display = 'none';
      const without = over();
      for (const mark of marks) (mark.parentElement as HTMLElement).style.display = ''; // 次の幅でも同じ画面を使う
      return { count: marks.length, misplaced, copied, widened: withMarks.filter((value, i) => value > without[i]! + 1) };
    });
    expect(result.count).toBeGreaterThan(4);
    expect(result.misplaced, `${path} 幅 ${width}`).toEqual([]);
    expect(result.widened, `${path} 幅 ${width}`).toEqual([]);
    expect(result.copied).not.toMatch(/\u2060|くわしい説明/);
  }
});

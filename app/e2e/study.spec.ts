import { expect, test } from '@playwright/test';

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

test('レッスンの文の終わりの印から説明を開き、閉じると印に戻る', async ({ page }) => {
  await page.goto('./#/lessons/lesson-4.1-s3-storage-classes');
  const mark = page.getByRole('button', { name: /この文のくわしい説明/ }).nth(3);
  await mark.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await mark.click();
  const sheet = page.getByRole('dialog', { name: 'この文のくわしい説明' });
  await expect(sheet.getByRole('link', { name: /サービス図鑑で出典を見る/ }).first()).toBeVisible();
  await expect(sheet.getByRole('heading', { level: 3 }).first()).toBeVisible();
  await expect(page.locator('.fact-open').first()).toBeAttached();
  const height = page.viewportSize()!.height;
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
  expect(await page.evaluate(() => window.scrollY)).toBe(before);

  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(mark).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);

  // 外側を押しても閉じる
  await mark.click();
  await expect(sheet).toBeVisible();
  await page.mouse.click(100, 50);
  await expect(sheet).toHaveCount(0);
  await expect(mark).toBeFocused();
});

test('印だけが次の行の頭に落ちず、写した文に印が混ざらない', async ({ page }) => {
  for (const [path, width] of [
    ['lessons/lesson-4.1-s3-storage-classes', 320], ['lessons/lesson-4.1-s3-storage-classes', 375],
    ['docs/cheatsheet-databases', 375], ['docs/cheatsheet-databases', 1280],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`./#/${path}`);
    await page.locator('.fact-mark').first().waitFor();
    const result = await page.evaluate(() => {
      const root = document.querySelector('.markdown')!;
      const alone: string[] = [];
      const marks = Array.from(root.querySelectorAll('.fact-mark'));
      for (const mark of marks) {
        // 印の直前の文字を探して、同じ行にあるかを見る
        const walker = document.createTreeWalker(mark.closest('p, li, td')!, NodeFilter.SHOW_TEXT);
        let last: Text | null = null;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!(mark.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)) break;
          if (node.textContent!.trim()) last = node as Text;
        }
        const range = document.createRange();
        range.setStart(last!, last!.length - 1);
        range.setEnd(last!, last!.length);
        const text = range.getBoundingClientRect();
        const box = mark.getBoundingClientRect();
        if (Math.abs((text.top + text.bottom) / 2 - (box.top + box.bottom) / 2) > 10 || box.width < 24 || box.height < 24) alone.push(last!.textContent!.slice(-12));
      }
      getSelection()!.selectAllChildren(root);
      return { count: marks.length, alone, copied: getSelection()!.toString() };
    });
    expect(result.count).toBeGreaterThan(10);
    expect(result.alone).toEqual([]);
    expect(result.copied).not.toMatch(/[＋+\u2060]|くわしい説明/);
  }
});

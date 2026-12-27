import { expect, test, type Page } from '@playwright/test';

// 日付の欄の「年・月・日」の並びを、日本語の順にそろえる
test.use({ locale: 'ja-JP' });

const examDate = (page: Page) => page.getByLabel('試験日', { exact: true });

/** 保存された試験日。書きかけの欄ではなく記録を見るため、別のタブで設定を開く */
async function savedExamDate(page: Page): Promise<string> {
  const other = await page.context().newPage();
  await other.goto('./#/settings');
  const value = await examDate(other).inputValue();
  await other.close();
  return value;
}

/** 年・月・日を、区切りを入れずに続けて打つ */
async function typeDate(page: Page, digits: string) {
  await page.keyboard.type(digits, { delay: 60 });
}

test('試験日をキーボードで続けて打ち、打ち直し、消せる', async ({ page }) => {
  await page.goto('./#/settings');
  await examDate(page).focus();
  await typeDate(page, '20270310');
  await expect(examDate(page)).toHaveValue('2027-03-10');
  await examDate(page).blur();
  await expect.poll(() => savedExamDate(page)).toBe('2027-03-10');

  // 入っている日付の打ち直し
  await examDate(page).focus();
  await typeDate(page, '20281125');
  await examDate(page).blur();
  await expect(examDate(page)).toHaveValue('2028-11-25');
  await expect.poll(() => savedExamDate(page)).toBe('2028-11-25');

  // 一部だけ消して離れたら、書きかけとみなして元に戻す
  await examDate(page).focus();
  await page.keyboard.press('Backspace');
  await expect(examDate(page)).toHaveValue('');
  await examDate(page).blur();
  await expect(examDate(page)).toHaveValue('2028-11-25');
  expect(await savedExamDate(page)).toBe('2028-11-25');

  // 年を打ちかけのまま離れたときも、元に戻す
  await examDate(page).focus();
  await typeDate(page, '20');
  await expect(examDate(page)).toHaveValue('0020-11-25');
  await examDate(page).blur();
  await expect(examDate(page)).toHaveValue('2028-11-25');
  expect(await savedExamDate(page)).toBe('2028-11-25');

  // 全部消して離れたら、試験日なしにする
  await examDate(page).focus();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowRight');
  }
  await examDate(page).blur();
  await expect.poll(() => savedExamDate(page)).toBe('');
});

test('試験日を打ったあと、欄を離れずにブラウザの「戻る」を押しても保存される', async ({ page }) => {
  await page.goto('./#/');
  await expect(page.getByRole('link', { name: 'メニュー' })).toBeVisible();
  await page.goto('./#/settings');
  await examDate(page).focus();
  await typeDate(page, '20270310');
  await page.goBack();
  await expect(examDate(page)).toHaveCount(0);
  await expect.poll(() => savedExamDate(page)).toBe('2027-03-10');
});

test('試験日をカレンダーから選ぶと、欄を離れなくても保存される', async ({ page }) => {
  await page.goto('./#/settings');
  await examDate(page).focus();
  await typeDate(page, '20270310');
  // 欄を押してカレンダーを開く（画面を出さないブラウザでは印を押しても開かないので、押したときに開かせる）
  await examDate(page).evaluate((el: HTMLInputElement) => el.addEventListener('click', () => el.showPicker(), { once: true }));
  await examDate(page).click();
  await page.waitForTimeout(500); // カレンダーが開くまで
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(examDate(page)).toHaveValue('2027-03-11');
  await expect(examDate(page)).toBeFocused();
  await expect.poll(() => savedExamDate(page)).toBe('2027-03-11');
});

test('新しいカードの枚数を空にして離れると元の値に戻り、0 は 0 のまま保存する', async ({ page }) => {
  await page.goto('./#/settings');
  const cards = page.getByLabel(/1日あたりの新しいカード/);
  const before = await cards.inputValue();
  expect(Number(before)).toBeGreaterThan(0);
  await cards.fill('');
  await cards.blur();
  await expect(cards).toHaveValue(before);
  await cards.fill('0');
  await cards.blur();
  await expect.poll(async () => {
    const other = await page.context().newPage();
    await other.goto('./#/settings');
    const value = await other.getByLabel(/1日あたりの新しいカード/).inputValue();
    await other.close();
    return value;
  }).toBe('0');
});

import { test, expect } from '@playwright/test';
import { editTableCell, mountEditor, selectTableCell } from './harness';

const TABLE = '| A | B |\n| --- | --- |\n| one | two |\n| three | four |\n';

test('a finished cell stays selected and Backspace cannot reach the document', async ({ page }) => {
	await mountEditor(page, 'Before.\n\n' + TABLE + '\nAfter.\n');
	await page.locator('.cm-line', { hasText: 'After.' }).click();
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await selectTableCell(cell);
	await expect(cell).toHaveClass(/mlp-table-cell-selected/);
	await expect(cell).not.toHaveClass(/mlp-table-cell-editing/);
	await expect(cell).toBeFocused();
	const scroll = await page.locator('.cm-scroller').evaluate(el => el.scrollTop);
	for (const key of ['Backspace', 'Delete', 'x']) await page.keyboard.press(key);
	await expect(cell).toBeFocused();
	await expect(cell).toHaveText('one');
	expect(await page.locator('.cm-scroller').evaluate(el => el.scrollTop)).toBe(scroll);
	expect(await page.evaluate(() => (window as any).__posted.filter((message: any) => message.type === 'edit'))).toEqual([]);
	await expect(page.locator('.cm-cursor')).not.toBeVisible();
});

test('editing arrows stay inside the cell and edit its text, including at cell boundaries', async ({ page }) => {
	await mountEditor(page, TABLE + '\nAfter.\n');
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await editTableCell(cell);
	await page.keyboard.press('End');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.type('X');
	await expect(cell).toHaveText('onXe');
	for (const key of ['Home', 'ArrowLeft', 'Backspace', 'ArrowUp', 'End', 'ArrowRight', 'Delete', 'ArrowDown']) {
		await test.step(key, async () => {
			await page.keyboard.press(key);
			await expect(cell.locator('.cm-content')).toBeFocused();
			await expect(cell).toHaveClass(/mlp-table-cell-editing/);
		});
	}
	await page.keyboard.press('Control+Enter');
	await expect(cell).toHaveClass(/mlp-table-cell-selected/);
	await expect(cell).not.toHaveClass(/mlp-table-cell-editing/);
	await expect(cell).toHaveText('onXe');
	await page.keyboard.press('Backspace');
	await expect(cell).toBeFocused();
	await expect(cell).toHaveText('onXe');
});

test('selection arrows move between cells without entering edit mode', async ({ page }) => {
	await mountEditor(page, TABLE + '\nAfter.\n');
	await selectTableCell(page.locator('[data-mlp-row="1"][data-mlp-col="0"]'));
	for (const [key, row, col] of [['ArrowRight', 1, 1], ['ArrowDown', 2, 1], ['ArrowLeft', 2, 0], ['ArrowUp', 1, 0]] as const) {
		await page.keyboard.press(key);
		const cell = page.locator(`[data-mlp-row="${row}"][data-mlp-col="${col}"]`);
		await expect(cell).toBeFocused();
		await expect(cell).toHaveClass(/mlp-table-cell-selected/);
		await expect(page.locator('.mlp-table-cell-editing')).toHaveCount(0);
	}
});

test('switching between tables after an edit finds the live target and keeps only one selected cell', async ({ page }) => {
	await mountEditor(page, TABLE + '\nBetween.\n\n' + TABLE + '\nAfter.\n');
	const first = page.locator('.mlp-table').first().locator('[data-mlp-row="1"][data-mlp-col="0"]');
	const second = page.locator('.mlp-table').nth(1).locator('[data-mlp-row="1"][data-mlp-col="1"]');
	await editTableCell(first);
	await first.locator('.cm-content').press('End');
	await page.keyboard.type(' first edit');
	await second.click();
	await expect(second.locator('.cm-content')).toBeFocused();
	await expect(second).toHaveClass(/mlp-table-cell-selected/);
	await expect(page.locator('.mlp-table-cell-editing')).toHaveCount(1);
	await expect(first).toHaveText('one first edit');
	await expect(second).toHaveClass(/mlp-table-cell-editing/);
	await second.locator('.cm-content').press('End');
	await page.keyboard.type(' second edit');
	await first.click();
	await expect(first.locator('.cm-content')).toBeFocused();
	await expect(first).toHaveClass(/mlp-table-cell-selected/);
	await expect(second).toHaveText('two second edit');
	await expect(page.locator('.mlp-table-cell-selected')).toHaveCount(1);
	await expect(page.locator('.cm-cursor')).not.toBeVisible();
});

test('vertical arrows and Shift selection work inside a wrapped cell', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 600 });
	await mountEditor(page, '| A | B |\n| --- | --- |\n| alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu | other |\n\nAfter.');
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await editTableCell(cell);
	const offset = () => cell.evaluate(el => {
		const selection = window.getSelection()!;
		const range = document.createRange();
		range.selectNodeContents(el);
		range.setEnd(selection.focusNode!, selection.focusOffset);
		return range.toString().length;
	});
	await page.keyboard.press('Control+Home');
	expect(await offset()).toBe(0);
	await page.keyboard.press('ArrowDown');
	expect(await offset()).toBeGreaterThan(0);
	await expect(cell.locator('.cm-content')).toBeFocused();
	await page.keyboard.press('Shift+ArrowDown');
	expect(await page.evaluate(() => window.getSelection()?.toString().length)).toBeGreaterThan(0);
	await page.keyboard.press('Control+End');
	const end = await offset();
	await page.keyboard.press('ArrowUp');
	expect(await offset()).toBeLessThan(end);
	await expect(cell.locator('.cm-content')).toBeFocused();
});

test('empty editing cells keep deletion and arrow keys inside until Escape cancels', async ({ page }) => {
	await mountEditor(page, '| A | B |\n| --- | --- |\n|  | two |\n\nAfter.');
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await editTableCell(cell);
	for (const key of ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
		await page.keyboard.press(key);
		await expect(cell.locator('.cm-content')).toBeFocused();
		await expect(cell).toHaveClass(/mlp-table-cell-editing/);
	}
	await page.keyboard.type('cancel me');
	await page.keyboard.press('Escape');
	await expect(cell).toHaveText('');
	await expect(cell).toHaveClass(/mlp-table-cell-selected/);
	await expect(cell).not.toHaveClass(/mlp-table-cell-editing/);
	await page.keyboard.press('Escape');
	await expect(page.locator('.mlp-table-cell-selected')).toHaveCount(0);
	await page.locator('.cm-line', { hasText: 'After.' }).click();
	await page.keyboard.press('End');
	await page.keyboard.type(' Normal edit');
	await expect(page.locator('.cm-line', { hasText: 'After. Normal edit' })).toBeVisible();
});

import { expect, test } from '@playwright/test';
import { mountEditor, postToWebview } from './harness';

const DOC = '| A | B |\n| --- | --- |\n| plain **bold** middle *italic* end | other |\n\nAfter.';

test('one click edits a cell and only the inline element touched by its caret reveals syntax', async ({ page }) => {
	await mountEditor(page, DOC);
	const errors: string[] = [];
	page.on('pageerror', error => errors.push(error.message));
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await cell.click();
	const editor = cell.locator('.cm-content');
	await expect(editor).toBeFocused();
	await editor.press('Home');
	await expect(cell.locator('strong')).toHaveText('bold');
	await expect(cell.locator('em')).toHaveText('italic');
	for (let i = 0; i < 9; i++) await editor.press('ArrowRight');
	await expect(cell.locator('strong')).toHaveText('**bold**');
	await expect(cell.locator('em')).toHaveText('italic');
	await editor.press('End');
	await expect(cell.locator('strong')).toHaveText('bold');
	await editor.press('Control+Enter');
	await expect(cell.locator('strong')).toHaveText('bold');
	expect(errors).toEqual([]);
});

test('a link keeps its URL hidden until the caret reaches that link', async ({ page }) => {
	await mountEditor(page, '| A |\n| --- |\n| plain [label](https://example.com) end |\n\nAfter.');
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await cell.click();
	const editor = cell.locator('.cm-content');
	await editor.press('Home');
	await expect(cell).not.toContainText('https://example.com');
	for (let i = 0; i < 8; i++) await editor.press('ArrowRight');
	await expect(cell).toContainText('[label](https://example.com)');
	await editor.press('End');
	await expect(cell).not.toContainText('https://example.com');
});

test('Enter and pasted newlines round-trip as br tags and keep the row intact', async ({ page }) => {
	await mountEditor(page, DOC);
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="1"]');
	await cell.click();
	await cell.locator('.cm-content').press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('second');
	await expect(cell.locator('.cm-line')).toHaveCount(2);
	await page.keyboard.insertText('\nthird\nfourth');
	await page.keyboard.press('Control+Enter');
	await expect(cell.locator('br')).toHaveCount(3);
	await expect(page.locator('.mlp-table tr')).toHaveCount(2);
	await expect.poll(async () => page.evaluate(() => (window as any).__posted.filter((m: any) => m.type === 'edit').flatMap((m: any) => m.changes).map((c: any) => c.insert).join(''))).toContain('other<br>second<br>third<br>fourth');
	await cell.click();
	await expect(cell.locator('.cm-line')).toHaveCount(4);
	await cell.locator('.cm-content').press('Control+End');
	await page.keyboard.type('!');
	await page.keyboard.press('Control+Enter');
	await expect(cell).toHaveText('othersecondthirdfourth!');
});

test('cell undo and redo use editor history instead of restoring stale table DOM', async ({ page }) => {
	await mountEditor(page, DOC);
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="1"]');
	await cell.click();
	await cell.locator('.cm-content').press('End');
	await page.keyboard.type('XYZ');
	await page.keyboard.press('Control+z');
	await expect(cell).toHaveText('other');
	await page.keyboard.press('Control+y');
	await expect(cell).toHaveText('otherXYZ');
	await page.keyboard.press('Control+Enter');
	await expect(cell).toHaveText('otherXYZ');
	await expect(cell).toBeFocused();
	await page.keyboard.press('Control+z');
	await expect.poll(() => page.evaluate(() => (window as any).__posted.at(-1)?.type)).toBe('undo');
	await postToWebview(page, { type: 'externalUpdate', version: 2, changes: [{ from: DOC.indexOf('other') + 5, to: DOC.indexOf('other') + 8, insert: '' }] });
	await postToWebview(page, { type: 'actionDone', version: 2 });
	await expect(cell).toHaveText('other');
	await expect(page.locator('.mlp-table')).toHaveCount(1);
});

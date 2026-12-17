import { expect, test } from '@playwright/test';
import { mountEditor, postToWebview } from './harness';

test('shows source line numbers when switching between rendered and raw tables', async ({ page }) => {
	await mountEditor(page, 'Intro.\n\n| A | B |\n| --- | --- |\n| one | two |\n\nAfter.');
	const numbers = page.locator('.cm-lineNumbers .cm-gutterElement:not([style*="visibility: hidden"])');
	await expect(numbers).toHaveText(['1', '2', '3', '6', '7']);

	await page.locator('.mlp-table').hover();
	await page.locator('.mlp-code-mode-btn').click();
	await expect(numbers).toHaveText(['1', '2', '3', '4', '5', '6', '7']);

	await page.locator('.mlp-render-mode-btn').click();
	await expect(numbers).toHaveText(['1', '2', '3', '6', '7']);
});

test('toggles line numbers without interrupting a cell edit', async ({ page }) => {
	await mountEditor(page, '| A | B |\n| --- | --- |\n| one | two |');
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await cell.click();
	const editor = cell.locator('.cm-content');
	await editor.press('End');
	await page.keyboard.type('!');

	await postToWebview(page, { type: 'setLineNumbers', enabled: false });
	await expect(page.locator('.cm-lineNumbers')).toHaveCount(0);
	await expect(editor).toBeFocused();
	await page.keyboard.type('?');
	await postToWebview(page, { type: 'setLineNumbers', enabled: true });
	await expect(page.locator('.cm-lineNumbers')).toBeVisible();
	await editor.press('Control+Enter');
	await expect(cell).toHaveText('one!?');
});

test('a collapsed closing code fence leaves room for the next line number', async ({ page }) => {
	const text = 'Before.\n\n```js\nconst x = 1;\n```\n\nAfter.';
	await mountEditor(page, text);
	const visibleNumbers = async () => (await page.locator('.cm-lineNumbers .cm-gutterElement:not([style*="visibility: hidden"])')
		.allTextContents()).map(number => number.trim()).filter(Boolean);
	await expect.poll(visibleNumbers).toEqual(['1', '2', '3', '4', '6', '7']);
	await postToWebview(page, { type: 'setCursor', pos: text.lastIndexOf('```') });
	await expect.poll(visibleNumbers).toEqual(['1', '2', '3', '4', '5', '6', '7']);
	await postToWebview(page, { type: 'setCursor', pos: text.length });
	await expect.poll(visibleNumbers).toEqual(['1', '2', '3', '4', '6', '7']);
});

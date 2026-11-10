import { expect, test } from '@playwright/test';
import { mountEditor, postToWebview } from './harness';

test('typing across delayed acknowledgements and undo preserves batch versions', async ({ page }) => {
	await mountEditor(page, 'abc');
	await page.evaluate(() => { (window as any).__autoAck = false; });
	const editor = page.locator('.cm-content');
	await editor.click();
	await editor.press('End');
	await page.keyboard.type('X');
	await expect.poll(() => page.evaluate(() => (window as any).__posted.filter((m: any) => m.type === 'edit').length)).toBe(1);
	await page.keyboard.type('Y');
	await editor.press('Control+z');
	expect(await page.evaluate(() => (window as any).__posted.filter((m: any) => ['edit', 'undo'].includes(m.type)))).toEqual([{ type: 'edit', baseVersion: 0, changes: [{ from: 3, to: 3, insert: 'X' }] }]);
	await postToWebview(page, { type: 'ackEdit', version: 1 });
	expect(await page.evaluate(() => (window as any).__posted.filter((m: any) => m.type === 'edit').at(-1))).toEqual({ type: 'edit', baseVersion: 1, changes: [{ from: 4, to: 4, insert: 'Y' }] });
	await postToWebview(page, { type: 'ackEdit', version: 2 });
	await editor.press('Home');
	await page.keyboard.type('Z');
	await postToWebview(page, { type: 'externalUpdate', version: 3, changes: [{ from: 4, to: 5, insert: '' }] });
	await expect(editor).toHaveText('ZabcX');
	await postToWebview(page, { type: 'actionDone', version: 3 });
	expect(await page.evaluate(() => (window as any).__posted.filter((m: any) => m.type === 'edit').at(-1))).toEqual({ type: 'edit', baseVersion: 3, changes: [{ from: 0, to: 0, insert: 'Z' }] });
});

test('saving immediately sends the edit before requesting a disk save', async ({ page }) => {
	await mountEditor(page, 'Before.');
	await page.evaluate(() => { (window as any).__autoAck = false; });
	await page.locator('.cm-content').click();
	await page.keyboard.press('End');
	await page.keyboard.insertText(' After.');
	await page.keyboard.press('Control+s');
	const actions = () => page.evaluate(() => (window as any).__posted.filter((m: any) => ['edit', 'save'].includes(m.type)));
	expect(await actions()).toEqual([{ type: 'edit', baseVersion: 0, changes: [{ from: 7, to: 7, insert: ' After.' }] }]);
	await postToWebview(page, { type: 'ackEdit', version: 1 });
	expect((await actions()).at(-1)).toEqual({ type: 'save' });
});

test('saving from inside a table cell commits it before saving', async ({ page }) => {
	await mountEditor(page, '| Name |\n| --- |\n| Keep |');
	const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await cell.click();
	await page.keyboard.press('End');
	await page.keyboard.insertText(' this');
	await page.keyboard.press('Control+s');
	await expect(cell).toHaveText('Keep this');
	await expect(cell.locator('.cm-content')).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => (window as any).__posted.filter((m: any) => ['edit', 'save'].includes(m.type)).map((m: any) => m.type))).toEqual(['edit', 'save']);
});

import { expect, test } from '@playwright/test';
import { mountEditor, postToWebview } from './harness';

test('the style sample uses the editor layout, CSS adaptation and rendered widgets', async ({ page, context }) => {
	const editor = await context.newPage();
	const text = '# Sample\n\nA paragraph.\n\n> First quote line.\n> Second quote line.\n\n| Name | Value |\n| --- | --- |\n| A | B |\n';
	const css = 'h1 { color: rgb(72, 18, 143); margin-bottom: 9px; } blockquote { border: 2px solid red; padding: 6px; }';
	await Promise.all([mountEditor(page, text, 'en', true), mountEditor(editor, text)]);
	for (const current of [page, editor]) {
		await postToWebview(current, { type: 'applyCss', css });
		await expect(current.locator('.mlp-line-h1')).toHaveCSS('color', 'rgb(72, 18, 143)');
		await expect(current.locator('.mlp-table')).toHaveCount(1);
	}
	const measure = (current: typeof page) => current.locator('.mlp-line-h1, .mlp-line-quote, .mlp-table').evaluateAll(elements => elements.map(el => {
		const style = getComputedStyle(el);
		const { width, height } = el.getBoundingClientRect();
		return { width, height, padding: style.padding, border: style.borderWidth, color: style.color };
	}));
	expect(await measure(page)).toEqual(await measure(editor));
	await postToWebview(page, { type: 'highlightStyleRule', selector: 'h1' });
	await expect(page.locator('.mlp-style-highlight')).toHaveClass(/mlp-line-h1/);
	await expect(page.locator('.cm-content').first()).toHaveAttribute('contenteditable', 'false');
	await page.locator('.mlp-table td').first().click();
	await expect(page.locator('.mlp-table-cell-editing')).toHaveCount(0);
});

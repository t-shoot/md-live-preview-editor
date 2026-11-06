import { test, expect, type Page } from '@playwright/test';
import { mountEditor, openSearch, postToWebview } from './harness';

const DOC = 'Intro\n\n# Parent\n\nParent body\n\n## Child\n\nChild body\n\n```md\n# fake\n```\n\n# Last\n\nTail\n';
async function latest(page: Page) {
	return page.evaluate(() => (window as any).__posted.filter((message: any) => message.type === 'outlineChanged').at(-1));
}

test('outline tracks initial cursor, body clicks, keyboard and search without extra messages inside a section', async ({ page }) => {
	await mountEditor(page, DOC);
	expect((await latest(page)).activeHeadingLine).toBeNull();
	await page.locator('.cm-line', { hasText: 'Parent body' }).click();
	expect((await latest(page)).activeHeadingLine).toBe(3);
	const count = await page.evaluate(() => (window as any).__posted.filter((message: any) => message.type === 'outlineChanged').length);
	await page.keyboard.press('ArrowRight');
	expect(await page.evaluate(() => (window as any).__posted.filter((message: any) => message.type === 'outlineChanged').length)).toBe(count);
	await page.keyboard.press('Control+End');
	expect((await latest(page)).activeHeadingLine).toBe(15);
	await openSearch(page);
	await page.locator('.cm-search input[name="search"]').pressSequentially('Child body');
	await page.locator('.cm-search input[name="search"]').press('Enter');
	expect((await latest(page)).activeHeadingLine).toBe(7);
	await page.keyboard.press('Escape');
	await postToWebview(page, { type: 'jumpToLine', line: 12 });
	expect((await latest(page)).activeHeadingLine).toBe(7);
	expect((await latest(page)).headings.map((heading: any) => heading.text)).toEqual(['Parent', 'Child', 'Last']);
});

test('outline uses local text before edit flush and follows external edits and reinitialization', async ({ page }) => {
	await mountEditor(page, DOC);
	await postToWebview(page, { type: 'jumpToLine', line: 17 });
	await page.keyboard.press('Home');
	await page.keyboard.insertText('## Added\n\n');
	const local = await latest(page);
	expect(local.headings.at(-1).text).toBe('Added');
	expect(local.activeHeadingLine).toBe(local.headings.at(-1).line);
	// Flush before simulating an external edit, as the real host does.
	await expect.poll(async () => page.evaluate(() => (window as any).__posted.some((message: any) => message.type === 'edit'))).toBe(true);
	await postToWebview(page, { type: 'externalUpdate', changes: [{ from: 0, to: 0, insert: 'Inserted\n\n' }], version: 1 });
	const external = await latest(page);
	expect(external.activeHeadingLine).toBe(local.activeHeadingLine + 2);
	expect(external.headings.at(-1).line).toBe(local.headings.at(-1).line + 2);
	await postToWebview(page, { type: 'init', text: 'No headings here', version: 2, css: '', codeTheme: 'dark-plus', baseUri: 'https://example.invalid/' });
	expect(await latest(page)).toMatchObject({ headings: [], activeHeadingLine: null });
});

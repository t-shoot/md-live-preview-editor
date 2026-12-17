import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { postToWebview } from './harness';

const ROOT = join(__dirname, '../..');
const headings = [
	{ level: 1, text: 'Markdown Live Preview Editor', line: 1 },
	{ level: 2, text: '主な機能', line: 4 },
	{ level: 3, text: '導入手順', line: 8 },
	{ level: 2, text: 'コード例', line: 12 },
	{ level: 4, text: '見出しのレベルを飛ばした長い見出しも省略して表示する', line: 15 },
	{ level: 6, text: '<img src=x onerror=alert(1)>', line: 18 },
];

async function mountOutline(page: Page, theme = 'dark'): Promise<void> {
	const light = theme === 'light';
	await page.setContent(`<style>:root {
		--vscode-foreground:${light ? '#333333' : '#cccccc'};
		--vscode-descriptionForeground:${light ? '#606060' : '#a0a0a0'};
		--vscode-sideBar-background:${light ? '#f3f3f3' : '#181818'};
		--vscode-list-hoverBackground:${light ? '#e8e8e8' : '#252526'};
		--vscode-focusBorder:#007fd4;
		--vscode-scrollbarSlider-background:#79797980;
		--vscode-list-activeSelectionBackground:#003b62;
		--vscode-list-activeSelectionForeground:#ffffff;
		--vscode-contrastBorder:#f0f0f0;
	}
	body { background:var(--vscode-sideBar-background); }
	${readFileSync(join(ROOT, 'media/webview-ui.css'), 'utf8')}
	${readFileSync(join(ROOT, 'media/webview-outline-style.css'), 'utf8')}</style>
	<body class="vscode-${theme}"><div id="mlp-outline-root"></div></body>`);
	await page.evaluate(() => {
		(window as any).mlpLocale = 'ja';
		(window as any).__posted = [];
		(window as any).acquireVsCodeApi = () => ({ postMessage: (message: unknown) => (window as any).__posted.push(message) });
	});
	await page.addScriptTag({ content: readFileSync(join(ROOT, 'dist/webview-outline.js'), 'utf8') });
	await postToWebview(page, { type: 'update', documentUri: 'file:///one.md', headings, activeHeadingLine: null });
}

for (const [width, theme] of [[220, 'dark'], [260, 'light'], [360, 'high-contrast']] as const) {
	test(`outline keeps its hierarchy and uses rounded selection at ${width}px in ${theme}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 160 });
		await mountOutline(page, theme);
		await expect(page.locator('.mlp-outline-level-label')).toHaveText(['H1', 'H2', 'H3', 'H2', 'H4', 'H6']);
		await expect(page.locator('.mlp-outline-list')).toHaveCSS('border-width', '0px');
		await expect(page.locator('.mlp-outline-list')).toHaveCSS('box-shadow', 'none');
		await expect(page.locator('.mlp-outline-list')).toHaveCSS('border-radius', '0px');
		await expect(page.locator('body')).toHaveCSS('padding', '0px');
		await expect(page.locator('.mlp-outline-jump').first()).toHaveCSS('font-size', '12px');
		for (const row of await page.locator('.mlp-outline-item').all()) {
			expect((await row.boundingBox())!.height).toBe(24);
		}
		await expect(page.locator('#mlp-outline-root')).toHaveCSS('overflow-y', 'auto');
		const scrolling = await page.locator('#mlp-outline-root').evaluate(el => ({
			inside: el.scrollHeight > el.clientHeight,
			page: document.documentElement.scrollHeight > innerHeight,
			width: el.getBoundingClientRect().width,
		}));
		expect(scrolling).toEqual({ inside: true, page: false, width });
		const selected = page.getByRole('button', { name: 'H2 コード例', exact: true });
		await selected.click();
		const row = page.locator('.mlp-outline-current');
		await expect(row).toHaveCount(1);
		await expect(row).toHaveCSS('border-radius', '8px');
		await expect(selected).toHaveAttribute('aria-current', 'location');
		await selected.focus();
		await page.keyboard.press('Enter');
		await expect(selected).toHaveCSS('outline-style', 'solid');
		if (theme === 'high-contrast') await expect(row).toHaveCSS('background-color', 'rgb(0, 59, 98)');
		else {
			const alpha = await row.evaluate(el => getComputedStyle(el).backgroundColor);
			expect(alpha).toContain('0.1');
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
		await expect(page.locator('img')).toHaveCount(0);
		await expect(page.locator('.mlp-outline-text').last()).toHaveText('<img src=x onerror=alert(1)>');
		await page.screenshot({ path: `test-results/outline-${theme}-${width}.png` });
	});
}

test('outline keeps selection and branches through edits, resets them for another document, and posts current lines', async ({ page }) => {
	await mountOutline(page);
	const child = page.getByRole('button', { name: 'H3 導入手順', exact: true, includeHidden: true });
	await child.click();
	const branch = page.locator('.mlp-outline-level-2').filter({ hasText: '主な機能' }).locator('.mlp-outline-toggle');
	await branch.click();
	await expect(child).toBeHidden();
	await expect(branch).toHaveAttribute('aria-expanded', 'false');
	const edited = headings.map(item => ({ ...item, line: item.line + 3 }));
	await postToWebview(page, { type: 'update', documentUri: 'file:///one.md', headings: edited, activeHeadingLine: 11 });
	await expect(branch).toHaveAttribute('aria-expanded', 'false');
	await expect(child).toHaveAttribute('aria-current', 'location');
	await branch.press('Space');
	await expect(child).toBeVisible();
	await child.press('Enter');
	expect(await page.evaluate(() => (window as any).__posted.at(-1))).toEqual({ type: 'jumpToHeading', line: 11 });
	await expect(child).toBeFocused();
	await postToWebview(page, { type: 'update', documentUri: 'file:///one.md', headings: edited, activeHeadingLine: 11 });
	await expect(child).toBeFocused();
	await postToWebview(page, { type: 'update', documentUri: 'file:///two.md', headings: edited, activeHeadingLine: null });
	await expect(page.locator('.mlp-outline-current')).toHaveCount(0);
	await expect(branch).toHaveAttribute('aria-expanded', 'true');
	await postToWebview(page, { type: 'update', documentUri: 'file:///two.md', headings: [], activeHeadingLine: null });
	await expect(page.locator('.mlp-empty')).toHaveText('見出しがありません。');
	await postToWebview(page, { type: 'noDocument' });
	await expect(page.locator('.mlp-outline-list')).toHaveCount(0);
});

test('cursor follow opens only its ancestors, scrolls into view and never focuses the outline', async ({ page }) => {
	await page.setViewportSize({ width: 260, height: 180 });
	await mountOutline(page);
	const many = [...headings, ...Array.from({ length: 30 }, (_, index) => ({ level: 2, text: `項目 ${index}`, line: 30 + index * 3 }))];
	await postToWebview(page, { type: 'update', documentUri: 'file:///one.md', headings: many, activeHeadingLine: 1 });
	await page.locator('.mlp-outline-level-1 .mlp-outline-toggle').click();
	await expect(page.locator('.mlp-outline-children').first()).toBeHidden();
	// Stand in for the editor's input surface in the same browser page.
	await page.evaluate(() => {
		const input = document.createElement('input');
		input.id = 'editor-focus';
		input.style.position = 'fixed';
		input.style.bottom = '0';
		document.body.append(input);
		input.focus();
	});
	await postToWebview(page, { type: 'update', documentUri: 'file:///one.md', headings: many, activeHeadingLine: 117 });
	await expect(page.locator('.mlp-outline-current')).toContainText('項目 29');
	await expect(page.locator('.mlp-outline-children').first()).toBeVisible();
	await expect(page.locator('#editor-focus')).toBeFocused();
	const position = await page.locator('.mlp-outline-current').evaluate(el => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }));
	expect(position.top).toBeGreaterThanOrEqual(0);
	expect(position.bottom).toBeLessThanOrEqual(180);
	await postToWebview(page, { type: 'update', documentUri: 'file:///one.md', headings: many, activeHeadingLine: null });
	await expect(page.locator('.mlp-outline-current')).toHaveCount(0);
});

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTableCell, mountEditor, postToWebview } from './harness';

for (const width of [1920, 1200, 360]) {
	test(`reading column fits ${width}px and remains editable`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await mountEditor(page, '---\ntitle: Sample\n---\n\n# Markdown Live Preview\n\n本文の読みやすさを確認します。長い文章も画面の幅に合わせて折り返します。\n\n## 主な機能\n\n- 表を編集する\n- 差分を色分けする\n\n| 機能 | 状態 |\n| --- | --- |\n| 表の編集 | 確認する |\n| 差分の色分け | 表示する |\n\n```diff\n-old\n+new\n```\n\n最後の段落。\n');
		const metrics = await page.locator('.cm-content').evaluate((el) => {
			const style = getComputedStyle(el);
			const rect = el.getBoundingClientRect();
			const lineNumbersWidth = el.parentElement!.querySelector('.cm-gutters')!.getBoundingClientRect().width;
			return { width: rect.width, contentWidth: rect.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), left: rect.left, right: rect.right, lineNumbersWidth, font: style.fontFamily, size: parseFloat(style.fontSize), viewport: innerWidth, pageWidth: document.documentElement.scrollWidth };
		});
		expect(metrics.size).toBe(15);
		expect(metrics.font).toContain('Yu Gothic UI');
		expect(metrics.right).toBeLessThanOrEqual(metrics.viewport + 1);
		expect(metrics.left).toBeGreaterThanOrEqual(0);
		const gutter = Math.min(120, Math.max(16, width * 0.0625));
		expect(metrics.width - metrics.contentWidth).toBeCloseTo(2 * gutter, 0);
		if (width >= 1200) expect(metrics.width).toBeGreaterThan(width - metrics.lineNumbersWidth - 20);
		expect(Math.abs((metrics.left + metrics.right) / 2 - (metrics.viewport + metrics.lineNumbersWidth) / 2)).toBeLessThanOrEqual(10);
		expect(metrics.pageWidth).toBeLessThanOrEqual(metrics.viewport);
		const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
		const before = await cell.evaluate(el => ({
			size: getComputedStyle(el).fontSize,
			padding: getComputedStyle(el).paddingTop,
			height: el.getBoundingClientRect().height,
		}));
		expect(before.size).toBe('14px');
		expect(before.padding).toBe('5px');
		await editTableCell(cell);
		expect(await cell.evaluate(el => getComputedStyle(el).fontSize)).toBe(before.size);
		expect((await cell.boundingBox())!.height).toBeCloseTo(before.height, 0);
		await page.keyboard.press('Escape');
		await page.locator('.cm-line', { hasText: '最後の段落。' }).click();
		await page.keyboard.press('End');
		await page.keyboard.type('編集');
		await expect(page.locator('.cm-line', { hasText: '最後の段落。編集' })).toBeVisible();
		await page.screenshot({ path: `test-results/reading-layout-${width}.png` });
	});
}

for (const width of [360, 1100]) for (const host of ['dark', 'light']) {
	test(`GitHub Like headings stay readable and table cells fill their frame at ${width}px on ${host}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 700 });
		await mountEditor(page, 'Intro\n\n# Heading\n\n## Subheading\n\n| A | B | C |\n| --- | --- | --- |\n| one | two | three |\n\nAfter.\n');
		await page.evaluate(host => {
			document.body.className = `vscode-${host}`;
			document.documentElement.style.setProperty('--vscode-editor-foreground', host === 'light' ? '#222222' : '#dddddd');
			document.documentElement.style.setProperty('--vscode-editor-background', host === 'light' ? '#ffffff' : '#181818');
		}, host);
		await postToWebview(page, { type: 'applyCss', css: readFileSync(join(__dirname, '../../media/sample-styles/github-like.css'), 'utf8') });
		for (const heading of await page.locator('.mlp-line-h1, .mlp-line-h2, .mlp-heading-fold-toggle').all()) {
			await expect(heading).toHaveCSS('color', 'rgb(240, 246, 252)');
		}
		const table = page.locator('.mlp-table');
		const expectGrid = async () => {
			const geometry = await table.evaluate(el => {
				const frame = el.getBoundingClientRect();
				return {
					frame: frame.width,
					rows: Array.from(el.querySelectorAll('tr'), row => row.getBoundingClientRect().width),
					right: frame.right,
				};
			});
			for (const row of geometry.rows) expect(row).toBeCloseTo(geometry.frame - 2, 0);
			expect(geometry.right).toBeLessThanOrEqual(width);
		};
		await expectGrid();
		const cell = table.locator('td').first();
		await editTableCell(cell);
		await expect(cell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
		await expect(cell).toHaveCSS('outline-width', '2px');
		await expect(cell.locator('.cm-content')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
		await expect(page.locator('#mlp-root > .cm-editor > .cm-scroller > .cm-content')).toHaveCSS('background-color', 'rgb(13, 17, 23)');
		await cell.locator('.cm-content').press('End');
		await page.keyboard.type(' edited');
		await expectGrid();
		await page.keyboard.press('Control+Enter');
		await expect(cell).toHaveText('one edited');
		await expectGrid();
		await page.screenshot({ path: `test-results/github-table-${host}-${width}.png` });
	});
}

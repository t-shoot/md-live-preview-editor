import { test, expect, type Locator, type Page } from '@playwright/test';
import { mountEditor } from './harness';

const TEXT = 'Selected text must remain readable when highlighted.';
const DOC = `${TEXT}\n\nAnother paragraph.\n\n> A selected quote must stay readable.\n\n\`\`\`text\nSelected code must stay readable.\n\`\`\`\n`;

async function selectionAlpha(page: Page): Promise<number> {
	return page.locator('.cm-selectionBackground').first().evaluate(el => {
		const canvas = document.createElement('canvas');
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = getComputedStyle(el).backgroundColor;
		ctx.fillRect(0, 0, 1, 1);
		return ctx.getImageData(0, 0, 1, 1).data[3] / 255;
	});
}

async function glyphPixels(page: Page, line: Locator, light: boolean, name: string): Promise<number> {
	const shot = await line.screenshot({ caret: 'hide', path: test.info().outputPath(`${name}.png`) });
	return page.evaluate(async ({ data, light }) => {
		const image = new Image();
		image.src = `data:image/png;base64,${data}`;
		await image.decode();
		const canvas = document.createElement('canvas');
		canvas.width = image.width;
		canvas.height = image.height;
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(image, 0, 0);
		const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		let glyphs = 0;
		for (let i = 0; i < pixels.length; i += 4) {
			// Count actual rendered glyphs, not the text color underneath an opaque layer.
			if (light ? Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 120
				: Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 150) glyphs++;
		}
		return glyphs;
	}, { data: shot.toString('base64'), light });
}

for (const light of [false, true]) {
	for (const action of ['drag', 'select-all']) {
		test(`${light ? 'light' : 'dark'} opaque theme selection keeps text visible with ${action}`, async ({ page }) => {
			await mountEditor(page, DOC);
			await page.evaluate(light => {
				document.body.className = light ? 'vscode-light' : 'vscode-dark';
				const vars = {
					'--vscode-editor-background': light ? '#ffffff' : '#181818',
					'--vscode-editor-foreground': light ? '#111111' : '#ffffff',
					'--vscode-editor-selectionBackground': light ? '#add6ff' : '#264f78',
					'--vscode-textCodeBlock-background': light ? '#eeeeee' : '#202020',
					'--vscode-textBlockQuote-background': light ? '#eeeeee' : '#202020',
				};
				for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(name, value);
			}, light);
			const line = page.locator('.cm-line').filter({ hasText: TEXT });
			if (action === 'select-all') {
				await line.click();
				await page.keyboard.press('Control+a');
			} else {
				const bounds = await line.evaluate(el => {
					const range = document.createRange();
					range.selectNodeContents(el);
					const rect = range.getBoundingClientRect();
					return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
				});
				await page.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2);
				await page.mouse.down();
				await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 8 });
				await page.mouse.up();
			}
			await expect(page.locator('.cm-selectionBackground').first()).toBeVisible();
			await page.screenshot({ path: test.info().outputPath('selected-editor.png') });
			expect(await glyphPixels(page, line, light, 'selected-text')).toBeGreaterThan(50);
			const alpha = await selectionAlpha(page);
			expect(alpha).toBeGreaterThan(0.15);
			expect(alpha).toBeLessThanOrEqual(0.355);
			if (action === 'select-all') {
				expect(await glyphPixels(page, page.locator('.mlp-line-code', { hasText: 'Selected code' }), light, 'selected-code')).toBeGreaterThan(30);
				expect(await glyphPixels(page, page.locator('.mlp-line-quote', { hasText: 'A selected quote' }), light, 'selected-quote')).toBeGreaterThan(30);
			}
		});
	}
}

test('already translucent theme selection retains its visibility', async ({ page }) => {
	await mountEditor(page, DOC);
	await page.evaluate(() => {
		document.documentElement.style.setProperty('--vscode-editor-selectionBackground', 'rgba(120, 160, 255, 0.2)');
	});
	await page.locator('.cm-line').filter({ hasText: TEXT }).click();
	await page.keyboard.press('Control+a');
	await expect(page.locator('.cm-selectionBackground').first()).toBeVisible();
	expect(await selectionAlpha(page)).toBeCloseTo(0.2, 2);
});

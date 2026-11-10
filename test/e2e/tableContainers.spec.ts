import { expect, test } from '@playwright/test';
import { mountEditor } from './harness';

for (const [name, prefix, continuation] of [
	['bullet', '- ', '  '],
	['numbered', '1. ', '   '],
	['quote', '> ', '> '],
	['quoted bullet', '> - ', '>   '],
] as const) {
	test(`renders and edits a table starting a ${name} without losing its container`, async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', error => errors.push(error.message));
		const doc = `${prefix}| A | B |\n${continuation}| --- | --- |\n${continuation}| one | two |\n\nAfter.`;
		await mountEditor(page, doc);
		await expect(page.locator('.mlp-table')).toHaveCount(1);
		const cell = page.locator('[data-mlp-row="1"][data-mlp-col="0"]');
		await cell.click();
		await cell.locator('.cm-content').press('End');
		await page.keyboard.type('X');
		await page.keyboard.press('Control+Enter');
		await expect(cell).toHaveText('oneX');
		await page.locator('.mlp-table-add-row').click();
		await expect(page.locator('.mlp-table tr')).toHaveCount(3);
		// Quote and list markers can be visually hidden by live preview, so
		// verify the exact source sent to the host as well as the rendered grid.
		await expect.poll(() => page.evaluate((original) => {
			let text = original;
			for (const message of (window as any).__posted) {
				if (message.type !== 'edit') continue;
				for (const change of [...message.changes].reverse()) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
			}
			return text;
		}, doc)).toBe(`${prefix}| A | B |\n${continuation}| --- | --- |\n${continuation}| oneX | two |\n${continuation}|  |  |\n\nAfter.`);
		await page.locator('.mlp-table-wrap .mlp-code-mode-btn').click();
		await expect(page.getByRole('button', { name: 'Switch back to rendered view', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Switch back to rendered view', exact: true }).click();
		await expect(page.locator('.mlp-table tr')).toHaveCount(3);
		expect(errors).toEqual([]);
	});
}

test('table cells decode character references and escaped pipes inside code spans', async ({ page }) => {
	await mountEditor(page, '| A | B |\n| --- | --- |\n| &amp; &lt; &#x65E5; | `a\\|b` |\n\nAfter.');
	await expect(page.locator('[data-mlp-row="1"][data-mlp-col="0"]')).toHaveText('& < 日');
	await expect(page.locator('[data-mlp-row="1"][data-mlp-col="1"]')).toHaveText('a|b');
});

test('a table immediately after quoted prose renders inside the quote', async ({ page }) => {
	await mountEditor(page, '> Intro\n> | A | B |\n> | --- | --- |\n> | one | two |\n\nAfter.');
	await expect(page.locator('.mlp-table')).toHaveCount(1);
	await expect(page.locator('.mlp-table-in-quote')).toBeVisible();
	await expect(page.locator('.cm-line', { hasText: 'Intro' })).toBeVisible();
});

import { expect, test } from '@playwright/test';
import { editTableCell, mountEditor } from './harness';

test('deletes the last body row while keeping the header and committing another cell edit', async ({ page }) => {
	await mountEditor(page, '| A | B |\n| --- | --- |\n| one | two |\n| drop | four |');
	const table = page.locator('.mlp-table');
	const menu = page.getByRole('group', { name: 'Table actions' });
	const removeRow = menu.getByRole('button', { name: 'Delete this row' });
	const firstCell = table.locator('[data-mlp-row="1"][data-mlp-col="0"]');
	await editTableCell(firstCell);
	await page.keyboard.type('!');
	await table.getByText('drop', { exact: true }).click({ button: 'right' });
	await removeRow.click();
	await expect(table.locator('tr')).toHaveText(['AB', 'one!two']);

	await firstCell.click({ button: 'right' });
	await removeRow.click();
	await expect(table.locator('tr')).toHaveText(['AB']);
	await table.getByText('A', { exact: true }).click({ button: 'right' });
	await expect(removeRow).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(menu).toHaveCount(0);
});

test('deletes a column inside a quote and keeps extra source cells', async ({ page }) => {
	await mountEditor(page, '> | A | B |\n> | :--- | ---: |\n> | drop | keep | extra |');
	const table = page.locator('.mlp-table');
	const removeColumn = page.getByRole('button', { name: 'Delete this column' });
	await table.getByText('A', { exact: true }).click({ button: 'right' });
	await removeColumn.click();
	await expect(table.locator('tr')).toHaveText(['B', 'keep']);
	await table.getByText('B', { exact: true }).click({ button: 'right' });
	await expect(removeColumn).toBeDisabled();
	await page.keyboard.press('Escape');

	await table.hover();
	await page.locator('.mlp-code-mode-btn').click();
	await expect(page.locator('.cm-line').filter({ hasText: '| keep | extra |' })).toBeVisible();
	await expect(page.locator('.cm-line').filter({ hasText: '| ---: |' })).toBeVisible();
});

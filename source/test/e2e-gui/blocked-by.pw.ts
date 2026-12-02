import type {Page} from '@playwright/test';
import {expect, test} from './fixtures.js';
import {addTicketForRef} from './ticket.js';

const palette = (page: Page) => page.getByTestId('command-palette');
const rows = (page: Page) => palette(page).getByRole('option');

const runCommand = async (page: Page, command: string) => {
	await page.keyboard.press('Control+k');
	await expect(palette(page)).toBeVisible();
	await page.keyboard.type(command);
	await expect(rows(page).first()).toContainText(command);
	await page.keyboard.press('Enter');
};

const linkTo = async (page: Page, ref: string, kind: string) => {
	await runCommand(page, 'Link issue');
	await page.keyboard.type(ref);
	await expect(rows(page)).toHaveCount(1);
	await page.keyboard.press('Enter');
	await page.keyboard.type(kind);
	await expect(rows(page).first()).toHaveText(kind);
	await page.keyboard.press('Enter');
	await expect(palette(page)).toBeHidden();
};

const card = (page: Page, title: string) =>
	page.locator('[draggable="true"]').filter({hasText: title});

const linkGroups = (page: Page) =>
	page.locator('aside').getByTestId('links-section').getByTestId('link-group');

test('Blocks from the blocker marks the other card blocked, until the blocker closes', async ({
	page,
	appUrl,
	pageErrors,
}) => {
	await page.goto(appUrl);
	await expect(page.getByTestId('board-switcher')).toContainText('Default');

	const stamp = Date.now();
	const waiting = `Waiting ${stamp}`;
	const blocker = `Blocker ${stamp}`;
	const waitingRef = await addTicketForRef(page, waiting);
	await addTicketForRef(page, blocker);

	await linkTo(page, waitingRef, 'Blocks');

	await expect(linkGroups(page)).toHaveAttribute('data-link-label', 'Blocks');
	await expect(card(page, waiting).getByTestId('ticket-blocked')).toBeVisible();
	await expect(card(page, blocker).getByTestId('ticket-blocked')).toHaveCount(
		0,
	);

	await card(page, waiting).click();
	await expect(page.locator('aside')).toContainText(waiting);
	await expect(linkGroups(page)).toHaveAttribute(
		'data-link-label',
		'Blocked by',
	);

	await card(page, blocker).click();
	await expect(page.locator('aside')).toContainText(blocker);
	await runCommand(page, 'Close ticket');
	await expect(card(page, waiting).getByTestId('ticket-blocked')).toHaveCount(
		0,
	);

	expect(pageErrors).toEqual([]);
});

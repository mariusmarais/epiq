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

const card = (page: Page, title: string) =>
	page.locator('[draggable="true"]').filter({hasText: title});

const links = (page: Page) =>
	page.locator('aside').getByTestId('links-section');

test('a See also link is made from the palette, shows on both tickets, and is removed from either', async ({
	page,
	appUrl,
	pageErrors,
}) => {
	await page.goto(appUrl);
	await expect(page.getByTestId('board-switcher')).toContainText('Default');

	const stamp = Date.now();
	const first = `Linked first ${stamp}`;
	const second = `Linked second ${stamp}`;
	const firstRef = await addTicketForRef(page, first);
	const secondRef = await addTicketForRef(page, second);
	await expect(links(page).getByTestId('links-empty')).toBeVisible();

	// The ticket, then the kind.
	await runCommand(page, 'Link issue');
	await page.keyboard.type(firstRef);
	await expect(rows(page).first()).toContainText(first);
	await page.keyboard.press('Enter');
	await expect(rows(page)).toHaveText([
		'Blocked by',
		'Blocks',
		'Parent',
		'Child',
		'See also',
	]);
	await page.keyboard.type('See also');
	await expect(rows(page)).toHaveText(['See also']);
	await page.keyboard.press('Enter');
	await expect(palette(page)).toBeHidden();

	const group = links(page).getByTestId('link-group');
	await expect(group).toHaveAttribute('data-link-label', 'See also');
	await expect(group.getByTestId('link-row')).toHaveAttribute(
		'data-link-ref',
		firstRef,
	);

	// Read the same from the other end, which did not make it.
	await card(page, first).click();
	await expect(page.locator('aside')).toContainText(first);
	await expect(links(page).getByTestId('link-row')).toHaveAttribute(
		'data-link-ref',
		secondRef,
	);

	await runCommand(page, 'Remove link');
	await expect(rows(page)).toHaveCount(1);
	await page.keyboard.press('Enter');
	await expect(links(page).getByTestId('links-empty')).toBeVisible();

	await card(page, second).click();
	await expect(page.locator('aside')).toContainText(second);
	await expect(links(page).getByTestId('links-empty')).toBeVisible();

	expect(pageErrors).toEqual([]);
});

test('Add child makes a child in the lane, and the cards show the breakdown', async ({
	page,
	appUrl,
	pageErrors,
}) => {
	await page.goto(appUrl);
	await expect(page.getByTestId('board-switcher')).toContainText('Default');

	const stamp = Date.now();
	const whole = `Whole ${stamp}`;
	const piece = `Piece ${stamp}`;
	const other = `Other ${stamp}`;
	const wholeRef = await addTicketForRef(page, whole);

	await links(page).getByTestId('link-add-child').click();
	await page.getByPlaceholder('ticket name').fill(piece);
	await page.getByPlaceholder('ticket name').press('Enter');
	await expect(page.locator('aside')).toContainText(piece);

	const parentGroup = links(page).getByTestId('link-group');
	await expect(parentGroup).toHaveAttribute('data-link-label', 'Parent');
	await expect(parentGroup.getByTestId('link-row')).toHaveAttribute(
		'data-link-ref',
		wholeRef,
	);
	await expect(card(page, piece).getByTestId('ticket-child-of')).toHaveText(
		`↑${wholeRef}`,
	);
	await expect(card(page, whole).getByTestId('ticket-progress')).toHaveText(
		'0/1',
	);

	// Picked from the other end: the ticket in hand becomes the pick's child.
	await addTicketForRef(page, other);
	await runCommand(page, 'Link issue');
	await page.keyboard.type(wholeRef);
	await expect(rows(page).first()).toContainText(whole);
	await page.keyboard.press('Enter');
	await page.keyboard.type('Parent');
	await expect(rows(page)).toHaveText(['Parent']);
	await page.keyboard.press('Enter');
	await expect(palette(page)).toBeHidden();
	await expect(card(page, whole).getByTestId('ticket-progress')).toHaveText(
		'0/2',
	);

	await card(page, whole).click();
	await expect(page.locator('aside')).toContainText(whole);
	const children = links(page).getByTestId('link-group');
	await expect(children).toHaveAttribute('data-link-label', 'Children');
	await expect(children.getByTestId('link-row')).toHaveCount(2);
	await expect(links(page).getByTestId('links-progress')).toHaveText(
		'0/2 children done',
	);

	expect(pageErrors).toEqual([]);
});

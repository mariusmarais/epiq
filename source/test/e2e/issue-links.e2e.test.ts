import {beforeAll, describe, expect, it} from 'vitest';
import {commonSteps} from './e2e-common-steps.js';
import {
	ARROW_UP,
	commandLineIsIdle,
	commandLineShows,
	ENTER,
	setupTui,
} from './e2e.helper.js';

const testTimeout = 60_000;

type Tui = ReturnType<typeof setupTui>;

const BACKSPACE = '\x7f';

const run = async (tui: Tui, cmd: string, echo: string) => {
	tui.input(cmd);
	await tui.waitFor(commandLineShows(echo), 4_000);
	tui.input(ENTER);
	await tui.waitFor(commandLineIsIdle, 5_000);
};

// The ref `:link` offers for an issue as its title is typed.
const pickRef = async (tui: Tui, typed: string, title: string) => {
	tui.input(`:link ${typed}`);
	const hinted = await tui.waitFor(
		new RegExp(`([0-9A-HJKMNP-TV-Z]{7})\\s+${title}`),
		4_000,
	);
	tui.input(BACKSPACE.repeat(typed.length));
	return hinted.match(new RegExp(`([0-9A-HJKMNP-TV-Z]{7})\\s+${title}`))![1]!;
};

beforeAll(async () => {
	const tui = setupTui();

	try {
		await commonSteps.configureInitialSettings(tui);
	} finally {
		await tui.destroy();
	}
});

describe('TUI issue links e2e', () => {
	it(
		'links an issue by ref, shows See also on both, and unlinks from the other',
		async () => {
			const tui = setupTui();

			try {
				await commonSteps.init(tui);

				tui.input(ENTER);
				await tui.waitFor('Todo (0)');

				await run(tui, ':new issue Alpha', 'new issue Alpha');
				await run(tui, ':new issue Beta', 'new issue Beta');
				await tui.waitFor('Todo (2)', 4_000);

				// Beta is the selection; open it and link it to Alpha.
				tui.input(ENTER);
				await tui.waitFor('Links:', 4_000);
				const alpha = await pickRef(tui, 'Alph', 'Alpha');
				tui.input(alpha);
				await tui.waitFor(commandLineShows(`link ${alpha}`), 4_000);
				tui.input(ENTER);
				await tui.waitFor(commandLineIsIdle, 5_000);

				const linked = await tui.waitFor(
					new RegExp(`See also\\s+${alpha}\\s+Alpha`),
					4_000,
				);
				expect(linked).toContain('Links:');

				// From Alpha's side it reads the same, and goes from there.
				tui.input('q');
				await tui.waitFor(/❯.*Beta/, 4_000);
				tui.input(ARROW_UP);
				await tui.waitFor(/❯.*Alpha/, 4_000);
				tui.input(ENTER);
				const seen = await tui.waitFor(
					/See also\s+([0-9A-HJKMNP-TV-Z]{7})\s+Beta/,
					4_000,
				);
				const beta = seen.match(
					/See also\s+([0-9A-HJKMNP-TV-Z]{7})\s+Beta/,
				)![1]!;

				await run(tui, `:unlink ${beta}`, `unlink ${beta}`);
				await tui.waitFor(
					output => output.includes('Links:') && !output.includes('See also'),
					4_000,
				);
			} finally {
				await tui.destroy();
			}
		},
		testTimeout,
	);

	it(
		'marks an issue blocked in its lane while its blocker is open',
		async () => {
			const tui = setupTui();

			try {
				await commonSteps.init(tui);

				tui.input(ENTER);
				await tui.waitFor('Todo (0)');

				await run(tui, ':new issue Gate', 'new issue Gate');
				await run(tui, ':new issue Waiter', 'new issue Waiter');
				await tui.waitFor('Todo (2)', 4_000);

				tui.input(ENTER);
				await tui.waitFor('Links:', 4_000);
				const gate = await pickRef(tui, 'Gat', 'Gate');
				await run(tui, `${gate} blocked-by`, `link ${gate} blocked-by`);
				await tui.waitFor(new RegExp(`Blocked by\\s+${gate}\\s+Gate`), 4_000);

				tui.input('q');
				await tui.waitFor(/Waiter[^\n]*⊘/, 4_000);
			} finally {
				await tui.destroy();
			}
		},
		testTimeout,
	);

	it(
		'makes an issue a child of another, shown as Parent, Children and progress',
		async () => {
			const tui = setupTui();

			try {
				await commonSteps.init(tui);

				tui.input(ENTER);
				await tui.waitFor('Todo (0)');

				await run(tui, ':new issue Whole', 'new issue Whole');
				await run(tui, ':new issue Piece', 'new issue Piece');
				await tui.waitFor('Todo (2)', 4_000);

				// Piece is the selection; make it a child of Whole.
				tui.input(ENTER);
				await tui.waitFor('Links:', 4_000);
				const whole = await pickRef(tui, 'Whol', 'Whole');
				await run(tui, `${whole} parent`, `link ${whole} parent`);
				await tui.waitFor(new RegExp(`Parent\\s+${whole}\\s+Whole`), 4_000);

				// The list names Piece's parent and counts Whole's children.
				tui.input('q');
				await tui.waitFor(`↑${whole}`, 4_000);
				await tui.waitFor('0/1', 4_000);

				tui.input(ARROW_UP);
				await tui.waitFor(/❯.*Whole/, 4_000);
				tui.input(ENTER);
				await tui.waitFor(/Children\s+[0-9A-HJKMNP-TV-Z]{7}\s+Piece/, 4_000);
			} finally {
				await tui.destroy();
			}
		},
		testTimeout,
	);
});

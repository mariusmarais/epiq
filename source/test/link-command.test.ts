import {afterEach, describe, expect, it, vi} from 'vitest';
import {createDefaultEvents} from '../lib/board/board-boot.js';
import {AppEvent} from '../lib/board/board-events.model.js';
import {materializeAndPersistAll} from '../lib/board/board-log.js';
import {cmdValidity} from '../lib/command-line/cmd-validity.js';
import {
	linkTicketCommand,
	unlinkTicketCommand,
} from '../lib/command-line/commands/link-ticket.cmd.js';
import {isFail, Result} from '../lib/model/result-types.js';
import {getCmdState, replaceCmdInput} from '../lib/state/cmd.state.js';
import {patchState} from '../lib/state/state.js';
import {getStateBranchRoot} from '../git/git-storage.js';
import {
	assumeActor,
	createIssue,
	getIssue,
	listBoards,
	listSwimlanes,
} from '../mcp/epiq-api.js';
import {setupRepo, useTempHome} from './helpers/git-repo.js';

useTempHome();

const unwrap = <T>(result: Result<T>): T => {
	if (isFail(result)) throw new Error(result.message);
	return result.value;
};

// A board with the issue `selected` open in the TUI, the others beside it.
const seed = async (selected: string, others: string[]) => {
	const {repoRoot} = await setupRepo();
	const assumed = unwrap(await assumeActor({repoRoot, name: 'claude/peter'}));
	unwrap(
		materializeAndPersistAll(
			[...unwrap(createDefaultEvents(assumed))] as AppEvent[],
			unwrap(getStateBranchRoot({repoRoot})),
		),
	);
	const home = unwrap(await listBoards({repoRoot})).find(b => !b.readonly)!;
	const [lane] = unwrap(await listSwimlanes({repoRoot, boardId: home.id}));
	const file = async (title: string) =>
		unwrap(await createIssue({repoRoot, title, parentId: lane!.id})).id;

	const ids: Record<string, string> = {};
	for (const title of [...others, selected]) ids[title] = await file(title);
	patchState({contextNodeId: ids[selected]!});
	vi.spyOn(process, 'cwd').mockReturnValue(repoRoot);

	const linksOf = async (title: string) =>
		(unwrap(await getIssue({repoRoot, idOrRef: ids[title]!})).links ?? []).map(
			({id, kind}) => ({id, kind}),
		);
	return {ids, linksOf};
};

const type = (line: string) => {
	replaceCmdInput(line);
	return getCmdState().commandMeta.validity;
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe(':link and :unlink', () => {
	it('find the other issue by a title of several words', async () => {
		const {ids, linksOf} = await seed('Waiter', ['Fix the login bug']);

		expect(type('link fix the login bug')).toBe(cmdValidity.Valid);
		unwrap(await linkTicketCommand());

		expect(await linksOf('Waiter')).toEqual([
			{id: ids['Fix the login bug'], kind: undefined},
		]);
	});

	it('read a last word as the kind when it names one', async () => {
		const {ids, linksOf} = await seed('Waiter', ['Fix the login bug']);

		expect(type('link fix the login bug blocked-by')).toBe(cmdValidity.Valid);
		unwrap(await linkTicketCommand());

		expect(await linksOf('Waiter')).toEqual([
			{id: ids['Fix the login bug'], kind: 'blocked-by'},
		]);
	});

	it('keep a last word that names no kind in the title', async () => {
		const {ids, linksOf} = await seed('Waiter', [
			'Update the parent docs',
			'Update the readme',
		]);

		expect(type('link update the readme')).toBe(cmdValidity.Valid);
		unwrap(await linkTicketCommand());

		expect(await linksOf('Waiter')).toEqual([
			{id: ids['Update the readme'], kind: undefined},
		]);
	});

	it('refuse a title more than one issue holds', async () => {
		await seed('Waiter', ['Update the parent docs', 'Update the readme']);

		expect(type('link update the')).toBe(cmdValidity.Invalid);
		expect(isFail(await linkTicketCommand())).toBe(true);
	});

	it('unlink by a title of several words and a kind', async () => {
		const {linksOf} = await seed('Waiter', ['Fix the login bug']);
		type('link fix the login bug blocked-by');
		unwrap(await linkTicketCommand());

		expect(type('unlink fix the login bug blocked-by')).toBe(cmdValidity.Valid);
		unwrap(await unlinkTicketCommand());

		expect(await linksOf('Waiter')).toEqual([]);
	});
});

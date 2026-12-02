import {describe, expect, it} from 'vitest';
import {createDefaultEvents} from '../lib/board/board-boot.js';
import {AppEvent} from '../lib/board/board-events.model.js';
import {
	materializeAll,
	materializeAndPersistAll,
} from '../lib/board/board-log.js';
import {getStateBranchRoot} from '../git/git-storage.js';
import {isFail, Result} from '../lib/model/result-types.js';
import {
	addIssueLink,
	assumeActor,
	closeIssue,
	createBoard,
	createIssue,
	createSwimlane,
	deleteSwimlane,
	getIssue,
	listBoards,
	listIssues,
	listSwimlanes,
	moveIssue,
	reopenIssue,
} from '../mcp/epiq-api.js';
import {deriveGuiState} from '../mcp/api/state.js';
import {setupRepo, useTempHome} from './helpers/git-repo.js';

useTempHome();

const unwrap = <T>(result: Result<T>): T => {
	if (isFail(result)) throw new Error(result.message);
	return result.value;
};

const seed = async () => {
	const {repoRoot} = await setupRepo();
	const assumed = unwrap(await assumeActor({repoRoot, name: 'claude/peter'}));
	const branchRoot = unwrap(getStateBranchRoot({repoRoot}));
	unwrap(
		materializeAndPersistAll(
			[...unwrap(createDefaultEvents(assumed))] as AppEvent[],
			branchRoot,
		),
	);

	const home = unwrap(await listBoards({repoRoot})).find(b => !b.readonly)!;
	const lanes = unwrap(await listSwimlanes({repoRoot, boardId: home.id}));
	const file = async (title: string, laneId = lanes[0]!.id) =>
		unwrap(await createIssue({repoRoot, title, parentId: laneId})).id;
	const blockedBy = async (issueId: string, targetId: string) =>
		addIssueLink({repoRoot, issueId, targetId, kind: 'blocked-by'});

	return {
		repoRoot,
		file,
		blockedBy,
		boardId: home.id,
		actor: {userId: assumed.userId},
	};
};

const isBlocked = async (repoRoot: string, id: string) =>
	unwrap(await getIssue({repoRoot, idOrRef: id})).blocked ?? false;

// As this machine's state holds it, unpersisted.
const liveIssue = (id: string) =>
	unwrap(deriveGuiState())
		.boards.flatMap(board => board.swimlanes.flatMap(lane => lane.issues))
		.find(issue => issue.id === id)!;

describe('a blocked-by link', () => {
	it('shows from both ends and marks the issue blocked, not its blocker', async () => {
		const {repoRoot, file, blockedBy} = await seed();
		const waiting = await file('Waiting');
		const blocker = await file('Blocker');

		unwrap(await blockedBy(waiting, blocker));

		const issue = unwrap(await getIssue({repoRoot, idOrRef: waiting}));
		expect(issue.blocked).toBe(true);
		expect(issue.links).toEqual([
			expect.objectContaining({
				id: blocker,
				kind: 'blocked-by',
				direction: 'out',
			}),
		]);
		const other = unwrap(await getIssue({repoRoot, idOrRef: blocker}));
		expect(other.blocked).toBeUndefined();
		expect(other.links).toEqual([
			expect.objectContaining({id: waiting, direction: 'in'}),
		]);
	});

	it('stops blocking once its blocker is in a Done lane, and again when it leaves', async () => {
		const {repoRoot, file, blockedBy, boardId} = await seed();
		const done = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Done'}),
		);
		const waiting = await file('Waiting');
		const blocker = await file('Blocker');
		unwrap(await blockedBy(waiting, blocker));

		unwrap(await moveIssue({repoRoot, issueId: blocker, parentId: done.id}));
		expect(await isBlocked(repoRoot, waiting)).toBe(false);

		const lanes = unwrap(await listSwimlanes({repoRoot, boardId}));
		unwrap(
			await moveIssue({repoRoot, issueId: blocker, parentId: lanes[0]!.id}),
		);
		expect(await isBlocked(repoRoot, waiting)).toBe(true);
	});

	it('stops blocking once its blocker is closed, until it reopens', async () => {
		const {repoRoot, file, blockedBy} = await seed();
		const waiting = await file('Waiting');
		const blocker = await file('Blocker');
		unwrap(await blockedBy(waiting, blocker));

		unwrap(await closeIssue({repoRoot, issueId: blocker}));
		expect(await isBlocked(repoRoot, waiting)).toBe(false);

		unwrap(await reopenIssue({repoRoot, issueId: blocker}));
		expect(await isBlocked(repoRoot, waiting)).toBe(true);
	});

	it('stays blocked while any one blocker is unfinished', async () => {
		const {repoRoot, file, blockedBy} = await seed();
		const waiting = await file('Waiting');
		const first = await file('First');
		const second = await file('Second');
		unwrap(await blockedBy(waiting, first));
		unwrap(await blockedBy(waiting, second));

		unwrap(await closeIssue({repoRoot, issueId: first}));
		expect(await isBlocked(repoRoot, waiting)).toBe(true);
		unwrap(await closeIssue({repoRoot, issueId: second}));
		expect(await isBlocked(repoRoot, waiting)).toBe(false);
	});

	it('stops blocking once its blocker is deleted', async () => {
		const {repoRoot, file, blockedBy, boardId} = await seed();
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Gone'}),
		);
		const waiting = await file('Waiting');
		const blocker = await file('Blocker', lane.id);
		unwrap(await blockedBy(waiting, blocker));

		unwrap(await deleteSwimlane({repoRoot, swimlaneId: lane.id}));

		expect(await isBlocked(repoRoot, waiting)).toBe(false);
	});

	it('blocks from another board', async () => {
		const {repoRoot, file, blockedBy} = await seed();
		const waiting = await file('Waiting');
		const other = unwrap(await createBoard({repoRoot, title: 'Elsewhere'}));
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId: other.id, title: 'Todo'}),
		);
		const blocker = await file('Blocker', lane.id);

		unwrap(await blockedBy(waiting, blocker));

		expect(await isBlocked(repoRoot, waiting)).toBe(true);
	});

	it('never stands in the way of moving or closing the blocked issue', async () => {
		const {repoRoot, file, blockedBy, boardId} = await seed();
		const done = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Done'}),
		);
		const waiting = await file('Waiting');
		const blocker = await file('Blocker');
		unwrap(await blockedBy(waiting, blocker));

		unwrap(await moveIssue({repoRoot, issueId: waiting, parentId: done.id}));
		unwrap(await closeIssue({repoRoot, issueId: waiting}));
		unwrap(await reopenIssue({repoRoot, issueId: waiting}));

		expect(await isBlocked(repoRoot, waiting)).toBe(true);
	});

	it('is refused when it would close a blocking cycle', async () => {
		const {file, blockedBy} = await seed();
		const one = await file('One');
		const two = await file('Two');
		const three = await file('Three');
		unwrap(await blockedBy(one, two));
		unwrap(await blockedBy(two, three));

		for (const [from, to] of [
			[two, one],
			[three, one],
		] as const) {
			expect(await blockedBy(from, to)).toMatchObject({
				status: 'fail',
				message: expect.stringMatching(/cycle/),
			});
		}
	});

	it('sits beside See also on the same pair, and See also may run both ways', async () => {
		const {repoRoot, file, blockedBy} = await seed();
		const one = await file('One');
		const two = await file('Two');
		unwrap(await blockedBy(one, two));

		unwrap(await addIssueLink({repoRoot, issueId: one, targetId: two}));
		unwrap(await addIssueLink({repoRoot, issueId: two, targetId: one}));
		unwrap(
			await addIssueLink({repoRoot, issueId: two, targetId: one, kind: 'x'}),
		);

		expect(
			unwrap(await getIssue({repoRoot, idOrRef: one})).links?.map(
				link => link.kind,
			),
		).toEqual(['blocked-by', undefined, 'x']);
	});

	it('is flagged in issue lists and the browser state', async () => {
		const {repoRoot, file, blockedBy} = await seed();
		const waiting = await file('Waiting');
		const blocker = await file('Blocker');
		unwrap(await blockedBy(waiting, blocker));

		const flagOf = (issues: Array<{id: string; blocked?: boolean}>) =>
			issues.map(({id, blocked}) => [id, blocked ?? false]);
		const expected = [
			[waiting, true],
			[blocker, false],
		];
		expect(flagOf(unwrap(await listIssues({repoRoot})))).toEqual(expected);
		expect(flagOf(unwrap(await listIssues({repoRoot, brief: true})))).toEqual(
			expected,
		);
		expect(liveIssue(waiting).blocked).toBe(true);
		expect(liveIssue(blocker).blocked).toBeUndefined();
	});
});

describe('replaying blocked-by links', () => {
	it('tolerates a cycle two people made at once, every issue in it blocked', async () => {
		const {file, actor} = await seed();
		const one = await file('One');
		const two = await file('Two');
		const link = (at: string, id: string, target: string) =>
			({
				id: at,
				...actor,
				action: 'add.issue.link',
				payload: {id, target, kind: 'blocked-by'},
			} as unknown as AppEvent);

		materializeAll([
			link('01M5Z00000000000000000000A', one, two),
			link('01M5Z00000000000000000000B', two, one),
		]);

		expect(liveIssue(one).blocked).toBe(true);
		expect(liveIssue(two).blocked).toBe(true);
	});
});

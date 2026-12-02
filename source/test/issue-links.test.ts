import {describe, expect, it} from 'vitest';
import {createDefaultEvents} from '../lib/board/board-boot.js';
import {AppEvent} from '../lib/board/board-events.model.js';
import {
	materializeAll,
	materializeAndPersistAll,
} from '../lib/board/board-log.js';
import {nodeRepo} from '../lib/repository/node-repo.js';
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
	getIssueHistory,
	listBoards,
	listSwimlanes,
	removeIssueLink,
} from '../mcp/epiq-api.js';
import {deriveGuiState} from '../mcp/api/state.js';
import {nodeRef} from '../lib/utils/node-ref.js';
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

	return {
		repoRoot,
		branchRoot,
		file,
		lanes,
		boardId: home.id,
		actor: {userId: assumed.userId},
	};
};

const linksOf = async (repoRoot: string, id: string) =>
	unwrap(await getIssue({repoRoot, idOrRef: id})).links;

// As this machine's state holds them, unpersisted.
const liveLinksOf = (id: string) =>
	unwrap(deriveGuiState())
		.boards.flatMap(board => board.swimlanes.flatMap(lane => lane.issues))
		.find(issue => issue.id === id)!.links;

describe('a link', () => {
	it('shows as See also on both issues, whichever side made it', async () => {
		const {repoRoot, file} = await seed();
		const from = await file('From');
		const to = await file('To');

		unwrap(await addIssueLink({repoRoot, issueId: from, targetId: to}));

		expect(await linksOf(repoRoot, from)).toEqual([
			expect.objectContaining({id: to, title: 'To', direction: 'out'}),
		]);
		expect(await linksOf(repoRoot, to)).toEqual([
			expect.objectContaining({id: from, title: 'From', direction: 'in'}),
		]);
		expect((await linksOf(repoRoot, to))?.[0]).not.toHaveProperty('kind');
	});

	it('is removed from either issue, whichever made it', async () => {
		const {repoRoot, file} = await seed();
		const from = await file('From');
		const to = await file('To');
		unwrap(await addIssueLink({repoRoot, issueId: from, targetId: to}));

		unwrap(await removeIssueLink({repoRoot, issueId: to, targetId: from}));

		expect(await linksOf(repoRoot, from)).toBeUndefined();
		expect(await linksOf(repoRoot, to)).toBeUndefined();
	});

	it('shows once when both issues made it, and goes from both at one removal', async () => {
		const {repoRoot, file} = await seed();
		const one = await file('One');
		const two = await file('Two');
		unwrap(await addIssueLink({repoRoot, issueId: one, targetId: two}));

		const again = unwrap(
			await addIssueLink({repoRoot, issueId: two, targetId: one}),
		);
		expect(again).toMatchObject({id: two});
		expect(await linksOf(repoRoot, two)).toHaveLength(1);

		unwrap(await removeIssueLink({repoRoot, issueId: one, targetId: two}));
		expect(await linksOf(repoRoot, two)).toBeUndefined();
	});

	it('is harmless to add again', async () => {
		const {repoRoot, file} = await seed();
		const from = await file('From');
		const to = await file('To');
		unwrap(await addIssueLink({repoRoot, issueId: from, targetId: to}));

		const again = await addIssueLink({repoRoot, issueId: from, targetId: to});

		expect(again).toMatchObject({
			status: 'success',
			message: 'No changes made',
		});
		expect(await linksOf(repoRoot, from)).toHaveLength(1);
	});

	it('is refused to the issue itself', async () => {
		const {repoRoot, file} = await seed();
		const alone = await file('Alone');

		const result = await addIssueLink({
			repoRoot,
			issueId: alone,
			targetId: alone,
		});

		expect(result).toMatchObject({
			status: 'fail',
			message: 'An issue cannot link to itself',
		});
	});

	it('is refused a kind that is not lowercase words joined by hyphens', async () => {
		const {repoRoot, file} = await seed();
		const from = await file('From');
		const to = await file('To');

		for (const kind of ['Blocked By', '', 'x'.repeat(41), 'a--b']) {
			const result = await addIssueLink({
				repoRoot,
				issueId: from,
				targetId: to,
				kind,
			});
			expect(isFail(result)).toBe(true);
		}
		expect(await linksOf(repoRoot, from)).toBeUndefined();
	});

	it('keeps a kind this build does not know, read with its direction', async () => {
		const {repoRoot, file} = await seed();
		const copy = await file('Copy');
		const original = await file('Original');

		unwrap(
			await addIssueLink({
				repoRoot,
				issueId: copy,
				targetId: original,
				kind: 'duplicates',
			}),
		);

		expect(await linksOf(repoRoot, copy)).toEqual([
			expect.objectContaining({kind: 'duplicates', direction: 'out'}),
		]);
		expect(await linksOf(repoRoot, original)).toEqual([
			expect.objectContaining({kind: 'duplicates', direction: 'in'}),
		]);
	});

	it('is refused to a deleted issue, and hides one deleted since', async () => {
		const {repoRoot, file, boardId} = await seed();
		const kept = await file('Kept');
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Gone'}),
		);
		const gone = await file('Gone', lane.id);
		const later = await file('Later', lane.id);
		unwrap(await addIssueLink({repoRoot, issueId: kept, targetId: later}));

		unwrap(await deleteSwimlane({repoRoot, swimlaneId: lane.id}));

		expect(await linksOf(repoRoot, kept)).toBeUndefined();
		const refused = await addIssueLink({
			repoRoot,
			issueId: kept,
			targetId: gone,
		});
		expect(refused).toMatchObject({
			status: 'fail',
			message: 'Linked issue not found',
		});
	});

	it('lists a closed issue as done', async () => {
		const {repoRoot, file} = await seed();
		const open = await file('Open');
		const shipped = await file('Shipped');
		unwrap(await addIssueLink({repoRoot, issueId: open, targetId: shipped}));
		expect(await linksOf(repoRoot, open)).toEqual([
			expect.objectContaining({done: false}),
		]);

		unwrap(await closeIssue({repoRoot, issueId: shipped}));

		expect(await linksOf(repoRoot, open)).toEqual([
			expect.objectContaining({id: shipped, done: true}),
		]);
	});

	it('joins issues on different boards, naming the other board', async () => {
		const {repoRoot, file, boardId} = await seed();
		const here = await file('Here');
		const other = unwrap(await createBoard({repoRoot, title: 'Elsewhere'}));
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId: other.id, title: 'Todo'}),
		);
		const there = await file('There', lane.id);

		unwrap(await addIssueLink({repoRoot, issueId: here, targetId: there}));

		expect(await linksOf(repoRoot, here)).toEqual([
			expect.objectContaining({boardId: other.id, board: 'Elsewhere'}),
		]);
		expect(await linksOf(repoRoot, there)).toEqual([
			expect.objectContaining({boardId}),
		]);
	});

	it('is in the history of both issues, as linked and unlinked', async () => {
		const {repoRoot, file} = await seed();
		const from = await file('From');
		const to = await file('To');
		unwrap(await addIssueLink({repoRoot, issueId: from, targetId: to}));
		unwrap(await removeIssueLink({repoRoot, issueId: to, targetId: from}));

		const pair = `${nodeRef(from)} ↔ ${nodeRef(to)}`;
		for (const id of [from, to]) {
			const labels = unwrap(getIssueHistory(id)).map(entry => entry.label);
			expect(labels).toEqual(
				expect.arrayContaining([`Linked ${pair}`, `Unlinked ${pair}`]),
			);
		}
	});

	it('is made with the issue, in one call', async () => {
		const {repoRoot, file, lanes} = await seed();
		const related = await file('Related');

		const made = unwrap(
			await createIssue({
				repoRoot,
				title: 'Linked from birth',
				parentId: lanes[0]!.id,
				links: [{targetId: related}, {targetId: related, kind: 'mirrors'}],
			}),
		);

		expect(await linksOf(repoRoot, made.id)).toEqual([
			expect.objectContaining({id: related}),
			expect.objectContaining({id: related, kind: 'mirrors'}),
		]);
	});

	it('refuses the whole issue when a link is refused', async () => {
		const {repoRoot, lanes} = await seed();

		const result = await createIssue({
			repoRoot,
			title: 'Never made',
			parentId: lanes[0]!.id,
			links: [{targetId: '01M5Z0000000000000000000ZZ'}],
		});

		expect(result).toMatchObject({
			status: 'fail',
			message: 'Linked issue not found',
		});
	});

	it('is carried in the browser state from both ends', async () => {
		const {repoRoot, file} = await seed();
		const from = await file('From');
		const to = await file('To');
		unwrap(await addIssueLink({repoRoot, issueId: from, targetId: to}));

		const issues = unwrap(deriveGuiState()).boards.flatMap(board =>
			board.swimlanes.flatMap(lane => lane.issues),
		);
		const issueOf = (id: string) => issues.find(issue => issue.id === id)!;

		expect(issueOf(from).links).toEqual([
			expect.objectContaining({ref: nodeRef(to), title: 'To', done: false}),
		]);
		expect(issueOf(to).links).toEqual([
			expect.objectContaining({ref: nodeRef(from), direction: 'in'}),
		]);
	});
});

describe('replaying link events', () => {
	const linkEvent = (
		actor: {userId: string},
		at: string,
		action: 'add.issue.link' | 'remove.issue.link',
		payload: Record<string, unknown>,
	) => ({id: at, ...actor, action, payload} as unknown as AppEvent);

	it('lets the later of a concurrent add and remove win', async () => {
		const {file, actor} = await seed();
		const one = await file('One');
		const two = await file('Two');

		// Two machines, neither having seen the other's.
		materializeAll([
			linkEvent(actor, '01M5Z00000000000000000000A', 'add.issue.link', {
				id: one,
				target: two,
			}),
			linkEvent(actor, '01M5Z00000000000000000000B', 'remove.issue.link', {
				id: one,
				target: two,
			}),
			linkEvent(actor, '01M5Z00000000000000000000C', 'add.issue.link', {
				id: one,
				target: two,
			}),
		]);

		expect(liveLinksOf(two)).toHaveLength(1);
	});

	it('skips a link naming an issue it never made, or one deleted', async () => {
		const {repoRoot, file, actor, boardId} = await seed();
		const kept = await file('Kept');
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Gone'}),
		);
		const gone = await file('Gone', lane.id);
		unwrap(await deleteSwimlane({repoRoot, swimlaneId: lane.id}));

		const results = materializeAll([
			linkEvent(actor, '01M5Z00000000000000000000D', 'add.issue.link', {
				id: kept,
				target: '01M5Z0000000000000000000ZZ',
			}),
			linkEvent(actor, '01M5Z00000000000000000000E', 'add.issue.link', {
				id: gone,
				target: kept,
			}),
			linkEvent(actor, '01M5Z00000000000000000000F', 'add.issue.link', {
				id: kept,
				target: kept,
			}),
		]);

		expect(results.every(result => isFail(result as Result))).toBe(true);
		expect(nodeRepo.getNode(kept)?.props).not.toHaveProperty('links');
	});

	it('skips a kind this build could never have written', async () => {
		const {file, actor} = await seed();
		const one = await file('One');
		const two = await file('Two');

		const [result] = materializeAll([
			linkEvent(actor, '01M5Z00000000000000000000G', 'add.issue.link', {
				id: one,
				target: two,
				kind: 'Not A Kind',
			}),
		]);

		expect(isFail(result as Result)).toBe(true);
		expect(nodeRepo.getNode(one)?.props).not.toHaveProperty('links');
	});

	it('keeps a kind a newer build wrote, read from both ends', async () => {
		const {file, actor} = await seed();
		const one = await file('One');
		const two = await file('Two');

		materializeAll([
			linkEvent(actor, '01M5Z00000000000000000000H', 'add.issue.link', {
				id: one,
				target: two,
				kind: 'supersedes',
			}),
		]);

		expect(liveLinksOf(one)).toEqual([
			expect.objectContaining({kind: 'supersedes', direction: 'out'}),
		]);
		expect(liveLinksOf(two)).toEqual([
			expect.objectContaining({kind: 'supersedes', direction: 'in'}),
		]);
	});
});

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
	listIssues,
	moveIssue,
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
	const childOf = async (child: string, parent: string) =>
		addIssueLink({
			repoRoot,
			issueId: child,
			targetId: parent,
			kind: 'child-of',
		});

	return {
		repoRoot,
		file,
		childOf,
		lanes,
		boardId: home.id,
		actor: {userId: assumed.userId},
	};
};

const issueOf = async (repoRoot: string, id: string) =>
	unwrap(await getIssue({repoRoot, idOrRef: id}));

// What the issue links to as its Parent, by id.
const parentsOf = async (repoRoot: string, id: string) =>
	((await issueOf(repoRoot, id)).links ?? [])
		.filter(link => link.kind === 'child-of' && link.direction === 'out')
		.map(link => link.id);

const childrenOf = async (repoRoot: string, id: string) =>
	((await issueOf(repoRoot, id)).links ?? [])
		.filter(link => link.kind === 'child-of' && link.direction === 'in')
		.map(link => link.id);

// As this machine's state holds them, unpersisted: the other ends by direction.
const liveKin = (direction: 'out' | 'in', id: string) =>
	(
		unwrap(deriveGuiState())
			.boards.flatMap(board => board.swimlanes.flatMap(lane => lane.issues))
			.find(issue => issue.id === id)!.links ?? []
	)
		.filter(link => link.kind === 'child-of' && link.direction === direction)
		.map(link => link.id);

describe('a child-of link', () => {
	it('makes one issue a child of another, read from both ends', async () => {
		const {repoRoot, file, childOf} = await seed();
		const parent = await file('Parent');
		const child = await file('Child');

		unwrap(await childOf(child, parent));

		expect(await parentsOf(repoRoot, child)).toEqual([parent]);
		expect(await childrenOf(repoRoot, parent)).toEqual([child]);
	});

	it('replaces an earlier parent in one step', async () => {
		const {repoRoot, file, childOf} = await seed();
		const first = await file('First');
		const second = await file('Second');
		const child = await file('Child');
		unwrap(await childOf(child, first));

		unwrap(await childOf(child, second));

		expect(await parentsOf(repoRoot, child)).toEqual([second]);
		expect(await childrenOf(repoRoot, first)).toEqual([]);
		expect(await childrenOf(repoRoot, second)).toEqual([child]);
	});

	it('records a re-parent on the child, the old parent and the new', async () => {
		const {file, childOf} = await seed();
		const first = await file('First');
		const second = await file('Second');
		const child = await file('Child');
		unwrap(await childOf(child, first));
		unwrap(await childOf(child, second));

		const labels = (id: string) =>
			unwrap(getIssueHistory(id)).map(entry => entry.label);
		const left = `Unlinked ${nodeRef(child)} → ${nodeRef(first)} (Parent)`;
		const joined = `Linked ${nodeRef(child)} → ${nodeRef(second)} (Parent)`;
		expect(labels(child)).toEqual(expect.arrayContaining([left, joined]));
		expect(labels(first)).toEqual(expect.arrayContaining([left]));
		expect(labels(second)).toEqual(expect.arrayContaining([joined]));
	});

	it('is detached, leaving the child standing alone', async () => {
		const {repoRoot, file, childOf} = await seed();
		const parent = await file('Parent');
		const child = await file('Child');
		unwrap(await childOf(child, parent));

		unwrap(
			await removeIssueLink({
				repoRoot,
				issueId: child,
				targetId: parent,
				kind: 'child-of',
			}),
		);

		expect(await parentsOf(repoRoot, child)).toEqual([]);
		expect(await childrenOf(repoRoot, parent)).toEqual([]);
	});

	it('is not detached from the parent, and says to detach it from the child', async () => {
		const {repoRoot, file, childOf} = await seed();
		const parent = await file('Parent');
		const child = await file('Child');
		unwrap(await childOf(child, parent));

		const removed = await removeIssueLink({
			repoRoot,
			issueId: parent,
			targetId: child,
			kind: 'child-of',
		});

		expect(isFail(removed)).toBe(true);
		expect(removed.message).toBe(
			`${nodeRef(child)} holds this link, as Parent ${nodeRef(
				parent,
			)}: remove it from ${nodeRef(child)}`,
		);
		expect(await parentsOf(repoRoot, child)).toEqual([parent]);
	});

	it('lists children in creation order, to any depth', async () => {
		const {repoRoot, file, childOf} = await seed();
		const root = await file('Root');
		const one = await file('One');
		const two = await file('Two');
		const leaf = await file('Leaf');
		unwrap(await childOf(two, root));
		unwrap(await childOf(one, root));
		unwrap(await childOf(leaf, one));

		expect(await childrenOf(repoRoot, root)).toEqual([one, two]);
		expect(await childrenOf(repoRoot, one)).toEqual([leaf]);
		expect(await parentsOf(repoRoot, leaf)).toEqual([one]);
	});
});

describe('a breakdown', () => {
	it('refuses a link that would make an issue its own ancestor', async () => {
		const {repoRoot, file, childOf} = await seed();
		const root = await file('Root');
		const middle = await file('Middle');
		const leaf = await file('Leaf');
		unwrap(await childOf(middle, root));
		unwrap(await childOf(leaf, middle));

		const loop = await childOf(root, leaf);

		expect(loop).toMatchObject({
			status: 'fail',
			message: `Parent ${nodeRef(
				leaf,
			)} would close a cycle: it already leads back to ${nodeRef(root)}`,
		});
		expect(await parentsOf(repoRoot, root)).toEqual([]);
		expect(await childOf(root, root)).toMatchObject({
			status: 'fail',
			message: 'An issue cannot link to itself',
		});
	});

	it('shows how many direct children are done, by Done lane or by closing', async () => {
		const {repoRoot, file, childOf, boardId} = await seed();
		const done = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Done'}),
		);
		const parent = await file('Parent');
		const merged = await file('Merged');
		const closed = await file('Closed');
		const open = await file('Open');
		const grandchild = await file('Grandchild');
		for (const child of [merged, closed, open]) {
			unwrap(await childOf(child, parent));
		}
		unwrap(await childOf(grandchild, open));
		expect((await issueOf(repoRoot, parent)).progress).toEqual({
			done: 0,
			total: 3,
		});

		unwrap(await moveIssue({repoRoot, issueId: merged, parentId: done.id}));
		unwrap(await closeIssue({repoRoot, issueId: closed}));

		expect((await issueOf(repoRoot, parent)).progress).toEqual({
			done: 2,
			total: 3,
		});
		expect((await issueOf(repoRoot, merged)).progress).toBeUndefined();
	});

	it('names each issue its parent ref in lists and the browser state', async () => {
		const {repoRoot, file, childOf} = await seed();
		const parent = await file('Parent');
		const child = await file('Child');
		unwrap(await childOf(child, parent));

		const brief = unwrap(await listIssues({repoRoot, brief: true}));
		const full = unwrap(await listIssues({repoRoot}));
		for (const list of [brief, full]) {
			expect(list.find(issue => issue.id === child)).toMatchObject({
				childOf: nodeRef(parent),
			});
			expect(list.find(issue => issue.id === parent)).not.toHaveProperty(
				'childOf',
			);
		}

		const gui = unwrap(deriveGuiState()).boards.flatMap(board =>
			board.swimlanes.flatMap(lane => lane.issues),
		);
		expect(gui.find(issue => issue.id === child)).toMatchObject({
			childOf: nodeRef(parent),
		});
		expect(gui.find(issue => issue.id === parent)).toMatchObject({
			progress: {done: 0, total: 1},
			links: [
				expect.objectContaining({
					ref: nodeRef(child),
					title: 'Child',
					kind: 'child-of',
					direction: 'in',
					done: false,
				}),
			],
		});
	});

	it('leaves children top-level when their parent is deleted', async () => {
		const {repoRoot, file, childOf, boardId} = await seed();
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Gone'}),
		);
		const parent = await file('Parent', lane.id);
		const child = await file('Child');
		unwrap(await childOf(child, parent));

		unwrap(await deleteSwimlane({repoRoot, swimlaneId: lane.id}));

		const read = await issueOf(repoRoot, child);
		expect(read.links).toBeUndefined();
		expect(read).not.toHaveProperty('childOf');
	});

	it('takes a new parent after the old one was deleted', async () => {
		const {repoRoot, file, childOf, boardId} = await seed();
		const lane = unwrap(
			await createSwimlane({repoRoot, boardId, title: 'Gone'}),
		);
		const gone = await file('Gone', lane.id);
		const next = await file('Next');
		const child = await file('Child');
		unwrap(await childOf(child, gone));
		unwrap(await deleteSwimlane({repoRoot, swimlaneId: lane.id}));

		unwrap(await childOf(child, next));

		expect(await parentsOf(repoRoot, child)).toEqual([next]);
	});

	it('keeps a closed parent, as done, and closes none of its children', async () => {
		const {repoRoot, file, childOf} = await seed();
		const parent = await file('Parent');
		const child = await file('Child');
		unwrap(await childOf(child, parent));

		unwrap(await closeIssue({repoRoot, issueId: parent}));

		const read = await issueOf(repoRoot, child);
		expect(read.isClosed).toBe(false);
		expect(read).toMatchObject({childOf: nodeRef(parent)});
		expect(read.links).toEqual([
			expect.objectContaining({id: parent, kind: 'child-of', done: true}),
		]);
	});

	it('spans boards, and leaves each issue in its own lane', async () => {
		const {repoRoot, file, childOf, lanes} = await seed();
		const parent = await file('Parent');
		const other = unwrap(await createBoard({repoRoot, title: 'Elsewhere'}));
		const away = unwrap(
			await createSwimlane({repoRoot, boardId: other.id, title: 'Todo'}),
		);
		const child = await file('Child', away.id);

		unwrap(await childOf(child, parent));
		unwrap(
			await moveIssue({repoRoot, issueId: parent, parentId: lanes[1]!.id}),
		);

		expect((await issueOf(repoRoot, parent)).links).toEqual([
			expect.objectContaining({id: child, board: 'Elsewhere'}),
		]);
		expect((await issueOf(repoRoot, child)).parentNodeId).toBe(away.id);
		expect((await issueOf(repoRoot, parent)).parentNodeId).toBe(lanes[1]!.id);
	});

	it('is made with the child, in one call', async () => {
		const {repoRoot, file, lanes} = await seed();
		const parent = await file('Parent');

		const made = unwrap(
			await createIssue({
				repoRoot,
				title: 'Split off',
				parentId: lanes[0]!.id,
				links: [{targetId: parent, kind: 'child-of'}],
			}),
		);

		expect(await childrenOf(repoRoot, parent)).toEqual([made.id]);
	});

	it('refuses a new issue given two parents', async () => {
		const {repoRoot, file, lanes} = await seed();
		const one = await file('One');
		const two = await file('Two');

		const result = await createIssue({
			repoRoot,
			title: 'Torn',
			parentId: lanes[0]!.id,
			links: [
				{targetId: one, kind: 'child-of'},
				{targetId: two, kind: 'child-of'},
			],
		});

		expect(result).toMatchObject({
			status: 'fail',
			message: 'An issue holds one Parent link',
		});
	});
});

describe('replaying child-of links', () => {
	const linkEvent = (
		actor: {userId: string},
		at: string,
		action: 'add.issue.link' | 'remove.issue.link',
		payload: Record<string, unknown>,
	) =>
		({
			id: at,
			...actor,
			action,
			payload: {...payload, kind: 'child-of'},
		} as unknown as AppEvent);

	it('settles concurrent re-parents on the later', async () => {
		const {file, actor} = await seed();
		const first = await file('First');
		const second = await file('Second');
		const child = await file('Child');

		// Two machines, neither having seen the other's.
		materializeAll([
			linkEvent(actor, '01M5Z00000000000000000000A', 'add.issue.link', {
				id: child,
				target: second,
			}),
			linkEvent(actor, '01M5Z00000000000000000000B', 'add.issue.link', {
				id: child,
				target: first,
			}),
		]);

		expect(liveKin('out', child)).toEqual([first]);
		expect(liveKin('in', second)).toEqual([]);
	});

	it('skips the later of two links that together close a loop', async () => {
		const {file, actor} = await seed();
		const one = await file('One');
		const two = await file('Two');

		const [kept, skipped] = materializeAll([
			linkEvent(actor, '01M5Z00000000000000000000C', 'add.issue.link', {
				id: one,
				target: two,
			}),
			linkEvent(actor, '01M5Z00000000000000000000D', 'add.issue.link', {
				id: two,
				target: one,
			}),
		]);

		expect(isFail(kept as Result)).toBe(false);
		expect(isFail(skipped as Result)).toBe(true);
		expect(liveKin('out', one)).toEqual([two]);
		expect(liveKin('out', two)).toEqual([]);
	});

	it('keeps a re-parent that raced a detach from the old parent', async () => {
		const {file, actor, childOf} = await seed();
		const first = await file('First');
		const second = await file('Second');
		const child = await file('Child');
		unwrap(await childOf(child, first));

		materializeAll([
			// One machine re-parents...
			linkEvent(actor, '01M5Z00000000000000000000E', 'remove.issue.link', {
				id: child,
				target: first,
			}),
			linkEvent(actor, '01M5Z00000000000000000000F', 'add.issue.link', {
				id: child,
				target: second,
			}),
			// ...while another detaches.
			linkEvent(actor, '01M5Z00000000000000000000G', 'remove.issue.link', {
				id: child,
				target: first,
			}),
		]);

		expect(liveKin('out', child)).toEqual([second]);
	});
});

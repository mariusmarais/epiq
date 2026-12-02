// Links between issues: stored on the issue linked from, read from both ends.
// Every door asks here what a link change writes, or why it may not.

import {AppEvent} from '../board/board-events.model.js';
import {CLOSED_SWIMLANE_ID} from '../board/static-ids.js';
import {isTicketNode, Ticket} from '../model/context.model.js';
import {
	BLOCKED_BY,
	CHILD_OF,
	isLinkKindName,
	LinkDirection,
	linkGroupOrder,
	linkKindOf,
	linkLabel,
	sameLink,
	storedLink,
} from '../model/link-kind.model.js';
import {TicketLink} from '../model/navigation-node.model.js';
import {failed, isFail, Result, succeeded} from '../model/result-types.js';
import {getSafeState, isDeferringDerive} from '../state/state.js';
import {isTicketDone} from './lane-rules.js';
import {nodeRef} from './node-ref.js';
import {boardsEverOnOf} from './ticket-boards.js';

// No state, or one with no nodes yet, still answers: there are no links.
const stateOrNone = () => {
	const state = getSafeState();
	return isFail(state) ? null : state.value;
};

const liveTicket = (id: string): Ticket | undefined => {
	const node = stateOrNone()?.nodes?.[id];
	return node && isTicketNode(node) && !node.isDeleted ? node : undefined;
};

/** The links an issue was given, as stored. */
export const linksFrom = (ticket: Ticket): TicketLink[] =>
	ticket.props?.links ?? [];

type Incoming = Map<string, Array<{source: string; kind?: string}>>;
const incomingCache = new WeakMap<object, Incoming>();

// Links to each issue, cached per state object, as goal membership is.
const incoming = (): Incoming => {
	const state = stateOrNone();
	if (!state) return new Map();
	const batching = isDeferringDerive();
	const cached = batching ? undefined : incomingCache.get(state);
	if (cached) return cached;

	const index: Incoming = new Map();
	for (const node of Object.values(state.nodes ?? {})) {
		if (!isTicketNode(node) || node.isDeleted) continue;
		for (const {target, kind} of linksFrom(node)) {
			const into = index.get(target) ?? [];
			into.push(
				kind === undefined ? {source: node.id} : {source: node.id, kind},
			);
			index.set(target, into);
		}
	}

	if (!batching) incomingCache.set(state, index);
	return index;
};

/** One end's view of a link: the other issue, the kind, and which end this is. */
export type IssueLinkView = {
	other: Ticket;
	kind?: string;
	direction: LinkDirection;
};

const compareViews = (a: IssueLinkView, b: IssueLinkView): number => {
	const [groupA, nameA] = linkGroupOrder(a.kind);
	const [groupB, nameB] = linkGroupOrder(b.kind);
	return (
		groupA - groupB ||
		nameA.localeCompare(nameB) ||
		(a.direction === b.direction ? 0 : a.direction === 'out' ? -1 : 1) ||
		a.other.id.localeCompare(b.other.id)
	);
};

/**
 * An issue's links from both ends, deleted issues left out, in display order.
 * See also is symmetric, so a pair shows it once whichever way it is stored.
 */
export const issueLinks = (ticket: Ticket): IssueLinkView[] => {
	const views: IssueLinkView[] = [];
	const seeAlso = new Set<string>();
	const add = (
		otherId: string,
		kind: string | undefined,
		dir: LinkDirection,
	) => {
		const other = liveTicket(otherId);
		if (!other || other.id === ticket.id) return;
		if (kind === undefined) {
			if (seeAlso.has(other.id)) return;
			seeAlso.add(other.id);
		}
		views.push(
			kind === undefined
				? {other, direction: dir}
				: {other, kind, direction: dir},
		);
	};

	for (const {target, kind} of linksFrom(ticket)) add(target, kind, 'out');
	for (const {source, kind} of incoming().get(ticket.id) ?? []) {
		add(source, kind, 'in');
	}

	return views.sort(compareViews);
};

/** The live issue this one is a child of, if any. */
export const childOfIssue = (ticket: Ticket): Ticket | undefined => {
	const link = linksFrom(ticket).find(held => held.kind === CHILD_OF);
	return link ? liveTicket(link.target) : undefined;
};

/**
 * How many of the live issues linked to this one by a kind that shows
 * progress are done; none when there are none.
 */
export const linkProgress = (
	ticket: Ticket,
): {done: number; total: number} | undefined => {
	const sources = new Set(
		(incoming().get(ticket.id) ?? [])
			.filter(({kind}) => linkKindOf(kind)?.progress)
			.map(({source}) => source),
	);
	const live = [...sources].flatMap(id => liveTicket(id) ?? []);
	if (live.length === 0) return undefined;
	return {done: live.filter(isTicketDone).length, total: live.length};
};

/** Where a list row places an issue in its breakdown: `↑ABC1234 2/3`. */
export const breakdownMark = (ticket: Ticket): string | undefined => {
	const childOf = childOfIssue(ticket);
	const progress = linkProgress(ticket);
	const parts = [
		childOf && `↑${nodeRef(childOf.id)}`,
		progress && `${progress.done}/${progress.total}`,
	].filter(Boolean);
	return parts.length > 0 ? parts.join(' ') : undefined;
};

/** Whether an issue waits on another: any live blocker not yet done. */
export const isIssueBlocked = (ticket: Ticket): boolean =>
	linksFrom(ticket).some(({target, kind}) => {
		if (kind !== BLOCKED_BY) return false;
		const blocker = liveTicket(target);
		return Boolean(blocker && !isTicketDone(blocker));
	});

/** Whether a link of this kind from source to target would close a circle of live links of it. */
export const wouldCloseCycle = (
	kind: string,
	source: string,
	target: string,
): boolean => {
	const seen = new Set<string>();
	const pending = [target];
	while (pending.length > 0) {
		const id = pending.pop()!;
		if (id === source) return true;
		if (seen.has(id)) continue;
		seen.add(id);
		const ticket = liveTicket(id);
		if (!ticket) continue;
		for (const link of linksFrom(ticket)) {
			if (link.kind === kind) pending.push(link.target);
		}
	}
	return false;
};

const refusesCycles = (kind: string | undefined): kind is string => {
	const cycles = linkKindOf(kind)?.cycles;
	return cycles === 'refuse-live' || cycles === 'strict';
};

/** The board an issue reads as on: its own, or once closed the last it stood on. */
export const issueBoardId = (ticket: Ticket): string | undefined => {
	if (ticket.parentNodeId === CLOSED_SWIMLANE_ID) {
		return boardsEverOnOf(ticket).at(-1);
	}
	const lane = ticket.parentNodeId
		? stateOrNone()?.nodes?.[ticket.parentNodeId]
		: undefined;
	return lane?.parentNodeId ?? undefined;
};

export type LinkChange = Pick<
	AppEvent<'add.issue.link' | 'remove.issue.link'>,
	'action' | 'payload'
>;

type LinkRequest = {issueId: string; targetId: string; kind?: string};

// Why a link to this target may not be made, or null when it may.
const targetRefusal = ({
	issueId,
	targetId,
	kind,
}: LinkRequest): string | null => {
	if (targetId === issueId) return 'An issue cannot link to itself';
	if (!liveTicket(targetId)) return 'Linked issue not found';
	if (kind !== undefined && !isLinkKindName(kind)) {
		return `"${kind}" is not a link kind: use lowercase words joined by hyphens`;
	}
	return null;
};

// Why a link between these two may not change, or null when it may.
const refusal = (request: LinkRequest): string | null => {
	const issue = liveTicket(request.issueId);
	if (!issue) return 'Issue not found';
	if (issue.readonly) return 'Issue is readonly';
	return targetRefusal(request);
};

// See also reads the same from either end; every kind, known or not, has a direction.
const isSymmetric = (kind: string | undefined) => kind === undefined;

const stored = (sourceId: string, link: TicketLink): boolean => {
	const source = liveTicket(sourceId);
	return Boolean(
		source && linksFrom(source).some(held => sameLink(held, link)),
	);
};

const change = (
	action: LinkChange['action'],
	id: string,
	link: TicketLink,
): LinkChange => ({action, payload: {id, ...storedLink(link)}});

/**
 * The events that link an issue to a target, none when it already is, or why
 * it may not be. A symmetric link stored either way counts as there.
 */
export const linkAddChanges = (request: LinkRequest): Result<LinkChange[]> => {
	const refused = refusal(request);
	if (refused) return failed(refused);

	const {issueId, targetId, kind} = request;
	const there =
		stored(issueId, {target: targetId, kind}) ||
		(isSymmetric(kind) && stored(targetId, {target: issueId, kind}));
	if (there) return succeeded('No changes made', []);
	if (refusesCycles(kind) && wouldCloseCycle(kind, issueId, targetId)) {
		return failed(
			`${linkLabel(kind, 'out')} ${nodeRef(
				targetId,
			)} would close a cycle: it already leads back to ${nodeRef(issueId)}`,
		);
	}

	// Removed first, so the issue replaced keeps its own history entry. One
	// deleted since takes no event: replay drops it with the add.
	const replaced = linkKindOf(kind)?.exclusive
		? linksFrom(liveTicket(issueId)!).filter(
				held => held.kind === kind && liveTicket(held.target),
		  )
		: [];

	return succeeded('Link', [
		...replaced.map(held => change('remove.issue.link', issueId, held)),
		change('add.issue.link', issueId, {target: targetId, kind}),
	]);
};

/**
 * The events that unlink an issue from a target: a symmetric link whichever
 * way it is stored, a directional one only as named.
 */
export const linkRemoveChanges = (
	request: LinkRequest,
): Result<LinkChange[]> => {
	const refused = refusal(request);
	if (refused) return failed(refused);

	const {issueId, targetId, kind} = request;
	const changes: LinkChange[] = [];
	if (stored(issueId, {target: targetId, kind})) {
		changes.push(
			change('remove.issue.link', issueId, {target: targetId, kind}),
		);
	}
	if (isSymmetric(kind) && stored(targetId, {target: issueId, kind})) {
		const target = liveTicket(targetId)!;
		if (target.readonly) return failed('Linked issue is readonly');
		changes.push(
			change('remove.issue.link', targetId, {target: issueId, kind}),
		);
	}

	if (changes.length === 0 && stored(targetId, {target: issueId, kind})) {
		return failed(
			`${nodeRef(targetId)} holds this link, as ${linkLabel(
				kind,
				'out',
			)} ${nodeRef(issueId)}: remove it from ${nodeRef(targetId)}`,
		);
	}

	return succeeded(changes.length ? 'Unlink' : 'No changes made', changes);
};

/**
 * The links an issue being made may be given, each once, or why one may not:
 * checked before anything is written. `link.target` is never the new issue.
 */
export const newIssueLinks = (links: TicketLink[]): Result<TicketLink[]> => {
	const kept: TicketLink[] = [];
	for (const link of links) {
		const refused = targetRefusal({
			issueId: '',
			targetId: link.target,
			kind: link.kind,
		});
		if (refused) return failed(refused);
		if (kept.some(held => sameLink(held, link))) continue;
		if (
			linkKindOf(link.kind)?.exclusive &&
			kept.some(held => held.kind === link.kind)
		) {
			return failed(`An issue holds one ${linkLabel(link.kind, 'out')} link`);
		}
		kept.push(storedLink(link));
	}
	return succeeded('Links', kept);
};

/** The event that gives an issue a link already checked. */
export const linkAdded = (issueId: string, link: TicketLink): LinkChange =>
	change('add.issue.link', issueId, link);

/** A link event's pair, read the same from either end's history. */
export const linkEventText = ({
	id,
	target,
	kind,
}: {
	id: string;
	target: string;
	kind?: string;
}): string =>
	kind === undefined
		? `${nodeRef(id)} ↔ ${nodeRef(target)}`
		: `${nodeRef(id)} → ${nodeRef(target)} (${linkLabel(kind, 'out')})`;

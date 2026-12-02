// Links between issues: written through the one rule every door asks, and
// projected from both ends.

import {ulid} from '../../lib/event/ulid.js';
import {actorOf} from '../../lib/board/board-events.model.js';
import {materializeAndPersistAll} from '../../lib/board/board-log.js';
import {Ticket} from '../../lib/model/context.model.js';
import {
	failed,
	isFail,
	Result,
	succeeded,
} from '../../lib/model/result-types.js';
import {
	childOfIssue,
	isIssueBlocked,
	linkProgress,
	issueLinks,
	LinkChange,
	linkAddChanges,
	linkRemoveChanges,
} from '../../lib/utils/issue-links.js';
import {isTicketDone} from '../../lib/utils/lane-rules.js';
import {issueBoardId} from '../../lib/utils/ticket-boards.js';
import {IssueLinkRequest} from '../../lib/model/link-kind.model.js';
import {nodeRef} from '../../lib/utils/node-ref.js';
import {sanitizeInlineText} from '../../lib/utils/string.utils.js';
import {nodeRepo} from '../../lib/repository/node-repo.js';
import {ApiIssueLink} from '../api-state.model.js';
import {bootedWithActorAndState, ToolInput} from './boot.js';

/** An issue's links, as every projection of it carries them. */
export const apiIssueLinks = (ticket: Ticket): ApiIssueLink[] =>
	issueLinks(ticket).map(({other, kind, direction}) => {
		const boardId = issueBoardId(other);
		const board = boardId ? nodeRepo.getNode(boardId) : undefined;
		return {
			id: other.id,
			ref: nodeRef(other.id),
			title: sanitizeInlineText(other.title),
			...(kind !== undefined && {kind}),
			direction,
			...(boardId && {boardId}),
			...(board && {board: sanitizeInlineText(board.title)}),
			done: isTicketDone(other),
		};
	});

/** The ref of the issue a ticket is a child of, when it is one. */
export const childOfField = (ticket: Ticket) => {
	const childOf = childOfIssue(ticket);
	return childOf ? {childOf: nodeRef(childOf.id)} : {};
};

/** Whether a ticket waits on a blocker, for every projection of it: absent when not. */
export const blockedFields = (ticket: Ticket): {blocked?: true} =>
	isIssueBlocked(ticket) ? {blocked: true} : {};

/** What a list row carries about its links: its Parent, whether it is blocked. */
export const briefLinkFields = (ticket: Ticket) => ({
	...childOfField(ticket),
	...blockedFields(ticket),
});

/** What a ticket carries about its links beyond the links: its Children's progress too. */
export const linkSummaryFields = (ticket: Ticket) => {
	const progress = linkProgress(ticket);
	return {...briefLinkFields(ticket), ...(progress && {progress})};
};

/** What a ticket carries about its links, for every full projection of it. */
export const linkFields = (ticket: Ticket) => {
	const links = apiIssueLinks(ticket);
	return {...(links.length > 0 && {links}), ...linkSummaryFields(ticket)};
};

type IssueLinkInput = ToolInput & IssueLinkRequest;

const writeLinkChanges = async (
	input: IssueLinkInput,
	changesOf: (request: IssueLinkRequest) => Result<LinkChange[]>,
	done: string,
) => {
	const ready = await bootedWithActorAndState(input.repoRoot);
	if (isFail(ready)) return ready;

	const changes = changesOf(input);
	if (isFail(changes)) return changes;

	const saved = {
		id: input.issueId,
		ref: nodeRef(input.issueId),
		targetId: input.targetId,
		targetRef: nodeRef(input.targetId),
		...(input.kind !== undefined && {kind: input.kind}),
	};
	if (changes.value.length === 0) return succeeded('No changes made', saved);

	const actor = actorOf(ready.value.actor);
	const results = materializeAndPersistAll(
		changes.value.map(change => ({id: ulid(), ...actor, ...change})),
		ready.value.boot.stateBranchRoot,
	);
	if (isFail(results)) return failed(results.message);

	return succeeded(done, saved);
};

/** Links an issue to another; no kind is See also. */
export const addIssueLink = (input: IssueLinkInput) =>
	writeLinkChanges(input, linkAddChanges, 'Linked issues');

/** Unlinks an issue from another, from either end for See also. */
export const removeIssueLink = (input: IssueLinkInput) =>
	writeLinkChanges(input, linkRemoveChanges, 'Unlinked issues');

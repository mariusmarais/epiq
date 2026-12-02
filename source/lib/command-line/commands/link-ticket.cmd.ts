import {ulid} from '../../event/ulid.js';
import {
	materializeAndPersistAll,
	resolveActorId,
} from '../../board/board-log.js';
import {actorOf} from '../../event/event.model.js';
import {isTicketNode, Ticket} from '../../model/context.model.js';
import {
	LinkKindChoice,
	linkKindChoices,
	linkLabel,
} from '../../model/link-kind.model.js';
import {failed, isFail, Result, succeeded} from '../../model/result-types.js';
import {getCmdState} from '../../state/cmd.state.js';
import {getState, nodeIdsWithRef, nodesOf} from '../../state/state.js';
import {getPersistRoot} from '../../storage/paths.js';
import {
	IssueLinkView,
	issueLinks,
	LinkChange,
	linkAddChanges,
	linkRemoveChanges,
} from '../../utils/issue-links.js';
import {nodeRef, normalizeRef} from '../../utils/node-ref.js';

// A label as one word the command line takes: "See also" is `see-also`.
const wordOf = (label: string): string =>
	label
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

/** What `:link REF` offers after the ref, in display order. */
export const linkChoiceWords = (): Array<LinkKindChoice & {word: string}> =>
	linkKindChoices().map(choice => ({...choice, word: wordOf(choice.label)}));

/** The word `:unlink REF` takes for one of an issue's links. */
export const linkViewWord = (view: IssueLinkView): string =>
	wordOf(linkLabel(view.kind, view.direction));

const scopedTicket = (): Ticket | undefined => {
	const {breadCrumb = [], selectedNode} = getState();
	return [...breadCrumb, selectedNode].find(
		(node): node is Ticket => node != null && isTicketNode(node),
	);
};

/** The links of the issue in scope, which `:unlink` offers. */
export const scopedLinks = (): IssueLinkView[] => {
	const ticket = scopedTicket();
	return ticket ? issueLinks(ticket) : [];
};

/**
 * Issues the one in scope may link to whose ref starts with, or title holds,
 * what was typed, best first.
 */
export const linkableIssues = (typed: string, limit = 8): Ticket[] => {
	const self = scopedTicket();
	const query = typed.trim().toLowerCase();
	const ref = normalizeRef(typed);
	const live = nodesOf('TICKET').filter(
		ticket => !ticket.isDeleted && ticket.id !== self?.id,
	);
	if (!query) return live.slice(-limit).reverse();

	const byRef = live.filter(
		ticket => ref && nodeRef(ticket.id).startsWith(ref),
	);
	const byTitle = live.filter(
		ticket =>
			!byRef.includes(ticket) && ticket.title.toLowerCase().includes(query),
	);
	return [...byRef, ...byTitle].slice(0, limit);
};

/** `:link`'s and `:unlink`'s words: the other issue's ref, then a kind. */
export const linkArgs = (
	{
		modifier,
		inputString,
	}: {
		modifier: string;
		inputString: string;
	} = getCmdState().commandMeta,
): {ref: string; word: string} => {
	const [ref = '', word = ''] = `${modifier} ${inputString}`
		.trim()
		.split(/\s+/);
	return {ref, word};
};

const issueByRef = (ref: string): Ticket | undefined => {
	const wanted = normalizeRef(ref);
	const {nodes} = getState();
	return nodeIdsWithRef(wanted)
		.map(id => nodes[id])
		.find(
			(node): node is Ticket =>
				node !== undefined && isTicketNode(node) && !node.isDeleted,
		);
};

const write = async (changes: LinkChange[]) => {
	const userRes = resolveActorId();
	if (isFail(userRes)) return failed('Unable to resolve user ID');

	const persistRootResult = await getPersistRoot();
	if (isFail(persistRootResult)) return persistRootResult;

	return materializeAndPersistAll(
		changes.map(change => ({id: ulid(), ...change, ...actorOf(userRes.value)})),
		persistRootResult.value,
	);
};

const inScope = (): Result<Ticket> => {
	const ticket = scopedTicket();
	return ticket ? succeeded('Found issue', ticket) : failed('Select an issue');
};

/** `:link REF [kind]` links the issue in scope to another; no kind is See also. */
export const linkTicketCommand = async () => {
	const ticket = inScope();
	if (isFail(ticket)) return ticket;

	const {ref, word} = linkArgs();
	const other = issueByRef(ref);
	if (!other) return failed(`No issue ${ref}`);

	const choice = word
		? linkChoiceWords().find(offered => offered.word === word)
		: linkChoiceWords().find(offered => offered.kind === undefined);
	if (!choice) return failed(`No link kind "${word}"`);

	const [from, to] =
		choice.direction === 'out'
			? [ticket.value.id, other.id]
			: [other.id, ticket.value.id];
	const changes = linkAddChanges({
		issueId: from,
		targetId: to,
		kind: choice.kind,
	});
	if (isFail(changes)) return changes;
	if (changes.value.length === 0) return failed('Already linked');

	return write(changes.value);
};

/** `:unlink REF [kind]` removes the links between the issue in scope and another. */
export const unlinkTicketCommand = async () => {
	const ticket = inScope();
	if (isFail(ticket)) return ticket;

	const {ref, word} = linkArgs();
	const wanted = normalizeRef(ref);
	const views = scopedLinks().filter(
		view =>
			nodeRef(view.other.id) === wanted &&
			(!word || linkViewWord(view) === word),
	);
	if (views.length === 0) return failed(`Not linked to ${ref}`);

	const changes: LinkChange[] = [];
	for (const view of views) {
		const [from, to] =
			view.direction === 'out'
				? [ticket.value.id, view.other.id]
				: [view.other.id, ticket.value.id];
		const removal = linkRemoveChanges({
			issueId: from,
			targetId: to,
			kind: view.kind,
		});
		if (isFail(removal)) return removal;
		changes.push(...removal.value);
	}

	return write(changes);
};

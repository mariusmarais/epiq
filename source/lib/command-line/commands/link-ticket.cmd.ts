import {ulid} from '../../event/ulid.js';
import {
	materializeAndPersistAll,
	resolveActorId,
} from '../../board/board-log.js';
import {actorOf} from '../../event/event.model.js';
import {isTicketNode, Ticket} from '../../model/context.model.js';
import {failed, isFail, Result, succeeded} from '../../model/result-types.js';
import {getCmdState} from '../../state/cmd.state.js';
import {getState, nodeIdsWithRef} from '../../state/state.js';
import {getPersistRoot} from '../../storage/paths.js';
import {
	LinkChange,
	linkAddChanges,
	linkRemoveChanges,
} from '../../utils/issue-links.js';
import {
	linkArgs,
	linkChoiceWords,
	linkViewWord,
	scopedLinks,
	scopedTicket,
} from '../link-picker.js';
import {nodeRef, normalizeRef} from '../../utils/node-ref.js';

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

	const {ref, word} = linkArgs(getCmdState().commandMeta);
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

	const {ref, word} = linkArgs(getCmdState().commandMeta);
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

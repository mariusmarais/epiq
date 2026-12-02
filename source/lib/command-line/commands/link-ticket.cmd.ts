import {ulid} from '../../event/ulid.js';
import {
	materializeAndPersistAll,
	resolveActorId,
} from '../../board/board-log.js';
import {actorOf} from '../../board/board-events.model.js';
import {linkEnds} from '../../model/link-kind.model.js';
import {Ticket} from '../../model/context.model.js';
import {failed, isFail, Result, succeeded} from '../../model/result-types.js';
import {getCmdState} from '../../state/cmd.state.js';
import {getPersistRoot} from '../../storage/paths.js';
import {
	LinkChange,
	linkAddChanges,
	linkRemoveChanges,
} from '../../utils/issue-links.js';
import {
	linkArgs,
	linkChoiceWords,
	linkKindWords,
	linksMatching,
	linkTarget,
	linkViewWord,
	scopedTicket,
	unlinkKindWords,
} from '../link-picker.js';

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

/** `:link REF|TITLE [kind]` links the issue in scope to another; no kind is See also. */
export const linkTicketCommand = async () => {
	const ticket = inScope();
	if (isFail(ticket)) return ticket;

	const {query, word} = linkArgs(getCmdState().commandMeta, linkKindWords());
	const other = linkTarget(query);
	if (!other) return failed(`No one issue matches "${query}"`);

	const choice = word
		? linkChoiceWords().find(offered => offered.word === word)
		: linkChoiceWords().find(offered => offered.kind === undefined);
	if (!choice) return failed(`No link kind "${word}"`);

	const changes = linkAddChanges({
		...linkEnds(choice.direction, ticket.value.id, other.id),
		kind: choice.kind,
	});
	if (isFail(changes)) return changes;
	if (changes.value.length === 0) return failed('Already linked');

	return write(changes.value);
};

/** `:unlink REF|TITLE [kind]` removes the links between the issue in scope and another. */
export const unlinkTicketCommand = async () => {
	const ticket = inScope();
	if (isFail(ticket)) return ticket;

	const {query, word} = linkArgs(getCmdState().commandMeta, unlinkKindWords());
	const views = linksMatching(query).filter(
		view => !word || linkViewWord(view) === word,
	);
	if (views.length === 0) return failed(`Not linked to "${query}"`);

	const changes: LinkChange[] = [];
	for (const view of views) {
		const removal = linkRemoveChanges({
			...linkEnds(view.direction, ticket.value.id, view.other.id),
			kind: view.kind,
		});
		if (isFail(removal)) return removal;
		changes.push(...removal.value);
	}

	return write(changes);
};

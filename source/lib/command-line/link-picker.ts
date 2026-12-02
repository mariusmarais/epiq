// What `:link` and `:unlink` offer: the issues to pick and the kinds, as
// words the command line takes.

import {isTicketNode, Ticket} from '../model/context.model.js';
import {
	LinkKindChoice,
	linkKindChoices,
	linkLabel,
} from '../model/link-kind.model.js';
import {getState, nodesOf} from '../state/state.js';
import {IssueLinkView, issueLinks} from '../utils/issue-links.js';
import {nodeRef, normalizeRef} from '../utils/node-ref.js';

// A label as one word the command line takes: "See also" is `see-also`.
const wordOf = (label: string): string =>
	label
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

/** What `:link REF` offers after the ref, in display order. */
export const linkChoiceWords = (): Array<LinkKindChoice & {word: string}> =>
	linkKindChoices().map(choice => ({...choice, word: wordOf(choice.label)}));

/** The word `:unlink REF` takes for one of an issue's links: `:link`'s, when it offers one. */
export const linkViewWord = (view: IssueLinkView): string =>
	linkChoiceWords().find(
		choice => choice.kind === view.kind && choice.direction === view.direction,
	)?.word ?? wordOf(linkLabel(view.kind, view.direction));

export const scopedTicket = (): Ticket | undefined => {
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
export const linkArgs = ({
	modifier,
	inputString,
}: {
	modifier: string;
	inputString: string;
}): {ref: string; word: string} => {
	const [ref = '', word = ''] = `${modifier} ${inputString}`
		.trim()
		.split(/\s+/);
	return {ref, word};
};

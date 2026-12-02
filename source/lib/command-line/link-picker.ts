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

/** The kind words `:link` takes. */
export const linkKindWords = (): string[] =>
	linkChoiceWords().map(choice => choice.word);

/** The kind words `:unlink` takes: its links' own, and `:link`'s. */
export const unlinkKindWords = (): string[] => [
	...new Set([...scopedLinks().map(linkViewWord), ...linkKindWords()]),
];

/**
 * `:link`'s and `:unlink`'s words: the other issue's ref or title, then a
 * kind, read as one only when the last word names one.
 */
export const linkArgs = (
	{modifier, inputString}: {modifier: string; inputString: string},
	kindWords: string[],
): {query: string; word: string} => {
	const words = `${modifier} ${inputString}`.trim().split(/\s+/);
	const last = words.at(-1) ?? '';
	const word = words.length > 1 && kindWords.includes(last) ? last : '';
	return {query: (word ? words.slice(0, -1) : words).join(' '), word};
};

/** The issue `:link` means: the one whose ref was typed, else the only match. */
export const linkTarget = (query: string): Ticket | undefined => {
	const ref = normalizeRef(query);
	const matches = linkableIssues(query, Infinity);
	return (
		matches.find(ticket => nodeRef(ticket.id) === ref) ??
		(matches.length === 1 ? matches[0] : undefined)
	);
};

/** The links `:unlink` means: to the issue whose ref was typed, else the only one matched. */
export const linksMatching = (query: string): IssueLinkView[] => {
	const ref = normalizeRef(query);
	const title = query.trim().toLowerCase();
	const links = scopedLinks();
	const exact = links.filter(view => nodeRef(view.other.id) === ref);
	if (exact.length > 0 || !title) return exact;

	const matched = links.filter(
		view =>
			nodeRef(view.other.id).startsWith(ref) ||
			view.other.title.toLowerCase().includes(title),
	);
	const others = new Set(matched.map(view => view.other.id));
	return others.size === 1 ? matched : [];
};

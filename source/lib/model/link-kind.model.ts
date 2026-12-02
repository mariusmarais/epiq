// The kinds a link between issues can carry, as plain data the browser reads too.
// No kind is See also; one this build does not know shows by its raw name.

export type LinkKind = {
	/** What the issue linked from shows. */
	forward: string;
	/** What the issue linked to shows. */
	inverse: string;
	/** Where its links stand in a Links section, lowest first, ahead of See also. */
	order: number;
	/** What a picker offers for the linked-to end, when not `inverse`. */
	inverseChoice?: string;
	/** Whether its links may run in a circle: `refuse-live` refuses one when written,
	 * `strict` on replay too. Absent is allowed. */
	cycles?: 'allowed' | 'refuse-live' | 'strict';
	/** An issue holds one link of the kind: a later one replaces it. */
	exclusive?: boolean;
	/** The linked-to issue shows how many of its linkers are done. */
	progress?: boolean;
};

export const BLOCKED_BY = 'blocked-by';

export const CHILD_OF = 'child-of';

/** What marks an issue blocked, on a card or a row. */
export const BLOCKED_MARK = '⊘';

export const LINK_KINDS: Readonly<Record<string, LinkKind>> = {
	[BLOCKED_BY]: {
		forward: 'Blocked by',
		inverse: 'Blocks',
		order: 10,
		cycles: 'refuse-live',
	},
	[CHILD_OF]: {
		forward: 'Parent',
		inverse: 'Children',
		inverseChoice: 'Child',
		order: 20,
		cycles: 'strict',
		exclusive: true,
		progress: true,
	},
};

export const SEE_ALSO = 'See also';

export const MAX_LINK_KIND_LENGTH = 40;

/** Whether a kind may be written: kebab-case, bounded, not listed. */
export const isLinkKindName = (kind: string): boolean =>
	kind.length <= MAX_LINK_KIND_LENGTH &&
	/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kind);

export const linkKindOf = (kind: string | undefined): LinkKind | undefined =>
	kind && Object.hasOwn(LINK_KINDS, kind) ? LINK_KINDS[kind] : undefined;

export type LinkDirection = 'out' | 'in';

/** What a link reads as from one of its ends. */
export const linkLabel = (
	kind: string | undefined,
	direction: LinkDirection,
): string => {
	if (!kind) return SEE_ALSO;
	const known = linkKindOf(kind);
	if (known) return direction === 'out' ? known.forward : known.inverse;
	return direction === 'out' ? kind : `← ${kind}`;
};

// Known kinds by their order, then See also, then unknown kinds by name.
const groupRank = (kind: string | undefined): [number, number, string] => {
	if (!kind) return [1, 0, ''];
	const known = linkKindOf(kind);
	return known ? [0, known.order, ''] : [2, 0, kind];
};

/** Which of two kinds' groups stands first in a Links section. */
export const compareLinkKinds = (
	a: string | undefined,
	b: string | undefined,
): number => {
	const [groupA, orderA, nameA] = groupRank(a);
	const [groupB, orderB, nameB] = groupRank(b);
	return groupA - groupB || orderA - orderB || nameA.localeCompare(nameB);
};

/** A choice a picker offers: the kind and which end the picked issue is on. */
export type LinkKindChoice = {
	kind?: string;
	direction: LinkDirection;
	label: string;
};

/** What a link picker offers, in display order. */
export const linkKindChoices = (): LinkKindChoice[] => [
	...Object.entries(LINK_KINDS)
		.sort(([, a], [, b]) => a.order - b.order)
		.flatMap(([kind, declared]) => [
			{kind, direction: 'out' as const, label: declared.forward},
			{
				kind,
				direction: 'in' as const,
				label: declared.inverseChoice ?? declared.inverse,
			},
		]),
	{direction: 'out', label: SEE_ALSO},
];

/** A link as an issue holds it: what it links to, and how. */
export type TicketLink = {target: string; kind?: string};

/** A link asked for between two issues, by id; no kind is See also. */
export type IssueLinkRequest = {
	issueId: string;
	targetId: string;
	kind?: string;
};

/** A link asked for on an issue being made. */
export type NewIssueLinkRequest = Omit<IssueLinkRequest, 'issueId'>;

/** The issue a link is stored on and the one it names, from one end's view of it. */
export const linkEnds = (
	direction: LinkDirection,
	self: string,
	other: string,
): Pick<IssueLinkRequest, 'issueId' | 'targetId'> =>
	direction === 'out'
		? {issueId: self, targetId: other}
		: {issueId: other, targetId: self};

/** Whether two links are one: the same target and kind. */
export const sameLink = (a: TicketLink, b: TicketLink): boolean =>
	a.target === b.target && (a.kind ?? '') === (b.kind ?? '');

/** A link as stored: no kind is left out, never kept as undefined. */
export const storedLink = ({target, kind}: TicketLink): TicketLink =>
	kind === undefined ? {target} : {target, kind};

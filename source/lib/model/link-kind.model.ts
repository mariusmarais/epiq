// The kinds a link between issues can carry. Plain data, so the browser reads
// the same names the log is written with. No kind is See also; a kind this
// build does not know is kept and shown by its raw name.

export type LinkKind = {
	/** What the issue linked from shows. */
	forward: string;
	/** What the issue linked to shows. */
	inverse: string;
	/** Where its links stand in a Links section, lowest first, ahead of See also. */
	order: number;
	/** What a picker offers for the linked-to end, when not `inverse`. */
	inverseChoice?: string;
	/**
	 * Whether a link may close a loop of its kind: `refuse-live` refuses it
	 * when written, `strict` also skips it on replay. Absent is allowed.
	 */
	cycles?: 'allowed' | 'refuse-live' | 'strict';
	/** An issue holds one link of the kind: a later one replaces it. */
	exclusive?: boolean;
	/** The linked-to issue shows how many of its linkers are done. */
	progress?: boolean;
};

export const CHILD_OF = 'child-of';

export const LINK_KINDS: Readonly<Record<string, LinkKind>> = {
	[CHILD_OF]: {
		forward: 'Parent',
		inverse: 'Children',
		inverseChoice: 'Child',
		order: 1,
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

/**
 * Where a link's group stands: known kinds by their order, then See also, then
 * unknown kinds by name.
 */
export const linkGroupOrder = (kind: string | undefined): [number, string] => {
	if (!kind) return [1, ''];
	const known = linkKindOf(kind);
	return known ? [0, String(known.order).padStart(6, '0')] : [2, kind];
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

type Link = {target: string; kind?: string};

/** Whether two links are one: the same target and kind. */
export const sameLink = (a: Link, b: Link): boolean =>
	a.target === b.target && (a.kind ?? '') === (b.kind ?? '');

/** A link as stored: no kind is left out, never kept as undefined. */
export const storedLink = ({target, kind}: Link): Link =>
	kind === undefined ? {target} : {target, kind};

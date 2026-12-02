// The ticket panel's Links: the issues this one is linked with, from either
// end, grouped by what the link reads as. Edited from the palette.

import {linkGroupOrder, linkLabel} from '../../../lib/model/link-kind.model.js';
import {GUI_THEME, TEXT} from '../lib/gui-theme';
import {Button} from './Button';
import {GuiIssue, GuiIssueLink} from '../lib/gui-state.model';
import {Empty} from './FormPrimitives';
import {TicketRefLink, useTicketRefLinks} from './MarkdownContent';
import {Section} from './Section';

type LinkGroup = {label: string; links: GuiIssueLink[]};

// The server sends them in display order; grouped here by label, keeping it.
const groupLinks = (links: GuiIssueLink[]): LinkGroup[] => {
	const groups: LinkGroup[] = [];
	const ordered = [...links].sort((a, b) => {
		const [groupA, nameA] = linkGroupOrder(a.kind);
		const [groupB, nameB] = linkGroupOrder(b.kind);
		return groupA - groupB || nameA.localeCompare(nameB);
	});
	for (const link of ordered) {
		const label = linkLabel(link.kind, link.direction);
		const group = groups.find(held => held.label === label);
		if (group) group.links.push(link);
		else groups.push({label, links: [link]});
	}
	return groups;
};

const LinkRow = ({link, boardId}: {link: GuiIssueLink; boardId?: string}) => {
	const refLinks = useTicketRefLinks();
	const elsewhere = link.board && link.boardId !== boardId;

	return (
		<div
			data-testid="link-row"
			data-link-ref={link.ref}
			data-link-done={link.done ? 'true' : 'false'}
			style={{
				display: 'flex',
				alignItems: 'baseline',
				gap: 8,
				fontSize: TEXT.ui,
				minWidth: 0,
			}}
		>
			<span style={{flexShrink: 0, fontFamily: 'monospace'}}>
				{refLinks?.isKnownRef(link.ref) ? (
					<TicketRefLink refValue={link.ref} onOpen={refLinks.onOpen}>
						{link.ref}
					</TicketRefLink>
				) : (
					<span style={{color: GUI_THEME.dim}}>{link.ref}</span>
				)}
			</span>
			<span
				style={{
					flex: 1,
					minWidth: 0,
					overflow: 'hidden',
					textOverflow: 'ellipsis',
					whiteSpace: 'nowrap',
					color: link.done ? GUI_THEME.dim : GUI_THEME.primary,
					textDecoration: link.done ? 'line-through' : 'none',
				}}
			>
				{link.title}
			</span>
			{elsewhere && (
				<span
					data-testid="link-board"
					style={{flexShrink: 0, color: GUI_THEME.dim, fontSize: TEXT.label}}
				>
					{link.board}
				</span>
			)}
			{link.done && (
				<span
					style={{flexShrink: 0, color: GUI_THEME.dim, fontSize: TEXT.label}}
				>
					Done
				</span>
			)}
		</div>
	);
};

export const LinkSection = ({
	issue,
	boardId,
	onAddChild,
}: {
	issue: GuiIssue;
	// The board on screen, whose name a link to it leaves out.
	boardId?: string;
	// Without it, or on an issue that cannot take one, no Add child.
	onAddChild?: (issue: GuiIssue) => void;
}) => {
	const groups = groupLinks(issue.links ?? []);
	const canAddChild = onAddChild && !issue.readonly && !issue.isClosed;

	return (
		<Section title="Links">
			<div data-testid="links-section">
				{issue.progress && (
					<span
						data-testid="links-progress"
						style={{color: GUI_THEME.dim, fontSize: TEXT.label}}
					>
						{issue.progress.done}/{issue.progress.total} children done
					</span>
				)}
				{groups.length === 0 ? (
					<Empty testId="links-empty">No links</Empty>
				) : (
					groups.map(group => (
						<div
							key={group.label}
							data-testid="link-group"
							data-link-label={group.label}
							style={{
								display: 'flex',
								flexDirection: 'column',
								gap: 4,
								marginTop: 8,
							}}
						>
							<span style={{color: GUI_THEME.dim, fontSize: TEXT.label}}>
								{group.label}
							</span>
							{group.links.map(link => (
								<LinkRow
									key={`${link.kind ?? ''}:${link.direction}:${link.id}`}
									link={link}
									boardId={boardId}
								/>
							))}
						</div>
					))
				)}
				{canAddChild && (
					<Button
						variant="ghost"
						testId="link-add-child"
						style={{marginTop: 8}}
						onClick={() => onAddChild(issue)}
					>
						Add child
					</Button>
				)}
			</div>
		</Section>
	);
};

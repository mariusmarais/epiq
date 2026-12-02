import {Box, Text} from 'ink';
import React from 'react';
import {Ticket} from '../model/context.model.js';
import {linkLabel} from '../model/link-kind.model.js';
import {nodeRepo} from '../repository/node-repo.js';
import {IssueLinkView} from '../utils/issue-links.js';
import {issueBoardId} from '../utils/ticket-boards.js';
import {isTicketDone} from '../utils/lane-rules.js';
import {nodeRef} from '../utils/node-ref.js';
import {sanitizeInlineText} from '../utils/string.utils.js';
import {theme} from '../theme/themes.js';

type Props = {ticket: Ticket; links: IssueLinkView[]};

/** An issue's links, one per line, each group labelled once. */
export const LinkListUI: React.FC<Props> = ({ticket, links}) => {
	const ownBoard = issueBoardId(ticket);

	return (
		<Box flexDirection="column">
			{links.map((link, index) => {
				const label = linkLabel(link.kind, link.direction);
				const previous = links[index - 1];
				const firstOfGroup =
					!previous || linkLabel(previous.kind, previous.direction) !== label;
				const done = isTicketDone(link.other);
				const boardId = issueBoardId(link.other);
				const board =
					boardId && boardId !== ownBoard
						? nodeRepo.getNode(boardId)?.title
						: undefined;

				return (
					<Box key={`${label}-${link.other.id}`}>
						<Box minWidth={12}>
							<Text color={theme.secondary2}>{firstOfGroup ? label : ''}</Text>
						</Box>
						<Text color={done ? theme.green : theme.accent}>
							{nodeRef(link.other.id)}
						</Text>
						<Text color={done ? theme.secondary2 : theme.primary}>
							{` ${sanitizeInlineText(link.other.title)}`}
						</Text>
						{done ? <Text color={theme.green}> ✓</Text> : null}
						{board ? (
							<Text color={theme.secondary2}>
								{` · ${sanitizeInlineText(board)}`}
							</Text>
						) : null}
					</Box>
				);
			})}
		</Box>
	);
};

import { inspectTranscriptMessage } from '../../../../shared/messageInspection';
import { PromptSections } from '../../PromptSections';
import React from 'react';
import type { Theme } from '../../../types';
import type { SessionMessage } from '../../../hooks/agent/useSessionViewer';
import { ToolCallCard } from '../../ToolCallCard';
import { formatRelativeTime } from '../../../utils/formatters';

interface SessionMessageBubbleProps {
	message: SessionMessage;
	index: number;
	theme: Theme;
}

export const SessionMessageBubble = React.memo(function SessionMessageBubble({
	message,
	index,
	theme,
}: SessionMessageBubbleProps) {
	const isUser = message.type === 'user' || message.role === 'user';
	const view: SessionMessage = message.inspection ? message : inspectTranscriptMessage(message);
	const isToolCall = message.toolUse && message.toolUse.length > 0;

	return (
		<div key={message.uuid || index} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
			{isToolCall ? (
				<div className="max-w-[85%]">
					<ToolCallCard
						theme={theme}
						toolUse={message.toolUse}
						timestamp={formatRelativeTime(message.timestamp)}
						defaultExpanded={false}
					/>
				</div>
			) : (
				<div
					className="min-w-0 max-w-[95%] sm:max-w-[75%] [overflow-wrap:anywhere] rounded-lg px-4 py-3 text-sm"
					style={{
						backgroundColor: isUser ? theme.colors.accent : theme.colors.bgActivity,
						color: isUser ? (theme.mode === 'light' ? '#fff' : '#000') : theme.colors.textMain,
					}}
				>
					<div className="whitespace-pre-wrap break-words [&_pre]:overflow-x-auto [&_li]:ml-4 [&_ul]:list-disc [&_ol]:list-decimal [&_h1]:font-bold [&_h2]:font-bold [&_p+p]:mt-2">
						{view.content || '[No content]'}
					</div>
					<PromptSections inspection={view.inspection} />
					<div
						className="text-2xs mt-2 opacity-60"
						style={{
							color: isUser ? (theme.mode === 'light' ? '#fff' : '#000') : theme.colors.textDim,
						}}
					>
						{formatRelativeTime(message.timestamp)}
					</div>
				</div>
			)}
		</div>
	);
});

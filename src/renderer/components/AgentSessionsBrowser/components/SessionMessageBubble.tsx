import { inspectTranscriptMessage } from '../../../../shared/messageInspection';
import ReactMarkdown from 'react-markdown';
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
						{isUser && view.content ? (
							<ReactMarkdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed>
								{view.content}
							</ReactMarkdown>
						) : (
							view.content || '[No content]'
						)}
					</div>
					{view.inspection && (
						<details className="mt-2 text-xs">
							<summary className="cursor-pointer py-1">Transcrição · origem e contexto</summary>
							<p>{view.inspection.origin}</p>
							<p>
								{view.inspection.embedded
									? 'Contexto de sistema incorporado e oculto.'
									: 'Sem envelope de sistema identificado.'}
							</p>
							{view.inspection.mixed && (
								<p>Não foi possível separar o pedido do contexto automático.</p>
							)}
							<p>Registro do provedor. Pode conter cortes e ocultações.</p>
						</details>
					)}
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

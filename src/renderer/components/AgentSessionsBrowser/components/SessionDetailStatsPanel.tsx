import { getContextColor } from '../../../utils/theme';
import React from 'react';
import {
	DollarSign,
	Timer,
	Zap,
	MessageSquare,
	ArrowDownToLine,
	ArrowUpFromLine,
	Database,
	Hash,
	HardDrive,
} from 'lucide-react';
import { getSessionTokenBreakdown } from '../utils/buildUsageStats';
import type { Theme } from '../../../types';
import type { AgentSession } from '../../../hooks/agent/useSessionViewer';
import { formatNumber, formatSize } from '../../../utils/formatters';
import { formatDurationHuman, DURATION_MS } from '../../../../shared/duration';

interface SessionDetailStatsPanelProps {
	viewingSession: AgentSession;
	agentId?: string;
	theme: Theme;
}

/** Agent sessions report duration in seconds; every shared formatter takes ms. */
function formatSessionDuration(seconds: number): string {
	return formatDurationHuman(seconds * DURATION_MS.second);
}

export const SessionDetailStatsPanel = React.memo(function SessionDetailStatsPanel({
	viewingSession,
	agentId = 'claude-code',
	theme,
}: SessionDetailStatsPanelProps) {
	const tokens = getSessionTokenBreakdown(viewingSession, agentId);
	const totalTokens =
		tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheCreationTokens;
	const context = viewingSession.lastContext;
	const percent = context?.window ? (context.tokens / context.window) * 100 : undefined;

	return (
		<div
			className="px-6 py-4 border-b shrink-0"
			style={{
				borderColor: theme.colors.border,
				backgroundColor: theme.colors.bgActivity + '30',
			}}
		>
			<div className="grid grid-cols-2 md:grid-cols-4 gap-4">
				<div className="flex flex-col">
					<div className="flex items-center gap-2 mb-1">
						<DollarSign className="w-4 h-4" style={{ color: theme.colors.success }} />
						<span
							className="text-xs font-medium uppercase tracking-wider"
							style={{ color: theme.colors.textDim }}
						>
							{viewingSession.costUsd !== undefined && viewingSession.costPartial
								? 'Partial estimate'
								: viewingSession.costEstimated
									? 'Estimated cost'
									: 'Cost'}
						</span>
					</div>
					<span className="text-lg font-mono font-semibold" style={{ color: theme.colors.success }}>
						{viewingSession.costUsd === undefined
							? 'Unavailable'
							: `$${viewingSession.costUsd.toFixed(2)}`}
					</span>
				</div>

				<div className="flex flex-col">
					<div className="flex items-center gap-2 mb-1">
						<Timer className="w-4 h-4" style={{ color: theme.colors.warning }} />
						<span
							className="text-xs font-medium uppercase tracking-wider"
							style={{ color: theme.colors.textDim }}
						>
							Elapsed time
						</span>
					</div>
					<span
						className="text-lg font-mono font-semibold"
						style={{ color: theme.colors.textMain }}
					>
						{formatSessionDuration(viewingSession.durationSeconds)}
					</span>
				</div>

				<div className="flex flex-col">
					<div className="flex items-center gap-2 mb-1">
						<Zap className="w-4 h-4" style={{ color: theme.colors.accent }} />
						<span
							className="text-xs font-medium uppercase tracking-wider"
							style={{ color: theme.colors.textDim }}
						>
							Total Tokens
						</span>
					</div>
					<div className="flex items-baseline gap-2">
						<span
							className="text-lg font-mono font-semibold"
							style={{ color: theme.colors.textMain }}
						>
							{formatNumber(totalTokens)}
						</span>
					</div>
				</div>

				<div className="flex flex-col">
					<div className="flex items-center gap-2 mb-1">
						<MessageSquare className="w-4 h-4" style={{ color: theme.colors.textDim }} />
						<span
							className="text-xs font-medium uppercase tracking-wider"
							style={{ color: theme.colors.textDim }}
						>
							Messages
						</span>
					</div>
					<span
						className="text-lg font-mono font-semibold"
						style={{ color: theme.colors.textMain }}
					>
						{viewingSession.messageCount}
					</span>
				</div>
			</div>

			<div
				className="mt-4 pt-3 border-t flex flex-wrap gap-x-6 gap-y-2"
				style={{ borderColor: theme.colors.border + '50' }}
			>
				<div className="flex items-center gap-2">
					<ArrowDownToLine className="w-3 h-3" style={{ color: theme.colors.textDim }} />
					<span className="text-xs" style={{ color: theme.colors.textDim }}>
						Uncached input:{' '}
						<span className="font-mono font-medium" style={{ color: theme.colors.textMain }}>
							{formatNumber(tokens.inputTokens)}
						</span>
					</span>
				</div>
				<div className="flex items-center gap-2">
					<ArrowUpFromLine className="w-3 h-3" style={{ color: theme.colors.textDim }} />
					<span className="text-xs" style={{ color: theme.colors.textDim }}>
						Output:{' '}
						<span className="font-mono font-medium" style={{ color: theme.colors.textMain }}>
							{formatNumber(viewingSession.outputTokens)}
						</span>
					</span>
				</div>
				{context && (
					<span title="Context from the last measured call" style={{ color: theme.colors.textDim }}>
						Last context: {formatNumber(context.tokens)}
						{context.window && percent !== undefined ? (
							<>
								{` / ${formatNumber(context.window)} (`}
								<span style={{ color: getContextColor(percent, theme, 70, 90) }}>
									{percent.toFixed(1)}%
								</span>
								)
							</>
						) : (
							' tokens (limit unavailable)'
						)}
					</span>
				)}
				{!!viewingSession.toolCallCount && (
					<span style={{ color: theme.colors.textDim }}>
						Tool calls: {viewingSession.toolCallCount}
					</span>
				)}

				{viewingSession.cacheReadTokens > 0 && (
					<div className="flex items-center gap-2">
						<Database className="w-3 h-3" style={{ color: theme.colors.success }} />
						<span className="text-xs" style={{ color: theme.colors.textDim }}>
							Cache Read:{' '}
							<span className="font-mono font-medium" style={{ color: theme.colors.success }}>
								{formatNumber(viewingSession.cacheReadTokens)}
							</span>
						</span>
					</div>
				)}
				{viewingSession.cacheCreationTokens > 0 && (
					<div className="flex items-center gap-2">
						<Hash className="w-3 h-3" style={{ color: theme.colors.warning }} />
						<span className="text-xs" style={{ color: theme.colors.textDim }}>
							Cache Write:{' '}
							<span className="font-mono font-medium" style={{ color: theme.colors.warning }}>
								{formatNumber(viewingSession.cacheCreationTokens)}
							</span>
						</span>
					</div>
				)}
				<div className="flex items-center gap-2">
					<HardDrive className="w-3 h-3" style={{ color: theme.colors.textDim }} />
					<span className="text-xs" style={{ color: theme.colors.textDim }}>
						Size:{' '}
						<span className="font-mono font-medium" style={{ color: theme.colors.textMain }}>
							{formatSize(viewingSession.sizeBytes)}
						</span>
					</span>
				</div>
			</div>
		</div>
	);
});

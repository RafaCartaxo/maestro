import { useMemo } from 'react';
import type { AgentSession } from '../../../hooks/agent/useSessionViewer';
import type { AggregateStats } from '../types';
import { getSessionTokenBreakdown } from '../utils/buildUsageStats';

interface UseAgentSessionsAggregateStatsArgs {
	agentId: string;
	sessions: AgentSession[];
	loading: boolean;
	hasMoreSessions: boolean;
}

/** Totals for the same provider, host, account and project as the loaded list. */
export function useAgentSessionsAggregateStats({
	agentId,
	sessions,
	loading,
	hasMoreSessions,
}: UseAgentSessionsAggregateStatsArgs): AggregateStats {
	return useMemo(() => {
		let totalMessages = 0;
		let totalCost: number | undefined;
		let costEstimated = false;
		let costPartial = false;
		let totalSize = 0;
		let oldestSession: Date | null = null;
		const tokenSplit = {
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheCreationTokens: 0,
		};

		for (const session of sessions) {
			totalMessages += session.messageCount;
			totalSize += session.sizeBytes;
			if (session.costUsd !== undefined) totalCost = (totalCost ?? 0) + session.costUsd;
			costEstimated ||= session.costEstimated === true;
			costPartial ||= session.costUsd === undefined || session.costPartial === true;

			const tokens = getSessionTokenBreakdown(session, agentId);
			tokenSplit.inputTokens += tokens.inputTokens;
			tokenSplit.outputTokens += tokens.outputTokens;
			tokenSplit.cacheReadTokens += tokens.cacheReadTokens;
			tokenSplit.cacheCreationTokens += tokens.cacheCreationTokens;

			const timestamp = new Date(session.timestamp);
			if (Number.isFinite(timestamp.getTime()) && (!oldestSession || timestamp < oldestSession)) {
				oldestSession = timestamp;
			}
		}

		return {
			totalSessions: sessions.length,
			totalMessages,
			totalCost,
			costEstimated,
			costPartial,
			totalSize,
			totalTokens:
				tokenSplit.inputTokens +
				tokenSplit.outputTokens +
				tokenSplit.cacheReadTokens +
				tokenSplit.cacheCreationTokens,
			tokenSplit,
			oldestSession,
			isComplete: !loading && !hasMoreSessions,
		};
	}, [agentId, sessions, loading, hasMoreSessions]);
}

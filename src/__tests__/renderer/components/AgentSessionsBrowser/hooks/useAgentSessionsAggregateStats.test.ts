import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAgentSessionsAggregateStats } from '../../../../../renderer/components/AgentSessionsBrowser/hooks/useAgentSessionsAggregateStats';
import type { AgentSession } from '../../../../../renderer/hooks/agent/useSessionViewer';

function makeSession(overrides: Partial<AgentSession> = {}): AgentSession {
	return {
		sessionId: 's1',
		projectPath: '/p',
		timestamp: '2024-01-01T00:00:00Z',
		modifiedAt: '2024-01-01T00:00:00Z',
		firstMessage: 'hi',
		messageCount: 10,
		sizeBytes: 500,
		costUsd: 1.0,
		inputTokens: 100,
		outputTokens: 200,
		cacheReadTokens: 0,
		cacheCreationTokens: 0,
		durationSeconds: 30,
		...overrides,
	};
}

describe('useAgentSessionsAggregateStats', () => {
	it.each([
		{ agentId: 'codex', inputTokens: 1000, cacheCreationTokens: 0, total: 1010 },
		{ agentId: 'claude-code', inputTokens: 100, cacheCreationTokens: 50, total: 1060 },
	])(
		'counts cached input exactly once for $agentId',
		({ agentId, inputTokens, cacheCreationTokens, total }) => {
			const { result } = renderHook(() =>
				useAgentSessionsAggregateStats({
					sessions: [
						makeSession({
							inputTokens,
							cacheReadTokens: 900,
							cacheCreationTokens,
							outputTokens: 10,
						}),
					],
					agentId,
					loading: false,
					hasMoreSessions: false,
				})
			);
			expect(result.current.totalTokens).toBe(total);
			expect(result.current.tokenSplit?.inputTokens).toBe(100);
			expect(result.current.tokenSplit?.cacheReadTokens).toBe(900);
		}
	);

	it('marks a known estimate partial when a session has no price, and uses the actual list dates', () => {
		const { result } = renderHook(() =>
			useAgentSessionsAggregateStats({
				sessions: [
					makeSession({ costUsd: 1.25, costEstimated: true }),
					makeSession({ sessionId: 's2', timestamp: '2023-10-02T00:00:00Z', costUsd: undefined }),
				],
				agentId: 'codex',
				loading: false,
				hasMoreSessions: true,
			})
		);
		expect(result.current).toMatchObject({
			totalSessions: 2,
			totalMessages: 20,
			totalCost: 1.25,
			costEstimated: true,
			costPartial: true,
			oldestSession: new Date('2023-10-02T00:00:00Z'),
			isComplete: false,
		});
	});
});

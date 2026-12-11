import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useAgentSessionsResume } from '../../../../../renderer/components/AgentSessionsBrowser/hooks/useAgentSessionsResume';
import { FALLBACK_CONTEXT_WINDOW } from '../../../../../shared/agentConstants';
import type { AgentSession } from '../../../../../renderer/hooks/agent/useSessionViewer';

function makeSession(overrides: Partial<AgentSession> = {}): AgentSession {
	return {
		sessionId: 'sess-1',
		projectPath: '/p',
		timestamp: '2024-01-01T00:00:00Z',
		modifiedAt: '2024-01-01T00:00:00Z',
		firstMessage: '',
		messageCount: 2,
		sizeBytes: 0,
		inputTokens: 0,
		outputTokens: 0,
		cacheReadTokens: 0,
		cacheCreationTokens: 0,
		durationSeconds: 0,
		sessionName: 'My Session',
		...overrides,
	};
}

describe('useAgentSessionsResume', () => {
	const onResumeSession = vi.fn();
	const onClose = vi.fn();

	beforeEach(() => {
		onResumeSession.mockReset().mockResolvedValue(true);
		onClose.mockClear();
	});

	it('handleResume no-op when viewingSession is null', () => {
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: null,
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		expect(onResumeSession).not.toHaveBeenCalled();
	});

	it('handleResume preserves sessionName from viewingSession', () => {
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession({ sessionName: 'My Work' }),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		expect(onResumeSession).toHaveBeenCalledWith(
			'sess-1',
			undefined,
			'My Work',
			false,
			undefined,
			undefined,
			{ targetSessionId: 'owner-1' }
		);
	});

	it('handleResume preserves starred from starredSessions Set', () => {
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession(),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(['sess-1']),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		expect(onResumeSession.mock.calls[0][3]).toBe(true);
	});

	it('handleResume builds usageStats from session costUsd', () => {
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession({ costUsd: 2.5 }),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		const usageStats = onResumeSession.mock.calls[0][4];
		expect(usageStats?.totalCostUsd).toBe(2.5);
		expect(usageStats?.contextWindow).toBe(FALLBACK_CONTEXT_WINDOW);
		expect(usageStats?.inputTokens).toBe(0);
	});

	it('handleResume calls onClose after onResumeSession', async () => {
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession(),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		await waitFor(() => expect(onClose).toHaveBeenCalled());
	});

	it('keeps the browser open when the session is unavailable', async () => {
		onResumeSession.mockResolvedValueOnce(false);
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession(),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		await Promise.resolve();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('does not close the next agent browser when a previous resume finishes', async () => {
		let finish!: (result: boolean) => void;
		onResumeSession.mockReturnValueOnce(
			new Promise<boolean>((resolve) => {
				finish = resolve;
			})
		);
		const { result, unmount } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession(),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		unmount();
		finish(true);
		await Promise.resolve();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('handleResume passes undefined usageStats when no cost', () => {
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: makeSession({ costUsd: undefined }),
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		result.current.handleResume();
		expect(onResumeSession.mock.calls[0][4]).toBeUndefined();
	});

	it('handleQuickResume loads messages through the same resume path as the detail', () => {
		const session = makeSession();
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: null,
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		const e = { stopPropagation: vi.fn() } as any;
		result.current.handleQuickResume(session, e);
		expect(onResumeSession.mock.calls[0][1]).toBeUndefined();
		expect(onResumeSession.mock.calls[0][6]).toEqual({ targetSessionId: 'owner-1' });
	});

	it('handleQuickResume stops propagation', () => {
		const session = makeSession();
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: null,
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		const e = { stopPropagation: vi.fn() } as any;
		result.current.handleQuickResume(session, e);
		expect(e.stopPropagation).toHaveBeenCalled();
	});

	it('handleQuickResume preserves starred from set', () => {
		const session = makeSession({ sessionId: 'my-sess' });
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: null,
				ownerAgentId: 'owner-1',
				starredSessions: new Set(['my-sess']),
				onResumeSession,
				onClose,
			})
		);
		const e = { stopPropagation: vi.fn() } as any;
		result.current.handleQuickResume(session, e);
		expect(onResumeSession.mock.calls[0][3]).toBe(true);
	});

	it('handleQuickResume calls onResumeSession + onClose', async () => {
		const session = makeSession();
		const { result } = renderHook(() =>
			useAgentSessionsResume({
				viewingSession: null,
				ownerAgentId: 'owner-1',
				starredSessions: new Set(),
				onResumeSession,
				onClose,
			})
		);
		const e = { stopPropagation: vi.fn() } as any;
		result.current.handleQuickResume(session, e);
		expect(onResumeSession).toHaveBeenCalled();
		await waitFor(() => expect(onClose).toHaveBeenCalled());
	});
});

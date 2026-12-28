/**
 * @file dispatch-callback-service.test.ts
 * @description End-to-end wiring: Auto Run finality in, queued wake-up turn out.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
	initDispatchCallbacks,
	getDispatchCallbackRegistry,
	disposeDispatchCallbacks,
	selectDispatchTargetOutput,
} from '../../../main/dispatch-callbacks/dispatch-callback-service';
import type { HistoryEntry } from '../../../shared/types';
import { buildProcessSessionId } from '../../../main/dispatch-callbacks/dispatch-callback-registry';
import {
	getAutoRunStateTracker,
	resetAutoRunStateTracker,
} from '../../../main/autorun/autorun-state-tracker';

const KEY = buildProcessSessionId('target', 'tab-1');

function armOne(timeoutMs = 60_000) {
	return getDispatchCallbackRegistry()!.register({
		targetAgentId: 'target',
		targetTabId: 'tab-1',
		callerAgentId: 'caller',
		timeoutMs,
		prompt: 'go',
	});
}

describe('dispatch callback service', () => {
	it('waits without inventing a reset time and expires after the retry disappears', async () => {
		const getQuotaRetry = vi.fn().mockResolvedValueOnce({}).mockResolvedValue(undefined);
		const registry = initDispatchCallbacks({ enqueue, getQuotaRetry });
		armOne();
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 1);
		await vi.advanceTimersByTimeAsync(5000);
		expect(enqueue.mock.calls[0][1]).toContain('aguarda limite.');
		await vi.advanceTimersByTimeAsync(90000);
		expect(enqueue.mock.calls[1][1]).toContain('timeout');
		expect(registry.list()).toHaveLength(0);
	});
	it.each([true, false])(
		'M9 waits once for the exact queued message, then completes=%s',
		async (starts) => {
			const isQueued = vi.fn().mockResolvedValue(true);
			const registry = initDispatchCallbacks({ enqueue, isQueued, isActive: () => true });
			const entry = armOne(1000);
			entry.queueItemId = 'item-1';
			registry.noteSpawn(KEY, 'other');
			registry.noteExit(KEY, 0);
			await vi.advanceTimersByTimeAsync(120000);
			expect(enqueue).toHaveBeenCalledTimes(1);
			expect(enqueue.mock.calls[0][1]).toContain('aguarda na fila');
			expect(isQueued).toHaveBeenCalledWith('target', 'tab-1', 'item-1');
			isQueued.mockResolvedValue(false);
			if (starts) {
				registry.noteSpawn(KEY, 'item-1');
				registry.noteExit(KEY, 0);
			}
			await vi.advanceTimersByTimeAsync(120000);
			expect(enqueue).toHaveBeenCalledTimes(2);
			expect(enqueue.mock.calls[1][1]).toContain(starts ? 'completed' : 'timeout');
			expect(registry.list()).toHaveLength(0);
		}
	);
	it('M9 tolerates a failed read and dequeue before spawn', async () => {
		const isQueued = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(false);
		const registry = initDispatchCallbacks({ enqueue, isQueued });
		armOne(1000).queueItemId = 'q';
		await vi.advanceTimersByTimeAsync(60000);
		expect(enqueue).not.toHaveBeenCalled();
		registry.noteSpawn(KEY, 'q');
		registry.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(60000);
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(enqueue.mock.calls[0][1]).toContain('completed');
	});

	it('times out an absent target even if another process is active', async () => {
		initDispatchCallbacks({ enqueue, isActive: () => true });
		armOne(3600000);
		await vi.advanceTimersByTimeAsync(3600000);
		expect(enqueue.mock.calls[0][1]).toContain('timeout');
	});
	it('rechecks an unavailable queue after exit', async () => {
		const getQuotaRetry = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
		const registry = initDispatchCallbacks({ enqueue, getQuotaRetry });
		armOne();
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 1);
		await vi.advanceTimersByTimeAsync(31000);
		expect(enqueue.mock.calls[0][1]).toContain('aguarda limite');
	});

	it('reports a real failure when no retry is scheduled', async () => {
		const registry = initDispatchCallbacks({ enqueue, getQuotaRetry: async () => undefined });
		armOne();
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 1);
		await vi.advanceTimersByTimeAsync(5000);
		expect(enqueue.mock.calls[0][1]).toContain('failed');
		expect(registry.list()).toHaveLength(0);
	});
	it.each([true, false])('checks live process at 3600s (%s)', async (active) => {
		const registry = initDispatchCallbacks({
			enqueue,
			isActive: (id: string) => active && id === KEY,
		});
		armOne(3600000);
		registry.noteSpawn(KEY);
		await vi.advanceTimersByTimeAsync(3630000);
		expect(enqueue.mock.calls[0][1]).toContain(active ? 'continua trabalhando' : 'timeout');
		registry.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		expect(enqueue).toHaveBeenCalledTimes(active ? 2 : 1);
	});
	it('preserves a live dispatch past a configured short deadline', async () => {
		const registry = initDispatchCallbacks({ enqueue, isActive: () => true });
		armOne(10000);
		registry.noteSpawn(KEY);
		await vi.advanceTimersByTimeAsync(60000);
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(enqueue.mock.calls[0][1]).toContain('continua trabalhando');
		registry.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		expect(enqueue.mock.calls[1][1]).toContain('completed');
	});

	it.each(['dequeued', 'unavailable'])('keeps a retry during handoff (%s)', async (reason) => {
		const getQuotaRetry = vi.fn().mockResolvedValueOnce({}).mockResolvedValue(undefined);
		if (reason === 'unavailable')
			getQuotaRetry
				.mockRejectedValueOnce(new Error('offline'))
				.mockRejectedValueOnce(new Error('offline'));
		const registry = initDispatchCallbacks({ enqueue, getQuotaRetry });
		armOne();
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 1);
		await vi.advanceTimersByTimeAsync(reason === 'unavailable' ? 91000 : 61000);
		expect(enqueue).toHaveBeenCalledTimes(1);
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		expect(enqueue.mock.calls[1][1]).toContain('completed');
	});

	it('preserves completion through scheduled quota recovery', async () => {
		const getQuotaRetry = vi.fn().mockResolvedValue({ at: Date.UTC(2026, 11, 28, 15) });
		const registry = initDispatchCallbacks({ enqueue, getQuotaRetry });
		armOne();
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 1);
		await vi.advanceTimersByTimeAsync(90000);
		expect(enqueue.mock.calls[0][1]).toContain('aguarda limite');
		expect(enqueue.mock.calls[0][1]).toContain('15:00');
		getQuotaRetry.mockResolvedValue(undefined);
		registry.noteSpawn(KEY);
		registry.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(4000);
		expect(enqueue).toHaveBeenCalledTimes(2);
		expect(enqueue.mock.calls[1][1]).toContain('completed');
	});
	let enqueue: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.useFakeTimers();
		resetAutoRunStateTracker();
		enqueue = vi.fn().mockResolvedValue({ success: true });
		initDispatchCallbacks({ enqueue });
	});

	afterEach(() => {
		disposeDispatchCallbacks();
		resetAutoRunStateTracker();
		vi.useRealTimers();
	});

	it('delivers the wake-up turn through the caller execution queue', async () => {
		armOne();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);

		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));

		const [agentId, prompt, tabId] = enqueue.mock.calls[0];
		expect(agentId).toBe('caller');
		expect(tabId).toBeUndefined();
		expect(prompt).toContain('[Maestro dispatch callback]');
		expect(prompt).toContain('Tab handle: tab-1');
	});

	it('waits for the Auto Run finality edge instead of firing per task', async () => {
		armOne();
		const tracker = getAutoRunStateTracker();
		tracker.update('target', { isRunning: true, completedTasks: 0, totalTasks: 3 });

		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		for (let i = 1; i <= 3; i++) {
			getDispatchCallbackRegistry()!.noteExit(KEY, 0);
			tracker.update('target', { isRunning: true, completedTasks: i, totalTasks: 3 });
			await vi.advanceTimersByTimeAsync(5000);
		}
		expect(enqueue).not.toHaveBeenCalled();

		tracker.update('target', null);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(enqueue.mock.calls[0][1]).toContain('Tasks: 3/3');
	});

	it('routes to an explicit caller tab when one was requested', async () => {
		getDispatchCallbackRegistry()!.register({
			targetAgentId: 'target',
			targetTabId: 'tab-1',
			callerAgentId: 'caller',
			callerTabId: 'caller-tab-9',
			timeoutMs: 60_000,
			prompt: 'go',
		});
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(enqueue.mock.calls[0][2]).toBe('caller-tab-9');
	});

	it('inlines the target output when a history reader is wired', async () => {
		disposeDispatchCallbacks();
		initDispatchCallbacks({
			enqueue,
			getTargetOutput: async () => 'the review verdict',
		});
		armOne();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(enqueue.mock.calls[0][1]).toContain('the review verdict');
	});

	it('prefers the output the dispatched process emitted over the history reader (#2066)', async () => {
		disposeDispatchCallbacks();
		const getTargetOutput = vi.fn(async () => 'stale history entry');
		initDispatchCallbacks({ enqueue, getTargetOutput });
		armOne();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteData(KEY, 'the live final reply');
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(enqueue.mock.calls[0][1]).toContain('the live final reply');
		expect(enqueue.mock.calls[0][1]).not.toContain('no output captured');
		expect(getTargetOutput).not.toHaveBeenCalled();
	});

	it('uses the Auto Run batch summary over the launch reply it captured', async () => {
		disposeDispatchCallbacks();
		const getTargetOutput = vi.fn(async () => 'batch summary: 3 tasks done');
		initDispatchCallbacks({ enqueue, getTargetOutput });
		armOne();
		const tracker = getAutoRunStateTracker();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteData(KEY, 'Starting Auto Run now.');
		tracker.update('target', { isRunning: true, completedTasks: 0, totalTasks: 3 });
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		expect(enqueue).not.toHaveBeenCalled();

		tracker.update('target', null);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(enqueue.mock.calls[0][1]).toContain('batch summary: 3 tasks done');
		expect(enqueue.mock.calls[0][1]).not.toContain('Starting Auto Run now.');
	});

	it('falls back to the launch reply when an Auto Run left no History entry', async () => {
		disposeDispatchCallbacks();
		initDispatchCallbacks({ enqueue, getTargetOutput: async () => undefined });
		armOne();
		const tracker = getAutoRunStateTracker();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteData(KEY, 'Starting Auto Run now.');
		tracker.update('target', { isRunning: true, completedTasks: 0, totalTasks: 1 });
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);

		tracker.update('target', null);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(enqueue.mock.calls[0][1]).toContain('Starting Auto Run now.');
	});

	it('scopes the history fallback to the dispatched tab on timeout (#2220)', async () => {
		disposeDispatchCallbacks();
		const getTargetOutput = vi.fn(async () => undefined);
		const onTimeout = vi.fn();
		initDispatchCallbacks({ enqueue, getTargetOutput, onTimeout });
		const entry = armOne();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		await vi.advanceTimersByTimeAsync(61_000);
		getDispatchCallbackRegistry()!.sweepExpired();
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
		expect(getTargetOutput).toHaveBeenCalledWith('target', expect.any(Number), {
			tabId: 'tab-1',
			autoRun: false,
		});
		expect(onTimeout).toHaveBeenCalledExactlyOnceWith(entry);
		expect(enqueue.mock.calls[0][1]).toContain('Status: timeout');
		expect(enqueue.mock.calls[0][1]).toContain('may still be running');
		expect(enqueue.mock.calls[0][1]).not.toContain('has finished.');
	});

	it('still delivers when reading the target output throws', async () => {
		disposeDispatchCallbacks();
		initDispatchCallbacks({
			enqueue,
			getTargetOutput: async () => {
				throw new Error('history unavailable');
			},
		});
		armOne();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
	});

	// Task 7b / Decision 4: `--callback-tab` names a specific caller tab, and the
	// caller is free to close it while the dispatch runs. Before this, the fired
	// wake was dropped with only a warn line - see V1-caller-tab.md.
	describe('caller tab closed before the callback fires', () => {
		function armWithCallerTab() {
			return getDispatchCallbackRegistry()!.register({
				targetAgentId: 'target',
				targetTabId: 'tab-1',
				callerAgentId: 'caller',
				callerTabId: 'closed-caller-tab',
				timeoutMs: 60_000,
				prompt: 'go',
			});
		}

		async function fireOnce() {
			getDispatchCallbackRegistry()!.noteSpawn(KEY);
			getDispatchCallbackRegistry()!.noteExit(KEY, 0);
			await vi.advanceTimersByTimeAsync(5000);
		}

		/** Settle the delivery chain, then assert the final call count. Guards the
		 *  negative cases, where `waitFor` alone would pass on the first call and
		 *  never see a stray retry land afterwards. */
		async function expectSettledCallCount(count: number) {
			await vi.waitFor(() => expect(enqueue).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(1000);
			expect(enqueue).toHaveBeenCalledTimes(count);
		}

		it('falls back to agent-level delivery when the caller tab is gone', async () => {
			enqueue
				.mockResolvedValueOnce({
					success: false,
					error: 'Tab not found: closed-caller-tab',
					reason: 'tab-not-found',
				})
				.mockResolvedValueOnce({ success: true });

			armWithCallerTab();
			await fireOnce();
			await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(2));

			// First attempt targets the requested tab, the retry drops the tab id so
			// the renderer resolves the caller's active tab - identical to how a
			// --notify-on-complete without --callback-tab is delivered.
			expect(enqueue.mock.calls[0][2]).toBe('closed-caller-tab');
			expect(enqueue.mock.calls[1][0]).toBe('caller');
			expect(enqueue.mock.calls[1][2]).toBeUndefined();
			// Same rendered wake, not a degraded one.
			expect(enqueue.mock.calls[1][1]).toBe(enqueue.mock.calls[0][1]);
			expect(enqueue.mock.calls[1][1]).toContain('[Maestro dispatch callback]');
		});

		it('does not throw when the agent-level fallback also fails', async () => {
			enqueue.mockResolvedValue({
				success: false,
				error: 'Tab not found: closed-caller-tab',
				reason: 'tab-not-found',
			});

			armWithCallerTab();
			await fireOnce();
			// Retries exactly once; never loops.
			await expectSettledCallCount(2);
		});

		it('does not retry for failures dropping the tab id cannot fix', async () => {
			enqueue.mockResolvedValue({
				success: false,
				error: 'Session not found',
				reason: 'session-not-found',
			});

			armWithCallerTab();
			await fireOnce();
			await expectSettledCallCount(1);
		});

		it('does not retry when an older renderer sends no reason', async () => {
			enqueue.mockResolvedValue({ success: false, error: 'Tab not found: closed-caller-tab' });

			armWithCallerTab();
			await fireOnce();
			await expectSettledCallCount(1);
		});

		it('never retries a delivery that had no caller tab to begin with', async () => {
			enqueue.mockResolvedValue({ success: false, error: 'boom', reason: 'tab-not-found' });

			armOne();
			await fireOnce();
			await expectSettledCallCount(1);
		});
	});

	it('does not throw when delivery fails', async () => {
		enqueue.mockResolvedValue({ success: false, error: 'session not found' });
		armOne();
		getDispatchCallbackRegistry()!.noteSpawn(KEY);
		getDispatchCallbackRegistry()!.noteExit(KEY, 0);
		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
	});

	it('disposes the registry', () => {
		expect(getDispatchCallbackRegistry()).not.toBeNull();
		disposeDispatchCallbacks();
		expect(getDispatchCallbackRegistry()).toBeNull();
	});
});

describe('selectDispatchTargetOutput (#2220)', () => {
	const entry = (over: Partial<HistoryEntry>): HistoryEntry =>
		({
			id: Math.random().toString(36),
			type: 'USER',
			timestamp: 2000,
			summary: 'summary',
			projectPath: '/p',
			...over,
		}) as HistoryEntry;

	it('ignores a newer turn from another tab of the same agent', () => {
		const entries = [
			entry({ tabId: 'tab-1', timestamp: 2000, fullResponse: 'dispatched result' }),
			entry({ tabId: 'tab-other', timestamp: 3000, fullResponse: 'unrelated answer' }),
		];
		expect(selectDispatchTargetOutput(entries, 1000, { tabId: 'tab-1', autoRun: false })).toBe(
			'dispatched result'
		);
	});

	it('returns undefined when only other tabs (or untagged entries) wrote history', () => {
		const entries = [
			entry({ tabId: 'tab-other', fullResponse: 'unrelated answer' }),
			entry({ fullResponse: 'untagged entry' }),
		];
		expect(
			selectDispatchTargetOutput(entries, 1000, { tabId: 'tab-1', autoRun: false })
		).toBeUndefined();
	});

	it('skips entries written before the dispatch was armed', () => {
		const entries = [entry({ tabId: 'tab-1', timestamp: 500, fullResponse: 'previous turn' })];
		expect(
			selectDispatchTargetOutput(entries, 1000, { tabId: 'tab-1', autoRun: false })
		).toBeUndefined();
	});

	it('takes the Auto Run batch summary, not another tab turn, for an awaited Auto Run', () => {
		const entries = [
			entry({ type: 'AUTO', timestamp: 2000, summary: 'batch summary: 3 tasks done' }),
			entry({ tabId: 'tab-other', timestamp: 3000, fullResponse: 'unrelated answer' }),
		];
		expect(selectDispatchTargetOutput(entries, 1000, { tabId: 'tab-1', autoRun: true })).toBe(
			'batch summary: 3 tasks done'
		);
	});
});

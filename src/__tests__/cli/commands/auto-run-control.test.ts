/**
 * @file auto-run-control.test.ts
 * @description Tests for the Auto Run control CLI commands
 */

import { describe, it, expect, vi, beforeEach, type MockInstance } from 'vitest';
import * as path from 'path';

vi.mock('../../../cli/services/maestro-client', () => ({ withMaestroClient: vi.fn() }));
vi.mock('../../../cli/services/storage', () => ({
	readHistory: vi.fn(() => []),
	resolveAgentId: vi.fn((id: string) => id),
}));
vi.mock('../../../cli/output/formatter', () => ({
	formatError: vi.fn((msg) => `Error: ${msg}`),
	formatSuccess: vi.fn((msg) => `Success: ${msg}`),
}));

import {
	stopAutoRun,
	resumeAutoRun,
	skipAutoRun,
	abortAutoRun,
	resetAutoRunTasks,
	autoRunStatus,
	autoRunFolder,
} from '../../../cli/commands/auto-run-control';
import { withMaestroClient } from '../../../cli/services/maestro-client';
import { readHistory, resolveAgentId } from '../../../cli/services/storage';
import { formatError } from '../../../cli/output/formatter';

function mockSend(result: Record<string, unknown>) {
	let captured: Record<string, unknown> = {};
	vi.mocked(withMaestroClient).mockImplementation(async (action) =>
		action({
			sendCommand: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
				captured = payload;
				return Promise.resolve(result);
			}),
		} as never)
	);
	return () => captured;
}

describe('auto-run control commands', () => {
	let processExitSpy: MockInstance;

	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(resolveAgentId).mockImplementation((id: string) => id);
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
			throw new Error('__exit__');
		});
	});

	it.each([
		[stopAutoRun, 'stop_auto_run'],
		[resumeAutoRun, 'resume_auto_run_error'],
		[skipAutoRun, 'skip_auto_run_document'],
		[abortAutoRun, 'abort_auto_run_error'],
	] as const)('%o sends the right message type', async (fn, expectedType) => {
		const getPayload = mockSend({ success: true });
		await fn('agent-1', {});
		const p = getPayload();
		expect(p.type).toBe(expectedType);
		expect(p.sessionId).toBe('agent-1');
		expect(processExitSpy).not.toHaveBeenCalled();
	});

	it('reset-auto-run-tasks sends filename', async () => {
		const getPayload = mockSend({ success: true });
		await resetAutoRunTasks('agent-1', 'loop/step-1.md', {});
		const p = getPayload();
		expect(p.type).toBe('reset_auto_run_doc_tasks');
		expect(p.filename).toBe('loop/step-1.md');
	});

	it('reset-auto-run-tasks rejects path traversal before connecting', async () => {
		await expect(resetAutoRunTasks('agent-1', '../escape.md', {})).rejects.toThrow('__exit__');
		expect(formatError).toHaveBeenCalledWith(expect.stringContaining('Invalid filename'));
		expect(withMaestroClient).not.toHaveBeenCalled();
		expect(processExitSpy).toHaveBeenCalledWith(1);
	});

	it('reset-auto-run-tasks rejects absolute paths', async () => {
		await expect(resetAutoRunTasks('agent-1', '/etc/passwd', {})).rejects.toThrow('__exit__');
		expect(formatError).toHaveBeenCalledWith(expect.stringContaining('Invalid filename'));
		expect(processExitSpy).toHaveBeenCalledWith(1);
	});

	it('reports a server failure', async () => {
		mockSend({ success: false, error: 'Auto-run stopping not configured' });
		await expect(stopAutoRun('agent-1', {})).rejects.toThrow('__exit__');
		expect(formatError).toHaveBeenCalledWith('Auto-run stopping not configured');
		expect(processExitSpy).toHaveBeenCalledWith(1);
	});

	describe('auto-run-status', () => {
		it('shows recent Auto Run history while idle without leaking full responses', async () => {
			mockSend({ state: null });
			vi.mocked(readHistory).mockReturnValueOnce([
				{ type: 'USER', timestamp: 3, summary: 'unrelated' },
				{ type: 'AUTO', timestamp: 2, summary: 'Stopped', fullResponse: 'private' },
				{ type: 'AUTO', timestamp: 1, summary: 'Quota limit' },
			] as ReturnType<typeof readHistory>);
			await autoRunStatus('agent-1', { json: true });
			expect(readHistory).toHaveBeenCalledWith(undefined, 'agent-1');
			const out = JSON.parse(vi.mocked(console.log).mock.calls[0][0] as string);
			expect(out.recent).toEqual([
				{ timestamp: 2, summary: 'Stopped' },
				{ timestamp: 1, summary: 'Quota limit' },
			]);
		});

		it('shows recorded outcomes and task counts without guessing missing values', async () => {
			mockSend({ state: null });
			vi.mocked(readHistory).mockReturnValueOnce([
				{ type: 'AUTO', timestamp: 3, summary: 'Quota', success: false, completedTaskCount: 0 },
				{ type: 'AUTO', timestamp: 2, summary: 'Plan', success: true, completedTaskCount: 1 },
				{ type: 'AUTO', timestamp: 1, summary: 'Legacy' },
			] as ReturnType<typeof readHistory>);
			await autoRunStatus('agent-1', {});
			expect(console.log).toHaveBeenCalledWith(
				expect.stringContaining('[Failed] Quota (0 tasks done)')
			);
			expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[OK] Plan (1 task done)'));
			expect(console.log).toHaveBeenCalledWith(`  ${new Date(1).toLocaleString()}  Legacy`);
		});

		it('keeps a paused task visible even if the process is idle', async () => {
			mockSend({
				state: {
					isRunning: false,
					errorPaused: true,
					totalTasks: 5,
					completedTasks: 1,
					errorTaskDescription: 'Inventory',
					errorMessage: 'Quota limit',
					documents: [{ filename: 'plan.md' }],
				},
			});
			await autoRunStatus('agent-1', {});
			expect(console.log).toHaveBeenCalledWith('  Document: plan.md');
			expect(console.log).toHaveBeenCalledWith('  Task: Inventory');
			expect(console.log).toHaveBeenCalledWith('  Error: Quota limit');
			expect(readHistory).not.toHaveBeenCalled();
		});

		it('asks for the agent state and reports progress as JSON', async () => {
			const captured = mockSend({
				type: 'auto_run_state',
				state: { isRunning: true, totalTasks: 4, completedTasks: 1 },
			});
			await autoRunStatus('agent-1', { json: true });
			expect(captured()).toMatchObject({ type: 'get_auto_run_state', sessionId: 'agent-1' });
			const out = JSON.parse(vi.mocked(console.log).mock.calls[0][0] as string);
			expect(out).toMatchObject({ success: true, running: true });
		});

		it('fails on a generic error frame instead of reporting an idle agent', async () => {
			mockSend({ type: 'error', message: 'Session detail not configured' });
			await expect(autoRunStatus('agent-1', {})).rejects.toThrow('__exit__');
			expect(processExitSpy).toHaveBeenCalledWith(1);
		});
	});

	describe('auto-run-folder', () => {
		it('resolves a relative path against the cwd', async () => {
			const captured = mockSend({ success: true });
			await autoRunFolder('agent-1', 'docs/runs', {});
			expect(captured()).toMatchObject({
				type: 'set_auto_run_folder',
				sessionId: 'agent-1',
				folderPath: path.resolve(process.cwd(), 'docs/runs'),
			});
		});

		it('sends absolute and ~ paths as typed (they may name a remote host path)', async () => {
			const captured = mockSend({ success: true });
			await autoRunFolder('agent-1', '~/runs', {});
			expect(captured().folderPath).toBe('~/runs');
		});
	});
});

import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { boardTasks, operationsSnapshot } from '../../../cli/commands/operations';

const { readRuns, connect, queue } = vi.hoisted(() => ({
	readRuns: vi.fn(),
	connect: vi.fn().mockRejectedValue(new Error('offline')),
	queue: [] as { id: string; tabId: string; quotaRetryAt: number }[],
}));
vi.mock('../../../cli/services/agent-run-store', () => ({ readLiveAgentRuns: readRuns }));
vi.mock('../../../cli/services/maestro-client', () => ({
	withMaestroClient: connect,
}));
vi.mock('../../../cli/services/storage', () => ({
	readSessions: () => [
		{
			id: 'one',
			executionQueue: queue,
			groupId: 'group',
			name: 'Editor',
			toolType: 'codex',
			customModel: 'gpt-6.2-sol',
		},
		{ id: 'two', groupId: 'other', name: 'Other' },
	],
	readHistory: () => [
		{ timestamp: Date.now(), type: 'AGENT', summary: 'Review', fullResponse: 'private' },
		...Array.from({ length: 12 }, (_, i) => ({
			timestamp: Date.now() - i,
			type: 'USER',
			summary: 'Chat',
		})),
		{
			timestamp: Date.now() - 1000,
			type: 'AUTO',
			summary: 'Previous attempt',
			completedTaskCount: 0,
			fullResponse: 'private',
		},
	],
}));

describe('operations', () => {
	it('uses Auto Run checkbox semantics and preserves source line numbers', () => {
		expect(boardTasks('- [x] done\n~~~\n- [ ] ignored\n~~~\n* [ ] next')).toEqual([
			{ line: 1, done: true, text: 'done' },
			{ line: 5, done: false, text: 'next' },
		]);
	});
	it('matches live tabs and groups retries without exposing messages or inferring work from naming', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'board-'));
		try {
			const file = join(dir, 'board.json');
			writeFileSync(
				file,
				JSON.stringify([
					{
						name: 'Demo',
						owner: 'Editor',
						groupId: 'group',
						objective: 'Demo',
						note: 'Start',
						reviewed: 'Today',
						next: 'Check',
						acceptance: 'Test',
						evidence: [],
					},
				])
			);
			const now = Date.now();
			const tab = { agentId: 'one', tabId: 'tab', state: 'busy', name: 'Test' };
			const reply = {
				sessionId: 'one-ai-tab',
				tabId: 'tab',
				status: 'failed',
				prompt: 'private',
				createdAt: now - 10000,
				updatedAt: now - 9000,
				metadata: { activityKind: 'reply', messageId: 'm' },
			};
			const second = { ...reply, createdAt: now - 2000, updatedAt: now - 1000, status: 'running' };
			readRuns.mockReturnValue([
				second,
				reply,
				{ ...second, sessionId: 'two-ai-tab' },
				{ ...second, createdAt: now, metadata: { activityKind: 'tab-naming', messageId: 'n' } },
			]);
			const responses: Record<string, unknown> = {
				auto_run_state: { state: null },
				plan_usage: {},
				desktop_sessions_list: { sessions: [tab] },
				cue_activity: {
					entries: [{ sessionId: 'one', timestamp: now, status: 'completed', result: 'private' }],
				},
			};
			const snapshot = async () => {
				connect.mockImplementationOnce((fn) =>
					fn({ sendCommand: (_: unknown, type: string) => responses[type] })
				);
				return (await operationsSnapshot(file)).projects[0].agents[0];
			};
			const active = await snapshot();
			expect(active.status).toBe('Inativo');
			expect(active.chat).toMatchObject([
				{ state: 'busy', lastReply: { attempts: 2, intervalMs: 7000 } },
			]);
			expect(active.latestCue).toEqual({ timestamp: now, status: 'completed' });
			expect(JSON.stringify(active)).not.toContain('private');
			tab.state = 'idle';
			second.status = 'failed';
			queue.push({ id: 'm', tabId: 'tab', quotaRetryAt: now + 900000 });
			expect((await snapshot()).chat?.[0].quotaRetryAt).toBe(now + 900000);
			queue.length = 0;
			second.status = 'completed';
			expect((await snapshot()).chat).toMatchObject([
				{
					state: 'idle',
					lastReply: {
						status: 'completed',
						attempts: 2,
						executionMs: 2000,
						intervalMs: 7000,
						totalMs: 9000,
					},
				},
			]);
			expect((await operationsSnapshot(file)).projects[0].agents[0].chat).toBeUndefined();
		} finally {
			queue.length = 0;
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it('keeps project evidence and summaries available offline without assuming idle', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'board-'));
		try {
			const file = join(dir, 'board.json');
			const document = join(dir, 'work.md');
			writeFileSync(document, '- [ ] First');
			writeFileSync(
				file,
				JSON.stringify([
					{
						name: 'Demo',
						owner: 'Editor',
						groupId: 'group',
						objective: 'Demo',
						note: 'Start',
						reviewed: 'Today',
						next: 'Check',
						acceptance: 'Test',
						document,
						evidence: [document, join(dir, 'missing')],
					},
				])
			);
			const data = await operationsSnapshot(file);
			expect(data.host.totalMemoryBytes).toBeGreaterThan(0);
			expect(data.host.freeMemoryBytes).toBeGreaterThanOrEqual(0);
			if (data.host.cpuPercent !== undefined) {
				expect(data.host.cpuPercent).toBeGreaterThanOrEqual(0);
				expect(data.host.cpuPercent).toBeLessThanOrEqual(100);
			}
			const p = data.projects[0];
			expect(p.agents).toMatchObject([{ status: 'Indisponível' }]);
			expect(p.consultations).toBe(1);
			expect(p.cue).toBeUndefined();
			expect(p.evidence.map((e) => e.available)).toEqual([true, false]);
			expect(p.document?.tasks?.[0].text).toBe('First');
			expect(p.next).toContain('linha 1');
			expect(p.manualNext).toBe('Check');
			expect(JSON.stringify(data)).not.toContain('private');
			expect(p.history).toHaveLength(12);
			expect(p.latestAutoRun).toMatchObject({ summary: 'Previous attempt', completedTaskCount: 0 });
			writeFileSync(
				document,
				'<!-- MAESTRO:MODEL tier="high" effort="high" -->\n<!-- MAESTRO:HITL reason="Review" -->\n- [ ] Second'
			);
			const pending = (await operationsSnapshot(file)).projects[0];
			expect(pending.next).toContain('decisão humana na linha 2');
			expect(pending.agents[0].nextTurn).toMatchObject({ model: 'gpt-6.2-sol', effort: 'xhigh' });
			expect(pending.agents[0].nextTurn?.warnings).toHaveLength(1);
			writeFileSync(
				document,
				'<!-- MAESTRO:HITL reason="Review" -->\n- [ ] Second\n<!-- maestro:halt: broken -->'
			);
			expect((await operationsSnapshot(file)).projects[0].next).toContain('linha 3. broken');
			writeFileSync(document, '- [x] First');
			const completed = (await operationsSnapshot(file)).projects[0];
			expect(completed.document?.tasks?.[0].done).toBe(true);
			expect(completed.next).toContain('evidências indisponíveis');
			expect(completed.missingEvidence).toEqual([join(dir, 'missing')]);
			writeFileSync(join(dir, 'missing'), '');
			const empty = (await operationsSnapshot(file)).projects[0];
			expect(empty.emptyEvidence).toEqual([join(dir, 'missing')]);
			expect(empty.next).toContain('evidências vazias');
			writeFileSync(join(dir, 'missing'), 'Report');
			expect((await operationsSnapshot(file)).projects[0].next).toContain('Confira o aceite');
			writeFileSync(document, '# Empty');
			expect((await operationsSnapshot(file)).projects[0].next).toContain('Confira o documento');
			writeFileSync(file, '[]');
			await expect(operationsSnapshot(file)).rejects.toThrow('Invalid operations board');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ipcMain, shell } from 'electron';
import { execFile } from 'node:child_process';

const { registeredHandlers, storeMocks, loggerMock } = vi.hoisted(() => ({
	registeredHandlers: new Map<string, Parameters<typeof ipcMain.handle>[1]>(),
	storeMocks: {
		readAgentRuns: vi.fn(),
		getAgentRun: vi.fn(),
		getCampaign: vi.fn(),
		listAgentRuns: vi.fn(),
		listCampaigns: vi.fn(),
		readAgentRunEvents: vi.fn(),
		upsertAgentRun: vi.fn(),
		appendAgentRunEvent: vi.fn(),
		upsertCampaign: vi.fn(),
	},
	loggerMock: {
		info: vi.fn(),
		error: vi.fn(),
	},
}));

vi.mock('node:child_process', async (original) => ({
	...(await original<typeof import('node:child_process')>()),
	execFile: vi.fn(),
}));
vi.mock('../../../../main/cue/cue-cli-executor', () => ({
	resolveMaestroCliScriptPath: () => '/cli.js',
}));
vi.mock('electron', () => ({
	shell: { openExternal: vi.fn() },
	ipcMain: {
		handle: vi.fn((channel: string, handler: Parameters<typeof ipcMain.handle>[1]) => {
			registeredHandlers.set(channel, handler);
		}),
	},
}));

vi.mock('../../../../cli/services/agent-run-store', () => storeMocks);

vi.mock('../../../../main/utils/logger', () => ({
	logger: loggerMock,
}));

import { registerAgentRunHandlers } from '../../../../main/ipc/handlers/agent-run';

describe('AgentRun IPC handlers', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		registeredHandlers.clear();
		registerAgentRunHandlers({
			getProcessManager: () => null,
			settingsStore: {} as never,
		});
	});

	it('restricts delivery reads to the desktop and the requested group', async () => {
		const sender = { mainFrame: {} };
		const link = {
			groupId: 'g',
			tabId: 'a',
			messageId: 'parent',
			eventId: 'event',
			targetId: 'qa',
			targetTabId: 'b',
			targetMessageId: 'child',
			at: 1,
			sentAt: 2,
			queued: false,
		};
		registerAgentRunHandlers({
			getProcessManager: () => null,
			settingsStore: {} as never,
			getMainWindow: () => ({ webContents: sender }) as never,
			getDeliveryMembers: () => [
				{ id: 'lead', name: 'Lead', groupId: 'g', deliveryLinks: [link] },
				{
					id: 'qa',
					name: 'QA',
					groupId: 'g',
					deliveryEvents: [
						{ kind: 'cancelled', groupId: 'g', tabId: 'b', messageId: 'child', at: 30 },
					],
				},
			],
		});
		const brief = registeredHandlers.get('agentRun:centralSummary')!;
		expect(() => brief({ sender: {}, senderFrame: sender.mainFrame }, 'g')).toThrow();
		expect(() => brief({ sender, senderFrame: {} }, 'g')).toThrow();
		expect(brief({ sender, senderFrame: sender.mainFrame }, 'unknown')).toEqual({
			status: 'missing',
		});
		// The page answers only on this computer: remote access must not start it.
		const open = registeredHandlers.get('agentRun:openCentral')!;
		await expect(open({ senderFrame: null, type: 'bridge' })).rejects.toThrow();
		const run = vi.mocked(execFile);
		const reply = (error: Error | null, stdout: string, stderr = '') =>
			run.mockImplementationOnce(((...args: unknown[]) =>
				(args[3] as (e: Error | null, out: string, err: string) => void)(
					error,
					stdout,
					stderr
				)) as never);
		const url = 'http://127.0.0.1:4567/0f8fad5b-d9cb-469f-a165-70867728950e/';
		reply(null, url + '\n');
		await expect(open({ sender })).resolves.toEqual({ success: true });
		expect(shell.openExternal).toHaveBeenCalledWith(url);
		reply(null, 'https://example.com/');
		await expect(open({ sender })).resolves.toMatchObject({ success: false });
		reply(Error('exit 1'), '', 'Board inválido\n');
		await expect(open({ sender })).resolves.toEqual({ success: false, error: 'Board inválido' });
		expect(shell.openExternal).toHaveBeenCalledTimes(1);
		const handler = registeredHandlers.get('agentRun:deliveries')!;
		expect(() => handler({ sender: {} }, 'g')).toThrow();
		expect(storeMocks.readAgentRuns).not.toHaveBeenCalled();
		storeMocks.readAgentRuns.mockReturnValue(
			Array.from({ length: 13 }, (_, i) => ({
				id: 'reply-' + i,
				sessionId: 'qa-ai-b',
				tabId: 'b',
				metadata: { activityKind: 'reply', messageId: 'child' },
				status: i === 12 ? 'completed' : 'failed',
				createdAt: i + 3,
				updatedAt: i + 4,
				prompt: 'private',
			}))
		);
		expect(handler({ sender }, 'other')).toEqual([]);
		// The authenticated web interface reads the same group through the bridge event.
		const bridge = { senderFrame: null, type: 'bridge' };
		expect(brief(bridge, 'unknown')).toEqual({ status: 'missing' });
		expect(handler(bridge, 'g')).toEqual(handler({ sender }, 'g'));
		expect(() => handler({ ...bridge, sender: {} }, 'g')).toThrow();
		const [request] = handler({ sender }, 'g');
		expect(storeMocks.readAgentRuns).toHaveBeenCalledWith({ includeDeliveryAttempts: true });
		expect(request.tasks[0]).toMatchObject({
			status: 'cancelled',
			technicalStatus: 'completed',
			attempts: 13,
		});
		expect(request.tasks[0].attemptRuns.map((r) => r.runId)).toEqual(
			Array.from({ length: 13 }, (_, i) => 'reply-' + i)
		);
		expect(JSON.stringify(request)).not.toContain('private');
	});
	it('registers run and campaign read/write handlers', () => {
		expect(ipcMain.handle).toHaveBeenCalledWith('agentRun:list', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('agentRun:record', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('agentRun:show', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('agentRun:events', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('agentRun:event', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('campaign:list', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('campaign:record', expect.any(Function));
		expect(ipcMain.handle).toHaveBeenCalledWith('campaign:show', expect.any(Function));
	});

	it('lists agent runs with sanitized default options', async () => {
		storeMocks.listAgentRuns.mockReturnValue([{ id: 'run-1' }]);
		const handler = registeredHandlers.get('agentRun:list');

		const result = await handler?.({}, undefined);

		expect(storeMocks.listAgentRuns).toHaveBeenCalledWith({});
		expect(result).toEqual({ success: true, runs: [{ id: 'run-1' }] });
	});

	it('maps renderer campaign filter to store campaignId option', async () => {
		storeMocks.listAgentRuns.mockReturnValue([{ id: 'run-1' }]);
		const handler = registeredHandlers.get('agentRun:list');

		const result = await handler?.({}, { status: 'running', campaign: 'campaign-1', limit: 5 });

		expect(storeMocks.listAgentRuns).toHaveBeenCalledWith({
			status: 'running',
			campaignId: 'campaign-1',
			limit: 5,
		});
		expect(result).toEqual({ success: true, runs: [{ id: 'run-1' }] });
	});

	it('records an agent run through strict store validation', async () => {
		storeMocks.upsertAgentRun.mockReturnValue({ id: 'run-1' });
		const handler = registeredHandlers.get('agentRun:record');

		const result = await handler?.({}, { id: 'run-1' });

		expect(storeMocks.upsertAgentRun).toHaveBeenCalledWith({ id: 'run-1' });
		expect(result).toEqual({ success: true, run: { id: 'run-1' } });
	});

	it('shows a run when it exists', async () => {
		storeMocks.getAgentRun.mockReturnValue({ id: 'run-1' });
		const handler = registeredHandlers.get('agentRun:show');

		const result = await handler?.({}, 'run-1');

		expect(storeMocks.getAgentRun).toHaveBeenCalledWith('run-1');
		expect(result).toEqual({ success: true, run: { id: 'run-1' } });
	});

	it('returns a not-found response for a missing run', async () => {
		storeMocks.getAgentRun.mockReturnValue(undefined);
		const handler = registeredHandlers.get('agentRun:show');

		const result = await handler?.({}, 'missing-run');

		expect(result).toEqual({ success: false, error: 'Run not found: missing-run' });
	});

	it('reads run events through the store', async () => {
		storeMocks.readAgentRunEvents.mockReturnValue([{ id: 'event-1' }]);
		const handler = registeredHandlers.get('agentRun:events');

		const result = await handler?.({}, 'run-1');

		expect(storeMocks.readAgentRunEvents).toHaveBeenCalledWith('run-1');
		expect(result).toEqual({ success: true, events: [{ id: 'event-1' }] });
	});

	it('appends an agent run event through strict store validation', async () => {
		storeMocks.appendAgentRunEvent.mockReturnValue({ id: 'event-1' });
		const handler = registeredHandlers.get('agentRun:event');

		const result = await handler?.({}, { id: 'event-1' });

		expect(storeMocks.appendAgentRunEvent).toHaveBeenCalledWith({ id: 'event-1' });
		expect(result).toEqual({ success: true, event: { id: 'event-1' } });
	});

	it('lists campaigns with sanitized default options', async () => {
		storeMocks.listCampaigns.mockReturnValue([{ id: 'campaign-1' }]);
		const handler = registeredHandlers.get('campaign:list');

		const result = await handler?.({}, undefined);

		expect(storeMocks.listCampaigns).toHaveBeenCalledWith({});
		expect(result).toEqual({ success: true, campaigns: [{ id: 'campaign-1' }] });
	});

	it('records a campaign through strict store validation', async () => {
		storeMocks.upsertCampaign.mockReturnValue({ id: 'campaign-1' });
		const handler = registeredHandlers.get('campaign:record');

		const result = await handler?.({}, { id: 'campaign-1' });

		expect(storeMocks.upsertCampaign).toHaveBeenCalledWith({ id: 'campaign-1' });
		expect(result).toEqual({ success: true, campaign: { id: 'campaign-1' } });
	});

	it('shows a campaign when it exists', async () => {
		storeMocks.getCampaign.mockReturnValue({ id: 'campaign-1' });
		const handler = registeredHandlers.get('campaign:show');

		const result = await handler?.({}, 'campaign-1');

		expect(storeMocks.getCampaign).toHaveBeenCalledWith('campaign-1');
		expect(result).toEqual({ success: true, campaign: { id: 'campaign-1' } });
	});

	it('returns a not-found response for a missing campaign', async () => {
		storeMocks.getCampaign.mockReturnValue(undefined);
		const handler = registeredHandlers.get('campaign:show');

		const result = await handler?.({}, 'missing-campaign');

		expect(result).toEqual({ success: false, error: 'Campaign not found: missing-campaign' });
	});

	it('logs and returns store errors', async () => {
		storeMocks.listAgentRuns.mockImplementation(() => {
			throw new Error('read failed');
		});
		const handler = registeredHandlers.get('agentRun:list');

		const result = await handler?.({}, { status: 'running' });

		expect(loggerMock.error).toHaveBeenCalledWith(
			'Failed to list agent runs: read failed',
			'[IPC:AgentRun]'
		);
		expect(result).toEqual({ success: false, error: 'read failed' });
	});
});

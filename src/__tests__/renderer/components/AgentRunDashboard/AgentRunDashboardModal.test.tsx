/**
 * @file AgentRunDashboardModal.test.tsx
 * @description Behavioral tests for the Agent Run dashboard modal. The real
 * AgentRun hook/service stack is exercised against the global preload mock so
 * these tests defend the user-visible modal contract rather than component
 * internals.
 */

import { useNotificationStore } from '../../../../renderer/stores/notificationStore';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { AgentRun, AgentRunEvent } from '../../../../shared/agent-run';
import type { Campaign } from '../../../../shared/campaign';
import { createMockSession } from '../../../helpers/mockSession';
import { createMockAITab } from '../../../helpers/mockTab';
import { openUiSurface } from '../../../../renderer/utils/openUiSurface';
import { useModalStore } from '../../../../renderer/stores/modalStore';
import { useSessionStore } from '../../../../renderer/stores/sessionStore';
import { useBatchStore } from '../../../../renderer/stores/batchStore';
import type { BatchRunState, Theme } from '../../../../renderer/types';
import { CentralBrief } from '../../../../renderer/components/AgentRunDashboard/CentralBrief';
import { AgentRunDashboardModal } from '../../../../renderer/components/AgentRunDashboard/AgentRunDashboardModal';

vi.mock('../../../../renderer/hooks/ui/useModalLayer', () => ({
	useModalLayer: vi.fn(),
}));

const theme = {
	colors: {
		bgMain: '#1a1a2e',
		bgSidebar: '#16213e',
		bgActivity: '#0f3460',
		textMain: '#e8e8e8',
		textDim: '#888888',
		accent: '#7b2cbf',
		success: '#22c55e',
		warning: '#f59e0b',
		error: '#ef4444',
		border: '#333355',
	},
} as unknown as Theme;

const baseRun: AgentRun = {
	id: 'run-alpha',
	createdAt: 1_704_067_200_000,
	updatedAt: 1_704_067_260_000,
	provider: 'claude-code',
	agentName: 'Alpha Engineer',
	cwd: '/repo/maestro',
	branch: 'agent-run-dashboard',
	prompt: 'Implement parser dashboard',
	status: 'completed',
	sessionId: 'session-alpha',
	tabId: 'tab-alpha',
	artifacts: [{ name: 'summary.md', path: '/repo/maestro/summary.md', kind: 'markdown' }],
	touchedFiles: ['src/parser.ts', 'src/parser.test.ts'],
	checks: [{ name: 'focused vitest', status: 'passed', summary: '12 tests passed' }],
	reviews: [
		{
			severity: 'medium',
			category: 'correctness',
			message: 'Review parser error mapping',
			status: 'open',
		},
	],
};

const secondRun: AgentRun = {
	id: 'run-beta',
	createdAt: 1_704_067_300_000,
	updatedAt: 1_704_067_360_000,
	provider: 'codex',
	agentName: 'Beta Reviewer',
	prompt: 'Review telemetry migration',
	status: 'running',
	artifacts: [],
	touchedFiles: ['src/telemetry.ts'],
	checks: [],
	reviews: [],
};

const taskRun: AgentRun = {
	id: 'pianola:launch-plan:task-collect',
	createdAt: 1_704_067_400_000,
	updatedAt: 1_704_067_460_000,
	provider: 'claude-code',
	agentName: 'Collector Agent',
	prompt: 'Collect launch telemetry schema',
	status: 'waiting',
	source: 'pianola:launch-plan',
	metadata: { pianola: { planId: 'launch-plan', taskId: 'task-collect' } },
	artifacts: [],
	touchedFiles: ['docs/telemetry.md'],
	checks: [],
	reviews: [],
};

const runEvents: AgentRunEvent[] = [
	{
		id: 'evt-run-alpha-started',
		runId: 'run-alpha',
		timestamp: 1_704_067_205_000,
		type: 'status',
		status: 'running',
		message: 'Run started',
	},
	{
		id: 'evt-run-alpha-checks',
		runId: 'run-alpha',
		timestamp: 1_704_067_250_000,
		type: 'check',
		message: 'Focused vitest passed',
	},
];

const taskRunEvents: AgentRunEvent[] = [
	{
		id: 'evt-task-collect-waiting',
		runId: 'pianola:launch-plan:task-collect',
		timestamp: 1_704_067_430_000,
		type: 'status',
		status: 'waiting',
		message: 'Waiting for schema approval',
	},
];

const manualCampaign: Campaign = {
	id: 'campaign-manual',
	title: 'Manual reliability sweep',
	createdAt: 1_704_067_000_000,
	updatedAt: 1_704_067_100_000,
	status: 'running',
	objective: 'Harden renderer flows before release',
	runIds: ['run-alpha', 'run-beta'],
	tasks: [],
};

const pianolaCampaign: Campaign = {
	id: 'pianola:launch-plan',
	title: 'Launch telemetry migration',
	createdAt: 1_704_066_000_000,
	updatedAt: 1_704_066_000_000,
	status: 'running',
	objective: 'Pianola coordinates the launch telemetry migration',
	runIds: ['pianola:launch-plan:task-collect', 'pianola:launch-plan:task-review'],
	tasks: [
		{
			id: 'task-collect',
			title: 'Collect launch telemetry schema',
			status: 'waiting',
			runId: 'pianola:launch-plan:task-collect',
			dependsOn: [],
			agentType: 'engineer',
			metadata: { pianola: { status: 'waiting_input', agentId: 'collector-agent' } },
		},
		{
			id: 'task-review',
			title: 'Review launch dashboard copy',
			status: 'queued',
			runId: 'pianola:launch-plan:task-review',
			dependsOn: ['task-collect'],
			agentType: 'reviewer',
			metadata: { pianola: { status: 'idle' } },
		},
	],
	source: {
		adapter: 'pianola',
		planId: 'launch-plan',
		filename: 'maestro-pianola-plans.json',
	},
	metadata: { pianola: { planId: 'launch-plan' } },
};

type AgentRunApiMock = {
	list: Mock;
	show: Mock;
	events: Mock;
	campaigns: {
		list: Mock;
		show: Mock;
	};
};

function agentRunApi(): AgentRunApiMock {
	return window.maestro.agentRun as unknown as AgentRunApiMock;
}

vi.mock('../../../../renderer/hooks/useCue', () => ({
	useCue: () => ({
		activeRuns: [
			{
				runId: 'cue-1',
				sessionId: 's',
				sessionName: 'Alpha',
				subscriptionName: 'Check build',
				status: 'running',
			},
		],
		activityLog: [],
		sessions: [
			{
				sessionId: 's',
				sessionName: 'Alpha',
				ownershipWarning: 'Owner missing',
				failingSubscriptions: [
					{
						subscriptionName: 'Build',
						consecutiveFailures: 3,
						lastStatus: 'timeout',
						lastFailedAt: '2026-12-20T12:00:00Z',
					},
				],
			},
		],
		queueStatus: { s: 2 },
		refresh: vi.fn(),
	}),
}));

function renderModal(onNavigateToSession = vi.fn(), overview = false): Mock {
	render(
		<AgentRunDashboardModal
			isOpen={true}
			onClose={vi.fn()}
			theme={theme}
			onNavigateToSession={onNavigateToSession}
		/>
	);
	if (!overview) fireEvent.click(screen.getByRole('button', { name: /^Runs / }));
	return onNavigateToSession as Mock;
}

function mockDefaultAgentRunApi(): void {
	const api = agentRunApi();
	api.list.mockResolvedValue({ success: true, runs: [baseRun, secondRun] });
	api.show.mockImplementation((runId: string) => {
		const run = [baseRun, secondRun, taskRun].find((candidate) => candidate.id === runId) ?? null;
		return Promise.resolve({ success: true, run });
	});
	api.events.mockImplementation((runId: string) => {
		const events = runId === taskRun.id ? taskRunEvents : runId === baseRun.id ? runEvents : [];
		return Promise.resolve({ success: true, events });
	});
	api.campaigns.list.mockResolvedValue({
		success: true,
		campaigns: [manualCampaign, pianolaCampaign],
	});
	api.campaigns.show.mockImplementation((campaignId: string) => {
		const campaign =
			[manualCampaign, pianolaCampaign].find((candidate) => candidate.id === campaignId) ?? null;
		return Promise.resolve({ success: true, campaign });
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mockDefaultAgentRunApi();
});

describe('AgentRunDashboardModal', () => {
	it('serializes automatic and manual refresh, preserving filters, search and selection', async () => {
		vi.useFakeTimers();
		const cards = ['EX-1', 'EX-2', 'EX-3'].map((id, i) => ({
			id,
			status: 'Open',
			order: i < 2 ? i + 1 : undefined,
			dependencies: [],
			scenarios: [],
			review: i === 0,
			state: i === 2 ? '' : 'Pendente',
		}));
		const summary = {
			daily: true,
			cards,
			name: 'Original',
			stage: 'technical',
			accepted: 'Demo',
			proof: 'falhou',
			validUntil: '2020-01-01T00:00:00Z',
			observer: { validUntil: '2099-01-01T00:00:00Z' },
			failureLabel: 'Falha conhecida',
			next: 'Revisar E10',
		};
		const pending = Promise.withResolvers<unknown>();
		const centralSummary = vi
			.fn()
			.mockResolvedValueOnce({ status: 'ready', summary })
			.mockReturnValueOnce(pending.promise)
			.mockResolvedValueOnce({
				status: 'ready',
				summary: { ...summary, observer: { validUntil: '2020-01-01T00:00:00Z' }, name: 'Updated' },
			})
			.mockResolvedValue({ status: 'ready', summary: { ...summary, daily: false } });
		Object.assign(window.maestro.agentRun, { centralSummary });
		try {
			const panel = render(<CentralBrief theme={theme} groupId="g" revision={0} />);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(0);
			});
			expect.soft(screen.queryByText('Falha conhecida')).toBeTruthy();
			expect.soft(screen.queryByText('Observador ativo')).toBeTruthy();
			expect.soft(screen.queryByText('Ficha vencida')).toBeTruthy();
			expect(screen.getByText('Revisar E10')).toBeTruthy();
			fireEvent.click(screen.getByText('Sem comentário · 1'));
			expect(screen.getByRole('button', { name: /EX-3/ })).toHaveAttribute('aria-pressed', 'true');
			fireEvent.click(screen.getByText('Conferir · 1'));
			expect(screen.queryByRole('button', { name: /EX-3/ })).toBeNull();
			fireEvent.click(screen.getByText('Prioridades · 2'));
			fireEvent.click(screen.getByRole('button', { name: /EX-2/ }));
			fireEvent.change(screen.getByLabelText('Buscar cartão'), { target: { value: 'EX-' } });
			await act(async () => {
				await vi.advanceTimersByTimeAsync(45000);
			});
			expect(centralSummary).toHaveBeenCalledTimes(2);
			panel.rerender(<CentralBrief theme={theme} groupId="g" revision={1} />);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(15000);
			});
			expect(centralSummary).toHaveBeenCalledTimes(2);
			await act(async () => {
				pending.resolve({ status: 'missing' });
				await vi.advanceTimersByTimeAsync(0);
			});
			expect.soft(screen.queryByText('Observador sem atualização')).toBeTruthy();
			expect(screen.getByText('Updated')).toBeInTheDocument();
			expect(screen.getByText('Prioridades · 2')).toHaveAttribute('aria-pressed', 'true');
			expect(screen.getByLabelText('Buscar cartão')).toHaveValue('EX-');
			expect(screen.getByRole('button', { name: /EX-2/ })).toHaveAttribute('aria-pressed', 'true');
			await act(async () => {
				await vi.advanceTimersByTimeAsync(15000);
			});
			expect(screen.getByText('Sem comentário · indisponível')).toBeDisabled();
			expect(screen.getByText('Conferir · indisponível')).toBeDisabled();
			panel.unmount();
			await vi.advanceTimersByTimeAsync(30000);
			expect(centralSummary).toHaveBeenCalledTimes(4);
		} finally {
			cleanup();
			vi.useRealTimers();
			Reflect.deleteProperty(window.maestro.agentRun, 'centralSummary');
		}
	});

	it('keeps the selected request across views and clears attempts on group change', async () => {
		const step = {
			agentId: 'lead',
			agent: 'Lead',
			tabId: 'a',
			messageId: 'parent',
			identity: 'confirmed',
			status: 'cancelled',
			attempts: 13,
			attemptRuns: Array.from({ length: 13 }, (_, i) => ({
				runId: 'reply-' + i,
				status: i === 12 ? 'completed' : 'failed',
				createdAt: i + 3,
			})),
		};
		const deliveries = vi
			.fn()
			.mockResolvedValueOnce([
				{
					origin: {
						...step,
						messageId: 'other-request',
						status: 'unknown',
						attempts: 0,
						attemptRuns: [],
					},
					tasks: [
						{
							...step,
							messageId: undefined,
							identity: 'unknown',
							attempts: 0,
							attemptRuns: [],
							status: 'unknown',
						},
					],
					at: 2,
					next: 'Vínculo incerto.',
				},
				{
					origin: { ...step, status: 'unknown', attempts: 0, attemptRuns: [] },
					tasks: [
						{ ...step, agentId: 'one', tabId: 'b', messageId: 'child', callbackTimedOutAt: 42 },
					],
					at: 1,
					next: 'Preservar o cancelamento.',
				},
			])
			.mockResolvedValueOnce([]);
		const centralSummary = vi
			.fn()
			.mockResolvedValueOnce({
				status: 'ready',
				summary: {
					name: 'Board G',
					revision: 'abcdef1',
					runRevision: '7654321',
					head: '7654321abcd',
					validUntil: '2020-01-01T00:00:00Z',
					proof: 'ausente',
					cards: [
						{ id: 'TEST-1', status: 'Open', dependencies: [], scenarios: [] },
						{
							id: 'TEST-2',
							title: 'Example',
							status: 'Done',
							review: true,
							dependencies: ['TEST-3'],
							scenarios: [],
						},
					],
				},
			})
			.mockResolvedValue({ status: 'missing' });
		Object.assign(window.maestro.agentRun, { deliveries, centralSummary });
		const previous = useSessionStore.getState();
		useSessionStore.setState({
			groups: ['g', 'other'].map((id) => ({ id, name: id, emoji: '', collapsed: false })),
			activeSessionId: 'lead',
			sessions: [createMockSession({ id: 'lead', groupId: 'g' })],
		});
		try {
			expect(openUiSurface('central')).toEqual({ ok: true });
			renderModal(vi.fn(), true);
			expect(agentRunApi().list).not.toHaveBeenCalled();
			expect(agentRunApi().campaigns.list).not.toHaveBeenCalled();
			const picker = (await screen.findByLabelText('Pedido')) as HTMLSelectElement;
			expect(screen.getByText('Ver execuções do pedido')).toBeInTheDocument();
			expect(await screen.findByText('Observação vencida')).toBeInTheDocument();
			expect(screen.getByText(/Revisões divergentes/)).toBeInTheDocument();
			fireEvent.change(screen.getByLabelText('Buscar cartão'), { target: { value: 'example' } });
			expect(screen.getByText(/Alerta para conferência/)).toBeInTheDocument();
			fireEvent.change(picker, { target: { value: picker.options[2].value } });
			fireEvent.click(screen.getByText('Ver execuções do pedido'));
			expect(screen.getByText(/Prazo de retorno esgotado em/)).toBeInTheDocument();
			expect(screen.getByText('Dependências da referência histórica · TEST-3')).toBeInTheDocument();
			expect(screen.getAllByText('Tentativa 13')).toHaveLength(1);
			expect(screen.getAllByText(/^reply-/)).toHaveLength(13);
			expect(screen.getByText('Cancelada')).toBeInTheDocument();
			fireEvent.click(screen.getByText('Voltar à entrega'));
			expect(screen.queryByText('reply-0')).toBeNull();
			fireEvent.click(screen.getByText('Execuções'));
			fireEvent.change(screen.getByLabelText('Grupo'), { target: { value: 'other' } });
			expect(screen.queryByText('reply-0')).toBeNull();
			expect(await screen.findByText(/Sem pedidos/)).toBeInTheDocument();
			expect(screen.queryByText('Board G')).toBeNull();
			expect(await screen.findByText('Grupo sem ficha no board.')).toBeInTheDocument();
			expect(deliveries.mock.calls).toEqual([['g'], ['other']]);
		} finally {
			cleanup();
			useModalStore.getState().closeModal('agentRunDashboard');
			useSessionStore.setState(previous);
			Reflect.deleteProperty(window.maestro.agentRun, 'deliveries');
			Reflect.deleteProperty(window.maestro.agentRun, 'centralSummary');
		}
	});
	it('opens the page with every group in the browser and reports a failure', async () => {
		const openCentral = vi
			.fn()
			.mockResolvedValueOnce({ success: true })
			.mockResolvedValueOnce({ success: false, error: 'Board inválido' });
		Object.assign(window.maestro.agentRun, { openCentral });
		const toasts = () => useNotificationStore.getState().toasts.map((toast) => toast.message);
		renderModal();
		const button = await screen.findByRole('button', { name: 'Abrir no navegador' });
		fireEvent.click(button);
		await waitFor(() => expect(openCentral).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(button).toBeEnabled());
		expect(toasts()).not.toContain('Board inválido');
		fireEvent.click(button);
		await waitFor(() => expect(toasts()).toContain('Board inválido'));
		Reflect.deleteProperty(window.maestro.agentRun, 'openCentral');
	});
	it('addresses the exact held item from the overview', async () => {
		const controlQueue = vi.fn().mockResolvedValue({ success: true });
		Object.assign(window.maestro.agentRun, { controlQueue });
		useSessionStore.setState({
			sessions: [
				createMockSession({
					id: 's',
					executionQueue: [
						{
							id: 'q',
							type: 'message',
							text: 'Check quota',
							tabId: 't',
							timestamp: 100,
							retrySchedule: { reason: 'token-exhaustion', attempt: 2, at: 500 },
						},
					],
				}),
			],
		});
		try {
			renderModal(vi.fn(), true);
			expect(await screen.findByText(/Limit reached.*Retry 3/)).toBeInTheDocument();
			fireEvent.click(screen.getByRole('button', { name: 'Cancel retry' }));
			expect(await screen.findByText('Removed from queue')).toBeInTheDocument();
			expect(controlQueue).toHaveBeenCalledWith('s', 'q', 'remove');
		} finally {
			useSessionStore.setState({ sessions: [] });
			Reflect.deleteProperty(window.maestro.agentRun, 'controlQueue');
		}
	});
	it('keeps a paused document, busy chat and Cue queue separate and jumps to the right tab', async () => {
		const session = createMockSession({
			id: 's',
			name: 'Alpha',
			aiTabs: [createMockAITab({ id: 'tab', state: 'busy', name: 'Design' })],
		});
		const batch = {
			isRunning: true,
			errorPaused: true,
			documents: ['Review.md'],
			currentDocumentIndex: 0,
			currentDocTasksCompleted: 2,
			currentDocTasksTotal: 5,
			errorTaskDescription: 'Check mobile layout',
			error: { type: 'rate_limited', resumeAttemptCount: 2 },
		} as BatchRunState;
		useSessionStore.setState({ sessions: [session] });
		useBatchStore.setState({ batchRunStates: { s: batch } });
		try {
			const navigate = renderModal(vi.fn(), true);
			expect(await screen.findByText('Paused (1)')).toBeInTheDocument();
			expect(
				screen.getByText(/Review.md · 2\/5 tasks done · Check mobile layout/)
			).toBeInTheDocument();
			expect(screen.getByText(/Reset unknown.*Attempts 2/)).toBeInTheDocument();
			expect(screen.getByText('Running (2)')).toBeInTheDocument();
			expect(screen.getByText('Waiting (2)')).toBeInTheDocument();
			expect(screen.getByText('2 events')).toBeInTheDocument();
			expect(screen.getByText('Check build')).toBeInTheDocument();
			fireEvent.click(within(screen.getByText('Design').closest('article')!).getByRole('button'));
			expect(navigate).toHaveBeenCalledWith('s', 'tab');
		} finally {
			useSessionStore.setState({ sessions: [] });
			useBatchStore.setState({ batchRunStates: {} });
		}
	});

	it('shows the interrupted prompt only for the matching limit pause', async () => {
		const error = {
			type: 'rate_limited' as const,
			message: 'Limit',
			timestamp: 20,
			agentId: 'codex',
			recoverable: true,
		};
		const tab = createMockAITab({
			id: 'chat',
			name: 'Review',
			logs: [10, 20].map((timestamp) => ({
				id: String(timestamp),
				timestamp,
				source: 'system' as const,
				text: 'Limit',
				agentError: { ...error, timestamp },
				recoveryAction: {
					tabId: 'chat',
					lastUserPrompt: timestamp === 20 ? 'Current task' : 'Old task',
				},
			})),
		});
		useSessionStore.setState({
			sessions: [
				createMockSession({
					aiTabs: [tab],
					agentErrorPaused: true,
					agentError: error,
					agentErrorTabId: 'chat',
				}),
			],
		});
		try {
			renderModal(vi.fn(), true);
			expect(await screen.findByText('Review · Current task')).toBeInTheDocument();
			expect(screen.queryByText(/Old task/)).not.toBeInTheDocument();
		} finally {
			useSessionStore.setState({ sessions: [] });
		}
	});

	it('separates restored pause evidence from a live runner and Cue alerts', async () => {
		useSessionStore.setState({
			sessions: [
				createMockSession({
					id: 's',
					autoRunInterruption: {
						at: 123,
						document: 'Test.md',
						reason: 'rate_limited',
						completed: 3,
						total: 6,
						task: 'Review results',
					},
				}),
			],
		});
		try {
			renderModal(vi.fn(), true);
			expect(await screen.findByText('Review after interruption (1)')).toBeInTheDocument();
			expect(screen.getByText('Test.md · 3/6 tasks done · Review results')).toBeInTheDocument();
			expect(screen.queryByText(/^Paused/)).not.toBeInTheDocument();
			expect(screen.getByText('Owner missing')).toBeInTheDocument();
			expect(screen.getByText(/3 consecutive failures/)).toBeInTheDocument();
		} finally {
			useSessionStore.setState({ sessions: [] });
		}
	});

	it('counts recent results since the previous successful visit on this device', async () => {
		const key = 'maestro.agentRun.overview.lastViewed';
		window.localStorage.setItem(key, '200');
		agentRunApi().list.mockResolvedValue({
			success: true,
			runs: [
				{ ...baseRun, id: 'before', updatedAt: 100, metadata: { activityKind: 'reply' } },
				{
					...baseRun,
					id: 'after',
					updatedAt: 300,
					status: 'failed',
					metadata: { activityKind: 'reply' },
				},
			],
		});
		try {
			renderModal(vi.fn(), true);
			expect(
				await screen.findByText(/1 recent chat \/ Cue results · 1 failed or timed out/)
			).toBeInTheDocument();
			expect(Number(window.localStorage.getItem(key))).toBeGreaterThan(200);
		} finally {
			window.localStorage.removeItem(key);
		}
	});
	it('groups retries by message and tab and keeps auxiliary work out of recent replies', async () => {
		const reply = { ...baseRun, metadata: { activityKind: 'reply', messageId: 'm' }, tabId: 'tab' };
		agentRunApi().list.mockResolvedValue({
			success: true,
			runs: [
				{ ...reply, id: 'old', createdAt: 1, status: 'failed', prompt: 'Old attempt' },
				{ ...reply, id: 'new', createdAt: 2, status: 'completed', prompt: 'Recovered' },
				{
					...reply,
					id: 'other',
					tabId: 'other',
					createdAt: 3,
					status: 'failed',
					prompt: 'Other tab',
				},
				{
					...reply,
					id: 'summary',
					metadata: { activityKind: 'synopsis' },
					prompt: 'Internal summary',
				},
			],
		});
		renderModal(vi.fn(), true);
		expect(await screen.findByText('Recovered')).toBeInTheDocument();
		expect(screen.getByText('Other tab')).toBeInTheDocument();
		expect(screen.queryByText('Old attempt')).not.toBeInTheDocument();
		expect(screen.queryByText('Internal summary')).not.toBeInTheDocument();
		expect(screen.queryByText(/^Paused/)).not.toBeInTheDocument();
	});

	it('shows empty run and campaign states when the service has no records', async () => {
		agentRunApi().list.mockResolvedValue({ success: true, runs: [] });
		agentRunApi().campaigns.list.mockResolvedValue({ success: true, campaigns: [] });

		renderModal();

		expect(await screen.findByText('No agent runs yet.')).toBeInTheDocument();
		expect(screen.getByText('No campaigns yet.')).toBeInTheDocument();
	});

	it('renders agent runs with their user-facing identity and status', async () => {
		renderModal();
		await screen.findByText('Implement parser dashboard');

		const completedRunButton = screen.getByRole('button', { name: /Implement parser dashboard/i });
		const runningRunButton = screen.getByRole('button', { name: /Review telemetry migration/i });
		expect(within(completedRunButton).getByText('Alpha Engineer')).toBeInTheDocument();
		expect(within(completedRunButton).getByText('completed')).toBeInTheDocument();
		expect(within(runningRunButton).getByText('Beta Reviewer')).toBeInTheDocument();
		expect(within(runningRunButton).getByText('running')).toBeInTheDocument();
	});

	it('renders campaigns and marks Pianola-managed campaigns with a Pianola badge', async () => {
		renderModal();

		expect(await screen.findByText('Manual reliability sweep')).toBeInTheDocument();
		const pianolaCampaignButton = screen.getByRole('button', {
			name: /Launch telemetry migration/i,
		});
		expect(within(pianolaCampaignButton).getByText('Pianola')).toBeInTheDocument();
		expect(within(pianolaCampaignButton).getByText('running')).toBeInTheDocument();
	});

	it('selects a run and shows its detail summary with the event timeline', async () => {
		renderModal();
		fireEvent.click(await screen.findByText('Implement parser dashboard'));

		await waitFor(() => {
			expect(agentRunApi().show).toHaveBeenCalledWith('run-alpha');
			expect(agentRunApi().events).toHaveBeenCalledWith('run-alpha');
		});
		expect(await screen.findByText('src/parser.ts')).toBeInTheDocument();
		expect(screen.getByText('src/parser.test.ts')).toBeInTheDocument();
		expect(screen.getByText('Focused vitest passed')).toBeInTheDocument();
		expect(screen.getByText(/Review parser error mapping/)).toBeInTheDocument();
		expect(screen.getByText('Run started')).toBeInTheDocument();
	});

	it('jumps to the linked Maestro session and tab when a selected run has IDs', async () => {
		const onNavigateToSession = renderModal();
		fireEvent.click(await screen.findByText('Implement parser dashboard'));

		fireEvent.click(await screen.findByRole('button', { name: 'Jump to session/tab' }));

		expect(onNavigateToSession).toHaveBeenCalledWith('session-alpha', 'tab-alpha');
	});

	it('selects a campaign, renders its task list, and opens a task run from that task', async () => {
		renderModal();
		fireEvent.click(await screen.findByText('Launch telemetry migration'));

		await waitFor(() => {
			expect(agentRunApi().campaigns.show).toHaveBeenCalledWith('pianola:launch-plan');
		});
		expect(await screen.findByText('Collect launch telemetry schema')).toBeInTheDocument();
		expect(screen.getByText('Review launch dashboard copy')).toBeInTheDocument();
		expect(screen.getByText('waiting')).toBeInTheDocument();
		expect(screen.getByText('queued')).toBeInTheDocument();

		fireEvent.click(screen.getByText('Collect launch telemetry schema'));

		await waitFor(() => {
			expect(agentRunApi().show).toHaveBeenCalledWith('pianola:launch-plan:task-collect');
			expect(agentRunApi().events).toHaveBeenCalledWith('pianola:launch-plan:task-collect');
		});
		expect(await screen.findByText('Collector Agent')).toBeInTheDocument();
		expect(screen.getByText('Waiting for schema approval')).toBeInTheDocument();
	});

	it('reloads both runs and campaigns from the manual refresh control', async () => {
		renderModal();
		await waitFor(() => {
			expect(agentRunApi().list).toHaveBeenCalledTimes(1);
			expect(agentRunApi().campaigns.list).toHaveBeenCalledTimes(1);
		});

		vi.clearAllMocks();
		mockDefaultAgentRunApi();
		fireEvent.click(screen.getByRole('button', { name: /refresh/i }));

		await waitFor(() => {
			expect(agentRunApi().list).toHaveBeenCalledTimes(1);
			expect(agentRunApi().campaigns.list).toHaveBeenCalledTimes(1);
		});
	});

	it('surfaces service errors from the hook instead of hiding failed loads', async () => {
		agentRunApi().list.mockResolvedValue({ success: false, error: 'Agent run store offline' });
		agentRunApi().campaigns.list.mockResolvedValue({
			success: false,
			error: 'Agent run store offline',
		});

		renderModal();

		expect(await screen.findByText('Agent run store offline')).toBeInTheDocument();
	});
});

import { DeliveryRequests } from './DeliveryRequests';
import { selectModalData, useModalStore } from '../../stores/modalStore';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, ListChecks, RefreshCw, Search, X } from 'lucide-react';
import { AGENT_RUN_STATUSES, KNOWN_AGENT_RUN_PROVIDERS } from '../../../shared/agent-run';
import type { CampaignTask } from '../../../shared/campaign';
import type { Theme } from '../../types';
import { notifyToast } from '../../stores/notificationStore';
import { isWebDesktop } from '../../utils/runtimeContext';
import { MODAL_PRIORITIES } from '../../constants/modalPriorities';
import { useModalLayer } from '../../hooks/ui/useModalLayer';
import { useBracketTabCycle } from '../../hooks/utils/useBracketTabCycle';
import { useAgentRun } from '../../hooks/agentRun/useAgentRun';
import {
	CAMPAIGN_LIMIT,
	RUN_LIMIT,
	campaignSearchText,
	runSearchText,
	type ProviderFilter,
	type StatusFilter,
	type ViewMode,
} from './dashboardHelpers';
import { ToolbarButton } from './dashboardPrimitives';
import { RunDetail } from './RunDetail';
import { CampaignDetail } from './CampaignDetail';
import { safeStorageGet, safeStorageSet } from '../../utils/safeLocalStorage';
import { RunOverview } from './RunOverview';
import { useCue } from '../../hooks/useCue';
import { RunList } from './RunList';
import { CampaignList } from './CampaignList';

/** Tab order of the Runs / Campaigns strip, walked by Cmd/Ctrl+Shift+[ / ]. */
const VISIT_KEY = 'maestro.agentRun.overview.lastViewed';
const VIEW_MODES: readonly ViewMode[] = [
	'deliveries',
	'executions',
	'overview',
	'runs',
	'campaigns',
];

interface AgentRunDashboardModalProps {
	isOpen: boolean;
	onClose: () => void;
	theme: Theme;
	onNavigateToSession?: (sessionId: string, tabId?: string) => void;
}

function AgentRunDashboardBody({
	theme,
	onClose,
	onNavigateToSession,
}: Omit<AgentRunDashboardModalProps, 'isOpen'>) {
	useModalLayer(MODAL_PRIORITIES.AGENT_RUN_DASHBOARD, 'AgentRun Dashboard', onClose);
	const target = useModalStore(selectModalData('agentRunDashboard'));
	const [viewMode, setViewMode] = useState<ViewMode>(target?.initialTab ?? 'overview');
	useEffect(() => {
		if (target) setViewMode(target.initialTab);
	}, [target]);
	const [revision, setRevision] = useState(0);
	const scoped = viewMode === 'deliveries' || viewMode === 'executions';
	const cue = useCue({ enabled: !scoped, activityLimit: 25 });
	useBracketTabCycle({
		enabled: true,
		values: VIEW_MODES,
		active: viewMode,
		onChange: setViewMode,
	});
	const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
	const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
	const [campaignFilter, setCampaignFilter] = useState('all');
	const [search, setSearch] = useState('');
	const [missingRunMessage, setMissingRunMessage] = useState<string | null>(null);
	const {
		runs,
		campaigns,
		selectedRun,
		selectedRunEvents,
		selectedCampaign,
		loading,
		error,
		refreshRuns,
		refreshCampaigns,
		showRun,
		loadRunEvents,
		showCampaign,
		cancelRun,
		retryRun,
		resolveFinding,
		mergeRun,
	} = useAgentRun({
		enabled: !scoped,
		runs: { limit: RUN_LIMIT },
		campaigns: { limit: CAMPAIGN_LIMIT },
	});

	// Keep the baseline stable across tab switches and refreshes. Store only a timestamp.
	const [visit] = useState(() => ({
		previous: Number(safeStorageGet(VISIT_KEY)),
		opened: Date.now(),
	}));
	useEffect(() => {
		if (viewMode !== 'overview' || loading || error || cue.loading || cue.error) return;
		if (Number(safeStorageGet(VISIT_KEY)) < visit.opened)
			safeStorageSet(VISIT_KEY, String(visit.opened));
	}, [visit, viewMode, loading, error, cue.loading, cue.error]);
	const normalizedSearch = search.trim().toLowerCase();
	const providerOptions = useMemo(() => {
		const providers = new Set<string>(KNOWN_AGENT_RUN_PROVIDERS);
		for (const run of runs) providers.add(run.provider);
		return ['all', ...Array.from(providers).sort()] as const;
	}, [runs]);

	const filteredRuns = useMemo(() => {
		return runs.filter((run) => {
			if (statusFilter !== 'all' && run.status !== statusFilter) return false;
			if (providerFilter !== 'all' && run.provider !== providerFilter) return false;
			if (campaignFilter !== 'all') {
				const campaign = campaigns.find((entry) => entry.id === campaignFilter);
				const campaignRunIds = new Set([
					...(campaign?.runIds ?? []),
					...(campaign?.tasks.flatMap((task) => (task.runId ? [task.runId] : [])) ?? []),
				]);
				if (
					!campaignRunIds.has(run.id) &&
					run.source !== campaignFilter &&
					run.metadata?.campaignId !== campaignFilter
				)
					return false;
			}
			return !normalizedSearch || runSearchText(run).includes(normalizedSearch);
		});
	}, [campaignFilter, campaigns, normalizedSearch, providerFilter, runs, statusFilter]);

	const filteredCampaigns = useMemo(() => {
		return campaigns.filter((campaign) => {
			if (campaignFilter !== 'all' && campaign.id !== campaignFilter) return false;
			return !normalizedSearch || campaignSearchText(campaign).includes(normalizedSearch);
		});
	}, [campaignFilter, campaigns, normalizedSearch]);

	const refreshAll = useCallback(async () => {
		await Promise.all([
			cue.refresh(),
			refreshRuns({ limit: RUN_LIMIT }),
			refreshCampaigns({ limit: CAMPAIGN_LIMIT }),
			selectedRun ? showRun(selectedRun.id) : Promise.resolve(null),
			selectedRun ? loadRunEvents(selectedRun.id) : Promise.resolve([]),
			selectedCampaign ? showCampaign(selectedCampaign.id) : Promise.resolve(null),
		]);
	}, [
		cue.refresh,
		loadRunEvents,
		refreshCampaigns,
		refreshRuns,
		selectedCampaign,
		selectedRun,
		showCampaign,
		showRun,
	]);

	const [opening, setOpening] = useState(false);
	const openInBrowser = async () => {
		setOpening(true);
		const result = await window.maestro.agentRun
			.openCentral()
			.catch((error: Error) => ({ success: false, error: error.message }));
		setOpening(false);
		if (!result.success)
			notifyToast({
				color: 'red',
				title: 'Central',
				message: result.error ?? 'A Central não iniciou.',
			});
	};

	const selectRun = useCallback(
		async (runId: string) => {
			setMissingRunMessage(null);
			await Promise.all([showRun(runId), loadRunEvents(runId)]);
			setViewMode('runs');
		},
		[loadRunEvents, showRun]
	);

	const selectCampaign = useCallback(
		async (campaignId: string) => {
			setMissingRunMessage(null);
			await showCampaign(campaignId);
			setViewMode('campaigns');
		},
		[showCampaign]
	);

	const selectTaskRun = useCallback(
		async (task: CampaignTask) => {
			if (!task.runId) return;
			const run = await showRun(task.runId);
			if (!run) {
				setMissingRunMessage(
					`Run record ${task.runId} is not recorded yet. The campaign task is still visible.`
				);
				return;
			}
			setMissingRunMessage(null);
			await loadRunEvents(task.runId);
			setViewMode('runs');
		},
		[loadRunEvents, showRun]
	);

	return createPortal(
		<div className="modal-overlay fixed inset-0 z-[542] flex items-center justify-center bg-black/60 p-2 sm:p-4">
			<div
				className="central-dialog flex h-full min-w-0 w-full max-w-[1500px] flex-col overflow-y-auto [overflow-wrap:anywhere] sm:h-[86vh] sm:w-[96vw] rounded-2xl border shadow-2xl"
				style={{
					backgroundColor: theme.colors.bgMain,
					borderColor: theme.colors.border,
					color: theme.colors.textMain,
				}}
			>
				<header
					className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:px-5 sm:py-4"
					style={{ borderColor: theme.colors.border }}
				>
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-2">
							<ListChecks className="h-5 w-5" style={{ color: theme.colors.accent }} />
							<h2 className="text-base font-semibold sm:text-lg">Central</h2>
						</div>
						<p className="mt-1 hidden text-sm md:block" style={{ color: theme.colors.textDim }}>
							{scoped
								? 'Ficha, pedidos e tentativas do grupo escolhido.'
								: 'Live work and queues across agents. Open Runs for individual attempts and background tasks.'}
						</p>
					</div>
					<div className="flex items-center gap-2">
						{!isWebDesktop() && (
							<button
								type="button"
								onClick={() => void openInBrowser()}
								disabled={opening}
								title="Todos os grupos em uma página, também com o Maestro fechado"
								className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm disabled:opacity-60"
								style={{ borderColor: theme.colors.border, color: theme.colors.textMain }}
							>
								<ExternalLink className="h-4 w-4" aria-hidden="true" />
								{opening ? 'Abrindo…' : 'Abrir no navegador'}
							</button>
						)}
						<button
							type="button"
							onClick={scoped ? () => setRevision((r) => r + 1) : refreshAll}
							aria-label="Refresh"
							className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm"
							style={{ borderColor: theme.colors.border, color: theme.colors.textMain }}
						>
							<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
							<span className="hidden sm:inline">Refresh</span>
						</button>
						<button
							type="button"
							onClick={onClose}
							className="rounded-md p-2 hover:bg-white/5"
							aria-label="Close Central"
						>
							<X className="h-5 w-5" />
						</button>
					</div>
				</header>

				<div
					className="shrink-0 border-b px-3 py-2 sm:px-5 sm:py-3"
					style={{ borderColor: theme.colors.border }}
				>
					<div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
						<span
							className="hidden text-2xs uppercase tracking-wider sm:inline"
							style={{ color: theme.colors.textDim }}
						>
							Grupo
						</span>
						<ToolbarButton
							theme={theme}
							active={viewMode === 'deliveries'}
							onClick={() => setViewMode('deliveries')}
						>
							Entregas
						</ToolbarButton>
						<ToolbarButton
							theme={theme}
							active={viewMode === 'executions'}
							onClick={() => setViewMode('executions')}
						>
							Execuções
						</ToolbarButton>
						<span
							className="ml-3 hidden text-2xs uppercase tracking-wider sm:inline"
							style={{ color: theme.colors.textDim }}
						>
							Todos
						</span>
						<ToolbarButton
							theme={theme}
							active={viewMode === 'overview'}
							onClick={() => setViewMode('overview')}
						>
							Overview
						</ToolbarButton>
						<ToolbarButton
							theme={theme}
							active={viewMode === 'runs'}
							onClick={() => setViewMode('runs')}
						>
							{scoped ? 'Runs' : `Runs (${filteredRuns.length})`}
						</ToolbarButton>
						<ToolbarButton
							theme={theme}
							active={viewMode === 'campaigns'}
							onClick={() => setViewMode('campaigns')}
						>
							{scoped ? 'Campaigns' : `Campaigns (${filteredCampaigns.length})`}
						</ToolbarButton>
						{!scoped && viewMode !== 'overview' && (
							<div
								className="ml-auto flex w-full min-w-0 sm:w-[260px] items-center gap-2 rounded-md border px-2 py-1"
								style={{ borderColor: theme.colors.border }}
							>
								<Search className="h-4 w-4" style={{ color: theme.colors.textDim }} />
								<input
									aria-label="Search AgentRun records"
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									placeholder="Search prompt, agent, repo, branch"
									className="w-full min-w-0 bg-transparent text-sm outline-none"
									style={{ color: theme.colors.textMain }}
								/>
							</div>
						)}
					</div>
					{!scoped && viewMode !== 'overview' && (
						<div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
							<select
								aria-label="Run status filter"
								value={statusFilter}
								onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
								className="min-w-0 max-w-full rounded-md border bg-transparent px-2 py-1"
								style={{ borderColor: theme.colors.border, color: theme.colors.textMain }}
							>
								<option value="all">all statuses</option>
								{AGENT_RUN_STATUSES.map((status) => (
									<option key={status} value={status}>
										status: {status}
									</option>
								))}
							</select>
							<select
								aria-label="Provider filter"
								value={providerFilter}
								onChange={(event) => setProviderFilter(event.target.value)}
								className="min-w-0 max-w-full rounded-md border bg-transparent px-2 py-1"
								style={{ borderColor: theme.colors.border, color: theme.colors.textMain }}
							>
								{providerOptions.map((provider) => (
									<option key={provider} value={provider}>
										{provider === 'all' ? 'all providers' : provider}
									</option>
								))}
							</select>
							<select
								aria-label="Campaign filter"
								value={campaignFilter}
								onChange={(event) => setCampaignFilter(event.target.value)}
								className="min-w-0 max-w-full rounded-md border bg-transparent px-2 py-1"
								style={{ borderColor: theme.colors.border, color: theme.colors.textMain }}
							>
								<option value="all">all campaigns</option>
								{campaigns.map((campaign) => (
									<option key={campaign.id} value={campaign.id}>
										{campaign.title} - {campaign.id}
									</option>
								))}
							</select>
						</div>
					)}
					{!scoped && error && (
						<span
							role="alert"
							className="rounded-md border px-2 py-1"
							style={{
								borderColor: theme.colors.error ?? '#ef4444',
								color: theme.colors.error ?? '#ef4444',
							}}
						>
							{error}
						</span>
					)}
				</div>

				{scoped ? (
					<DeliveryRequests
						theme={theme}
						revision={revision}
						executions={viewMode === 'executions'}
						onSwitch={() => setViewMode(viewMode === 'executions' ? 'deliveries' : 'executions')}
					/>
				) : viewMode === 'overview' ? (
					<RunOverview
						theme={theme}
						cue={cue}
						previousVisit={visit.previous}
						runs={runs}
						onNavigateToSession={
							onNavigateToSession
								? (id, tab) => {
										onClose();
										onNavigateToSession(id, tab);
									}
								: undefined
						}
					/>
				) : (
					<main className="grid min-h-48 shrink-0 grid-cols-1 md:flex-1 md:grid-cols-[minmax(240px,32%)_minmax(0,1fr)]">
						<aside
							className="min-h-0 min-w-0 max-h-[28vh] overflow-y-auto border-b md:max-h-none md:border-b-0 md:border-r"
							style={{ borderColor: theme.colors.border }}
						>
							<RunList theme={theme} runs={filteredRuns} onSelectRun={(id) => void selectRun(id)} />
							<CampaignList
								theme={theme}
								campaigns={filteredCampaigns}
								onSelectCampaign={(id) => void selectCampaign(id)}
							/>
						</aside>

						<section className="min-h-0 min-w-0 p-3 md:overflow-y-auto md:p-5">
							{viewMode === 'runs' ? (
								<RunDetail
									theme={theme}
									run={selectedRun}
									events={selectedRunEvents}
									onRefreshEvents={() => selectedRun && void loadRunEvents(selectedRun.id)}
									onNavigateToSession={onNavigateToSession}
									onCancel={(runId) => void cancelRun(runId)}
									onRetry={(runId) => void retryRun(runId)}
									onMerge={(runId) => void mergeRun(runId)}
									onResolveFinding={(runId, findingIndex, status) =>
										void resolveFinding(runId, findingIndex, status)
									}
								/>
							) : (
								<CampaignDetail
									theme={theme}
									campaign={selectedCampaign}
									onSelectTaskRun={selectTaskRun}
									missingRunMessage={missingRunMessage}
								/>
							)}
						</section>
					</main>
				)}
			</div>
		</div>,
		document.body
	);
}

export function AgentRunDashboardModal({
	isOpen,
	onClose,
	theme,
	onNavigateToSession,
}: AgentRunDashboardModalProps) {
	if (!isOpen) return null;
	return (
		<AgentRunDashboardBody
			theme={theme}
			onClose={onClose}
			onNavigateToSession={onNavigateToSession}
		/>
	);
}

export type { AgentRunDashboardModalProps };

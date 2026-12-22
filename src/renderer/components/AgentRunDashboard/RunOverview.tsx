import { useState } from 'react';
import type { AgentRun } from '../../../shared/agent-run';
import { isLimitError, type AgentError } from '../../../shared/types';
import type { Theme } from '../../types';
import type { UseCueReturn } from '../../hooks/useCue';
import { useSessionStore } from '../../stores/sessionStore';
import { useAutoRunResumeStore } from '../../stores/autoRunResumeStore';
import { useBatchStore } from '../../stores/batchStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { getTabDisplayName, isAiTabHidden } from '../../utils/tabHelpers';
import { formatTime, summarize } from './dashboardHelpers';

interface WorkRow {
	key: string;
	agent: string;
	sessionId?: string;
	tabId?: string;
	origin: string;
	detail: string;
	status: string;
	time?: number;
	count?: number;
	queueItemId?: string;
	canRetry?: boolean;
}

export function RunOverview({
	theme,
	cue,
	runs,
	previousVisit,
	onNavigateToSession,
}: {
	theme: Theme;
	cue: UseCueReturn;
	runs: AgentRun[];
	previousVisit: number;
	onNavigateToSession?: (sessionId: string, tabId?: string) => void;
}) {
	const [pending, setPending] = useState<string>();
	const [notice, setNotice] = useState('');
	async function control(row: WorkRow, action: 'retry' | 'remove') {
		if (!row.sessionId || !row.queueItemId || pending) return;
		setPending(row.key);
		setNotice('');
		try {
			const result = await window.maestro.agentRun.controlQueue(
				row.sessionId,
				row.queueItemId,
				action
			);
			setNotice(
				result.success
					? action === 'retry'
						? 'Retry requested'
						: 'Removed from queue'
					: (result.error ?? 'Queue changed. Check the agent.')
			);
		} catch {
			setNotice('Could not verify the action. Check the desktop queue.');
		} finally {
			setPending(undefined);
		}
	}
	const sessions = useSessionStore((s) => s.sessions);
	const batches = useBatchStore((s) => s.batchRunStates);
	const autoResume = useSettingsStore((s) => s.autoResumeOnLimit);
	const nextCheck = useBatchStore((s) => s.nextLimitCheckAt);
	const timers = useAutoRunResumeStore((s) => s.entries);
	const cueAlerts: WorkRow[] = [];
	const interrupted: WorkRow[] = [];
	const paused: WorkRow[] = [];
	const running: WorkRow[] = [];
	const waiting: WorkRow[] = [];
	const recent: WorkRow[] = [];
	const byTab = new Map<string, (typeof sessions)[number]>();
	const byId = new Map(sessions.map((s) => [s.id, s]));
	function reason(error?: AgentError, mirrored = false) {
		if (!error) return 'Paused';
		if (error.autoRetryStopped) return 'Retry cancelled · Manual resume only';
		if (!isLimitError(error)) return summarize(error.message, error.type);
		return [
			'Limit reached',
			error.limitResetAt ? 'Reset ' + formatTime(error.limitResetAt) : 'Reset unknown',
			mirrored
				? 'Managed by another client'
				: !autoResume
					? 'Auto-resume disabled'
					: nextCheck
						? 'Next coordinator check ' + formatTime(nextCheck)
						: 'Auto-resume enabled',
			'Attempts ' + (error.resumeAttemptCount ?? 0),
		].join(' · ');
	}

	for (const session of sessions) {
		const { id: sessionId, name: agent } = session;
		const batch = batches[sessionId];
		if (batch?.isRunning || batch?.errorPaused) {
			const index = batch.errorPaused
				? (batch.errorDocumentIndex ?? batch.currentDocumentIndex)
				: batch.currentDocumentIndex;
			const timer =
				!batch.mirrored && batch.errorPaused && batch.error && !isLimitError(batch.error)
					? timers[sessionId]
					: undefined;
			const progress = batch.goalMode
				? `Goal · ${batch.goalIteration ?? 0} iterations`
				: [
						batch.documents[index],
						batch.currentDocTasksTotal > 0 &&
							`${batch.currentDocTasksCompleted}/${batch.currentDocTasksTotal} tasks done`,
					]
						.filter(Boolean)
						.join(' · ');
			(batch.errorPaused ? paused : running).push({
				key: 'batch:' + sessionId,
				sessionId,
				agent,
				origin: 'Auto Run',
				time: batch.errorPaused ? batch.error?.timestamp : undefined,
				detail: [progress, batch.errorPaused ? batch.errorTaskDescription : batch.goalRationale]
					.filter(Boolean)
					.join(' · '),
				status: batch.errorPaused
					? [
							reason(batch.error, batch.mirrored),
							timer?.exhausted
								? 'Manual action required'
								: timer?.nextResumeAt
									? 'Scheduled retry ' + formatTime(timer.nextResumeAt)
									: undefined,
						]
							.filter(Boolean)
							.join(' · ')
					: batch.isStopping
						? 'Stopping'
						: 'Running',
			});
		}
		const saved = session.autoRunInterruption;
		if (saved && !batch?.isRunning && !batch?.errorPaused) {
			interrupted.push({
				key: 'interrupted:' + sessionId,
				agent,
				sessionId,
				origin: 'Auto Run',
				time: saved.at,
				detail: [
					saved.document,
					saved.goalIteration !== undefined
						? `Goal · ${saved.goalIteration} iterations`
						: saved.total > 0 && `${saved.completed}/${saved.total} tasks done`,
					saved.task,
				]
					.filter(Boolean)
					.join(' · '),
				status: `Last pause · ${saved.reason.replace(/_/g, ' ')} · Check existing work before restarting`,
			});
		}
		const tabs = [...(session.aiTabs ?? []), ...(session.orphanedThinkingTabs ?? [])];
		for (const tab of tabs) {
			byTab.set(tab.id, session);
			if (
				tab.state !== 'busy' ||
				isAiTabHidden(tab) ||
				(session.agentErrorPaused && session.agentErrorTabId === tab.id)
			)
				continue;
			running.push({
				key: 'chat:' + tab.id,
				sessionId,
				agent,
				tabId: tab.id,
				origin: 'Chat',
				detail: getTabDisplayName(tab),
				status: 'Running',
			});
		}
		if (session.agentErrorPaused) {
			const tab = tabs.find((t) => t.id === session.agentErrorTabId);
			// Never attribute a prompt from an older pause on the same tab to this error.
			const error = session.agentError;
			const captured =
				error && isLimitError(error)
					? tab?.logs.find(
							(log) =>
								log.agentError?.timestamp === error.timestamp &&
								log.recoveryAction?.tabId === tab.id
						)?.recoveryAction?.lastUserPrompt
					: undefined;
			paused.push({
				key: 'pause:' + sessionId,
				sessionId,
				agent,
				tabId: tab?.id,
				origin: 'Chat',
				detail: [tab && getTabDisplayName(tab), captured && summarize(captured)]
					.filter(Boolean)
					.join(' · '),
				time: error?.timestamp,
				status: reason(session.agentError),
			});
		}
		for (const item of session.executionQueue ?? []) {
			waiting.push({
				key: 'queue:' + item.id,
				sessionId,
				agent,
				tabId: item.tabId,
				origin: item.dispatchCallback ? 'Dispatch callback' : 'Chat',
				queueItemId: item.retrySchedule || item.dispatchCallback ? item.id : undefined,
				canRetry: !!item.retrySchedule,
				time: item.timestamp,
				detail: summarize(item.text ?? item.command, item.tabName ?? 'Queued item'),
				status: item.retrySchedule
					? [
							item.retrySchedule.reason === 'token-exhaustion'
								? 'Limit reached'
								: 'Provider unavailable',
							'Retry ' +
								(item.retrySchedule.attempt + 1) +
								' · ' +
								formatTime(item.retrySchedule.at),
						].join(' · ')
					: item.paused
						? 'On hold'
						: item.waitingForConnection
							? 'Waiting for connection'
							: 'Queued',
			});
		}
	}
	for (const source of cue.sessions) {
		const agent = source.sessionName;
		const sessionId = byId.get(source.sessionId)?.id;
		if (source.ownershipWarning)
			cueAlerts.push({
				key: 'owner:' + source.sessionId,
				origin: 'Cue',
				agent,
				sessionId,
				detail: source.ownershipWarning,
				status: 'Check subscription ownership',
			});
		for (const streak of source.failingSubscriptions ?? []) {
			cueAlerts.push({
				key: JSON.stringify([source.sessionId, streak.subscriptionName]),
				origin: 'Cue',
				agent,
				sessionId,
				detail: [streak.subscriptionName, streak.lastError && summarize(streak.lastError)]
					.filter(Boolean)
					.join(' · '),
				status: `${streak.consecutiveFailures} consecutive failures · ${streak.lastStatus}`,
				time: Date.parse(streak.lastFailedAt),
			});
		}
	}
	for (const [id, count] of Object.entries(cue.queueStatus)) {
		if (count > 0)
			waiting.push({
				key: 'cue-queue:' + id,
				sessionId: byId.get(id)?.id,
				agent: byId.get(id)?.name ?? id,
				origin: 'Cue',
				count,
				detail: count === 1 ? '1 event' : `${count} events`,
				status: 'Queued',
			});
	}
	const seenCue = new Set<string>();
	for (const run of [
		...cue.activeRuns,
		...cue.activityLog.filter((event) => event.status !== 'running'),
	]) {
		if (seenCue.has(run.runId)) continue;
		seenCue.add(run.runId);
		(run.status === 'running' ? running : recent).push({
			key: 'cue:' + run.runId,
			sessionId: byId.get(run.sessionId)?.id,
			agent: run.sessionName,
			origin: 'Cue',
			detail: [run.pipelineName, run.subscriptionName].filter(Boolean).join(' / '),
			status: run.status === 'running' ? 'Running' : run.status,
			time: Date.parse(run.endedAt || run.startedAt),
		});
	}

	// A retry is another attempt at the same message. Never infer resolution from a later, unrelated reply.
	const seen = new Set<string>();
	for (const run of [...runs].sort((a, b) => b.createdAt - a.createdAt)) {
		if (run.metadata?.activityKind !== 'reply') continue;
		const message = run.metadata.messageId;
		const key =
			run.tabId && typeof message === 'string' && message
				? JSON.stringify([run.tabId, message])
				: run.id;
		if (seen.has(key)) continue;
		seen.add(key);
		if (!['completed', 'failed', 'cancelled'].includes(run.status)) continue;
		const session = run.tabId ? byTab.get(run.tabId) : undefined;
		recent.push({
			key: 'reply:' + key,
			sessionId: session?.id,
			tabId: run.tabId,
			agent: session?.name ?? run.agentName ?? run.provider,
			origin: 'Chat',
			detail: summarize(run.prompt, 'Reply'),
			status: run.status,
			time: run.updatedAt,
		});
	}
	recent.sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
	const updates = recent.filter((row) => row.time && row.time > previousVisit);
	const failures = updates.filter(
		(row) => row.status === 'failed' || row.status === 'timeout'
	).length;
	const { colors } = theme;
	return (
		<main className="min-h-48 flex-1 overflow-y-auto p-3 sm:p-5">
			{notice && <p role="status">{notice}</p>}
			{previousVisit > 0 && updates.length > 0 && (
				<p className="mb-3 text-xs" style={{ color: colors.textDim }}>
					Since {formatTime(previousVisit)} on this device · {updates.length} recent chat / Cue
					results · {failures} failed or timed out
				</p>
			)}
			{cue.error && (
				<p role="alert" style={{ color: colors.warning }}>
					Cue data may be incomplete. {cue.error}
				</p>
			)}
			{cue.leaseBlockedReason && <p style={{ color: colors.warning }}>{cue.leaseBlockedReason}</p>}
			{!cueAlerts.length &&
				!interrupted.length &&
				!paused.length &&
				!running.length &&
				!waiting.length && (
					<p className="mb-4 text-sm">
						{cue.loading ? 'Checking activity…' : 'No live work reported.'}
					</p>
				)}
			{[
				{ title: 'Review after interruption', rows: interrupted, color: colors.warning },
				{ title: 'Cue alerts', rows: cueAlerts, color: colors.error },
				{ title: 'Paused', rows: paused, color: colors.warning },
				{ title: 'Running', rows: running, color: colors.accent },
				{ title: 'Waiting', rows: waiting, color: colors.textMain },
				{ title: 'Recent chat and Cue results', rows: recent.slice(0, 20), color: colors.textDim },
			].map(
				({ title, rows, color }) =>
					rows.length > 0 && (
						<section key={title} className="mb-5">
							<h3 className="mb-2 text-sm font-semibold" style={{ color }}>
								{title} ({rows.reduce((sum, row) => sum + (row.count ?? 1), 0)})
							</h3>
							<div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
								{rows.map((row) => (
									<article
										key={row.key}
										className="min-w-0 rounded-lg border p-3 text-sm"
										style={{ borderColor: colors.border, backgroundColor: colors.bgSidebar }}
									>
										<div className="flex flex-wrap items-center justify-between gap-1">
											<strong>
												{row.agent} · {row.origin}
											</strong>
											{row.sessionId && onNavigateToSession && (
												<button
													type="button"
													className="rounded border px-3 py-2 text-xs"
													style={{ color: colors.accent, borderColor: colors.border }}
													onClick={() => onNavigateToSession(row.sessionId!, row.tabId)}
												>
													Open agent
												</button>
											)}
										</div>
										<p className="my-1 whitespace-pre-wrap">{row.detail}</p>
										<p
											className="text-xs"
											style={{
												color:
													row.status === 'failed' || row.status === 'timeout'
														? colors.error
														: color,
											}}
										>
											{row.status}
											{row.time ? ' · ' + formatTime(row.time) : ''}
										</p>
										{row.queueItemId && (
											<div className="mt-2 flex flex-wrap gap-2">
												{row.canRetry && (
													<button
														type="button"
														disabled={!!pending}
														className="rounded border px-3 py-2"
														onClick={() => void control(row, 'retry')}
													>
														Try now
													</button>
												)}
												<button
													type="button"
													disabled={!!pending}
													className="rounded border px-3 py-2"
													onClick={() => void control(row, 'remove')}
												>
													{row.canRetry ? 'Cancel retry' : 'Mark reviewed'}
												</button>
											</div>
										)}
									</article>
								))}
							</div>
						</section>
					)
			)}
		</main>
	);
}

import { redactPrompt } from './agent-run/redact';
import type { AgentRun } from './agent-run';
import { delegationSubject } from './agentDelegation';

interface Entry {
	id: string;
	timestamp: number;
	source: string;
	text?: string;
	activityMessageId?: string;
	queuedItemId?: string;
	delegation?: {
		kind: string;
		toSessionId: string;
		toTabId?: string;
		targetMessageId?: string;
		originMessageId?: string;
		groupId?: string;
		subject: string;
		queued?: boolean;
		newTab?: boolean;
	};
}

// Stored on the session, outside the tab log budget. Only opaque references and times.
export interface DeliveryLink {
	groupId: string;
	tabId: string;
	messageId: string;
	at: number;
	sentAt: number;
	targetId: string;
	targetTabId: string;
	targetMessageId?: string;
	queued: boolean;
	callbackId?: string;
	callbackTimedOutAt?: number;
	eventId: string;
	originInferred?: boolean;
}
export interface DeliveryEvent {
	kind: 'cancelled' | 'quota';
	quotaUntil?: number;
	groupId: string;
	tabId: string;
	messageId: string;
	at: number;
}
export interface DeliveryMember {
	deliveryLinks?: DeliveryLink[];
	deliveryEvents?: DeliveryEvent[];
	id: string;
	name: string;
	groupId?: string;
	aiTabs?: { id: string; logs?: Entry[]; agentError?: { autoRetryStopped?: boolean } }[];
	executionQueue?: {
		id?: string;
		activityMessageId?: string;
		tabId?: string;
		quotaRetryAt?: number;
		retrySchedule?: { reason: string; at: number };
	}[];
}

// Derive the work graph from persisted events. Never write a plan, queue a turn,
// or expose the subject, prompt, output, file names or raw errors in this view.
export function deliveryFlow(members: DeliveryMember[], runs: AgentRun[], now: number) {
	const tabs = new Map<string, { agent: DeliveryMember; tabId: string; logs: Entry[] }>();
	for (const agent of members) {
		for (const tab of agent.aiTabs ?? []) {
			tabs.set(agent.id + '-ai-' + tab.id, { agent, tabId: tab.id, logs: tab.logs ?? [] });
		}
	}
	const links = new Map<string, DeliveryLink[]>();
	const recorded = new Set<string>();
	for (const agent of members) {
		for (const d of agent.deliveryLinks ?? []) {
			if (!agent.groupId || d.groupId !== agent.groupId) continue;
			if (recorded.has(d.eventId)) continue;
			recorded.add(d.eventId);
			const target = members.find((a) => a.id === d.targetId && a.groupId === d.groupId);
			if (!target) continue;
			const session = agent.id + '-ai-' + d.tabId;
			const key = d.targetId + '-ai-' + d.targetTabId;
			if (!tabs.has(session)) tabs.set(session, { agent, tabId: d.tabId, logs: [] });
			if (!tabs.has(key)) tabs.set(key, { agent: target, tabId: d.targetTabId, logs: [] });
			const list = links.get(session) ?? [];
			list.push(d);
			links.set(session, list);
		}
	}
	// Keep a known dispatch visible even when the destination tab has closed.
	for (const { logs, agent } of [...tabs.values()]) {
		for (const { delegation: d } of logs) {
			if (d?.kind !== 'dispatch' || !d.toTabId) continue;
			const target = members.find((a) => a.id === d.toSessionId && a.groupId === agent.groupId);
			const key = d.toSessionId + '-ai-' + d.toTabId;
			if (target && !tabs.has(key)) tabs.set(key, { agent: target, tabId: d.toTabId, logs: [] });
		}
	}
	const attempts = new Map<string, AgentRun[]>();
	const replies = new Map<string, AgentRun[]>();
	const unique = new Map<string, AgentRun>();
	for (const run of runs)
		if (!unique.has(run.id) || unique.get(run.id)!.updatedAt < run.updatedAt)
			unique.set(run.id, run);
	for (const run of unique.values()) {
		const id = run.metadata?.messageId;
		if (
			!run.sessionId ||
			!run.tabId ||
			tabs.get(run.sessionId)?.tabId !== run.tabId ||
			run.metadata?.activityKind !== 'reply' ||
			typeof id !== 'string' ||
			!id
		)
			continue;
		const sessionRuns = replies.get(run.sessionId) ?? [];
		sessionRuns.push(run);
		replies.set(run.sessionId, sessionRuns);
		const key = run.sessionId + '/' + id;
		const list = attempts.get(key) ?? [];
		list.push(run);
		attempts.set(key, list);
	}
	function step(session: string, messageId: string | undefined, link?: DeliveryLink) {
		const { agent, tabId } = tabs.get(session)!;
		const list = messageId ? (attempts.get(session + '/' + messageId) ?? []) : [];
		const tab = agent.aiTabs?.find((t) => t.id === tabId);
		const lastUser = tab?.agentError?.autoRetryStopped
			? [...(tab.logs ?? [])].reverse().find((e) => e.source === 'user')
			: undefined;
		list.sort((a, b) => a.createdAt - b.createdAt);
		const last = list.at(-1);
		const queued =
			messageId &&
			agent.executionQueue?.find(
				(q) => q.tabId === tabId && (q.activityMessageId ?? q.id) === messageId
			);
		const events = agent.deliveryEvents?.filter(
			(e) => e.groupId === agent.groupId && e.tabId === tabId && e.messageId === messageId
		);
		return {
			sentAt: link?.sentAt,
			callbackTimedOutAt: link?.callbackTimedOutAt,
			queuedAt: link?.queued ? link.sentAt : undefined,
			queueWaitMs:
				link?.queued && list.length ? Math.max(0, list[0].createdAt - link.sentAt) : undefined,
			identity: messageId ? 'confirmed' : 'unknown',
			cancelledAt: events?.find((e) => e.kind === 'cancelled')?.at,
			lastQuotaUntil: events?.filter((e) => e.kind === 'quota').pop()?.quotaUntil,
			technicalStatus: last?.status,
			runId: last?.id,
			campaignId:
				typeof last?.metadata?.campaignId === 'string' ? last.metadata.campaignId : undefined,
			agent: agent.name,
			agentId: agent.id,
			tabId,
			messageId,
			tabRetryStopped:
				(!!lastUser &&
					(lastUser.activityMessageId ?? lastUser.queuedItemId ?? lastUser.id) === messageId) ||
				undefined,
			status: events?.some((e) => e.kind === 'cancelled')
				? 'cancelled'
				: queued
					? (queued.quotaRetryAt && queued.quotaRetryAt > now) ||
						(queued.retrySchedule?.reason === 'token-exhaustion' && queued.retrySchedule.at > now)
						? 'quota'
						: 'queued'
					: (last?.status ?? 'unknown'),
			attempts: list.length,
			attemptRuns: list.map(({ id, status, createdAt, updatedAt }) => ({
				runId: id,
				status,
				createdAt,
				updatedAt,
			})),
			updatedAt: last?.updatedAt,
			artifacts: last?.artifacts?.length ?? 0,
			checksPassed: last?.checks?.filter((c) => c.status === 'passed').length ?? 0,
			checksFailed: last?.checks?.filter((c) => c.status === 'failed').length ?? 0,
		};
	}
	const requests = new Map<
		string,
		{ at: number; origin: ReturnType<typeof step>; tasks: ReturnType<typeof step>[] }
	>();
	const children = new Set<string>();
	for (const [session, tab] of tabs) {
		for (const d of links.get(session) ?? []) {
			const id = session + '/' + d.messageId;
			const request = requests.get(id) ?? {
				at: d.at,
				origin: {
					...step(session, d.messageId),
					identity: d.originInferred ? 'inferred' : 'confirmed',
				},
				tasks: [] as ReturnType<typeof step>[],
			};
			const key = d.targetId + '-ai-' + d.targetTabId;
			if (d.targetMessageId) {
				const child = key + '/' + d.targetMessageId;
				if (children.has(child)) continue;
				children.add(child);
			}
			request.tasks.push(step(key, d.targetMessageId, d));
			requests.set(id, request);
		}
		let parent: string | undefined;
		for (const entry of [...tab.logs].sort((a, b) => a.timestamp - b.timestamp)) {
			if (entry.source === 'user') {
				parent = undefined;
				if (!entry.id || entry.text?.startsWith('[Maestro dispatch callback]')) continue;
				const id = entry.activityMessageId ?? entry.queuedItemId ?? entry.id;
				parent = session + '/' + id;
				if (requests.has(parent)) continue;
				requests.set(parent, {
					at: entry.timestamp,
					origin: { ...step(session, id), identity: 'inferred' },
					tasks: [],
				});
			}
			if (recorded.has(entry.id)) continue;
			const d = entry.delegation;
			if (d?.kind !== 'dispatch' || !d.toTabId || (d.groupId && d.groupId !== tab.agent.groupId))
				continue;
			const origin = d.originMessageId ? session + '/' + d.originMessageId : parent;
			if (!origin || !requests.has(origin)) continue;
			const key = d.toSessionId + '-ai-' + d.toTabId;
			const target = tabs.get(key);
			if (!target || target.agent.groupId !== tab.agent.groupId) continue;
			// A new-tab spawn can precede its notification. A later unrelated
			// reply in a reused tab must never settle the delegated task.
			const candidates =
				d.targetMessageId || d.queued
					? []
					: target.logs.filter(
							(log) =>
								log.source === 'user' &&
								log.text &&
								d.subject &&
								Math.abs(log.timestamp - entry.timestamp) <= 5000 &&
								delegationSubject(log.text) === d.subject
						);
			const ids = new Set(
				candidates
					.map((log) => log.activityMessageId ?? log.queuedItemId ?? log.id)
					.filter((id) => attempts.has(key + '/' + id))
			);
			// Old dispatches did not store the message id. A fresh destination
			// tab belongs to that dispatch, even after its logs have gone.
			if (!d.targetMessageId && !d.queued && d.newTab && !target.logs.length) {
				for (const run of replies.get(key) ?? []) {
					const id = run.metadata?.messageId;
					if (typeof id === 'string' && Math.abs(run.createdAt - entry.timestamp) <= 5000)
						ids.add(id);
				}
			}
			const match = d.targetMessageId ?? (ids.size === 1 ? [...ids][0] : undefined);
			if (match) {
				const child = key + '/' + match;
				if (children.has(child)) continue;
				children.add(child);
			}
			requests.get(origin)!.tasks.push({
				...step(key, match),
				identity: d.targetMessageId ? 'confirmed' : match ? 'inferred' : 'unknown',
			});
		}
	}
	return [...requests]
		.filter(([, r]) => r.tasks.length)
		.map(([, r]) => {
			const steps = [r.origin, ...r.tasks];
			let next = 'Conferir evidências e aceite antes de encerrar.';
			if (
				steps.some((t) => t.tabRetryStopped || t.status === 'cancelled' || t.status === 'discarded')
			)
				next = 'Preservar o cancelamento. Aguardar nova decisão.';
			else if (steps.some((t) => t.status === 'quota' || t.status === 'queued'))
				next = 'Conferir a fila existente. Não reenviar.';
			else if (
				r.tasks.some(
					(t) =>
						t.callbackTimedOutAt !== undefined &&
						['unknown', 'running', 'waiting', 'fixing'].includes(t.status)
				)
			)
				next = 'Prazo de retorno esgotado. Conferir a aba e a execução antes de reenviar.';
			else if (steps.some((t) => t.identity !== 'confirmed'))
				next = 'Vínculo incerto. Conferir os identificadores. Não reenviar.';
			else if (steps.some((t) => t.status === 'failed' || t.checksFailed))
				next = 'Conferir falhas e resultados parciais nas execuções.';
			else if (steps.some((t) => ['running', 'waiting', 'fixing'].includes(t.status)))
				next = 'Conferir a atividade em andamento. Não reenviar.';
			else if (steps.some((t) => t.status === 'unknown'))
				next = 'Entrega incerta. Conferir os vínculos. Não reenviar.';
			return {
				...r,
				groupId: tabs.get(r.origin.agentId + '-ai-' + r.origin.tabId)?.agent.groupId,
				next,
				delivery: 'unconfirmed' as const,
				humanDecision: 'unknown' as const,
			};
		})
		.sort((a, b) => b.at - a.at);
}

// The same bounded projection backs the local board, CLI and desktop.
export function recentDeliveryRequests(
	members: DeliveryMember[],
	groupId: string,
	runs: AgentRun[],
	now: number
) {
	if (!groupId) return [];
	return deliveryFlow(
		members.filter((member) => member.groupId === groupId),
		runs,
		now
	)
		.slice(0, 20)
		.map((request) => {
			for (const step of [request.origin, ...request.tasks]) {
				if (request.origin.identity !== 'confirmed' || step.identity !== 'confirmed')
					step.attemptRuns = [];
			}
			return request;
		});
}

export function redactOperationValue(_key: string, value: unknown) {
	return typeof value === 'string'
		? (redactPrompt(value.replace(/(?:https?|wss?):\/\/[^\s]+/gi, '[link privado]')) ?? '')
		: value;
}

// Fresh local chats get references only. No transcript text or provider output
// crosses into a system prompt, and a past dispatch never grants permission.
export function deliveryContinuity(
	members: DeliveryMember[],
	agentId: string,
	tabId: string,
	readRuns: (options: { includeDeliveryAttempts: true }) => AgentRun[]
) {
	const owner = members.find((a) => a.id === agentId);
	if (
		!owner?.groupId ||
		(!owner.deliveryLinks?.some((d) => d.groupId === owner.groupId && d.tabId !== tabId) &&
			!owner.aiTabs?.some(
				(t) => t.id !== tabId && t.logs?.some((e) => e.delegation?.kind === 'dispatch')
			))
	)
		return '';
	const group = members.filter((a) => a.groupId === owner.groupId);

	const requests = deliveryFlow(group, readRuns({ includeDeliveryAttempts: true }), Date.now())
		.filter((r) => r.origin.agentId === agentId && r.origin.tabId !== tabId && r.tasks.length)
		.slice(0, 3);
	if (!requests.length) return '';
	const safeId = (value: string) => (/^[a-zA-Z0-9_-]{1,100}$/.test(value) ? value : '?');
	const refs = requests.map((r) => ({
		at: Number.isFinite(r.at) ? r.at : undefined,
		origin: safeId(r.origin.tabId),
		message: safeId(r.origin.messageId ?? ''),
		identity: r.origin.identity,
		tabRetryStopped: r.origin.tabRetryStopped,
		tasks: r.tasks.slice(0, 8).map((t) => ({
			agent: safeId(t.agentId),
			tab: safeId(t.tabId),
			message: t.messageId && safeId(t.messageId),
			identity: t.identity,
			status: t.status,
			tabRetryStopped: t.tabRetryStopped,
			attempts: t.attempts,
			failedChecks: t.checksFailed,
		})),
	}));
	return (
		'\n\n## Prior dispatch references (historical only)\n' +
		'Only use these if the current request concerns earlier work. Official plans, pauses, cancellations and human decisions take priority. Inferred identities are uncertain. Never resend or resume based on these references. Process completion does not establish delivery or acceptance. Check current state and evidence first.\n' +
		JSON.stringify(refs)
	);
}

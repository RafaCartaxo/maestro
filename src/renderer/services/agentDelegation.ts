/**
 * agentDelegation - mark an agent's own hand-offs in its transcript.
 *
 * When an agent runs `maestro-cli dispatch` or `maestro-cli ask` from its shell,
 * the conversation that did it gets a pill naming the agent the work or question
 * went to - the same fact a typed `@mention` shows through its reply's
 * attribution header. How the caller and its tab are identified in the first
 * place is described in `src/shared/agentDelegation.ts`.
 *
 * The entry is a self-contained card (`isSelfContainedCard`), so streamed agent
 * output that arrives after it starts a new entry instead of being appended to
 * the pill. It raises no unread and moves no focus: it records what the agent
 * did, it does not ask for attention.
 */

import { updateSessionWith, updateAiTab, useSessionStore } from '../stores/sessionStore';
import { getActiveTab } from '../utils/tabHelpers';
import { generateId } from '../utils/ids';
import { delegationSubject } from '../../shared/agentDelegation';
import type { AgentDelegationNotice } from '../../shared/agentDelegation';
import type { AITab, LogEntry, Session } from '../types';

type DelegationRecord = NonNullable<LogEntry['delegation']>;

/** Where a recorded pill lives, so an `ask` can settle it when the answer lands. */
export interface DelegationEntryRef {
	sessionId: string;
	tabId: string;
	entryId: string;
}

/** How a pending `ask` ended. */
export interface DelegationOutcome {
	status: 'done' | 'error' | 'canceled';
	error?: string;
	/** The consult tab that holds the exchange, learned only once it completes. */
	toTabId?: string;
}

/**
 * The tab whose turn ran the command.
 *
 * A named tab is authoritative: if it has since closed, the conversation that
 * delegated is gone and the pill has nowhere true to go, so nothing is returned
 * rather than guessing a different tab. Without a name (a shell spawned before
 * the identity was stamped, or an explicit `ask --from`), the command ran during
 * a turn, so a lone busy tab is the one that ran it; failing that, the active tab.
 */
export function resolveDelegationSourceTab(
	session: Session,
	fromTabId?: string
): AITab | undefined {
	if (fromTabId) return session.aiTabs.find((tab) => tab.id === fromTabId);
	const busy = session.aiTabs.filter((tab) => tab.state === 'busy');
	if (busy.length === 1) return busy[0];
	return getActiveTab(session) ?? undefined;
}

/** Pure: the transcript entry for one hand-off. Exported for unit testing. */
export function buildDelegationLogEntry(
	notice: AgentDelegationNotice,
	target: Pick<Session, 'id' | 'name' | 'toolType'>,
	status?: DelegationRecord['status']
): LogEntry {
	const subject = delegationSubject(notice.prompt);
	const delegation: DelegationRecord = {
		...(notice.targetMessageId && { targetMessageId: notice.targetMessageId }),
		kind: notice.kind,
		toSessionId: target.id,
		...(notice.targetTabId ? { toTabId: notice.targetTabId } : {}),
		toAgentName: target.name,
		toToolType: target.toolType,
		subject,
		...(notice.newTab ? { newTab: true } : {}),
		...(notice.queued ? { queued: true } : {}),
		...(status ? { status } : {}),
	};
	const verb = notice.kind === 'ask' ? 'Asked' : 'Delegated to';
	return {
		id: generateId(),
		timestamp: Date.now(),
		source: 'system',
		// Plain-text fallback, and what cross-tab search matches on.
		text: subject ? `${verb} ${target.name}: ${subject}` : `${verb} ${target.name}`,
		delegation,
	};
}

/**
 * Append a hand-off pill to the caller's transcript. Pass `pending` for an `ask`
 * that is still waiting on its answer. Returns where the pill landed, or null
 * when the caller, its tab, or the target no longer exists.
 */
export function recordAgentDelegation(
	notice: AgentDelegationNotice,
	options: { pending?: boolean } = {}
): DelegationEntryRef | null {
	const { sessions } = useSessionStore.getState();
	const caller = sessions.find((s) => s.id === notice.fromSessionId);
	const target = sessions.find((s) => s.id === notice.targetSessionId);
	if (!caller || !target) return null;
	if (notice.callbackTimedOutAt !== undefined) {
		if (!notice.callbackId || !caller.groupId || caller.groupId !== target.groupId) return null;
		updateSessionWith(caller.id, (s) => ({
			...s,
			deliveryLinks: s.deliveryLinks?.map((link) =>
				link.groupId === s.groupId &&
				link.callbackId === notice.callbackId &&
				link.targetId === target.id &&
				link.targetTabId === notice.targetTabId &&
				link.callbackTimedOutAt === undefined
					? { ...link, callbackTimedOutAt: notice.callbackTimedOutAt }
					: link
			),
		}));
		return null;
	}
	// A confirmed receipt may name the caller inside the same group.
	const delegatedFrom =
		caller.groupId && caller.groupId === target.groupId ? caller.name : undefined;
	if (notice.kind === 'dispatch' && notice.targetTabId && notice.targetMessageId) {
		updateSessionWith(target.id, (session) => ({
			...session,
			executionQueue: session.executionQueue.map((item) =>
				item.tabId === notice.targetTabId && item.id === notice.targetMessageId
					? { ...item, delegated: true, delegatedFrom }
					: item
			),
			aiTabs: session.aiTabs.map((targetTab) =>
				targetTab.id !== notice.targetTabId
					? targetTab
					: {
							...targetTab,
							logs: targetTab.logs.map((log) =>
								log.source === 'user' &&
								(log.activityMessageId ?? log.queuedItemId ?? log.id) === notice.targetMessageId
									? { ...log, delegated: true, delegatedFrom }
									: log
							),
						}
			),
		}));
	}
	const tab = resolveDelegationSourceTab(caller, notice.fromTabId);
	if (!tab) return null;

	const entry = buildDelegationLogEntry(notice, target, options.pending ? 'pending' : undefined);
	if (
		entry.delegation &&
		notice.kind === 'dispatch' &&
		caller.groupId &&
		caller.groupId === target.groupId
	) {
		const link = entry.delegation;
		link.groupId = caller.groupId;
		const origin = [...tab.logs]
			.reverse()
			.find(
				(log) =>
					log.source === 'user' &&
					(!notice.fromMessageId ||
						(log.activityMessageId ?? log.queuedItemId ?? log.id) === notice.fromMessageId)
			);
		if (!origin?.text?.startsWith('[Maestro dispatch callback]')) {
			link.originMessageId =
				notice.fromMessageId ?? origin?.activityMessageId ?? origin?.queuedItemId ?? origin?.id;
			if (link.originMessageId && notice.targetTabId && notice.fromTabId) {
				const record = {
					groupId: caller.groupId,
					tabId: tab.id,
					messageId: link.originMessageId,
					at: origin?.timestamp ?? entry.timestamp,
					sentAt: entry.timestamp,
					targetId: target.id,
					targetTabId: notice.targetTabId,
					targetMessageId: notice.targetMessageId,
					queued: !!notice.queued,
					eventId: entry.id,
					...(notice.callbackId && { callbackId: notice.callbackId }),
					...(!notice.fromMessageId && { originInferred: true }),
				};
				const previous = caller.deliveryLinks ?? [];
				const duplicate = previous.find(
					(d) =>
						record.targetMessageId &&
						d.groupId === record.groupId &&
						d.targetId === record.targetId &&
						d.targetTabId === record.targetTabId &&
						d.targetMessageId === record.targetMessageId
				);
				if (duplicate) return { sessionId: caller.id, tabId: tab.id, entryId: duplicate.eventId };
				updateSessionWith(caller.id, (s) => ({
					...s,
					deliveryLinks: [...previous, record],
					aiTabs: s.aiTabs.map((t) => (t.id === tab.id ? { ...t, logs: [...t.logs, entry] } : t)),
				}));
				return { sessionId: caller.id, tabId: tab.id, entryId: entry.id };
			}
		}
	}
	updateAiTab(caller.id, tab.id, (t) => ({ ...t, logs: [...t.logs, entry] }));
	return { sessionId: caller.id, tabId: tab.id, entryId: entry.id };
}

/** Settle a pending `ask` pill once its consult ends. No-op if the tab or entry is gone. */
export function settleAgentDelegation(ref: DelegationEntryRef, outcome: DelegationOutcome): void {
	updateAiTab(ref.sessionId, ref.tabId, (tab) => {
		const index = tab.logs.findIndex((log) => log.id === ref.entryId);
		const entry = index === -1 ? undefined : tab.logs[index];
		if (!entry?.delegation) return tab;
		const logs = tab.logs.slice();
		logs[index] = {
			...entry,
			delegation: {
				...entry.delegation,
				status: outcome.status,
				...(outcome.error ? { error: outcome.error } : {}),
				...(outcome.toTabId ? { toTabId: outcome.toTabId } : {}),
			},
		};
		return { ...tab, logs };
	});
}

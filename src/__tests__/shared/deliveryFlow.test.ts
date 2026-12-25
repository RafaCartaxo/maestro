import { describe, expect, it, vi } from 'vitest';
import type { AgentRun } from '../../shared/agent-run';
import {
	deliveryContinuity,
	deliveryFlow,
	recentDeliveryRequests,
	type DeliveryMember,
} from '../../shared/deliveryFlow';

const origin = { id: 'm', timestamp: 10, source: 'user', text: 'secret request' };
const dispatch = {
	id: 'd',
	timestamp: 20,
	source: 'system',
	delegation: { kind: 'dispatch', toSessionId: 'qa', toTabId: 'b', subject: 'private task' },
};
const target = { id: 'task', timestamp: 21, source: 'user', text: 'private task' };
const members: DeliveryMember[] = [
	{ id: 'lead', name: 'Lead', groupId: 'g', aiTabs: [{ id: 'a', logs: [origin, dispatch] }] },
	{ id: 'qa', name: 'QA', groupId: 'g', aiTabs: [{ id: 'b', logs: [target] }] },
];
const run: AgentRun = {
	id: 'one',
	sessionId: 'qa-ai-b',
	tabId: 'b',
	metadata: { activityKind: 'reply', messageId: 'task' },
	createdAt: 22,
	updatedAt: 23,
	status: 'failed',
	provider: 'codex',
	artifacts: [{ path: 'private file' }],
	checks: [{ name: 'private check', status: 'failed' }],
	reviews: [],
	touchedFiles: [],
};

describe('delivery continuity', () => {
	it('keeps the timeout separate from a later result without exposing the callback id', () => {
		const lead = {
			...members[0],
			deliveryLinks: [
				{
					groupId: 'g',
					tabId: 'a',
					messageId: 'm',
					at: 10,
					sentAt: 20,
					targetId: 'qa',
					targetTabId: 'b',
					targetMessageId: 'task',
					queued: false,
					eventId: 'd',
					callbackId: 'private-callback',
					callbackTimedOutAt: 30,
				},
			],
		};
		const read = (status: AgentRun['status']) =>
			recentDeliveryRequests(
				[lead, members[1]],
				'g',
				[{ ...run, status, checks: [], updatedAt: 40 }],
				50
			)[0];
		expect(read('running').next).toContain('Prazo de retorno');
		const done = read('completed');
		expect(done.tasks[0]).toMatchObject({
			callbackTimedOutAt: 30,
			status: 'completed',
			attempts: 1,
		});
		expect(done.next).not.toContain('Prazo de retorno');
		expect(JSON.stringify(done)).not.toContain('private-callback');
	});
	it('does not offer inferred text and time matches as verified attempts', () => {
		const [request] = recentDeliveryRequests(members, 'g', [run], 100);
		expect(request.tasks[0]).toMatchObject({ identity: 'inferred', attempts: 1, attemptRuns: [] });
		expect(request.next).toContain('Não reenviar');
	});
	it('keeps an unidentified receipt uncertain even when the text and timing match', () => {
		const link = {
			groupId: 'g',
			tabId: 'a',
			messageId: 'm',
			at: 10,
			sentAt: 20,
			targetId: 'qa',
			targetTabId: 'b',
			eventId: 'd',
			queued: false,
		};
		const lead = { ...members[0], deliveryLinks: [link, link] };
		const flow = deliveryFlow([lead, members[1]], [run], 100);
		expect(flow).toHaveLength(1);
		expect(flow[0].tasks).toMatchObject([{ identity: 'unknown', attempts: 0, status: 'unknown' }]);
		expect(flow[0].next).toContain('Não reenviar');
		expect(deliveryFlow([members[1]], [run], 100)).toEqual([]);
	});
	it('keeps a later cancellation on the same tab separate from the original result', () => {
		const qa = {
			...members[1],
			aiTabs: [
				{
					id: 'b',
					logs: [target, { ...target, id: 'later', timestamp: 9001 }],
					agentError: { autoRetryStopped: true },
				},
			],
		};
		const [request] = deliveryFlow([members[0], qa], [run], 10000);
		expect(request.tasks[0]).toMatchObject({ identity: 'inferred', status: 'failed', attempts: 1 });
		expect(request.tasks[0].tabRetryStopped).toBeUndefined();
		expect(request.next).toContain('incerto');
	});
	it('keeps a closed legacy destination, refusing to infer a result from a later turn', () => {
		const link = { ...dispatch, delegation: { ...dispatch.delegation, newTab: true } };
		const group = [
			{ ...members[0], aiTabs: [{ id: 'a', logs: [origin, link] }] },
			{ ...members[1], aiTabs: [] },
		];
		const later = {
			...run,
			createdAt: 9000,
			status: 'completed' as const,
			metadata: { activityKind: 'reply', messageId: 'other' },
		};
		expect(deliveryFlow(group, [run, later], 10000)[0].tasks[0].status).toBe('failed');
		expect(deliveryFlow(group, [later], 10000)[0].tasks[0].status).toBe('unknown');
	});
	it('links the original request to a task, isolating other groups, helpers and later replies', () => {
		const flow = deliveryFlow(
			members,
			[
				run,
				{ ...run, status: 'completed', metadata: { activityKind: 'synopsis', messageId: 'task' } },
				{ ...run, status: 'completed', metadata: { activityKind: 'reply', messageId: 'other' } },
			],
			100
		);
		expect(flow).toHaveLength(1);
		expect(flow[0].tasks).toMatchObject([
			{ status: 'failed', attempts: 1, checksFailed: 1, artifacts: 1 },
		]);
		expect(JSON.stringify(flow)).not.toMatch(/secret|private/);
		expect(
			deliveryFlow([members[0], { ...members[1], groupId: 'other' }], [run], 100).some(
				(r) => r.tasks.length
			)
		).toBe(false);
	});
	it('preserves an explicit queue link through retries and a cancellation', () => {
		const linked = {
			...dispatch,
			delegation: {
				...dispatch.delegation,
				queued: true,
				targetMessageId: 'task',
				originMessageId: 'm',
				groupId: 'g',
			},
		};
		const lead = { ...members[0], aiTabs: [{ id: 'a', logs: [origin, linked] }] };
		const qa = {
			...members[1],
			executionQueue: [{ id: 'queued', activityMessageId: 'task', tabId: 'b', quotaRetryAt: 120 }],
		};
		expect(deliveryFlow([lead, qa], [run], 100)[0].tasks[0].status).toBe('quota');
		const stopped = {
			...members[1],
			aiTabs: [{ id: 'b', logs: [target], agentError: { autoRetryStopped: true } }],
		};
		const flow = deliveryFlow(
			[lead, stopped],
			[run, { ...run, id: 'retry', createdAt: 35, status: 'cancelled' }],
			130
		);
		expect(flow[0].tasks[0]).toMatchObject({
			attempts: 2,
			status: 'cancelled',
			tabRetryStopped: true,
		});
	});
	it('does not guess a result for ambiguous legacy dispatches or a callback', () => {
		const second = { ...target, id: 'also' };
		const qa = { ...members[1], aiTabs: [{ id: 'b', logs: [target, second] }] };
		const flow = deliveryFlow(
			[members[0], qa],
			[run, { ...run, id: 'two', metadata: { activityKind: 'reply', messageId: 'also' } }],
			100
		);
		expect(flow.find((r) => r.tasks.length)?.tasks[0].status).toBe('unknown');
		const callback = { ...origin, text: '[Maestro dispatch callback]\nprivate' };
		expect(
			deliveryFlow(
				[{ ...members[0], aiTabs: [{ id: 'a', logs: [callback, dispatch] }] }, members[1]],
				[],
				100
			)
		).toEqual([]);
	});
	it('only supplies bounded historical references to the delegating agent in another tab', () => {
		const read = vi.fn(() => [run]);
		expect(deliveryContinuity(members, 'qa', 'new', read)).toBe('');
		expect(deliveryContinuity(members, 'lead', 'a', read)).toBe('');
		expect(read).not.toHaveBeenCalled();
		const context = deliveryContinuity(members, 'lead', 'new', read);
		expect(context).toContain('Never resend');
		expect(context).toContain('"status":"failed"');
		expect(context).not.toMatch(/private|secret/);
	});
});

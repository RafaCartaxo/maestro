/**
 * @file agent-run-store-concurrency.test.ts
 * @description Store write-safety tests (F0): the locked mutators must persist
 * every record without dropping the loser of an interleaved read-modify-write.
 * Uses a real temp MAESTRO_USER_DATA dir + real fs (not fs mocks) so the writes
 * go through the actual withStoreLock + atomicWriteJson path and round-trip
 * through the real readers on disk.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
	appendAgentRunEvent,
	readAgentRunEvents,
	readAgentRuns,
	readCampaigns,
	upsertAgentRun,
	writeAgentRuns,
	writeCampaigns,
	type AgentRun,
	type AgentRunEvent,
	type Campaign,
} from '../../../cli/services/agent-run-store';

const AGENT_RUN_EVENTS_FILE = 'maestro-agent-run-events.jsonl';

let tmpDir: string;
let prevEnv: string | undefined;

beforeEach(() => {
	prevEnv = process.env.MAESTRO_USER_DATA;
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-run-store-conc-'));
	process.env.MAESTRO_USER_DATA = tmpDir;
});

afterEach(() => {
	if (prevEnv === undefined) delete process.env.MAESTRO_USER_DATA;
	else process.env.MAESTRO_USER_DATA = prevEnv;
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

const run = (overrides: Partial<AgentRun> = {}): AgentRun => ({
	id: 'run-1',
	createdAt: 100,
	updatedAt: 100,
	provider: 'claude-code',
	status: 'queued',
	artifacts: [],
	touchedFiles: [],
	checks: [],
	reviews: [],
	...overrides,
});

const event = (overrides: Partial<AgentRunEvent> = {}): AgentRunEvent => ({
	id: 'event-1',
	runId: 'run-1',
	timestamp: 200,
	type: 'status',
	...overrides,
});

const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
	id: 'campaign-1',
	title: 'Campaign One',
	createdAt: 100,
	updatedAt: 100,
	status: 'queued',
	runIds: [],
	tasks: [],
	...overrides,
});

describe('agent-run store write-safety', () => {
	it('persists two sequential upserts of different run ids without dropping either', () => {
		// The classic lost-update shape: the second upsert must re-read the snapshot
		// the first one committed, not an empty in-memory baseline.
		upsertAgentRun(run({ id: 'run-a' }));
		upsertAgentRun(run({ id: 'run-b' }));

		const ids = readAgentRuns()
			.map((entry) => entry.id)
			.sort();
		expect(ids).toEqual(['run-a', 'run-b']);
	});

	it('appends events for two different runs: both JSONL lines land and each snapshot updates', () => {
		writeAgentRuns([
			run({ id: 'run-a', status: 'running', updatedAt: 100 }),
			run({ id: 'run-b', status: 'running', updatedAt: 100 }),
		]);

		appendAgentRunEvent(
			event({ id: 'ev-a', runId: 'run-a', type: 'status', status: 'completed', timestamp: 500 })
		);
		appendAgentRunEvent(
			event({ id: 'ev-b', runId: 'run-b', type: 'status', status: 'failed', timestamp: 600 })
		);

		// The JSONL append is additive: both lines survive on disk in order.
		const rawLines = fs
			.readFileSync(path.join(tmpDir, AGENT_RUN_EVENTS_FILE), 'utf-8')
			.trim()
			.split('\n');
		expect(rawLines.map((line) => (JSON.parse(line) as AgentRunEvent).id)).toEqual([
			'ev-a',
			'ev-b',
		]);

		// Each run's events are retrievable independently through the public reader.
		expect(readAgentRunEvents('run-a').map((e) => e.id)).toEqual(['ev-a']);
		expect(readAgentRunEvents('run-b').map((e) => e.id)).toEqual(['ev-b']);

		// Each run snapshot picked up its own event's status + timestamp, no cross-talk.
		const runs = new Map(readAgentRuns().map((entry) => [entry.id, entry]));
		expect(runs.get('run-a')).toMatchObject({ status: 'completed', updatedAt: 500 });
		expect(runs.get('run-b')).toMatchObject({ status: 'failed', updatedAt: 600 });
	});

	it('round-trips writeAgentRuns full-snapshot writes through readAgentRuns', () => {
		writeAgentRuns([
			run({ id: 'run-a', status: 'running', updatedAt: 10 }),
			run({ id: 'run-b', status: 'completed', updatedAt: 20 }),
		]);

		const persisted = new Map(readAgentRuns().map((entry) => [entry.id, entry]));
		expect([...persisted.keys()].sort()).toEqual(['run-a', 'run-b']);
		expect(persisted.get('run-a')).toMatchObject({ status: 'running', updatedAt: 10 });
		expect(persisted.get('run-b')).toMatchObject({ status: 'completed', updatedAt: 20 });
	});

	it('round-trips writeCampaigns full-snapshot writes through readCampaigns', () => {
		writeCampaigns([
			campaign({ id: 'campaign-a', title: 'Alpha', status: 'running', updatedAt: 10 }),
			campaign({ id: 'campaign-b', title: 'Beta', status: 'complete', updatedAt: 20 }),
		]);

		const persisted = new Map(readCampaigns().map((entry) => [entry.id, entry]));
		expect([...persisted.keys()].sort()).toEqual(['campaign-a', 'campaign-b']);
		expect(persisted.get('campaign-a')).toMatchObject({ title: 'Alpha', status: 'running' });
		expect(persisted.get('campaign-b')).toMatchObject({ title: 'Beta', status: 'complete' });
	});
});

it('keeps 13 distinct reply attempts across both retention windows and replay', async () => {
	const { deliveryFlow, recentDeliveryRequests } = await import('../../../shared/deliveryFlow');
	const attempts = Array.from({ length: 13 }, (_, i) =>
		run({
			id: 'reply-' + i,
			sessionId: 'qa-ai-b',
			tabId: 'b',
			metadata: { activityKind: 'reply', messageId: 'task', secret: 'private' },
			createdAt: i + 1,
			updatedAt: i + 1,
			status: i === 12 ? 'completed' : 'failed',
		})
	);
	const filler = Array.from({ length: 4000 }, (_, i) =>
		run({ id: 'other-' + i, status: 'completed', updatedAt: 100 + i })
	);
	const lead = {
		id: 'lead',
		name: 'Lead',
		groupId: 'g',
		deliveryLinks: [
			{
				groupId: 'g',
				tabId: 'a',
				messageId: 'm',
				at: 1,
				sentAt: 2,
				targetId: 'qa',
				targetTabId: 'b',
				targetMessageId: 'task',
				eventId: 'd',
				queued: false,
			},
		],
	};
	const qa = { id: 'qa', name: 'QA', groupId: 'g' };
	writeAgentRuns([...attempts, ...filler]);
	expect(readAgentRuns()).toHaveLength(4000);
	expect(
		deliveryFlow([lead, qa], readAgentRuns({ includeDeliveryAttempts: true }), 5000)[0].tasks[0]
			.attempts
	).toBe(13);
	expect(fs.readFileSync(path.join(tmpDir, 'maestro-agent-runs.1.json'), 'utf8')).not.toContain(
		'private'
	);
	upsertAgentRun(attempts[0]);
	const runs = readAgentRuns({ includeDeliveryAttempts: true });
	const [request] = recentDeliveryRequests([lead, qa], 'g', runs, 5000);
	expect(request.tasks[0].attemptRuns.map((r) => r.runId)).toEqual(attempts.map((r) => r.id));
	expect(request.tasks[0]).toMatchObject({
		attempts: 13,
		status: 'completed',
		runId: 'reply-12',
	});
	expect(deliveryFlow([lead, { ...qa, groupId: 'other' }], runs, 5000)).toEqual([]);
	expect(
		deliveryFlow(
			[
				lead,
				{
					...qa,
					deliveryEvents: [
						{ kind: 'cancelled', groupId: 'g', tabId: 'b', messageId: 'task', at: 19 },
					],
				},
			],
			runs,
			5000
		)[0].tasks[0]
	).toMatchObject({ attempts: 13, status: 'cancelled' });
});

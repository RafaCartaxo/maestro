import { describe, expect, it } from 'vitest';
import { attributeResources } from '../../../cli/services/operations-resources';

function proc(pid: number, parent: number, agentId?: string, tabId?: string) {
	return { pid, parent, start: String(pid), agentId, tabId, ticks: 10, rssBytes: 100 };
}

describe('operations resource attribution', () => {
	it('groups descendants, splits tabs and excludes the collector and unknown processes', () => {
		const entries = [
			proc(1, 0),
			proc(2, 1, 'a', 't'),
			proc(3, 2),
			proc(4, 2, 'a', 't'),
			proc(5, 1, 'a', 'u'),
			proc(6, 2, 'a', 't'),
			proc(7, 6),
			proc(8, 1),
		];
		const before = { now: 0, totalTicks: 100, processes: new Map(entries.map((p) => [p.pid, p])) };
		const after = {
			now: 350,
			totalTicks: 200,
			processes: new Map(entries.map((p) => [p.pid, { ...p, ticks: 12 }])),
		};
		expect(attributeResources(before, after, [], 6)).toEqual([
			{
				agentId: 'a',
				tabId: 't',
				executionId: '2:2',
				source: 'environment',
				processes: 3,
				rssBytes: 300,
				cpuPercent: 6,
			},
			{
				agentId: 'a',
				tabId: 'u',
				executionId: '5:5',
				source: 'environment',
				processes: 1,
				rssBytes: 100,
				cpuPercent: 2,
			},
		]);
	});
	it('keeps an explicitly different child agent separate from a registered CLI tree', () => {
		const entries = [
			proc(1, 0, 'caller', 'original'),
			proc(2, 1, 'caller', 'original'),
			proc(3, 1, 'other', 'separate'),
			proc(4, 3),
		];
		const sample = { now: 0, totalTicks: 100, processes: new Map(entries.map((p) => [p.pid, p])) };
		const activity = {
			sessionId: 'target',
			pid: 1,
			startToken: '1',
			startedAt: 0,
			playbookId: 'p',
			playbookName: 'P',
		};
		const result = attributeResources(sample, { ...sample, totalTicks: 200 }, [activity], 99);
		expect(result).toMatchObject([
			{ agentId: 'target', source: 'cli', processes: 2, rssBytes: 200 },
			{ agentId: 'other', tabId: 'separate', source: 'environment', processes: 2, rssBytes: 200 },
		]);
	});

	it('leaves a tree unattributed if two agents claim the same CLI process', () => {
		const entries = [proc(1, 0), proc(2, 1)];
		const sample = { now: 0, totalTicks: 100, processes: new Map(entries.map((p) => [p.pid, p])) };
		const activities = ['a', 'b'].map((sessionId) => ({
			sessionId,
			pid: 1,
			startToken: '1',
			startedAt: 0,
			playbookId: 'p',
			playbookName: 'P',
		}));
		expect(attributeResources(sample, sample, activities, 99)).toEqual([]);
	});

	it('uses verified CLI registration and refuses CPU across reused PIDs', () => {
		const entries = [proc(1, 0), proc(2, 1, 'caller'), proc(3, 2, 'caller'), proc(4, 1)];
		const before = { now: 0, totalTicks: 100, processes: new Map(entries.map((p) => [p.pid, p])) };
		const after = {
			now: 350,
			totalTicks: 200,
			processes: new Map(entries.map((p) => [p.pid, p.pid === 3 ? { ...p, start: '10' } : p])),
		};
		const activities = [
			{
				sessionId: 'target',
				pid: 2,
				startToken: '2',
				startedAt: 0,
				playbookId: 'p',
				playbookName: 'P',
			},
			{
				sessionId: 'stale',
				pid: 4,
				startToken: 'wrong',
				startedAt: 0,
				playbookId: 'p',
				playbookName: 'P',
			},
		];
		expect(attributeResources(before, after, activities, 99)).toEqual([
			{
				agentId: 'target',
				executionId: '2:2',
				source: 'cli',
				tabId: undefined,
				processes: 2,
				rssBytes: 200,
				cpuPercent: undefined,
			},
		]);
	});
});

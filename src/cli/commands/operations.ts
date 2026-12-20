import { readFileSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { cpus, freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import { isLinux } from '../../shared/platformDetection';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
	forEachMarkdownLine,
	CHECKED_TASK_COUNT_REGEX,
	UNCHECKED_TASK_REGEX,
} from '../../shared/markdownTaskScan';
import { findHaltMarker, findPendingHitlGate } from '../../shared/autorunMarkers';
import { findActiveModelHint } from '../../shared/autorunModelHints';
import { resolveTurnSettings } from '../../shared/autorunTurnSettings';
import { formatDurationHuman } from '../../shared/formatters';
import { historySummaryLine } from '../../shared/history';
import type { PlanUsageReport } from '../../shared/usageDashboardReads';
import { sampleOperationsResources } from '../services/operations-resources';
import { readHistory, readSessions } from '../services/storage';
import { withMaestroClient } from '../services/maestro-client';
import { resolveCliPath } from '../utils/parse';
import type { AutoRunStatusState } from './auto-run-control';
import type { CueActivityEntry } from './cue-control';
import { readLiveAgentRuns } from '../services/agent-run-store';
import type { AgentRun } from '../../shared/agent-run';
import type { DesktopTabEntry } from '../../shared/desktopTabs';
import type { SessionInfo, UsageStats } from '../../shared/types';
import { estimateContextUsage } from '../../main/parsers/usage-aggregator';
import page from './operations.html?raw';

interface ProjectBrief {
	name: string;
	groupId: string;
	owner: string;
	objective: string;
	note: string;
	next: string;
	reviewed: string;
	acceptance: string;
	document?: string;
	evidence: string[];
}

function readBoard(path: string): ProjectBrief[] {
	const projects = JSON.parse(readFileSync(path, 'utf8'));
	if (
		!Array.isArray(projects) ||
		!projects.length ||
		!projects.every(
			(p) =>
				p &&
				['name', 'groupId', 'owner', 'objective', 'note', 'next', 'reviewed', 'acceptance'].every(
					(key) => typeof p[key] === 'string' && p[key].trim()
				) &&
				(p.document === undefined || typeof p.document === 'string') &&
				Array.isArray(p.evidence) &&
				p.evidence.every((file: unknown) => typeof file === 'string')
		)
	)
		throw new Error('Invalid operations board. See docs/central-de-entregas.md.');
	return projects;
}

export function boardTasks(content: string) {
	const tasks: { done: boolean; text: string; line: number }[] = [];
	forEachMarkdownLine(content, (line, index) => {
		const done = CHECKED_TASK_COUNT_REGEX.test(line);
		if (done || UNCHECKED_TASK_REGEX.test(line)) {
			tasks.push({ done, line: index + 1, text: line.slice(line.indexOf(']') + 1).trim() });
		}
	});
	return tasks;
}

function inspectFile(file: string, document = false) {
	try {
		const path = resolveCliPath(file);
		const stat = statSync(path);
		if (!stat.isFile()) return { file, available: false };
		const content = document && stat.size <= 2_000_000 ? readFileSync(path, 'utf8') : undefined;
		const halt = content && findHaltMarker(content);
		const gate = content && findPendingHitlGate(content);
		return {
			file,
			available: true,
			modified: stat.mtimeMs,
			bytes: stat.size,
			tasks: content === undefined ? undefined : boardTasks(content),
			halt: halt ? { ...halt, line: halt.line + 1 } : undefined,
			gate: gate ? { ...gate, line: gate.line + 1 } : undefined,
			modelHint: content ? (findActiveModelHint(content) ?? undefined) : undefined,
		};
	} catch {
		return { file, available: false };
	}
}

async function cpuTemperature(): Promise<number | undefined> {
	if (!isLinux()) return;
	const root = '/sys/class/hwmon';
	const devices = await readdir(root).catch(() => []);
	const readings = await Promise.all(
		devices.map(async (device) => {
			const directory = join(root, device);
			try {
				const name = (await readFile(join(directory, 'name'), 'utf8')).trim();
				if (!['coretemp', 'k10temp', 'zenpower'].includes(name)) return;
				const label = (await readFile(join(directory, 'temp1_label'), 'utf8')).trim();
				if (!/^(Package id \d+|Tctl|Tdie)$/.test(label)) return;
				const value = Number(await readFile(join(directory, 'temp1_input'), 'utf8')) / 1000;
				if (value > 0 && value < 150) return value;
			} catch {
				// Sensor labels and permissions vary across drivers.
			}
		})
	);
	const available = readings.filter((value): value is number => value !== undefined);
	return available.length ? Math.max(...available) : undefined;
}

function cpuTimes() {
	let idle = 0;
	let total = 0;
	for (const { times } of cpus()) {
		idle += times.idle;
		total += times.idle + times.user + times.nice + times.sys + times.irq;
	}
	return { idle, total };
}

// The desktop stores one run per attempt. Only replies belong to the user's turn.
// A tab id alone is insufficient: the process key must belong to this agent too.
function chatActivity(
	agent: SessionInfo & {
		aiTabs?: { id: string; usageStats?: UsageStats; agentSessionId?: string | null }[];
		executionQueue?: {
			id?: string;
			activityMessageId?: string;
			tabId?: string;
			quotaRetryAt?: number;
		}[];
	},
	tabs: DesktopTabEntry[] | undefined,
	replies: Map<string, AgentRun[]>,
	now: number
) {
	const agentTabs = tabs?.filter((tab) => tab.agentId === agent.id);
	const activity = agentTabs?.map((tab) => {
		const stored = agent.aiTabs?.find((item) => item.id === tab.tabId);
		const stats =
			tab.agentSessionId && stored?.agentSessionId === tab.agentSessionId
				? stored?.usageStats
				: undefined;
		const contextPercent = stats?.contextWindow
			? estimateContextUsage(stats, agent.toolType)
			: null;
		const queued = agent.executionQueue?.find(
			(item) =>
				item.tabId === tab.tabId && typeof item.quotaRetryAt === 'number' && item.quotaRetryAt > now
		);
		const runs = replies.get(`${agent.id}-ai-${tab.tabId}`) ?? [];
		const latest = runs.at(-1);
		const queuedId = queued?.activityMessageId ?? queued?.id;
		const quotaRetryAt =
			tab.state !== 'busy' && (!latest || latest.metadata?.messageId === queuedId)
				? queued?.quotaRetryAt
				: undefined;
		const base = {
			tabId: tab.tabId,
			name: tab.name,
			state: tab.state,
			contextPercent,
			quotaRetryAt,
		};
		if (!latest) return { ...base, lastReply: undefined };
		const messageId = latest.metadata?.messageId;
		const attempts = messageId
			? runs.filter((run) => run.metadata?.messageId === messageId)
			: [latest];
		const start = attempts[0].createdAt;
		let end = start;
		let executionMs = 0;
		for (const run of attempts) {
			const completed = run.metadata?.completedAt;
			const until =
				typeof completed === 'number'
					? completed
					: run === latest && run.status === 'running' && tab.state === 'busy'
						? now
						: run.updatedAt;
			executionMs += Math.max(0, until - Math.max(end, run.createdAt));
			end = Math.max(end, until);
		}
		const totalMs = (quotaRetryAt ? Math.max(now, end) : end) - start;
		return {
			...base,
			lastReply: {
				model: latest.model,
				status: latest.status,
				updatedAt: latest.updatedAt,
				attempts: attempts.length,
				executionMs,
				intervalMs: totalMs - executionMs,
				totalMs,
				timing: `Execução ${formatDurationHuman(executionMs)} · Intervalos ${formatDurationHuman(totalMs - executionMs)} · Total ${formatDurationHuman(totalMs)}`,
			},
		};
	});
	return activity?.filter((tab) => tab.state !== 'idle' || tab.quotaRetryAt || tab.lastReply);
}

export async function operationsSnapshot(path: string) {
	const board = readBoard(path);
	const start = cpuTimes();
	const temperature = cpuTemperature();
	const agents = readSessions().filter((a) => board.some((p) => p.groupId === a.groupId));
	const resourceSample = agents.length ? sampleOperationsResources() : undefined;
	const runs = new Map<string, AutoRunStatusState | null>();
	let quotas: PlanUsageReport['codex'] | undefined;
	let activity: CueActivityEntry[] | undefined;
	let tabs: DesktopTabEntry[] | undefined;
	let tabsSampledAt: number | undefined;
	try {
		await withMaestroClient(async (client) => {
			// The bridge matches responses by message type, so query agents in sequence.
			for (const a of agents) {
				const reply = await client.sendCommand<{ state?: AutoRunStatusState | null }>(
					{ type: 'get_auto_run_state', sessionId: a.id },
					'auto_run_state'
				);
				if (reply.state !== undefined) runs.set(a.id, reply.state);
			}
			tabs = (
				await client.sendCommand<{ sessions?: DesktopTabEntry[] }>(
					{ type: 'list_desktop_sessions' },
					'desktop_sessions_list'
				)
			).sessions;
			if (tabs) tabsSampledAt = Date.now();
			quotas = (
				await client.sendCommand<{ data?: PlanUsageReport }>(
					{ type: 'get_plan_usage' },
					'plan_usage'
				)
			).data?.codex;
			activity = (
				await client.sendCommand<{ entries?: CueActivityEntry[] }>(
					{ type: 'get_cue_activity', limit: 100 },
					'cue_activity'
				)
			).entries;
		});
	} catch {
		// Keep local evidence readable when the desktop is unavailable.
	}
	const replies = new Map<string, AgentRun[]>();
	if (tabs?.length) {
		try {
			for (const run of readLiveAgentRuns().sort((a, b) => a.createdAt - b.createdAt)) {
				if (
					run.metadata?.activityKind !== 'reply' ||
					!run.tabId ||
					!run.sessionId?.endsWith(`-ai-${run.tabId}`)
				)
					continue;
				const group = replies.get(run.sessionId) ?? [];
				group.push(run);
				replies.set(run.sessionId, group);
			}
		} catch {
			// A missing ledger must not hide the desktop's live tab states.
		}
	}
	const temperatureC = await temperature;
	const resources = await resourceSample;
	const end = cpuTimes();
	const ticks = end.total - start.total;
	const now = Date.now();
	return {
		now,
		resourceSample: resources && { sampledAt: resources.sampledAt, windowMs: resources.windowMs },
		host: {
			cpuPercent: ticks > 0 ? Math.round(100 * (1 - (end.idle - start.idle) / ticks)) : undefined,
			temperatureC,
			freeMemoryBytes: freemem(),
			totalMemoryBytes: totalmem(),
		},
		quotas: quotas?.map(({ sampledAt, stale, windows }) => ({ sampledAt, stale, windows })),
		projects: board.map((p) => {
			const members = agents.filter((a) => a.groupId === p.groupId);
			const history = members
				.flatMap((a) =>
					readHistory(undefined, a.id)
						.filter((e) => e.timestamp >= now - 30 * 86400000)
						.map((e) => ({
							agent: a.name,
							type: e.type,
							timestamp: e.timestamp,
							summary: historySummaryLine(e.summary, 240),
							success: e.success,
							completedTaskCount: e.completedTaskCount,
						}))
				)
				.sort((a, b) => b.timestamp - a.timestamp);
			const cue = activity?.filter(
				(e) => members.some((a) => a.id === e.sessionId) && e.timestamp >= now - 30 * 86400000
			);
			const document = p.document ? inspectFile(p.document, true) : undefined;
			const evidence = p.evidence.map((file) => inspectFile(file));
			const missingEvidence = evidence.filter((item) => !item.available).map((item) => item.file);
			const emptyEvidence = evidence
				.filter((item) => item.available && item.bytes === 0)
				.map((item) => item.file);
			const tasks = document?.tasks;
			const firstOpen = tasks?.find((task) => !task.done);
			let next = p.next;
			if (document?.halt) {
				next = `Auto Run interrompido na linha ${document.halt.line}. ${document.halt.reason || 'Confira o motivo antes de retomar.'}`;
			} else if (document?.gate) {
				next = `Aguarda decisão humana na linha ${document.gate.line}. ${document.gate.reason}`;
			} else if (document && !tasks?.length) {
				next = 'Confira o documento. Nenhuma tarefa pôde ser identificada.';
			} else if (firstOpen) {
				next = `Primeira tarefa aberta (linha ${firstOpen.line}): ${firstOpen.text}`;
			} else if (tasks?.length && missingEvidence.length) {
				next = 'Confira as evidências indisponíveis antes do aceite: ' + missingEvidence.join(', ');
			} else if (tasks?.length && emptyEvidence.length) {
				next = 'Confira as evidências vazias antes do aceite: ' + emptyEvidence.join(', ');
			} else if (tasks?.length) {
				next = `Todas as ${tasks.length} tarefas estão marcadas. Confira o aceite antes de iniciar outro lote. ${p.acceptance}`;
			}
			return {
				...p,
				manualNext: p.next,
				next,
				document,
				evidence,
				missingEvidence,
				emptyEvidence,
				latestAutoRun: history.find((entry) => entry.type === 'AUTO'),
				consultations: history.filter((e) => e.type === 'AGENT').length,
				history: history.slice(0, 12),
				cue: cue?.length,
				agents: members.map((a) => {
					const state = runs.get(a.id);
					const executions = resources?.executions.filter(
						(execution) => execution.agentId === a.id
					);
					const resourceTotals = executions?.length
						? {
								rssBytes: executions.reduce((sum, execution) => sum + execution.rssBytes, 0),
								cpuPercent: executions.every((execution) => execution.cpuPercent !== undefined)
									? Math.round(
											100 *
												executions.reduce((sum, execution) => sum + (execution.cpuPercent ?? 0), 0)
										) / 100
									: undefined,
							}
						: undefined;
					return {
						id: a.id,
						name: a.name,
						tabsSampledAt,
						chat: chatActivity(a, tabs, replies, now),
						latestCue: cue
							?.filter((e) => e.sessionId === a.id)
							.sort((a, b) => b.timestamp - a.timestamp)
							.map(({ status, timestamp }) => ({ status, timestamp }))[0],
						nextTurn: firstOpen
							? resolveTurnSettings(
									a.toolType,
									document?.modelHint ?? null,
									a.customModel,
									a.customEffort
								)
							: undefined,
						resourceStatus: !resources
							? 'unavailable'
							: executions?.length
								? 'attributed'
								: 'unattributed',
						resourceTotals,
						resources: executions,
						status:
							state === undefined
								? 'Indisponível'
								: state?.isStopping
									? 'Encerrando'
									: state?.errorPaused
										? 'Pausa por erro'
										: state?.isRunning
											? 'Em execução'
											: 'Inativo',
						error: state?.errorMessage,
						task: state?.errorTaskDescription,
						document: state?.documents?.[state.currentDocumentIndex ?? 0]?.filename,
						done: state?.completedTasksAcrossAllDocs ?? state?.completedTasks,
						total: state?.totalTasksAcrossAllDocs ?? state?.totalTasks,
					};
				}),
			};
		}),
	};
}

export async function operations(options: { board: string; serve?: boolean; json?: boolean }) {
	const path = resolveCliPath(options.board);
	const first = await operationsSnapshot(path);
	if (!options.serve) {
		console.log(JSON.stringify(first, null, options.json ? undefined : 2));
		return;
	}
	const route = '/' + randomUUID() + '/';
	let origin = '';
	let cache = first;
	let pending: Promise<typeof first> | undefined;
	const server = createServer(async (req, res) => {
		res.setHeader('Cache-Control', 'no-store');
		res.setHeader('Referrer-Policy', 'no-referrer');
		res.setHeader(
			'Content-Security-Policy',
			"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
		);
		if (
			req.method !== 'GET' ||
			'http://' + req.headers.host !== origin ||
			(req.headers.origin && req.headers.origin !== origin)
		) {
			res.writeHead(403).end();
			return;
		}
		if (req.url === route) {
			res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
			return;
		}
		if (req.url !== route + 'data') {
			res.writeHead(404).end();
			return;
		}
		try {
			if (Date.now() - cache.now > 5000) {
				pending ??= operationsSnapshot(path).finally(() => {
					pending = undefined;
				});
				cache = await pending;
			}
			res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(cache));
		} catch {
			res.writeHead(503).end();
		}
	});
	server.listen(0, '127.0.0.1', () => {
		const addr = server.address();
		if (addr && typeof addr !== 'string') {
			origin = 'http://127.0.0.1:' + addr.port;
			console.log(origin + route);
		}
	});
}

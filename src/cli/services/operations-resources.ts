import { readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { isLinux } from '../../shared/platformDetection';
import { CALLER_AGENT_ID_ENV_VAR, CALLER_TAB_ID_ENV_VAR } from '../../shared/agentDelegation';
import { readProcessStartToken } from '../../shared/processIdentity';
import { readCliActivities } from '../../shared/cli-activity';

interface ProcessSample {
	pid: number;
	parent: number;
	start: string;
	ticks: number;
	rssBytes: number;
	agentId?: string;
	tabId?: string;
}

interface ExecutionSample {
	agentId: string;
	executionId: string;
	source: 'environment' | 'cli';
	tabId?: string;
	processes: number;
	rssBytes: number;
	cpuPercent?: number;
}

interface Sample {
	now: number;
	totalTicks: number;
	processes: Map<number, ProcessSample>;
}

function snapshot(pageSize: number, identify: boolean): Sample {
	const totalTicks = readFileSync('/proc/stat', 'utf8')
		.split('\n')[0]
		.trim()
		.split(/\s+/)
		.slice(1, 9)
		.reduce((sum, value) => sum + Number(value), 0);
	const processes = new Map<number, ProcessSample>();
	const uid = process.getuid?.();
	for (const name of readdirSync('/proc')) {
		if (!/^\d+$/.test(name)) continue;
		try {
			const path = '/proc/' + name;
			if (statSync(path).uid !== uid) continue;
			const raw = readFileSync(path + '/stat', 'utf8');
			const fields = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
			if (fields[0] === 'Z') continue;
			const entry: ProcessSample = {
				pid: Number(name),
				parent: Number(fields[1]),
				start: fields[19],
				ticks: Number(fields[11]) + Number(fields[12]),
				rssBytes: Math.max(0, Number(fields[21])) * pageSize,
			};
			try {
				for (const value of identify ? readFileSync(path + '/environ', 'utf8').split('\0') : []) {
					if (value.startsWith(CALLER_AGENT_ID_ENV_VAR + '='))
						entry.agentId = value.slice(CALLER_AGENT_ID_ENV_VAR.length + 1);
					if (value.startsWith(CALLER_TAB_ID_ENV_VAR + '='))
						entry.tabId = value.slice(CALLER_TAB_ID_ENV_VAR.length + 1);
				}
			} catch {
				// A readable parent can still establish ownership of this child.
			}
			if (entry.agentId && readProcessStartToken(entry.pid) !== entry.start) continue;
			processes.set(entry.pid, entry);
		} catch {
			// Processes can disappear during the scan.
		}
	}
	return { now: Date.now(), totalTicks, processes };
}

export function attributeResources(
	before: Sample,
	after: Sample,
	activities: ReturnType<typeof readCliActivities>,
	excludedPid: number
): ExecutionSample[] {
	const executions = new Map<string, ExecutionSample>();
	// A null owner marks conflicting claims for the same live process.
	const registered = new Map<number, string | null>();
	for (const activity of activities) {
		if (!activity.startToken || after.processes.get(activity.pid)?.start !== activity.startToken)
			continue;
		const owner = registered.get(activity.pid);
		registered.set(
			activity.pid,
			owner === undefined || owner === activity.sessionId ? activity.sessionId : null
		);
	}
	const total = after.totalTicks - before.totalTicks;
	for (const proc of after.processes.values()) {
		let agentId = proc.agentId;
		let tabId = proc.tabId;
		let root = proc;
		let source: ExecutionSample['source'] = 'environment';
		let excluded = false;
		for (let current: ProcessSample | undefined = proc; current; ) {
			if (current.pid === excludedPid) {
				excluded = true;
				break;
			}
			// Only inherited caller tags belong to the CLI's registered tree.
			if (agentId && current.agentId && (current.agentId !== agentId || current.tabId !== tabId))
				break;
			const owner = registered.get(current.pid);
			if (owner === null) {
				excluded = true;
				break;
			}
			if (owner) {
				if (agentId && !current.agentId && agentId !== owner) break;
				agentId = owner;
				tabId = undefined;
				root = current;
				source = 'cli';
				break;
			}
			if (current.agentId) {
				agentId = current.agentId;
				tabId = current.tabId;
				root = current;
			}
			const parent = after.processes.get(current.parent);
			current =
				parent && Number(parent.start) <= Number(current.start) && parent.pid !== current.pid
					? parent
					: undefined;
		}
		if (excluded || !agentId) continue;
		const executionId = root.pid + ':' + root.start;
		const key = agentId + ':' + executionId;
		const item = executions.get(key) ?? {
			agentId,
			executionId,
			source,
			tabId,
			processes: 0,
			rssBytes: 0,
			cpuPercent: total > 0 ? 0 : undefined,
		};
		item.processes++;
		item.rssBytes += proc.rssBytes;
		const previous = before.processes.get(proc.pid);
		if (item.cpuPercent !== undefined && previous?.start === proc.start)
			item.cpuPercent += (100 * Math.max(0, proc.ticks - previous.ticks)) / total;
		else item.cpuPercent = undefined;
		executions.set(key, item);
	}
	return [...executions.values()].map((item) => ({
		...item,
		cpuPercent: item.cpuPercent === undefined ? undefined : Math.round(item.cpuPercent * 100) / 100,
	}));
}

// The kernel page size is stable for the lifetime of the local board server.
let cachedPageSize: number | undefined;

export async function sampleOperationsResources() {
	if (!isLinux()) return;
	try {
		const pageSize =
			cachedPageSize ??
			Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8', timeout: 1000 }));
		if (!Number.isFinite(pageSize) || pageSize <= 0) return;
		cachedPageSize = pageSize;
		const before = snapshot(pageSize, false);
		await new Promise((resolve) => setTimeout(resolve, 350));
		const after = snapshot(pageSize, true);
		return {
			sampledAt: after.now,
			windowMs: after.now - before.now,
			executions: attributeResources(before, after, readCliActivities(), process.pid),
		};
	} catch {
		return undefined;
	}
}

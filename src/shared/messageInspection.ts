import type { AgentRun } from './agent-run';
import { maskSecrets } from './agent-run/redact';

export function messageOrigin(entry: {
	delegated?: boolean;
	delegatedFrom?: string;
	dispatchCallback?: boolean;
}) {
	if (entry.dispatchCallback === true) return 'Delegation response';
	if (entry.delegated === true)
		return entry.delegatedFrom
			? 'Delegated by ' + maskSecrets(entry.delegatedFrom)
			: 'Incoming delegation';
	return undefined;
}

export interface PromptRange {
	label: string;
	start: number;
	end: number;
}

export interface MessageInspection {
	uncertain?: boolean;
	restricted?: boolean;
	origin?: string;
	sections: (PromptRange & { text: string; separate?: boolean })[];
}

// Measurements come from the operations that prepended or appended each part.
// A repeated request (even one identical to the nudge) has an exact position.
export function promptLayout(
	prompt: string,
	request: string,
	additions: Record<string, number>,
	callback = false
) {
	const ranges: PromptRange[] = [];
	let offset = 0;
	for (const label of [
		'Transferred context',
		'New session message',
		'Agent context',
		'Request',
		'Nudge',
		'Read-only instructions',
		'Consultation instructions',
	]) {
		const size = label === 'Request' ? request.length : additions[label];
		if (!size) continue;
		if (!Number.isSafeInteger(size) || size < 0) return {};
		ranges.push({
			label: label === 'Request' && callback ? 'Delegation response' : label,
			start: offset,
			end: offset + size,
		});
		offset += size;
	}
	const body = ranges.find((r) => r.label === 'Request' || r.label === 'Delegation response');
	if (!body || offset !== prompt.length || prompt.slice(body.start, body.end) !== request)
		return {};
	return { requestStart: body.start, requestEnd: body.end, ranges };
}

export function inspectTranscriptMessage<
	T extends { type: string; role?: string; content: string },
>(
	message: T,
	record?: { start: number; end: number; inspection: MessageInspection }
): T & { inspection?: MessageInspection } {
	if (message.type !== 'user' && message.role !== 'user') return message;
	const content = message.content;
	if (record && record.start >= 0 && record.end <= content.length && record.start < record.end) {
		return {
			...message,
			content: maskSecrets(content.slice(record.start, record.end)),
			inspection: record.inspection,
		};
	}
	return {
		...message,
		content: maskSecrets(content),
		inspection: { uncertain: true, sections: [] },
	};
}

export function indexMessageRuns(
	runs: readonly AgentRun[],
	tabId?: string
): ReadonlyMap<string, AgentRun[]> {
	const byMessage = new Map<string, AgentRun[]>();
	for (const run of [...runs].sort((a, b) => a.createdAt - b.createdAt)) {
		const messageId = run.metadata?.messageId;
		if (run.tabId !== tabId || typeof messageId !== 'string') continue;
		const entries = byMessage.get(messageId) ?? [];
		entries.push(run);
		byMessage.set(messageId, entries);
	}
	return byMessage;
}

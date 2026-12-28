import { EMBEDDED_SYSTEM_PROMPT_SEPARATOR } from '../../shared/embeddedSystemPrompt';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { resolveUserDataDir } from '../../shared/userDataDir';
import { maskSecrets } from '../../shared/agent-run/redact';
import type { MessageInspection } from '../../shared/messageInspection';
import type { ProcessConfig } from '../process-manager/types';
import { getActingUser } from '../web-server/auth/acting-user';

// This is private material. Never attach it to a stored run, event or broadcast.
interface RecordData {
	tabId?: string;
	messageId: string;
	owner: string | null;
	start: number;
	end: number;
	inspection: MessageInspection;
}

function key(...parts: string[]) {
	return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

// Keep only positions while a callback waits in the queue. Combined or
// customized callbacks without an exact match remain readable in full.
const pendingCallbacks = new Map<string, { start: number; end: number }>();
export function noteCallbackRequest(prompt: string, start: number, end: number) {
	if (pendingCallbacks.size >= 1024) pendingCallbacks.delete(pendingCallbacks.keys().next().value!);
	pendingCallbacks.set(key(prompt), { start, end });
}

function file(id: string) {
	return join(resolveUserDataDir(), 'message-inspection', id);
}

function read(id: string, requestOnly = false): RecordData | undefined {
	try {
		const data: RecordData = JSON.parse(readFileSync(file(id), 'utf8'));
		if (data.owner === (getActingUser()?.id ?? null)) {
			// Only remove the exact join inserted by the composer, once, on the
			// recorded side. Offsets still describe the original provider prompt.
			const joiner = '\n\n---\n\n';
			for (const section of data.inspection.sections) {
				switch (section.label) {
					case 'Transferred context':
					case 'New session message':
					case 'Agent context':
						if (section.text.endsWith(joiner)) section.text = section.text.slice(0, -joiner.length);
						break;
					case 'Nudge':
					case 'Read-only instructions':
					case 'Consultation instructions':
						if (section.text.startsWith(joiner)) section.text = section.text.slice(joiner.length);
				}
			}
			return data;
		}
		if (requestOnly) return { ...data, inspection: { sections: [], restricted: true } };
	} catch {
		// Older or incomplete records have no reliable boundaries.
	}
}

export function inspectRun(id: string) {
	return read(key('run', id))?.inspection;
}

export function sessionPreview(
	provider: string,
	cwd: string,
	session: string,
	original: string,
	remote: boolean
) {
	if (!remote) {
		try {
			const path = file(key('first', provider, cwd, session));
			if (existsSync(path)) return readFileSync(path, 'utf8');
		} catch {
			/* Fall back to the masked provider preview. */
		}
	}
	return original ? maskSecrets(original) : original;
}

export function transcriptRecord(provider: string, cwd: string, session: string, content: string) {
	try {
		const index = file(key(provider, cwd, session, key(content)));
		if (!existsSync(index)) return;
		const id = readFileSync(index, 'utf8');
		if (/^[a-f0-9]{64}$/.test(id)) return read(id, true);
	} catch {
		// Missing or ambiguous association. Never infer a split from the text.
	}
}

export function captureInspection(config: ProcessConfig, runId: string) {
	const { prompt, activity, activityInput } = config;
	if (
		!prompt ||
		!activity?.ranges?.length ||
		!activityInput ||
		config.sshRemoteId ||
		config.sshStdinScript
	)
		return;
	try {
		const prefix = prompt.length - activityInput.promptCharacters;
		if (prefix < 0) return;
		const inspection: MessageInspection = { sections: [] };
		const system = config.appendSystemPrompt;
		const embedded =
			activityInput.systemPromptDelivery === 'embedded' && system ? system.length : 0;
		if (embedded && !prompt.slice(0, prefix).endsWith(system + EMBEDDED_SYSTEM_PROMPT_SEPARATOR))
			return;
		const preamble = prefix - (embedded ? embedded + EMBEDDED_SYSTEM_PROMPT_SEPARATOR.length : 0);
		if (preamble > 0)
			inspection.sections.push({
				label: 'Provider instructions',
				start: 0,
				end: preamble,
				text: maskSecrets(prompt.slice(0, preamble)),
			});
		if (system && activityInput.systemPromptDelivery === 'separate')
			inspection.sections.push({
				label: 'System context',
				start: 0,
				end: system.length,
				separate: true,
				text: maskSecrets(system),
			});
		if (embedded)
			inspection.sections.push({
				label: 'System context',
				start: preamble,
				end: preamble + embedded,
				text: maskSecrets(system!),
			});
		let offset = prefix;
		let request;
		for (const range of activity.ranges) {
			const start = prefix + range.start,
				end = prefix + range.end;
			if (start !== offset || !Number.isSafeInteger(end) || end <= start || end > prompt.length)
				return;
			offset = end;
			if (range.label === 'Request' || range.label === 'Delegation response') {
				if (request) return;
				request = { start, end };
				if (range.label === 'Delegation response') {
					inspection.origin = range.label;
					const nested = pendingCallbacks.get(key(prompt.slice(start, end)));
					if (nested) {
						request = { start: start + nested.start, end: start + nested.end };
						if (start < request.start)
							inspection.sections.push({
								label: 'Dispatch details',
								start,
								end: request.start,
								text: maskSecrets(prompt.slice(start, request.start)),
							});
						if (request.end < end)
							inspection.sections.push({
								label: 'Callback result and instructions',
								start: request.end,
								end,
								text: maskSecrets(prompt.slice(request.end, end)),
							});
					} else inspection.uncertain = true;
				}
			} else {
				inspection.sections.push({
					label: range.label,
					start,
					end,
					text: maskSecrets(prompt.slice(start, end)),
				});
			}
		}
		if (!request || offset !== prompt.length) return;
		const id = key('run', runId);
		const data: RecordData = {
			tabId: config.tabId,
			messageId: activity.messageId,
			owner: getActingUser()?.id ?? null,
			...request,
			inspection,
		};
		mkdirSync(file(''), { recursive: true, mode: 0o700 });
		writeFileSync(file(id), JSON.stringify(data), { mode: 0o600, flag: 'wx' });
		const digest = key(prompt);
		const { toolType, cwd } = config;
		const firstPreview = !config.agentSessionId
			? maskSecrets(prompt.slice(request.start, request.end)).slice(0, 200)
			: undefined;
		const bind = (session: string) => {
			try {
				if (firstPreview) {
					const preview = file(key('first', toolType, cwd, session));
					if (!existsSync(preview))
						writeFileSync(preview, firstPreview, { mode: 0o600, flag: 'wx' });
				}
				const path = file(key(toolType, cwd, session, digest));
				if (existsSync(path) && readFileSync(path, 'utf8') === id) return;
				writeFileSync(path, existsSync(path) ? 'ambiguous' : id, { mode: 0o600 });
			} catch {
				/* Optional index must never interrupt a turn. */
			}
		};
		if (config.agentSessionId) bind(config.agentSessionId);
		return bind;
	} catch {
		return undefined;
	}
}

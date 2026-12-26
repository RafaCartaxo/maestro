import type { ManagedProcess } from '../types';
import type { ParsedEvent } from '../../parsers/agent-output-parser';
import { SOURCE_OUTPUT_MAX_CHARS } from '../../cue/cue-output-filter';
import { sliceTailByChars } from '../../cue/cue-text-utils';

type Answer = { text: string; truncated: boolean };
const answers = new WeakMap<ManagedProcess, Answer>();
const pending = new WeakMap<ManagedProcess, Answer>();

// Keep the result private to this spawn. A replacement can reuse the same tab ID.
export function rememberConversationResult(process: ManagedProcess, event: ParsedEvent): void {
	if (process.querySource === 'auto' || process.isTerminal) return;
	const raw = event.raw as
		| {
				type?: string;
				result?: unknown;
				subtype?: string;
				is_error?: boolean;
				item?: { type?: string; phase?: string };
				payload?: { phase?: string };
		  }
		| undefined;
	// Older Codex streams omit phase. Only accept the last agent message
	// immediately confirmed by turn completion, never a progress message before a tool.
	if (raw?.type === 'turn.completed' && process.toolType === 'codex') {
		const candidate = pending.get(process);
		if (candidate) answers.set(process, candidate);
		pending.delete(process);
		return;
	}
	if (event.type === 'usage') return;
	pending.delete(process);
	answers.delete(process);
	if (
		event.type !== 'result' ||
		!event.text ||
		event.isPartial ||
		event.isReasoning ||
		event.parentToolUseId
	)
		return;
	let text: unknown;
	let destination = answers;
	if (process.toolType === 'claude-code' && raw?.subtype === 'success' && !raw.is_error) {
		text = raw.result;
	} else if (process.toolType === 'codex') {
		const phase = raw?.item?.phase ?? raw?.payload?.phase;
		if (phase === 'final_answer' || phase === 'final') text = event.text;
		else if (!phase && raw?.type === 'item.completed' && raw.item?.type === 'agent_message') {
			text = event.text;
			destination = pending;
		}
	}
	if (typeof text === 'string' && text.trim()) {
		destination.set(process, {
			text: sliceTailByChars(text, SOURCE_OUTPUT_MAX_CHARS),
			truncated: text.length > SOURCE_OUTPUT_MAX_CHARS,
		});
	}
}

// EventEmitter is synchronous. Never put private text on the shared exit event.
const exiting = new WeakMap<object, ManagedProcess>();
const delivered = new WeakSet<ManagedProcess>();

export function withConversationResult(
	emitter: object,
	process: ManagedProcess,
	emit: () => void
): void {
	const previous = exiting.get(emitter);
	exiting.set(emitter, process);
	try {
		emit();
	} finally {
		answers.delete(process);
		pending.delete(process);
		if (previous) exiting.set(emitter, previous);
		else exiting.delete(emitter);
	}
}

// A spawn error and the subsequent close can both emit exit. Suppress only
// the second Cue notification, never a new process reusing the same tab.
export function takeConversationResult(emitter: object, id: string): Answer | undefined | false {
	const process = exiting.get(emitter);
	if (!process || process.sessionId !== id) return;
	if (delivered.has(process) || process.querySource === 'auto' || process.isTerminal) return false;
	delivered.add(process);
	if (process.interrupted || process.errorEmitted || process.childProcess?.signalCode) return;
	return answers.get(process);
}

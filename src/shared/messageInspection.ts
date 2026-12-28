import type { AgentRun } from './agent-run';
import { redactPrompt } from './agent-run/redact';
import { hasEmbeddedSystemPrompt, stripEmbeddedSystemPrompt } from './embeddedSystemPrompt';

export function messageOrigin(entry: { delegated?: boolean; dispatchCallback?: boolean }) {
	if (entry.dispatchCallback === true) return 'Retorno de delegação';
	if (entry.delegated === true) return 'Delegação recebida';
	return 'Pedido · remetente não registrado';
}

// A provider user role does not identify the sender. A bare rule may be part of
// Markdown or separate private additions. Never guess which side is the request.
export function inspectTranscriptMessage<
	T extends { type: string; role?: string; content: string },
>(message: T) {
	if (message.type !== 'user' && message.role !== 'user') return message;
	const embedded = hasEmbeddedSystemPrompt(message.content);
	const body = stripEmbeddedSystemPrompt(message.content);
	// These markers only suppress ambiguous content. None establishes authorship.
	const mixed =
		/^(?:---\r?$|# Maestro System Context\b|\[Maestro(?:\]| dispatch callback\]))/m.test(body) ||
		/^(?:# AGENTS\.md instructions|<environment_context>|<user_instructions>|<INSTRUCTIONS>)/m.test(
			body
		) ||
		body.startsWith('You are being consulted by another agent in Maestro.') ||
		body.startsWith('You are receiving a hand-off in Maestro.');
	return {
		...message,
		content: mixed ? '[Texto misto oculto]' : (redactPrompt(body) ?? ''),
		inspection: { embedded, mixed, origin: messageOrigin({}) },
	};
}

// Only record positions, never a second copy of the prompt or its private parts.
export function requestPosition(prompt: string, request?: string) {
	if (!request) return {};
	const start = prompt.indexOf(request);
	if (start < 0 || start !== prompt.lastIndexOf(request)) return {};
	return { requestStart: start, requestEnd: start + request.length };
}

// Reconstruct only the layout from the correlated chat entry, never run.prompt.
export function processingPreview(text: string, metadata?: Record<string, unknown>) {
	const { requestStart, requestEnd, promptCharacters, activityKind, systemPromptDelivery } =
		metadata ?? {};
	if (
		activityKind !== 'reply' ||
		!text ||
		typeof requestStart !== 'number' ||
		typeof requestEnd !== 'number' ||
		typeof promptCharacters !== 'number' ||
		!Number.isSafeInteger(requestStart) ||
		!Number.isSafeInteger(promptCharacters) ||
		requestStart < 0 ||
		requestEnd - requestStart !== text.length ||
		requestEnd > promptCharacters
	)
		return null;
	return [
		systemPromptDelivery === 'embedded' && '[Sistema incorporado]',
		systemPromptDelivery === 'session-history' && '[Sistema no histórico]',
		systemPromptDelivery === 'separate' && '[Sistema separado]',
		requestStart > 0 && '[Contexto anterior oculto]',
		redactPrompt(text),
		requestEnd < promptCharacters && '[Complemento oculto]',
	]
		.filter(Boolean)
		.join('\n');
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

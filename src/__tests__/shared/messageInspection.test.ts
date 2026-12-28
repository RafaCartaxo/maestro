import { describe, expect, it } from 'vitest';
import { embedSystemPromptInPrompt } from '../../shared/embeddedSystemPrompt';
import { prependNewSessionMessageOnFirstTurn } from '../../shared/newSessionMessage';
import {
	inspectTranscriptMessage,
	messageOrigin,
	promptLayout,
} from '../../shared/messageInspection';
import { renderCallbackPrompt } from '../../main/dispatch-callbacks/dispatch-callback-prompt';

describe('message inspection', () => {
	const request = 'Pedido\n\n---\n\nMarkdown';
	const nudged = request + '\n\n---\n\n' + request;
	const first = prependNewSessionMessageOnFirstTurn(nudged, 'Initial', null);
	it('tracks repeated text by assembly position, including resume', () => {
		const layout = promptLayout(first, request, {
			'New session message': first.length - nudged.length,
			Nudge: nudged.length - request.length,
		});
		expect(layout.ranges?.map((r) => r.label)).toEqual(['New session message', 'Request', 'Nudge']);
		expect(first.slice(layout.requestStart, layout.requestEnd)).toBe(request);
		expect(
			promptLayout(prependNewSessionMessageOnFirstTurn(request, 'Initial', 's'), request, {})
				.requestStart
		).toBe(0);
		expect(promptLayout(first, request, {})).toEqual({});
	});
	it('keeps Markdown, nudge, embedded context and real callbacks intact without proof', () => {
		const callback = renderCallbackPrompt({
			fire: { entry: { prompt: request }, status: 'success' },
			output: 'Done',
		} as Parameters<typeof renderCallbackPrompt>[0]);
		for (const content of [
			request,
			nudged,
			embedSystemPromptInPrompt('System', first),
			callback,
			'<environment_context>\nPedido',
		]) {
			const view = inspectTranscriptMessage({ type: 'user', content });
			expect(view.content).toBe(content);
			expect(view.inspection).toEqual({ uncertain: true, sections: [] });
		}
		expect(promptLayout(callback, callback, {}, true).ranges?.[0].label).toBe(
			'Delegation response'
		);
	});
	it('masks credentials without cutting long requests', () => {
		const content = 'token=abc ' + 'x'.repeat(8000) + ' "password": "two words" END';
		expect(inspectTranscriptMessage({ type: 'message', role: 'user', content }).content).toBe(
			'[redacted] ' + 'x'.repeat(8000) + ' "[redacted] END'
		);
	});
	it('labels confirmed receipts only', () => {
		expect(messageOrigin({})).toBeUndefined();
		expect(messageOrigin({ delegated: true, delegatedFrom: 'Ada' })).toBe('Delegated by Ada');
		expect(messageOrigin({ delegated: true, dispatchCallback: true })).toBe('Delegation response');
	});
});

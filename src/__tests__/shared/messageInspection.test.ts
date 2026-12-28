import { describe, expect, it } from 'vitest';
import { embedSystemPromptInPrompt } from '../../shared/embeddedSystemPrompt';
import { prependNewSessionMessageOnFirstTurn } from '../../shared/newSessionMessage';
import { inspectTranscriptMessage, requestPosition } from '../../shared/messageInspection';

describe('message inspection', () => {
	it('records only the visible range before system embedding and on resume', () => {
		const first = prependNewSessionMessageOnFirstTurn('Pedido', 'Privado', null);
		const resumed = prependNewSessionMessageOnFirstTurn('Pedido', 'Privado', 'session');
		expect(requestPosition(first, 'Pedido')).toEqual({ requestStart: 14, requestEnd: 20 });
		expect(requestPosition(resumed, 'Pedido')).toEqual({ requestStart: 0, requestEnd: 6 });
		expect(requestPosition('Pedido Pedido', 'Pedido')).toEqual({});
		expect(requestPosition('outro', 'Pedido')).toEqual({});
		for (const content of [
			embedSystemPromptInPrompt('Sistema', first),
			'Pedido\n\n---\n\nPrivado',
		]) {
			const result = inspectTranscriptMessage({ type: 'user', content });
			expect(result.content).toBe('[Texto misto oculto]');
			expect(JSON.stringify(result)).not.toContain('Privado');
		}
	});
	it.each([
		'<environment_context>',
		'# AGENTS.md instructions',
		'[Maestro dispatch callback]',
		'You are being consulted by another agent in Maestro.',
		'You are receiving a hand-off in Maestro.',
	])('withholds automatic context without assigning a sender for %s', (marker) => {
		const view = inspectTranscriptMessage({ type: 'user', content: marker + '\nprivado' });
		expect(view.content).toBe('[Texto misto oculto]');
		expect(view).toMatchObject({ inspection: { origin: 'Pedido · remetente não registrado' } });
	});
	it('keeps provider answers intact and filters only user content', () => {
		const content = embedSystemPromptInPrompt('Sistema', 'Pedido token=abc');
		expect(inspectTranscriptMessage({ type: 'assistant', content }).content).toBe(content);
		expect(inspectTranscriptMessage({ type: 'message', role: 'user', content }).content).toBe(
			'Pedido [redacted]'
		);
	});
});

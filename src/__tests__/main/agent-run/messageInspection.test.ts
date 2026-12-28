import { renderCallbackPrompt } from '../../../main/dispatch-callbacks/dispatch-callback-prompt';
// @vitest-environment node
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
	captureInspection,
	noteCallbackRequest,
	sessionPreview,
	inspectRun,
	transcriptRecord,
} from '../../../main/agent-run/messageInspection';
import { runAsActingUser } from '../../../main/web-server/auth/acting-user';
import { inspectTranscriptMessage, promptLayout } from '../../../shared/messageInspection';
import { embedSystemPromptInPrompt } from '../../../shared/embeddedSystemPrompt';
import { prependNewSessionMessageOnFirstTurn } from '../../../shared/newSessionMessage';
const dir = mkdtempSync(join(tmpdir(), 'inspection-'));
vi.mock('../../../shared/userDataDir', () => ({ resolveUserDataDir: () => dir }));
it.each(['embedded', 'separate'] as const)(
	'binds %s context to exact persisted turns only',
	(delivery) => {
		const request = 'Pedido\n---\nMarkdown ' + 'abcd'.repeat(10),
			nudged = request + '\n\n---\n\nNudge token=secret';
		const input = prependNewSessionMessageOnFirstTurn(nudged, '    Initial\n\n---\n\n', null);
		const system = 'System',
			prompt = delivery === 'embedded' ? embedSystemPromptInPrompt(system, input) : input;
		const config = {
			sessionId: 'agent',
			toolType: 'codex',
			cwd: '/project',
			command: 'codex',
			args: [],
			prompt,
			appendSystemPrompt: system,
			activityInput: {
				systemPromptDelivery: delivery,
				promptCharacters: input.length,
				systemPromptCharacters: system.length,
			},
			activity: {
				messageId: 'm',
				kind: 'reply' as const,
				...promptLayout(input, request, {
					'New session message': input.length - nudged.length,
					Nudge: nudged.length - request.length,
				}),
			},
		};
		const bind = captureInspection(config, delivery);
		bind?.('session');
		expect(sessionPreview('codex', '/project', 'session', 'old', false)).toBe(request);
		const record = transcriptRecord('codex', '/project', 'session', prompt);
		expect(inspectTranscriptMessage({ type: 'user', content: prompt }, record).content).toBe(
			request
		);
		expect(record?.inspection.sections.map((s) => s.label)).toEqual([
			'System context',
			'New session message',
			'Nudge',
		]);
		expect(record?.inspection.sections[1]).toMatchObject({
			text: '    Initial\n\n---\n\n',
			end: prompt.indexOf(request),
		});
		expect(inspectRun(delivery)?.sections[2]).toMatchObject({
			text: 'Nudge [redacted]',
			start: prompt.indexOf(request) + request.length,
			end: prompt.length,
		});
		expect(JSON.stringify(inspectRun(delivery))).not.toContain('secret');
		expect(transcriptRecord('codex', '/project', 'other', prompt)).toBeUndefined();
		expect(transcriptRecord('codex', '/project', 'session', prompt + '!')).toBeUndefined();
		runAsActingUser({ id: 'other', username: 'other', displayName: 'Other' }, () => {
			expect(inspectRun(delivery)).toBeUndefined();
			expect(transcriptRecord('codex', '/project', 'session', prompt)?.inspection).toEqual({
				restricted: true,
				sections: [],
			});
		});
		captureInspection(config, delivery + '2')?.('session');
		expect(transcriptRecord('codex', '/project', 'session', prompt)).toBeUndefined();
	}
);

it('tracks the dispatched request without changing the callback template', () => {
	const input = {
		fire: { entry: { prompt: 'Check --- this', targetName: 'Tester' }, status: 'success' },
		output: 'Check --- this',
	} as Parameters<typeof renderCallbackPrompt>[0];
	const prompt = renderCallbackPrompt(input, noteCallbackRequest);
	expect(prompt).toBe(renderCallbackPrompt(input));
	captureInspection(
		{
			sessionId: 'agent',
			agentSessionId: 'cb',
			toolType: 'claude-code',
			cwd: '/project',
			command: 'claude',
			args: [],
			prompt,
			activityInput: { promptCharacters: prompt.length, systemPromptCharacters: 0 },
			activity: { kind: 'reply', messageId: 'm', ...promptLayout(prompt, prompt, {}, true) },
		},
		'callback'
	);
	const record = transcriptRecord('claude-code', '/project', 'cb', prompt);
	const view = inspectTranscriptMessage({ type: 'user', content: prompt }, record);
	expect(view.content).toBe('Check --- this');
	expect(view.inspection?.sections.map((s) => s.label)).toEqual([
		'Dispatch details',
		'Callback result and instructions',
	]);
});

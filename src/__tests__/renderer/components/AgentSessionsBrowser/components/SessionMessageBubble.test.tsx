import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SessionMessageBubble } from '../../../../../renderer/components/AgentSessionsBrowser/components/SessionMessageBubble';
import type { SessionMessage } from '../../../../../renderer/hooks/agent/useSessionViewer';

vi.mock('../../../../../renderer/components/ToolCallCard', () => ({
	ToolCallCard: ({ toolUse }: { toolUse: any[] }) => (
		<div data-testid="tool-call-card" data-count={toolUse.length} />
	),
}));

const theme = {
	colors: {
		accent: '#7C3AED',
		bgActivity: '#111',
		textMain: '#fff',
		textDim: '#888',
	},
	mode: 'dark',
} as any;

function makeMsg(overrides: Partial<SessionMessage> = {}): SessionMessage {
	return {
		type: 'assistant',
		content: 'test message',
		timestamp: '2024-01-01T12:00:00Z',
		uuid: 'u1',
		...overrides,
	};
}

describe('SessionMessageBubble', () => {
	it('formats confirmed requests and sections with inert literal references', () => {
		const content =
			'# Pedido\n\n**Resumo**\n\n- `<b>`\n\n<img src="x">\n\n[site](javascript:alert(1)) ![foto](https://example.invalid/a)\n\n[ref][id]\n\n[id]: https://example.invalid/b\n\n~~~\n  **code**\n~~~';
		const { container } = render(
			<SessionMessageBubble
				message={makeMsg({
					type: 'user',
					content,
					inspection: {
						sections: [{ label: 'Nudge', start: 0, end: content.length, text: content }],
					},
				})}
				index={0}
				theme={theme}
			/>
		);
		expect(container.querySelectorAll('h1, strong, li, pre')).toHaveLength(8);
		expect(container.querySelector('img, a, b')).toBeNull();
		for (const literal of [
			'<img src="x">',
			'[site](javascript:alert(1))',
			'![foto](https://example.invalid/a)',
			'[ref][id]',
			'[id]: https://example.invalid/b',
			'  **code**',
		]) {
			expect(container.textContent?.split(literal)).toHaveLength(3);
		}
	});
	it('formats legacy Markdown without dropping uncertain context or activating links', () => {
		const { container } = render(
			<SessionMessageBubble
				message={makeMsg({
					type: 'user',
					content:
						'Sistema privado\n\n---\n\n# User Request\n\n# Pedido\n\n**Resumo** ![externa](https://example.invalid/a)',
				})}
				index={0}
				theme={theme}
			/>
		);
		expect(container.querySelector('strong')?.textContent).toBe('Resumo');
		expect(container.textContent).toContain('![externa](https://example.invalid/a)');
		expect(container.querySelector('img')).toBeNull();
		expect(container.textContent).toContain('Sistema privado');
		expect(container.textContent).toContain('Original transcript');
	});
	it('user messages have justify-end class', () => {
		const { container } = render(
			<SessionMessageBubble message={makeMsg({ type: 'user' })} index={0} theme={theme} />
		);
		expect(container.firstChild as HTMLElement).toHaveProperty('className');
		expect((container.firstChild as HTMLElement).className).toContain('justify-end');
	});

	it('assistant messages have justify-start class', () => {
		const { container } = render(
			<SessionMessageBubble message={makeMsg({ type: 'assistant' })} index={0} theme={theme} />
		);
		expect((container.firstChild as HTMLElement).className).toContain('justify-start');
	});

	it('renders ToolCallCard when toolUse has items', () => {
		render(
			<SessionMessageBubble
				message={makeMsg({ toolUse: [{ name: 'bash' }] })}
				index={0}
				theme={theme}
			/>
		);
		expect(screen.getByTestId('tool-call-card')).toBeTruthy();
	});

	it('renders text content when toolUse is undefined', () => {
		render(
			<SessionMessageBubble
				message={makeMsg({ content: 'hello world', toolUse: undefined })}
				index={0}
				theme={theme}
			/>
		);
		expect(screen.getByText('hello world')).toBeTruthy();
	});

	it('renders text content when toolUse is empty array', () => {
		render(
			<SessionMessageBubble
				message={makeMsg({ content: 'empty tools', toolUse: [] })}
				index={0}
				theme={theme}
			/>
		);
		expect(screen.getByText('empty tools')).toBeTruthy();
	});

	it('shows [No content] fallback when content is empty', () => {
		render(<SessionMessageBubble message={makeMsg({ content: '' })} index={0} theme={theme} />);
		expect(screen.getByText('[No content]')).toBeTruthy();
	});

	it('has whitespace-pre-wrap class on message text', () => {
		const { container } = render(
			<SessionMessageBubble message={makeMsg({ content: 'test' })} index={0} theme={theme} />
		);
		expect(container.innerHTML).toContain('whitespace-pre-wrap');
	});
});

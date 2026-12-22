// @vitest-environment jsdom
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import page from '../../../cli/commands/operations.html?raw';

it.each([
	['confirmed', 'Vínculo confirmado'],
	['inferred', 'Vínculo incerto'],
	['unknown', 'Sem vínculo identificado'],
])(
	'renders %s identity independently of the result for origin and targets',
	async (identity, label) => {
		const document = new DOMParser().parseFromString(page, 'text/html');
		const origin = {
			agent: 'Lead',
			agentId: 'lead',
			tabId: 'source',
			messageId: 'root',
			identity,
			status: 'unknown',
		};
		const tasks = [
			{
				...origin,
				identity: 'confirmed',
				agent: 'Worker',
				tabId: 'worker',
				messageId: 'job',
				status: 'cancelled',
			},
			{ ...origin, agent: 'Reviewer', tabId: 'review', messageId: 'job2' },
		];
		const context = { activity: [], requests: [{ origin, tasks }] };
		const projects = [{ groupId: 'g', context, agents: [], history: [], evidence: [] }];
		runInNewContext(document.scripts[0].textContent!, {
			document,
			AbortSignal,
			setInterval: vi.fn(),
			fetch: async () => ({ ok: true, json: async () => ({ projects, host: {}, now: 1 }) }),
		});
		await vi.waitFor(() =>
			expect(document.querySelector('#stamp')?.textContent).toContain('Consulta às')
		);
		const detail = document.querySelector('details.item')!;
		expect(JSON.parse(detail.getAttribute('data-key')!)).toEqual(['g', 'lead', 'source', 'root']);
		const rows = [...detail.querySelectorAll('.row')];
		expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual([
			'Resultado desconhecido',
			'Cancelada',
			'Resultado desconhecido',
		]);
		expect(rows[0].nextElementSibling?.textContent).toContain(label);
		expect(rows[1].nextElementSibling?.textContent).toContain('Vínculo confirmado');
		expect(rows[2].nextElementSibling?.textContent).toContain(label);
		expect(detail.textContent).toContain('Entrega não confirmada');
	}
);

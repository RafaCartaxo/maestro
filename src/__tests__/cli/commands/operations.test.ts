import { centralSummary } from '../../../cli/services/central-summary';
import { JSDOM } from 'jsdom';
import page from '../../../cli/commands/operations.html?raw';
import { openModal } from '../../../cli/commands/open-modal';
import { recordDelivery } from '../../../cli/services/operations-board';
import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { boardTasks, operations, operationsSnapshot } from '../../../cli/commands/operations';

const { readRuns, connect, queue, links } = vi.hoisted(() => ({
	readRuns: vi.fn(),
	links: [] as import('../../../shared/deliveryFlow').DeliveryLink[],
	connect: vi.fn().mockRejectedValue(new Error('offline')),
	queue: [] as { id: string; tabId: string; quotaRetryAt: number }[],
}));
vi.mock('../../../cli/services/operations-resources', () => ({
	sampleOperationsResources: async () => undefined,
}));
vi.mock('../../../cli/services/agent-run-store', () => ({ readAgentRuns: readRuns }));
vi.mock('../../../cli/services/maestro-client', () => ({
	withMaestroClient: connect,
}));
vi.mock('../../../cli/services/storage', () => ({
	readGroups: () => [{ id: 'group', name: 'Group' }],
	readSessions: () => [
		{
			id: 'one',
			executionQueue: queue,
			deliveryLinks: links,
			deliveryEvents: [
				{ kind: 'cancelled', groupId: 'group', tabId: 'b', messageId: 'child', at: 30 },
			],
			groupId: 'group',
			name: 'Editor',
			toolType: 'codex',
			customModel: 'gpt-6.2-sol',
		},
		{ id: 'two', groupId: 'other', name: 'Other' },
	],
	readHistory: () => [
		{ timestamp: Date.now(), type: 'AGENT', summary: 'Review', fullResponse: 'private' },
		...Array.from({ length: 12 }, (_, i) => ({
			timestamp: Date.now() - i,
			type: 'USER',
			summary: 'Chat',
		})),
		{
			timestamp: Date.now() - 1000,
			type: 'AUTO',
			summary: 'Previous attempt',
			completedTaskCount: 0,
			fullResponse: 'private',
		},
	],
}));

describe('operations', () => {
	it('routes central and legacy names through the same dashboard', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			for (const [name, tab, expected] of [
				['central', undefined, 'deliveries'],
				['central', 'executions', 'executions'],
				['runs', undefined, undefined],
			]) {
				const sendCommand = vi.fn().mockResolvedValue({ success: true });
				connect.mockImplementationOnce((fn) => fn({ sendCommand }));
				await openModal(name, { tab, json: true });
				expect(sendCommand).toHaveBeenCalledWith(
					{ type: 'open_modal', surface: 'agent-run-dashboard', tab: expected },
					'open_modal_result'
				);
			}
		} finally {
			log.mockRestore();
		}
	});
	it('renders the same scoped attempts as CLI JSON and returns to the open request', async () => {
		const link = {
			groupId: 'group',
			tabId: 'a',
			messageId: 'parent',
			eventId: 'event',
			targetId: 'one',
			targetTabId: 'b',
			targetMessageId: 'child',
			at: 1,
			sentAt: 2,
			queued: false,
		};
		links.push(
			link,
			{ ...link, eventId: 'unknown', targetMessageId: undefined },
			{ ...link, eventId: 'outside', targetId: 'two' }
		);
		const runs = Array.from({ length: 13 }, (_, i) => ({
			id: 'reply-' + i,
			sessionId: 'one-ai-b',
			tabId: 'b',
			metadata: { activityKind: 'reply', messageId: 'child' },
			status: i === 12 ? 'completed' : 'failed',
			createdAt: i + 3,
			updatedAt: i + 4,
			prompt: 'private',
		}));
		const ledger = [...runs, runs[0], { ...runs[0], id: 'foreign', sessionId: 'two-ai-b' }];
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		const dom = new JSDOM(page, { runScripts: 'outside-only' });
		try {
			readRuns.mockReturnValueOnce(ledger).mockReturnValueOnce(ledger);
			await operations({ context: 'group', json: true });
			const context = JSON.parse(log.mock.calls[0][0]);
			const [task, unknown] = context.requests[0].tasks;
			expect(context.requests[0].tasks).toHaveLength(2);
			expect(unknown).toMatchObject({ identity: 'unknown', attemptRuns: [] });
			expect(task).toMatchObject({
				status: 'cancelled',
				technicalStatus: 'completed',
				attempts: 13,
			});
			expect(context.requests[0].next).toContain('Preservar o cancelamento');
			expect(task.attemptRuns).toEqual(
				runs.map(({ id, status, createdAt, updatedAt }) => ({
					runId: id,
					status,
					createdAt,
					updatedAt,
				}))
			);
			expect(JSON.stringify(context)).not.toMatch(/private|foreign/);
			await operations({ json: true });
			const data = JSON.parse(log.mock.calls[1][0]);
			expect(data.projects[0].context.requests).toEqual(context.requests);
			Object.assign(data.projects[0].context, {
				stage: 'technical',
				acceptedBy: 'Demo',
				proof: 'falhou',
				blocker: 'failed',
				failureLabel: 'Falha conhecida',
				observer: { checked: '2020-01-01T00:00:00Z', validUntil: '2020-01-01T00:05:00Z' },
			});
			data.projects[0].manualNext = 'Revisar E10';
			const { document } = dom.window;
			dom.window.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => data });
			dom.window.eval(document.querySelector('script')!.textContent!);
			await vi.waitFor(() => expect(document.querySelector('#focus details')).toBeTruthy());
			expect(document.querySelector('#alerts')?.textContent).toContain(
				'Observador sem atualização'
			);
			expect(document.querySelector('#focus .pill')?.textContent).toBe('Falha conhecida');
			expect(document.querySelector('#focus')?.textContent).toContain('Revisar E10');
			const detail = document.querySelector('details.item') as HTMLDetailsElement;
			detail.open = true;
			detail.querySelector('button')!.click();
			const opened = document.querySelector('details.item[open]')!;
			expect(
				[...opened.querySelectorAll('.row span')]
					.map((n) => n.textContent)
					.filter((t) => t?.startsWith('reply-'))
			).toEqual(runs.map((r) => r.id));
			expect(opened.textContent).toContain('Cancelada');
			expect(opened.textContent).toContain('Resposta encerrada');
			expect(opened.textContent).toContain('Sem tentativas com vínculo verificado');
			opened.querySelector('button')!.click();
			expect(document.querySelector('details.item[open]')?.textContent).not.toContain('reply-');
		} finally {
			dom.window.close();
			links.length = 0;
			log.mockRestore();
		}
	});
	it('derives a read-only group without a board and never accepts a record there', async () => {
		readRuns.mockReturnValueOnce([]);
		const { projects } = await operationsSnapshot('', 'group');
		expect(projects).toHaveLength(1);
		expect(projects[0].context).toMatchObject({
			groupId: 'group',
			offline: true,
			requests: [],
			ledgerAvailable: true,
		});
		await expect(operations({ record: 'no-file' })).rejects.toThrow('--board');
		await expect(operationsSnapshot('', 'missing')).rejects.toThrow('Nenhum grupo');
	});
	it('reads closed tabs from session references without treating a technical result as acceptance', async () => {
		links.push({
			groupId: 'group',
			tabId: 'closed',
			messageId: 'origin',
			eventId: 'event',
			targetId: 'one',
			targetTabId: 'other',
			targetMessageId: 'answer',
			at: 1,
			sentAt: 2,
			queued: true,
		});
		try {
			readRuns.mockReturnValueOnce([
				{
					id: 'r',
					sessionId: 'one-ai-other',
					tabId: 'other',
					metadata: { activityKind: 'reply', messageId: 'answer', campaignId: 'project' },
					status: 'completed',
					createdAt: 3,
					updatedAt: 4,
					artifacts: [{ path: 'private' }],
					checks: [],
				},
			]);
			const { projects } = await operationsSnapshot('', 'group');
			const c = projects[0].context;
			expect(c.requests).toMatchObject([
				{
					origin: { messageId: 'origin' },
					tasks: [{ attempts: 1, status: 'completed', campaignId: 'project', artifacts: 1 }],
					humanDecision: 'unknown',
					delivery: 'unconfirmed',
				},
			]);
			expect(c.acceptedBy).toBeUndefined();
			expect(JSON.stringify(c)).not.toContain('private');
		} finally {
			links.length = 0;
		}
	});
	it('serves one private address that only a launcher can stop', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'central-'));
		const endpoint = join(dir, 'address');
		try {
			await operations({ serve: true, endpoint });
			await vi.waitFor(() => expect(existsSync(endpoint)).toBe(true));
			const { url } = JSON.parse(readFileSync(endpoint, 'utf8'));
			const page = await fetch(url);
			expect(page.headers.get('x-central-build')).toMatch(/^[a-f0-9]{16}$/);
			await page.text();
			const stop = (headers = {}) => fetch(url + 'stop', { method: 'POST', headers });
			expect((await stop({ Origin: new URL(url).origin })).status).toBe(403);
			expect((await fetch(url + 'stop')).status).toBe(404);
			expect((await stop()).status).toBe(204);
			await vi.waitFor(() => expect(fetch(url)).rejects.toThrow());
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it('uses Auto Run checkbox semantics and preserves source line numbers', () => {
		expect(boardTasks('- [x] done\n~~~\n- [ ] ignored\n~~~\n* [ ] next')).toEqual([
			{ line: 1, done: true, text: 'done' },
			{ line: 5, done: false, text: 'next' },
		]);
	});
	it('matches live tabs and groups retries without exposing messages or inferring work from naming', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'board-'));
		try {
			const file = join(dir, 'board.json');
			writeFileSync(
				file,
				JSON.stringify([
					{
						name: 'Demo',
						owner: 'Editor',
						groupId: 'group',
						objective: 'Demo',
						note: 'Start',
						reviewed: 'Today',
						next: 'Check',
						acceptance: 'Test',
						evidence: [],
					},
				])
			);
			const log = vi.spyOn(console, 'log').mockImplementation(() => {});
			try {
				await operations({ board: file, json: true });
				const output = log.mock.calls.at(-1)?.[0];
				expect(JSON.parse(output).projects[0].latestAutoRun.type).toBe('AUTO');
				expect(output).not.toContain('Previous attempt');
			} finally {
				log.mockRestore();
			}
			const now = Date.now();
			const tab = { agentId: 'one', tabId: 'tab', state: 'busy', name: 'Test' };
			const reply = {
				sessionId: 'one-ai-tab',
				tabId: 'tab',
				status: 'failed',
				prompt: 'private',
				createdAt: now - 10000,
				updatedAt: now - 9000,
				metadata: { activityKind: 'reply', messageId: 'm' },
			};
			const second = { ...reply, createdAt: now - 2000, updatedAt: now - 1000, status: 'running' };
			readRuns.mockReturnValue([
				second,
				reply,
				{ ...second, sessionId: 'two-ai-tab' },
				{ ...second, createdAt: now, metadata: { activityKind: 'tab-naming', messageId: 'n' } },
			]);
			const responses: Record<string, unknown> = {
				auto_run_state: { state: null },
				plan_usage: {},
				desktop_sessions_list: { sessions: [tab] },
				cue_activity: {
					entries: [{ sessionId: 'one', timestamp: now, status: 'completed', result: 'private' }],
				},
			};
			const commands: string[] = [];
			const snapshot = async () => {
				connect.mockImplementationOnce((fn) =>
					fn({
						sendCommand: (request: { type: string }, type: string) => {
							commands.push(request.type);
							return responses[type];
						},
					})
				);
				return (await operationsSnapshot(file)).projects[0].agents[0];
			};
			const active = await snapshot();
			expect(active.status).toBe('Inativo');
			expect(active.chat).toMatchObject([
				{ state: 'busy', lastReply: { attempts: 2, intervalMs: 7000 } },
			]);
			expect(active.latestCue).toEqual({ timestamp: now, status: 'completed' });
			expect(JSON.stringify(active)).not.toContain('private');
			tab.state = 'idle';
			second.status = 'failed';
			queue.push({ id: 'm', tabId: 'tab', quotaRetryAt: now + 900000 });
			expect((await snapshot()).chat?.[0].quotaRetryAt).toBe(now + 900000);
			queue.length = 0;
			second.status = 'completed';
			expect((await snapshot()).chat).toMatchObject([
				{
					state: 'idle',
					lastReply: {
						status: 'completed',
						attempts: 2,
						executionMs: 2000,
						intervalMs: 7000,
						totalMs: 9000,
					},
				},
			]);
			expect((await operationsSnapshot(file)).projects[0].agents[0].chat).toBeUndefined();
			expect([...new Set(commands)]).toEqual([
				'get_auto_run_state',
				'list_desktop_sessions',
				'get_plan_usage',
				'get_cue_activity',
			]);
		} finally {
			queue.length = 0;
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it('keeps manualNext alongside the human decision warning in operations --context', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'operations-context-'));
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			const board = join(dir, 'board.json');
			const document = join(dir, 'work.md');
			writeFileSync(document, '<!-- MAESTRO:HITL reason="Review" -->\n- [ ] Second');
			writeFileSync(
				board,
				JSON.stringify([
					{
						groupId: 'group',
						name: 'Demo',
						owner: 'Editor',
						objective: 'Demo',
						note: 'Start',
						reviewed: 'Today',
						next: 'Check evidence',
						acceptance: 'Test',
						document,
						evidence: [],
					},
				])
			);
			await operations({ board, context: 'group', json: true });
			expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
				manualNext: 'Check evidence',
				next: 'Aguarda decisão humana na linha 1. Review',
				blocker: 'Aguarda decisão humana na linha 1. Review',
				guard: expect.stringContaining('não autoriza reenvio'),
			});
		} finally {
			log.mockRestore();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('keeps project evidence and summaries available offline without assuming idle', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'board-'));
		try {
			const file = join(dir, 'board.json');
			const document = join(dir, 'work.md');
			writeFileSync(document, '- [ ] First');
			writeFileSync(
				file,
				JSON.stringify([
					{
						name: 'Demo',
						owner: 'Editor',
						groupId: 'group',
						objective: 'Demo',
						note: 'Start',
						reviewed: 'Today',
						next: 'Check',
						acceptance: 'Test',
						document,
						evidence: [document, join(dir, 'missing')],
					},
				])
			);
			const data = await operationsSnapshot(file);
			expect(data.host.totalMemoryBytes).toBeGreaterThan(0);
			expect(data.host.freeMemoryBytes).toBeGreaterThanOrEqual(0);
			if (data.host.cpuPercent !== undefined) {
				expect(data.host.cpuPercent).toBeGreaterThanOrEqual(0);
				expect(data.host.cpuPercent).toBeLessThanOrEqual(100);
			}
			const p = data.projects[0];
			expect(p.agents).toMatchObject([{ status: 'Indisponível' }]);
			expect(p.consultations).toBe(1);
			expect(p.cue).toBeUndefined();
			expect(p.evidence.map((e) => e.available)).toEqual([true, false]);
			expect(p.document?.tasks?.[0].text).toBe('First');
			expect(p.next).toContain('linha 1');
			expect(p.manualNext).toBe('Check');
			expect(JSON.stringify(data)).not.toContain('private');
			expect(p.history).toHaveLength(12);
			expect(p.latestAutoRun).toMatchObject({ summary: 'Previous attempt', completedTaskCount: 0 });
			writeFileSync(
				document,
				'<!-- MAESTRO:MODEL tier="high" effort="high" -->\n<!-- MAESTRO:HITL reason="Review" -->\n- [ ] Second'
			);
			const pending = (await operationsSnapshot(file)).projects[0];
			expect(pending.next).toContain('decisão humana na linha 2');
			expect(pending.agents[0].nextTurn).toMatchObject({ model: 'gpt-6.2-sol', effort: 'xhigh' });
			expect(pending.agents[0].nextTurn?.warnings).toHaveLength(1);
			writeFileSync(
				document,
				'<!-- MAESTRO:HITL reason="Review" -->\n- [ ] Second\n<!-- maestro:halt: broken -->'
			);
			expect((await operationsSnapshot(file)).projects[0].next).toContain('linha 3. broken');
			writeFileSync(document, '- [x] First');
			const completed = (await operationsSnapshot(file)).projects[0];
			expect(completed.document?.tasks?.[0].done).toBe(true);
			expect(completed.next).toContain('evidências indisponíveis');
			expect(completed.missingEvidence).toEqual([join(dir, 'missing')]);
			writeFileSync(join(dir, 'missing'), '');
			const empty = (await operationsSnapshot(file)).projects[0];
			expect(empty.emptyEvidence).toEqual([join(dir, 'missing')]);
			expect(empty.next).toContain('evidências vazias');
			writeFileSync(join(dir, 'missing'), 'Report');
			expect((await operationsSnapshot(file)).projects[0].next).toContain('Confira o aceite');
			writeFileSync(document, '# Empty');
			expect((await operationsSnapshot(file)).projects[0].next).toContain('Confira o documento');
			writeFileSync(file, '[]');
			await expect(operationsSnapshot(file)).rejects.toThrow('Invalid operations board');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('authoritative delivery board', () => {
	it('resolves the same handoff across chat, retry and rollover without dispatching', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'linked-'));
		try {
			const source = join(dir, 'source.json'),
				board = join(dir, 'general.json'),
				document = join(dir, 'plan.md'),
				input = join(dir, 'event.json'),
				proof = join(dir, 'proof.json');
			const manual = {
				groupId: 'fixture',
				name: 'Demo',
				owner: 'Author',
				objective: 'Demo',
				note: 'Review',
				next: 'E10',
				acceptance: 'Review',
				reviewed: 'Today',
				evidence: [],
			};
			const other = { ...manual, groupId: 'independent' };
			writeFileSync(document, '- [ ] E22.1');
			writeFileSync(source, JSON.stringify([{ ...manual, document }]));
			writeFileSync(board, JSON.stringify([manual, other]));
			const current = async (path = board) =>
				(await operationsSnapshot(path, 'fixture')).projects[0];
			expect((await current()).next).toBe('E10');
			expect((await current(source)).context.task).toBe('E22.1');
			writeFileSync(board, JSON.stringify([{ groupId: 'fixture', source }, other]));
			expect((await current()).context).toEqual((await current(source)).context);
			const delivery = {
				batch: 'E23',
				task: 'E23.1',
				agent: 'Author',
				attempt: 1,
				revision: 'rev1',
				channel: 'chat',
				at: Date.now(),
				proof,
			};
			for (const [failureDisposition, expected] of [
				['known', 'Falha conhecida'],
				['accepted-with-reservations', 'Aceita com ressalva'],
				['new', 'Falha nova'],
				['unexpected', 'Falhou'],
				[undefined, 'Falhou'],
			]) {
				writeFileSync(
					source,
					JSON.stringify([
						{
							...manual,
							note: 'Falha conhecida, aceita com ressalva',
							delivery: { ...delivery, id: 'demo', stage: 'failed', failureDisposition },
						},
					])
				);
				expect((await centralSummary(source, 'fixture')).summary).toMatchObject({
					failureLabel: expected,
					next: 'E10',
				});
				expect((await current()).context).toMatchObject({ failureLabel: expected });
			}
			expect((await current()).context.observer).toBeUndefined();
			writeFileSync(board, JSON.stringify([{ groupId: 'fixture', source: 'source.json' }, other]));
			const expired = '2020-01-01T00:00:00Z';
			const failedProof = join(dir, 'failed.json');
			writeFileSync(
				failedProof,
				JSON.stringify({ ...delivery, groupId: 'fixture', result: 'failed' })
			);
			writeFileSync(
				source,
				JSON.stringify([
					{
						...manual,
						observacaoPrumo: { validaAte: expired },
						delivery: {
							...delivery,
							proof: failedProof,
							id: 'demo',
							stage: 'technical',
							failureDisposition: 'known',
						},
					},
				])
			);
			expect(await current()).toMatchObject({
				manualNext: 'E10',
				next: expect.stringContaining('Falha conhecida'),
				context: { proof: 'falhou', failureLabel: 'Falha conhecida' },
			});
			for (const validUntil of ['2020-01-01T00:05:00Z', '2099-01-01T00:05:00Z']) {
				const checked = validUntil.replace('00:05', '00:00');
				writeFileSync(
					source + '.observador.json',
					JSON.stringify({
						versao: 1,
						conferidoEm: checked,
						validoAte: validUntil,
						resultado: 'sem mudança',
					})
				);
				expect((await current()).context.observer).toEqual({ checked, validUntil });
				for (const audience of ['desktop', 'cli'] as const) {
					expect((await centralSummary(board, 'fixture', audience)).summary).toMatchObject({
						validUntil: expired,
						observer: { checked, validUntil },
						proof: 'falhou',
						failureLabel: 'Falha conhecida',
						next: 'E10',
					});
				}
			}
			writeFileSync(source + '.observador.json', '{}');
			expect((await current()).context.observer).toBeNull();
			expect(await centralSummary(undefined, 'fixture')).toEqual({ status: 'unconfigured' });
			expect(await centralSummary(board, 'absent')).toEqual({ status: 'missing' });
			writeFileSync(board, JSON.stringify([{ groupId: 'fixture', source: '../outside.json' }]));
			expect(await centralSummary(board, 'fixture')).toEqual({ status: 'unavailable' });
			writeFileSync(board, JSON.stringify([{ groupId: 'fixture', source: 'source.json' }, other]));
			writeFileSync(
				source,
				JSON.stringify([
					{
						...manual,
						document,
						observacaoPrumo: {
							fontes: {
								'git.head': '1234567',
								'painel.head': 'abcdef1',
								cli: 'https://private.invalid token=private',
								central: {
									versao: 1,
									dailyDisponivel: true,
									cartoes: [
										{ id: 'EX-1', jira: 'Concluído' },
										{
											id: 'EX-2',
											ordem: 1,
											jira: 'Concluído',
											dependeDe: ['EX-1'],
											comentario: { estado: 'Pendente', texto: 'LOCAL_ONLY_CARD' },
											cenarios: [
												{ id: 'CT-01', estado: 'Independente', texto: 'LOCAL_ONLY_SCENARIO' },
											],
										},
									],
								},
							},
						},
					},
				])
			);
			expect(JSON.stringify(await centralSummary(board, 'fixture'))).not.toContain('LOCAL_ONLY');
			const summary = await centralSummary(board, 'fixture', 'desktop');
			expect(summary.summary).toMatchObject({
				head: '1234567',
				runRevision: 'abcdef1',
				cards: [
					{ id: 'EX-2', review: true, dependencies: ['EX-1'], scenarios: [{ id: 'CT-01' }] },
					{ id: 'EX-1', review: false },
				],
			});
			expect(JSON.stringify(summary)).not.toContain('private');
			expect(summary.summary?.cards[0]).toMatchObject({
				comment: 'LOCAL_ONLY_CARD',
				scenarios: [{ text: 'LOCAL_ONLY_SCENARIO' }],
			});
			const log = vi.spyOn(console, 'log').mockImplementation(() => {});
			try {
				await operations({ board, context: 'fixture', json: true });
				expect(JSON.parse(log.mock.calls[0][0]).board.summary.cards[0]).toEqual({
					id: 'EX-2',
					status: 'Concluído',
					order: 1,
					dependencies: ['EX-1'],
				});
				await operations({ board, json: true });
				expect(log).toHaveBeenCalledTimes(2);
				expect(JSON.stringify(log.mock.calls)).not.toMatch(/LOCAL_ONLY|Independente|CT-01/);
			} finally {
				log.mockRestore();
			}
			expect(JSON.stringify(summary)).not.toContain(document);
			writeFileSync(source, JSON.stringify([{ ...manual, document }]));
			const stale = (await current()).version;
			writeFileSync(
				input,
				JSON.stringify({
					expected: stale,
					project: { ...manual, delivery: { ...delivery, id: 'stale', stage: 'planned' } },
				})
			);
			writeFileSync(document, '- [x] E22.1');
			expect(() => recordDelivery(source, input)).toThrow(/versão divergente/);
			expect((await current()).context).toMatchObject({
				task: 'Sem tarefa aberta',
				blocker: 'Prova ausente',
			});
			expect((await current()).version).not.toBe(stale);
			const update = async (stage: string, attempt = 1) => {
				const expected = (await current()).version;
				writeFileSync(
					input,
					JSON.stringify({
						expected,
						project: {
							...manual,
							next: 'Review',
							delivery: { ...delivery, id: stage, stage, attempt },
						},
					})
				);
				recordDelivery(source, input);
				expect(() => recordDelivery(source, input)).toThrow(/repetido/);
				const p = await current();
				expect(p.context).toEqual((await current(source)).context);
				expect(p.latestAutoRun).toBeUndefined();
				return p;
			};
			for (const stage of ['interrupted', 'quota', 'paused', 'failed', 'human']) {
				const p = await update(stage);
				expect(p.context).toMatchObject({
					stage,
					blocker: stage,
					channel: 'chat',
					task: 'E23.1',
					offline: true,
				});
				expect(p.next).toContain('Não reenvie');
			}
			const resumed = await update('running', 2);
			expect(resumed.records).toEqual(['interrupted', 'quota', 'paused', 'failed', 'human']);
			expect(resumed.context.attempt).toBe(2);
			expect((await update('technical', 2)).context.proof).toBe('ausente');
			const result = { ...delivery, groupId: 'fixture', attempt: 2, result: 'passed' };
			for (const [raw, status] of [
				[' ', 'vazia'],
				['not json', 'não verificável'],
				[JSON.stringify({ ...result, result: 'skipped' }), 'teste pulado'],
				[JSON.stringify({ ...result, revision: 'rev2' }), 'incompatível'],
				[JSON.stringify({ ...result, groupId: 'other' }), 'incompatível'],
				[JSON.stringify({ ...result, result: 'failed' }), 'falhou'],
				[JSON.stringify(result), 'compatível'],
			]) {
				writeFileSync(proof, raw);
				const p = await current();
				expect(p.context.proof).toBe(status);
				if (status === 'falhou') {
					expect.soft(p.context.failureLabel).toBe('Falhou');
					expect
						.soft((await centralSummary(board, 'fixture')).summary?.failureLabel)
						.toBe('Falhou');
				}
				expect((await centralSummary(board, 'fixture')).summary?.proof).toBe(status);
				expect(p.context.acceptedBy).toBeUndefined();
				expect(p.context.publication).toBeUndefined();
			}
			expect((await current()).next).toContain('Aguarde aceite');
			writeFileSync(source, JSON.stringify([manual, manual]));
			expect((await current()).conflict).toContain('duplicado');
			expect(await centralSummary(board, 'fixture')).toEqual({ status: 'unavailable' });
			expect((await current()).next).not.toContain('E10');
			writeFileSync(source, 'invalid');
			expect((await current()).conflict).toContain('indisponível');
			expect((await operationsSnapshot(board)).projects[1].next).toBe('E10');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

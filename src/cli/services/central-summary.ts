import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { expandTilde } from '../../shared/pathUtils';
import { redactOperationValue } from '../../shared/deliveryFlow';
import { compareProof, validBrief, failureLabel } from './operations-board';

// Open only regular files. Bound reads even if the file grows after stat.
async function readLocal(file: string, limit: number) {
	if (
		!isAbsolute(file) ||
		file.startsWith('\\\\') ||
		file.startsWith('//') ||
		!/\.json$/i.test(file)
	)
		throw Error('Invalid local file');
	const stat = await lstat(file);
	if (!stat.isFile() || stat.size > limit) throw Error('Invalid file');
	const handle = await open(
		file,
		constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
	);
	try {
		const actual = await handle.stat();
		if (!actual.isFile() || actual.size > limit || actual.ino !== stat.ino)
			throw Error('File changed');
		const buffer = Buffer.alloc(actual.size + 1);
		let offset = 0;
		while (offset < buffer.length) {
			const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
			if (!bytesRead) break;
			offset += bytesRead;
		}
		if (offset !== actual.size) throw Error('File changed');
		return buffer.toString('utf8', 0, offset).trim();
	} finally {
		await handle.close();
	}
}

export async function readObserver(source: string) {
	try {
		const data = JSON.parse(await readLocal(source + '.observador.json', 64000));
		const checked = data.conferidoEm,
			validUntil = data.validoAte;
		if (
			data.versao !== 1 ||
			typeof checked !== 'string' ||
			typeof validUntil !== 'string' ||
			!(Date.parse(checked) < Date.parse(validUntil))
		)
			return null;
		return { checked, validUntil };
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null;
	}
}

function label(value: unknown) {
	return typeof value === 'string' ? value.trim().slice(0, 600) : '';
}

// Long prose written by the person or agent responsible for the group.
function text(value: unknown) {
	return typeof value === 'string' ? value.trim().slice(0, 4000) : '';
}

async function groupRow(file: string, groupId: string) {
	const rows = JSON.parse(await readLocal(file, 8_000_000));
	if (!Array.isArray(rows) || !rows.length) throw Error('Invalid board');
	const matches = rows.filter((row) => row?.groupId === groupId);
	if (matches.length > 1) throw Error('Duplicate group');
	return matches[0];
}

function fields(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function cardDetails(value: unknown, daily: boolean) {
	const c = fields(value);
	const comment = fields(daily ? c.comentario : undefined);
	const status = label(c.jira);
	const state = label(comment.estado);
	const scenarios =
		daily && Array.isArray(c.cenarios)
			? c.cenarios
					.slice(0, 100)
					.map(fields)
					.map((item) => ({
						id: label(item.id),
						state: label(item.estado),
						text: label(item.texto),
					}))
					.filter((item) => item.id)
			: [];
	return {
		id: label(c.id),
		status,
		title: label(c.titulo),
		order:
			typeof c.ordem === 'number' && Number.isSafeInteger(c.ordem) && c.ordem > 0
				? c.ordem
				: undefined,
		category: label(c.grupo),
		reason: label(c.motivo),
		dependencies: Array.isArray(c.dependeDe)
			? c.dependeDe.slice(0, 100).map(label).filter(Boolean)
			: [],
		state,
		comment: label(comment.texto),
		scenarios,
		review:
			/^(concluído|done|closed)$/i.test(status) &&
			[state, ...scenarios.map((item) => item.state)].some((v) =>
				/^(pendente|reprovad[ao]|bloquead[ao])$/i.test(v)
			),
	};
}

// Renderer input is a group id only. Never return raw board rows, paths or history.
export async function centralSummary(
	file: string | undefined,
	groupId: string,
	audience: 'desktop' | 'cli' = 'cli'
) {
	if (!file) return { status: 'unconfigured' } as const;
	try {
		let source = file;
		let row = await groupRow(source, groupId);
		if (!row) return { status: 'missing' } as const;
		if (row.source !== undefined) {
			if (
				typeof row.source !== 'string' ||
				!/^[^/\\:]+\.json$/i.test(row.source) ||
				row.delivery ||
				row.document ||
				row.evidence?.length
			)
				throw Error('Invalid source');
			source = resolve(dirname(file), row.source);
			row = await groupRow(source, groupId);
		}
		if (!row || row.source !== undefined || !validBrief(row)) throw Error('Invalid brief');
		const d = row.delivery;
		let proof = 'ausente';
		if (d?.proof) {
			try {
				proof = compareProof(groupId, d, await readLocal(expandTilde(d.proof), 2_000_000));
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') proof = 'não verificável';
			}
		}
		const observation = row.observacaoPrumo;
		const sources = observation?.fontes ?? {};
		const run = sources.rodada;
		const detail = fields(sources.central);
		const detailed = detail.versao === 1 && Array.isArray(detail.cartoes);
		const items: unknown[] = detailed
			? (detail.cartoes as unknown[])
			: Object.keys(sources)
					.filter((key) => /^jira\.[\w-]+$/.test(key))
					.map((key) => ({ id: key.slice(5) }));
		const daily = detailed && detail.dailyDisponivel === true;
		const cards = items
			.slice(0, 500)
			.map((item) => cardDetails(item, daily && audience === 'desktop'))
			.filter((c) => /^[\w-]+$/.test(c.id))
			.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
		const summary = {
			demand: detailed ? label(detail.demanda) : '',
			day: detailed ? label(detail.dia) : '',
			daily,
			reference: detailed ? label(detail.referencia) : '',
			validUntil: label(observation?.validaAte),
			name: label(row.name),
			task: label(d?.task ?? row.objective),
			next: label(row.next),
			note: text(row.note),
			acceptance: text(row.acceptance),
			accepted: label(d?.acceptedBy),
			agent: label(d?.agent ?? row.owner),
			stage: label(d?.stage),
			observer: await readObserver(source),
			failureLabel: failureLabel(d, proof),
			blocker: label(d?.blocker),
			record: label(d?.id),
			batch: label(d?.batch),
			attempt: d ? Number(d.attempt) : undefined,
			at: d ? Number(d.at) : undefined,
			revision: label(d?.revision),
			proof,
			observed: label(observation?.quando),
			renew: label(observation?.renovar),
			run: label(run?.id),
			runStatus: label(run?.estado),
			runRevision: label(sources['painel.head']),
			head: label(sources['git.head']),
			cli: label(sources.cli),
			warning: label(sources['cli.aviso']),
			cards,
		};
		return {
			status: 'ready',
			summary: JSON.parse(JSON.stringify(summary, redactOperationValue)) as typeof summary,
		} as const;
	} catch {
		return { status: 'unavailable' } as const;
	}
}

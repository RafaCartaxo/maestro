import { readFileSync, statSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, isAbsolute, basename } from 'node:path';
import { atomicWriteFileSync, withFileLockSync } from '../../shared/crossProcessLock';
import { resolveCliPath } from '../utils/parse';

interface Delivery {
	failureDisposition?: 'new' | 'known' | 'accepted-with-reservations';
	id: string;
	batch: string;
	task: string;
	agent: string;
	attempt: number;
	channel: 'chat' | 'auto';
	stage:
		| 'planned'
		| 'running'
		| 'quota'
		| 'paused'
		| 'interrupted'
		| 'failed'
		| 'technical'
		| 'human';
	revision: string;
	blocker?: string;
	proof?: string;
	acceptedBy?: string;
	publication?: string;
	at: number;
}

export function failureLabel(d?: Delivery, proof?: string) {
	if (!d || (d.stage !== 'failed' && proof !== 'falhou')) return undefined;
	switch (d.failureDisposition) {
		case 'new':
			return 'Falha nova';
		case 'known':
			return 'Falha conhecida';
		case 'accepted-with-reservations':
			return 'Aceita com ressalva';
		default:
			return 'Falhou';
	}
}
interface ProjectBrief {
	name: string;
	groupId: string;
	owner: string;
	objective: string;
	note: string;
	next: string;
	reviewed: string;
	acceptance: string;
	document?: string;
	evidence: string[];
	delivery?: Delivery;
}

export function validBrief(p: ProjectBrief) {
	return (
		p &&
		['name', 'groupId', 'owner', 'objective', 'note', 'next', 'reviewed', 'acceptance'].every(
			(key) =>
				typeof p[key as keyof ProjectBrief] === 'string' &&
				String(p[key as keyof ProjectBrief]).trim()
		) &&
		(p.document === undefined || typeof p.document === 'string') &&
		Array.isArray(p.evidence) &&
		p.evidence.every((file) => typeof file === 'string') &&
		(p.delivery === undefined || validDelivery(p.delivery))
	);
}

function validDelivery(d: Delivery) {
	return (
		d &&
		[d.id, d.batch, d.task, d.agent, d.revision].every((s) => typeof s === 'string' && s.trim()) &&
		Number.isSafeInteger(d.attempt) &&
		d.attempt > 0 &&
		Number.isSafeInteger(d.at) &&
		d.at > 0 &&
		Object.keys(d).every((key) =>
			[
				'id',
				'batch',
				'task',
				'agent',
				'attempt',
				'channel',
				'stage',
				'revision',
				'blocker',
				'proof',
				'acceptedBy',
				'failureDisposition',
				'publication',
				'at',
			].includes(key)
		) &&
		['chat', 'auto'].includes(d.channel) &&
		[
			'planned',
			'running',
			'quota',
			'paused',
			'interrupted',
			'failed',
			'technical',
			'human',
		].includes(d.stage) &&
		[d.blocker, d.proof, d.acceptedBy, d.publication].every(
			(s) => s === undefined || (typeof s === 'string' && s.trim())
		)
	);
}

type Row = ProjectBrief & { source?: string; previous?: ProjectBrief[] };

function rows(path: string): Row[] {
	const data = JSON.parse(readFileSync(path, 'utf8'));
	if (
		!Array.isArray(data) ||
		!data.length ||
		!data.every(
			(p) =>
				p &&
				typeof p.groupId === 'string' &&
				p.groupId.trim() &&
				(p.source !== undefined
					? typeof p.source === 'string' && p.source.trim()
					: validBrief(p)) &&
				(p.previous === undefined || (Array.isArray(p.previous) && p.previous.every(validBrief)))
		)
	)
		throw Error('Invalid operations board. See docs/central-de-entregas.md.');
	return data;
}

function version(row: Row) {
	// Recheck external effects under the writer lock too. The board itself can
	// stay unchanged while a chat or Auto Run advances the plan.
	const hash = createHash('sha256').update(JSON.stringify(row));
	for (const file of [row.document, row.delivery?.proof, ...row.evidence]) {
		if (!file) continue;
		try {
			const path = resolveCliPath(file);
			const stat = statSync(path, { bigint: true });
			hash.update(JSON.stringify([String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs)]));
			if (
				(file === row.document || file === row.delivery?.proof) &&
				stat.isFile() &&
				stat.size <= 2_000_000n
			) {
				hash.update(readFileSync(path));
			}
		} catch (error) {
			hash.update((error as NodeJS.ErrnoException).code ?? 'unavailable');
		}
	}
	return hash.digest('hex').slice(0, 32);
}

// A reference is one hop. An unavailable authority must never reactivate a stale plan.
export function readBoard(path: string, group?: string) {
	const board = rows(path);
	const ids = [...new Set(board.map((p) => p.groupId))].filter((id) => !group || id === group);
	if (!ids.length) throw Error('Grupo ausente na Central.');
	return ids.map((groupId) => {
		const local = board.filter((p) => p.groupId === groupId);
		const entry = local[0];
		let conflict = '';
		let row = entry;
		const source = entry.source ? resolve(dirname(path), entry.source) : path;
		if (local.length !== 1) conflict = 'Entradas duplicadas no painel para o grupo.';
		else if (entry.source) {
			try {
				const matches = rows(source).filter((p) => p.groupId === groupId);
				if (matches.length !== 1 || matches[0].source)
					conflict = 'Grupo ausente, duplicado ou vínculo indireto na fonte.';
				else {
					row = matches[0];
					if (entry.document || entry.delivery || entry.evidence?.length)
						conflict = 'Plano local e vínculo simultâneos. Remova o plano local.';
					if (
						[row.document, ...row.evidence, row.delivery?.proof].some(
							(f) => f && !isAbsolute(f) && !f.startsWith('~/')
						)
					)
						conflict = 'Use caminhos absolutos na fonte vinculada.';
				}
			} catch {
				conflict = 'Fonte indisponível ou inválida.';
			}
		}
		if (conflict) {
			conflict = [
				basename(path),
				basename(source),
				groupId,
				conflict,
				'Confira o vínculo antes de executar.',
			].join(' · ');
			row = {
				groupId,
				name: entry.name || groupId,
				owner: '?',
				objective: 'Conflito de fontes',
				note: conflict,
				next: conflict,
				acceptance: 'Pendente',
				reviewed: '?',
				evidence: [],
			};
		}
		const {
			previous,
			groupId: id,
			name,
			owner,
			objective,
			note,
			next,
			reviewed,
			acceptance,
			document,
			evidence,
			delivery,
		} = row;
		return {
			groupId: id,
			name,
			owner,
			objective,
			note,
			next,
			reviewed,
			acceptance,
			document,
			evidence,
			delivery,
			conflict,
			observerSource: conflict ? undefined : source,
			version: version(row),
			records: previous?.map((p) => p.delivery?.id).filter(Boolean) ?? [],
		};
	});
}

// Only an explicit CLI write to the authoritative board can advance a delivery.
export function recordDelivery(path: string, input: string) {
	const { expected, project } = JSON.parse(readFileSync(input, 'utf8'));
	if (lstatSync(path).isSymbolicLink()) throw Error('Use o caminho real da fonte.');
	if (
		!validBrief(project) ||
		project.source !== undefined ||
		project.previous !== undefined ||
		!project.delivery ||
		![project.document, ...project.evidence, project.delivery.proof].every(
			(f) => f === undefined || isAbsolute(f)
		)
	)
		throw Error('Registro inválido.');
	return withFileLockSync(path + '.lock', () => {
		const board = rows(path);
		const matches = board.filter((p) => p.groupId === project.groupId);
		const current = matches[0];
		if (matches.length !== 1 || current.source)
			throw Error('Atualize apenas a fonte única do grupo.');
		const { previous = [], ...last } = current;
		if (
			version(current) !== expected ||
			[...previous, last].some((p) => p.delivery?.id === project.delivery.id)
		)
			throw Error(
				'Registro repetido ou versão divergente. Releia o contexto e confira os efeitos persistidos.'
			);
		const updated = { ...project, previous: [...previous, last] };
		board[board.indexOf(current)] = updated;
		atomicWriteFileSync(path, JSON.stringify(board, null, '\t') + '\n', { mode: 0o600 });
		return { groupId: project.groupId, id: project.delivery.id, version: version(updated) };
	});
}

export function inspectProof(groupId: string, d?: Delivery) {
	if (!d?.proof) return 'ausente';
	try {
		const file = resolveCliPath(d.proof);
		const stat = statSync(file);
		if (!stat.isFile() || stat.size > 2_000_000) return 'não verificável';
		const raw = readFileSync(file, 'utf8').trim();
		return compareProof(groupId, d, raw);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'ausente' : 'não verificável';
	}
}

export function compareProof(groupId: string, d: Delivery, raw: string) {
	if (!raw) return 'vazia';
	const result = JSON.parse(raw);
	if (
		!result ||
		!['groupId', 'batch', 'task', 'revision', 'attempt', 'result'].every((k) =>
			Object.prototype.hasOwnProperty.call(result, k)
		)
	)
		return 'não verificável';
	if (
		result.groupId !== groupId ||
		result.batch !== d.batch ||
		result.task !== d.task ||
		result.revision !== d.revision ||
		result.attempt !== d.attempt
	)
		return 'incompatível';
	switch (result.result) {
		case 'passed':
			return 'compatível';
		case 'skipped':
			return 'teste pulado';
		case 'failed':
			return 'falhou';
		default:
			return 'não verificável';
	}
}

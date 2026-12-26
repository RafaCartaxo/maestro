import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isMacOS, isWindows } from '../../shared/platformDetection';
import { getConfigDir } from './storage';

/** Names the CLI file behind a running page, so an update replaces the old server. */
export const CENTRAL_BUILD_HEADER = 'x-central-build';

const CENTRAL_URL = /^http:\/\/127\.0\.0\.1:(\d{1,5})(\/[a-f0-9-]{36}\/)$/;
const START_TIMEOUT_MS = 30_000;

export function centralBuild(script = process.argv[1]): string {
	const path = realpathSync(script);
	return createHash('sha256')
		.update(`${path}:${statSync(path).mtimeMs}`)
		.digest('hex')
		.slice(0, 16);
}

/** The private file that keeps one address per board. Every launcher must agree on it. */
export function centralEndpoint(board: string): string {
	return board ? board + '.endpoint' : join(getConfigDir(), 'central.endpoint');
}

export function readCentralEndpoint(endpoint: string, board: string) {
	if (!existsSync(endpoint)) return;
	const stat = lstatSync(endpoint);
	if (!stat.isFile() || (!isWindows() && stat.mode & 0o077))
		throw Error('Endpoint deve ser arquivo privado.');
	const saved = JSON.parse(readFileSync(endpoint, 'utf8'));
	const match = CENTRAL_URL.exec(saved.url);
	if (saved.board !== board || !match || !Number(match[1]) || Number(match[1]) > 65535)
		throw Error('Endpoint inválido ou de outra Central.');
	return { url: saved.url as string, port: Number(match[1]), route: match[2] };
}

type Probe = 'ready' | 'outdated' | 'foreign' | 'down';

async function probe(url: string, build: string): Promise<Probe> {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
		await res.body?.cancel();
		if (!res.ok) return 'foreign';
		return res.headers.get(CENTRAL_BUILD_HEADER) === build ? 'ready' : 'outdated';
	} catch (error) {
		return (error as Error).name === 'TimeoutError' ? 'foreign' : 'down';
	}
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reuses the page of this board or starts it apart from this process. Returns its address. */
export async function startCentral(
	board: string,
	endpoint = centralEndpoint(board),
	timeoutMs = START_TIMEOUT_MS
): Promise<string> {
	const build = centralBuild();
	const saved = readCentralEndpoint(endpoint, board);
	if (saved) {
		const state = await probe(saved.url, build);
		if (state === 'ready') return saved.url;
		if (state === 'outdated') {
			const stop = await fetch(saved.url + 'stop', {
				method: 'POST',
				signal: AbortSignal.timeout(3000),
			}).catch(() => undefined);
			// A server from before this command cannot be asked to stop. Its page still works.
			if (stop && !stop.ok) return saved.url;
			for (let i = 0; i < 20 && (await probe(saved.url, build)) !== 'down'; i++) await wait(100);
		}
		// Another program took the port. Only a new address can work.
		if (state === 'foreign') rmSync(endpoint, { force: true });
	}
	const args = [process.argv[1], 'operations', '--serve', '--endpoint', endpoint];
	if (board) args.push('--board', board);
	const child = spawn(process.execPath, args, {
		detached: true,
		stdio: 'ignore',
		windowsHide: true,
		cwd: homedir(),
	});
	let spawnError: Error | undefined;
	child.on('error', (error) => {
		spawnError = error;
	});
	child.unref();
	const limit = Date.now() + timeoutMs;
	while (Date.now() < limit && !spawnError) {
		await wait(200);
		// The file may still be half written.
		let current: ReturnType<typeof readCentralEndpoint>;
		try {
			current = readCentralEndpoint(endpoint, board);
		} catch {
			continue;
		}
		if (current && (await probe(current.url, build)) === 'ready') return current.url;
		// Losing a race to another launcher also ends the child, so give the winner a moment.
		if (child.exitCode !== null) await wait(500);
		if (child.exitCode !== null && (!current || (await probe(current.url, build)) !== 'ready'))
			break;
	}
	throw Error(
		'A Central não iniciou. ' + (spawnError?.message ?? 'Confira o painel com operations --json.')
	);
}

export function openInBrowser(url: string): Promise<void> {
	const [command, args] = isMacOS()
		? ['open', [url]]
		: isWindows()
			? ['rundll32', ['url.dll,FileProtocolHandler', url]]
			: ['xdg-open', [url]];
	return new Promise((resolve, reject) => {
		const child = spawn(command as string, args as string[], { detached: true, stdio: 'ignore' });
		child.once('error', () => reject(Error('Nenhum navegador encontrado. Abra: ' + url)));
		child.once('spawn', () => {
			child.unref();
			resolve();
		});
	});
}

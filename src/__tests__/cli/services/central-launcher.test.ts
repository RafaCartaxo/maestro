import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	centralBuild,
	centralEndpoint,
	readCentralEndpoint,
	startCentral,
} from '../../../cli/services/central-launcher';

// Stands in for `operations --serve`: same address file, build header and stop route.
const FAKE_CLI = `
const fs = require('fs'), http = require('http'), crypto = require('crypto');
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const file = arg('--endpoint'), board = arg('--board');
const self = fs.realpathSync(process.argv[1]);
const build = crypto.createHash('sha256').update(self + ':' + fs.statSync(self).mtimeMs).digest('hex').slice(0, 16);
const saved = fs.existsSync(file) && new URL(JSON.parse(fs.readFileSync(file, 'utf8')).url);
const route = saved ? saved.pathname : '/' + crypto.randomUUID() + '/';
const server = http.createServer((req, res) => {
	res.setHeader('x-central-build', build);
	res.end(String(process.pid));
	if (req.url === route + 'stop') { server.close(); setTimeout(() => process.exit(), 50); }
}).listen(saved ? Number(saved.port) : 0, '127.0.0.1', () => {
	if (!saved) fs.writeFileSync(file, JSON.stringify({ board, url: 'http://127.0.0.1:' + server.address().port + route }), { flag: 'wx', mode: 0o600 });
});
setTimeout(() => process.exit(), 20000);
`;

describe('central launcher', () => {
	const argv = process.argv[1];
	let dir: string;
	let board: string;
	const pid = async (url: string) => (await fetch(url)).text();
	const stop = async () => {
		const saved = readCentralEndpoint(centralEndpoint(board), board);
		if (saved) await fetch(saved.url + 'stop', { method: 'POST' }).catch(() => undefined);
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'central-'));
		board = join(dir, 'board.json');
		process.argv[1] = join(dir, 'cli.js');
		writeFileSync(process.argv[1], FAKE_CLI);
	});
	afterEach(async () => {
		await stop();
		process.argv[1] = argv;
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	});

	it('starts once, reuses the page and replaces it after an update', async () => {
		const [first, second] = await Promise.all([startCentral(board), startCentral(board)]);
		expect(second).toBe(first);
		const running = await pid(first);
		expect(await startCentral(board)).toBe(first);
		expect(await pid(first)).toBe(running);

		const before = centralBuild();
		const later = statSync(process.argv[1]).mtimeMs / 1000 + 60;
		utimesSync(process.argv[1], later, later);
		expect(centralBuild()).not.toBe(before);
		expect(await startCentral(board)).toBe(first);
		expect(await pid(first)).not.toBe(running);
	});

	it('moves to a new address when another program holds the port', async () => {
		const other = createServer((_req, res) => res.writeHead(404).end());
		await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
		const { port } = other.address() as { port: number };
		const taken = `http://127.0.0.1:${port}/0f8fad5b-d9cb-469f-a165-70867728950e/`;
		writeFileSync(centralEndpoint(board), JSON.stringify({ board, url: taken }), { mode: 0o600 });
		try {
			expect(await startCentral(board)).not.toBe(taken);
		} finally {
			other.closeAllConnections();
			other.close();
		}
	});

	it('refuses the address of another board and reports a server that never starts', async () => {
		const endpoint = centralEndpoint(board);
		const url = 'http://127.0.0.1:9/0f8fad5b-d9cb-469f-a165-70867728950e/';
		writeFileSync(endpoint, JSON.stringify({ board: '/other', url }), { mode: 0o600 });
		await expect(startCentral(board)).rejects.toThrow('outra Central');
		rmSync(endpoint);
		writeFileSync(process.argv[1], 'process.exit(1)');
		await expect(startCentral(board)).rejects.toThrow('A Central não iniciou');
	});
});

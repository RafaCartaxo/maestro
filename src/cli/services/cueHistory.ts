import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { resolveEncoreFeatures } from '../../shared/encoreFeatureDefaults';
import type { HistoryEntry, SessionInfo } from '../../shared/types';
import {
	cueEventToHistoryEntry,
	cueGroupToHistoryEntry,
	foldCueGroups,
	queryCueEvents,
	queryCueGroups,
} from '../../shared/cue/history';
import { dropCueRowsAlreadyInJsonl, mergeEntriesById } from '../../shared/cue/historyMerge';
import { getConfigDir, readSettings } from './storage';

/** Read the desktop journal without starting Cue or loading Electron's native binding. */
export function withCueHistory(
	entries: HistoryEntry[],
	agents: SessionInfo[],
	since?: number,
	grouped = false
): HistoryEntry[] {
	const path = join(getConfigDir(), 'cue.db');
	if (!existsSync(path) || !resolveEncoreFeatures(readSettings().encoreFeatures).maestroCue)
		return entries;
	try {
		const sqlite = process.getBuiltinModule?.('node:sqlite');
		if (!sqlite) throw new Error('SQLite unavailable');
		const db = new sqlite.DatabaseSync(path, { readOnly: true });
		try {
			const rows = agents.flatMap((agent) => {
				const query = {
					sessionId: agent.id,
					sessionName: agent.name,
					projectPath: agent.projectRoot || agent.cwd,
					since,
				};
				return grouped
					? foldCueGroups(queryCueGroups(db, query), query).map(cueGroupToHistoryEntry)
					: queryCueEvents(db, query).map((event) => cueEventToHistoryEntry(event, query));
			});
			return mergeEntriesById(entries, grouped ? rows : dropCueRowsAlreadyInJsonl(entries, rows));
		} finally {
			db.close();
		}
	} catch {
		console.warn('Cue history unavailable. Check node:sqlite support and cue.db access.');
		return entries;
	}
}

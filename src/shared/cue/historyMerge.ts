import { sortEntriesByTimestamp } from '../history';
import type { HistoryEntry } from '../types';
/**
 * Widest plausible gap between when a Cue run was dispatched (the DB row's
 * `created_at`) plus its measured duration, and when the JSONL writer stamped
 * the completed run. Duration is sleep-aware while the two clocks are not, so
 * the tolerance is generous; it only has to be tighter than the interval
 * between two runs of the same trigger producing identical output.
 */
const CUE_DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

/**
 * A Cue run's identity as far as the two writers of the same run agreed on it.
 * For a run recorded after the output columns shipped, the JSONL entry and the
 * DB row carry byte-identical summaries - both derived from
 * `buildCuePersistedOutput()` - but different ids and different timestamps, so
 * id dedupe cannot see the overlap.
 */
function cueDuplicateKey(entry: HistoryEntry): string {
	return [
		entry.sessionId,
		entry.cueTriggerName ?? '',
		entry.cueEventType ?? '',
		entry.summary,
	].join(' ');
}

/**
 * The same identity MINUS the summary.
 *
 * Runs that finished before `output_excerpt` / `full_output` existed have NULL
 * in both columns, so `cueEventToHistoryEntry` falls back to
 * `buildCueRunSummary()` and labels the row `"Trigger" - Agent`. The JSONL
 * entry for that same run was written while stdout was still in hand, so it
 * carries the output excerpt instead. Two different strings for one run, which
 * the summary-keyed pass above cannot match - measured at 565 rows rendering
 * twice across the fleet on the day this shipped.
 *
 * Safe as a fallback because it is only reachable inside the window where BOTH
 * writers were live, and in that window every DB row passing the serve filter
 * has a JSONL twin by construction: the JSONL writer recorded every run that
 * produced output AND every run that did not complete cleanly, which is the
 * same predicate the DB read applies. Past that window the JSONL file holds no
 * CUE entries at all, so there is nothing for this to match against.
 */
function cueDuplicateKeyWithoutSummary(entry: HistoryEntry): string {
	return [entry.sessionId, entry.cueTriggerName ?? '', entry.cueEventType ?? ''].join(' ');
}

/**
 * Drop DB-sourced Cue rows that the JSONL file already carries.
 *
 * The JSONL Cue writes are gone, but every run recorded before they were
 * removed is still on disk, and stays there: past the Cue retention window
 * those entries are the only record of the run. Without this they would render
 * twice, once from each store.
 *
 * Each JSONL entry suppresses at most ONE database row, matched to the nearest
 * completion time. That matters for a trigger that says the same thing every
 * few minutes - N identical JSONL entries must hide N rows, not collapse the
 * whole series into one.
 */
export function dropCueRowsAlreadyInJsonl(
	jsonlEntries: HistoryEntry[],
	cueRows: HistoryEntry[]
): HistoryEntry[] {
	if (cueRows.length === 0) return cueRows;

	// Two indexes over the same JSONL entries: one keyed with the summary, one
	// without. An entry consumed from either index is removed from BOTH, so a
	// single JSONL entry can still only ever hide one database row.
	const byFullKey = new Map<string, JsonlCueRef[]>();
	const byTriggerKey = new Map<string, JsonlCueRef[]>();
	for (const entry of jsonlEntries) {
		if (entry.type !== 'CUE') continue;
		const ref: JsonlCueRef = { timestamp: entry.timestamp, consumed: false };
		pushRef(byFullKey, cueDuplicateKey(entry), ref);
		pushRef(byTriggerKey, cueDuplicateKeyWithoutSummary(entry), ref);
	}
	if (byFullKey.size === 0) return cueRows;

	return cueRows.filter((row) => {
		// The DB row is stamped at dispatch; the JSONL entry was stamped when
		// the run finished, so compare against the row's completion time.
		const finishedAt = row.timestamp + (row.elapsedTimeMs ?? 0);

		// Exact identity first. Anything it matches is a run both writers
		// described identically, so this is the high-confidence pass.
		if (consumeNearest(byFullKey.get(cueDuplicateKey(row)), finishedAt)) return false;

		// Then the summary-free fallback, for runs predating the output columns.
		if (consumeNearest(byTriggerKey.get(cueDuplicateKeyWithoutSummary(row)), finishedAt)) {
			return false;
		}

		return true;
	});
}

/** A JSONL Cue entry as seen by the duplicate scan, shared across both indexes. */
interface JsonlCueRef {
	timestamp: number;
	consumed: boolean;
}

function pushRef(index: Map<string, JsonlCueRef[]>, key: string, ref: JsonlCueRef): void {
	const bucket = index.get(key);
	if (bucket) bucket.push(ref);
	else index.set(key, [ref]);
}

/**
 * Consume the unconsumed entry nearest `finishedAt` within the tolerance.
 * Returns true when one was found, meaning the caller's row is a duplicate.
 */
function consumeNearest(bucket: JsonlCueRef[] | undefined, finishedAt: number): boolean {
	if (!bucket || bucket.length === 0) return false;

	let match: JsonlCueRef | null = null;
	let smallestDelta = CUE_DUPLICATE_WINDOW_MS;
	for (const ref of bucket) {
		if (ref.consumed) continue;
		const delta = Math.abs(ref.timestamp - finishedAt);
		if (delta <= smallestDelta) {
			smallestDelta = delta;
			match = ref;
		}
	}
	if (!match) return false;
	match.consumed = true;
	return true;
}

/**
 * Append `incoming` to `base`, skipping ids already present, and sort
 * newest-first. The same merge the shared-history overlay uses, shared so the
 * Cue rows join the list exactly the way foreign-host entries do.
 */
export function mergeEntriesById(base: HistoryEntry[], incoming: HistoryEntry[]): HistoryEntry[] {
	if (incoming.length === 0) return base;

	const seenIds = new Set(base.map((entry) => entry.id));
	const merged = [...base];
	for (const entry of incoming) {
		if (seenIds.has(entry.id)) continue;
		seenIds.add(entry.id);
		merged.push(entry);
	}
	return sortEntriesByTimestamp(merged);
}

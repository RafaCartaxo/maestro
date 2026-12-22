import type { CueHistoryGroup, HistoryEntry } from '../types';
import { buildCueRunSummary, parseSubscriptionName } from './cue-summary';
import type { CueEventType } from './contracts';

export interface CueEventRecord {
	id: string;
	type: string;
	triggerName: string;
	sessionId: string;
	subscriptionName: string;
	status: string;
	createdAt: number;
	completedAt: number | null;
	payload: string | null;
	pipelineId?: string | null;
	chainRootId?: string | null;
	parentEventId?: string | null;
	/**
	 * Provider session id (e.g. Claude's `session_id`) the run produced, parsed
	 * from agent stdout and written on completion. Distinct from `sessionId`
	 * (the Maestro agent id). Token attribution in the stats dashboard joins on
	 * this - the agents' on-disk session files are keyed by it. NULL until the
	 * run finishes, for command/shell runs, or when stdout carried no id.
	 */
	providerSessionId?: string | null;
	/**
	 * Failure reason for a non-completed run (trimmed stderr / agent error
	 * envelope). NULL for successful runs and for rows that never finished.
	 * Written on run completion so the activity log can explain WHY a dispatch
	 * failed without a DB dig - previously only `status` + the trigger payload
	 * were stored, which is what made the maestro-p 300s-timeout bug opaque.
	 */
	errorMessage?: string | null;
	/**
	 * Process exit code the run terminated with. For agent runs through
	 * maestro-p this is the distinguishing signal (3 = idle timeout, 4 =
	 * ready_timeout, 5 = first_byte_timeout, 6 = prompt_truncated, 7 =
	 * workspace_untrusted, 8 = terminal API error such as an unknown model, 9 =
	 * resumed session has no transcript on this host, 1 =
	 * tui_exited, 2 = limit, 0 = success). NULL when the run never produced an exit code (spawn error,
	 * still running) or for status flips that aren't run completions.
	 */
	exitCode?: number | null;
	/**
	 * Short, sentence-aligned body derived from the run's output - what a
	 * History row renders as its summary. NULL when the run printed nothing,
	 * which is what makes it the noise filter (see
	 * {@link CUE_EVENT_WORTH_SHOWING_SQL}).
	 */
	outputExcerpt?: string | null;
	/** Head-truncated stdout behind the excerpt. NULL for a silent run. */
	fullOutput?: string | null;
}

interface HistoryDatabase {
	prepare(sql: string): { all(...params: (string | number)[]): unknown[] };
}
/** Raw `SELECT * FROM cue_events` row shape, before camelCase mapping. */
export interface CueEventRow {
	id: string;
	type: string;
	trigger_name: string;
	session_id: string;
	subscription_name: string;
	status: string;
	created_at: number;
	completed_at: number | null;
	payload: string | null;
	pipeline_id: string | null;
	chain_root_id: string | null;
	parent_event_id: string | null;
	provider_session_id: string | null;
	error_message: string | null;
	exit_code: number | null;
	output_excerpt: string | null;
	full_output: string | null;
}

/** Single mapping from the on-disk row to {@link CueEventRecord}. */
export function rowToCueEventRecord(row: CueEventRow): CueEventRecord {
	return {
		id: row.id,
		type: row.type,
		triggerName: row.trigger_name,
		sessionId: row.session_id,
		subscriptionName: row.subscription_name,
		status: row.status,
		createdAt: row.created_at,
		completedAt: row.completed_at,
		payload: row.payload,
		pipelineId: row.pipeline_id,
		chainRootId: row.chain_root_id,
		parentEventId: row.parent_event_id,
		providerSessionId: row.provider_session_id,
		errorMessage: row.error_message,
		exitCode: row.exit_code,
		outputExcerpt: row.output_excerpt,
		fullOutput: row.full_output,
	};
}

/**
 * Whether a finished Cue run is worth a History row. A run earns one when
 * either is true:
 *
 * - It produced output - there is something to read.
 * - It did not complete cleanly (failed/timeout/stopped) - a silent failure is
 *   exactly the row worth keeping, precisely because it printed nothing.
 *
 * A silent success is a heartbeat with nothing to say: no `fullResponse`, a
 * summary that degrades to the bare trigger label, and a body that reads "This
 * run produced no captured output". Thousands of those per week are exactly
 * what buried real entries in the JSONL files.
 *
 * Exported so every reader of this table (History merge, activity-graph
 * buckets) filters on one predicate instead of three drifting copies.
 */
export const CUE_EVENT_WORTH_SHOWING_SQL = `(output_excerpt IS NOT NULL OR status != 'completed')`;

/**
 * Cue runs for one agent inside a time window, filtered to the runs worth
 * surfacing in History (see {@link CUE_EVENT_WORTH_SHOWING_SQL}).
 *
 * `since` is inclusive, `until` exclusive. Newest first, matching the order
 * the history read path merges on.
 */
export function queryCueEvents(
	db: HistoryDatabase,
	options: {
		sessionId: string;
		since?: number;
		until?: number;
		limit?: number;
	}
): CueEventRecord[] {
	const clauses = [`session_id = ?`];
	const params: (string | number)[] = [options.sessionId];
	if (options.since !== undefined) {
		clauses.push(`created_at >= ?`);
		params.push(options.since);
	}
	if (options.until !== undefined) {
		clauses.push(`created_at < ?`);
		params.push(options.until);
	}
	clauses.push(CUE_EVENT_WORTH_SHOWING_SQL);

	let sql = `SELECT * FROM cue_events WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`;
	if (options.limit !== undefined) {
		sql += ` LIMIT ?`;
		params.push(options.limit);
	}

	const rows = db.prepare(sql).all(...params) as CueEventRow[];
	return rows.map(rowToCueEventRecord);
}

/**
 * One trigger's runs inside a window, collapsed to a single row by
 * {@link queryCueGroups}.
 *
 * `latest` is the newest run in the group, mapped with the same
 * {@link rowToCueEventRecord} the ungrouped read path uses, so a caller can
 * render a one-run group as an ordinary row without a second mapping.
 */
export interface CueEventGroupCount {
	/** `pipeline_id` of the grouped runs; NULL for runs with no lineage. */
	pipelineId: string | null;
	/** Raw `subscription_name`, chain suffixes intact. */
	subscriptionName: string;
	/** Runs in the group, including silent failures. */
	runCount: number;
	/** Runs that did not reach `completed` - the same rule History paints red. */
	failureCount: number;
	/** The newest run in the group. Its `createdAt` IS the group's last run. */
	latest: CueEventRecord;
}

/**
 * Per-trigger rollup of the Cue runs worth showing for one agent, for the
 * History panel's collapsed rows.
 *
 * Grouping happens here rather than in the renderer because a week of a chatty
 * pipeline is thousands of rows: `Pedsidian-Command-Bus` alone put 1,382 of
 * them in one History list. This returns one row per `(pipeline_id,
 * subscription_name)` pair instead, which is at most a handful.
 *
 * Grouping stops at the raw subscription name on purpose. Collapsing the
 * `-chain-N` / `-fanin` steps of one pipeline onto a single label is a
 * NAME-parsing rule that already has a canonical owner in
 * `parseSubscriptionName()` (shared/cue/cue-summary.ts); re-implementing its
 * regex in SQL would be a second copy free to drift. The caller folds these
 * rows the rest of the way - the fold is over a handful of rows, not thousands.
 *
 * The bare columns in the `SELECT *` are not arbitrary: SQLite guarantees that
 * when a query contains exactly one `min()`/`max()` aggregate, every bare
 * column takes its value from the row that produced that extreme. `MAX(created_at)`
 * is that aggregate, so `latest` is the newest run of the group - which is
 * where `output_excerpt` (the group's preview body) comes from.
 *
 * `since` is inclusive, `until` exclusive. Newest last-run first.
 */
export function queryCueGroups(
	db: HistoryDatabase,
	options: {
		sessionId: string;
		since?: number;
		until?: number;
	}
): CueEventGroupCount[] {
	const clauses = [`session_id = ?`];
	const params: (string | number)[] = [options.sessionId];
	if (options.since !== undefined) {
		clauses.push(`created_at >= ?`);
		params.push(options.since);
	}
	if (options.until !== undefined) {
		clauses.push(`created_at < ?`);
		params.push(options.until);
	}
	clauses.push(CUE_EVENT_WORTH_SHOWING_SQL);

	const sql = `SELECT *,
			COUNT(*) AS run_count,
			MAX(created_at) AS last_run_at,
			SUM(status != 'completed') AS failure_count
		FROM cue_events
		WHERE ${clauses.join(' AND ')}
		GROUP BY pipeline_id, subscription_name
		ORDER BY last_run_at DESC`;

	const rows = db.prepare(sql).all(...params) as Array<
		CueEventRow & { run_count: number; failure_count: number }
	>;
	return rows.map((row) => ({
		pipelineId: row.pipeline_id,
		subscriptionName: row.subscription_name,
		runCount: row.run_count,
		failureCount: row.failure_count,
		latest: rowToCueEventRecord(row),
	}));
}

/**
 * Agent metadata that lives on the Session, not on the `cue_events` row. The
 * DB knows which agent ran a Cue job but not where that agent points or what
 * it is called today, so the caller supplies both.
 */
export interface CueHistoryQuery {
	/** Maestro agent id (`cue_events.session_id`). */
	sessionId: string;
	/** Inclusive lower bound on `created_at`, in ms. Unbounded when omitted. */
	since?: number;
	/** Exclusive upper bound on `created_at`, in ms. Unbounded when omitted. */
	until?: number;
	/** Row cap, newest first. */
	limit?: number;
	/** Agent display name, for the row's trigger/agent label. */
	sessionName?: string;
	/** Agent project root, used as the entry's `projectPath`. */
	projectPath?: string;
}

export function cueEventToHistoryEntry(
	event: CueEventRecord,
	query: CueHistoryQuery
): HistoryEntry {
	const payload = parseEventPayload(event.payload);
	const excerpt = event.outputExcerpt?.trim() ? event.outputExcerpt : null;
	const sourceSession = payload.sourceSession;

	return {
		id: event.id,
		type: 'CUE',
		timestamp: event.createdAt,
		summary:
			excerpt ??
			buildCueRunSummary({
				subscriptionName: event.subscriptionName,
				sessionName: query.sessionName ?? event.sessionId,
				event: {
					id: event.id,
					type: event.type as CueEventType,
					timestamp: new Date(event.createdAt).toISOString(),
					triggerName: event.triggerName,
					payload,
				},
			}),
		fullResponse: event.fullOutput ?? undefined,
		projectPath: query.projectPath ?? '',
		sessionId: event.sessionId,
		sessionName: query.sessionName,
		success: event.status === 'completed',
		elapsedTimeMs:
			event.completedAt != null ? Math.max(0, event.completedAt - event.createdAt) : undefined,
		cueTriggerName: event.subscriptionName,
		cueEventType: event.type,
		cueSourceSession: sourceSession != null ? String(sourceSession) : undefined,
	};
}

export function foldCueGroups(
	rows: CueEventGroupCount[],
	query: CueHistoryQuery
): CueHistoryGroup[] {
	const groups = new Map<string, CueHistoryGroup>();
	for (const row of rows) {
		const label = cueHistoryGroupLabel(row.pipelineId, row.subscriptionName);
		const existing = groups.get(label);
		if (!existing) {
			groups.set(label, {
				key: label,
				label,
				runCount: row.runCount,
				failureCount: row.failureCount,
				lastRunAtMs: row.latest.createdAt,
				latestEntry: cueEventToHistoryEntry(row.latest, query),
			});
			continue;
		}
		existing.runCount += row.runCount;
		existing.failureCount += row.failureCount;
		// Two chain steps of one pipeline: the group's preview body and time
		// come from whichever step ran most recently.
		if (row.latest.createdAt > existing.lastRunAtMs) {
			existing.lastRunAtMs = row.latest.createdAt;
			existing.latestEntry = cueEventToHistoryEntry(row.latest, query);
		}
	}

	const ordered = Array.from(groups.values()).sort((a, b) => b.lastRunAtMs - a.lastRunAtMs);
	return query.limit !== undefined ? ordered.slice(0, query.limit) : ordered;
}

/**
 * Pipeline-level label for a group of runs: the recorded pipeline name when
 * the runs carry lineage, else the subscription name with its `-chain-N` /
 * `-fanin` suffix stripped. Falls back to the raw name for the degenerate case
 * where stripping leaves nothing (a subscription literally named `-fanin`),
 * because an empty label would silently merge unrelated triggers.
 */
export function cueHistoryGroupLabel(pipelineId: string | null, subscriptionName: string): string {
	const pipeline = pipelineId?.trim();
	if (pipeline) return pipeline;
	const base = parseSubscriptionName(subscriptionName).base.trim();
	return base || subscriptionName;
}

/** Tolerant payload parse - a corrupt row must not break the History list. */
function parseEventPayload(payload: string | null | undefined): Record<string, unknown> {
	if (!payload) return {};
	try {
		const parsed = JSON.parse(payload);
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}
/**
 * A collapsed group of Cue runs, as the single History row that stands for it.
 *
 * The row IS the group's newest run - the panel's detail modal, keyboard
 * navigation and jump-to-session all keep operating on a real entry - with the
 * count and failure tally hung off it in `cueGroup`.
 *
 * A group of ONE run is returned unchanged. "lint-on-save - 1 run" is strictly
 * worse than the run's own summary, and it would put an expander on a row with
 * nothing behind it.
 */
export function cueGroupToHistoryEntry(group: CueHistoryGroup): HistoryEntry {
	if (group.runCount <= 1) return group.latestEntry;
	return {
		...group.latestEntry,
		cueGroup: {
			key: group.key,
			label: group.label,
			runCount: group.runCount,
			failureCount: group.failureCount,
		},
	};
}

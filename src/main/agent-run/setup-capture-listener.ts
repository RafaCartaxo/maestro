import { captureInspection } from './messageInspection';
import * as path from 'node:path';
/**
 * Wire the AgentRunCaptureService to the ProcessManager lifecycle (F1).
 *
 * Symmetric with setupExitListener: `spawn` creates the run, `exit` settles it.
 * Both handlers are guarded inside the service, so a capture failure never
 * disturbs spawning or the Cue/exit path. Terminal and group-chat sessions are
 * filtered inside the service (ISC-1.7).
 */

import type { ProcessManager } from '../process-manager';
import type { ProcessConfig } from '../process-manager/types';
import {
	findActiveRunBySession,
	getAgentRun,
	upsertAgentRun,
	appendAgentRunEvent,
} from '../../cli/services/agent-run-store';
import { logger } from '../utils/logger';
import { AgentRunCaptureService, type CaptureServiceDeps } from './capture-service';
import { broadcastRunUpdated, broadcastEventAppended } from './broadcast';
import { redactPrompt } from '../../shared/agent-run';
import {
	drainTurnUsage,
	recordTurnUsage,
	turnUsageStatsFields,
} from '../../shared/turnUsageLedger';
import { getSessionStorage } from '../agents/session-storage';
import { CodexSessionStorage } from '../storage/codex-session-storage';
import { getCodexHome } from '../agents/codex-config';
import { buildEnrichHook } from './producers';

const LOG_CONTEXT = '[AgentRunCapture]';

export interface CaptureListenerOptions {
	/** F2 enrich hook (git diff / usage / etc.), injected by the producers wave. */
	enrich?: CaptureServiceDeps['enrich'];
	/** F6 prompt redaction/gating, injected by the integrity wave. */
	preparePrompt?: CaptureServiceDeps['preparePrompt'];
}

export function setupAgentRunCapture(
	processManager: ProcessManager,
	options: CaptureListenerOptions = {}
): AgentRunCaptureService {
	const enrich = buildEnrichHook({});
	const service = new AgentRunCaptureService({
		getAgentRun,
		upsertAgentRun: (run) => {
			const saved = upsertAgentRun(run);
			broadcastRunUpdated(saved);
			return saved;
		},
		appendAgentRunEvent: (event) => {
			const saved = appendAgentRunEvent(event);
			broadcastEventAppended(saved);
			return saved;
		},
		findActiveRunBySession,
		enrich:
			options.enrich ??
			((run, exitCode) => {
				const kind = run.metadata?.activityKind;
				return kind === 'synopsis' || kind === 'tab-naming'
					? Promise.resolve({})
					: enrich(run, exitCode);
			}),
		preparePrompt: options.preparePrompt ?? redactPrompt,
		log: (level, message, error) => {
			logger[level](`${message}`, LOG_CONTEXT, error ? { error: String(error) } : undefined);
		},
	});

	const trackedSessions = new Map<
		string,
		{
			bindInspection?: (session: string) => void;
			model?: string;
			codex?: { start: number; sessionId?: string; accountDir?: string; local: boolean };
		}
	>();
	processManager.on('spawn', (config: ProcessConfig) => {
		const run = service.captureSpawn({
			sessionId: config.sessionId,
			toolType: config.toolType,
			cwd: config.cwd,
			tabId: config.tabId,
			prompt: config.prompt,
			worktreePath: config.projectPath,
			model: config.activityModel,
			agentName: config.activityAgentName,
			...(config.activity && {
				metadata: {
					messageId: config.activity.messageId,
					activityKind: config.activity.kind,
					...(config.activity.userTextCharacters !== undefined && {
						userTextCharacters: config.activity.userTextCharacters,
					}),
					...(config.activity.requestStart !== undefined && {
						requestStart: config.activity.requestStart,
						requestEnd: config.activity.requestEnd,
					}),
					...(config.activity.additions && { additions: config.activity.additions }),
					...(config.activityInput ?? { promptCharacters: config.prompt?.length ?? 0 }),
				},
			}),
		});
		if (run && config.activity) {
			trackedSessions.set(config.sessionId, {
				bindInspection: captureInspection(config, run.id),
				...(config.toolType === 'codex' && {
					codex: {
						start: run.createdAt,
						sessionId: config.agentSessionId,
						accountDir: path.resolve(
							config.cwd,
							getCodexHome({
								CODEX_HOME:
									config.customEnvVars?.CODEX_HOME ??
									config.shellEnvVars?.CODEX_HOME ??
									process.env.CODEX_HOME,
							})
						),
						local: !config.sshRemoteId && !config.sshStdinScript,
					},
				}),
			});
		}
	});

	processManager.on('session-id', (processId, agentSessionId) => {
		trackedSessions.get(processId)?.bindInspection?.(agentSessionId);
		const codex = trackedSessions.get(processId)?.codex;
		if (codex) codex.sessionId = agentSessionId;
	});

	processManager.on('usage', (sessionId, usage) => {
		const tracked = trackedSessions.get(sessionId);
		if (!tracked || tracked.codex || usage.contextWindowCorrectionOnly) return;
		if (usage.reportedModel) tracked.model = usage.reportedModel;
		recordTurnUsage(sessionId, usage);
	});

	processManager.on('exit', (sessionId: string, code: number) => {
		const tracked = trackedSessions.get(sessionId);
		trackedSessions.delete(sessionId);
		const usage = tracked && !tracked.codex ? drainTurnUsage(sessionId) : null;
		const codex = tracked?.codex;
		const providerSession = codex?.sessionId;
		const end = Date.now();
		void service.captureExit({
			sessionId,
			exitCode: code,
			model: tracked?.model,
			...(codex?.local &&
				providerSession && {
					resolveUsage: async () => {
						const storage = getSessionStorage('codex');
						return storage instanceof CodexSessionStorage
							? storage.readExecutionUsage(providerSession, codex.start, end, codex.accountDir)
							: null;
					},
				}),
			...(usage && { usage: turnUsageStatsFields(usage) }),
		});
	});

	logger.info('AgentRun capture wired to ProcessManager', LOG_CONTEXT);
	return service;
}

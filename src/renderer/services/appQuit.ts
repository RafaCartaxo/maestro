/**
 * appQuit.ts
 *
 * The one way the renderer finishes a quit: save every resumable Auto Run so
 * the next launch continues it (services/autoRunRestartResume.ts), then tell
 * main to quit. Shared by the quit dialog, the "Quit when idle" watcher, and
 * the no-confirmation quit path, so none of them can skip the save.
 */

import { saveAutoRunsForRestart } from './autoRunRestartResume';
import { notifyToast } from '../stores/notificationStore';
import { logger } from '../utils/logger';

export interface QuitAppOptions {
	/**
	 * Save running Auto Runs so the next launch continues them. Defaults to
	 * true; false is the emergency stop that drops every run.
	 */
	resumeAutoRuns?: boolean;
}

// The app's persistence hook owns the baseline and the in-flight IPC.
let flushSessions: ((signal: AbortSignal) => Promise<void>) | undefined;

export function registerQuitSessionFlush(flush: NonNullable<typeof flushSessions>): () => void {
	flushSessions = flush;
	return () => {
		if (flushSessions === flush) flushSessions = undefined;
	};
}

async function saveBeforeQuit(resumeAutoRuns: boolean, signal: AbortSignal): Promise<void> {
	await flushSessions?.(signal);
	signal.throwIfAborted();
	if (resumeAutoRuns) {
		try {
			await saveAutoRunsForRestart('quit');
		} catch (error) {
			logger.error('[Quit] Could not save Auto Runs to resume', undefined, {
				error: String(error),
			});
		}
	}
	// Session changes can also arrive while saving the resume points.
	if (resumeAutoRuns && !signal.aborted) await flushSessions?.(signal);
}

export async function quitApp({ resumeAutoRuns = true }: QuitAppOptions = {}): Promise<void> {
	// Main still guards an unresponsive renderer. Once we acknowledge the
	// request, bound the save separately so a hung IPC cannot trap the user.
	window.maestro.app.quitConfirmationPending?.();
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			saveBeforeQuit(resumeAutoRuns, controller.signal),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new Error('Timed out saving sessions before quit'));
				}, 10000);
			}),
		]);
	} catch (error) {
		window.maestro.app.cancelQuit();
		logger.error('[Quit] Could not persist sessions', undefined, { error: String(error) });
		notifyToast({
			type: 'error',
			title: 'Quit cancelled',
			message: 'Could not save your sessions. Check available disk space and try quitting again.',
			dismissible: true,
		});
		return;
	} finally {
		clearTimeout(timer);
	}
	window.maestro.app.confirmQuit();
}

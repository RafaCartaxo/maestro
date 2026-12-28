/**
 * Prompt redaction + capping (F6 / ISC-6.5) - PURE.
 *
 * The ledger stores a run's prompt for context, but a prompt can carry secrets
 * (API keys, tokens, passwords) and can be arbitrarily large. This redacts
 * common secret shapes and caps the length before the prompt is ever persisted.
 * Pure so both the desktop capture seam and the CLI capture hook redact
 * identically, and so it is trivially testable.
 */

/** The longest prompt the run ledger keeps, before its truncation marker. */
export const AGENT_RUN_PROMPT_MAX_CHARS = 4000;
const MAX_PROMPT_CHARS = AGENT_RUN_PROMPT_MAX_CHARS;

const ASSIGNMENT =
	/\b(?:api[_-]?key|secret|token|password|passwd|pwd|access_token|refresh_token|client_secret)["']?\s*[:=]\s*(?:Bearer[ \t]+[A-Za-z0-9._~+/-]+=*|"[^"\n]*"|'[^'\n]*'|\S+)/gi;

/** Secret-shaped patterns replaced with a fixed placeholder. */
const SECRET_PATTERNS: readonly RegExp[] = [
	// Common provider key prefixes: sk-..., ghp_..., github_pat_..., xoxb-..., AKIA...
	/\b(sk|rk)-[A-Za-z0-9_-]{16,}\b/g,
	/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
	ASSIGNMENT,
	/\bghp_[A-Za-z0-9]{20,}\b/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
	/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
];

const PLACEHOLDER = '[redacted]';

/**
 * Redact secret-shaped substrings and cap length. Returns undefined for empty
 * input so an absent prompt stays absent rather than becoming an empty string.
 */
export function redactPrompt(prompt: string | undefined): string | undefined {
	if (!prompt) return undefined;
	return clipLedgerPrompt(
		maskCredentials(prompt, true).replace(/\b[A-Fa-f0-9]{40,}\b/g, PLACEHOLDER)
	);
}

/** Transcript reads must preserve the entire request, including its tail. */
export function maskSecrets(prompt: string): string {
	return maskCredentials(prompt, false);
}

function maskCredentials(prompt: string, strict: boolean): string {
	let out = prompt;
	for (const pattern of SECRET_PATTERNS) {
		if (pattern === ASSIGNMENT && !strict) {
			// A short lowercase word after a heading can be prose. Never
			// exempt quoted values, explicit assignments or mixed tokens.
			out = out.replace(pattern, (match, offset, source) =>
				/^[Tt]oken:[ \t]+[a-z]{1,12}$/.test(match) &&
				/^[ \t]+[a-z]/.test(source.slice(offset + match.length))
					? match
					: PLACEHOLDER
			);
		} else {
			out = out.replace(pattern, PLACEHOLDER);
		}
	}
	return out;
}

/** Cap a ledger prompt at the stored length, marking how much was cut. */
export function clipLedgerPrompt(prompt: string): string {
	if (prompt.length <= MAX_PROMPT_CHARS) return prompt;
	return `${prompt.slice(0, MAX_PROMPT_CHARS)}...[truncated ${prompt.length - MAX_PROMPT_CHARS} chars]`;
}

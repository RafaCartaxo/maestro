/**
 * Regression coverage for the group chat message row on a narrow screen.
 *
 * A message row is a timestamp gutter beside a bubble. The gutter is a fixed
 * `w-20` (80px, ~96px with the gap), which is fine beside a mouse and ruinous on
 * a phone: at 390px it eats roughly a quarter of the width and the bubble text
 * wraps every three or four words. Group chat stacks below sm. The AI Terminal
 * uses its own panel width because the sidebars can consume most of the window.
 * jsdom does not resolve either layout rule, so check the markup and CSS together.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const GROUP_CHAT = 'src/renderer/components/GroupChatMessages.tsx';
const AI_TERMINAL = 'src/renderer/components/TerminalOutput/components/LogItem.tsx';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

describe('group chat message rows stack below sm', () => {
	it('stacks the row and only goes side by side from sm up', () => {
		const source = read(GROUP_CHAT);

		// `flex-col` is the stacked form. Both row directions must be sm-gated,
		// or the row goes side by side on a phone and the gutter comes back.
		expect(source).toContain('flex flex-col gap-1 sm:gap-4');
		expect(source).toContain('sm:flex-row-reverse');
		expect(source).toContain("'sm:flex-row'");
	});

	it('reserves no timestamp gutter below sm', () => {
		const source = read(GROUP_CHAT);

		// The width is what costs the bubble its room, so it must carry the `sm:`
		// prefix. A bare `w-20` on the timestamp is the bug.
		expect(source).toContain('sm:w-20 sm:pt-2 flex gap-1 sm:block');
		expect(source).not.toMatch(/className=\{`w-20 shrink-0 text-2xs/);
	});

	it('hides the typing indicator spacer below sm', () => {
		// The spacer exists only to line the indicator up with the bubbles above
		// it. Left visible once the gutter is gone, it indents the indicator to
		// nothing on a phone.
		expect(read(GROUP_CHAT)).toContain('hidden sm:block w-20 shrink-0');
	});

	it('keeps the same wide gutter and padding when the terminal pane has room', () => {
		const aiTerminal = read(AI_TERMINAL);
		const css = read('src/renderer/index.css');
		expect(read(GROUP_CHAT)).toContain('sm:px-6');
		expect(read(GROUP_CHAT)).toContain('sm:w-20');
		expect(aiTerminal).toContain('transcript-row flex flex-col gap-1');
		expect(aiTerminal).toContain('transcript-time shrink-0 text-2xs flex gap-1');
		expect(read('src/renderer/components/TerminalOutput/TerminalOutput.tsx')).toContain(
			'transcript-pane'
		);
		expect(css).toMatch(/\.transcript-pane\s*\{\s*container: transcript \/ inline-size;/);
		const wide = css.match(/@container transcript \(min-width: 36rem\) \{([\s\S]*?)\n\}/)?.[1];
		expect(wide).toMatch(/\.transcript-row\s*\{[^}]*padding-inline: 1\.5rem;/);
		expect(wide).toMatch(/\.transcript-time\s*\{\s*display: block;\s*width: 5rem;/);
	});
});

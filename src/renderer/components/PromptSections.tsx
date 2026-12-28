import React from 'react';
import ReactMarkdown from 'react-markdown';
import type { Root } from 'mdast';
import { visit, SKIP } from 'unist-util-visit';

import type { MessageInspection } from '../../shared/messageInspection';

// Keep the original syntax, including destinations and reference definitions.
// Work on parsed nodes so fenced and inline code are untouched.
function literalReferences() {
	return (tree: Root, file: { value: unknown }) => {
		const source = String(file.value);
		visit(tree, (node, index, parent) => {
			if (!parent || index === undefined || !node.position) return;
			switch (node.type) {
				case 'html':
				case 'link':
				case 'image':
				case 'linkReference':
				case 'imageReference':
				case 'definition':
					parent.children[index] = {
						type: 'text',
						value: source.slice(node.position.start.offset, node.position.end.offset),
					};
					return SKIP;
			}
		});
	};
}

export function PromptMarkdown({ text }: { text: string }) {
	return (
		<div className="whitespace-pre-wrap break-words [&_pre]:overflow-x-auto [&_li]:ml-4 [&_ul]:list-disc [&_ol]:list-decimal [&_h1]:font-bold [&_h2]:font-bold [&_p+p]:mt-2">
			<ReactMarkdown remarkPlugins={[literalReferences]}>{text}</ReactMarkdown>
		</div>
	);
}

export function PromptSections({ inspection }: { inspection?: MessageInspection }) {
	if (!inspection) return null;
	return (
		<div className="mt-2 min-w-0 text-xs [overflow-wrap:anywhere]">
			{inspection.origin && <div>{inspection.origin}</div>}
			{inspection.restricted && (
				<small>Added instructions are private to the originating account.</small>
			)}
			{inspection.uncertain && (
				<small className="opacity-75">
					Original transcript. Added instructions may be included.
				</small>
			)}
			{inspection.sections.map(({ label, text, separate }, index) => (
				<details key={index}>
					<summary className="cursor-pointer py-1">
						{label}
						{separate ? ' (separate)' : ''}
					</summary>
					<PromptMarkdown text={text} />
				</details>
			))}
		</div>
	);
}

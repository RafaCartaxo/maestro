import React from 'react';
import type { MessageInspection } from '../../shared/messageInspection';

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
					<div className="whitespace-pre-wrap">{text}</div>
				</details>
			))}
		</div>
	);
}

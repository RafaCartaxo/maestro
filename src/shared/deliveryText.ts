/**
 * Reads the light markup of a Central record. `next` holds one action per line
 * as "Who: what". `note` starts with a summary, a line ending in a colon opens
 * a section and "- " starts an item. Plain prose stays readable as is.
 * `operations.html` is a self-contained page and mirrors these rules inline.
 */
export interface DeliveryAction {
	who: string;
	what: string;
}

export interface DeliverySection {
	title: string;
	lines: { text: string; item: boolean }[];
}

function filledLines(text: string | undefined): string[] {
	return (text ?? '')
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean);
}

export function deliveryActions(text: string | undefined): DeliveryAction[] {
	return filledLines(text).map((line) => {
		const match = /^([^:.]{2,40}):\s+(.+)$/.exec(line);
		return match ? { who: match[1], what: match[2] } : { who: '', what: line };
	});
}

export function deliverySections(text: string | undefined): DeliverySection[] {
	const sections: DeliverySection[] = [];
	for (const line of filledLines(text)) {
		if (line.endsWith(':')) {
			sections.push({ title: line.slice(0, -1), lines: [] });
			continue;
		}
		if (!sections.length) sections.push({ title: '', lines: [] });
		const item = line.startsWith('- ');
		sections[sections.length - 1].lines.push({ text: item ? line.slice(2) : line, item });
	}
	return sections;
}

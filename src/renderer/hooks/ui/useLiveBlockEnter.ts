import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Fade blocks added at the live edge. IDs are ordered oldest to newest. */
export function useLiveBlockEnter(
	containerRef: RefObject<HTMLElement | null>,
	scope: string | undefined,
	ids: readonly string[],
	attribute = 'data-live-block-id'
): void {
	const previousRef = useRef<{ scope: string | undefined; ids: readonly string[] } | null>(null);

	useLayoutEffect(() => {
		const previous = previousRef.current;
		previousRef.current = { scope, ids };
		const container = containerRef.current;
		if (!container || !scope || previous?.scope !== scope || ids.length === 0) return;
		if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;

		const previousIds = new Set(previous.ids);
		// The last surviving block marks the live edge before this commit. A
		// prepend, remount of older rows, or in-place streaming update adds no
		// IDs beyond that edge. A wholesale snapshot replacement is a baseline.
		let edge = ids.length - 1;
		while (edge >= 0 && !previousIds.has(ids[edge])) edge--;
		if (edge < 0 && previousIds.size > 0) return;
		const enteringIds = new Set(ids.slice(edge + 1));
		if (enteringIds.size === 0) return;

		for (const row of container.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
			const id = row.getAttribute(attribute);
			if (id && enteringIds.has(id)) {
				row.animate?.([{ opacity: 0.45 }, { opacity: 1 }], {
					duration: 150,
					easing: 'ease-out',
				});
			}
		}
	}, [attribute, containerRef, ids, scope]);
}

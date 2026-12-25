import { useEffect, useRef, useState } from 'react';

// Serialize refreshes per source, including manual refresh during an active read.
export function useCentralRead<T>(
	groupId: string | undefined,
	revision: number,
	read: (id: string) => Promise<T>
) {
	const [result, setResult] = useState<{ groupId: string; data?: T }>();
	const reading = useRef<Promise<void>>();
	useEffect(() => {
		let stale = false;
		let timer: ReturnType<typeof setTimeout>;
		if (!groupId) return;
		const load = async () => {
			await reading.current;
			if (stale) return;
			try {
				const data = await read(groupId);
				if (!stale) setResult({ groupId, data });
			} catch {
				if (!stale) setResult({ groupId });
			}
			if (!stale)
				timer = setTimeout(() => {
					reading.current = load();
				}, 15000);
		};
		reading.current = load();
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [groupId, revision, read]);
	return result?.groupId === groupId ? result : undefined;
}

/**
 * Keeps the Left Bar and Right Bar from both being open when they cannot fit.
 *
 * See `sidePanelFit.ts` for the failure this prevents. The rule applies in Electron and
 * web-desktop above the drawer breakpoints (below them
 * the drawers have their own mutual exclusion in App.tsx):
 *
 * - Opening the Right Bar when both will not fit folds the Left Bar to its
 *   strip. Opening the Left Bar closes the Right Bar. The panel the user just
 *   asked for always wins.
 * - When the room goes away some other way (the device rotates, the Left Bar is
 *   dragged wider), keep the focused Right Bar, otherwise keep the agent list.
 */

import { useEffect, useRef, useState } from 'react';
import { useUIStore } from '../../stores/uiStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { sidePanelsFit } from '../../utils/sidePanelFit';
import { useEventListener } from '../utils/useEventListener';

export function useSidePanelFit(isNarrowViewport: boolean): void {
	const active = !isNarrowViewport;
	const leftOpen = useUIStore((s) => s.leftSidebarOpen && !s.leftSidebarHidden);
	const rightOpen = useUIStore((s) => s.rightPanelOpen);
	const leftWidth = useSettingsStore((s) => s.leftSidebarWidth);

	const [viewportWidth, setViewportWidth] = useState(() =>
		typeof window === 'undefined' ? 0 : window.innerWidth
	);
	const onViewportChange = () => setViewportWidth(window.innerWidth);
	// Keep the width current when crossing from drawers back to columns.
	useEventListener('resize', onViewportChange);
	useEventListener('orientationchange', onViewportChange, { enabled: active });

	const prevLeftOpenRef = useRef(leftOpen);
	const prevRightOpenRef = useRef(rightOpen);
	useEffect(() => {
		const leftJustOpened = !prevLeftOpenRef.current && leftOpen;
		prevLeftOpenRef.current = leftOpen;
		const rightJustOpened = !prevRightOpenRef.current && rightOpen;
		prevRightOpenRef.current = rightOpen;
		if (!active || !leftOpen || !rightOpen) return;
		if (sidePanelsFit({ viewportWidth, leftWidth })) return;
		if (rightJustOpened || (useUIStore.getState().activeFocus === 'right' && !leftJustOpened)) {
			useUIStore.getState().setLeftSidebarOpen(false);
		} else {
			useUIStore.getState().setRightPanelOpen(false);
		}
	}, [active, leftOpen, rightOpen, leftWidth, viewportWidth]);
}

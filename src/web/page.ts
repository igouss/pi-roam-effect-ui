// Per-island Pi Roam React context bridge (`PiPage`):
// exposes Pi Roam's native `Links`, `ViewRoute`, and `PageSlot` handles inside
// Effect UI commands and subscriptions without re-wrapping every hook.

import type { Host, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	type Links,
	type PageSlot,
	type SlotHandle,
	type SlotValue,
	slotOf,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import * as ContextTag from "effect/Context";
import * as Subscription from "effect/ui/Subscription";

export interface PiPageService {
	/** Pi Roam navigation links (`href`, `open`, `replace`) from `useLinks()`. */
	readonly links: Links;
	/** Current view's `ViewRoute` when rendered inside a routed Pi Roam view. */
	readonly route: ViewRoute<unknown> | undefined;
	/** Opens a Pi Roam `PageSlot` handle (survives plugin reloads & optional browser storage). */
	readonly slot: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => SlotHandle<T>;
}

export class PiPage extends ContextTag.Service<PiPage, PiPageService>()("igouss.effect-ui/PiPage") {}

/** Builds a live `PiPageService` backed by the page's `Host`, `Links`, and optional `ViewRoute`. */
export function makePiPageService(
	host: Host<PiRoamPrincipal>,
	getLinks: () => Links,
	getRoute: () => ViewRoute<unknown> | undefined,
): PiPageService {
	return {
		get links() {
			return getLinks();
		},
		get route() {
			return getRoute();
		},
		slot: <T extends SlotValue>(slot: PageSlot<T>, part = "") => slotOf(host, slot, part),
	};
}

/**
 * Keyed Effect UI `Subscription` observing a Pi Roam `PageSlot<T>` (emits initial
 * value on start and every subsequent change).
 */
export function onPageSlot<T extends SlotValue, Msg>(
	slot: PageSlot<T>,
	part: string,
	onChange: (value: T, ready: boolean) => Msg,
): Subscription.Subscription<Msg, PiPage> {
	return Subscription.direct<typeof onChange, Msg, PiPage>(
		`pi.slot:${slot.name}`,
		part,
		onChange,
		(ctx, controls) => {
			const page = ContextTag.get(ctx, PiPage);
			const handle = page.slot(slot, part);
			const emitNow = () => {
				controls.enter((latest) => {
					controls.emit(latest(handle.read(), handle.ready()));
				});
			};
			let unsub: (() => void) | undefined;
			return {
				start: () => {
					emitNow();
					unsub = handle.subscribe(emitNow);
				},
				close: () => {
					unsub?.();
				},
			};
		},
	);
}

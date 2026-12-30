// Pi Roam PageSlot bridge wrapping `slotOf(host, slot, part)` with reactive
// Effect Atoms and `UiAtom` shares (FR-6.3).
// Zero implicit state: values flow directly through `AtomRegistry`, lifecycle in `Ref`.

import type { Host, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { type PageSlot, type SlotHandle, type SlotValue, slotOf } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState, setState } from "../state.ts";

export interface PageSlotAtom<T extends SlotValue> {
	readonly slot: PageSlot<T>;
	readonly part: string;
	readonly handle: SlotHandle<T>;
	readonly atom: Atom.Writable<T, T | ((before: T) => T)>;
	readonly readyAtom: Atom.Atom<boolean>;
	readonly shared: UiAtom.Writable<string, T, T | ((before: T) => T)>;
	readonly readyShared: UiAtom.Shared<string, boolean>;
	readonly ready: () => boolean;
	readonly read: () => T;
	readonly set: (next: T | ((before: T) => T)) => boolean;
	readonly remove: () => void;
	readonly dispose: () => void;
}

export interface PiSlotsService {
	readonly slot: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => PageSlotAtom<T>;
	readonly ready: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => boolean;
	readonly read: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => T;
	readonly set: <T extends SlotValue>(slot: PageSlot<T>, next: T | ((before: T) => T), part?: string) => boolean;
	readonly remove: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => void;
	readonly dispose: () => void;
}

export class PiSlots extends Context.Service<PiSlots, PiSlotsService>()("igouss.effect-ui/PiSlots") {}

type SlotAtomLifecycle =
	| {
			readonly _tag: "Active";
			readonly unsubscribeHandle: () => void;
			readonly unmountValue: () => void;
			readonly unmountReady: () => void;
	  }
	| { readonly _tag: "Disposed" };

/**
 * Wraps a Pi Roam `PageSlot` at `part` in reactive `Atom` / `UiAtom` bindings
 * synced directly through `registry`.
 */
export const pageSlotAtom = <T extends SlotValue>(
	host: Host<PiRoamPrincipal>,
	registry: AtomRegistry.AtomRegistry,
	slot: PageSlot<T>,
	part = "",
): PageSlotAtom<T> => {
	const handle = slotOf(host, slot, part);
	const name = part === "" ? `pageSlot:${slot.name}` : `pageSlot:${slot.name}:${part}`;

	const valueAtom = Atom.make<T>(handle.read()).pipe(Atom.keepAlive);
	const readyAtom = Atom.make<boolean>(handle.ready()).pipe(Atom.keepAlive);

	const lifecycleRef = makeState<SlotAtomLifecycle>({ _tag: "Disposed" });

	const syncFromHandle = (): void => {
		if (getState(lifecycleRef)._tag !== "Active") return;
		registry.set(valueAtom, handle.read());
		registry.set(readyAtom, handle.ready());
	};

	const atom = Atom.writable<T, T | ((before: T) => T)>(
		(get) => get(valueAtom),
		(_ctx, next) => {
			handle.set(next);
			syncFromHandle();
		},
	).pipe(Atom.keepAlive);

	const unsubscribeHandle = handle.subscribe(syncFromHandle);
	const unmountValue = registry.mount(atom);
	const unmountReady = registry.mount(readyAtom);

	setState(lifecycleRef, {
		_tag: "Active",
		unsubscribeHandle,
		unmountValue,
		unmountReady,
	});

	const shared = UiAtom.share(atom, { name });
	const readyName: string = `${name}:ready`;
	const readyShared = UiAtom.share(readyAtom, { name: readyName });

	const dispose = (): void => {
		const previous = modifyState(lifecycleRef, (state): readonly [SlotAtomLifecycle, SlotAtomLifecycle] => [
			state,
			{ _tag: "Disposed" },
		]);
		if (previous._tag !== "Active") return;
		previous.unsubscribeHandle();
		previous.unmountValue();
		previous.unmountReady();
	};

	return {
		slot,
		part,
		handle,
		atom,
		readyAtom,
		shared,
		readyShared,
		ready: () => handle.ready(),
		read: () => handle.read(),
		set: (next) => {
			const saved = handle.set(next);
			syncFromHandle();
			return saved;
		},
		remove: () => {
			handle.remove();
			syncFromHandle();
		},
		dispose,
	};
};

interface DisposableSlot {
	readonly dispose: () => void;
}

type PiSlotsState =
	| {
			readonly _tag: "Active";
			readonly cache: WeakMap<object, Map<string, DisposableSlot>>;
			readonly bindings: ReadonlySet<DisposableSlot>;
	  }
	| { readonly _tag: "Disposed" };

/**
 * Creates a `PiSlotsService` caching slot bindings per `PageSlot` declaration
 * so retired plugin slot declarations can be garbage-collected on reload.
 */
export const createPiSlots = (host: Host<PiRoamPrincipal>, registry: AtomRegistry.AtomRegistry): PiSlotsService => {
	const stateRef = makeState<PiSlotsState>({
		_tag: "Active",
		cache: new WeakMap(),
		bindings: new Set(),
	});

	const getSlot = <T extends SlotValue>(slot: PageSlot<T>, part = ""): PageSlotAtom<T> => {
		const state = getState(stateRef);
		if (state._tag === "Active") {
			const existing = state.cache.get(slot)?.get(part);
			if (existing !== undefined) {
				return existing as PageSlotAtom<T>;
			}
		}

		const created = pageSlotAtom(host, registry, slot, part);
		const keep = modifyState(stateRef, (current): readonly [boolean, PiSlotsState] => {
			if (current._tag !== "Active") return [false, current];
			const existing = current.cache.get(slot)?.get(part);
			if (existing !== undefined) return [false, current];
			let byPart = current.cache.get(slot);
			if (byPart === undefined) {
				byPart = new Map();
				current.cache.set(slot, byPart);
			}
			byPart.set(part, created);
			const bindings = new Set(current.bindings);
			bindings.add(created);
			return [true, { ...current, bindings }];
		});
		if (!keep) {
			created.dispose();
			const latest = getState(stateRef);
			if (latest._tag === "Active") {
				const winner = latest.cache.get(slot)?.get(part);
				if (winner !== undefined) return winner as PageSlotAtom<T>;
			}
		}
		return created;
	};

	return {
		slot: getSlot,
		ready: (slot, part) => getSlot(slot, part).ready(),
		read: (slot, part) => getSlot(slot, part).read(),
		set: (slot, next, part) => getSlot(slot, part).set(next),
		remove: (slot, part) => {
			getSlot(slot, part).remove();
		},
		dispose: () => {
			const bindings = modifyState(stateRef, (state): readonly [readonly DisposableSlot[], PiSlotsState] => {
				if (state._tag !== "Active") return [[], state];
				return [[...state.bindings], { _tag: "Disposed" }];
			});
			for (const binding of bindings) {
				binding.dispose();
			}
		},
	};
};

export const PiSlotsLayer = (service: PiSlotsService): Layer.Layer<PiSlots> => Layer.succeed(PiSlots, service);

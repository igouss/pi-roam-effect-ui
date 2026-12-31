// Pi Roam PageSlot bridge wrapping `slotOf(host, slot, part)` with reactive
// Effect Atoms and `UiAtom` shares (FR-6.3).
// Zero implicit state: values flow directly through `AtomRegistry`, lifecycle in `Ref`.

import { type PageSlot, type SlotHandle, type SlotValue, slotOf } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Subscription from "effect/ui/Subscription";
import * as UiAtom from "effect/ui/UiAtom";
import { getState, makeState, modifyState, setState } from "../state.ts";
import { PiHost } from "./host.ts";
import { atomToSubscriptionStream } from "./sub.ts";

const PageSlotSchema = Schema.Any as unknown as Schema.Codec<PageSlot<SlotValue>>;

export interface PageSlotAtom<T extends SlotValue> {
	readonly slot: PageSlot<T>;
	readonly part: string;
	readonly handle: SlotHandle<T>;
	readonly atom: Atom.Writable<T, T | ((before: T) => T)>;
	readonly readyAtom: Atom.Atom<boolean>;
	readonly shared: UiAtom.Writable<string, T, T | ((before: T) => T)>;
	readonly readyShared: UiAtom.Shared<string, boolean>;
	readonly ready: () => boolean;
	readonly readyEffect: Effect.Effect<boolean>;
	readonly read: () => T;
	readonly readEffect: Effect.Effect<T>;
	readonly set: (next: T | ((before: T) => T)) => boolean;
	readonly remove: () => void;
	readonly setEffect: (next: T | ((before: T) => T)) => Effect.Effect<boolean>;
	readonly removeEffect: () => Effect.Effect<void>;
}

export interface PiSlotsService {
	readonly slot: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => PageSlotAtom<T>;
	readonly slotEffect: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => Effect.Effect<PageSlotAtom<T>>;
	readonly ready: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => boolean;
	readonly readyEffect: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => Effect.Effect<boolean>;
	readonly read: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => T;
	readonly readEffect: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => Effect.Effect<T>;
	readonly set: <T extends SlotValue>(slot: PageSlot<T>, next: T | ((before: T) => T), part?: string) => boolean;
	readonly remove: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => void;
	readonly setEffect: <T extends SlotValue>(
		slot: PageSlot<T>,
		next: T | ((before: T) => T),
		part?: string,
	) => Effect.Effect<boolean>;
	readonly removeEffect: <T extends SlotValue>(slot: PageSlot<T>, part?: string) => Effect.Effect<void>;
}

/** Effect UI `Subscription` observing changes to a Pi Roam `PageSlot` value. */
export const onPageSlotChange = <T extends SlotValue, Msg>(
	slot: PageSlot<T>,
	onValue: (value: T) => Msg,
	options?: {
		readonly part?: string | undefined;
		readonly name?: string | undefined;
		readonly emitInitial?: boolean | undefined;
	},
): Subscription.Subscription<Msg, PiSlots | AtomRegistry.AtomRegistry> => {
	const part = options?.part ?? "";
	return Subscription.make(options?.name ?? "pi.slot", [slot.name, part] as const, () =>
		Stream.unwrap(
			Effect.gen(function* () {
				const slots = yield* PiSlots;
				const registry = yield* AtomRegistry.AtomRegistry;
				const binding = yield* slots.slotEffect(slot, part);
				return atomToSubscriptionStream(registry, binding.atom, onValue, {
					emitInitial: options?.emitInitial,
				});
			}),
		),
	);
};

export class PiSlots extends Context.Service<PiSlots, PiSlotsService>()("igouss.effect-ui/PiSlots") {
	static slot<T extends SlotValue>(slot: PageSlot<T>, part?: string): Effect.Effect<PageSlotAtom<T>, never, PiSlots> {
		return Effect.flatMap(PiSlots, (slots) => slots.slotEffect(slot, part));
	}

	static ready<T extends SlotValue>(slot: PageSlot<T>, part?: string): Effect.Effect<boolean, never, PiSlots> {
		return Effect.flatMap(PiSlots, (slots) => slots.readyEffect(slot, part));
	}

	static read<T extends SlotValue>(slot: PageSlot<T>, part?: string): Effect.Effect<T, never, PiSlots> {
		return Effect.flatMap(PiSlots, (slots) => slots.readEffect(slot, part));
	}

	static set<T extends SlotValue>(
		slot: PageSlot<T>,
		next: T | ((before: T) => T),
		part?: string,
	): Effect.Effect<boolean, never, PiSlots> {
		return Effect.flatMap(PiSlots, (slots) => slots.setEffect(slot, next, part));
	}

	static remove<T extends SlotValue>(slot: PageSlot<T>, part?: string): Effect.Effect<void, never, PiSlots> {
		return Effect.flatMap(PiSlots, (slots) => slots.removeEffect(slot, part));
	}

	static readonly onSlotChange = onPageSlotChange;
}

/** Declarative Effect UI command updating a Pi Roam `PageSlot` value. */
export class SetPageSlot extends Command.Service<SetPageSlot>()("igouss.effect-ui/SetPageSlot", {
	args: {
		slot: PageSlotSchema,
		value: Schema.Unknown,
		part: Schema.optional(Schema.String),
	},
}) {
	static forSlot<T extends SlotValue>(slot: PageSlot<T>, value: NoInfer<T>, part?: string) {
		return SetPageSlot.make({
			slot: slot as unknown as PageSlot<SlotValue>,
			value,
			...(part !== undefined ? { part } : {}),
		});
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiSlots,
			(slots) =>
				({ slot, value, part }) =>
					slots.setEffect(slot, value as SlotValue, part).pipe(Effect.asVoid),
		),
	);
}

/** Declarative Effect UI command resetting/removing a Pi Roam `PageSlot` value. */
export class RemovePageSlot extends Command.Service<RemovePageSlot>()("igouss.effect-ui/RemovePageSlot", {
	args: {
		slot: PageSlotSchema,
		part: Schema.optional(Schema.String),
	},
}) {
	static forSlot<T extends SlotValue>(slot: PageSlot<T>, part?: string) {
		return RemovePageSlot.make({
			slot: slot as unknown as PageSlot<SlotValue>,
			...(part !== undefined ? { part } : {}),
		});
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiSlots,
			(slots) =>
				({ slot, part }) =>
					slots.removeEffect(slot, part),
		),
	);
}

type SlotAtomLifecycle =
	| {
			readonly _tag: "Active";
			readonly unsubscribeHandle: () => void;
			readonly unmountValue: () => void;
			readonly unmountReady: () => void;
	  }
	| { readonly _tag: "Disposed" };

export interface PageSlotSharedDescriptor<T extends SlotValue> {
	readonly name: string;
	readonly valueAtom: Atom.Writable<T>;
	readonly readyAtom: Atom.Writable<boolean>;
	readonly shared: UiAtom.Shared<string, T>;
	readonly readyShared: UiAtom.Shared<string, boolean>;
}

/** Pure metadata cache keyed by `PageSlot` declaration identity so retired declarations GC on reload. */
const SLOT_SHARED_DESCRIPTORS = new WeakMap<object, Map<string, PageSlotSharedDescriptor<SlotValue>>>();

/**
 * Returns the deterministic top-level `UiAtom.Shared` descriptor for a Pi Roam
 * `PageSlot` and `part`, usable statically inside `Html.component({ reads })`.
 */
export const pageSlotShared = <T extends SlotValue>(slot: PageSlot<T>, part = ""): PageSlotSharedDescriptor<T> => {
	let byPart = SLOT_SHARED_DESCRIPTORS.get(slot);
	if (byPart === undefined) {
		byPart = new Map();
		SLOT_SHARED_DESCRIPTORS.set(slot, byPart);
	}
	const existing = byPart.get(part);
	if (existing !== undefined) {
		return existing as unknown as PageSlotSharedDescriptor<T>;
	}
	const name = part === "" ? `pageSlot:${slot.name}` : `pageSlot:${slot.name}:${part}`;
	const valueAtom = Atom.make<T>(slot.initial).pipe(Atom.keepAlive);
	const readyAtom = Atom.make<boolean>(false).pipe(Atom.keepAlive);
	const shared = UiAtom.share(valueAtom, { name });
	const readyName: string = `${name}:ready`;
	const readyShared = UiAtom.share(readyAtom, { name: readyName });
	const descriptor: PageSlotSharedDescriptor<T> = {
		name,
		valueAtom,
		readyAtom,
		shared,
		readyShared,
	};
	byPart.set(part, descriptor as unknown as PageSlotSharedDescriptor<SlotValue>);
	return descriptor;
};

interface ManagedSlotBinding<T extends SlotValue> {
	readonly api: PageSlotAtom<T>;
	readonly release: () => void;
}

function bindPageSlotAtom<T extends SlotValue>(
	host: Context.Service.Shape<typeof PiHost>,
	registry: AtomRegistry.AtomRegistry,
	slot: PageSlot<T>,
	part = "",
): ManagedSlotBinding<T> {
	const handle = slotOf(host, slot, part);
	const descriptor = pageSlotShared(slot, part);
	const { name, valueAtom, readyAtom } = descriptor;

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
	registry.set(valueAtom, handle.read());
	registry.set(readyAtom, handle.ready());

	const shared = UiAtom.share(atom, { name });
	const readyShared = descriptor.readyShared;

	const release = (): void => {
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
		api: {
			slot,
			part,
			handle,
			atom,
			readyAtom,
			shared,
			readyShared,
			ready: () => handle.ready(),
			readyEffect: Effect.sync(() => handle.ready()),
			read: () => handle.read(),
			readEffect: Effect.sync(() => handle.read()),
			set: (next) => {
				const saved = handle.set(next);
				syncFromHandle();
				return saved;
			},
			remove: () => {
				handle.remove();
				syncFromHandle();
			},
			setEffect: (next) =>
				Effect.sync(() => {
					const saved = handle.set(next);
					syncFromHandle();
					return saved;
				}),
			removeEffect: () =>
				Effect.sync(() => {
					handle.remove();
					syncFromHandle();
				}),
		},
		release,
	};
}

/**
 * Acquires a `Scope`-managed `PageSlotAtom` wrapping a Pi Roam `PageSlot` at `part`.
 */
export const makePageSlotAtom = <T extends SlotValue>(
	slot: PageSlot<T>,
	part = "",
): Effect.Effect<PageSlotAtom<T>, never, PiHost | AtomRegistry.AtomRegistry | Scope.Scope> =>
	Effect.gen(function* () {
		const host = yield* PiHost;
		const registry = yield* AtomRegistry.AtomRegistry;
		const binding = bindPageSlotAtom(host, registry, slot, part);
		yield* Effect.addFinalizer(() => Effect.sync(binding.release));
		return binding.api;
	});

type PiSlotsState =
	| {
			readonly _tag: "Active";
			readonly cache: WeakMap<object, Map<string, ManagedSlotBinding<SlotValue>>>;
			readonly bindings: ReadonlySet<ManagedSlotBinding<SlotValue>>;
	  }
	| { readonly _tag: "Disposed" };

/**
 * Acquires a `Scope`-managed `PiSlotsService` caching slot bindings per `PageSlot`
 * declaration and releasing every subscription when the enclosing `Scope` closes.
 */
export const makePiSlots: Effect.Effect<PiSlotsService, never, PiHost | AtomRegistry.AtomRegistry | Scope.Scope> =
	Effect.gen(function* () {
		const host = yield* PiHost;
		const registry = yield* AtomRegistry.AtomRegistry;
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
					return existing.api as unknown as PageSlotAtom<T>;
				}
			}

			const created = bindPageSlotAtom(host, registry, slot, part);
			const keep = modifyState(stateRef, (current): readonly [boolean, PiSlotsState] => {
				if (current._tag !== "Active") return [false, current];
				const existing = current.cache.get(slot)?.get(part);
				if (existing !== undefined) return [false, current];
				let byPart = current.cache.get(slot);
				if (byPart === undefined) {
					byPart = new Map();
					current.cache.set(slot, byPart);
				}
				byPart.set(part, created as unknown as ManagedSlotBinding<SlotValue>);
				const bindings = new Set(current.bindings);
				bindings.add(created as unknown as ManagedSlotBinding<SlotValue>);
				return [true, { ...current, bindings }];
			});
			if (!keep) {
				created.release();
				const latest = getState(stateRef);
				if (latest._tag === "Active") {
					const winner = latest.cache.get(slot)?.get(part);
					if (winner !== undefined) return winner.api as unknown as PageSlotAtom<T>;
				}
			}
			return created.api;
		};

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				const bindings = modifyState(
					stateRef,
					(state): readonly [readonly ManagedSlotBinding<SlotValue>[], PiSlotsState] => {
						if (state._tag !== "Active") return [[], state];
						return [[...state.bindings], { _tag: "Disposed" }];
					},
				);
				for (const binding of bindings) {
					binding.release();
				}
			}),
		);

		return {
			slot: getSlot,
			slotEffect: (slot, part) => Effect.sync(() => getSlot(slot, part)),
			ready: (slot, part) => getSlot(slot, part).ready(),
			readyEffect: (slot, part) => getSlot(slot, part).readyEffect,
			read: (slot, part) => getSlot(slot, part).read(),
			readEffect: (slot, part) => getSlot(slot, part).readEffect,
			set: (slot, next, part) => getSlot(slot, part).set(next),
			remove: (slot, part) => {
				getSlot(slot, part).remove();
			},
			setEffect: (slot, next, part) => getSlot(slot, part).setEffect(next),
			removeEffect: (slot, part) => getSlot(slot, part).removeEffect(),
		};
	});

/** Provides `PiSlots` plus its declarative `SetPageSlot` and `RemovePageSlot` commands. */
export const PiSlotsLayer = (service: PiSlotsService): Layer.Layer<PiSlots | SetPageSlot | RemovePageSlot> =>
	Layer.provideMerge(Layer.mergeAll(SetPageSlot.live, RemovePageSlot.live), Layer.succeed(PiSlots, service));

/** Live `Scope`-managed `PiSlots` layer over `PiHost` and `AtomRegistry`. */
export const PiSlotsLive: Layer.Layer<
	PiSlots | SetPageSlot | RemovePageSlot,
	never,
	PiHost | AtomRegistry.AtomRegistry
> = Layer.provideMerge(Layer.mergeAll(SetPageSlot.live, RemovePageSlot.live), Layer.effect(PiSlots, makePiSlots));

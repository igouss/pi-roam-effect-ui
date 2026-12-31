// Controllable headless test doubles for `PiHost` (with watchable Chord registries),
// `PiConnection` (driving `Query.Connectivity`), and `PiTheme`.
// Lifecycle is owned strictly by Effect `Scope` (never `.dispose()` on `.service`).

import type {
	ConnectionState,
	Host,
	PiRoamPrincipal,
	Registry,
	RegistryValue,
	Theme,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Scope from "effect/Scope";
import {
	makeStaticPiConnection,
	type PiConnection,
	PiConnectionLayer,
	type PiConnectionService,
} from "../services/connection.ts";
import {
	makeStaticPiTheme,
	type PiTheme,
	PiThemeLayer,
	type PiThemeService,
	type SetThemeMode,
} from "../services/theme.ts";
import { getState, makeState, updateState } from "../state.ts";

export interface TestPiHost {
	readonly host: Host<PiRoamPrincipal>;
	readonly setRegistry: <C, V>(R: Registry<C, V>, value: V) => void;
}

interface MockRegistryEntry {
	readonly valueRef: ReturnType<typeof makeState<unknown>>;
	readonly listenersRef: ReturnType<typeof makeState<ReadonlySet<(value: unknown) => void>>>;
	readonly regValue: RegistryValue<unknown>;
	readonly waitersRef: ReturnType<typeof makeState<ReadonlySet<(reg: RegistryValue<unknown>) => void>>>;
}

function createMockRegistryEntry(initial: unknown, hasInitial: boolean): MockRegistryEntry {
	const valueRef = makeState<unknown>(initial);
	const listenersRef = makeState<ReadonlySet<(value: unknown) => void>>(new Set());
	const waitersRef = makeState<ReadonlySet<(reg: RegistryValue<unknown>) => void>>(new Set());

	const regValue: RegistryValue<unknown> = {
		get value() {
			return getState(valueRef);
		},
		watch: async () => {
			let stopped = false;
			let resolveClosed!: () => void;
			const closed = new Promise<void>((resolve) => {
				resolveClosed = resolve;
			});
			let activeListener: ((value: unknown) => void) | undefined;
			return {
				value: getState(valueRef),
				closed,
				start: (listener: (call: { readonly kind: "value"; readonly value: unknown }) => void | Promise<void>) => {
					activeListener = (next: unknown) => {
						if (!stopped) {
							void listener({ kind: "value", value: next });
						}
					};
					updateState(listenersRef, (set) => {
						const next = new Set(set);
						next.add(activeListener!);
						return next;
					});
				},
				stop: async () => {
					if (stopped) return;
					stopped = true;
					if (activeListener !== undefined) {
						updateState(listenersRef, (set) => {
							if (!set.has(activeListener!)) return set;
							const next = new Set(set);
							next.delete(activeListener!);
							return next;
						});
					}
					resolveClosed();
				},
			} as never;
		},
	} as never;

	void hasInitial;
	return { valueRef, listenersRef, regValue, waitersRef };
}

/**
 * Creates a controllable `Host<PiRoamPrincipal>` test double supporting
 * `usableRegistry` and `registry` with live watch notifications.
 */
export function makeTestPiHost(): TestPiHost {
	const entries = new WeakMap<object, MockRegistryEntry>();
	const readySet = new WeakSet<object>();

	const ensureEntry = (R: object, initial: unknown, hasInitial: boolean): MockRegistryEntry => {
		let entry = entries.get(R);
		if (entry === undefined) {
			entry = createMockRegistryEntry(initial, hasInitial);
			entries.set(R, entry);
		}
		return entry;
	};

	const host = {
		usableRegistry: <C, V>(R: Registry<C, V>): RegistryValue<V> | undefined => {
			if (!readySet.has(R as unknown as object)) return undefined;
			return entries.get(R as unknown as object)?.regValue as RegistryValue<V> | undefined;
		},
		registry: async <C, V>(R: Registry<C, V>): Promise<RegistryValue<V>> => {
			const key = R as unknown as object;
			if (readySet.has(key)) {
				return entries.get(key)!.regValue as RegistryValue<V>;
			}
			const entry = ensureEntry(key, undefined, false);
			return await new Promise<RegistryValue<V>>((resolve) => {
				updateState(entry.waitersRef, (set) => {
					const next = new Set(set);
					next.add((reg) => resolve(reg as RegistryValue<V>));
					return next;
				});
			});
		},
	} as unknown as Host<PiRoamPrincipal>;

	return {
		host,
		setRegistry: (R, value) => {
			const key = R as unknown as object;
			const entry = ensureEntry(key, value, true);
			const wasReady = readySet.has(key);
			readySet.add(key);
			updateState(entry.valueRef, () => value);
			if (!wasReady) {
				const waiters = [...getState(entry.waitersRef)];
				updateState(entry.waitersRef, () => new Set());
				for (const waiter of waiters) waiter(entry.regValue);
			}
			for (const listener of [...getState(entry.listenersRef)]) {
				listener(value);
			}
		},
	};
}

function resolveRegistryAndScope(
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): { readonly registry: AtomRegistry.AtomRegistry; readonly scope: Scope.Scope; readonly dispose: () => void } {
	const ownsScope = providedScope === undefined;
	const scope = providedScope ?? Effect.runSync(Scope.make());
	const ownsRegistry = providedRegistry === undefined;
	const registry = providedRegistry ?? AtomRegistry.make();
	return {
		registry,
		scope,
		dispose: () => {
			if (ownsScope) {
				Effect.runSync(Scope.close(scope as Scope.Closeable, Exit.void));
			}
			if (ownsRegistry) {
				registry.dispose();
			}
		},
	};
}

export interface TestPiConnection {
	readonly service: PiConnectionService;
	readonly layer: Layer.Layer<PiConnection>;
	readonly setState: (next: ConnectionState) => void;
	readonly isConnected: () => boolean;
	readonly dispose: () => void;
}

export function makeTestPiConnection(
	initial: ConnectionState = "connected",
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiConnection {
	const { registry, scope, dispose } = resolveRegistryAndScope(providedRegistry, providedScope);
	const raw = Effect.runSync(
		makeStaticPiConnection(initial).pipe(
			Effect.provideService(AtomRegistry.AtomRegistry, registry),
			Effect.provideService(Scope.Scope, scope),
		),
	);
	const { setState, ...service } = raw;
	return {
		service,
		layer: PiConnectionLayer(service),
		setState,
		isConnected: service.isConnected,
		dispose,
	};
}

export interface TestPiTheme {
	readonly service: PiThemeService;
	readonly layer: Layer.Layer<PiTheme | SetThemeMode>;
	readonly setMode: (mode: Theme["mode"]) => void;
	readonly setTheme: (theme: Theme) => void;
	readonly dispose: () => void;
}

export function makeTestPiTheme(
	initialMode: Theme["mode"] = "light",
	providedRegistry?: AtomRegistry.AtomRegistry,
	providedScope?: Scope.Scope,
): TestPiTheme {
	const { registry, scope, dispose } = resolveRegistryAndScope(providedRegistry, providedScope);
	const raw = Effect.runSync(
		makeStaticPiTheme(initialMode).pipe(
			Effect.provideService(AtomRegistry.AtomRegistry, registry),
			Effect.provideService(Scope.Scope, scope),
		),
	);
	const { setTheme, ...service } = raw;
	return {
		service,
		layer: PiThemeLayer(service),
		setMode: service.setMode,
		setTheme,
		dispose,
	};
}

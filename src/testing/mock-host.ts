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

/**
 * Creates a controllable `Host<PiRoamPrincipal>` test double supporting
 * `usableRegistry` and `registry` with live watch notifications.
 */
export function makeTestPiHost(): TestPiHost {
	// TODO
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
	// TODO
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
	// TODO
}

// MessageLog error reporting to Pi Roam's `reportError` and dynamic
// `DebugSinkHub` fanout for `igouss.effect-ui-devtools` (FR-9, domain/devtools-session.ts).
// Zero implicit state: hub lifecycle is an explicit `Active | Disposed` tagged union in `Ref`.

import { reportError as defaultReportError } from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import { getState, makeState, modifyState } from "../state.ts";

export interface EffectUiDebugSink {
	readonly id: string;
	readonly messageLog?: MessageLog.MessageLog | undefined;
	readonly controllables?: BrowserHost.Controllables | undefined;
}

export interface PiReportMessageLogOptions {
	readonly reportError?: ((what: string, error: unknown) => void) | undefined;
	readonly prefix?: string | undefined;
}

/**
 * Intercepts `Failed` and `LayerFailed` MessageLog entries and forwards them
 * to Pi Roam's `reportError`.
 */
export const makePiReportMessageLog = (options?: PiReportMessageLogOptions): MessageLog.MessageLog => {
	// TODO
};

export interface DebugSinkHubOptions {
	readonly baseLog?: MessageLog.MessageLog | undefined;
	readonly reportError?: ((what: string, error: unknown) => void) | undefined;
	readonly prefix?: string | undefined;
	readonly memory?: boolean | { readonly size?: number | undefined } | undefined;
}

export interface DebugSinkHubService {
	readonly messageLog: MessageLog.MessageLog;
	readonly controllables: BrowserHost.Controllables;
	readonly memory: MessageLog.Memory | undefined;
	/**
	 * Attaches a debug sink and retroactively registers all currently mounted
	 * `Controllable` roots. Returns a token-guarded detach function.
	 */
	readonly attach: (sink: EffectUiDebugSink) => () => void;
	/** Attaches a debug sink for the lifetime of the enclosing `Scope`. */
	readonly attachEffect: (sink: EffectUiDebugSink) => Effect.Effect<void, never, Scope.Scope>;
	readonly detach: (id: string) => void;
	readonly detachEffect: (id: string) => Effect.Effect<void>;
	/**
	 * Reconciles attached sinks to match `sinks` (detaching removed ids and
	 * attaching added or replaced sinks).
	 */
	readonly syncSinks: (sinks: ReadonlyArray<EffectUiDebugSink>) => void;
	readonly syncSinksEffect: (sinks: ReadonlyArray<EffectUiDebugSink>) => Effect.Effect<void>;
	readonly attachedSinkIds: () => ReadonlyArray<string>;
	readonly attachedSinkIdsEffect: Effect.Effect<ReadonlyArray<string>>;
	readonly mountedRootCount: () => number;
	readonly mountedRootCountEffect: Effect.Effect<number>;
}

export class DebugSinkHub extends Context.Service<DebugSinkHub, DebugSinkHubService>()(
	"igouss.effect-ui/DebugSinkHub",
) {
	static attachScoped(sink: EffectUiDebugSink): Effect.Effect<void, never, DebugSinkHub | Scope.Scope> {
		// TODO
	}

	static detach(id: string): Effect.Effect<void, never, DebugSinkHub> {
		// TODO
	}

	static syncSinks(sinks: ReadonlyArray<EffectUiDebugSink>): Effect.Effect<void, never, DebugSinkHub> {
		// TODO
	}

	static readonly attachedSinkIds: Effect.Effect<ReadonlyArray<string>, never, DebugSinkHub> = Effect.flatMap(
		DebugSinkHub,
		(hub) => hub.attachedSinkIdsEffect,
	);

	static readonly mountedRootCount: Effect.Effect<number, never, DebugSinkHub> = Effect.flatMap(
		DebugSinkHub,
		(hub) => hub.mountedRootCountEffect,
	);
}

type BindingMap = ReadonlyMap<BrowserHost.Controllable, () => void>;

type DebugSinkHubState =
	| {
			readonly _tag: "Active";
			readonly sinks: ReadonlyMap<string, EffectUiDebugSink>;
			readonly mountedRoots: ReadonlySet<BrowserHost.Controllable>;
			readonly bindings: ReadonlyMap<string, BindingMap>;
	  }
	| { readonly _tag: "Disposed" };

/**
 * Acquires a `Scope`-managed `DebugSinkHubService` coordinating dynamic
 * `MessageLog` and `BrowserHost.Controllables` fanout for a page's shared
 * Effect UI runtime tier.
 */
export const makeDebugSinkHub = (
	options?: DebugSinkHubOptions,
): Effect.Effect<DebugSinkHubService, never, Scope.Scope> =>
	{
	// TODO
};

/** Provides `DebugSinkHub` and wires its `MessageLog` and `Controllables` references. */
export const DebugSinkHubLayer = (hub: DebugSinkHubService): Layer.Layer<DebugSinkHub> =>
	{
	// TODO
};

/** Builds a `Scope`-managed `DebugSinkHub` and wires its `MessageLog` and `Controllables` references. */
export const DebugSinkHubLive = (options?: DebugSinkHubOptions): Layer.Layer<DebugSinkHub> =>
	{
	// TODO
};

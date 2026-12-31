// Shared Chord reference manager backed by explicit immutable `Ref` state
// mirroring `domain/hold-lifecycle.ts` (zero implicit state).

import {
	BACKGROUND_CONTEXT,
	type Contract,
	type ParamsOf,
	type Reference,
	type TickName,
	type WithTicks,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { createHydratedPinTable } from "./chord/follow-probe.ts";
import { createChordHoldTable } from "./chord/hold-table.ts";
import {
	type CallOptions,
	type ChordEventKeyOf,
	type ChordEventPayloadOf,
	type ChordStateKeyOf,
	contractNameOf,
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type HoldingHost,
	type HydratedHoldPin,
	type HydratedHoldSource,
	PiChord,
	type PiChordOptions,
	type PiChordService,
	type PiChordStats,
	paramsKey,
	readTickNames,
	type WatchOptions,
} from "./chord/types.ts";
import { watchChordHold } from "./chord/watch-stream.ts";
import { type ChordCommandError, type ChordQueryError, ChordUnavailableError, classifyChordError } from "./errors.ts";
import type { ChordReadSnapshot } from "./schema.ts";
import { PiHost } from "./services/host.ts";

export {
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type CallOptions,
	type ChordEventKeyOf,
	type ChordEventPayloadOf,
	type ChordStateKeyOf,
	type HoldingHost,
	type HydratedHoldPin,
	type HydratedHoldSource,
	paramsKey,
	PiChord,
	type PiChordOptions,
	type PiChordService,
	type PiChordStats,
	type WatchOptions,
};

type EventSubLike = {
	readonly on: (
		listener: (call: { readonly value: unknown }) => void,
		context: unknown,
	) => Promise<{ readonly stop: () => Promise<void> }>;
};
/**
 * Creates a `PiChord` service instance implementing all invariants from
 * `domain/hold-lifecycle.ts` using explicit immutable `Ref` state.
 */
export function makePiChord(host: HoldingHost, options?: PiChordOptions): PiChordService {
	// TODO
}

/** Acquires a `PiChordService` whose lingering holds are drained cleanly when `Scope` closes. */
export function makePiChordScoped(
	host: HoldingHost,
	options?: PiChordOptions,
): Effect.Effect<PiChordService, never, Scope.Scope> {
	// TODO
}

/** Provides a `Scope`-managed `PiChord` backed by the given Chord `HoldingHost`. */
export function PiChordLayer(host: HoldingHost, options?: PiChordOptions): Layer.Layer<PiChord> {
	// TODO
}

/** Provides a `Scope`-managed `PiChord` reading `PiHost` from the layer context. */
export function PiChordLive(options?: PiChordOptions): Layer.Layer<PiChord, never, PiHost> {
	// TODO
}

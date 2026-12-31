// Explicit immutable `Ref` hold table and reference lease state machine for `PiChord`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	type ParamsOf,
	type Reference,
	type RefState,
	reportError,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import { type ChordCommandError, ChordUnavailableError, classifyChordError } from "../errors.ts";
import { getState, makeState, modifyState, updateState } from "../state.ts";
import { createFollowProbe } from "./follow-probe.ts";
import {
	activeCountsOf,
	type ChordTableState,
	combineLingerPolicy,
	contractAllowsLinger,
	contractNameOf,
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type HoldEntry,
	type HoldingHost,
	type HoldRecordState,
	hasActiveLease,
	type LingerPolicy,
	namesNoFollowedMember,
	nextConnectionState,
	type PiChordOptions,
	type PiChordStats,
	paramsKey,
	type WatchOptions,
} from "./types.ts";

export interface ChordHoldTable {
	readonly acquireWatcher: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<string>,
		watchOptions?: WatchOptions,
	) => { readonly entry: HoldEntry; readonly give: () => void };
	readonly acquireCallKeep: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		lingerOption?: boolean,
	) => { readonly entry: HoldEntry; readonly give: () => void };
	readonly waitForLiveEffect: (entry: HoldEntry) => Effect.Effect<Reference<Contract>, ChordCommandError>;
	readonly retry: <C extends Contract>(Type: C, params: ParamsOf<C>) => void;
	readonly drainSync: () => void;
	readonly markReload: () => void;
	readonly stats: () => PiChordStats;
}

export function createChordHoldTable(host: HoldingHost, options?: PiChordOptions): ChordHoldTable {
	// TODO
}

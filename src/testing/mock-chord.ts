// In-memory `PiChord` test double using immutable `Ref` state.

import {
	BACKGROUND_CONTEXT,
	type Context as ChordContext,
	type Contract,
	invalid,
	type ParamsOf,
	type Reference,
	type TickName,
	type WithTicks,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { validateHydratedHoldSource } from "../chord/follow-probe.ts";
import {
	type CallOptions,
	PiChord,
	type PiChordService,
	type PiChordStats,
	paramsKey,
	type WatchOptions,
} from "../chord.ts";
import {
	type ChordCommandError,
	ChordFailedError,
	type ChordQueryError,
	ChordUnavailableError,
	classifyChordError,
} from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import { getState, makeState, modifyState, type StateRef, updateState } from "../state.ts";

/** Mock method handler registered via `controls.setMethodHandler`. */
// biome-ignore lint/suspicious/noExplicitAny: test double accepts arbitrary contract method args
export type TestMethodHandler = (...args: readonly any[]) => unknown | Promise<unknown>;

/** Snapshot payload accepted by `controls.setSnapshot`. */
export interface TestSnapshotInput {
	readonly data: Readonly<Record<string, unknown>>;
	readonly can?: Readonly<Record<string, boolean>> | undefined;
}

type StreamEvent =
	| {
			readonly _tag: "snapshot";
			readonly data: Readonly<Record<string, unknown>>;
			readonly can: Readonly<Record<string, boolean>>;
	  }
	| { readonly _tag: "reconnecting" }
	| { readonly _tag: "unavailable"; readonly error: ChordUnavailableError }
	| { readonly _tag: "failed"; readonly error: ChordQueryError };

interface EntryData {
	readonly snapshot:
		| { readonly data: Readonly<Record<string, unknown>>; readonly can: Readonly<Record<string, boolean>> }
		| undefined;
	readonly terminalError: ChordQueryError | undefined;
	readonly reconnecting: boolean;
	readonly listeners: ReadonlySet<(event: StreamEvent) => void>;
	readonly activeWatchers: number;
	readonly lingering: boolean;
	readonly lingerAllowed: boolean;
	readonly takenGeneration: number;
	readonly retries: number;
	readonly methods: ReadonlyMap<string, TestMethodHandler>;
	readonly abortedCalls: number;
	readonly callCount: number;
}

interface MockEntry {
	readonly ref: StateRef<EntryData>;
}

interface MockCounters {
	readonly generation: number;
	readonly reloads: number;
	readonly drains: number;
	readonly allEntries: ReadonlySet<MockEntry>;
}

export interface TestPiChordControls {
	readonly setSnapshot: <C extends Contract>(Type: C, params: ParamsOf<C>, snapshot: TestSnapshotInput) => void;
	readonly setGrants: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		can: Readonly<Record<string, boolean>>,
	) => void;
	readonly setReconnecting: <C extends Contract>(Type: C, params: ParamsOf<C>) => void;
	readonly setUnavailable: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		error?: ChordUnavailableError | { readonly code?: string; readonly reason?: string; readonly why?: string },
	) => void;
	readonly setFailed: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		error?:
			| ChordFailedError
			| {
					readonly code?: string;
					readonly reason?: string;
					readonly message?: string;
					readonly retryable?: boolean;
			  },
	) => void;
	readonly setMethodHandler: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		methodName: string,
		handler: TestMethodHandler,
	) => void;
	readonly stats: () => PiChordStats;
	readonly retriesOf: <C extends Contract>(Type: C, params: ParamsOf<C>) => number;
	readonly emitEvent: <C extends Contract>(Type: C, params: ParamsOf<C>, event: string, payload: unknown) => void;
	readonly abortedCallsOf: <C extends Contract>(Type: C, params: ParamsOf<C>) => number;
	readonly callCountOf: <C extends Contract>(Type: C, params: ParamsOf<C>) => number;
	readonly reloadCount: () => number;
	readonly drainCount: () => number;
}

export interface TestPiChord {
	readonly service: PiChordService;
	readonly layer: Layer.Layer<PiChord>;
	readonly controls: TestPiChordControls;
}

/** Creates an in-memory `PiChord` test double with deterministic snapshot, grant, error, and abort controls. */
export function makeTestPiChord(): TestPiChord {
	// TODO
}

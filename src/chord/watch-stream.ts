// Reactive `Stream` watcher over a leased `HoldEntry` for `PiChord.watch`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	isChordError,
	type ParamsOf,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { type ChordQueryError, ChordUnavailableError, classifyChordError } from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import { getState, makeState, modifyState } from "../state.ts";
import type { ChordHoldTable } from "./hold-table.ts";
import {
	type AnyWatchable,
	buildCanMap,
	contractNameOf,
	eventToStream,
	type HoldEntry,
	isWatchable,
	type StreamEvent,
	type WatchCursorState,
	type WatchOptions,
} from "./types.ts";

export function watchChordHold<C extends Contract, TData, TTick extends string>(args: {
	readonly table: ChordHoldTable;
	readonly Type: C;
	readonly params: ParamsOf<C>;
	readonly read: ReadonlyArray<string>;
	readonly declaredTicks: ReadonlyArray<string>;
	readonly watchOptions?: WatchOptions | undefined;
}): Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> {
	// TODO
}

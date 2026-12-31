// Member followability probing and 1-wave hydrated pin table for `PiChord`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	followMembers,
	type ParamsOf,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ChordQueryError } from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import { getState, makeState, modifyState, type StateRef, updateState } from "../state.ts";
import {
	type FollowProbeState,
	type HoldEntry,
	type HoldingHost,
	type HoldRecordState,
	type HydratedHoldPin,
	type HydratedHoldSource,
	namesNoFollowedMember,
	paramsKey,
	parseInvalidMember,
} from "./types.ts";

export interface FollowProbe {
	readonly filterCandidates: (Type: Contract, read: ReadonlyArray<string>) => string[];
	readonly isKnownNonFollowable: (Type: Contract, member: string) => boolean;
	readonly isKnownFollowable: (Type: Contract, member: string) => boolean;
	readonly holdWithFollowProbe: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		candidates: ReadonlyArray<string>,
	) => { readonly ref: Reference<C>; readonly followed: ReadonlySet<string> };
	readonly ensureFollowed: (entry: HoldEntry, read: ReadonlyArray<string>) => void;
}

export function createFollowProbe(host: HoldingHost): FollowProbe {
	// TODO
}

interface HydratedPinRecord {
	readonly pins: ReadonlyMap<symbol, HydratedHoldSource>;
	readonly listeners: ReadonlySet<() => void>;
}

export interface HydratedPinTable {
	readonly pin: <C extends Contract>(Type: C, params: ParamsOf<C>, initial: HydratedHoldSource) => HydratedHoldPin;
	readonly get: <C extends Contract>(Type: C, params: ParamsOf<C>) => HydratedHoldSource | undefined;
	readonly watch: <C extends Contract, TData, TTick extends string>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<string>,
		declaredTicks: ReadonlyArray<string>,
	) => Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> | undefined;
}

export function validateHydratedHoldSource(source: unknown, operation: string): asserts source is HydratedHoldSource {
	// TODO
}

export function createHydratedPinTable(): HydratedPinTable {
	// TODO
}

// Shared Chord reference manager backed by explicit immutable `Ref` state
// mirroring `domain/hold-lifecycle.ts` (zero implicit state).

import {
	type Context as ChordContext,
	type Contract,
	type EventMember,
	type Host,
	isChordError,
	type ParamsOf,
	type Plugin,
	type Reference,
	type RefState,
	type TickName,
	ticksOf,
	type WithTicks,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import type { ChordCommandError, ChordQueryError } from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import type { StateRef } from "../state.ts";

/** Default linger duration for unused Chord references (matching Pi Roam `HELD_LINGER_MS`). */
export const HELD_LINGER_MS = 30_000;

/** Maximum number of unused lingering references kept after a microtask burst. */
export const HELD_LINGER_CAP = 256;

/** Minimal host surface required by `PiChord`. */
export type HoldingHost = Pick<Host, "hold">;

export interface PiChordOptions {
	readonly lingerMs?: number | undefined;
	readonly cap?: number | undefined;
	/** Optional initial reload generation counter (defaults to `0`). */
	readonly initialGeneration?: number | undefined;
}

export interface WatchOptions {
	readonly linger?: boolean | undefined;
	readonly ticks?: ReadonlyArray<string> | undefined;
}

export interface CallOptions<C extends Contract, TTick extends TickName<C> | undefined, A, E = never> {
	readonly tick?: TTick | undefined;
	readonly linger?: boolean | undefined;
	readonly run: (
		ref: TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
		context: ChordContext,
	) => Promise<A> | A;
	readonly mapError?: ((error: ChordCommandError) => E) | undefined;
}

export interface PiChordStats {
	readonly active: number;
	readonly lingering: number;
}

export interface HydratedHoldSource {
	readonly data: Readonly<Record<string, unknown>>;
	readonly can: Readonly<Record<string, unknown>>;
	readonly plain?: Readonly<Record<string, unknown>> | undefined;
}

export interface HydratedHoldPin {
	readonly update: (next: HydratedHoldSource) => void;
	readonly unpin: () => void;
}

export interface EventsOptions<TTick extends TickName<Contract> | undefined = undefined> {
	readonly event: string;
	readonly tick?: TTick | undefined;
	readonly linger?: boolean | undefined;
}

type LatestMembersOf<C extends Contract> = NonNullable<C["~shape"]>["history"] extends readonly [
	...unknown[],
	{ readonly members: infer M },
]
	? M
	: undefined;

/** State member keys declared on a Chord `Contract`'s current version (widens to `string` on untyped `Contract`). */
export type ChordStateKeyOf<C extends Contract> = LatestMembersOf<C> extends { readonly state: infer St }
	? string extends keyof St
		? string
		: keyof St & string
	: string;

/** Event member keys declared on a Chord `Contract`'s current version (widens to `string` on untyped `Contract`). */
export type ChordEventKeyOf<C extends Contract> = LatestMembersOf<C> extends { readonly events?: infer Ev }
	? string extends keyof NonNullable<Ev>
		? string
		: keyof NonNullable<Ev> & string
	: string;

/** Payload type of an `EventMember` on a Chord `Contract` (falls back to `unknown`). */
export type ChordEventPayloadOf<C extends Contract, E extends string> = E extends keyof Reference<C>
	? NonNullable<Reference<C>[E]> extends EventMember<infer A>
		? A
		: unknown
	: unknown;

export interface PiChordService {
	readonly watch: <C extends Contract, TData = Record<string, unknown>, TTick extends string = string>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<ChordStateKeyOf<C>>,
		options?: WatchOptions,
	) => Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError>;
	readonly call: <C extends Contract, A, TTick extends TickName<C> | undefined = undefined>(
		Type: C,
		params: ParamsOf<C>,
		options: Omit<CallOptions<C, TTick, A>, "mapError">,
	) => Effect.Effect<A, ChordCommandError>;
	readonly events: <
		C extends Contract,
		E extends ChordEventKeyOf<C> = ChordEventKeyOf<C>,
		A = ChordEventPayloadOf<C, E>,
		TTick extends TickName<C> | undefined = undefined,
	>(
		Type: C,
		params: ParamsOf<C>,
		options: {
			readonly event: E;
			readonly tick?: TTick | undefined;
			readonly linger?: boolean | undefined;
		},
	) => Stream.Stream<A, ChordQueryError>;
	readonly pinHydrated: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		initial: HydratedHoldSource,
	) => HydratedHoldPin;
	readonly pinHydratedEffect: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		initial: HydratedHoldSource,
	) => Effect.Effect<HydratedHoldPin, never, Scope.Scope>;
	readonly retry: <C extends Contract>(Type: C, params: ParamsOf<C>) => Effect.Effect<void>;
	readonly drain: () => Effect.Effect<void>;
	readonly markReload: () => Effect.Effect<void>;
	readonly stats: () => Effect.Effect<PiChordStats>;
}

/** Shared Chord reference manager service scoped per host instance. */
export class PiChord extends Context.Service<PiChord, PiChordService>()("igouss/effect-ui/PiChord") {
	static watch<C extends Contract, TData = Record<string, unknown>, TTick extends string = string>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<ChordStateKeyOf<C>>,
		options?: WatchOptions,
	): Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError, PiChord> {
		return Stream.unwrap(Effect.map(PiChord, (chord) => chord.watch<C, TData, TTick>(Type, params, read, options)));
	}

	static call<C extends Contract, A, TTick extends TickName<C> | undefined = undefined>(
		Type: C,
		params: ParamsOf<C>,
		options: Omit<CallOptions<C, TTick, A>, "mapError">,
	): Effect.Effect<A, ChordCommandError, PiChord> {
		return Effect.flatMap(PiChord, (chord) => chord.call<C, A, TTick>(Type, params, options));
	}

	static events<
		C extends Contract,
		E extends ChordEventKeyOf<C> = ChordEventKeyOf<C>,
		A = ChordEventPayloadOf<C, E>,
		TTick extends TickName<C> | undefined = undefined,
	>(
		Type: C,
		params: ParamsOf<C>,
		options: {
			readonly event: E;
			readonly tick?: TTick | undefined;
			readonly linger?: boolean | undefined;
		},
	): Stream.Stream<A, ChordQueryError, PiChord> {
		return Stream.unwrap(Effect.map(PiChord, (chord) => chord.events<C, E, A, TTick>(Type, params, options)));
	}

	static pinHydratedScoped<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		initial: HydratedHoldSource,
	): Effect.Effect<HydratedHoldPin, never, PiChord | Scope.Scope> {
		return Effect.flatMap(PiChord, (chord) => chord.pinHydratedEffect(Type, params, initial));
	}

	static retry<C extends Contract>(Type: C, params: ParamsOf<C>): Effect.Effect<void, never, PiChord> {
		return Effect.flatMap(PiChord, (chord) => chord.retry(Type, params));
	}

	static readonly drain: Effect.Effect<void, never, PiChord> = Effect.flatMap(PiChord, (chord) => chord.drain());
	static readonly markReload: Effect.Effect<void, never, PiChord> = Effect.flatMap(PiChord, (chord) =>
		chord.markReload(),
	);
	static readonly stats: Effect.Effect<PiChordStats, never, PiChord> = Effect.flatMap(PiChord, (chord) =>
		chord.stats(),
	);
}

/** Canonical Map key for flat Chord contract params (entries sorted by key, JSON-encoded). */
export function paramsKey(params: object): string {
	return JSON.stringify(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const neverLingeringContracts = new WeakSet<Contract>();

/** Marks a remote contract as never lingering (released at microtask end when unused). */
export function markNeverLingers<C extends Contract>(contract: C): C {
	neverLingeringContracts.add(contract);
	return contract;
}

/** Whether references to `Type` may linger after their last user leaves. */
export function contractAllowsLinger(Type: Contract): boolean {
	return !neverLingeringContracts.has(Type);
}

/**
 * Declares a remote contract on `plugin` and mirrors `{ linger: false }` into
 * `PiChord`'s `neverLingeringContracts` registry so both Pi Roam's `HeldStore`
 * and `PiChord` release unused references at microtask end.
 */
export function defineRemoteContract<const P extends string, const S extends string, Decl>(
	plugin: Plugin<P>,
	short: S,
	declaration: Decl,
	options?: { readonly linger?: false },
): Contract {
	// biome-ignore lint/suspicious/noExplicitAny: forwards directly to Pi Roam plugin.remote overloads
	const contract = (plugin.remote as any)(short, declaration, options) as Contract;
	if (options?.linger === false) {
		markNeverLingers(contract);
	}
	return contract;
}

export function namesNoFollowedMember(error: unknown): boolean {
	return isChordError(error) && error.code === "invalid" && error.reason === "member";
}

export function contractNameOf(Type: Contract): string {
	return typeof Type.name === "string" ? Type.name : "unknown";
}

export interface FollowProbeState {
	readonly knownFollowable: ReadonlySet<string>;
	readonly knownNonFollowable: ReadonlySet<string>;
}

export type LingerPolicy = "Allowed" | "Immediate";

export type HoldLeaseState =
	| { readonly _tag: "Active"; readonly users: number; readonly inFlightCalls: number }
	| { readonly _tag: "Lingering"; readonly timer: ReturnType<typeof setTimeout> }
	| { readonly _tag: "Idle" };

export type HoldConnectionState =
	| { readonly _tag: "Connecting" }
	| { readonly _tag: "Live" }
	| { readonly _tag: "Reconnecting" }
	| { readonly _tag: "Failed"; readonly retainsSnapshot: boolean }
	| { readonly _tag: "Unavailable" }
	| { readonly _tag: "Ended" };

export interface HoldRecordState {
	readonly lease: HoldLeaseState;
	readonly lingerPolicy: LingerPolicy;
	readonly takenGeneration: number;
	readonly connection: HoldConnectionState;
	readonly followed: ReadonlySet<string>;
	readonly followLease: (() => void) | undefined;
}

export interface HoldEntry {
	readonly Type: Contract;
	readonly key: string;
	readonly ref: Reference<Contract>;
	readonly stop: AbortController;
	readonly state: StateRef<HoldRecordState>;
}

export interface ChordTableState {
	readonly reloadGeneration: number;
	readonly activeEntries: ReadonlySet<HoldEntry>;
	readonly lingeringOrder: ReadonlyArray<HoldEntry>;
	readonly capQueued: boolean;
}

export type StreamEvent<TData, TTick extends string> =
	| { readonly _tag: "snapshot"; readonly value: ChordReadSnapshot<TData, TTick> }
	| { readonly _tag: "reconnecting" }
	| { readonly _tag: "clearAndFail"; readonly error: ChordQueryError }
	| { readonly _tag: "fail"; readonly error: ChordQueryError };

export function eventToStream<TData, TTick extends string>(
	event: StreamEvent<TData, TTick>,
): Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> {
	switch (event._tag) {
		case "snapshot":
			return Stream.succeed(event.value);
		case "reconnecting":
			return Stream.fromEffect(Query.reconnecting).pipe(Stream.drain);
		case "clearAndFail":
			return Stream.fromEffect(Query.clearSuccess.pipe(Effect.andThen(Effect.fail(event.error))));
		case "fail":
			return Stream.fail(event.error);
	}
}

export interface AnyWatchable {
	readonly value: unknown;
	watch(context: ChordContext): Promise<{
		readonly value: unknown;
		start(
			listener: (
				call:
					| { readonly kind: "value"; readonly value: unknown }
					| { readonly kind: "failed"; readonly error: unknown },
				context: ChordContext,
			) => Promise<void>,
		): void;
		stop(): Promise<unknown>;
		readonly closed: Promise<unknown>;
	}>;
}

export function isWatchable(u: unknown): u is AnyWatchable {
	return (
		typeof u === "object" &&
		u !== null &&
		"watch" in u &&
		typeof (u as { readonly watch?: unknown }).watch === "function" &&
		"value" in u
	);
}

export function readTickNames(Type: Contract, explicit: ReadonlyArray<string> | undefined): ReadonlyArray<string> {
	if (explicit !== undefined) return explicit;
	try {
		return ticksOf(Type).map((t) => t.name);
	} catch {
		return [];
	}
}

export function buildCanMap(
	granted: ReadonlySet<string> | undefined,
	declaredTicks: ReadonlyArray<string>,
): Record<string, boolean> {
	const can: Record<string, boolean> = {};
	for (const tick of declaredTicks) {
		can[tick] = granted?.has(tick) === true;
	}
	if (granted !== undefined) {
		for (const name of granted) {
			if (!(name in can)) {
				can[name] = true;
			}
		}
	}
	return can;
}

export function parseInvalidMember(error: unknown, candidates: ReadonlyArray<string>): string | undefined {
	if (!isChordError(error) || error.code !== "invalid" || error.reason !== "member") {
		return undefined;
	}
	const message = error.message;
	for (const candidate of candidates) {
		if (
			message.includes(`"${candidate}"`) ||
			message.includes(`'${candidate}'`) ||
			message.includes(` ${candidate}`)
		) {
			return candidate;
		}
	}
	return undefined;
}

export function combineLingerPolicy(a: LingerPolicy, b: LingerPolicy): LingerPolicy {
	return a === "Allowed" && b === "Allowed" ? "Allowed" : "Immediate";
}

export function nextConnectionState(current: HoldConnectionState, refState: RefState): HoldConnectionState {
	switch (refState.kind) {
		case "live":
			return { _tag: "Live" };
		case "loading": {
			const reconnecting =
				current._tag === "Live" ||
				current._tag === "Reconnecting" ||
				(current._tag === "Failed" && current.retainsSnapshot);
			return reconnecting ? { _tag: "Reconnecting" } : { _tag: "Connecting" };
		}
		case "failed": {
			if (refState.cause.kind === "transient" || refState.cause.kind === "waiting") {
				const reconnecting =
					current._tag === "Live" ||
					current._tag === "Reconnecting" ||
					(current._tag === "Failed" && current.retainsSnapshot);
				return reconnecting ? { _tag: "Reconnecting" } : { _tag: "Connecting" };
			}
			if (refState.cause.kind === "denied") {
				return { _tag: "Unavailable" };
			}
			const retainsSnapshot =
				current._tag === "Live" ||
				current._tag === "Reconnecting" ||
				(current._tag === "Failed" && current.retainsSnapshot);
			return { _tag: "Failed", retainsSnapshot };
		}
		case "ended":
			return { _tag: "Ended" };
	}
}

export function hasActiveLease(record: HoldRecordState): boolean {
	return record.lease._tag === "Active" && record.lease.users + record.lease.inFlightCalls > 0;
}

export function activeCountsOf(record: HoldRecordState): { readonly users: number; readonly inFlightCalls: number } {
	return record.lease._tag === "Active"
		? { users: record.lease.users, inFlightCalls: record.lease.inFlightCalls }
		: { users: 0, inFlightCalls: 0 };
}

export type WatchCursorState =
	| {
			readonly _tag: "Open";
			readonly emittedLive: boolean;
			readonly lastGranted: ReadonlySet<string> | undefined;
			readonly lastValues: ReadonlyArray<unknown> | undefined;
			readonly memberWatches: ReadonlyMap<string, { readonly source: AnyWatchable; readonly stop: AbortController }>;
	  }
	| { readonly _tag: "Closed" };

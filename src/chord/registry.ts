// Native Effect Stream & Query.StreamService watchers over any Chord `Registry<C, V>`.
// Uses only `@earendil-works/pi-roam/v1` (never imports `@earendil-works/chord` directly).

import {
	BACKGROUND_CONTEXT,
	type Host,
	type PiRoamPrincipal,
	type Registry,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Subscription from "effect/ui/Subscription";
import { type ChordQueryError, ChordQueryErrorSchema, classifyChordError } from "../errors.ts";
import { PiHost } from "../services/host.ts";
import { makeState, modifyState, setState } from "../state.ts";

/** Minimal Chord Host surface required to observe registries outside React. */
export type RegistryHost = Pick<Host<PiRoamPrincipal>, "usableRegistry" | "registry">;

type RegistryWatchState<V> =
	| { readonly _tag: "Initial" }
	| { readonly _tag: "Emitted"; readonly last: V }
	| { readonly _tag: "Stopped" };

/**
 * Watches any Chord `Registry<C, V>` on `host` as an Effect `Stream<V, ChordQueryError>`.
 * Emits synchronously when `host.usableRegistry(R)` is already available, otherwise
 * awaits `host.registry(R, ctx)`, then streams every subsequent recomposed value.
 */
export function watchHostRegistry<C, V>(host: RegistryHost, R: Registry<C, V>): Stream.Stream<V, ChordQueryError> {
	// TODO
}

export interface DefineRegistryQueryOptions<Name extends string, C, V, ValueSchema extends Query.Service.NoServices> {
	readonly name: Name;
	readonly registry: Registry<C, V>;
	readonly schema: ValueSchema;
	readonly idleTimeToLive?: Duration.Input | undefined;
	readonly tags?: ReadonlyArray<Query.Tag> | undefined;
}

export type RegistryQueryService<
	Self,
	Name extends string,
	ValueSchema extends Query.Service.NoServices,
> = Query.StreamService<
	Self,
	Name,
	Query.Service.ArgsSchema<Record<never, never>>,
	ValueSchema,
	typeof ChordQueryErrorSchema
> & {
	readonly layer: Layer.Layer<Self, never, PiHost>;
};

/**
 * Defines a `Query.StreamService` backed by `watchHostRegistry` on `PiHost`.
 */
export function defineRegistryQuery<const Name extends string, C, V, ValueSchema extends Query.Service.NoServices>(
	options: DefineRegistryQueryOptions<Name, C, V, ValueSchema>,
) {
	// TODO
}

export interface DefineRegistrySubscriptionOptions<C, V, A, Msg> {
	readonly name: string;
	readonly registry: Registry<C, V>;
	readonly schema?: Schema.Codec<A, unknown> | undefined;
	readonly onValue: (value: A) => Msg;
	readonly onError?: ((error: ChordQueryError) => Msg | undefined) | undefined;
	readonly emitInitial?: boolean | undefined;
}

/**
 * Defines a reusable Effect UI `Subscription` observing any Chord `Registry<C, V>`
 * on `PiHost` via `watchHostRegistry`.
 */
export function defineRegistrySubscription<C, V, A = V, Msg = unknown>(
	options: DefineRegistrySubscriptionOptions<C, V, A, Msg>,
): (key?: string) => Subscription.Subscription<Msg, PiHost> {
	// TODO
}

/**
 * Creates a keyed Effect UI `Subscription` observing a Chord `Registry<C, V>` on `PiHost`.
 */
export function onHostRegistryChange<C, V, Msg>(
	registry: Registry<C, V>,
	onValue: (value: V) => Msg,
	options?: {
		readonly key?: string | undefined;
		readonly emitInitial?: boolean | undefined;
		readonly onError?: ((error: ChordQueryError) => Msg | undefined) | undefined;
	},
): Subscription.Subscription<Msg, PiHost> {
	// TODO
}

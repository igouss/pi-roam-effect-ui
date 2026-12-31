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

function registryNameOf<C, V>(R: Registry<C, V>): string {
	return typeof (R as { readonly name?: unknown }).name === "string"
		? (R as { readonly name: string }).name
		: "registry";
}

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
	const name = registryNameOf(R);
	return Stream.callback<V, ChordQueryError>((queue) =>
		Effect.gen(function* () {
			const stop = new AbortController();
			const stateRef = makeState<RegistryWatchState<V>>({ _tag: "Initial" });

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					setState(stateRef, { _tag: "Stopped" });
					stop.abort();
				}),
			);

			const emit = (value: V): void => {
				if (stop.signal.aborted) return;
				const shouldEmit = modifyState(stateRef, (state): readonly [boolean, RegistryWatchState<V>] => {
					if (state._tag === "Stopped") return [false, state];
					if (state._tag === "Emitted" && Object.is(state.last, value)) return [false, state];
					return [true, { _tag: "Emitted", last: value }];
				});
				if (shouldEmit) {
					Queue.offerUnsafe(queue, value);
				}
			};

			const ctx = withAbortSignal(stop.signal, BACKGROUND_CONTEXT);
			const regValue =
				host.usableRegistry(R) ??
				(yield* Effect.tryPromise({
					try: () => host.registry(R, ctx),
					catch: (error) => classifyChordError(error, { contract: name }),
				}));

			if (stop.signal.aborted) return;
			try {
				emit(regValue.value);
			} catch {
				// Registry value not readable synchronously yet; wait for watch handle.
			}

			const handle = yield* Effect.acquireRelease(
				Effect.tryPromise({
					try: () => regValue.watch(ctx),
					catch: (error) => classifyChordError(error, { contract: name }),
				}),
				(h) =>
					Effect.sync(() => {
						void h.stop().catch(() => {});
					}),
			);

			if (stop.signal.aborted) return;
			emit(handle.value);
			handle.start(async (call) => {
				if (call.kind === "value") {
					emit(call.value);
				}
			});
		}).pipe(
			Effect.catch((error) =>
				Effect.sync(() => {
					Queue.failCauseUnsafe(queue, Cause.fail(error));
				}),
			),
		),
	);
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
	class HostRegistryQuery extends Query.StreamService<HostRegistryQuery>()(options.name, {
		args: {},
		success: options.schema,
		error: ChordQueryErrorSchema,
		idleTimeToLive: options.idleTimeToLive ?? "30 seconds",
		tags: options.tags,
	} as never) {}

	const layer = HostRegistryQuery.toLayer(
		Effect.gen(function* () {
			const host = yield* PiHost;
			return () => watchHostRegistry(host, options.registry);
		}) as never,
	);

	return Object.assign(HostRegistryQuery, { layer }) as unknown as RegistryQueryService<
		HostRegistryQuery,
		Name,
		ValueSchema
	>;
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
	const decode = options.schema !== undefined ? Schema.decodeUnknownSync(options.schema) : undefined;
	return (key = options.name) =>
		Subscription.make(
			key,
			Stream.unwrap(
				Effect.map(PiHost, (host) => {
					const base = watchHostRegistry(host, options.registry);
					const shaped = options.emitInitial === false ? base.pipe(Stream.drop(1)) : base;
					return shaped.pipe(
						Stream.map((raw) => {
							const decoded = decode !== undefined ? decode(raw) : (raw as unknown as A);
							return options.onValue(decoded);
						}),
						Stream.catch((error) => {
							const mapped = options.onError?.(error);
							return mapped !== undefined ? Stream.succeed(mapped) : Stream.empty;
						}),
					);
				}),
			),
		);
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
	return defineRegistrySubscription<C, V, V, Msg>({
		name: options?.key ?? `pi.registry/${registryNameOf(registry)}`,
		registry,
		onValue,
		onError: options?.onError,
		emitInitial: options?.emitInitial,
	})();
}

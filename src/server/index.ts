// Server-side Effect runtime bridge for Pi Roam `thingServer` plugins.
// - `runChordEffect`: runs an Effect on a `ManagedRuntime` and wires `ctx.abortSignal` -> `Fiber.interrupt`.
// - `serveDomainThing`: persists `@alchemy.run/domain` state & views in `thingValue`,
//   coordinates single-writer command execution per Thing via `Semaphore(1)` inside a
//   host-served `local` runtime object (zero module globals, zero facet-closure singletons),
//   and exposes live Chord `Watchable`s + typed `Accepted | Rejected` command methods.

import {
	type ComposeContext,
	type Ctx,
	contribute,
	type FacetHost,
	type FacetSelf,
	invalid,
	type JsonValue,
	type PiRoamPrincipal,
	type RegistryTable,
	type ThingId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
	type AnyDomainThing,
	type DomainStoredRecord,
	type DomainViewSpec,
	executeDomainCommand,
	foldDomainEvents,
} from "../domain/thing.ts";
import { getState, makeState, modifyState } from "../state.ts";

/**
 * Runs an Effect on `runtime` bound to a Chord call context (`ctx`).
 * When `ctx.abortSignal` aborts, the forked Effect fiber is interrupted cleanly.
 */
export async function runChordEffect<A, E, R>(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: ManagedRuntime.ManagedRuntime<R, never>,
	effect: Effect.Effect<A, E, R>,
): Promise<A> {
	const fiber = runtime.runFork(effect);
	const signal = ctx.abortSignal;
	const onAbort = (): void => {
		Effect.runFork(Fiber.interrupt(fiber));
	};
	if (signal !== undefined) {
		if (signal.aborted) {
			onAbort();
		} else {
			signal.addEventListener("abort", onAbort, { once: true });
		}
	}
	try {
		const exit = await Effect.runPromise(Fiber.await(fiber));
		if (Exit.isSuccess(exit)) {
			return exit.value;
		}
		throw Cause.squash(exit.cause);
	} finally {
		signal?.removeEventListener("abort", onAbort);
	}
}

export interface ServeDomainThingOptions<R = never> {
	readonly layer?: Layer.Layer<R, never, never> | undefined;
	readonly onMade?: ((thing: ThingId, input: unknown, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) | undefined;
	readonly onDeleted?: ((thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) | undefined;
	readonly extraEvents?:
		| ((args: { readonly thing: ThingId; readonly self: FacetSelf }) => Readonly<Record<string, unknown>>)
		| undefined;
}

interface ThingCoordinator {
	readonly semaphore: Semaphore.Semaphore;
}

interface DomainHost {
	readonly coordinatorFor: (thing: ThingId) => ThingCoordinator;
	readonly retire: (thing: ThingId) => void;
	readonly stop: () => void;
}

function createDomainHost(): DomainHost {
	const mapRef = makeState<ReadonlyMap<ThingId, ThingCoordinator>>(new Map());
	return {
		coordinatorFor: (thing) => {
			const existing = getState(mapRef).get(thing);
			if (existing !== undefined) return existing;
			const created: ThingCoordinator = {
				semaphore: Semaphore.makeUnsafe(1),
			};
			return modifyState(mapRef, (map): readonly [ThingCoordinator, ReadonlyMap<ThingId, ThingCoordinator>] => {
				const winner = map.get(thing);
				if (winner !== undefined) return [winner, map];
				const next = new Map(map);
				next.set(thing, created);
				return [created, next];
			});
		},
		retire: (thing) => {
			modifyState(mapRef, (map): readonly [undefined, ReadonlyMap<ThingId, ThingCoordinator>] => {
				if (!map.has(thing)) return [undefined, map];
				const next = new Map(map);
				next.delete(thing);
				return [undefined, next];
			});
		},
		stop: () => {
			modifyState(mapRef, (): readonly [undefined, ReadonlyMap<ThingId, ThingCoordinator>] => [
				undefined,
				new Map(),
			]);
		},
	};
}

/**
 * Serves an `@alchemy.run/domain` `DomainThing` on Pi Roam's `thingServer` with:
 * - durable `thingValue` storage (`domain-store`)
 * - host-served `local` per-Thing coordinator (`Semaphore(1)`, zero module globals)
 * - `ManagedRuntime` disposed automatically on facet unload/reload
 * - automatic `initialEvents` seeding in `made`
 * - typed `Accepted | Rejected` command results & live view `Watchable`s
 */
export function serveDomainThing<R = never>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: AnyDomainThing,
	options?: ServeDomainThingOptions<R>,
): void {
	const layer = (options?.layer ?? Layer.empty) as Layer.Layer<R, never, never>;
	const runtime = ManagedRuntime.make(layer);

	const storedCodec = domainThing.storedRecordSchema as unknown as Schema.Codec<DomainStoredRecord, unknown>;
	const inputCodec = domainThing.inputSchema as unknown as Schema.Codec<unknown, unknown>;
	const encodeRecord = Schema.encodeUnknownSync(storedCodec);
	const decodeRecordSafe = (raw: unknown): DomainStoredRecord => {
		try {
			return Schema.decodeUnknownSync(storedCodec)(raw);
		} catch {
			return domainThing.makeEmptyRecord();
		}
	};

	const emptyEncoded = encodeRecord(domainThing.makeEmptyRecord()) as JsonValue;
	const storeValue = domainThing.plugin.thingValue(domainThing.kind, "domain-store", {
		version: 1,
		schema: domainThing.wireStoredRecordSchema as never,
		empty: emptyEncoded,
	});

	const HostRegistry = domainThing.plugin.registry<DomainHost | undefined, DomainHost | undefined>(
		`${domainThing.name}-host-registry`,
		{ version: 1 },
	);
	const HostObject = domainThing.plugin.local(`${domainThing.name}-host`, {
		version: 1,
		params: {},
		members: {},
	});

	const pickHost = (
		table: RegistryTable<DomainHost | undefined>,
		{ report }: ComposeContext,
	): DomainHost | undefined => {
		const [first, ...more] = table;
		if (more.length > 0) {
			report({
				message: `Only ${domainThing.plugin.name} serves the host for ${domainThing.name}.`,
				plugins: table.map(({ plugin }) => plugin),
			});
		}
		return first?.value;
	};

	// biome-ignore lint/suspicious/noExplicitAny: dynamic local contract & registry registration
	(host as any).serve(HostRegistry, { compose: pickHost });
	// biome-ignore lint/suspicious/noExplicitAny: dynamic local contract serving
	(host as any).serve(HostObject, (_params: unknown, localSelf: any) => {
		const domainHost = createDomainHost();
		localSelf.contribute(HostRegistry, domainHost);
		localSelf.onLive(async (ctx: Ctx<PiRoamPrincipal>) => {
			ctx.abortSignal?.addEventListener(
				"abort",
				() => {
					domainHost.stop();
					void runtime.dispose();
				},
				{ once: true },
			);
			await untilAborted(ctx);
		});
		localSelf.open(
			async () => domainHost,
			(opened: DomainHost) => {
				opened.stop();
				void runtime.dispose();
			},
		);
		return {};
	});
	// biome-ignore lint/suspicious/noExplicitAny: dynamic local object hold
	(contribute as any)(host, domainThing.plugin.id(`${domainThing.name}-host-held`), (heldSelf: any) => {
		void heldSelf.get(HostObject, {});
	});

	thingServer(host, domainThing.kind, {
		values: [storeValue],
		made: async (made, ctx) => {
			if (domainThing.initialEvents !== undefined) {
				const decodedInput = Schema.decodeUnknownSync(inputCodec)(made.input);
				const initial = domainThing.initialEvents(made.thing, decodedInput);
				if (initial.length > 0) {
					const empty = domainThing.makeEmptyRecord();
					const seeded = await runChordEffect(
						ctx,
						runtime,
						foldDomainEvents(domainThing, empty, made.thing, initial, `seed-${made.thing}`),
					);
					await storeValue.start(made.thing, encodeRecord(seeded) as JsonValue, ctx);
				}
			}
			await options?.onMade?.(made.thing, made.input, ctx);
		},
		deleted: async (thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => {
			await options?.onDeleted?.(thing, ctx);
		},
		implement: ({ thing, workspace, caller, granted, self: thingSelf }) => {
			// biome-ignore lint/suspicious/noExplicitAny: dynamic registry read on thingSelf
			const hostRef = (thingSelf as any).registry(HostRegistry) as { readonly value: DomainHost | undefined };
			const valueHandle = storeValue.at(thingSelf, thing);

			const getCoordinator = (): ThingCoordinator => {
				const liveHost = hostRef.value;
				if (liveHost === undefined) {
					throw invalid("args", `${domainThing.name} host is restarting.`);
				}
				return liveHost.coordinatorFor(thing);
			};

			const members: Record<string, unknown> = {};

			for (const [viewKey, rawSpec] of Object.entries(domainThing.views)) {
				const viewSpec = rawSpec as DomainViewSpec;
				const derived = thingSelf.derive([valueHandle.value as never], ([raw]) => {
					const rec = decodeRecordSafe(raw);
					return (rec.views[viewKey] ?? viewSpec.initialState) as JsonValue;
				});
				members[viewKey] = () => derived;
			}

			for (const [cmdTag, cmdSpec] of Object.entries(domainThing.commands)) {
				const outcomeCodec = cmdSpec.outcomeSchema as unknown as Schema.Codec<unknown, unknown>;
				members[cmdSpec.methodName] = async (args: unknown, ctx: Ctx<PiRoamPrincipal>) => {
					const coord = getCoordinator();
					return await runChordEffect(
						ctx,
						runtime,
						coord.semaphore.withPermits(1)(
							Effect.gen(function* () {
								const current = decodeRecordSafe(valueHandle.value.value);
								const executed = yield* executeDomainCommand(domainThing, current, thing, cmdTag, args, {
									thing,
									workspace,
									caller,
									granted: [...granted],
								});
								if (executed.outcome._tag === "Accepted" && executed.committedEvents.length > 0) {
									const encodedNext = encodeRecord(executed.nextRecord) as JsonValue;
									yield* Effect.tryPromise({
										try: () => valueHandle.update(() => encodedNext, ctx),
										catch: (cause) => cause,
									});
								}
								return Schema.encodeUnknownSync(outcomeCodec)(executed.outcome);
							}),
						),
					);
				};
			}

			if (options?.extraEvents !== undefined) {
				Object.assign(members, options.extraEvents({ thing, self: thingSelf as unknown as FacetSelf }));
			}

			// biome-ignore lint/suspicious/noExplicitAny: dynamic domain member dictionary satisfies Chord Implementation<C>
			return members as any;
		},
	});
}

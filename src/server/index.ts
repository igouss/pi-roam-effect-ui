// Server-side Effect runtime bridge for Pi Roam `thingServer` plugins.
// - `runChordEffect`: runs an Effect on a `ManagedRuntime` and wires `ctx.abortSignal` -> `Fiber.interrupt`.
// - `serveDomainThing`: persists `@alchemy.run/domain` state & views in `thingValue`,
//   executes pure/sync commands atomically on Chord's native `Documents.line` inside
//   `valueHandle.update(...)` (zero semaphores, zero extra local objects), and handles
//   effectful/async commands via bounded Optimistic Concurrency Control (OCC).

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
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import {
	type ExecutedDomainCommand,
	executeDomainCommand,
	foldDomainEvents,
	tryExecuteDomainCommandSync,
} from "../domain/execute.ts";
import type { AnyDomainThing, DomainStoredRecord, DomainViewSpec } from "../domain/thing.ts";

const MAX_OCC_ATTEMPTS = 8;

async function runWithOptionalRuntime<A, E, R>(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: ManagedRuntime.ManagedRuntime<R, never> | undefined,
	effect: Effect.Effect<A, E, R>,
): Promise<A> {
	const fiber = runtime !== undefined ? runtime.runFork(effect) : Effect.runFork(effect as Effect.Effect<A, E, never>);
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

/**
 * Runs an Effect on `runtime` bound to a Chord call context (`ctx`).
 * When `ctx.abortSignal` aborts, the forked Effect fiber is interrupted cleanly.
 */
export async function runChordEffect<A, E, R>(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: ManagedRuntime.ManagedRuntime<R, never>,
	effect: Effect.Effect<A, E, R>,
): Promise<A> {
	return await runWithOptionalRuntime(ctx, runtime, effect);
}

export interface ServeDomainThingOptions<R = never> {
	readonly layer?: Layer.Layer<R, never, never> | undefined;
	readonly onMade?: ((thing: ThingId, input: unknown, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) | undefined;
	readonly onDeleted?: ((thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) | undefined;
	readonly extraEvents?:
		| ((args: { readonly thing: ThingId; readonly self: FacetSelf }) => Readonly<Record<string, unknown>>)
		| undefined;
}

/**
 * Serves an `@alchemy.run/domain` `DomainThing` on Pi Roam's `thingServer` with:
 * - durable `thingValue` storage (`domain-store`)
 * - atomic pure command execution directly inside `valueHandle.update` on Chord's `Documents.line`
 * - bounded OCC retry for effectful/async `decide` and `transitions` handlers
 * - optional `ManagedRuntime` hosted in a single `contribute(...)` object ONLY when `options.layer` is provided
 * - automatic `initialEvents` seeding in `made`
 * - typed `Accepted | Rejected` command results & live view `Watchable`s
 */
export function serveDomainThing<R = never>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: AnyDomainThing,
	options?: ServeDomainThingOptions<R>,
): void {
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

	let liveRuntime: ManagedRuntime.ManagedRuntime<R, never> | undefined;
	const RuntimeRegistry =
		options?.layer !== undefined
			? domainThing.plugin.registry<
					ManagedRuntime.ManagedRuntime<R, never> | undefined,
					ManagedRuntime.ManagedRuntime<R, never> | undefined
				>(`${domainThing.name}-runtime-registry`, { version: 1 })
			: undefined;

	if (options?.layer !== undefined && RuntimeRegistry !== undefined) {
		const layer = options.layer;
		const pickRuntime = (
			table: RegistryTable<ManagedRuntime.ManagedRuntime<R, never> | undefined>,
			{ report }: ComposeContext,
		): ManagedRuntime.ManagedRuntime<R, never> | undefined => {
			const [first, ...more] = table;
			if (more.length > 0) {
				report({
					message: `Only ${domainThing.plugin.name} serves the runtime for ${domainThing.name}.`,
					plugins: table.map(({ plugin }) => plugin),
				});
			}
			return first?.value;
		};

		// biome-ignore lint/suspicious/noExplicitAny: dynamic registry serving on FacetHost
		(host as any).serve(RuntimeRegistry, { compose: pickRuntime });
		contribute(host, domainThing.plugin.id(`${domainThing.name}-runtime`), (rtSelf) => {
			const rt = ManagedRuntime.make(layer);
			liveRuntime = rt;
			rtSelf.open(
				async () => {
					await rt.runPromise(Effect.void);
					return rt;
				},
				async (opened) => {
					if (liveRuntime === opened) {
						liveRuntime = undefined;
					}
					await opened.dispose();
				},
			);
			// biome-ignore lint/suspicious/noExplicitAny: dynamic registry contribution on StoreSelf
			(rtSelf as any).contribute(RuntimeRegistry, rt);
		});
	}

	thingServer(host, domainThing.kind, {
		values: [storeValue],
		made: async (made, ctx) => {
			if (domainThing.initialEvents !== undefined) {
				const decodedInput = Schema.decodeUnknownSync(inputCodec)(made.input);
				const initial = domainThing.initialEvents(made.thing, decodedInput);
				if (initial.length > 0) {
					const empty = domainThing.makeEmptyRecord();
					const seeded = await runWithOptionalRuntime(
						ctx,
						liveRuntime,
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
			const runtimeRef =
				RuntimeRegistry !== undefined
					? // biome-ignore lint/suspicious/noExplicitAny: dynamic registry read on thingSelf
						((thingSelf as any).registry(RuntimeRegistry) as {
							readonly value: ManagedRuntime.ManagedRuntime<R, never> | undefined;
						})
					: undefined;
			const valueHandle = storeValue.at(thingSelf, thing);
			const callInfo = {
				thing,
				workspace,
				caller,
				granted: [...granted],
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

			for (const [cmdTag, rawCmdSpec] of Object.entries(domainThing.commands)) {
				const cmdSpec = rawCmdSpec as {
					readonly methodName: string;
					readonly outcomeSchema: Schema.Top;
				};
				const outcomeCodec = cmdSpec.outcomeSchema as unknown as Schema.Codec<unknown, unknown>;
				members[cmdSpec.methodName] = async (args: unknown, ctx: Ctx<PiRoamPrincipal>) => {
					// Fast path: run pure/synchronous decide + fold + invariants + transitions atomically on Documents.line.
					let syncExecuted: ExecutedDomainCommand | undefined;
					let asyncBase: DomainStoredRecord | undefined;

					await valueHandle.update((rawCurrent: JsonValue): JsonValue => {
						const current = decodeRecordSafe(rawCurrent);
						const syncResult = tryExecuteDomainCommandSync(domainThing, current, thing, cmdTag, args);
						if (syncResult._tag === "Sync") {
							syncExecuted = syncResult.executed;
							if (
								syncResult.executed.outcome._tag === "Accepted" &&
								syncResult.executed.committedEvents.length > 0
							) {
								return encodeRecord(syncResult.executed.nextRecord) as JsonValue;
							}
							return rawCurrent;
						}
						asyncBase = current;
						return rawCurrent;
					}, ctx);

					if (syncExecuted !== undefined) {
						return Schema.encodeUnknownSync(outcomeCodec)(syncExecuted.outcome);
					}

					// Slow path: effectful/async decide or transition with bounded Optimistic Concurrency Control (OCC).
					const runtime = runtimeRef?.value;
					let baseRecord = asyncBase ?? decodeRecordSafe(valueHandle.value.value);
					for (let attempt = 0; attempt < MAX_OCC_ATTEMPTS; attempt += 1) {
						const executed = await runWithOptionalRuntime(
							ctx,
							runtime,
							executeDomainCommand(domainThing, baseRecord, thing, cmdTag, args, callInfo),
						);
						if (executed.outcome._tag === "Rejected" || executed.committedEvents.length === 0) {
							return Schema.encodeUnknownSync(outcomeCodec)(executed.outcome);
						}

						let committed = false;
						let nextBase: DomainStoredRecord | undefined;
						await valueHandle.update((latestRaw: JsonValue): JsonValue => {
							const latest = decodeRecordSafe(latestRaw);
							if (latest.version !== baseRecord.version) {
								nextBase = latest;
								return latestRaw;
							}
							committed = true;
							return encodeRecord(executed.nextRecord) as JsonValue;
						}, ctx);

						if (committed) {
							return Schema.encodeUnknownSync(outcomeCodec)(executed.outcome);
						}
						baseRecord = nextBase ?? decodeRecordSafe(valueHandle.value.value);
					}

					throw invalid(
						"args",
						`Command "${cmdTag}" on "${domainThing.name}" conflicted after ${MAX_OCC_ATTEMPTS} retries.`,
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

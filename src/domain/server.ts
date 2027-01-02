// Server-side runner for optional `@alchemy.run/domain` things.
// Uses Pi Roam's native `thingServer` + `thingValue`:
// - Sync commands execute atomically inside `valueHandle.update` on Chord's
//   native `Documents.line` (zero semaphores!).
// - Effectful/async commands execute outside `tx` on a bounded OCC (`version`
//   CAS) retry loop with `ctx.abortSignal -> Fiber.interrupt`.

import {
	BACKGROUND_CONTEXT,
	ChordError,
	type Contract,
	type Ctx,
	type EpochMs,
	type FacetHost,
	type FacetSelf,
	type IdOf,
	invalid,
	isChordError,
	type JsonValue,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	reportWarning,
	type ThingId,
	type ThingKind,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { CurrentChordCtx, runChordEffect } from "../chord/bridge.ts";
import { type EffectRuntimeHandle, effectRuntime } from "../server/index.ts";
import {
	type DomainExecutionResult,
	executeDomainCommand,
	foldViewEvents,
	makeEventEnvelope,
	type SyncDomainExecutionResult,
	tryExecuteDomainCommandSync,
} from "./execute.ts";
import {
	CurrentThingCall,
	type DomainAggregateClass,
	type DomainEventsOf,
	type DomainThingCarrier,
	type DomainThingMeta,
	type DomainViewClass,
	type DomainViewsStateOf,
	type DomainWireOutcome,
	domainMetaOf,
	type StoredDomainSnapshot,
	type ThingCallInfo,
} from "./types.ts";

const MAX_OCC_ATTEMPTS = 8;

const OCC_CONFLICT = Symbol("eui.occ-conflict");

export interface ServeDomainThingOptions<
	Views extends Readonly<Record<string, DomainViewClass>> = Readonly<Record<string, DomainViewClass>>,
	Agg extends DomainAggregateClass = DomainAggregateClass,
	Input extends Schema.Top = Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>> = Readonly<Record<string, Schema.Top>>,
	Id extends ThingId = ThingId,
	R = never,
> {
	/** Optional Effect Layer hosted in one Chord `contribute(...)` object (only registered when provided). */
	readonly layer?: Layer.Layer<R, never, never> | undefined;
	/** Optional hook computing Pi Roam `ThingsList` row facts (`touchedAt` / `summary` / `attention`) from the current views. */
	readonly rowFacts?:
		| ((args: {
				readonly workspace: WorkspaceId;
				readonly thing: Id;
				readonly views: DomainViewsStateOf<Views>;
		  }) =>
				| {
						readonly touchedAt?: EpochMs | undefined;
						readonly summary?: Record<string, JsonValue> | null | undefined;
						readonly attention?: "none" | "working" | "needs-you" | "failed" | undefined;
				  }
				| undefined)
		| undefined;
	/** Optional hook notified after domain events commit (receives typed `emit(channel, payload)` for declared Chord push events). */
	readonly onCommittedEvents?:
		| ((args: {
				readonly workspace: WorkspaceId;
				readonly thing: Id;
				readonly events: ReadonlyArray<DomainEventsOf<Agg>>;
				readonly views: DomainViewsStateOf<Views>;
				readonly emit: <E extends keyof Events & string>(channel: E, payload: Events[E]["Type"]) => void;
		  }) => Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
	readonly onMaking?:
		| ((args: { readonly workspace: WorkspaceId; readonly thing: Id; readonly input: Input["Type"] }) =>
				Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
	readonly onMade?:
		| ((args: { readonly workspace: WorkspaceId; readonly thing: Id; readonly input: Input["Type"] }) =>
				Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
	readonly onDeleted?:
		| ((args: { readonly thing: Id }) =>
				Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
}

function buildInitialSnapshot<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
>(
	meta: DomainThingMeta<Agg, Views, Input, Events, IdField, Ticks, Name>,
	thingId: ThingId,
	input: Input["Type"],
): StoredDomainSnapshot {
	const { aggregate, views, initialEvents, storeVersion } = meta;
	const events = initialEvents !== undefined ? initialEvents(thingId, input) : [];
	const nowUtc = Date.now();
	let state = aggregate.definition.initial;
	for (let i = 0; i < events.length; i += 1) {
		const ev = events[i]!;
		const evolve = aggregate.definition.evolve[ev._tag] as
			| ((s: unknown, e: unknown, env: unknown) => unknown)
			| undefined;
		if (evolve !== undefined) {
			state = evolve(state, ev, makeEventEnvelope(aggregate, thingId, i + 1, nowUtc));
		}
	}
	const viewValues: Record<string, JsonValue> = {};
	for (const [key, viewCls] of Object.entries(views)) {
		viewValues[key] = foldViewEvents(aggregate, viewCls, viewCls.definition.initial, events, thingId, 0, nowUtc) as JsonValue;
	}
	return {
		storeVersion,
		version: events.length,
		state: state as JsonValue,
		views: viewValues,
	};
}

function toCallInfo(workspace: WorkspaceId, thing: ThingId, ctx: Ctx<PiRoamPrincipal>, nowUtc: number): ThingCallInfo {
	const p = ctx.principal;
	return {
		workspace,
		thing,
		callerKind: p?.kind ?? "server",
		...(p?.kind === "person" ? { person: p.person } : {}),
		nowUtc,
	};
}

async function runOptionalHook<R>(
	ctx: Ctx<PiRoamPrincipal>,
	result: Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>,
	runtime?: EffectRuntimeHandle<R>,
): Promise<void> {
	if (result === undefined) return;
	if (Effect.isEffect(result)) {
		if (runtime !== undefined) {
			await runtime.run(ctx, result as Effect.Effect<void, unknown, R | CurrentChordCtx>);
		} else {
			await runChordEffect(ctx, result as Effect.Effect<void, unknown, CurrentChordCtx>);
		}
		return;
	}
	await result;
}

/**
 * Serves a `DomainThing` on Pi Roam's `thingServer`, persisting `{ version, state, views }`
 * in `thingValue` with a sync fast path on `Documents.line` and bounded OCC retries for
 * Effectful commands. Preserves full `Views`, `Events`, `Input`, and `Id` types on all hooks
 * and requires `options.layer` at compile time whenever hooks require Effect services `R`.
 */
export function serveDomainThing<
	C extends Contract,
	I,
	F,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: ThingKind<C, I, F> & DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>,
	options?: ServeDomainThingOptions<Views, Agg, Input, Events, IdOf<ThingKind<C, I, F>>, never>,
): void;
export function serveDomainThing<
	C extends Contract,
	I,
	F,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
	R,
>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: ThingKind<C, I, F> & DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>,
	options: ServeDomainThingOptions<Views, Agg, Input, Events, IdOf<ThingKind<C, I, F>>, R> & {
		readonly layer: Layer.Layer<R, never, never>;
	},
): void;
export function serveDomainThing<
	C extends Contract,
	I,
	F,
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
	R = never,
>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: ThingKind<C, I, F> & DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>,
	optionsArg?:
		| ServeDomainThingOptions<Views, Agg, Input, Events, IdOf<ThingKind<C, I, F>>, never>
		| (ServeDomainThingOptions<Views, Agg, Input, Events, IdOf<ThingKind<C, I, F>>, R> & {
				readonly layer: Layer.Layer<R, never, never>;
		  }),
): void {
	const options = optionsArg as
		| ServeDomainThingOptions<Views, Agg, Input, Events, IdOf<ThingKind<C, I, F>>, R>
		| undefined;
	const meta = domainMetaOf(domainThing);
	const { aggregate, idField, views, commandMeta, storeValue, events: declaredEvents } = meta;
	const runtime =
		options?.layer !== undefined
			? effectRuntime<R>(host, `${domainThing.name}.runtime`, options.layer)
			: undefined;

	// `implement` runs per `(thing, caller)`, so cross-caller push events fan out
	// through a facet-level registry cleaned up in each caller attempt's `self.open/close`.
	const eventFanout = new Map<ThingId, Set<(channel: string, payload: unknown) => void>>();
	const pendingInitialViews = new Map<ThingId, Record<string, JsonValue>>();
	const broadcastDomainEvent = (thing: ThingId, channel: string, payload: unknown) => {
		const targets = eventFanout.get(thing);
		if (targets === undefined) return;
		for (const emit of targets) emit(channel, payload);
	};

	const publishRowFacts = async (
		workspace: WorkspaceId,
		thing: IdOf<ThingKind<C, I, F>>,
		viewValues: Readonly<Record<string, unknown>>,
		ctx: Ctx<PiRoamPrincipal>,
	) => {
		if (options?.rowFacts === undefined) return;
		try {
			const facts = options.rowFacts({
				workspace,
				thing,
				views: viewValues as DomainViewsStateOf<Views>,
			});
			if (facts === undefined) return;
			const thingsRef = await ctx.get(Things, {});
			await setRowFacts(thingsRef, domainThing, { row: thing, ...facts }, ctx);
		} catch (err) {
			if (ctx.abortSignal?.aborted !== true) {
				reportError(`${domainThing.name}: setRowFacts failed`, err, ctx);
			}
		}
	};

	thingServer(host, domainThing, {
		values: [storeValue as never],

		making: async ({ workspace, thing, input }, ctx) => {
			if (options?.onMaking !== undefined) {
				await runOptionalHook(
					ctx,
					options.onMaking({ workspace, thing, input: input as Input["Type"] }),
					runtime,
				);
			}
			const initial = buildInitialSnapshot(meta, thing, input as Input["Type"]);
			await storeValue.start(thing, initial, ctx);
			if (options?.rowFacts !== undefined) {
				pendingInitialViews.set(thing, initial.views);
			}
		},

		made: async ({ workspace, thing, input }, ctx) => {
			if (options?.onMade !== undefined) {
				await runOptionalHook(
					ctx,
					options.onMade({ workspace, thing, input: input as Input["Type"] }),
					runtime,
				);
			}
			if (options?.rowFacts !== undefined) {
				const initialViews =
					pendingInitialViews.get(thing) ?? buildInitialSnapshot(meta, thing, input as Input["Type"]).views;
				pendingInitialViews.delete(thing);
				await publishRowFacts(workspace, thing, initialViews, ctx);
			}
		},

		deleted: async (thing, ctx) => {
			pendingInitialViews.delete(thing);
			if (options?.onDeleted !== undefined) {
				await runOptionalHook(ctx, options.onDeleted({ thing }), runtime);
			}
		},

		implement: ({ thing, workspace, self }) => {
			const valueAt = storeValue.at(self, thing);
			const readSnap = (): StoredDomainSnapshot => valueAt.value.value;

			const eventChannels = new Map<string, { emit(payload: unknown): void }>();
			for (const evKey of Object.keys(declaredEvents)) {
				eventChannels.set(evKey, self.events());
			}
			const emitLocal = (channel: string, payload: unknown) => {
				eventChannels.get(channel)?.emit(payload);
			};
			if (eventChannels.size > 0) {
				self.open(
					async () => {
						let set = eventFanout.get(thing);
						if (set === undefined) {
							set = new Set();
							eventFanout.set(thing, set);
						}
						set.add(emitLocal);
						return true;
					},
					() => {
						const set = eventFanout.get(thing);
						if (set !== undefined) {
							set.delete(emitLocal);
							if (set.size === 0) eventFanout.delete(thing);
						}
					},
				);
			}
			const emitChannel = (channel: string, payload: unknown) => {
				if (!eventChannels.has(channel)) {
					reportWarning(
						`${domainThing.name}: emit("${channel}") ignored — event channel is not declared`,
						BACKGROUND_CONTEXT,
					);
					return;
				}
				broadcastDomainEvent(thing, channel, payload);
			};

			const impl: Record<string, unknown> = {};

			// 1. State members: each view derives directly from `valueAt.value`.
			for (const viewKey of Object.keys(views)) {
				impl[viewKey] = () =>
					self.derive([valueAt.value], ([snap]) => snap.views[viewKey] ?? null);
			}

			// 2. Event members: declared Chord push channels.
			for (const [evKey, source] of eventChannels.entries()) {
				impl[evKey] = () => source;
			}

			// 3. Method members: direct async handlers (sync fast path inside `valueAt.update`, async OCC slow path outside `tx`).
			for (const meta of commandMeta.values()) {
				impl[meta.methodName] = async (rawArgs: Record<string, unknown>, ctx: Ctx<PiRoamPrincipal>) => {
					const nowUtc = Date.now();
					const cmdInput = { ...(rawArgs ?? {}), [idField]: thing };
					let cmdInstance: unknown;
					try {
						cmdInstance = new meta.cls(cmdInput);
					} catch (err) {
						if (isChordError(err) || err instanceof PluginError) throw err;
						throw invalid(
							"args",
							`Invalid arguments for "${meta.cls.tag}": ${err instanceof Error ? err.message : String(err)}`,
						);
					}
					// Fast path: pure sync command directly inside `valueAt.update` (Documents.line!).
					let syncAttempt: SyncDomainExecutionResult = { _tag: "NeedsAsync" };
					await valueAt.update((current) => {
						const syncResult = tryExecuteDomainCommandSync(
							aggregate,
							views,
							current,
							meta.cls,
							cmdInstance,
							thing,
							nowUtc,
						);
						syncAttempt = syncResult;
						if (syncResult._tag !== "Accepted") return current;
						return {
							storeVersion: current.storeVersion,
							version: syncResult.version,
							state: syncResult.state as JsonValue,
							views: syncResult.views as { [key: string]: JsonValue },
						};
					}, ctx);

					// Slow path: Effectful/async command on bounded OCC retry loop.
					const settledSync = syncAttempt as SyncDomainExecutionResult;
					let outcome: DomainExecutionResult | undefined =
						settledSync._tag === "NeedsAsync" ? undefined : settledSync;
					if (settledSync._tag === "NeedsAsync") {
						const callInfo = toCallInfo(workspace, thing, ctx, nowUtc);
						for (let attempt = 0; attempt < MAX_OCC_ATTEMPTS; attempt += 1) {
							const base = readSnap();
							const effect = executeDomainCommand<R | CurrentThingCall | CurrentChordCtx>(
								aggregate,
								views,
								base,
								meta.cls,
								cmdInstance,
								thing,
								nowUtc,
							).pipe(Effect.provideService(CurrentThingCall, callInfo));

							const result =
								runtime !== undefined
									? await runtime.run(
											ctx,
											effect as Effect.Effect<DomainExecutionResult, Error, R | CurrentChordCtx>,
										)
									: await runChordEffect(
											ctx,
											effect as Effect.Effect<DomainExecutionResult, Error, CurrentChordCtx>,
										);
							if (result._tag === "Rejected") {
								outcome = result;
								break;
							}
							try {
								await valueAt.update((cur) => {
									if (cur.version !== base.version) throw OCC_CONFLICT;
									return {
										storeVersion: cur.storeVersion,
										version: result.version,
										state: result.state as JsonValue,
										views: result.views as { [key: string]: JsonValue },
									};
								}, ctx);
								outcome = result;
								break;
							} catch (err) {
								if (err === OCC_CONFLICT) continue;
								throw err;
							}
						}
						if (outcome === undefined) {
							throw new ChordError({
								code: "unavailable",
								reason: "busy",
								message: `OCC conflict executing "${meta.cls.tag}" after ${MAX_OCC_ATTEMPTS} attempts`,
							});
						}
					}

					if (outcome === undefined) {
						throw invalid("params", `Command "${meta.cls.tag}" produced no outcome`);
					}

					if (outcome._tag === "Rejected") {
						const rejected: DomainWireOutcome = { _tag: "Rejected", rejection: outcome.rejection };
						return rejected;
					}

					// Auto-emit committed events whose `_tag` matches a declared Chord push event channel.
					for (const ev of outcome.events) {
						if (eventChannels.has(ev._tag)) emitChannel(ev._tag, ev);
					}
					if (options?.onCommittedEvents !== undefined) {
						try {
							await runOptionalHook(
								ctx,
								options.onCommittedEvents({
									workspace,
									thing,
									events: outcome.events as ReadonlyArray<DomainEventsOf<Agg>>,
									views: outcome.views as DomainViewsStateOf<Views>,
									emit: emitChannel as <E extends keyof Events & string>(
										channel: E,
										payload: Events[E]["Type"],
									) => void,
								}),
								runtime,
							);
						} catch (err) {
							// Isolate post-commit hook failures: state is already persisted in SQLite,
							// so rejecting here would mislead callers into retrying a committed write.
							if (ctx.abortSignal?.aborted !== true) {
								reportError(`${domainThing.name}: onCommittedEvents failed`, err, ctx);
							}
						}
					}
					if (options?.rowFacts !== undefined) {
						await publishRowFacts(workspace, thing, outcome.views, ctx);
					}

					const accepted: DomainWireOutcome = {
						_tag: "Accepted",
						version: outcome.version,
						reply: outcome.reply ?? null,
					};
					return accepted;
				};
			}

			return impl as any;
		},
	});
}

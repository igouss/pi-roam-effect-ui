// Server-side runner for optional `@alchemy.run/domain` things.
// Uses Pi Roam's native `thingServer` + `thingValue`:
// - Sync commands execute atomically inside `valueHandle.update` on Chord's
//   native `Documents.line` (zero semaphores!).
// - Effectful/async commands execute outside `tx` on a bounded OCC (`version`
//   CAS) retry loop with `ctx.abortSignal -> Fiber.interrupt`.

import {
	BACKGROUND_CONTEXT,
	ChordError,
	type Ctx,
	type FacetHost,
	type FacetSelf,
	invalid,
	isChordError,
	type JsonValue,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	reportWarning,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import { CurrentChordCtx, runChordEffect } from "../chord/bridge.ts";
import { type EffectRuntimeHandle, effectRuntime } from "../server/index.ts";
import {
	type DomainExecutionResult,
	type DomainStoreSnapshot,
	executeDomainCommand,
	foldViewEvents,
	tryExecuteDomainCommandSync,
} from "./execute.ts";
import {
	CurrentThingCall,
	type DomainThing,
	type DomainWireOutcome,
	type ThingCallInfo,
} from "./types.ts";

const MAX_OCC_ATTEMPTS = 8;

const OCC_CONFLICT = Symbol("eui.occ-conflict");

export interface ServeDomainThingOptions<R = never> {
	/** Optional Effect Layer hosted in one Chord `contribute(...)` object (only registered when provided). */
	readonly layer?: Layer.Layer<R, never, never> | undefined;
	/** Optional hook computing Pi Roam `ThingsList` row facts (`summary` / `attention`) from the current views. */
	readonly rowFacts?:
		| ((args: {
				readonly workspace: WorkspaceId;
				readonly thing: ThingId;
				readonly views: Readonly<Record<string, unknown>>;
		  }) => { readonly summary?: Record<string, JsonValue> | null; readonly attention?: "none" | "working" | "needs-you" | "failed" } | undefined)
		| undefined;
	/** Optional hook notified after domain events commit (receives `emit(channel, payload)` for declared Chord push events). */
	readonly onCommittedEvents?:
		| ((args: {
				readonly workspace: WorkspaceId;
				readonly thing: ThingId;
				readonly events: ReadonlyArray<{ readonly _tag: string }>;
				readonly views: Readonly<Record<string, unknown>>;
				readonly emit: (channel: string, payload: unknown) => void;
		  }) => Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
	readonly onMaking?:
		| ((args: { readonly workspace: WorkspaceId; readonly thing: ThingId; readonly input: unknown }) =>
				Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
	readonly onMade?:
		| ((args: { readonly workspace: WorkspaceId; readonly thing: ThingId; readonly input: unknown }) =>
				Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
	readonly onDeleted?:
		| ((args: { readonly thing: ThingId }) =>
				Effect.Effect<void, unknown, R | CurrentChordCtx> | void | Promise<void>)
		| undefined;
}

function buildInitialSnapshot(dt: DomainThing, thingId: ThingId, input: unknown): DomainStoreSnapshot {
	const { aggregate, views, initialEvents, storeVersion } = dt.domain;
	const events = initialEvents !== undefined ? initialEvents(thingId, input) : [];
	let state = aggregate.definition.initial;
	for (const ev of events) {
		const evolve = aggregate.definition.evolve[ev._tag];
		if (evolve !== undefined) state = evolve(state, ev);
	}
	const nowUtc = Date.now();
	const viewValues: Record<string, unknown> = {};
	for (const [key, viewCls] of Object.entries(views)) {
		viewValues[key] = foldViewEvents(aggregate, viewCls, viewCls.definition.initial, events, thingId, 0, nowUtc);
	}
	return {
		storeVersion,
		version: events.length,
		state,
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
		await runChordEffect(ctx, result as Effect.Effect<void, unknown, R | CurrentChordCtx>, runtime?.get());
		return;
	}
	await result;
}

/**
 * Serves a `DomainThing` on Pi Roam's `thingServer`, persisting `{ version, state, views }`
 * in `thingValue` with a sync fast path on `Documents.line` and bounded OCC retries for
 * Effectful commands.
 */
export function serveDomainThing<R = never>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: DomainThing,
	options?: ServeDomainThingOptions<R>,
): void {
	const { aggregate, idField, views, commandMeta, storeValue, events: declaredEvents } = domainThing.domain;
	const runtime =
		options?.layer !== undefined
			? effectRuntime<R>(host, `${domainThing.name}.runtime`, options.layer)
			: undefined;

	// `implement` runs per `(thing, caller)`, so cross-caller push events fan out
	// through a facet-level registry cleaned up in each caller attempt's `self.open/close`.
	const eventFanout = new Map<ThingId, Set<(channel: string, payload: unknown) => void>>();
	const broadcastDomainEvent = (thing: ThingId, channel: string, payload: unknown) => {
		const targets = eventFanout.get(thing);
		if (targets === undefined) return;
		for (const emit of targets) emit(channel, payload);
	};

	const publishRowFacts = async (
		workspace: WorkspaceId,
		thing: ThingId,
		viewValues: Readonly<Record<string, unknown>>,
		ctx: Ctx<PiRoamPrincipal>,
	) => {
		if (options?.rowFacts === undefined) return;
		try {
			const facts = options.rowFacts({ workspace, thing, views: viewValues });
			if (facts === undefined) return;
			const thingsRef = await ctx.get(Things, {});
			await setRowFacts(thingsRef, domainThing, { row: thing, ...facts } as any, ctx);
		} catch (err) {
			if (ctx.abortSignal?.aborted !== true) {
				reportError(`${domainThing.name}: setRowFacts failed`, err, ctx);
			}
		}
	};

	thingServer(host, domainThing, {
		values: [storeValue as any],

		making: async ({ workspace, thing, input }, ctx) => {
			if (options?.onMaking !== undefined) {
				await runOptionalHook(ctx, options.onMaking({ workspace, thing, input }), runtime);
			}
			const initial = buildInitialSnapshot(domainThing, thing, input);
			await storeValue.start(thing, initial as unknown as JsonValue, ctx);
		},

		made: async ({ workspace, thing, input }, ctx) => {
			if (options?.onMade !== undefined) {
				await runOptionalHook(ctx, options.onMade({ workspace, thing, input }), runtime);
			}
			if (options?.rowFacts !== undefined) {
				const initial = buildInitialSnapshot(domainThing, thing, input);
				await publishRowFacts(workspace, thing, initial.views, ctx);
			}
		},

		deleted: async (thing, ctx) => {
			if (options?.onDeleted !== undefined) {
				await runOptionalHook(ctx, options.onDeleted({ thing }), runtime);
			}
		},

		implement: ({ thing, workspace, self }) => {
			const valueAt = storeValue.at(self, thing);
			const readSnap = (): DomainStoreSnapshot => valueAt.value.value as unknown as DomainStoreSnapshot;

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
					self.derive([valueAt.value], ([snap]) => (snap as unknown as DomainStoreSnapshot).views[viewKey] as JsonValue);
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
					let outcome: DomainExecutionResult | undefined;

					// Fast path: pure sync command directly inside `valueAt.update` (Documents.line!).
					let needsAsync = false;
					await valueAt.update((rawCurrent: JsonValue) => {
						const current = rawCurrent as unknown as DomainStoreSnapshot;
						const syncResult = tryExecuteDomainCommandSync(
							aggregate,
							views,
							current,
							meta.cls,
							cmdInstance,
							thing,
							nowUtc,
						);
						if (syncResult === undefined) {
							needsAsync = true;
							return rawCurrent;
						}
						outcome = syncResult;
						if (syncResult._tag === "Rejected") return rawCurrent;
						return {
							storeVersion: current.storeVersion,
							version: syncResult.version,
							state: syncResult.state,
							views: syncResult.views,
						} as unknown as JsonValue;
					}, ctx);

					// Slow path: Effectful/async command on bounded OCC retry loop.
					if (needsAsync) {
						const callInfo = toCallInfo(workspace, thing, ctx, nowUtc);
						let committed = false;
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

							const result = await runChordEffect(
								ctx,
								effect as Effect.Effect<DomainExecutionResult, Error, R | CurrentChordCtx>,
								runtime?.get(),
							);
							if (result._tag === "Rejected") {
								outcome = result;
								committed = true;
								break;
							}
							try {
								await valueAt.update((rawCurrent: JsonValue) => {
									const cur = rawCurrent as unknown as DomainStoreSnapshot;
									if (cur.version !== base.version) throw OCC_CONFLICT;
									return {
										storeVersion: cur.storeVersion,
										version: result.version,
										state: result.state,
										views: result.views,
									} as unknown as JsonValue;
								}, ctx);
								outcome = result;
								committed = true;
								break;
							} catch (err) {
								if (err === OCC_CONFLICT) continue;
								throw err;
							}
						}
						if (!committed) {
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
									events: outcome.events,
									views: outcome.views,
									emit: emitChannel,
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

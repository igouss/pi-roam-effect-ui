// Server-side Effect runtime bridge for Pi Roam `thingServer` plugins.
// - `runChordEffect`: runs an Effect on a `ManagedRuntime` and wires `ctx.abortSignal` -> `Fiber.interrupt`.
// - `serveDomainThing`: persists `@alchemy.run/domain` state & views in `thingValue`,
//   executes pure/sync commands atomically on Chord's native `Documents.line` inside
//   `valueHandle.update(...)` (zero semaphores, zero extra local objects), and handles
//   effectful/async commands via bounded Optimistic Concurrency Control (OCC).

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	type FacetSelf,
	invalid,
	type JsonValue,
	type PiRoamPrincipal,
	reportError,
	type Self,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	OneThing,
	serveMarks,
	serveRequestTypes,
	serveSelections,
	setRowFacts,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import {
	DomainInvariantViolation,
	type ExecutedDomainCommand,
	executeDomainCommand,
	foldDomainEvents,
	tryExecuteDomainCommandSync,
} from "../domain/execute.ts";
import {
	type AnyDomainThing,
	CurrentThingCall,
	camelCaseTag,
	type DomainCommandSpec,
	type DomainEventMemberOf,
	type DomainEventOf,
	type DomainEventPayloadOf,
	type DomainInputOf,
	type DomainStoredRecord,
	DomainTexts,
	DomainTextsMiddleware,
	type DomainViewSpec,
	getCommandCodecs,
	getThingCodecs,
	type ThingCallInfo,
	ThingCallInfoSchema,
	ThingCallMiddleware,
} from "../domain/thing.ts";
import { type DomainEventEmitter, DomainEvents, serveDomainRuntime } from "./events.ts";
import {
	ChordSelf,
	CurrentChordCtx,
	makePiServerFromHost,
	makePiServerFromSelf,
	PiServer,
	runEffectWithAbortSignal,
} from "./follow.ts";
import {
	attachDomainTextsInImplement,
	createRowFactsPublisher,
	type DomainRowFacts,
	type DomainRowFactsHook,
	seedDomainTextsOnMaking,
	setupDomainTextServers,
} from "./texts.ts";

export { type DomainEventEmitter, DomainEvents } from "./events.ts";
export {
	atomToFollowAttach,
	ChordSelf,
	ChordSelfLayer,
	CurrentChordCtx,
	CurrentChordCtxLayer,
	getOneThingEffect,
	makeAtomFollowAttach,
	makePiServerFromHost,
	makePiServerFromSelf,
	PiServer,
	PiServerFromFacetHostLayer,
	PiServerFromHostLayer,
	PiServerFromSelfLayer,
	PiServerLayer,
	PiServerLive,
	PiServerMiddleware,
	type PiServerService,
	raiseServerRequestEffect,
	resolveAmbientChordCtx,
	runChordTx,
	runEffectWithAbortSignal,
	streamToFollowAttach,
} from "./follow.ts";
export {
	type ChordJobContextService,
	CurrentChordJob,
	type EffectJobHandle,
	type ImplementChordJobOptions,
	implementChordJob,
	makeChordJob,
} from "./jobs.ts";
export {
	CurrentThingCall,
	type DomainRowFacts,
	type DomainRowFactsHook,
	DomainTexts,
	DomainTextsMiddleware,
	OneThing,
	serveMarks,
	serveRequestTypes,
	serveSelections,
	setRowFacts,
	type ThingCallInfo,
	ThingCallInfoSchema,
	ThingCallMiddleware,
};

const MAX_OCC_ATTEMPTS = 8;

/**
 * Runs an Effect on `runtime` bound to a Chord call context (`ctx`), automatically
 * providing `CurrentChordCtx` and interrupting the forked fiber when `ctx.abortSignal` aborts.
 */
export async function runChordEffect<A, E, R>(
	ctx: Ctx<PiRoamPrincipal>,
	runtime: ManagedRuntime.ManagedRuntime<Exclude<R, CurrentChordCtx>, never>,
	effect: Effect.Effect<A, E, R>,
): Promise<A> {
	return await runEffectWithAbortSignal(
		Effect.provideService(effect, CurrentChordCtx, ctx) as Effect.Effect<A, E, Exclude<R, CurrentChordCtx>>,
		{ signal: ctx.abortSignal, runtime },
	);
}

export type ServerHookResult<R = never> =
	| void
	| Promise<void>
	| Effect.Effect<void, unknown, R | PiServer | CurrentChordCtx | DomainEvents>;

export interface ServeDomainThingOptions<DT extends AnyDomainThing = AnyDomainThing, R = never> {
	readonly layer?: Layer.Layer<R, never, never> | undefined;
	readonly accepts?: Record<number, unknown> | undefined;
	readonly rowFacts?: DomainRowFactsHook<DT> | undefined;
	readonly onMaking?:
		| ((thing: ThingId, input: DomainInputOf<DT>, ctx: Ctx<PiRoamPrincipal>) => ServerHookResult<R>)
		| undefined;
	readonly onMade?:
		| ((thing: ThingId, input: DomainInputOf<DT>, ctx: Ctx<PiRoamPrincipal>) => ServerHookResult<R>)
		| undefined;
	readonly onDeleted?: ((thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => ServerHookResult<R>) | undefined;
	readonly onCommittedEvents?:
		| ((args: {
				readonly thing: ThingId;
				readonly version: number;
				readonly events: ReadonlyArray<DomainEventOf<DT>>;
				readonly emit: DomainEventEmitter<DT>["emit"];
				readonly emitEffect: DomainEventEmitter<DT>["emitEffect"];
		  }) => ServerHookResult<R>)
		| undefined;
	readonly extraEvents?:
		| ((args: { readonly thing: ThingId; readonly self: FacetSelf }) => Readonly<Record<string, unknown>>)
		| undefined;
}

/**
 * Serves an `@alchemy.run/domain` `DomainThing` on Pi Roam's `thingServer` with:
 * - durable `thingValue` storage (`domain-store`) with `storeVersion` / `migrateStore`
 * - strict decode checks refusing to overwrite corrupt stored records on write
 * - atomic pure command execution directly inside `valueHandle.update` on Chord's `Documents.line`
 * - single-fiber bounded OCC retry for effectful/async `decide` and `transitions` handlers
 * - automatic committed domain event emission onto declared Chord `events` members
 * - optional `ManagedRuntime` hosted in a single `contribute(...)` object ONLY when `options.layer` is provided
 * - automatic `initialEvents` seeding in `made` and Effect-friendly lifecycle hooks
 * - typed `Accepted | Rejected` command results & live view `Watchable`s
 */
export function serveDomainThing<DT extends AnyDomainThing, R = never>(
	host: FacetHost<PiRoamPrincipal>,
	_self: FacetSelf,
	domainThing: DT,
	options?: ServeDomainThingOptions<DT, R>,
): void {
	const { encodeRecord, decodeRecord, decodeInput } = getThingCodecs(domainThing);
	const reportedCorrupt = new Set<ThingId>();
	const eventEncoders = new Map<string, (value: unknown) => unknown>();
	for (const [eventName, spec] of Object.entries(domainThing.events)) {
		eventEncoders.set(eventName, Schema.encodeUnknownSync(spec.schema as unknown as Schema.Codec<unknown, unknown>));
	}

	const decodeRecordStrict = (raw: unknown, thing: ThingId): DomainStoredRecord => {
		try {
			return decodeRecord(raw);
		} catch (error) {
			reportError(`${domainThing.plugin.name}: corrupt domain-store for ${domainThing.name} (${thing})`, error);
			throw invalid(
				"args",
				`Stored state for "${domainThing.name}" failed schema decoding; refusing to overwrite durable record.`,
			);
		}
	};

	const decodeRecordForView = (raw: unknown, thing: ThingId): DomainStoredRecord | undefined => {
		try {
			return decodeRecord(raw);
		} catch (error) {
			if (!reportedCorrupt.has(thing)) {
				reportedCorrupt.add(thing);
				reportError(`${domainThing.plugin.name}: corrupt domain-store for ${domainThing.name} (${thing})`, error);
			}
			return undefined;
		}
	};

	const reportInvariantAndThrow = (error: unknown, thing: ThingId): never => {
		if (error instanceof DomainInvariantViolation) {
			reportError(
				`${domainThing.plugin.name}: invariant "${error.invariant}" violated on ${error.aggregate} (${thing})`,
				error,
			);
			throw invalid("args", error.message);
		}
		throw error;
	};

	const emptyEncoded = encodeRecord(domainThing.makeEmptyRecord()) as JsonValue;
	const storeValue = domainThing.plugin.thingValue(domainThing.kind, "domain-store", {
		version: domainThing.storeVersion,
		schema: domainThing.wireStoredRecordSchema as never,
		empty: emptyEncoded,
		...(domainThing.migrateStore !== undefined ? { migrate: domainThing.migrateStore } : {}),
	});

	const runtimeSlot = serveDomainRuntime(host, domainThing, options?.layer);

	const runLifecycleHook = async (
		result: ServerHookResult<R>,
		ctx: Ctx<PiRoamPrincipal>,
		ambient?: {
			readonly piServer?: ReturnType<typeof makePiServerFromSelf> | undefined;
			readonly emitter?: DomainEventEmitter<AnyDomainThing> | undefined;
		},
	): Promise<void> => {
		if (result === undefined) return;
		if (Effect.isEffect(result)) {
			const noopEmitter: DomainEventEmitter<AnyDomainThing> = {
				emit: () => {},
				emitEffect: () => Effect.void,
			};
			const provided = result.pipe(
				Effect.provideService(PiServer, ambient?.piServer ?? makePiServerFromHost(ctx)),
				Effect.provideService(CurrentChordCtx, ctx),
				Effect.provideService(DomainEvents, ambient?.emitter ?? noopEmitter),
			) as Effect.Effect<void, unknown, R>;
			await runEffectWithAbortSignal(provided, { signal: ctx.abortSignal, runtime: runtimeSlot.getLive() });
			return;
		}
		await result;
	};

	const textServerEntries = setupDomainTextServers(domainThing);
	const publishRowFacts = createRowFactsPublisher(host, domainThing, options?.rowFacts);

	thingServer(host, domainThing.kind, {
		values: [storeValue],
		...(textServerEntries.length > 0 ? { texts: textServerEntries.map((entry) => entry.server) } : {}),
		...(options?.accepts !== undefined ? { accepts: options.accepts as never } : {}),
		...(textServerEntries.length > 0 || options?.onMaking !== undefined
			? {
					making: async (
						making: { readonly thing: ThingId; readonly input: unknown },
						ctx: Ctx<PiRoamPrincipal>,
					) => {
						const decodedInput = decodeInput(making.input) as DomainInputOf<DT>;
						await seedDomainTextsOnMaking(textServerEntries, decodedInput, making.thing, ctx);
						if (options?.onMaking !== undefined) {
							await runLifecycleHook(options.onMaking(making.thing, decodedInput, ctx), ctx);
						}
					},
				}
			: {}),
		made: async (made, ctx) => {
			const needsInput = domainThing.initialEvents !== undefined || options?.onMade !== undefined;
			const decodedInput = needsInput
				? (decodeInput(made.input) as DomainInputOf<DT>)
				: (made.input as DomainInputOf<DT>);
			if (domainThing.initialEvents !== undefined) {
				const initial = domainThing.initialEvents(made.thing, decodedInput);
				if (initial.length > 0) {
					const empty = domainThing.makeEmptyRecord();
					let seeded: DomainStoredRecord;
					try {
						seeded = await runEffectWithAbortSignal(
							foldDomainEvents(domainThing, empty, made.thing, initial, `seed-${made.thing}`),
							{ signal: ctx.abortSignal, runtime: runtimeSlot.getLive() },
						);
					} catch (error) {
						return reportInvariantAndThrow(error, made.thing);
					}
					await storeValue.start(made.thing, encodeRecord(seeded) as JsonValue, ctx);
					publishRowFacts?.(made.thing, seeded, initial, ctx);
				}
			}
			if (options?.onMade !== undefined) {
				await runLifecycleHook(options.onMade(made.thing, decodedInput, ctx), ctx);
			}
		},
		deleted: async (thing: ThingId, ctx: Ctx<PiRoamPrincipal>) => {
			reportedCorrupt.delete(thing);
			if (options?.onDeleted !== undefined) {
				await runLifecycleHook(options.onDeleted(thing, ctx), ctx);
			}
		},
		implement: ({ thing, workspace, caller, granted, self: thingSelf }) => {
			const valueHandle = storeValue.at(thingSelf, thing);
			const piServer = makePiServerFromSelf(thingSelf);
			const callInfo = {
				thing,
				workspace,
				caller,
				granted: [...granted],
			};

			const members: Record<string, unknown> = {};
			const attachedTexts = attachDomainTextsInImplement(domainThing, textServerEntries, thingSelf, thing, caller);
			Object.assign(members, attachedTexts.members);
			const eventChannels = new Map<string, ReturnType<typeof thingSelf.events>>();
			for (const eventName of Object.keys(domainThing.events)) {
				const channel = thingSelf.events();
				eventChannels.set(eventName, channel);
				members[eventName] = () => channel;
			}

			const emitToChannel = (eventMember: string, payload: unknown): void => {
				const channel = eventChannels.get(eventMember);
				if (channel === undefined) return;
				const encode = eventEncoders.get(eventMember);
				const encoded = encode !== undefined ? encode(payload) : payload;
				channel.emit(encoded as never);
			};

			const emitter: DomainEventEmitter<DT> = {
				emit: <K extends DomainEventMemberOf<DT>>(eventMember: K, payload: DomainEventPayloadOf<DT, K>) =>
					emitToChannel(eventMember, payload),
				emitEffect: <K extends DomainEventMemberOf<DT>>(eventMember: K, payload: DomainEventPayloadOf<DT, K>) =>
					Effect.sync(() => emitToChannel(eventMember, payload)),
			};

			const publishCommitted = (
				nextRecord: DomainStoredRecord,
				committedEvents: ReadonlyArray<unknown>,
				ctx?: Ctx<PiRoamPrincipal>,
			): void => {
				if (committedEvents.length === 0) return;
				for (const ev of committedEvents) {
					if (typeof ev !== "object" || ev === null || !("_tag" in ev)) continue;
					const tag = (ev as { readonly _tag?: unknown })._tag;
					if (typeof tag !== "string") continue;
					if (eventChannels.has(tag)) {
						emitToChannel(tag, ev);
					} else {
						const camel = camelCaseTag(tag);
						if (eventChannels.has(camel)) {
							emitToChannel(camel, ev);
						}
					}
				}
				publishRowFacts?.(thing, nextRecord, committedEvents, ctx);
				if (options?.onCommittedEvents !== undefined) {
					try {
						const hookRes = options.onCommittedEvents({
							thing,
							version: nextRecord.version,
							events: committedEvents as ReadonlyArray<DomainEventOf<DT>>,
							emit: emitter.emit,
							emitEffect: emitter.emitEffect,
						});
						if (hookRes !== undefined) {
							const hookCtx = ctx ?? (BACKGROUND_CONTEXT as unknown as Ctx<PiRoamPrincipal>);
							void runLifecycleHook(hookRes, hookCtx, {
								piServer,
								emitter: emitter as unknown as DomainEventEmitter<AnyDomainThing>,
							}).catch((error) => {
								reportError(
									`${domainThing.plugin.name}: onCommittedEvents failed for ${domainThing.name} (${thing})`,
									error,
								);
							});
						}
					} catch (error) {
						reportError(
							`${domainThing.plugin.name}: onCommittedEvents threw for ${domainThing.name} (${thing})`,
							error,
						);
					}
				}
			};

			for (const [viewKey, rawSpec] of Object.entries(domainThing.views)) {
				const viewSpec = rawSpec as DomainViewSpec;
				const derived = thingSelf.derive([valueHandle.value as never], ([raw]) => {
					const rec = decodeRecordForView(raw, thing);
					return (
						rec !== undefined ? (rec.views[viewKey] ?? viewSpec.initialState) : viewSpec.initialState
					) as JsonValue;
				});
				members[viewKey] = () => derived;
			}

			for (const [cmdTag, rawCmdSpec] of Object.entries(domainThing.commands)) {
				const cmdSpec = rawCmdSpec as DomainCommandSpec;
				const { encodeOutcome } = getCommandCodecs(cmdSpec);
				members[cmdSpec.methodName] = async (args: unknown, ctx: Ctx<PiRoamPrincipal>) => {
					// Fast path: run pure/synchronous decide + fold + invariants + transitions atomically on Documents.line.
					let syncExecuted: ExecutedDomainCommand | undefined;
					let asyncBase: DomainStoredRecord | undefined;

					try {
						await valueHandle.update((rawCurrent: JsonValue): JsonValue => {
							const current = decodeRecordStrict(rawCurrent, thing);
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
					} catch (error) {
						return reportInvariantAndThrow(error, thing);
					}

					if (syncExecuted !== undefined) {
						if (syncExecuted.outcome._tag === "Accepted" && syncExecuted.committedEvents.length > 0) {
							publishCommitted(syncExecuted.nextRecord, syncExecuted.committedEvents, ctx);
						}
						return encodeOutcome(syncExecuted.outcome);
					}

					// Slow path: single-fiber bounded Optimistic Concurrency Control (OCC) loop.
					const runtime = runtimeSlot.getFromSelf(thingSelf);
					const occProgram = Effect.gen(function* () {
						let baseRecord = asyncBase ?? decodeRecordStrict(valueHandle.value.value, thing);
						for (let attempt = 0; attempt < MAX_OCC_ATTEMPTS; attempt += 1) {
							const executed = yield* executeDomainCommand(
								domainThing,
								baseRecord,
								thing,
								cmdTag,
								args,
								callInfo,
								{
									texts: attachedTexts.makeService?.(ctx),
								},
							);
							if (executed.outcome._tag === "Rejected" || executed.committedEvents.length === 0) {
								return encodeOutcome(executed.outcome);
							}

							let committed = false;
							let nextBase: DomainStoredRecord | undefined;
							yield* Effect.tryPromise({
								try: async () => {
									await valueHandle.update((latestRaw: JsonValue): JsonValue => {
										const latest = decodeRecordStrict(latestRaw, thing);
										if (latest.version !== baseRecord.version) {
											nextBase = latest;
											return latestRaw;
										}
										committed = true;
										return encodeRecord(executed.nextRecord) as JsonValue;
									}, ctx);
								},
								catch: (error) => error,
							});

							if (committed) {
								publishCommitted(executed.nextRecord, executed.committedEvents, ctx);
								return encodeOutcome(executed.outcome);
							}
							baseRecord = nextBase ?? decodeRecordStrict(valueHandle.value.value, thing);
						}

						return yield* Effect.fail(
							invalid(
								"args",
								`Command "${cmdTag}" on "${domainThing.name}" conflicted after ${MAX_OCC_ATTEMPTS} retries.`,
							),
						);
					}).pipe(
						Effect.provideService(ChordSelf, thingSelf as unknown as Self<PiRoamPrincipal>),
						Effect.provideService(PiServer, piServer),
						Effect.provideService(CurrentChordCtx, ctx),
						Effect.provideService(DomainEvents, emitter as unknown as DomainEventEmitter<AnyDomainThing>),
					);

					try {
						return await runEffectWithAbortSignal(occProgram, { signal: ctx.abortSignal, runtime });
					} catch (error) {
						return reportInvariantAndThrow(error, thing);
					}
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

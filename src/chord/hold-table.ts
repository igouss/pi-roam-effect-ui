// Explicit immutable `Ref` hold table and reference lease state machine for `PiChord`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	type ParamsOf,
	type Reference,
	type RefState,
	reportError,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import { type ChordCommandError, ChordUnavailableError, classifyChordError } from "../errors.ts";
import { getState, makeState, modifyState, updateState } from "../state.ts";
import { createFollowProbe } from "./follow-probe.ts";
import {
	activeCountsOf,
	type ChordTableState,
	combineLingerPolicy,
	contractAllowsLinger,
	contractNameOf,
	HELD_LINGER_CAP,
	HELD_LINGER_MS,
	type HoldEntry,
	type HoldingHost,
	type HoldRecordState,
	hasActiveLease,
	type LingerPolicy,
	namesNoFollowedMember,
	nextConnectionState,
	type PiChordOptions,
	type PiChordStats,
	paramsKey,
	type WatchOptions,
} from "./types.ts";

export interface ChordHoldTable {
	readonly acquireWatcher: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<string>,
		watchOptions?: WatchOptions,
	) => { readonly entry: HoldEntry; readonly give: () => void };
	readonly acquireCallKeep: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		lingerOption?: boolean,
	) => { readonly entry: HoldEntry; readonly give: () => void };
	readonly waitForLiveEffect: (entry: HoldEntry) => Effect.Effect<Reference<Contract>, ChordCommandError>;
	readonly retry: <C extends Contract>(Type: C, params: ParamsOf<C>) => void;
	readonly drainSync: () => void;
	readonly markReload: () => void;
	readonly stats: () => PiChordStats;
}

export function createChordHoldTable(host: HoldingHost, options?: PiChordOptions): ChordHoldTable {
	const lingerMs = options?.lingerMs ?? HELD_LINGER_MS;
	const cap = options?.cap ?? HELD_LINGER_CAP;
	const entries = new WeakMap<Contract, Map<string, HoldEntry>>();
	// Microtask-scoped refusal burst dedup matching Pi Roam `HeldStore.#refusals`:
	// avoids duplicate `host.hold(...)` throws & double `reportError` within one burst
	// without permanently caching negative results.
	const burstRefusals = new WeakMap<Contract, Map<string, unknown>>();
	const probe = createFollowProbe(host);
	const tableRef = makeState<ChordTableState>({
		reloadGeneration: options?.initialGeneration ?? 0,
		activeEntries: new Set(),
		lingeringOrder: [],
		capQueued: false,
	});

	function getCurrent(entry: HoldEntry): HoldEntry | undefined {
		return entries.get(entry.Type)?.get(entry.key);
	}

	function syncTableActive(entry: HoldEntry, isActive: boolean): void {
		updateState(tableRef, (table) => {
			const already = table.activeEntries.has(entry);
			if (isActive === already) return table;
			const activeEntries = new Set(table.activeEntries);
			if (isActive) {
				activeEntries.add(entry);
			} else {
				activeEntries.delete(entry);
			}
			return { ...table, activeEntries };
		});
	}

	function clearLinger(entry: HoldEntry): void {
		const timer = modifyState(
			entry.state,
			(record): readonly [ReturnType<typeof setTimeout> | undefined, HoldRecordState] => {
				if (record.lease._tag !== "Lingering") return [undefined, record];
				return [record.lease.timer, { ...record, lease: { _tag: "Idle" } }];
			},
		);
		if (timer !== undefined) {
			clearTimeout(timer);
		}
		updateState(tableRef, (table) => {
			if (!table.lingeringOrder.includes(entry)) return table;
			return { ...table, lingeringOrder: table.lingeringOrder.filter((item) => item !== entry) };
		});
	}

	function forgetEntry(entry: HoldEntry): void {
		entry.stop.abort();
		const { timer, followLease } = modifyState(
			entry.state,
			(
				record,
			): readonly [
				{
					readonly timer: ReturnType<typeof setTimeout> | undefined;
					readonly followLease: (() => void) | undefined;
				},
				HoldRecordState,
			] => [
				{
					timer: record.lease._tag === "Lingering" ? record.lease.timer : undefined,
					followLease: record.followLease,
				},
				{
					...record,
					lease: { _tag: "Idle" },
					connection: { _tag: "Ended" as const },
					followLease: undefined,
				},
			],
		);
		if (timer !== undefined) clearTimeout(timer);
		void followLease;

		updateState(tableRef, (table) => {
			const hasActive = table.activeEntries.has(entry);
			const hasLinger = table.lingeringOrder.includes(entry);
			if (!hasActive && !hasLinger) return table;
			const activeEntries = new Set(table.activeEntries);
			activeEntries.delete(entry);
			return {
				...table,
				activeEntries,
				lingeringOrder: hasLinger ? table.lingeringOrder.filter((item) => item !== entry) : table.lingeringOrder,
			};
		});

		const byKey = entries.get(entry.Type);
		if (byKey?.get(entry.key) !== entry) return;
		byKey.delete(entry.key);
		if (byKey.size === 0) {
			entries.delete(entry.Type);
		}
	}

	function releaseEntry(entry: HoldEntry): void {
		forgetEntry(entry);
		entry.ref.release();
	}

	function keepCap(): void {
		const evicted = modifyState(tableRef, (table): readonly [readonly HoldEntry[], ChordTableState] => {
			if (table.lingeringOrder.length <= cap) {
				return [[], { ...table, capQueued: false }];
			}
			const excess = table.lingeringOrder.length - cap;
			return [
				table.lingeringOrder.slice(0, excess),
				{
					...table,
					lingeringOrder: table.lingeringOrder.slice(excess),
					capQueued: false,
				},
			];
		});
		for (const oldest of evicted) {
			if (getCurrent(oldest) === oldest) {
				releaseEntry(oldest);
			}
		}
	}

	function canLinger(record: HoldRecordState, currentGeneration: number, entry: HoldEntry): boolean {
		return (
			record.lingerPolicy === "Allowed" &&
			lingerMs > 0 &&
			record.takenGeneration === currentGeneration &&
			record.connection._tag !== "Ended" &&
			entry.ref.state.value.kind !== "ended"
		);
	}

	function maybeIdle(entry: HoldEntry): void {
		const record = getState(entry.state);
		if (hasActiveLease(record)) {
			syncTableActive(entry, true);
			return;
		}
		syncTableActive(entry, false);

		if (entry.ref.state.value.kind === "ended" || getCurrent(entry) !== entry) {
			releaseEntry(entry);
			return;
		}

		const currentGeneration = getState(tableRef).reloadGeneration;
		if (!canLinger(record, currentGeneration, entry)) {
			queueMicrotask(() => {
				const latest = getState(entry.state);
				if (!hasActiveLease(latest) && latest.lease._tag !== "Lingering" && getCurrent(entry) === entry) {
					releaseEntry(entry);
				}
			});
			return;
		}

		if (record.lease._tag === "Lingering") return;

		const timer = setTimeout(() => {
			const latest = getState(entry.state);
			if (!hasActiveLease(latest) && getCurrent(entry) === entry) {
				releaseEntry(entry);
			}
		}, lingerMs);
		(timer as { readonly unref?: () => void }).unref?.();

		const installed = modifyState(entry.state, (latest): readonly [boolean, HoldRecordState] => {
			if (hasActiveLease(latest) || latest.lease._tag === "Lingering") {
				return [false, latest];
			}
			return [true, { ...latest, lease: { _tag: "Lingering", timer } }];
		});

		if (!installed) {
			clearTimeout(timer);
			return;
		}

		const shouldQueueCap = modifyState(tableRef, (table): readonly [boolean, ChordTableState] => {
			const lingeringOrder = table.lingeringOrder.includes(entry)
				? table.lingeringOrder
				: [...table.lingeringOrder, entry];
			const queueNow = lingeringOrder.length > cap && !table.capQueued;
			return [
				queueNow,
				{
					...table,
					lingeringOrder,
					capQueued: table.capQueued || queueNow,
				},
			];
		});
		if (shouldQueueCap) {
			queueMicrotask(keepCap);
		}
	}

	function updateConnectionState(entry: HoldEntry, refState: RefState): void {
		updateState(entry.state, (record) => ({
			...record,
			connection: nextConnectionState(record.connection, refState),
		}));
	}

	function handleEntryEnded(entry: HoldEntry): void {
		updateState(entry.state, (record) => ({
			...record,
			connection: { _tag: "Ended" as const },
		}));
		if (getCurrent(entry) !== entry) return;
		if (!hasActiveLease(getState(entry.state))) {
			releaseEntry(entry);
		} else {
			forgetEntry(entry);
		}
	}

	function watchEntryLifecycle(entry: HoldEntry): void {
		updateConnectionState(entry, entry.ref.state.value);
		if (entry.ref.state.value.kind === "ended") {
			handleEntryEnded(entry);
			return;
		}
		void entry.ref.state
			.watch(withAbortSignal(entry.stop.signal, BACKGROUND_CONTEXT))
			.then((handle) => {
				const initial = handle.value;
				updateConnectionState(entry, initial);
				if (initial.kind === "ended") {
					handleEntryEnded(entry);
					return;
				}
				void handle.closed.then(() => handleEntryEnded(entry));
				handle.start(async (call) => {
					if (call.kind !== "value") return;
					updateConnectionState(entry, call.value);
					if (call.value.kind === "ended") {
						handleEntryEnded(entry);
					}
				});
			})
			.catch(() => {
				// Aborted when entry was forgotten/released.
			});
	}

	function createEntry<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		key: string,
		candidates: ReadonlyArray<string>,
		lingerPolicy: LingerPolicy,
	): HoldEntry {
		const standing = burstRefusals.get(Type)?.get(key);
		if (standing !== undefined) {
			throw standing;
		}
		let probed: { readonly ref: Reference<C>; readonly followed: ReadonlySet<string> };
		try {
			probed = probe.holdWithFollowProbe(Type, params, candidates);
		} catch (error) {
			if (!namesNoFollowedMember(error)) {
				let byKey = burstRefusals.get(Type);
				if (byKey === undefined) {
					byKey = new Map();
					burstRefusals.set(Type, byKey);
				}
				byKey.set(key, error);
				reportError("igouss.effect-ui: a hold the host refused", error, BACKGROUND_CONTEXT);
				const refMap = byKey;
				queueMicrotask(() => {
					if (refMap.get(key) === error) {
						refMap.delete(key);
						if (refMap.size === 0) {
							burstRefusals.delete(Type);
						}
					}
				});
			}
			throw error;
		}
		const { ref, followed } = probed;
		const generation = getState(tableRef).reloadGeneration;
		const entry: HoldEntry = {
			Type,
			key,
			ref: ref as Reference<Contract>,
			stop: new AbortController(),
			state: makeState<HoldRecordState>({
				lease: { _tag: "Idle" },
				lingerPolicy,
				takenGeneration: generation,
				connection: { _tag: "Connecting" },
				followed,
				followLease: undefined,
			}),
		};
		let byKey = entries.get(Type);
		if (byKey === undefined) {
			byKey = new Map();
			entries.set(Type, byKey);
		}
		byKey.set(key, entry);
		watchEntryLifecycle(entry);
		return entry;
	}

	function acquireWatcher<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<string>,
		watchOptions?: WatchOptions,
	): { readonly entry: HoldEntry; readonly give: () => void } {
		const key = paramsKey(params);
		const lingerPolicy: LingerPolicy =
			(watchOptions?.linger ?? true) && contractAllowsLinger(Type) ? "Allowed" : "Immediate";
		const candidates = probe.filterCandidates(Type, read);

		let entry = entries.get(Type)?.get(key);
		if (entry !== undefined && entry.ref.state.value.kind === "ended") {
			forgetEntry(entry);
			entry = undefined;
		}

		if (entry === undefined) {
			entry = createEntry(Type, params, key, candidates, lingerPolicy);
			const followed = getState(entry.state).followed;
			const needsProbe = candidates.some((m) => !followed.has(m) && !probe.isKnownNonFollowable(Type, m));
			if (needsProbe && entry.ref.state.value.kind !== "ended") {
				try {
					probe.ensureFollowed(entry, candidates);
				} catch {
					// Probe errors unrelated to invalid/member are surfaced by watching state/member.
				}
			}
		} else {
			clearLinger(entry);
			const generation = getState(tableRef).reloadGeneration;
			updateState(entry.state, (record) => ({
				...record,
				takenGeneration: generation,
				lingerPolicy: combineLingerPolicy(record.lingerPolicy, lingerPolicy),
			}));
			if (entry.ref.state.value.kind !== "ended") {
				try {
					probe.ensureFollowed(entry, candidates);
				} catch {
					// Ignore non-fatal probe failures during join.
				}
			}
		}

		updateState(entry.state, (record) => {
			const { users, inFlightCalls } = activeCountsOf(record);
			return { ...record, lease: { _tag: "Active" as const, users: users + 1, inFlightCalls } };
		});
		syncTableActive(entry, true);

		const held = entry;
		const givenRef = makeState(false);
		return {
			entry: held,
			give: () => {
				const shouldGive = modifyState(givenRef, (done) => (done ? [false, true] : [true, true]));
				if (!shouldGive) return;
				updateState(held.state, (record) => {
					const { users, inFlightCalls } = activeCountsOf(record);
					const nextUsers = Math.max(0, users - 1);
					if (nextUsers + inFlightCalls === 0) {
						return { ...record, lease: { _tag: "Idle" as const } };
					}
					return { ...record, lease: { _tag: "Active" as const, users: nextUsers, inFlightCalls } };
				});
				maybeIdle(held);
			},
		};
	}

	function acquireCallKeep<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		lingerOption?: boolean,
	): { readonly entry: HoldEntry; readonly give: () => void } {
		const key = paramsKey(params);
		const lingerPolicy: LingerPolicy = (lingerOption ?? true) && contractAllowsLinger(Type) ? "Allowed" : "Immediate";

		let entry = entries.get(Type)?.get(key);
		if (entry !== undefined && entry.ref.state.value.kind === "ended") {
			forgetEntry(entry);
			entry = undefined;
		}

		if (entry === undefined) {
			entry = createEntry(Type, params, key, [], lingerPolicy);
		} else {
			// `keep` semantics: intentionally leave `takenGeneration` untouched!
			clearLinger(entry);
			updateState(entry.state, (record) => ({
				...record,
				lingerPolicy: combineLingerPolicy(record.lingerPolicy, lingerPolicy),
			}));
		}

		updateState(entry.state, (record) => {
			const { users, inFlightCalls } = activeCountsOf(record);
			return { ...record, lease: { _tag: "Active" as const, users, inFlightCalls: inFlightCalls + 1 } };
		});
		syncTableActive(entry, true);

		const held = entry;
		const givenRef = makeState(false);
		return {
			entry: held,
			give: () => {
				const shouldGive = modifyState(givenRef, (done) => (done ? [false, true] : [true, true]));
				if (!shouldGive) return;
				updateState(held.state, (record) => {
					const { users, inFlightCalls } = activeCountsOf(record);
					const nextCalls = Math.max(0, inFlightCalls - 1);
					if (users + nextCalls === 0) {
						return { ...record, lease: { _tag: "Idle" as const } };
					}
					return { ...record, lease: { _tag: "Active" as const, users, inFlightCalls: nextCalls } };
				});
				maybeIdle(held);
			},
		};
	}

	function waitForLiveEffect(entry: HoldEntry): Effect.Effect<Reference<Contract>, ChordCommandError> {
		const contract = contractNameOf(entry.Type);
		const check = (
			state: RefState,
		):
			| { readonly kind: "pending" }
			| { readonly kind: "live" }
			| { readonly kind: "error"; readonly error: ChordCommandError } => {
			if (state.kind === "live") {
				return { kind: "live" };
			}
			if (state.kind === "ended") {
				return {
					kind: "error",
					error: classifyChordError(state.error, { contract, forCommand: true }),
				};
			}
			if (state.kind === "failed" && (state.cause.kind === "denied" || state.cause.kind === "broken")) {
				return {
					kind: "error",
					error: classifyChordError(state.cause.error, { contract, forCommand: true }),
				};
			}
			return { kind: "pending" };
		};

		const immediate = check(entry.ref.state.value);
		if (immediate.kind === "live") return Effect.succeed(entry.ref);
		if (immediate.kind === "error") return Effect.fail(immediate.error);

		return Effect.callback<Reference<Contract>, ChordCommandError>((resume) => {
			const watcherAbort = new AbortController();
			const finish = (effect: Effect.Effect<Reference<Contract>, ChordCommandError>) => {
				watcherAbort.abort();
				resume(effect);
			};

			void entry.ref.state
				.watch(withAbortSignal(watcherAbort.signal, BACKGROUND_CONTEXT))
				.then((handle) => {
					if (watcherAbort.signal.aborted) {
						void handle.stop().catch(() => {});
						return;
					}
					const initial = check(handle.value);
					if (initial.kind === "live") {
						finish(Effect.succeed(entry.ref));
						return;
					}
					if (initial.kind === "error") {
						finish(Effect.fail(initial.error));
						return;
					}
					void handle.closed.then(() => {
						finish(
							Effect.fail(
								new ChordUnavailableError({
									contract,
									code: "released",
									message: "Reference ended before becoming live.",
								}),
							),
						);
					});
					handle.start(async (call) => {
						if (call.kind !== "value") return;
						const next = check(call.value);
						if (next.kind === "live") {
							finish(Effect.succeed(entry.ref));
						} else if (next.kind === "error") {
							finish(Effect.fail(next.error));
						}
					});
				})
				.catch((error) => {
					if (!watcherAbort.signal.aborted) {
						finish(Effect.fail(classifyChordError(error, { contract, forCommand: true })));
					}
				});

			return Effect.sync(() => {
				watcherAbort.abort();
			});
		});
	}

	function drainSync(): void {
		const toRelease = modifyState(tableRef, (table): readonly [readonly HoldEntry[], ChordTableState] => [
			table.lingeringOrder,
			{ ...table, lingeringOrder: [] },
		]);
		for (const entry of toRelease) {
			if (getState(entry.state).lease._tag === "Lingering") {
				releaseEntry(entry);
			}
		}
	}

	return {
		acquireWatcher,
		acquireCallKeep,
		waitForLiveEffect,
		retry: (Type, params) => {
			const entry = entries.get(Type)?.get(paramsKey(params));
			if (entry !== undefined && entry.ref.state.value.kind !== "ended") {
				entry.ref.retry();
			}
		},
		drainSync,
		markReload: () => {
			updateState(tableRef, (table) => ({
				...table,
				reloadGeneration: table.reloadGeneration + 1,
			}));
			drainSync();
		},
		stats: () => {
			const table = getState(tableRef);
			return {
				active: table.activeEntries.size,
				lingering: table.lingeringOrder.length,
			};
		},
	};
}

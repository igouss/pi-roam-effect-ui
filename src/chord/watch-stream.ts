// Reactive `Stream` watcher over a leased `HoldEntry` for `PiChord.watch`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	isChordError,
	type ParamsOf,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { type ChordQueryError, ChordUnavailableError, classifyChordError } from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import { getState, makeState, modifyState } from "../state.ts";
import type { ChordHoldTable } from "./hold-table.ts";
import {
	type AnyWatchable,
	buildCanMap,
	contractNameOf,
	eventToStream,
	type HoldEntry,
	isWatchable,
	type StreamEvent,
	type WatchCursorState,
	type WatchOptions,
} from "./types.ts";

export function watchChordHold<C extends Contract, TData, TTick extends string>(args: {
	readonly table: ChordHoldTable;
	readonly Type: C;
	readonly params: ParamsOf<C>;
	readonly read: ReadonlyArray<string>;
	readonly declaredTicks: ReadonlyArray<string>;
	readonly watchOptions?: WatchOptions | undefined;
}): Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> {
	const { table, Type, params, read, declaredTicks, watchOptions } = args;
	const contract = contractNameOf(Type);
	const acquireWatcher = table.acquireWatcher;

	const events = Stream.callback<StreamEvent<TData, TTick>>((queue) =>
		Effect.gen(function* () {
			let acquired: { readonly entry: HoldEntry; readonly give: () => void };
			try {
				acquired = acquireWatcher(Type, params, read, watchOptions);
			} catch (error) {
				Queue.offerUnsafe(queue, {
					_tag: "clearAndFail",
					error: classifyChordError(error, { contract }),
				});
				return;
			}

			const { entry, give } = acquired;
			const ref = entry.ref;
			const stopController = new AbortController();
			const cursorRef = makeState<WatchCursorState>({
				_tag: "Open",
				emittedLive: false,
				lastGranted: undefined,
				lastValues: undefined,
				memberWatches: new Map(),
			});

			const closeCursor = (): readonly AbortController[] =>
				modifyState(cursorRef, (cursor): readonly [readonly AbortController[], WatchCursorState] => {
					if (cursor._tag !== "Open") return [[], cursor];
					return [[...cursor.memberWatches.values()].map((item) => item.stop), { _tag: "Closed" }];
				});

			const emitSnapshotIfReady = () => {
				const cursor = getState(cursorRef);
				if (cursor._tag !== "Open") return;
				const state = ref.state.value;
				const conn = getState(entry.state).connection;
				const wasLive =
					cursor.emittedLive ||
					conn._tag === "Live" ||
					conn._tag === "Reconnecting" ||
					(conn._tag === "Failed" && conn.retainsSnapshot);

				const isReconnecting =
					(state.kind === "loading" && wasLive) ||
					(state.kind === "failed" &&
						(state.cause.kind === "transient" || state.cause.kind === "waiting") &&
						wasLive);

				if (state.kind === "ended") {
					for (const stop of closeCursor()) stop.abort();
					Queue.offerUnsafe(queue, {
						_tag: "clearAndFail",
						error: classifyChordError(state.error, { contract }),
					});
					return;
				}

				if (state.kind === "failed") {
					if (state.cause.kind === "denied") {
						for (const stop of closeCursor()) stop.abort();
						Queue.offerUnsafe(queue, {
							_tag: "clearAndFail",
							error: classifyChordError(state.cause.error, { contract }),
						});
						return;
					}
					if (state.cause.kind === "broken") {
						for (const stop of closeCursor()) stop.abort();
						Queue.offerUnsafe(queue, {
							_tag: "fail",
							error: classifyChordError(state.cause.error, { contract }),
						});
						return;
					}
				}

				if (isReconnecting) {
					Queue.offerUnsafe(queue, { _tag: "reconnecting" });
					return;
				}

				if (state.kind !== "live") {
					return;
				}

				const data: Record<string, unknown> = {};
				const values: unknown[] = [];
				const members = ref as unknown as Record<string, unknown>;
				for (const name of read) {
					const member = members[name];
					if (member === undefined) {
						for (const stop of closeCursor()) stop.abort();
						Queue.offerUnsafe(queue, {
							_tag: "clearAndFail",
							error: new ChordUnavailableError({
								contract,
								code: "forbidden",
								reason: "missing_member",
								why: name,
								message: `Member "${name}" is not granted on ${contract}.`,
							}),
						});
						return;
					}
					if (isWatchable(member)) {
						try {
							const v = member.value;
							data[name] = v;
							values.push(v);
						} catch (error) {
							if (isChordError(error) && error.code === "not_ready") {
								if (wasLive) {
									Queue.offerUnsafe(queue, { _tag: "reconnecting" });
								}
								return;
							}
							for (const stop of closeCursor()) stop.abort();
							Queue.offerUnsafe(queue, {
								_tag: "fail",
								error: classifyChordError(error, { contract }),
							});
							return;
						}
					} else {
						data[name] = member;
						values.push(member);
					}
				}

				const granted = ref.granted;
				const shouldEmit = modifyState(cursorRef, (latest): readonly [boolean, WatchCursorState] => {
					if (latest._tag !== "Open") return [false, latest];
					if (
						latest.emittedLive &&
						latest.lastGranted === granted &&
						latest.lastValues !== undefined &&
						latest.lastValues.length === values.length &&
						values.every((v, i) => Object.is(v, latest.lastValues?.[i]))
					) {
						return [false, latest];
					}
					return [true, { ...latest, emittedLive: true, lastGranted: granted, lastValues: values }];
				});
				if (shouldEmit) {
					const can = buildCanMap(granted, declaredTicks);
					Queue.offerUnsafe(queue, {
						_tag: "snapshot",
						value: {
							data: data as TData,
							can: can as Readonly<Record<TTick, boolean>>,
						},
					});
				}
			};

			const syncMemberWatches = () => {
				const currentCursor = getState(cursorRef);
				if (currentCursor._tag !== "Open") return;

				const members = ref as unknown as Record<string, unknown>;
				const activeNames = new Set(read);

				const { stopsToAbort, toStart } = modifyState(
					cursorRef,
					(
						cursor,
					): readonly [
						{
							readonly stopsToAbort: readonly AbortController[];
							readonly toStart: readonly {
								readonly name: string;
								readonly member: AnyWatchable;
								readonly stop: AbortController;
							}[];
						},
						WatchCursorState,
					] => {
						if (cursor._tag !== "Open") {
							return [{ stopsToAbort: [], toStart: [] }, cursor];
						}
						const nextMap = new Map(cursor.memberWatches);
						const aborts: Array<AbortController> = [];
						const starts: Array<{
							readonly name: string;
							readonly member: AnyWatchable;
							readonly stop: AbortController;
						}> = [];

						for (const [name, tracked] of nextMap) {
							if (!activeNames.has(name) || members[name] !== tracked.source) {
								aborts.push(tracked.stop);
								nextMap.delete(name);
							}
						}

						for (const name of read) {
							const member = members[name];
							if (!isWatchable(member)) continue;
							if (nextMap.get(name)?.source === member) continue;
							const stop = new AbortController();
							nextMap.set(name, { source: member, stop });
							starts.push({ name, member, stop });
						}

						return [
							{ stopsToAbort: aborts, toStart: starts },
							{ ...cursor, memberWatches: nextMap },
						];
					},
				);

				for (const stop of stopsToAbort) stop.abort();

				for (const { member, stop } of toStart) {
					void member
						.watch(withAbortSignal(stop.signal, BACKGROUND_CONTEXT))
						.then((handle) => {
							if (stop.signal.aborted || getState(cursorRef)._tag !== "Open") {
								void handle.stop().catch(() => {});
								return;
							}
							handle.start(async (call) => {
								if (stop.signal.aborted || getState(cursorRef)._tag !== "Open") return;
								if (call.kind === "failed") {
									if (isChordError(call.error) && call.error.code === "not_ready") {
										const cur = getState(cursorRef);
										const conn = getState(entry.state).connection;
										if (
											(cur._tag === "Open" && cur.emittedLive) ||
											conn._tag === "Live" ||
											conn._tag === "Reconnecting"
										) {
											Queue.offerUnsafe(queue, { _tag: "reconnecting" });
										}
										return;
									}
									for (const s of closeCursor()) s.abort();
									Queue.offerUnsafe(queue, {
										_tag: "fail",
										error: classifyChordError(call.error, { contract }),
									});
									return;
								}
								emitSnapshotIfReady();
							});
						})
						.catch(() => {
							// Aborted on stop or reference end.
						});
				}
			};

			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stopController.abort();
					for (const stop of closeCursor()) stop.abort();
					give();
				}),
			);

			syncMemberWatches();
			emitSnapshotIfReady();
			if (getState(cursorRef)._tag !== "Open") return;

			void ref.state
				.watch(withAbortSignal(stopController.signal, BACKGROUND_CONTEXT))
				.then((handle) => {
					if (stopController.signal.aborted || getState(cursorRef)._tag !== "Open") {
						void handle.stop().catch(() => {});
						return;
					}
					const onClosed = () => {
						const wasOpen = getState(cursorRef)._tag === "Open";
						if (!wasOpen || stopController.signal.aborted) return;
						for (const stop of closeCursor()) stop.abort();
						Queue.offerUnsafe(queue, {
							_tag: "clearAndFail",
							error: new ChordUnavailableError({
								contract,
								code: "released",
								message: `Reference to ${contract} ended.`,
							}),
						});
					};
					void handle.closed.then(onClosed);
					handle.start(async (call) => {
						if (stopController.signal.aborted || getState(cursorRef)._tag !== "Open") return;
						if (call.kind !== "value") return;
						syncMemberWatches();
						emitSnapshotIfReady();
					});
				})
				.catch((error) => {
					if (!stopController.signal.aborted && getState(cursorRef)._tag === "Open") {
						for (const stop of closeCursor()) stop.abort();
						Queue.offerUnsafe(queue, {
							_tag: "clearAndFail",
							error: classifyChordError(error, { contract }),
						});
					}
				});
		}),
	);

	return events.pipe(Stream.flatMap(eventToStream));
}

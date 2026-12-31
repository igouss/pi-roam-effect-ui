// Member followability probing and 1-wave hydrated pin table for `PiChord`.

import {
	BACKGROUND_CONTEXT,
	type Contract,
	followMembers,
	type ParamsOf,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ChordQueryError } from "../errors.ts";
import type { ChordReadSnapshot } from "../schema.ts";
import { getState, makeState, modifyState, type StateRef, updateState } from "../state.ts";
import {
	type FollowProbeState,
	type HoldEntry,
	type HoldingHost,
	type HoldRecordState,
	type HydratedHoldPin,
	type HydratedHoldSource,
	namesNoFollowedMember,
	paramsKey,
	parseInvalidMember,
} from "./types.ts";

export interface FollowProbe {
	readonly filterCandidates: (Type: Contract, read: ReadonlyArray<string>) => string[];
	readonly isKnownNonFollowable: (Type: Contract, member: string) => boolean;
	readonly isKnownFollowable: (Type: Contract, member: string) => boolean;
	readonly holdWithFollowProbe: <C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		candidates: ReadonlyArray<string>,
	) => { readonly ref: Reference<C>; readonly followed: ReadonlySet<string> };
	readonly ensureFollowed: (entry: HoldEntry, read: ReadonlyArray<string>) => void;
}

export function createFollowProbe(host: HoldingHost): FollowProbe {
	const followCache = new WeakMap<Contract, StateRef<FollowProbeState>>();

	function getFollowProbeRef(Type: Contract): StateRef<FollowProbeState> {
		const existing = followCache.get(Type);
		if (existing !== undefined) return existing;
		const created = makeState<FollowProbeState>({
			knownFollowable: new Set(),
			knownNonFollowable: new Set(),
		});
		followCache.set(Type, created);
		return created;
	}

	function filterCandidates(Type: Contract, read: ReadonlyArray<string>): string[] {
		const probe = getState(getFollowProbeRef(Type));
		const result: string[] = [];
		const seen = new Set<string>();
		for (const member of read) {
			if (seen.has(member) || probe.knownNonFollowable.has(member)) continue;
			seen.add(member);
			result.push(member);
		}
		return result;
	}

	function markNonFollowable(Type: Contract, member: string, entry?: HoldEntry): void {
		updateState(getFollowProbeRef(Type), (probe) => {
			const knownFollowable = new Set(probe.knownFollowable);
			const knownNonFollowable = new Set(probe.knownNonFollowable);
			knownFollowable.delete(member);
			knownNonFollowable.add(member);
			return { knownFollowable, knownNonFollowable };
		});
		if (entry !== undefined) {
			updateState(entry.state, (record) => {
				if (!record.followed.has(member)) return record;
				const followed = new Set(record.followed);
				followed.delete(member);
				return { ...record, followed };
			});
		}
	}

	function markFollowable(Type: Contract, member: string): void {
		updateState(getFollowProbeRef(Type), (probe) => {
			if (probe.knownNonFollowable.has(member) || probe.knownFollowable.has(member)) {
				return probe;
			}
			const knownFollowable = new Set(probe.knownFollowable);
			knownFollowable.add(member);
			return { ...probe, knownFollowable };
		});
	}

	function holdWithFollowProbe<C extends Contract>(
		Type: C,
		params: ParamsOf<C>,
		candidates: ReadonlyArray<string>,
	): { readonly ref: Reference<C>; readonly followed: ReadonlySet<string> } {
		const probe = getState(getFollowProbeRef(Type));
		const knownSubset = candidates.filter((m) => probe.knownFollowable.has(m));
		if (knownSubset.length > 0) {
			try {
				const ref = host.hold(Type, params, BACKGROUND_CONTEXT, {
					follow: knownSubset as never,
				});
				return { ref, followed: new Set(knownSubset) };
			} catch (error) {
				if (!namesNoFollowedMember(error)) throw error;
			}
		}

		let remaining = candidates.filter((m) => !probe.knownNonFollowable.has(m));
		if (remaining.length > 0 && knownSubset.length === 0) {
			try {
				const ref = host.hold(Type, params, BACKGROUND_CONTEXT, {
					follow: remaining as never,
				});
				for (const m of remaining) {
					markFollowable(Type, m);
				}
				return { ref, followed: new Set(remaining) };
			} catch (error) {
				if (!namesNoFollowedMember(error)) throw error;
				const culprit = parseInvalidMember(error, remaining);
				if (culprit !== undefined) {
					markNonFollowable(Type, culprit);
					remaining = remaining.filter((m) => m !== culprit);
					if (remaining.length > 0) {
						try {
							const ref = host.hold(Type, params, BACKGROUND_CONTEXT, {
								follow: remaining as never,
							});
							for (const m of remaining) {
								markFollowable(Type, m);
							}
							return { ref, followed: new Set(remaining) };
						} catch (retryError) {
							if (!namesNoFollowedMember(retryError)) throw retryError;
						}
					}
				}
			}
		}

		const ref = host.hold(Type, params, BACKGROUND_CONTEXT);
		return { ref, followed: new Set() };
	}

	function ensureFollowed(entry: HoldEntry, read: ReadonlyArray<string>): void {
		const candidates = filterCandidates(entry.Type, read);
		const currentFollowed = getState(entry.state).followed;
		const missing = candidates.filter((m) => !currentFollowed.has(m));
		if (missing.length === 0) return;

		const probe = getState(getFollowProbeRef(entry.Type));
		const toAdd: string[] = [];
		const tempLeases: Array<() => void> = [];

		const unverified = missing.filter((m) => !probe.knownFollowable.has(m));
		if (unverified.length === 0) {
			toAdd.push(...missing);
		} else {
			for (const m of missing) {
				if (probe.knownFollowable.has(m)) toAdd.push(m);
			}
			try {
				const temp = followMembers(entry.ref, unverified);
				tempLeases.push(temp);
				for (const m of unverified) {
					markFollowable(entry.Type, m);
					toAdd.push(m);
				}
			} catch (error) {
				if (!namesNoFollowedMember(error)) throw error;
				for (const member of unverified) {
					try {
						const temp = followMembers(entry.ref, [member]);
						tempLeases.push(temp);
						markFollowable(entry.Type, member);
						toAdd.push(member);
					} catch (memberError) {
						if (namesNoFollowedMember(memberError)) {
							markNonFollowable(entry.Type, member, entry);
						} else {
							for (const releaseTemp of tempLeases) releaseTemp();
							throw memberError;
						}
					}
				}
			}
		}

		if (toAdd.length === 0) {
			for (const releaseTemp of tempLeases) releaseTemp();
			return;
		}

		const union = [...new Set([...getState(entry.state).followed, ...toAdd])].sort();
		let nextLease: (() => void) | undefined;
		try {
			nextLease = followMembers(entry.ref, union);
		} catch (error) {
			for (const releaseTemp of tempLeases) releaseTemp();
			if (namesNoFollowedMember(error)) {
				const culprit = parseInvalidMember(error, union);
				if (culprit !== undefined) {
					markNonFollowable(entry.Type, culprit, entry);
				}
				return;
			}
			throw error;
		}

		const previousLease = modifyState(entry.state, (record): readonly [(() => void) | undefined, HoldRecordState] => [
			record.followLease,
			{ ...record, followed: new Set(union), followLease: nextLease },
		]);
		previousLease?.();
		for (const releaseTemp of tempLeases) releaseTemp();
	}

	return {
		filterCandidates,
		isKnownNonFollowable: (Type, member) => getState(getFollowProbeRef(Type)).knownNonFollowable.has(member),
		isKnownFollowable: (Type, member) => getState(getFollowProbeRef(Type)).knownFollowable.has(member),
		holdWithFollowProbe,
		ensureFollowed,
	};
}

interface HydratedPinRecord {
	readonly source: HydratedHoldSource;
	readonly token: symbol;
	readonly listeners: ReadonlySet<() => void>;
}

export interface HydratedPinTable {
	readonly pin: <C extends Contract>(Type: C, params: ParamsOf<C>, initial: HydratedHoldSource) => HydratedHoldPin;
	readonly get: <C extends Contract>(Type: C, params: ParamsOf<C>) => HydratedHoldSource | undefined;
	readonly watch: <C extends Contract, TData, TTick extends string>(
		Type: C,
		params: ParamsOf<C>,
		read: ReadonlyArray<string>,
		declaredTicks: ReadonlyArray<string>,
	) => Stream.Stream<ChordReadSnapshot<TData, TTick>, ChordQueryError> | undefined;
}

export function createHydratedPinTable(): HydratedPinTable {
	const hydratedPins = new WeakMap<Contract, StateRef<ReadonlyMap<string, HydratedPinRecord>>>();

	const getHydratedMapRef = (Type: Contract): StateRef<ReadonlyMap<string, HydratedPinRecord>> => {
		const existing = hydratedPins.get(Type);
		if (existing !== undefined) return existing;
		const created = makeState<ReadonlyMap<string, HydratedPinRecord>>(new Map());
		hydratedPins.set(Type, created);
		return created;
	};

	const readHydratedSnapshot = <TData, TTick extends string>(
		source: HydratedHoldSource,
		read: ReadonlyArray<string>,
		declaredTicks: ReadonlyArray<string>,
	): ChordReadSnapshot<TData, TTick> => {
		const data: Record<string, unknown> = {};
		for (const member of read) {
			data[member] = source.data[member];
		}
		const can: Record<string, boolean> = {};
		const ticks = declaredTicks.length > 0 ? declaredTicks : Object.keys(source.can);
		for (const tick of ticks) {
			can[tick] = source.can[tick] !== undefined;
		}
		return {
			data: data as TData,
			can: can as Readonly<Record<TTick, boolean>>,
		};
	};

	return {
		pin: (Type, params, initial) => {
			const key = paramsKey(params);
			const token = Symbol("HydratedHoldPin");
			const mapRef = getHydratedMapRef(Type);
			const listenersToNotify = modifyState(
				mapRef,
				(map): readonly [readonly (() => void)[], ReadonlyMap<string, HydratedPinRecord>] => {
					const existing = map.get(key);
					const listeners = existing?.listeners ?? new Set<() => void>();
					const next = new Map(map);
					next.set(key, { source: initial, token, listeners });
					return [[...listeners], next];
				},
			);
			for (const notify of listenersToNotify) notify();
			return {
				update: (nextSource) => {
					const toNotify = modifyState(
						mapRef,
						(map): readonly [readonly (() => void)[], ReadonlyMap<string, HydratedPinRecord>] => {
							const current = map.get(key);
							if (current === undefined || current.token !== token) return [[], map];
							const next = new Map(map);
							next.set(key, { ...current, source: nextSource });
							return [[...current.listeners], next];
						},
					);
					for (const notify of toNotify) notify();
				},
				unpin: () => {
					modifyState(mapRef, (map): readonly [undefined, ReadonlyMap<string, HydratedPinRecord>] => {
						const current = map.get(key);
						if (current === undefined || current.token !== token) return [undefined, map];
						const next = new Map(map);
						next.delete(key);
						return [undefined, next];
					});
				},
			};
		},
		get: (Type, params) => {
			const mapRef = hydratedPins.get(Type);
			if (mapRef === undefined) return undefined;
			return getState(mapRef).get(paramsKey(params))?.source;
		},
		watch: <C extends Contract, TData, TTick extends string>(
			Type: C,
			params: ParamsOf<C>,
			read: ReadonlyArray<string>,
			declaredTicks: ReadonlyArray<string>,
		) => {
			const hydratedMapRef = hydratedPins.get(Type);
			const hydratedKey = paramsKey(params);
			if (hydratedMapRef === undefined) return undefined;
			const existingPin = getState(hydratedMapRef).get(hydratedKey);
			if (existingPin === undefined || !read.every((member) => Object.hasOwn(existingPin.source.data, member))) {
				return undefined;
			}
			return Stream.callback<ChordReadSnapshot<TData, TTick>, ChordQueryError>((queue) =>
				Effect.gen(function* () {
					const emit = () => {
						const pin = getState(hydratedMapRef).get(hydratedKey);
						if (pin === undefined) return;
						Queue.offerUnsafe(queue, readHydratedSnapshot<TData, TTick>(pin.source, read, declaredTicks));
					};
					updateState(hydratedMapRef, (map) => {
						const pin = map.get(hydratedKey);
						if (pin === undefined) return map;
						const listeners = new Set(pin.listeners);
						listeners.add(emit);
						const next = new Map(map);
						next.set(hydratedKey, { ...pin, listeners });
						return next;
					});
					emit();
					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							updateState(hydratedMapRef, (map) => {
								const pin = map.get(hydratedKey);
								if (pin === undefined || !pin.listeners.has(emit)) return map;
								const listeners = new Set(pin.listeners);
								listeners.delete(emit);
								const next = new Map(map);
								next.set(hydratedKey, { ...pin, listeners });
								return next;
							});
						}),
					);
				}),
			);
		},
	};
}

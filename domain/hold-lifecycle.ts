// @alchemy.run/domain model for a cached `(ContractGeneration, CanonicalParamsKey)`
// Chord reference inside `PiChord` (FR-2 & FR-3).
// Zero implicit state: mutually exclusive phases and modes are explicit tagged sum types.

import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export const HoldKey = Schema.String.pipe(Schema.brand("HoldKey"));
export type HoldKey = typeof HoldKey.Type;

export const LingerPolicy = Schema.Literals(["Allowed", "Immediate"]);
export type LingerPolicy = typeof LingerPolicy.Type;

export const HoldLease = Schema.Union([
	Schema.TaggedStruct("Active", {
		users: Schema.Int,
		inFlightCalls: Schema.Int,
	}),
	Schema.TaggedStruct("Lingering", {}),
]);
export type HoldLease = typeof HoldLease.Type;

/**
 * Active connection state of a `Held` Chord reference.
 * An `"ended"` reference transitions the aggregate directly back to `Unheld`,
 * so `"ended"` can never coexist with `Held`.
 */
export const HoldConnection = Schema.Union([
	Schema.TaggedStruct("Connecting", {}),
	Schema.TaggedStruct("Live", {}),
	Schema.TaggedStruct("Reconnecting", {}),
	Schema.TaggedStruct("Failed", {
		retainsSnapshot: Schema.Boolean,
	}),
	Schema.TaggedStruct("Unavailable", {}),
]);
export type HoldConnection = typeof HoldConnection.Type;

export const ConnectionTag = Schema.Literals(["Connecting", "Live", "Reconnecting", "Failed", "Unavailable"]);
export type ConnectionTag = typeof ConnectionTag.Type;

export const HoldEntryState = Schema.Union([
	Schema.TaggedStruct("Unheld", {
		currentGeneration: Schema.Int,
		knownNonFollowable: Schema.Array(Schema.String),
	}),
	Schema.TaggedStruct("Held", {
		lease: HoldLease,
		lingerPolicy: LingerPolicy,
		takenGeneration: Schema.Int,
		currentGeneration: Schema.Int,
		followedMembers: Schema.Array(Schema.String),
		knownNonFollowable: Schema.Array(Schema.String),
		connection: HoldConnection,
	}),
]);
export type HoldEntryState = typeof HoldEntryState.Type;

// --- Rejections ---

export class MissingTickGrant extends Domain.Rejection("MissingTickGrant", {
	holdKey: HoldKey,
	tick: Schema.String,
}) {}

export class TargetUnavailable extends Domain.Rejection("TargetUnavailable", {
	holdKey: HoldKey,
	connection: ConnectionTag,
}) {}

export class InvalidRelease extends Domain.Rejection("InvalidRelease", {
	holdKey: HoldKey,
	kind: Schema.Literals(["watcher", "call"]),
}) {}

// --- Events ---

export class HoldAcquired extends Domain.Event("HoldAcquired", {
	lingerPolicy: LingerPolicy,
	generation: Schema.Int,
	followedMembers: Schema.Array(Schema.String),
}) {}

export class WatcherJoined extends Domain.Event("WatcherJoined", {
	generation: Schema.Int,
	followedMembers: Schema.Array(Schema.String),
	cancelledLinger: Schema.Boolean,
}) {}

export class WatcherLeft extends Domain.Event("WatcherLeft", {
	outcome: Schema.Union([
		Schema.TaggedStruct("StillActive", { remainingUsers: Schema.Int }),
		Schema.TaggedStruct("StartedLinger", {}),
		Schema.TaggedStruct("ReleasedImmediately", {}),
	]),
}) {}

export class CallKeepStarted extends Domain.Event("CallKeepStarted", {
	tick: Schema.NullOr(Schema.String),
	createdHold: Schema.Boolean,
	lingerPolicy: LingerPolicy,
	cancelledLinger: Schema.Boolean,
	generation: Schema.Int,
}) {}

export class CallKeepSettled extends Domain.Event("CallKeepSettled", {
	outcome: Schema.Union([
		Schema.TaggedStruct("StillActive", { remainingCalls: Schema.Int }),
		Schema.TaggedStruct("StartedLinger", {}),
		Schema.TaggedStruct("ReleasedImmediately", {}),
	]),
}) {}

export class NonFollowableMemberConfirmed extends Domain.Event("NonFollowableMemberConfirmed", {
	member: Schema.String,
	followedMembers: Schema.Array(Schema.String),
	knownNonFollowable: Schema.Array(Schema.String),
}) {}

export class ConnectionStateTransitioned extends Domain.Event("ConnectionStateTransitioned", {
	outcome: Schema.Union([
		Schema.TaggedStruct("Updated", { connection: HoldConnection }),
		Schema.TaggedStruct("ReleasedOnEnd", {}),
	]),
}) {}

export class LingerExpired extends Domain.Event("LingerExpired", {
	reason: Schema.Literals(["timeout", "drain", "reload"]),
}) {}

export class ReloadGenerationAdvanced extends Domain.Event("ReloadGenerationAdvanced", {
	generation: Schema.Int,
	drainedLinger: Schema.Boolean,
}) {}

// --- Commands ---

export class AcquireWatcher extends Domain.Command("AcquireWatcher", {
	input: {
		holdKey: HoldKey,
		readMembers: Schema.Array(Schema.String),
		lingerPolicy: LingerPolicy,
	},
	events: [HoldAcquired, WatcherJoined],
	rejects: [],
}) {}

export class ReleaseWatcher extends Domain.Command("ReleaseWatcher", {
	input: { holdKey: HoldKey },
	events: [WatcherLeft],
	rejects: [InvalidRelease],
}) {}

export class BeginCallKeep extends Domain.Command("BeginCallKeep", {
	input: {
		holdKey: HoldKey,
		tick: Schema.NullOr(Schema.String),
		hasTickGrant: Schema.Boolean,
		lingerPolicy: LingerPolicy,
	},
	events: [CallKeepStarted],
	rejects: [MissingTickGrant, TargetUnavailable],
}) {}

export class SettleCallKeep extends Domain.Command("SettleCallKeep", {
	input: { holdKey: HoldKey },
	events: [CallKeepSettled],
	rejects: [InvalidRelease],
}) {}

export class ConfirmNonFollowableMember extends Domain.Command("ConfirmNonFollowableMember", {
	input: {
		holdKey: HoldKey,
		member: Schema.String,
	},
	events: [NonFollowableMemberConfirmed],
	rejects: [],
}) {}

export class TransitionConnectionState extends Domain.Command("TransitionConnectionState", {
	input: {
		holdKey: HoldKey,
		next: Schema.Literals(["loading", "live", "denied", "broken", "ended"]),
	},
	events: [ConnectionStateTransitioned],
	rejects: [],
}) {}

export class ExpireLinger extends Domain.Command("ExpireLinger", {
	input: { holdKey: HoldKey },
	events: [LingerExpired],
	rejects: [],
}) {}

export class DrainLingering extends Domain.Command("DrainLingering", {
	input: { holdKey: HoldKey },
	events: [LingerExpired],
	rejects: [],
}) {}

export class AdvanceReloadGeneration extends Domain.Command("AdvanceReloadGeneration", {
	input: { holdKey: HoldKey },
	events: [ReloadGenerationAdvanced],
	rejects: [],
}) {}

// --- Pure helpers ---

function uniqueSorted(items: ReadonlyArray<string>): Array<string> {
	return [...new Set(items)].sort();
}

function mergeFollowCandidates(
	existing: ReadonlyArray<string>,
	incoming: ReadonlyArray<string>,
	knownNonFollowable: ReadonlyArray<string>,
): Array<string> {
	const excluded = new Set(knownNonFollowable);
	return uniqueSorted([...existing, ...incoming.filter((m) => !excluded.has(m))]);
}

function hasDisjointFollowSets(followed: ReadonlyArray<string>, nonFollowable: ReadonlyArray<string>): boolean {
	const blocked = new Set(nonFollowable);
	for (const member of followed) {
		if (blocked.has(member)) return false;
	}
	return true;
}

function combineLingerPolicy(a: LingerPolicy, b: LingerPolicy): LingerPolicy {
	return a === "Allowed" && b === "Allowed" ? "Allowed" : "Immediate";
}

// --- Aggregate ---

export class ChordHoldEntry extends Domain.Aggregate("ChordHoldEntry", {
	id: HoldKey,
	state: HoldEntryState,
	initial: {
		_tag: "Unheld",
		currentGeneration: 0,
		knownNonFollowable: [],
	},
	invariants: {
		PositiveActiveLease: (s) =>
			s._tag === "Unheld" ||
			s.lease._tag !== "Active" ||
			(s.lease.users >= 0 && s.lease.inFlightCalls >= 0 && s.lease.users + s.lease.inFlightCalls >= 1),
		NoLingerAcrossReload: (s) =>
			s._tag === "Unheld" ||
			s.lease._tag !== "Lingering" ||
			(s.lingerPolicy === "Allowed" && s.takenGeneration === s.currentGeneration),
		DisjointFollowSets: (s) => s._tag === "Unheld" || hasDisjointFollowSets(s.followedMembers, s.knownNonFollowable),
	},
	transitions: {
		KeepPreservesTakenGeneration: ({ before, after, command }) =>
			command._tag !== "BeginCallKeep" ||
			before._tag !== "Held" ||
			after._tag !== "Held" ||
			after.takenGeneration === before.takenGeneration,
		NonFollowableMonotonic: ({ before, after }) =>
			before.knownNonFollowable.every((m) => after.knownNonFollowable.includes(m)),
	},
	commands: [
		AcquireWatcher,
		ReleaseWatcher,
		BeginCallKeep,
		SettleCallKeep,
		ConfirmNonFollowableMember,
		TransitionConnectionState,
		ExpireLinger,
		DrainLingering,
		AdvanceReloadGeneration,
	],
	keyOf: (cmd) => cmd.holdKey,
	decide: {
		AcquireWatcher: (s, cmd) => {
			if (s._tag === "Unheld") {
				return [
					new HoldAcquired({
						lingerPolicy: cmd.lingerPolicy,
						generation: s.currentGeneration,
						followedMembers: mergeFollowCandidates([], cmd.readMembers, s.knownNonFollowable),
					}),
				];
			}
			const nextFollowed = mergeFollowCandidates(s.followedMembers, cmd.readMembers, s.knownNonFollowable);
			return [
				new WatcherJoined({
					generation: s.currentGeneration,
					followedMembers: nextFollowed,
					cancelledLinger: s.lease._tag === "Lingering",
				}),
			];
		},
		ReleaseWatcher: (s, cmd) => {
			if (s._tag !== "Held" || s.lease._tag !== "Active" || s.lease.users <= 0) {
				return new InvalidRelease({ holdKey: cmd.holdKey, kind: "watcher" });
			}
			const remainingUsers = s.lease.users - 1;
			if (remainingUsers + s.lease.inFlightCalls > 0) {
				return [new WatcherLeft({ outcome: { _tag: "StillActive", remainingUsers } })];
			}
			const canLinger = s.lingerPolicy === "Allowed" && s.takenGeneration === s.currentGeneration;
			return [
				new WatcherLeft({
					outcome: canLinger ? { _tag: "StartedLinger" } : { _tag: "ReleasedImmediately" },
				}),
			];
		},
		BeginCallKeep: (s, cmd) => {
			if (s._tag === "Held" && s.connection._tag === "Unavailable") {
				return new TargetUnavailable({ holdKey: cmd.holdKey, connection: "Unavailable" });
			}
			if (cmd.tick !== null && !cmd.hasTickGrant) {
				return new MissingTickGrant({ holdKey: cmd.holdKey, tick: cmd.tick });
			}
			if (s._tag === "Unheld") {
				return [
					new CallKeepStarted({
						tick: cmd.tick,
						createdHold: true,
						lingerPolicy: cmd.lingerPolicy,
						cancelledLinger: false,
						generation: s.currentGeneration,
					}),
				];
			}
			// `keep(ref)` intentionally leaves `takenGeneration` untouched on an existing entry!
			return [
				new CallKeepStarted({
					tick: cmd.tick,
					createdHold: false,
					lingerPolicy: combineLingerPolicy(s.lingerPolicy, cmd.lingerPolicy),
					cancelledLinger: s.lease._tag === "Lingering",
					generation: s.takenGeneration,
				}),
			];
		},
		SettleCallKeep: (s, cmd) => {
			if (s._tag !== "Held" || s.lease._tag !== "Active" || s.lease.inFlightCalls <= 0) {
				return new InvalidRelease({ holdKey: cmd.holdKey, kind: "call" });
			}
			const remainingCalls = s.lease.inFlightCalls - 1;
			if (s.lease.users + remainingCalls > 0) {
				return [new CallKeepSettled({ outcome: { _tag: "StillActive", remainingCalls } })];
			}
			const canLinger = s.lingerPolicy === "Allowed" && s.takenGeneration === s.currentGeneration;
			return [
				new CallKeepSettled({
					outcome: canLinger ? { _tag: "StartedLinger" } : { _tag: "ReleasedImmediately" },
				}),
			];
		},
		ConfirmNonFollowableMember: (s, cmd) => {
			const nextNonFollowable = uniqueSorted([...s.knownNonFollowable, cmd.member]);
			const nextFollowed = s._tag === "Held" ? s.followedMembers.filter((m) => m !== cmd.member) : [];
			return [
				new NonFollowableMemberConfirmed({
					member: cmd.member,
					followedMembers: nextFollowed,
					knownNonFollowable: nextNonFollowable,
				}),
			];
		},
		TransitionConnectionState: (s, cmd) => {
			if (s._tag === "Unheld") return [];
			if (cmd.next === "live") {
				return [new ConnectionStateTransitioned({ outcome: { _tag: "Updated", connection: { _tag: "Live" } } })];
			}
			if (cmd.next === "loading") {
				const reconnecting = s.connection._tag === "Live" || s.connection._tag === "Reconnecting";
				return [
					new ConnectionStateTransitioned({
						outcome: {
							_tag: "Updated",
							connection: reconnecting ? { _tag: "Reconnecting" } : { _tag: "Connecting" },
						},
					}),
				];
			}
			if (cmd.next === "denied") {
				return [
					new ConnectionStateTransitioned({ outcome: { _tag: "Updated", connection: { _tag: "Unavailable" } } }),
				];
			}
			if (cmd.next === "broken") {
				const retainsSnapshot =
					s.connection._tag === "Live" ||
					s.connection._tag === "Reconnecting" ||
					(s.connection._tag === "Failed" && s.connection.retainsSnapshot);
				return [
					new ConnectionStateTransitioned({
						outcome: { _tag: "Updated", connection: { _tag: "Failed", retainsSnapshot } },
					}),
				];
			}
			return [new ConnectionStateTransitioned({ outcome: { _tag: "ReleasedOnEnd" } })];
		},
		ExpireLinger: (s) =>
			s._tag === "Held" && s.lease._tag === "Lingering" ? [new LingerExpired({ reason: "timeout" })] : [],
		DrainLingering: (s) =>
			s._tag === "Held" && s.lease._tag === "Lingering" ? [new LingerExpired({ reason: "drain" })] : [],
		AdvanceReloadGeneration: (s) => [
			new ReloadGenerationAdvanced({
				generation: s.currentGeneration + 1,
				drainedLinger: s._tag === "Held" && s.lease._tag === "Lingering",
			}),
		],
	},
	evolve: {
		HoldAcquired: (s, e) => ({
			_tag: "Held" as const,
			lease: { _tag: "Active" as const, users: 1, inFlightCalls: 0 },
			lingerPolicy: e.lingerPolicy,
			takenGeneration: e.generation,
			currentGeneration: s.currentGeneration,
			followedMembers: [...e.followedMembers],
			knownNonFollowable: [...s.knownNonFollowable],
			connection: { _tag: "Connecting" as const },
		}),
		WatcherJoined: (s, e) =>
			s._tag === "Held"
				? {
						...s,
						lease:
							s.lease._tag === "Active"
								? { _tag: "Active" as const, users: s.lease.users + 1, inFlightCalls: s.lease.inFlightCalls }
								: { _tag: "Active" as const, users: 1, inFlightCalls: 0 },
						takenGeneration: e.generation,
						followedMembers: [...e.followedMembers],
					}
				: s,
		WatcherLeft: (s, e) => {
			if (s._tag !== "Held") return s;
			switch (e.outcome._tag) {
				case "ReleasedImmediately":
					return {
						_tag: "Unheld" as const,
						currentGeneration: s.currentGeneration,
						knownNonFollowable: [...s.knownNonFollowable],
					};
				case "StartedLinger":
					return {
						...s,
						lease: { _tag: "Lingering" as const },
					};
				case "StillActive":
					return s.lease._tag === "Active"
						? {
								...s,
								lease: {
									_tag: "Active" as const,
									users: e.outcome.remainingUsers,
									inFlightCalls: s.lease.inFlightCalls,
								},
							}
						: s;
			}
		},
		CallKeepStarted: (s, e) => {
			if (s._tag === "Unheld") {
				return {
					_tag: "Held" as const,
					lease: { _tag: "Active" as const, users: 0, inFlightCalls: 1 },
					lingerPolicy: e.lingerPolicy,
					takenGeneration: e.generation,
					currentGeneration: s.currentGeneration,
					followedMembers: [],
					knownNonFollowable: [...s.knownNonFollowable],
					connection: { _tag: "Connecting" as const },
				};
			}
			return {
				...s,
				lease:
					s.lease._tag === "Active"
						? { _tag: "Active" as const, users: s.lease.users, inFlightCalls: s.lease.inFlightCalls + 1 }
						: { _tag: "Active" as const, users: 0, inFlightCalls: 1 },
				lingerPolicy: e.lingerPolicy,
			};
		},
		CallKeepSettled: (s, e) => {
			if (s._tag !== "Held") return s;
			switch (e.outcome._tag) {
				case "ReleasedImmediately":
					return {
						_tag: "Unheld" as const,
						currentGeneration: s.currentGeneration,
						knownNonFollowable: [...s.knownNonFollowable],
					};
				case "StartedLinger":
					return {
						...s,
						lease: { _tag: "Lingering" as const },
					};
				case "StillActive":
					return s.lease._tag === "Active"
						? {
								...s,
								lease: {
									_tag: "Active" as const,
									users: s.lease.users,
									inFlightCalls: e.outcome.remainingCalls,
								},
							}
						: s;
			}
		},
		NonFollowableMemberConfirmed: (s, e) =>
			s._tag === "Unheld"
				? {
						...s,
						knownNonFollowable: [...e.knownNonFollowable],
					}
				: {
						...s,
						followedMembers: [...e.followedMembers],
						knownNonFollowable: [...e.knownNonFollowable],
					},
		ConnectionStateTransitioned: (s, e) => {
			if (s._tag !== "Held") return s;
			if (e.outcome._tag === "ReleasedOnEnd") {
				return {
					_tag: "Unheld" as const,
					currentGeneration: s.currentGeneration,
					knownNonFollowable: [...s.knownNonFollowable],
				};
			}
			return {
				...s,
				connection: e.outcome.connection,
			};
		},
		LingerExpired: (s) =>
			s._tag === "Held"
				? {
						_tag: "Unheld" as const,
						currentGeneration: s.currentGeneration,
						knownNonFollowable: [...s.knownNonFollowable],
					}
				: s,
		ReloadGenerationAdvanced: (s, e) => {
			if (s._tag === "Held" && e.drainedLinger) {
				return {
					_tag: "Unheld" as const,
					currentGeneration: e.generation,
					knownNonFollowable: [...s.knownNonFollowable],
				};
			}
			return {
				...s,
				currentGeneration: e.generation,
			};
		},
	},
}) {}

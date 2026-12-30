// Composed @alchemy.run/domain model for pi-roam-effect-ui.
// Models the core runtime invariants for Chord hold caching, React island
// lifecycles & portals, and DevTools / WebMCP inspection sessions using
// explicit tagged sum types (zero implicit state).

import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import {
	DevToolsSession,
	DispatchPolicy,
	RecordingMode,
	SessionPlayback,
	WebMcpRegistration,
} from "./devtools-session.ts";
import { ChordHoldEntry, HoldConnection } from "./hold-lifecycle.ts";
import { IslandMount } from "./island-lifecycle.ts";

export * from "./devtools-session.ts";
export * from "./hold-lifecycle.ts";
export * from "./island-lifecycle.ts";

export const HoldCacheSummaryState = Schema.Struct({
	phase: Schema.Union([
		Schema.TaggedStruct("Unheld", {}),
		Schema.TaggedStruct("Active", {
			activeUsers: Schema.Int,
			inFlightCalls: Schema.Int,
			connection: HoldConnection,
			followedCount: Schema.Int,
		}),
		Schema.TaggedStruct("Lingering", {
			connection: HoldConnection,
			followedCount: Schema.Int,
		}),
	]),
	nonFollowableCount: Schema.Int,
	generation: Schema.Int,
});
export type HoldCacheSummaryState = typeof HoldCacheSummaryState.Type;

export class HoldCacheSummaryView extends Domain.View("HoldCacheSummaryView", {
	from: [ChordHoldEntry],
	key: ChordHoldEntry,
	state: HoldCacheSummaryState,
	initial: {
		phase: { _tag: "Unheld" },
		nonFollowableCount: 0,
		generation: 0,
	},
	evolve: {
		HoldAcquired: (v, e) => ({
			...v,
			phase: {
				_tag: "Active" as const,
				activeUsers: 1,
				inFlightCalls: 0,
				connection: { _tag: "Connecting" as const },
				followedCount: e.followedMembers.length,
			},
			generation: e.generation,
		}),
		WatcherJoined: (v, e) => ({
			...v,
			phase:
				v.phase._tag === "Active"
					? {
							...v.phase,
							activeUsers: v.phase.activeUsers + 1,
							followedCount: e.followedMembers.length,
						}
					: v.phase._tag === "Lingering"
						? {
								_tag: "Active" as const,
								activeUsers: 1,
								inFlightCalls: 0,
								connection: v.phase.connection,
								followedCount: e.followedMembers.length,
							}
						: v.phase,
			generation: e.generation,
		}),
		WatcherLeft: (v, e) => {
			if (v.phase._tag !== "Active") return v;
			switch (e.outcome._tag) {
				case "ReleasedImmediately":
					return { ...v, phase: { _tag: "Unheld" as const } };
				case "StartedLinger":
					return {
						...v,
						phase: {
							_tag: "Lingering" as const,
							connection: v.phase.connection,
							followedCount: v.phase.followedCount,
						},
					};
				case "StillActive":
					return {
						...v,
						phase: {
							...v.phase,
							activeUsers: e.outcome.remainingUsers,
						},
					};
			}
		},
		CallKeepStarted: (v, e) => ({
			...v,
			phase:
				v.phase._tag === "Unheld"
					? {
							_tag: "Active" as const,
							activeUsers: 0,
							inFlightCalls: 1,
							connection: { _tag: "Connecting" as const },
							followedCount: 0,
						}
					: v.phase._tag === "Lingering"
						? {
								_tag: "Active" as const,
								activeUsers: 0,
								inFlightCalls: 1,
								connection: v.phase.connection,
								followedCount: v.phase.followedCount,
							}
						: {
								...v.phase,
								inFlightCalls: v.phase.inFlightCalls + 1,
							},
			generation: e.createdHold ? e.generation : v.generation,
		}),
		CallKeepSettled: (v, e) => {
			if (v.phase._tag !== "Active") return v;
			switch (e.outcome._tag) {
				case "ReleasedImmediately":
					return { ...v, phase: { _tag: "Unheld" as const } };
				case "StartedLinger":
					return {
						...v,
						phase: {
							_tag: "Lingering" as const,
							connection: v.phase.connection,
							followedCount: v.phase.followedCount,
						},
					};
				case "StillActive":
					return {
						...v,
						phase: {
							...v.phase,
							inFlightCalls: e.outcome.remainingCalls,
						},
					};
			}
		},
		NonFollowableMemberConfirmed: (v, e) => ({
			...v,
			phase: v.phase._tag === "Unheld" ? v.phase : { ...v.phase, followedCount: e.followedMembers.length },
			nonFollowableCount: e.knownNonFollowable.length,
		}),
		ConnectionStateTransitioned: (v, e) => {
			if (v.phase._tag === "Unheld") return v;
			if (e.outcome._tag === "ReleasedOnEnd") {
				return { ...v, phase: { _tag: "Unheld" as const } };
			}
			return {
				...v,
				phase: { ...v.phase, connection: e.outcome.connection },
			};
		},
		LingerExpired: (v) => ({
			...v,
			phase: { _tag: "Unheld" as const },
		}),
		ReloadGenerationAdvanced: (v, e) =>
			e.drainedLinger
				? {
						...v,
						phase: { _tag: "Unheld" as const },
						generation: e.generation,
					}
				: {
						...v,
						generation: e.generation,
					},
	},
}) {}

export const DevToolsOverviewState = Schema.Struct({
	recording: RecordingMode,
	dispatchPolicy: DispatchPolicy,
	sink: Schema.Union([
		Schema.TaggedStruct("Detached", {}),
		Schema.TaggedStruct("Attached", {
			webMcp: WebMcpRegistration,
			playback: SessionPlayback,
			boundRootCount: Schema.Int,
		}),
	]),
	lastIngestedSeq: Schema.Int,
	dispatchedCount: Schema.Int,
});
export type DevToolsOverviewState = typeof DevToolsOverviewState.Type;

export class DevToolsOverviewView extends Domain.View("DevToolsOverviewView", {
	from: [DevToolsSession],
	key: DevToolsSession,
	state: DevToolsOverviewState,
	initial: {
		recording: "Enabled",
		dispatchPolicy: "Forbidden",
		sink: { _tag: "Detached" },
		lastIngestedSeq: 0,
		dispatchedCount: 0,
	},
	evolve: {
		RootRegistered: (v, e) => ({
			...v,
			sink:
				v.sink._tag === "Attached" && e.boundImmediately
					? { ...v.sink, boundRootCount: v.sink.boundRootCount + 1 }
					: v.sink,
		}),
		RootUnregistered: (v) => ({
			...v,
			sink:
				v.sink._tag === "Attached" && v.sink.boundRootCount > 0
					? { ...v.sink, boundRootCount: v.sink.boundRootCount - 1 }
					: v.sink,
		}),
		DevToolsSinkAttached: (v, e) => ({
			...v,
			sink: {
				_tag: "Attached" as const,
				webMcp: "Unregistered" as const,
				playback: { _tag: "Live" as const },
				boundRootCount: e.boundRoots.length,
			},
		}),
		DevToolsSinkDetached: (v) => ({
			...v,
			sink: { _tag: "Detached" as const },
		}),
		RecordingModeChanged: (v, e) => ({ ...v, recording: e.recording }),
		DispatchPolicyChanged: (v, e) => ({ ...v, dispatchPolicy: e.dispatchPolicy }),
		WebMcpToolsRegistered: (v) =>
			v.sink._tag === "Attached" ? { ...v, sink: { ...v.sink, webMcp: "Registered" as const } } : v,
		WebMcpToolsUnregistered: (v) =>
			v.sink._tag === "Attached" ? { ...v, sink: { ...v.sink, webMcp: "Unregistered" as const } } : v,
		WireFramesIngested: (v, e) => ({
			...v,
			lastIngestedSeq: Math.max(v.lastIngestedSeq, e.lastIngestedSeq),
		}),
		SessionPausedAtEntry: (v, e) =>
			v.sink._tag === "Attached"
				? { ...v, sink: { ...v.sink, playback: { _tag: "Paused" as const, seq: e.seq } } }
				: v,
		SessionResumedLive: (v) =>
			v.sink._tag === "Attached" ? { ...v, sink: { ...v.sink, playback: { _tag: "Live" as const } } } : v,
		InstanceMessageDispatched: (v, e) => ({ ...v, dispatchedCount: e.count }),
	},
}) {}

export class PiRoamEffectUiDomain extends Domain.Model("PiRoamEffectUiDomain", {
	aggregates: [ChordHoldEntry, IslandMount, DevToolsSession],
	views: [HoldCacheSummaryView, DevToolsOverviewView],
}) {}

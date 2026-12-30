import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Story } from "@alchemy.run/domain/Story";
import * as Effect from "effect/Effect";
import {
	AcquireWatcher,
	AdvanceReloadGeneration,
	AttachDevToolsSink,
	BeginCallKeep,
	BeginMount,
	CallKeepSettled,
	CallKeepStarted,
	ChordHoldEntry,
	CloseMountScope,
	CompleteMount,
	ConfirmNonFollowableMember,
	ConnectionStateTransitioned,
	DetachDevToolsSink,
	DevToolsOverviewView,
	DevToolsSession,
	type DevToolsSessionState,
	DevToolsSinkAttached,
	DevToolsSinkDetached,
	DispatchNotAllowed,
	DispatchPolicyChanged,
	DispatchToInstance,
	DrainLingering,
	ExpireLinger,
	HoldAcquired,
	HoldCacheSummaryView,
	type HoldEntryState,
	HoldKey,
	IngestWireFrames,
	InstanceMessageDispatched,
	InvalidRelease,
	IslandAlreadyMounted,
	IslandEnvironmentUpdated,
	IslandId,
	IslandMount,
	IslandMountAborted,
	IslandMountCompleted,
	IslandMountStarted,
	IslandPausedForTimeTravel,
	IslandPropsUpdated,
	IslandResumedFromTimeTravel,
	IslandScopeClosed,
	type IslandState,
	LingerExpired,
	MissingTickGrant,
	MountPortalSlot,
	NonFollowableMemberConfirmed,
	PauseAtEntry,
	PauseForTimeTravel,
	PiRoamEffectUiDomain,
	PortalSlotMounted,
	PortalSlotUnmounted,
	RecordingDisabled,
	RecordingModeChanged,
	RegisterRoot,
	RegisterWebMcpTools,
	ReleaseWatcher,
	ReloadGenerationAdvanced,
	ResumeFromTimeTravel,
	RootRegistered,
	SessionId,
	SessionPausedAtEntry,
	SetDispatchPolicy,
	SetRecordingMode,
	SettleCallKeep,
	SinkNotAttached,
	TargetUnavailable,
	TimeTravelUnavailable,
	TransitionConnectionState,
	UnmountPortalSlot,
	UpdateEnvironment,
	UpdateProps,
	WatcherJoined,
	WatcherLeft,
	WebMcpToolsRegistered,
	WireFramesIngested,
} from "../domain/index.ts";

const story = Story.make(PiRoamEffectUiDomain);

function assertAllHoldInvariants(s: HoldEntryState): void {
	for (const [name, check] of Object.entries(ChordHoldEntry.definition.invariants ?? {})) {
		assert.equal(check(s), true, `ChordHoldEntry invariant ${name} violated: ${JSON.stringify(s)}`);
	}
}

function assertAllIslandInvariants(s: IslandState): void {
	for (const [name, check] of Object.entries(IslandMount.definition.invariants ?? {})) {
		assert.equal(check(s), true, `IslandMount invariant ${name} violated: ${JSON.stringify(s)}`);
	}
}

function assertAllDevToolsInvariants(s: DevToolsSessionState): void {
	for (const [name, check] of Object.entries(DevToolsSession.definition.invariants ?? {})) {
		assert.equal(check(s), true, `DevToolsSession invariant ${name} violated: ${JSON.stringify(s)}`);
	}
}

describe("ChordHoldEntry domain model", () => {
	it("deduplicates watchers, merges followed members, probes non-followables, and lingers until expired", async () => {
		const hold = ChordHoldEntry.ref(HoldKey.make("doc:v1:id=1"));
		await Effect.runPromise(
			story(
				Story.when(
					new AcquireWatcher({
						holdKey: hold.id,
						readMembers: ["title", "feed"],
						lingerPolicy: "Allowed",
					}),
				),
				Story.then(
					hold,
					new HoldAcquired({
						lingerPolicy: "Allowed",
						generation: 0,
						followedMembers: ["feed", "title"],
					}),
				),
				Story.when(new ConfirmNonFollowableMember({ holdKey: hold.id, member: "title" })),
				Story.then(
					hold,
					new NonFollowableMemberConfirmed({
						member: "title",
						followedMembers: ["feed"],
						knownNonFollowable: ["title"],
					}),
				),
				Story.when(
					new AcquireWatcher({
						holdKey: hold.id,
						readMembers: ["title", "presence"],
						lingerPolicy: "Allowed",
					}),
				),
				Story.then(
					hold,
					new WatcherJoined({
						generation: 0,
						followedMembers: ["feed", "presence"],
						cancelledLinger: false,
					}),
				),
				Story.when(new ReleaseWatcher({ holdKey: hold.id })),
				Story.then(hold, new WatcherLeft({ outcome: { _tag: "StillActive", remainingUsers: 1 } })),
				Story.when(new ReleaseWatcher({ holdKey: hold.id })),
				Story.then(hold, new WatcherLeft({ outcome: { _tag: "StartedLinger" } })),
				Story.view(HoldCacheSummaryView, hold, {
					phase: {
						_tag: "Lingering",
						connection: { _tag: "Connecting" },
						followedCount: 2,
					},
					nonFollowableCount: 1,
					generation: 0,
				}),
				Story.state(hold, assertAllHoldInvariants),
				Story.when(new ExpireLinger({ holdKey: hold.id })),
				Story.then(hold, new LingerExpired({ reason: "timeout" })),
				Story.view(HoldCacheSummaryView, hold, {
					phase: { _tag: "Unheld" },
					nonFollowableCount: 1,
					generation: 0,
				}),
				Story.state(hold, assertAllHoldInvariants),
			),
		);
	});

	it("keeps reference alive during in-flight call across DrainLingering and suppresses post-reload linger", async () => {
		const hold = ChordHoldEntry.ref(HoldKey.make("doc:v1:id=2"));
		await Effect.runPromise(
			story(
				Story.when(new AcquireWatcher({ holdKey: hold.id, readMembers: ["config"], lingerPolicy: "Allowed" })),
				Story.then(hold, new HoldAcquired({ lingerPolicy: "Allowed", generation: 0, followedMembers: ["config"] })),
				Story.when(
					new BeginCallKeep({
						holdKey: hold.id,
						tick: "edit",
						hasTickGrant: true,
						lingerPolicy: "Allowed",
					}),
				),
				Story.then(
					hold,
					new CallKeepStarted({
						tick: "edit",
						createdHold: false,
						lingerPolicy: "Allowed",
						cancelledLinger: false,
						generation: 0,
					}),
				),
				Story.when(new ReleaseWatcher({ holdKey: hold.id })),
				Story.then(hold, new WatcherLeft({ outcome: { _tag: "StillActive", remainingUsers: 0 } })),
				// Draining during an active in-flight call leaves it untouched.
				Story.when(new DrainLingering({ holdKey: hold.id })),
				Story.then(hold),
				// Advancing reload generation does not drop active in-flight call,
				// but forces immediate release (no linger) once the call settles.
				Story.when(new AdvanceReloadGeneration({ holdKey: hold.id })),
				Story.then(hold, new ReloadGenerationAdvanced({ generation: 1, drainedLinger: false })),
				Story.when(new SettleCallKeep({ holdKey: hold.id })),
				Story.then(hold, new CallKeepSettled({ outcome: { _tag: "ReleasedImmediately" } })),
				Story.state(hold, assertAllHoldInvariants),
			),
		);
	});

	it("preserves cached snapshot on reconnect, clears it on unavailable, and rejects ungranted/unavailable calls", async () => {
		const hold = ChordHoldEntry.ref(HoldKey.make("doc:v1:id=3"));
		await Effect.runPromise(
			story(
				Story.when(new AcquireWatcher({ holdKey: hold.id, readMembers: ["reviews"], lingerPolicy: "Immediate" })),
				Story.then(
					hold,
					new HoldAcquired({ lingerPolicy: "Immediate", generation: 0, followedMembers: ["reviews"] }),
				),
				Story.when(new TransitionConnectionState({ holdKey: hold.id, next: "live" })),
				Story.then(
					hold,
					new ConnectionStateTransitioned({
						outcome: { _tag: "Updated", connection: { _tag: "Live" } },
					}),
				),
				Story.when(new TransitionConnectionState({ holdKey: hold.id, next: "loading" })),
				Story.then(
					hold,
					new ConnectionStateTransitioned({
						outcome: { _tag: "Updated", connection: { _tag: "Reconnecting" } },
					}),
				),
				Story.when(
					new BeginCallKeep({
						holdKey: hold.id,
						tick: "edit",
						hasTickGrant: false,
						lingerPolicy: "Allowed",
					}),
				),
				Story.rejected(new MissingTickGrant({ holdKey: hold.id, tick: "edit" })),
				Story.when(new TransitionConnectionState({ holdKey: hold.id, next: "denied" })),
				Story.then(
					hold,
					new ConnectionStateTransitioned({
						outcome: { _tag: "Updated", connection: { _tag: "Unavailable" } },
					}),
				),
				Story.when(
					new BeginCallKeep({
						holdKey: hold.id,
						tick: null,
						hasTickGrant: true,
						lingerPolicy: "Allowed",
					}),
				),
				Story.rejected(new TargetUnavailable({ holdKey: hold.id, connection: "Unavailable" })),
				Story.when(new SettleCallKeep({ holdKey: hold.id })),
				Story.rejected(new InvalidRelease({ holdKey: hold.id, kind: "call" })),
				Story.state(hold, assertAllHoldInvariants),
			),
		);
	});
});

describe("IslandMount domain model", () => {
	it("handles StrictMode mount abort cleanly and rejects late completion", async () => {
		const island = IslandMount.ref(IslandId.make("island-strict"));
		await Effect.runPromise(
			story(
				Story.when(
					new BeginMount({
						islandId: island.id,
						mountKey: "k1",
						registerControllable: true,
					}),
				),
				Story.then(island, new IslandMountStarted({ mountKey: "k1", controllableRegistered: true })),
				Story.when(new CloseMountScope({ islandId: island.id })),
				Story.then(island, new IslandScopeClosed({ previousPhase: "Mounting" })),
				Story.when(new CompleteMount({ islandId: island.id })),
				Story.rejected(new IslandMountAborted({ islandId: island.id, phase: "Closed" })),
				Story.state(island, (s) => {
					assert.equal(s.lifecycle._tag, "Closed");
					assertAllIslandInvariants(s);
				}),
			),
		);
	});

	it("updates props/theme/viewport in-place, guards portal ownership tokens, and supports time-travel pause/resume", async () => {
		const island = IslandMount.ref(IslandId.make("island-live"));
		await Effect.runPromise(
			story(
				Story.when(
					new BeginMount({
						islandId: island.id,
						mountKey: "k2",
						registerControllable: true,
					}),
				),
				Story.then(island, new IslandMountStarted({ mountKey: "k2", controllableRegistered: true })),
				Story.when(
					new BeginMount({
						islandId: island.id,
						mountKey: "k-dup",
						registerControllable: true,
					}),
				),
				Story.rejected(new IslandAlreadyMounted({ islandId: island.id, phase: "Mounting" })),
				Story.when(new CompleteMount({ islandId: island.id })),
				Story.then(island, new IslandMountCompleted({ mountKey: "k2" })),
				Story.when(new UpdateProps({ islandId: island.id })),
				Story.then(island, new IslandPropsUpdated({ propsRevision: 1 })),
				Story.when(
					new UpdateEnvironment({
						islandId: island.id,
						themeScheme: "dark",
						narrowViewport: true,
						paneShown: true,
					}),
				),
				Story.then(
					island,
					new IslandEnvironmentUpdated({
						environment: {
							themeScheme: "dark",
							narrowViewport: true,
							paneShown: true,
						},
					}),
				),
				Story.when(new MountPortalSlot({ islandId: island.id, slotId: "actions", ownerToken: "tok-1" })),
				Story.then(island, new PortalSlotMounted({ slotId: "actions", ownerToken: "tok-1" })),
				// Newer node takes over slot `actions`; stale unmount of `tok-1` is ignored.
				Story.when(new MountPortalSlot({ islandId: island.id, slotId: "actions", ownerToken: "tok-2" })),
				Story.then(island, new PortalSlotMounted({ slotId: "actions", ownerToken: "tok-2" })),
				Story.when(new UnmountPortalSlot({ islandId: island.id, slotId: "actions", ownerToken: "tok-1" })),
				Story.then(island),
				Story.when(new UnmountPortalSlot({ islandId: island.id, slotId: "actions", ownerToken: "tok-2" })),
				Story.then(island, new PortalSlotUnmounted({ slotId: "actions", ownerToken: "tok-2" })),
				Story.when(new PauseForTimeTravel({ islandId: island.id, seq: 42 })),
				Story.then(island, new IslandPausedForTimeTravel({ seq: 42 })),
				Story.when(new ResumeFromTimeTravel({ islandId: island.id })),
				Story.then(island, new IslandResumedFromTimeTravel()),
				Story.when(new CloseMountScope({ islandId: island.id })),
				Story.then(island, new IslandScopeClosed({ previousPhase: "Mounted" })),
				Story.state(island, (s) => {
					assert.deepEqual(s.lifecycle, { _tag: "Closed" });
					assert.equal(s.headOwned, false);
					assert.equal(s.environment.themeScheme, "dark");
					assert.equal(s.environment.narrowViewport, true);
					assertAllIslandInvariants(s);
				}),
			),
		);
	});

	it("refuses time travel when no controllable is registered", async () => {
		const island = IslandMount.ref(IslandId.make("island-no-ctrl"));
		await Effect.runPromise(
			story(
				Story.when(
					new BeginMount({
						islandId: island.id,
						mountKey: "k3",
						registerControllable: false,
					}),
				),
				Story.then(island, new IslandMountStarted({ mountKey: "k3", controllableRegistered: false })),
				Story.when(new CompleteMount({ islandId: island.id })),
				Story.then(island, new IslandMountCompleted({ mountKey: "k3" })),
				Story.when(new PauseForTimeTravel({ islandId: island.id, seq: 7 })),
				Story.rejected(
					new TimeTravelUnavailable({
						islandId: island.id,
						phase: "Mounted",
						controllableRegistered: false,
					}),
				),
				Story.state(island, assertAllIslandInvariants),
			),
		);
	});
});

describe("DevToolsSession domain model", () => {
	it("retroactively binds mounted roots, deduplicates wire seqs, gates dispatch, and cleans up on detach", async () => {
		const session = DevToolsSession.ref(SessionId.make("tab-1"));
		await Effect.runPromise(
			story(
				Story.when(new RegisterRoot({ sessionId: session.id, rootPath: "/Policy[r1]" })),
				Story.then(session, new RootRegistered({ rootPath: "/Policy[r1]", boundImmediately: false })),
				// Cannot register WebMCP or pause or dispatch while detached.
				Story.when(new RegisterWebMcpTools({ sessionId: session.id })),
				Story.rejected(new SinkNotAttached({ sessionId: session.id })),
				Story.when(new PauseAtEntry({ sessionId: session.id, seq: 1 })),
				Story.rejected(new SinkNotAttached({ sessionId: session.id })),
				Story.when(new DispatchToInstance({ sessionId: session.id, instance: 1 })),
				Story.rejected(new SinkNotAttached({ sessionId: session.id })),
				// Attach retroactively binds `/Policy[r1]`.
				Story.when(new AttachDevToolsSink({ sessionId: session.id })),
				Story.then(session, new DevToolsSinkAttached({ boundRoots: ["/Policy[r1]"] })),
				Story.when(new RegisterWebMcpTools({ sessionId: session.id })),
				Story.then(session, new WebMcpToolsRegistered()),
				Story.when(new IngestWireFrames({ sessionId: session.id, seqs: [1, 2, 2, 5, 3] })),
				Story.then(session, new WireFramesIngested({ acceptedCount: 3, lastIngestedSeq: 5 })),
				// Dispatch rejected until explicitly opted in.
				Story.when(new DispatchToInstance({ sessionId: session.id, instance: 1 })),
				Story.rejected(new DispatchNotAllowed({ sessionId: session.id })),
				Story.when(new SetDispatchPolicy({ sessionId: session.id, dispatchPolicy: "Allowed" })),
				Story.then(session, new DispatchPolicyChanged({ dispatchPolicy: "Allowed" })),
				Story.when(new DispatchToInstance({ sessionId: session.id, instance: 1 })),
				Story.then(session, new InstanceMessageDispatched({ instance: 1, count: 1 })),
				// Recording off rejects new frames.
				Story.when(new SetRecordingMode({ sessionId: session.id, recording: "Disabled" })),
				Story.then(session, new RecordingModeChanged({ recording: "Disabled" })),
				Story.when(new IngestWireFrames({ sessionId: session.id, seqs: [6] })),
				Story.rejected(new RecordingDisabled({ sessionId: session.id })),
				// Pause, then detach: WebMCP unregisters and pause resumes atomically.
				Story.when(new PauseAtEntry({ sessionId: session.id, seq: 5 })),
				Story.then(session, new SessionPausedAtEntry({ seq: 5 })),
				Story.view(DevToolsOverviewView, session, {
					recording: "Disabled",
					dispatchPolicy: "Allowed",
					sink: {
						_tag: "Attached",
						webMcp: "Registered",
						playback: { _tag: "Paused", seq: 5 },
						boundRootCount: 1,
					},
					lastIngestedSeq: 5,
					dispatchedCount: 1,
				}),
				Story.when(new DetachDevToolsSink({ sessionId: session.id })),
				Story.then(session, new DevToolsSinkDetached({ unregisteredWebMcp: true, resumedFromPause: true })),
				Story.view(DevToolsOverviewView, session, {
					recording: "Disabled",
					dispatchPolicy: "Allowed",
					sink: { _tag: "Detached" },
					lastIngestedSeq: 5,
					dispatchedCount: 1,
				}),
				Story.state(session, assertAllDevToolsInvariants),
			),
		);
	});
});

// @alchemy.run/domain model for an `<EffectIsland />` mount and its
// token-guarded `PortalRegistry` (FR-1, FR-7, FR-8, NFR-4, NFR-5, NFR-7).
// Zero implicit state: `Unmounted` and `Closed` carry no mountKey, portals, or playback state.

import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export const IslandId = Schema.String.pipe(Schema.brand("IslandId"));
export type IslandId = typeof IslandId.Type;

export const IslandPhaseTag = Schema.Literals(["Unmounted", "Mounting", "Mounted", "Closed"]);
export type IslandPhaseTag = typeof IslandPhaseTag.Type;

export const ThemeScheme = Schema.Literals(["light", "dark"]);
export type ThemeScheme = typeof ThemeScheme.Type;

export const IslandEnvironment = Schema.Struct({
	themeScheme: ThemeScheme,
	narrowViewport: Schema.Boolean,
	paneShown: Schema.Boolean,
});
export type IslandEnvironment = typeof IslandEnvironment.Type;

export const IslandPlayback = Schema.Union([
	Schema.TaggedStruct("Live", {}),
	Schema.TaggedStruct("PausedTimeTravel", { seq: Schema.Int }),
]);
export type IslandPlayback = typeof IslandPlayback.Type;

export const IslandLifecycle = Schema.Union([
	Schema.TaggedStruct("Unmounted", {}),
	Schema.TaggedStruct("Mounting", {
		mountKey: Schema.String,
		controllableRegistered: Schema.Boolean,
		propsRevision: Schema.Int,
	}),
	Schema.TaggedStruct("Mounted", {
		mountKey: Schema.String,
		controllableRegistered: Schema.Boolean,
		propsRevision: Schema.Int,
		portals: Schema.Record(Schema.String, Schema.String),
		playback: IslandPlayback,
	}),
	Schema.TaggedStruct("Closed", {}),
]);
export type IslandLifecycle = typeof IslandLifecycle.Type;

export const IslandState = Schema.Struct({
	headOwned: Schema.Literal(false),
	environment: IslandEnvironment,
	lifecycle: IslandLifecycle,
});
export type IslandState = typeof IslandState.Type;

// --- Rejections ---

export class IslandAlreadyMounted extends Domain.Rejection("IslandAlreadyMounted", {
	islandId: IslandId,
	phase: IslandPhaseTag,
}) {}

export class IslandMountAborted extends Domain.Rejection("IslandMountAborted", {
	islandId: IslandId,
	phase: IslandPhaseTag,
}) {}

export class IslandNotMounted extends Domain.Rejection("IslandNotMounted", {
	islandId: IslandId,
	phase: IslandPhaseTag,
}) {}

export class TimeTravelUnavailable extends Domain.Rejection("TimeTravelUnavailable", {
	islandId: IslandId,
	phase: IslandPhaseTag,
	controllableRegistered: Schema.Boolean,
}) {}

// --- Events ---

export class IslandMountStarted extends Domain.Event("IslandMountStarted", {
	mountKey: Schema.String,
	controllableRegistered: Schema.Boolean,
}) {}

export class IslandMountCompleted extends Domain.Event("IslandMountCompleted", {
	mountKey: Schema.String,
}) {}

export class IslandPropsUpdated extends Domain.Event("IslandPropsUpdated", {
	propsRevision: Schema.Int,
}) {}

export class IslandEnvironmentUpdated extends Domain.Event("IslandEnvironmentUpdated", {
	environment: IslandEnvironment,
}) {}

export class PortalSlotMounted extends Domain.Event("PortalSlotMounted", {
	slotId: Schema.String,
	ownerToken: Schema.String,
}) {}

export class PortalSlotUnmounted extends Domain.Event("PortalSlotUnmounted", {
	slotId: Schema.String,
	ownerToken: Schema.String,
}) {}

export class IslandPausedForTimeTravel extends Domain.Event("IslandPausedForTimeTravel", {
	seq: Schema.Int,
}) {}

export class IslandResumedFromTimeTravel extends Domain.Event("IslandResumedFromTimeTravel", {}) {}

export class IslandScopeClosed extends Domain.Event("IslandScopeClosed", {
	previousPhase: IslandPhaseTag,
}) {}

// --- Commands ---

export class BeginMount extends Domain.Command("BeginMount", {
	input: {
		islandId: IslandId,
		mountKey: Schema.String,
		registerControllable: Schema.Boolean,
	},
	events: [IslandMountStarted],
	rejects: [IslandAlreadyMounted],
}) {}

export class CompleteMount extends Domain.Command("CompleteMount", {
	input: { islandId: IslandId },
	events: [IslandMountCompleted],
	rejects: [IslandMountAborted],
}) {}

export class UpdateProps extends Domain.Command("UpdateProps", {
	input: { islandId: IslandId },
	events: [IslandPropsUpdated],
	rejects: [IslandNotMounted],
}) {}

export class UpdateEnvironment extends Domain.Command("UpdateEnvironment", {
	input: {
		islandId: IslandId,
		themeScheme: ThemeScheme,
		narrowViewport: Schema.Boolean,
		paneShown: Schema.Boolean,
	},
	events: [IslandEnvironmentUpdated],
	rejects: [],
}) {}

export class MountPortalSlot extends Domain.Command("MountPortalSlot", {
	input: {
		islandId: IslandId,
		slotId: Schema.String,
		ownerToken: Schema.String,
	},
	events: [PortalSlotMounted],
	rejects: [IslandNotMounted],
}) {}

export class UnmountPortalSlot extends Domain.Command("UnmountPortalSlot", {
	input: {
		islandId: IslandId,
		slotId: Schema.String,
		ownerToken: Schema.String,
	},
	events: [PortalSlotUnmounted],
	rejects: [],
}) {}

export class PauseForTimeTravel extends Domain.Command("PauseForTimeTravel", {
	input: {
		islandId: IslandId,
		seq: Schema.Int,
	},
	events: [IslandPausedForTimeTravel],
	rejects: [TimeTravelUnavailable],
}) {}

export class ResumeFromTimeTravel extends Domain.Command("ResumeFromTimeTravel", {
	input: { islandId: IslandId },
	events: [IslandResumedFromTimeTravel],
	rejects: [],
}) {}

export class CloseMountScope extends Domain.Command("CloseMountScope", {
	input: { islandId: IslandId },
	events: [IslandScopeClosed],
	rejects: [],
}) {}

// --- Aggregate ---

export class IslandMount extends Domain.Aggregate("IslandMount", {
	id: IslandId,
	state: IslandState,
	initial: {
		headOwned: false,
		environment: {
			themeScheme: "light",
			narrowViewport: false,
			paneShown: true,
		},
		lifecycle: { _tag: "Unmounted" },
	},
	invariants: {
		NeverOwnsDocumentHead: (s) => s.headOwned === false,
		PausedRequiresControllable: (s) =>
			s.lifecycle._tag !== "Mounted" ||
			s.lifecycle.playback._tag !== "PausedTimeTravel" ||
			s.lifecycle.controllableRegistered === true,
	},
	transitions: {
		ClosedIsTerminal: ({ before, after }) => before.lifecycle._tag !== "Closed" || after.lifecycle._tag === "Closed",
	},
	commands: [
		BeginMount,
		CompleteMount,
		UpdateProps,
		UpdateEnvironment,
		MountPortalSlot,
		UnmountPortalSlot,
		PauseForTimeTravel,
		ResumeFromTimeTravel,
		CloseMountScope,
	],
	keyOf: (cmd) => cmd.islandId,
	decide: {
		BeginMount: (s, cmd) =>
			s.lifecycle._tag === "Mounting" || s.lifecycle._tag === "Mounted"
				? new IslandAlreadyMounted({ islandId: cmd.islandId, phase: s.lifecycle._tag })
				: [
						new IslandMountStarted({
							mountKey: cmd.mountKey,
							controllableRegistered: cmd.registerControllable,
						}),
					],
		CompleteMount: (s, cmd) =>
			s.lifecycle._tag !== "Mounting"
				? new IslandMountAborted({ islandId: cmd.islandId, phase: s.lifecycle._tag })
				: [new IslandMountCompleted({ mountKey: s.lifecycle.mountKey })],
		UpdateProps: (s, cmd) =>
			s.lifecycle._tag === "Unmounted" || s.lifecycle._tag === "Closed"
				? new IslandNotMounted({ islandId: cmd.islandId, phase: s.lifecycle._tag })
				: [new IslandPropsUpdated({ propsRevision: s.lifecycle.propsRevision + 1 })],
		UpdateEnvironment: (_s, cmd) => [
			new IslandEnvironmentUpdated({
				environment: {
					themeScheme: cmd.themeScheme,
					narrowViewport: cmd.narrowViewport,
					paneShown: cmd.paneShown,
				},
			}),
		],
		MountPortalSlot: (s, cmd) =>
			s.lifecycle._tag !== "Mounted"
				? new IslandNotMounted({ islandId: cmd.islandId, phase: s.lifecycle._tag })
				: [
						new PortalSlotMounted({
							slotId: cmd.slotId,
							ownerToken: cmd.ownerToken,
						}),
					],
		UnmountPortalSlot: (s, cmd) =>
			s.lifecycle._tag === "Mounted" && s.lifecycle.portals[cmd.slotId] === cmd.ownerToken
				? [
						new PortalSlotUnmounted({
							slotId: cmd.slotId,
							ownerToken: cmd.ownerToken,
						}),
					]
				: [],
		PauseForTimeTravel: (s, cmd) => {
			if (s.lifecycle._tag !== "Mounted") {
				return new TimeTravelUnavailable({
					islandId: cmd.islandId,
					phase: s.lifecycle._tag,
					controllableRegistered: s.lifecycle._tag === "Mounting" ? s.lifecycle.controllableRegistered : false,
				});
			}
			if (!s.lifecycle.controllableRegistered) {
				return new TimeTravelUnavailable({
					islandId: cmd.islandId,
					phase: s.lifecycle._tag,
					controllableRegistered: false,
				});
			}
			return [new IslandPausedForTimeTravel({ seq: cmd.seq })];
		},
		ResumeFromTimeTravel: (s) =>
			s.lifecycle._tag === "Mounted" && s.lifecycle.playback._tag === "PausedTimeTravel"
				? [new IslandResumedFromTimeTravel()]
				: [],
		CloseMountScope: (s) =>
			s.lifecycle._tag === "Closed" || s.lifecycle._tag === "Unmounted"
				? []
				: [new IslandScopeClosed({ previousPhase: s.lifecycle._tag })],
	},
	evolve: {
		IslandMountStarted: (s, e) => ({
			...s,
			headOwned: false as const,
			lifecycle: {
				_tag: "Mounting" as const,
				mountKey: e.mountKey,
				controllableRegistered: e.controllableRegistered,
				propsRevision: 0,
			},
		}),
		IslandMountCompleted: (s) =>
			s.lifecycle._tag === "Mounting"
				? {
						...s,
						lifecycle: {
							_tag: "Mounted" as const,
							mountKey: s.lifecycle.mountKey,
							controllableRegistered: s.lifecycle.controllableRegistered,
							propsRevision: s.lifecycle.propsRevision,
							portals: {},
							playback: { _tag: "Live" as const },
						},
					}
				: s,
		IslandPropsUpdated: (s, e) =>
			s.lifecycle._tag === "Mounting" || s.lifecycle._tag === "Mounted"
				? {
						...s,
						lifecycle: {
							...s.lifecycle,
							propsRevision: e.propsRevision,
						},
					}
				: s,
		IslandEnvironmentUpdated: (s, e) => ({
			...s,
			environment: e.environment,
		}),
		PortalSlotMounted: (s, e) =>
			s.lifecycle._tag === "Mounted"
				? {
						...s,
						lifecycle: {
							...s.lifecycle,
							portals: { ...s.lifecycle.portals, [e.slotId]: e.ownerToken },
						},
					}
				: s,
		PortalSlotUnmounted: (s, e) => {
			if (s.lifecycle._tag !== "Mounted" || s.lifecycle.portals[e.slotId] !== e.ownerToken) {
				return s;
			}
			const nextPortals = { ...s.lifecycle.portals };
			delete nextPortals[e.slotId];
			return {
				...s,
				lifecycle: {
					...s.lifecycle,
					portals: nextPortals,
				},
			};
		},
		IslandPausedForTimeTravel: (s, e) =>
			s.lifecycle._tag === "Mounted"
				? {
						...s,
						lifecycle: {
							...s.lifecycle,
							playback: { _tag: "PausedTimeTravel" as const, seq: e.seq },
						},
					}
				: s,
		IslandResumedFromTimeTravel: (s) =>
			s.lifecycle._tag === "Mounted"
				? {
						...s,
						lifecycle: {
							...s.lifecycle,
							playback: { _tag: "Live" as const },
						},
					}
				: s,
		IslandScopeClosed: (s) => ({
			...s,
			lifecycle: { _tag: "Closed" as const },
		}),
	},
}) {}

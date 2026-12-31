// @alchemy.run/domain model for a page's `DebugSinkHub` and
// `igouss.effect-ui-devtools` inspection session (FR-9.4 & FR-9.5).
// Zero implicit state: WebMCP registration, playback pause, and bound roots
// exist ONLY inside the `Attached` variant of `SinkAttachment`.

import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export const SessionId = Schema.String.pipe(Schema.brand("SessionId"));
export type SessionId = typeof SessionId.Type;

export const RecordingMode = Schema.Literals(["Enabled", "Disabled"]);
export type RecordingMode = typeof RecordingMode.Type;

export const DispatchPolicy = Schema.Literals(["Forbidden", "Allowed"]);
export type DispatchPolicy = typeof DispatchPolicy.Type;

export const WebMcpRegistration = Schema.Literals(["Unregistered", "Registered"]);
export type WebMcpRegistration = typeof WebMcpRegistration.Type;

export const SessionPlayback = Schema.Union([
	Schema.TaggedStruct("Live", {}),
	Schema.TaggedStruct("Paused", { seq: Schema.Int }),
]);
export type SessionPlayback = typeof SessionPlayback.Type;

export const SinkAttachment = Schema.Union([
	Schema.TaggedStruct("Detached", {}),
	Schema.TaggedStruct("Attached", {
		webMcp: WebMcpRegistration,
		playback: SessionPlayback,
		boundRoots: Schema.Array(Schema.String),
	}),
]);
export type SinkAttachment = typeof SinkAttachment.Type;

export const DevToolsSessionState = Schema.Struct({
	recording: RecordingMode,
	dispatchPolicy: DispatchPolicy,
	mountedRoots: Schema.Array(Schema.String),
	sink: SinkAttachment,
	lastIngestedSeq: Schema.Int,
	dispatchedCount: Schema.Int,
});
export type DevToolsSessionState = typeof DevToolsSessionState.Type;

// --- Rejections ---

export class SinkNotAttached extends Domain.Rejection("SinkNotAttached", {
	sessionId: SessionId,
}) {}

export class RecordingDisabled extends Domain.Rejection("RecordingDisabled", {
	sessionId: SessionId,
}) {}

export class DispatchNotAllowed extends Domain.Rejection("DispatchNotAllowed", {
	sessionId: SessionId,
}) {}

// --- Events ---

export class RootRegistered extends Domain.Event("RootRegistered", {
	rootPath: Schema.String,
	boundImmediately: Schema.Boolean,
}) {}

export class RootUnregistered extends Domain.Event("RootUnregistered", {
	rootPath: Schema.String,
}) {}

export class DevToolsSinkAttached extends Domain.Event("DevToolsSinkAttached", {
	boundRoots: Schema.Array(Schema.String),
}) {}

export class DevToolsSinkDetached extends Domain.Event("DevToolsSinkDetached", {
	unregisteredWebMcp: Schema.Boolean,
	resumedFromPause: Schema.Boolean,
}) {}

export class RecordingModeChanged extends Domain.Event("RecordingModeChanged", {
	recording: RecordingMode,
}) {}

export class DispatchPolicyChanged extends Domain.Event("DispatchPolicyChanged", {
	dispatchPolicy: DispatchPolicy,
}) {}

export class WebMcpToolsRegistered extends Domain.Event("WebMcpToolsRegistered", {}) {}

export class WebMcpToolsUnregistered extends Domain.Event("WebMcpToolsUnregistered", {}) {}

export class WireFramesIngested extends Domain.Event("WireFramesIngested", {
	acceptedCount: Schema.Int,
	lastIngestedSeq: Schema.Int,
}) {}

export class SessionPausedAtEntry extends Domain.Event("SessionPausedAtEntry", {
	seq: Schema.Int,
}) {}

export class SessionResumedLive extends Domain.Event("SessionResumedLive", {}) {}

export class InstanceMessageDispatched extends Domain.Event("InstanceMessageDispatched", {
	instance: Schema.Int,
	count: Schema.Int,
}) {}

// --- Commands ---

export class RegisterRoot extends Domain.Command("RegisterRoot", {
	input: {
		sessionId: SessionId,
		rootPath: Schema.String,
	},
	events: [RootRegistered],
	rejects: [],
}) {}

export class UnregisterRoot extends Domain.Command("UnregisterRoot", {
	input: {
		sessionId: SessionId,
		rootPath: Schema.String,
	},
	events: [RootUnregistered],
	rejects: [],
}) {}

export class AttachDevToolsSink extends Domain.Command("AttachDevToolsSink", {
	input: { sessionId: SessionId },
	events: [DevToolsSinkAttached],
	rejects: [],
}) {}

export class DetachDevToolsSink extends Domain.Command("DetachDevToolsSink", {
	input: { sessionId: SessionId },
	events: [DevToolsSinkDetached],
	rejects: [],
}) {}

export class SetRecordingMode extends Domain.Command("SetRecordingMode", {
	input: {
		sessionId: SessionId,
		recording: RecordingMode,
	},
	events: [RecordingModeChanged],
	rejects: [],
}) {}

export class SetDispatchPolicy extends Domain.Command("SetDispatchPolicy", {
	input: {
		sessionId: SessionId,
		dispatchPolicy: DispatchPolicy,
	},
	events: [DispatchPolicyChanged],
	rejects: [],
}) {}

export class RegisterWebMcpTools extends Domain.Command("RegisterWebMcpTools", {
	input: { sessionId: SessionId },
	events: [WebMcpToolsRegistered],
	rejects: [SinkNotAttached],
}) {}

export class UnregisterWebMcpTools extends Domain.Command("UnregisterWebMcpTools", {
	input: { sessionId: SessionId },
	events: [WebMcpToolsUnregistered],
	rejects: [],
}) {}

export class IngestWireFrames extends Domain.Command("IngestWireFrames", {
	input: {
		sessionId: SessionId,
		seqs: Schema.Array(Schema.Int),
	},
	events: [WireFramesIngested],
	rejects: [RecordingDisabled],
}) {}

export class PauseAtEntry extends Domain.Command("PauseAtEntry", {
	input: {
		sessionId: SessionId,
		seq: Schema.Int,
	},
	events: [SessionPausedAtEntry],
	rejects: [SinkNotAttached],
}) {}

export class ResumeLive extends Domain.Command("ResumeLive", {
	input: { sessionId: SessionId },
	events: [SessionResumedLive],
	rejects: [],
}) {}

export class DispatchToInstance extends Domain.Command("DispatchToInstance", {
	input: {
		sessionId: SessionId,
		instance: Schema.Int,
	},
	events: [InstanceMessageDispatched],
	rejects: [SinkNotAttached, DispatchNotAllowed],
}) {}

// --- Aggregate ---

export class DevToolsSession extends Domain.Aggregate("DevToolsSession", {
	id: SessionId,
	state: DevToolsSessionState,
	initial: {
		recording: "Enabled",
		dispatchPolicy: "Forbidden",
		mountedRoots: [],
		sink: { _tag: "Detached" },
		lastIngestedSeq: 0,
		dispatchedCount: 0,
	},
	invariants: {
		MonotonicSeq: (s) => s.lastIngestedSeq >= 0,
		BoundRootsAreMounted: (s) => {
			if (s.sink._tag !== "Attached") return true;
			const mounted = new Set(s.mountedRoots);
			return s.sink.boundRoots.every((r) => mounted.has(r));
		},
	},
	transitions: {
		SeqNeverDecreases: ({ before, after }) => after.lastIngestedSeq >= before.lastIngestedSeq,
	},
	commands: [
		RegisterRoot,
		UnregisterRoot,
		AttachDevToolsSink,
		DetachDevToolsSink,
		SetRecordingMode,
		SetDispatchPolicy,
		RegisterWebMcpTools,
		UnregisterWebMcpTools,
		IngestWireFrames,
		PauseAtEntry,
		ResumeLive,
		DispatchToInstance,
	],
	keyOf: (cmd) => cmd.sessionId,
	decide: {
		RegisterRoot: (s, cmd) =>
			s.mountedRoots.includes(cmd.rootPath)
				? []
				: [
						new RootRegistered({
							rootPath: cmd.rootPath,
							boundImmediately: s.sink._tag === "Attached",
						}),
					],
		UnregisterRoot: (s, cmd) =>
			s.mountedRoots.includes(cmd.rootPath) ? [new RootUnregistered({ rootPath: cmd.rootPath })] : [],
		AttachDevToolsSink: (s) =>
			s.sink._tag === "Attached" ? [] : [new DevToolsSinkAttached({ boundRoots: [...s.mountedRoots] })],
		DetachDevToolsSink: (s) =>
			s.sink._tag === "Attached"
				? [
						new DevToolsSinkDetached({
							unregisteredWebMcp: s.sink.webMcp === "Registered",
							resumedFromPause: s.sink.playback._tag === "Paused",
						}),
					]
				: [],
		SetRecordingMode: (s, cmd) =>
			s.recording === cmd.recording ? [] : [new RecordingModeChanged({ recording: cmd.recording })],
		SetDispatchPolicy: (s, cmd) =>
			s.dispatchPolicy === cmd.dispatchPolicy
				? []
				: [new DispatchPolicyChanged({ dispatchPolicy: cmd.dispatchPolicy })],
		RegisterWebMcpTools: (s, cmd) =>
			s.sink._tag !== "Attached"
				? new SinkNotAttached({ sessionId: cmd.sessionId })
				: s.sink.webMcp === "Registered"
					? []
					: [new WebMcpToolsRegistered()],
		UnregisterWebMcpTools: (s) =>
			s.sink._tag === "Attached" && s.sink.webMcp === "Registered" ? [new WebMcpToolsUnregistered()] : [],
		IngestWireFrames: (s, cmd) => {
			if (s.recording === "Disabled") {
				return new RecordingDisabled({ sessionId: cmd.sessionId });
			}
			let lastSeq = s.lastIngestedSeq;
			let acceptedCount = 0;
			for (const seq of cmd.seqs) {
				if (seq > lastSeq) {
					lastSeq = seq;
					acceptedCount += 1;
				}
			}
			return acceptedCount === 0 ? [] : [new WireFramesIngested({ acceptedCount, lastIngestedSeq: lastSeq })];
		},
		PauseAtEntry: (s, cmd) =>
			s.sink._tag !== "Attached"
				? new SinkNotAttached({ sessionId: cmd.sessionId })
				: [new SessionPausedAtEntry({ seq: cmd.seq })],
		ResumeLive: (s) =>
			s.sink._tag === "Attached" && s.sink.playback._tag === "Paused" ? [new SessionResumedLive()] : [],
		DispatchToInstance: (s, cmd) => {
			if (s.sink._tag !== "Attached") {
				return new SinkNotAttached({ sessionId: cmd.sessionId });
			}
			if (s.dispatchPolicy !== "Allowed") {
				return new DispatchNotAllowed({ sessionId: cmd.sessionId });
			}
			return [new InstanceMessageDispatched({ instance: cmd.instance, count: s.dispatchedCount + 1 })];
		},
	},
	evolve: {
		RootRegistered: (s, e) => ({
			...s,
			mountedRoots: s.mountedRoots.includes(e.rootPath) ? s.mountedRoots : [...s.mountedRoots, e.rootPath],
			sink:
				s.sink._tag === "Attached" && e.boundImmediately && !s.sink.boundRoots.includes(e.rootPath)
					? { ...s.sink, boundRoots: [...s.sink.boundRoots, e.rootPath] }
					: s.sink,
		}),
		RootUnregistered: (s, e) => ({
			...s,
			mountedRoots: s.mountedRoots.filter((r) => r !== e.rootPath),
			sink:
				s.sink._tag === "Attached"
					? { ...s.sink, boundRoots: s.sink.boundRoots.filter((r) => r !== e.rootPath) }
					: s.sink,
		}),
		DevToolsSinkAttached: (s, e) => ({
			...s,
			sink: {
				_tag: "Attached" as const,
				webMcp: "Unregistered" as const,
				playback: { _tag: "Live" as const },
				boundRoots: [...e.boundRoots],
			},
		}),
		DevToolsSinkDetached: (s) => ({
			...s,
			sink: { _tag: "Detached" as const },
		}),
		RecordingModeChanged: (s, e) => ({ ...s, recording: e.recording }),
		DispatchPolicyChanged: (s, e) => ({ ...s, dispatchPolicy: e.dispatchPolicy }),
		WebMcpToolsRegistered: (s) =>
			s.sink._tag === "Attached" ? { ...s, sink: { ...s.sink, webMcp: "Registered" as const } } : s,
		WebMcpToolsUnregistered: (s) =>
			s.sink._tag === "Attached" ? { ...s, sink: { ...s.sink, webMcp: "Unregistered" as const } } : s,
		WireFramesIngested: (s, e) => ({
			...s,
			lastIngestedSeq: Math.max(s.lastIngestedSeq, e.lastIngestedSeq),
		}),
		SessionPausedAtEntry: (s, e) =>
			s.sink._tag === "Attached"
				? { ...s, sink: { ...s.sink, playback: { _tag: "Paused" as const, seq: e.seq } } }
				: s,
		SessionResumedLive: (s) =>
			s.sink._tag === "Attached" ? { ...s, sink: { ...s.sink, playback: { _tag: "Live" as const } } } : s,
		InstanceMessageDispatched: (s, e) => ({ ...s, dispatchedCount: e.count }),
	},
}) {}

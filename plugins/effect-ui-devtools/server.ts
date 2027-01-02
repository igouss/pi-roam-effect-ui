// Thin server facet for `igouss.effect-ui-devtools`.
// Delegates ring buffering, session/instance tracking, causal chains, and
// Model diffing directly to `@effect/ui-devtools/Inspector`, persisting only
// `InspectorConfig` in `thingValue` and pushing control requests via Chord
// `events.controlRequested` (zero polling).

import {
	BACKGROUND_CONTEXT,
	defineFacet,
	forbidden,
	invalid,
	type JsonValue,
	reportError,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import * as Inspector from "@effect/ui-devtools/Inspector";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as MessageLog from "effect/ui/MessageLog";
import { runChordEffect } from "../../src/server/index.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	type InspectorConfig,
	type InspectorControlRequest,
	type InspectorControlResult,
	type InspectorPath,
	type InspectorSessionSummary,
	InspectorConfigValue,
	selectPausedSession,
} from "./contract.ts";

type StateWireEntry = Extract<MessageLog.WireEntry, { readonly _tag: "Waiting" | "Mounted" | "Update" }>;

const MESSAGE_TAGS = new Set(["Waiting", "Mounted", "Update", "Failed", "LayerFailed"]);
const COMMAND_TAGS = new Set([
	"CommandStarted",
	"CommandAwaiting",
	"CommandEnded",
	"CommandInterrupted",
	"CommandDropped",
]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CONTROL_TIMEOUT_MS = 5_000;

function isStateWireEntry(entry: MessageLog.WireEntry | Inspector.Outside): entry is StateWireEntry {
	return entry._tag === "Waiting" || entry._tag === "Mounted" || entry._tag === "Update";
}

function entryInstance(entry: MessageLog.WireEntry): number | undefined {
	return "instance" in entry && typeof entry.instance === "number" ? entry.instance : undefined;
}

function requireInBufferEntry(session: Inspector.Session, seq: number): MessageLog.WireEntry {
	const entry = session.resolve(seq);
	if (entry._tag === "Outside") {
		throw invalid("params", `Effect UI entry #${String(seq)} is outside the buffer.`);
	}
	return entry;
}

function requireStateEntry(session: Inspector.Session, seq: number): StateWireEntry {
	const entry = requireInBufferEntry(session, seq);
	if (!isStateWireEntry(entry)) {
		throw invalid("params", `Effect UI entry #${String(seq)} (${entry._tag}) does not carry a Model state.`);
	}
	return entry;
}

function resolveInstanceStateAt(session: Inspector.Session, instance: number, at: number): StateWireEntry {
	const entry = requireInBufferEntry(session, at);
	if (isStateWireEntry(entry) && entry.instance === instance) return entry;
	const prior = session
		.entries()
		.findLast((e): e is StateWireEntry => e.seq <= at && isStateWireEntry(e) && e.instance === instance);
	if (prior === undefined) {
		throw invalid(
			"params",
			`No recorded Model state for Effect UI instance ${String(instance)} at or before entry #${String(at)}.`,
		);
	}
	return prior;
}

interface SessionMeta {
	app: string | null;
	connected: boolean;
	pausedAtSeq: number | null;
	webMcpRegistered: boolean;
	lastIngestedSeq: number;
}

function selectPath(value: unknown, path: InspectorPath | undefined): unknown {
	if (path === undefined || path.length === 0) return value;
	let cur: unknown = value;
	for (const seg of path) {
		if (typeof seg === "string" && FORBIDDEN_KEYS.has(seg)) {
			throw invalid("params", `Forbidden path segment "${seg}"`);
		}
		if (cur === null || typeof cur !== "object") return undefined;
		cur = (cur as Record<string | number, unknown>)[seg];
	}
	return cur;
}

export default defineFacet((host) => {
	const inspector = Inspector.make({ size: 1_000 });
	const sessionMeta = new Map<string, SessionMeta>();
	const pendingControls = new Map<string, Deferred.Deferred<InspectorControlResult>>();
	const controlEmitters = new Set<(req: InspectorControlRequest) => void>();
	const statePublishers = new Set<() => void>();

	const broadcastState = () => {
		for (const publish of statePublishers) publish();
	};
	const broadcastControl = (req: InspectorControlRequest) => {
		for (const emit of controlEmitters) emit(req);
	};

	const ensureMeta = (id: string): SessionMeta => {
		let m = sessionMeta.get(id);
		if (m === undefined) {
			m = { app: null, connected: false, pausedAtSeq: null, webMcpRegistered: false, lastIngestedSeq: 0 };
			sessionMeta.set(id, m);
		}
		return m;
	};

	const EMPTY_META: SessionMeta = {
		app: null,
		connected: false,
		pausedAtSeq: null,
		webMcpRegistered: false,
		lastIngestedSeq: 0,
	};

	const buildSummaries = (): InspectorSessionSummary[] => {
		const ids = new Set<string>(sessionMeta.keys());
		for (const s of inspector.sessions()) ids.add(s.id);
		const out: InspectorSessionSummary[] = [];
		for (const id of ids) {
			const s = inspector.sessions().find((x) => x.id === id);
			const m = sessionMeta.get(id) ?? EMPTY_META;
			out.push({
				id,
				app: s?.app ?? m.app,
				instanceCount: s?.instanceCount() ?? 0,
				entryCount: s?.entries().length ?? 0,
				lastIngestedSeq: m.lastIngestedSeq,
				connected: m.connected,
				pausedAtSeq: m.pausedAtSeq,
				webMcpRegistered: m.webMcpRegistered,
			});
		}
		return out;
	};

	const resolveSession = (sessionId?: string): Inspector.Session => {
		const sessions = inspector.sessions();
		if (sessionId !== undefined) {
			const found = sessions.find((s) => s.id === sessionId);
			if (found === undefined) {
				if (sessionMeta.has(sessionId)) {
					throw invalid(
						"params",
						`Effect UI session "${sessionId}" is connected, but no timeline entries have been streamed yet (enable "Stream timeline to server" in Effect UI Inspector).`,
					);
				}
				throw invalid("params", `Effect UI session "${sessionId}" was not found.`);
			}
			return found;
		}
		const connected = sessions.findLast((s) => sessionMeta.get(s.id)?.connected === true);
		const picked = connected ?? sessions.at(-1);
		if (picked === undefined) {
			const connectedMeta = [...sessionMeta.entries()].findLast(([, m]) => m.connected);
			if (connectedMeta !== undefined) {
				throw invalid(
					"params",
					`Effect UI session "${connectedMeta[0]}" is connected, but no timeline entries have been streamed yet (enable "Stream timeline to server" in Effect UI Inspector).`,
				);
			}
			throw invalid("params", "No active Effect UI session recorded yet.");
		}
		return picked;
	};

	thingServer(host, EffectUiInspector, {
		values: [InspectorConfigValue],

		making: async ({ thing }, ctx) => {
			await InspectorConfigValue.start(thing, DEFAULT_INSPECTOR_CONFIG, ctx);
		},

		implement: ({ thing, self }) => {
			const cfgAt = InspectorConfigValue.at(self, thing);
			const sessionsState = self.writable<InspectorSessionSummary[]>(buildSummaries());
			const controlEvents = self.events<InspectorControlRequest>();

			const publishLocal = () => {
				sessionsState.set(buildSummaries());
			};
			const emitLocal = (req: InspectorControlRequest) => {
				controlEvents.emit(req);
			};

			self.open(
				async () => {
					statePublishers.add(publishLocal);
					controlEmitters.add(emitLocal);
					publishLocal();
					return true;
				},
				() => {
					statePublishers.delete(publishLocal);
					controlEmitters.delete(emitLocal);
					if (controlEmitters.size === 0 && pendingControls.size > 0) {
						for (const [id, deferred] of pendingControls.entries()) {
							Effect.runSync(
								Deferred.succeed(deferred, {
									id,
									ok: false,
									error: "Effect UI Inspector server closed.",
								}),
							);
						}
						pendingControls.clear();
					}
				},
			);

			const currentConfig = (): InspectorConfig => cfgAt.value.value ?? DEFAULT_INSPECTOR_CONFIG;

			return {
				config: () => cfgAt.value,
				sessions: () => self.derive([sessionsState], ([v]) => v),
				pausedAtSeq: () =>
					self.derive(
						[sessionsState],
						([summaries]) => summaries.findLast((s) => s.pausedAtSeq !== null)?.pausedAtSeq ?? null,
					),
				lastIngestedSeq: () =>
					self.derive([sessionsState], ([summaries]) =>
						summaries.reduce((acc, s) => Math.max(acc, s.lastIngestedSeq), 0),
					),
				controlRequested: () => controlEvents,

				configure: async (patch, ctx) => {
					let next: InspectorConfig = currentConfig();
					await cfgAt.update((cur) => {
						next = {
							recordingEnabled: patch.recordingEnabled ?? cur.recordingEnabled,
							streamingEnabled: patch.streamingEnabled ?? cur.streamingEnabled,
							dispatchAllowed: patch.dispatchAllowed ?? cur.dispatchAllowed,
						};
						return next;
					}, ctx);
					return next;
				},

				ingestWireBatch: async ({ session, app, batch }) => {
					const cfg = currentConfig();
					const m = ensureMeta(session);
					if (app !== undefined) m.app = app;
					m.connected = true;
					if (!cfg.recordingEnabled) {
						return { acceptedCount: 0, lastIngestedSeq: m.lastIngestedSeq };
					}
					const wireEntries: MessageLog.WireEntry[] = [];
					for (const raw of batch) {
						if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
						const rec = raw as Record<string, unknown>;
						if (typeof rec._tag !== "string" || typeof rec.seq !== "number") continue;
						const entry = ({ ...rec, session } as unknown) as MessageLog.WireEntry;
						wireEntries.push(entry);
						if (rec.seq > m.lastIngestedSeq) m.lastIngestedSeq = rec.seq;
					}
					if (wireEntries.length > 0) {
						try {
							inspector.ingest(wireEntries);
						} catch (err) {
							reportError("effect-ui-devtools: inspector.ingest failed", err, BACKGROUND_CONTEXT);
							throw invalid(
								"args",
								`Malformed Effect UI wire batch: ${err instanceof Error ? err.message : String(err)}`,
							);
						}
					}
					broadcastState();
					return { acceptedCount: wireEntries.length, lastIngestedSeq: m.lastIngestedSeq };
				},

				reportSessionMeta: async (input) => {
					const m = ensureMeta(input.session);
					if (input.app !== undefined) m.app = input.app;
					m.connected = input.connected;
					if (input.pausedAtSeq !== undefined) m.pausedAtSeq = input.pausedAtSeq;
					if (input.webMcpRegistered !== undefined) m.webMcpRegistered = input.webMcpRegistered;
					broadcastState();
					return { ok: true };
				},

				clearSession: async ({ session }) => {
					inspector.sessions().find((s) => s.id === session)?.clear();
					const m = sessionMeta.get(session);
					if (m !== undefined) {
						m.lastIngestedSeq = 0;
						m.pausedAtSeq = null;
					}
					broadcastState();
					return { ok: true };
				},

				listSessions: async () => buildSummaries(),

				listInstances: async ({ session }) => {
					const s = resolveSession(session);
					return s.instances();
				},

				listEntries: async ({ session, instance, filter, tag, after, limit }) => {
					const s = resolveSession(session);
					let rows = s.entries();
					if (instance !== undefined) {
						rows = rows.filter((e) => entryInstance(e) === instance);
					}
					if (filter === "messages") rows = rows.filter((e) => MESSAGE_TAGS.has(e._tag));
					else if (filter === "commands") rows = rows.filter((e) => COMMAND_TAGS.has(e._tag));
					if (tag !== undefined) {
						rows = rows.filter((e) => {
							const msg = (e as { readonly message?: { readonly _tag?: string } }).message;
							return e._tag === tag || msg?._tag === tag;
						});
					}
					if (after !== undefined) rows = rows.filter((e) => e.seq > after);
					if (limit !== undefined && limit >= 0) rows = rows.slice(-limit);
					return rows as unknown as JsonValue[];
				},

				countEntries: async ({ session, instance }) => {
					const s = resolveSession(session);
					const entries =
						instance === undefined
							? s.entries()
							: s.entries().filter((e) => entryInstance(e) === instance);
					return {
						total: entries.length,
						messages: entries.filter((e) => MESSAGE_TAGS.has(e._tag)).length,
						commands: entries.filter((e) => COMMAND_TAGS.has(e._tag)).length,
					};
				},

				getEntry: async ({ session, seq, path }) => {
					const s = resolveSession(session);
					const resolved = requireInBufferEntry(s, seq);
					return (selectPath(resolved, path) ?? null) as JsonValue;
				},

				getChain: async ({ session, seq }) => {
					const s = resolveSession(session);
					return {
						seq,
						back: s.back(seq),
						forward: s.forward(seq),
					};
				},

				getState: async ({ session, instance, at, path }) => {
					const s = resolveSession(session);
					if (at !== undefined) {
						const stateEntry = resolveInstanceStateAt(s, instance, at);
						return (selectPath(stateEntry.model, path) ?? null) as JsonValue;
					}
					const st = s.state(instance);
					if (st === undefined) {
						throw invalid("params", `Effect UI instance ${String(instance)} was not found.`);
					}
					return (selectPath(st.model, path) ?? null) as JsonValue;
				},

				diffState: async ({ session, seq, from }) => {
					const s = resolveSession(session);
					const target = requireStateEntry(s, seq);
					const afterModel = target.model as JsonValue;
					let beforeModel: JsonValue = null;
					if (from !== undefined) {
						beforeModel = requireStateEntry(s, from).model as JsonValue;
					} else {
						const prev = s.previous(seq);
						if (prev !== undefined && prev.model === undefined) {
							throw invalid(
								"params",
								`Previous Model state entry #${String(prev.seq)} is outside the buffer.`,
							);
						}
						beforeModel = (prev?.model as JsonValue | undefined) ?? null;
					}
					return Inspector.diff(beforeModel, afterModel).map((change) => ({
						kind: change.kind,
						path: change.path,
						...(change.before !== undefined ? { before: change.before as JsonValue } : {}),
						...(change.after !== undefined ? { after: change.after as JsonValue } : {}),
					}));
				},

				findInstances: async ({ session, selector }) => {
					const s = resolveSession(session);
					return s.find(selector);
				},

				requestControl: async (input, ctx) => {
					const cfg = currentConfig();
					if (input.kind === "dispatch" && !cfg.dispatchAllowed) {
						throw forbidden("Dispatch is disabled. Enable it in Effect UI Inspector settings first.");
					}
					const metaList = [...sessionMeta.entries()].map(([id, m]) => ({
						id,
						connected: m.connected,
						pausedAtSeq: m.pausedAtSeq,
					}));
					const sessionId =
						input.session ??
						(input.kind === "resume"
							? selectPausedSession(metaList, { connectedOnly: true })?.id
							: undefined) ??
						[...sessionMeta.entries()].findLast(([, m]) => m.connected)?.[0];
					if (sessionId === undefined || sessionMeta.get(sessionId)?.connected !== true) {
						throw invalid("params", "No active Effect UI DevTools sink is attached for this session.");
					}

					const id = uuidv7();
					const createdAt = Date.now();
					let req: InspectorControlRequest;
					switch (input.kind) {
						case "show-entry":
							req = { id, session: sessionId, kind: "show-entry", seq: input.seq, createdAt };
							break;
						case "resume":
							req = { id, session: sessionId, kind: "resume", createdAt };
							break;
						case "dispatch":
							req = {
								id,
								session: sessionId,
								kind: "dispatch",
								instance: input.instance,
								messages: input.messages,
								createdAt,
							};
							break;
					}

					const reply = await runChordEffect(
						ctx,
						Effect.gen(function* () {
							const deferred = yield* Deferred.make<InspectorControlResult>();
							pendingControls.set(id, deferred);
							yield* Effect.addFinalizer(() => Effect.sync(() => pendingControls.delete(id)));
							broadcastControl(req);
							return yield* Deferred.await(deferred).pipe(
								Effect.timeoutOrElse({
									duration: Duration.millis(CONTROL_TIMEOUT_MS),
									orElse: () =>
										Effect.succeed<InspectorControlResult>({
											id,
											ok: false,
											error: `Control request "${input.kind}" timed out after ${String(CONTROL_TIMEOUT_MS)}ms.`,
										}),
								}),
							);
						}).pipe(Effect.scoped),
					);

					if (reply.ok) {
						const m = ensureMeta(sessionId);
						if (input.kind === "show-entry") m.pausedAtSeq = input.seq;
						if (input.kind === "resume") m.pausedAtSeq = null;
						broadcastState();
					}
					return reply;
				},

				replyControlResult: async (result) => {
					const deferred = pendingControls.get(result.id);
					if (deferred !== undefined) {
						pendingControls.delete(result.id);
						Effect.runSync(Deferred.succeed(deferred, result));
					}
					return { ok: true };
				},
			};
		},
	});
});

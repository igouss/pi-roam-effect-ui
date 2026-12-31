// Explicit immutable `Ref`-backed Inspector session state machine for `igouss.effect-ui-devtools`.

import { invalid, type JsonValue } from "@earendil-works/pi-roam/v1";
import * as Inspector from "@effect/ui-devtools/Inspector";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as MessageLog from "effect/ui/MessageLog";
import { makeState, modifyState, getState as readRefState, updateState } from "../../src/state.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	type InspectorConfig,
	type InspectorConfigPatch,
	type InspectorControlRequest,
	type InspectorControlResult,
	type InspectorSessionSummary,
} from "./contract.ts";
import {
	asWireEntry,
	isRecord,
	queryCountEntries,
	queryDiffState,
	queryGetChain,
	queryGetEntry,
	queryGetState,
	queryListEntries,
	queryListInstances,
	toJson,
} from "./inspector-queries.ts";
import type {
	InspectorBackend,
	InspectorBackendOptions,
	InspectorBackendState,
	InspectorStateSnapshot,
	PendingControl,
	SessionPlayback,
	SessionRecord,
	WebMcpStatus,
} from "./inspector-types.ts";
import { messages } from "./messages.ts";

export type { InspectorBackend, InspectorBackendOptions, InspectorStateSnapshot };

const INSPECTOR_RING_SIZE = 2_000;
const CONTROL_TIMEOUT_MS = 8_000;

const makeDefaultSession = (id: string, app?: string | undefined): SessionRecord => ({
	_tag: "Disconnected",
	id,
	app: app ?? null,
	lastIngestedSeq: 0,
	acceptedCount: 0,
});

const notifyListeners = (listeners: ReadonlyArray<() => void>): void => {
	for (const listener of listeners) {
		listener();
	}
};

export const createInspectorBackend = (options?: InspectorBackendOptions): InspectorBackend => {
	const inspector = Inspector.make({ size: options?.size ?? INSPECTOR_RING_SIZE });
	const controlTimeoutMs = options?.controlTimeoutMs ?? CONTROL_TIMEOUT_MS;
	const stateRef = makeState<InspectorBackendState>({
		config: { ...(options?.initialConfig ?? DEFAULT_INSPECTOR_CONFIG) },
		sessions: new Map(),
		pending: new Map(),
		listeners: new Set(),
		controlListeners: new Set(),
		nextControlId: 1,
	});

	const listSessions = (): InspectorSessionSummary[] => {
		const state = readRefState(stateRef);
		const byId = new Map<string, Inspector.Session>();
		for (const session of inspector.sessions()) {
			byId.set(session.id, session);
		}
		const orderedIds = [...new Set([...state.sessions.keys(), ...byId.keys()])];
		return orderedIds.map((id) => {
			const record = state.sessions.get(id);
			const session = byId.get(id);
			const connected = record?._tag === "Connected";
			return {
				id,
				app: session?.app ?? record?.app ?? null,
				instanceCount: session?.instanceCount() ?? 0,
				entryCount: session?.entries().length ?? 0,
				lastIngestedSeq: record?.lastIngestedSeq ?? 0,
				connected,
				pausedAtSeq: record?._tag === "Connected" && record.playback._tag === "Paused" ? record.playback.seq : null,
				webMcpRegistered: record?._tag === "Connected" && record.webMcp === "Registered",
			};
		});
	};

	const snapshot = (): InspectorStateSnapshot => {
		const state = readRefState(stateRef);
		const sessions = listSessions();
		let pausedAtSeq: number | null = null;
		let lastIngestedSeq = 0;
		for (const s of sessions) {
			if (s.pausedAtSeq !== null && pausedAtSeq === null) {
				pausedAtSeq = s.pausedAtSeq;
			}
			if (s.lastIngestedSeq > lastIngestedSeq) {
				lastIngestedSeq = s.lastIngestedSeq;
			}
		}
		return { config: state.config, sessions, pausedAtSeq, lastIngestedSeq };
	};

	const resolveSessionId = (sessionId?: string | undefined): string => {
		const state = readRefState(stateRef);
		if (sessionId !== undefined && sessionId !== "") {
			const hasMeta = state.sessions.has(sessionId);
			const hasInspector = inspector.sessions().some((s) => s.id === sessionId);
			if (!hasMeta && !hasInspector) {
				throw invalid("args", `Effect UI session "${sessionId}" was not found.`, {
					message: messages.message("errSessionNotFound", sessionId),
				});
			}
			return sessionId;
		}
		const sessions = listSessions();
		for (let i = sessions.length - 1; i >= 0; i -= 1) {
			const candidate = sessions[i];
			if (candidate?.connected) return candidate.id;
		}
		const last = sessions.at(-1);
		if (last === undefined) {
			throw invalid("args", `Effect UI session "" was not found.`, {
				message: messages.message("errSessionNotFound", ""),
			});
		}
		return last.id;
	};

	const getInspectorSession = (sessionId?: string | undefined): { id: string; session: Inspector.Session } => {
		const id = resolveSessionId(sessionId);
		const found = inspector.sessions().find((s) => s.id === id);
		if (found === undefined) {
			throw invalid("args", `Effect UI session "${id}" was not found.`, {
				message: messages.message("errSessionNotFound", id),
			});
		}
		return { id, session: found };
	};

	const syncConfig = (nextConfig: InspectorConfig): void => {
		const listeners = modifyState(stateRef, (state): readonly [readonly (() => void)[], InspectorBackendState] => {
			if (
				state.config.recordingEnabled === nextConfig.recordingEnabled &&
				state.config.streamingEnabled === nextConfig.streamingEnabled &&
				state.config.dispatchAllowed === nextConfig.dispatchAllowed
			) {
				return [[], state];
			}
			return [[...state.listeners], { ...state, config: { ...nextConfig } }];
		});
		notifyListeners(listeners);
	};

	const configure = (patch: InspectorConfigPatch): InspectorConfig => {
		const { next, listeners } = modifyState(
			stateRef,
			(
				state,
			): readonly [
				{ readonly next: InspectorConfig; readonly listeners: readonly (() => void)[] },
				InspectorBackendState,
			] => {
				const next: InspectorConfig = {
					recordingEnabled: patch.recordingEnabled ?? state.config.recordingEnabled,
					streamingEnabled: patch.streamingEnabled ?? state.config.streamingEnabled,
					dispatchAllowed: patch.dispatchAllowed ?? state.config.dispatchAllowed,
				};
				return [
					{ next, listeners: [...state.listeners] },
					{ ...state, config: next },
				];
			},
		);
		notifyListeners(listeners);
		return next;
	};

	const ingestWireBatch: InspectorBackend["ingestWireBatch"] = ({ session, app, batch }) => {
		const currentState = readRefState(stateRef);
		if (!currentState.config.recordingEnabled) {
			throw invalid("args", "Recording is disabled in Effect UI Inspector settings.", {
				message: messages.message("statusRecordingOff"),
			});
		}
		const existing = currentState.sessions.get(session) ?? makeDefaultSession(session, app);
		const wireEntries: MessageLog.WireEntry[] = [];
		let acceptedCount = 0;
		let nextLastSeq = existing.lastIngestedSeq;

		for (const item of batch) {
			const entry = asWireEntry(item);
			if (entry === undefined) continue;
			if (entry.session !== session) continue;
			if (entry.seq <= nextLastSeq) continue;
			wireEntries.push(entry);
			nextLastSeq = entry.seq;
			acceptedCount += 1;
		}

		if (wireEntries.length > 0) {
			inspector.ingest(wireEntries);
			const listeners = modifyState(stateRef, (state): readonly [readonly (() => void)[], InspectorBackendState] => {
				const sessions = new Map(state.sessions);
				const latest = sessions.get(session) ?? makeDefaultSession(session, app);
				sessions.set(session, {
					...latest,
					app: latest.app ?? app ?? null,
					lastIngestedSeq: Math.max(latest.lastIngestedSeq, nextLastSeq),
					acceptedCount: latest.acceptedCount + acceptedCount,
				});
				return [[...state.listeners], { ...state, sessions }];
			});
			notifyListeners(listeners);
		}

		const latest = readRefState(stateRef).sessions.get(session);
		return { acceptedCount, lastIngestedSeq: latest?.lastIngestedSeq ?? nextLastSeq };
	};

	const clearSession = (sessionId: string): { readonly ok: boolean } => {
		const { id, session } = getInspectorSession(sessionId);
		session.clear();
		const listeners = modifyState(stateRef, (state): readonly [readonly (() => void)[], InspectorBackendState] => {
			const record = state.sessions.get(id);
			if (record === undefined || record._tag !== "Connected" || record.playback._tag !== "Paused") {
				return [[...state.listeners], state];
			}
			const sessions = new Map(state.sessions);
			sessions.set(id, { ...record, playback: { _tag: "Live" } });
			return [[...state.listeners], { ...state, sessions }];
		});
		notifyListeners(listeners);
		return { ok: true };
	};

	const listInstances = (sessionId?: string | undefined): JsonValue[] =>
		queryListInstances(getInspectorSession(sessionId).session);

	const listEntries: InspectorBackend["listEntries"] = ({ session: sessionId, ...rest }) =>
		queryListEntries(getInspectorSession(sessionId).session, rest);

	const countEntries: InspectorBackend["countEntries"] = ({ session: sessionId, instance }) =>
		queryCountEntries(getInspectorSession(sessionId).session, instance);

	const getEntry: InspectorBackend["getEntry"] = ({ session: sessionId, seq, path }) =>
		queryGetEntry(getInspectorSession(sessionId).session, seq, path);

	const getChain: InspectorBackend["getChain"] = ({ session: sessionId, seq }) =>
		queryGetChain(getInspectorSession(sessionId).session, seq);

	const getState: InspectorBackend["getState"] = ({ session: sessionId, instance, at, path }) =>
		queryGetState(getInspectorSession(sessionId).session, instance, at, path);

	const diffState: InspectorBackend["diffState"] = ({ session: sessionId, seq, from }) =>
		queryDiffState(getInspectorSession(sessionId).session, seq, from);

	const findInstances: InspectorBackend["findInstances"] = ({ session: sessionId, selector }) => {
		const id = resolveSessionId(sessionId);
		const record = readRefState(stateRef).sessions.get(id);
		const needle = selector.trim().toLowerCase();
		const session = inspector.sessions().find((s) => s.id === id);
		if (record?._tag === "Connected" && record.instancesDom.length > 0) {
			const matches = record.instancesDom.filter((item) => {
				if (!isRecord(item)) return false;
				const tag = typeof item.tag === "string" ? item.tag.toLowerCase() : "";
				const path = typeof item.path === "string" ? item.path.toLowerCase() : "";
				const component = typeof item.component === "string" ? item.component.toLowerCase() : "";
				return needle === "" || tag === needle || path.includes(needle) || component.includes(needle);
			});
			return toJson({ total: matches.length, matches: matches.slice(0, 20) });
		}
		const found = session?.find(selector) ?? [];
		return toJson({
			total: found.length,
			matches: found.slice(0, 20).map((s) => ({
				instance: s.instance,
				path: s.path,
				component: s.component,
			})),
		});
	};

	const getPicked = (sessionId?: string | undefined): JsonValue | null => {
		const id = resolveSessionId(sessionId);
		const record = readRefState(stateRef).sessions.get(id);
		return record?._tag === "Connected" ? record.picked : null;
	};

	const reportSessionMeta: InspectorBackend["reportSessionMeta"] = ({
		session,
		app,
		connected,
		pausedAtSeq,
		webMcpRegistered,
		picked,
		instancesDom,
	}) => {
		const listeners = modifyState(stateRef, (state): readonly [readonly (() => void)[], InspectorBackendState] => {
			const prev = state.sessions.get(session) ?? makeDefaultSession(session, app);
			const sessions = new Map(state.sessions);
			if (!connected) {
				sessions.set(session, {
					_tag: "Disconnected",
					id: session,
					app: prev.app ?? app ?? null,
					lastIngestedSeq: prev.lastIngestedSeq,
					acceptedCount: prev.acceptedCount,
				});
			} else {
				const prevPlayback: SessionPlayback = prev._tag === "Connected" ? prev.playback : { _tag: "Live" };
				const playback: SessionPlayback =
					pausedAtSeq === undefined
						? prevPlayback
						: pausedAtSeq === null
							? { _tag: "Live" }
							: { _tag: "Paused", seq: pausedAtSeq };
				const prevWebMcp: WebMcpStatus = prev._tag === "Connected" ? prev.webMcp : "Unregistered";
				const webMcp: WebMcpStatus =
					webMcpRegistered === undefined ? prevWebMcp : webMcpRegistered ? "Registered" : "Unregistered";
				sessions.set(session, {
					_tag: "Connected",
					id: session,
					app: prev.app ?? app ?? null,
					lastIngestedSeq: prev.lastIngestedSeq,
					acceptedCount: prev.acceptedCount,
					webMcp,
					playback,
					picked: picked !== undefined ? picked : prev._tag === "Connected" ? prev.picked : null,
					instancesDom:
						instancesDom !== undefined ? instancesDom : prev._tag === "Connected" ? prev.instancesDom : [],
				});
			}
			return [[...state.listeners], { ...state, sessions }];
		});
		notifyListeners(listeners);
		return { ok: true };
	};

	const requestControl: InspectorBackend["requestControl"] = async ({
		session: sessionId,
		kind,
		seq,
		instance,
		messages: dispatchMessages,
	}) => {
		const requestControlState = readRefState(stateRef);
		if (kind === "dispatch" && !requestControlState.config.dispatchAllowed) {
			throw invalid("args", "Dispatch is disabled. Enable it in Effect UI Inspector settings first.", {
				message: messages.message("errDispatchDisabled"),
			});
		}
		const id = resolveSessionId(sessionId);
		const record = requestControlState.sessions.get(id);
		if (record === undefined || record._tag !== "Connected") {
			throw invalid("args", "No active Effect UI DevTools sink is attached for this session.", {
				message: messages.message("errSinkDetached"),
			});
		}
		const reqId = modifyState(stateRef, (current): readonly [string, InspectorBackendState] => [
			`ctl-${String(current.nextControlId)}`,
			{ ...current, nextControlId: current.nextControlId + 1 },
		]);
		const request: InspectorControlRequest = {
			id: reqId,
			session: id,
			kind,
			...(seq !== undefined ? { seq } : {}),
			...(instance !== undefined ? { instance } : {}),
			...(dispatchMessages !== undefined ? { messages: [...dispatchMessages] } : {}),
			createdAt: Date.now(),
		};
		const deferred = Deferred.makeUnsafe<JsonValue, Error>();
		updateState(stateRef, (current) => {
			const pending = new Map(current.pending);
			pending.set(reqId, { request, deferred });
			return { ...current, pending };
		});
		const controlListeners = [...readRefState(stateRef).controlListeners];
		for (const listener of controlListeners) {
			listener(request);
		}
		return await Effect.runPromise(
			Deferred.await(deferred).pipe(
				Effect.timeoutOption(Duration.millis(controlTimeoutMs)),
				Effect.flatMap(
					Option.match({
						onNone: () =>
							Effect.fail(
								invalid("args", "No active Effect UI DevTools sink is attached for this session.", {
									message: messages.message("errSinkDetached"),
								}),
							),
						onSome: Effect.succeed,
					}),
				),
				Effect.ensuring(
					Effect.sync(() => {
						updateState(stateRef, (current) => {
							if (!current.pending.has(reqId)) return current;
							const pending = new Map(current.pending);
							pending.delete(reqId);
							return { ...current, pending };
						});
					}),
				),
			),
		);
	};

	const subscribeControlRequests = (listener: (request: InspectorControlRequest) => void): (() => void) => {
		updateState(stateRef, (state) => {
			const controlListeners = new Set(state.controlListeners);
			controlListeners.add(listener);
			return { ...state, controlListeners };
		});
		return () => {
			updateState(stateRef, (state) => {
				if (!state.controlListeners.has(listener)) return state;
				const controlListeners = new Set(state.controlListeners);
				controlListeners.delete(listener);
				return { ...state, controlListeners };
			});
		};
	};

	const replyControlResult = ({ id, ok, result, error }: InspectorControlResult): { readonly ok: boolean } => {
		const { item, listeners } = modifyState(
			stateRef,
			(
				state,
			): readonly [
				{ readonly item: PendingControl | undefined; readonly listeners: readonly (() => void)[] },
				InspectorBackendState,
			] => {
				const found = state.pending.get(id);
				if (found === undefined) {
					return [{ item: undefined, listeners: [] }, state];
				}
				const pending = new Map(state.pending);
				pending.delete(id);
				if (!ok) {
					return [
						{ item: found, listeners: [] },
						{ ...state, pending },
					];
				}
				const sessions = new Map(state.sessions);
				const record = sessions.get(found.request.session);
				if (record?._tag === "Connected") {
					if (found.request.kind === "show-entry" && found.request.seq !== undefined) {
						sessions.set(found.request.session, {
							...record,
							playback: { _tag: "Paused", seq: found.request.seq },
						});
					} else if (found.request.kind === "resume") {
						sessions.set(found.request.session, {
							...record,
							playback: { _tag: "Live" },
						});
					}
				}
				return [
					{ item: found, listeners: [...state.listeners] },
					{ ...state, pending, sessions },
				];
			},
		);

		if (item === undefined) return { ok: false };
		if (ok) {
			notifyListeners(listeners);
			Deferred.doneUnsafe(item.deferred, Exit.succeed(result ?? { ok: true }));
		} else {
			Deferred.doneUnsafe(item.deferred, Exit.fail(invalid("args", error ?? "Control request failed.")));
		}
		return { ok: true };
	};

	const dispose = (): void => {
		const pendingItems = modifyState(
			stateRef,
			(state): readonly [readonly PendingControl[], InspectorBackendState] => [
				[...state.pending.values()],
				{
					...state,
					pending: new Map(),
					listeners: new Set(),
				},
			],
		);
		for (const item of pendingItems) {
			Deferred.doneUnsafe(
				item.deferred,
				Exit.fail(
					invalid("args", "No active Effect UI DevTools sink is attached for this session.", {
						message: messages.message("errSinkDetached"),
					}),
				),
			);
		}
	};

	return {
		inspector,
		snapshot,
		subscribe: (listener) => {
			updateState(stateRef, (state) => {
				const listeners = new Set(state.listeners);
				listeners.add(listener);
				return { ...state, listeners };
			});
			return () => {
				updateState(stateRef, (state) => {
					if (!state.listeners.has(listener)) return state;
					const listeners = new Set(state.listeners);
					listeners.delete(listener);
					return { ...state, listeners };
				});
			};
		},
		syncConfig,
		configure,
		ingestWireBatch,
		clearSession,
		listSessions,
		listInstances,
		listEntries,
		countEntries,
		getEntry,
		getChain,
		getState,
		diffState,
		findInstances,
		getPicked,
		reportSessionMeta,
		requestControl,
		subscribeControlRequests,
		replyControlResult,
		dispose,
	};
};

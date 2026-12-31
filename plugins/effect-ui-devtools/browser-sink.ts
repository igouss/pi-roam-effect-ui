// Browser DevTools sink for `igouss.effect-ui-devtools`: buffers raw history,
// encodes & replays `WireEntry` batches, and runs control requests over `/chord`.

import { BACKGROUND_CONTEXT, type Context as ChordContext, type JsonValue } from "@earendil-works/pi-roam/v1";
import * as Inspector from "@effect/ui-devtools/Inspector";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import type { EffectUiDebugSink } from "../../src/services/logging.ts";
import { getState, makeState, modifyState, updateState } from "../../src/state.ts";
import { DEFAULT_INSPECTOR_CONFIG, type InspectorConfig, type InspectorControlRequest } from "./contract.ts";
import {
	createWebMcpBridge,
	detectModelContext,
	type ModelContextLike,
	type WebMcpBridgeController,
} from "./webmcp.ts";

export interface InspectorStreamCapability {
	readonly ingestWireBatch: (
		input: { readonly session: string; readonly app?: string | undefined; readonly batch: ReadonlyArray<JsonValue> },
		ctx: ChordContext,
	) => Promise<{ readonly acceptedCount: number; readonly lastIngestedSeq: number }>;
	readonly replyControlResult: (
		input: {
			readonly id: string;
			readonly ok: boolean;
			readonly result?: JsonValue | undefined;
			readonly error?: string | undefined;
		},
		ctx: ChordContext,
	) => Promise<{ readonly ok: boolean }>;
	readonly reportSessionMeta: (
		input: {
			readonly session: string;
			readonly app?: string | undefined;
			readonly connected: boolean;
			readonly pausedAtSeq?: number | null | undefined;
			readonly webMcpRegistered?: boolean | undefined;
		},
		ctx: ChordContext,
	) => Promise<{ readonly ok: boolean }>;
}

export interface BrowserDevToolsConnection {
	readonly config: InspectorConfig;
	readonly streamCap: InspectorStreamCapability | undefined;
}

export interface BrowserDevToolsSinkOptions {
	readonly id?: string | undefined;
	readonly app?: string | undefined;
	readonly size?: number | undefined;
	readonly modelContext?: ModelContextLike | undefined;
}

interface RawInstanceSnapshot {
	readonly path: string;
	readonly props: unknown;
	readonly model: unknown;
	readonly queries?: Record<string, unknown> | undefined;
	readonly unmounted?: number | undefined;
}

interface SessionHistoryState {
	readonly base: ReadonlyMap<number, RawInstanceSnapshot>;
	readonly entries: ReadonlyArray<MessageLog.Entry>;
	readonly floor: number;
}
type WireEntry = MessageLog.WireEntry;
type WireBatchEntry = readonly [string, ReadonlyArray<WireEntry>];
type ForwardPlan = {
	readonly accepted: boolean;
	readonly streamCap: InspectorStreamCapability | undefined;
	readonly bySession: ReadonlyArray<WireBatchEntry>;
};
type ConnInfo = {
	readonly sessions: ReadonlyArray<readonly [string, number | null]>;
	readonly replay: ReadonlyArray<WireBatchEntry>;
};

type SinkState =
	| {
			readonly _tag: "Active";
			readonly connection: BrowserDevToolsConnection;
			readonly rootsBySession: ReadonlyMap<string, ReadonlySet<BrowserHost.Controllable>>;
			readonly pausedBySession: ReadonlyMap<string, number>;
			readonly historyBySession: ReadonlyMap<string, SessionHistoryState>;
			readonly wireBySession: ReadonlyMap<string, ReadonlyArray<MessageLog.WireEntry>>;
			readonly webMcp: WebMcpBridgeController | undefined;
	  }
	| { readonly _tag: "Disposed" };

function applyRawEntry(
	states: Map<number, RawInstanceSnapshot>,
	entry: MessageLog.Entry,
	keepUnmounted: boolean,
): void {
	switch (entry._tag) {
		case "Waiting":
		case "Mounted":
		case "Update": {
			const prev = states.get(entry.instance);
			states.set(entry.instance, {
				path: entry.path,
				props: entry.props,
				model: entry.model,
				queries:
					entry.queries !== undefined
						? ({ ...(entry.queries as Record<string, unknown>) } as Record<string, unknown>)
						: prev?.queries,
			});
			return;
		}
		case "PropsChanged": {
			const held = states.get(entry.instance);
			if (held !== undefined) {
				states.set(entry.instance, { ...held, props: entry.props });
			}
			return;
		}
		case "QueryChanged": {
			const held = states.get(entry.instance);
			if (held !== undefined) {
				const queries = { ...(held.queries ?? {}), [entry.name]: entry.result };
				states.set(entry.instance, { ...held, queries });
			}
			return;
		}
		case "Unmounted": {
			const held = states.get(entry.instance);
			if (keepUnmounted && held !== undefined) {
				states.set(entry.instance, { ...held, unmounted: entry.seq });
			} else {
				states.delete(entry.instance);
			}
			return;
		}
		default:
			return;
	}
}

export interface BrowserDevToolsSinkController {
	readonly sink: EffectUiDebugSink;
	readonly setConnection: (next: BrowserDevToolsConnection) => void;
	readonly handleControl: (request: InspectorControlRequest) => Promise<void>;
	readonly stateAt: (session: string, seq: number) => ((path: string) => BrowserHost.Recorded | undefined) | undefined;
	readonly flush: () => Promise<void>;
	readonly dispose: () => void;
}

const DEFAULT_SINK_ID = "igouss.effect-ui-devtools";
const DEFAULT_HISTORY_SIZE = 1_000;
const MESSAGE_DECODERS = new WeakMap<object, (raw: unknown) => unknown>();

function getMessageDecoder(schema: Schema.Top): (raw: unknown) => unknown {
	const key = schema as unknown as object;
	const cached = MESSAGE_DECODERS.get(key);
	if (cached !== undefined) return cached;
	const decode = Schema.decodeUnknownSync(Schema.toCodecJson(schema) as unknown as Schema.Codec<unknown, unknown>);
	MESSAGE_DECODERS.set(key, decode);
	return decode;
}

export function createBrowserDevToolsSink(options?: BrowserDevToolsSinkOptions): BrowserDevToolsSinkController {
	const sinkId = options?.id ?? DEFAULT_SINK_ID;
	const appName = options?.app ?? "pi-roam";
	const maxSize = Math.max(1, options?.size ?? DEFAULT_HISTORY_SIZE);
	const scope = Effect.runSync(Scope.make());
	const localInspector = Inspector.make({ size: maxSize });

	const stateRef = makeState<SinkState>({
		_tag: "Active",
		connection: {
			config: DEFAULT_INSPECTOR_CONFIG,
			streamCap: undefined,
		},
		rootsBySession: new Map(),
		pausedBySession: new Map(),
		historyBySession: new Map(),
		wireBySession: new Map(),
		webMcp: undefined,
	});

	const isWebMcpRegistered = (): boolean => {
		const state = getState(stateRef);
		return state._tag === "Active" && state.webMcp?.isRegistered() === true;
	};

	const reportMeta = (
		streamCap: InspectorStreamCapability | undefined,
		session: string,
		connected: boolean,
		pausedAtSeq?: number | null,
	): void => {
		if (streamCap === undefined) return;
		void streamCap
			.reportSessionMeta(
				{
					session,
					app: appName,
					connected,
					...(pausedAtSeq !== undefined ? { pausedAtSeq } : {}),
					webMcpRegistered: isWebMcpRegistered(),
				},
				BACKGROUND_CONTEXT,
			)
			.catch(() => {});
	};

	const recordRaw = (entry: MessageLog.Entry): void => {
		updateState(stateRef, (state) => {
			if (state._tag !== "Active") return state;
			const prev = state.historyBySession.get(entry.session) ?? {
				base: new Map(),
				entries: [],
				floor: -1,
			};
			const entries = [...prev.entries, entry];
			let base = prev.base;
			let floor = prev.floor;
			let trimCount = 0;
			if (entries.length > maxSize) {
				const mutableBase = new Map(base);
				while (entries.length - trimCount > maxSize) {
					const oldest = entries[trimCount];
					trimCount += 1;
					if (oldest !== undefined) {
						floor = oldest.seq;
						applyRawEntry(mutableBase, oldest, false);
					}
				}
				base = mutableBase;
			}
			const nextHistory = new Map(state.historyBySession);
			nextHistory.set(entry.session, {
				base,
				entries: trimCount > 0 ? entries.slice(trimCount) : entries,
				floor,
			});
			return { ...state, historyBySession: nextHistory };
		});
	};

	const capWire = (prev: ReadonlyArray<WireEntry>, add: ReadonlyArray<WireEntry>) => {
		const merged = [...prev, ...add];
		if (merged.length <= maxSize) return merged;
		return merged[0]?._tag === "SessionStarted"
			? [merged[0], ...merged.slice(-(maxSize - 1))]
			: merged.slice(-maxSize);
	};

	const sendWireFrames = (
		streamCap: InspectorStreamCapability,
		session: string,
		frames: ReadonlyArray<WireEntry>,
	): void => {
		if (frames.length === 0) return;
		const batch = frames as unknown as ReadonlyArray<JsonValue>;
		void streamCap.ingestWireBatch({ session, app: appName, batch }, BACKGROUND_CONTEXT).catch(() => {});
	};

	const forwardWireBatch = (batch: ReadonlyArray<WireEntry>): Effect.Effect<void> =>
		Effect.sync(() => {
			if (batch.length === 0) return;
			const plan = modifyState(stateRef, (state): readonly [ForwardPlan, SinkState] => {
				if (state._tag !== "Active" || !state.connection.config.recordingEnabled) {
					return [{ accepted: false, streamCap: undefined, bySession: [] }, state];
				}
				const grouped = new Map<string, Array<WireEntry>>();
				for (const frame of batch) {
					const list = grouped.get(frame.session);
					if (list !== undefined) list.push(frame);
					else grouped.set(frame.session, [frame]);
				}
				const nextWire = new Map(state.wireBySession);
				for (const [s, frames] of grouped) nextWire.set(s, capWire(nextWire.get(s) ?? [], frames));
				return [
					{
						accepted: true,
						streamCap: state.connection.config.streamingEnabled ? state.connection.streamCap : undefined,
						bySession: [...grouped.entries()],
					},
					{ ...state, wireBySession: nextWire },
				];
			});
			if (!plan.accepted) return;
			localInspector.ingest(batch);
			if (plan.streamCap !== undefined) {
				for (const [s, frames] of plan.bySession) sendWireFrames(plan.streamCap, s, frames);
			}
		});

	const encodedLog = Effect.runSync(
		MessageLog.makeEncoded(forwardWireBatch).pipe(Effect.provideService(Scope.Scope, scope)),
	);

	const stateAt = (session: string, seq: number): ((path: string) => BrowserHost.Recorded | undefined) | undefined => {
		const state = getState(stateRef);
		if (state._tag !== "Active") return undefined;
		const history = state.historyBySession.get(session);
		if (history === undefined || seq <= history.floor) return undefined;
		const folded = new Map(history.base);
		let foundTarget = false;
		for (const entry of history.entries) {
			if (entry.seq > seq) break;
			if (entry.seq === seq) foundTarget = true;
			applyRawEntry(folded, entry, true);
		}
		if (!foundTarget && folded.size === 0) return undefined;

		const byPath = new Map<string, BrowserHost.Recorded>();
		const orderedIds = [...folded.keys()].sort((a, b) => a - b);
		for (const id of orderedIds) {
			const snap = folded.get(id);
			if (snap === undefined || snap.unmounted !== undefined) continue;
			byPath.set(snap.path, {
				model: snap.model,
				props: snap.props,
				...(snap.queries !== undefined ? { queries: snap.queries as never } : {}),
			});
		}
		return (path: string) => byPath.get(path);
	};

	const sink: EffectUiDebugSink = {
		id: sinkId,
		messageLog: {
			get enabled() {
				return getState(stateRef)._tag === "Active";
			},
			record: (entry) => {
				if (getState(stateRef)._tag !== "Active") return;
				recordRaw(entry);
				encodedLog.record(entry);
			},
		},
		controllables: {
			register: (root) => {
				const added = modifyState(stateRef, (state) => {
					if (state._tag !== "Active") return [{ first: false, streamCap: undefined }, state] as const;
					const nextMap = new Map(state.rootsBySession);
					const existing = new Set(nextMap.get(root.session) ?? []);
					const first = existing.size === 0;
					existing.add(root);
					nextMap.set(root.session, existing);
					return [
						{ first, streamCap: state.connection.streamCap },
						{ ...state, rootsBySession: nextMap },
					] as const;
				});
				if (added.first) {
					reportMeta(added.streamCap, root.session, true, null);
				}

				return () => {
					const removed = modifyState(stateRef, (state) => {
						if (state._tag !== "Active") return [{ last: false, streamCap: undefined }, state] as const;
						const existing = state.rootsBySession.get(root.session);
						if (existing === undefined || !existing.has(root)) {
							return [{ last: false, streamCap: undefined }, state] as const;
						}
						const nextSet = new Set(existing);
						nextSet.delete(root);
						const nextMap = new Map(state.rootsBySession);
						const nextPaused = new Map(state.pausedBySession);
						const last = nextSet.size === 0;
						if (last) {
							nextMap.delete(root.session);
							nextPaused.delete(root.session);
						} else {
							nextMap.set(root.session, nextSet);
						}
						return [
							{ last, streamCap: state.connection.streamCap },
							{ ...state, rootsBySession: nextMap, pausedBySession: nextPaused },
						] as const;
					});
					if (removed.last) {
						reportMeta(removed.streamCap, root.session, false, null);
					}
				};
			},
		},
	};

	const setPaused = (session: string, seq: number | null): void => {
		updateState(stateRef, (cur) => {
			if (cur._tag !== "Active" || (seq === null && !cur.pausedBySession.has(session))) return cur;
			const nextPaused = new Map(cur.pausedBySession);
			if (seq === null) nextPaused.delete(session);
			else nextPaused.set(session, seq);
			return { ...cur, pausedBySession: nextPaused };
		});
	};

	const executeLocalControl = async (
		request: Omit<InspectorControlRequest, "id" | "createdAt">,
	): Promise<JsonValue> => {
		const state = getState(stateRef);
		if (state._tag !== "Active") throw new Error("Browser DevTools sink is disposed.");
		const roots = [...(state.rootsBySession.get(request.session) ?? [])];
		if (roots.length === 0) {
			throw new Error(`Session "${request.session}" has no mounted root on this page.`);
		}
		const streamCap = state.connection.streamCap;
		switch (request.kind) {
			case "show-entry": {
				if (request.seq === undefined) throw new Error("show-entry requires a seq.");
				const stateFn = stateAt(request.session, request.seq);
				if (stateFn === undefined) {
					throw new Error(`Entry #${request.seq} is not retained in browser history.`);
				}
				const fellBack: string[] = [];
				const fallbacks: string[] = [];
				const skipped: string[] = [];
				for (const root of roots) {
					const painted = await Effect.runPromise(root.pause(stateFn));
					fellBack.push(...painted.fellBack);
					fallbacks.push(...painted.fallbacks);
					skipped.push(...painted.skipped);
				}
				setPaused(request.session, request.seq);
				reportMeta(streamCap, request.session, true, request.seq);
				return { fellBack, fallbacks, skipped };
			}
			case "resume": {
				for (const root of roots) {
					await Effect.runPromise(root.resume);
				}
				setPaused(request.session, null);
				reportMeta(streamCap, request.session, true, null);
				return { resumed: true };
			}
			case "dispatch": {
				if (request.instance === undefined) throw new Error("dispatch requires an instance id.");
				let found: BrowserHost.ControlledInstance | undefined;
				for (const root of roots) {
					const candidate = root.instance(request.instance);
					if (candidate !== undefined) {
						found = candidate;
						break;
					}
				}
				if (found === undefined) {
					throw new Error(`Instance ${request.instance} is not mounted in session "${request.session}".`);
				}
				const decode = getMessageDecoder(found.message);
				const messages = (request.messages ?? []).map((raw, index) => {
					try {
						return decode(raw);
					} catch (error) {
						throw new Error(`Message ${index} does not decode: ${String(error)}`);
					}
				});
				const outcomes: Array<JsonValue> = [];
				for (const message of messages) {
					const outcome = await Effect.runPromise(found.dispatch(message));
					outcomes.push(outcome as unknown as JsonValue);
					if ((outcome as { readonly _tag?: string })._tag !== "Updated") break;
				}
				return { outcomes };
			}
		}
	};

	const webMcpBridge = createWebMcpBridge(
		options?.modelContext ?? detectModelContext(),
		{
			inspector: localInspector,
			isConnected: (session) => {
				const state = getState(stateRef);
				return state._tag === "Active" && (state.rootsBySession.get(session)?.size ?? 0) > 0;
			},
			getPausedAtSeq: (session) => {
				const state = getState(stateRef);
				return state._tag === "Active" ? (state.pausedBySession.get(session) ?? null) : null;
			},
			isDispatchAllowed: () => {
				const state = getState(stateRef);
				return state._tag === "Active" && state.connection.config.dispatchAllowed;
			},
			showEntry: (session, seq) => executeLocalControl({ session, kind: "show-entry", seq }),
			resume: (session) => executeLocalControl({ session, kind: "resume" }),
			dispatch: (session, instance, messages) =>
				executeLocalControl({ session, kind: "dispatch", instance, messages }),
		},
		DEFAULT_INSPECTOR_CONFIG.dispatchAllowed,
	);
	updateState(stateRef, (state) => (state._tag === "Active" ? { ...state, webMcp: webMcpBridge } : state));
	Effect.runSync(
		Scope.addFinalizer(
			scope,
			Effect.sync(() => webMcpBridge.dispose()),
		),
	);

	const setConnection = (next: BrowserDevToolsConnection): void => {
		const isOn = (c: BrowserDevToolsConnection) =>
			c.streamCap !== undefined && c.config.recordingEnabled && c.config.streamingEnabled;
		const info = modifyState(stateRef, (state): readonly [ConnInfo, SinkState] => {
			if (state._tag !== "Active") return [{ sessions: [], replay: [] }, state];
			const capChanged = next.streamCap !== undefined && next.streamCap !== state.connection.streamCap;
			return [
				{
					sessions: capChanged
						? [...state.rootsBySession.keys()].map((s) => [s, state.pausedBySession.get(s) ?? null] as const)
						: [],
					replay: isOn(next) && (!isOn(state.connection) || capChanged) ? [...state.wireBySession.entries()] : [],
				},
				{ ...state, connection: next },
			];
		});
		webMcpBridge.sync(next.config.dispatchAllowed);
		if (next.streamCap !== undefined) {
			for (const [s, paused] of info.sessions) reportMeta(next.streamCap, s, true, paused);
			for (const [s, frames] of info.replay) sendWireFrames(next.streamCap, s, frames);
		}
	};

	const handleControl = async (request: InspectorControlRequest): Promise<void> => {
		const state = getState(stateRef);
		if (state._tag !== "Active") return;
		const streamCap = state.connection.streamCap;
		if (streamCap === undefined) return;

		const reply = async (ok: boolean, payload: { readonly result?: JsonValue; readonly error?: string }) => {
			try {
				await streamCap.replyControlResult({ id: request.id, ok, ...payload }, BACKGROUND_CONTEXT);
			} catch {
				// Best-effort reply; server handles timeout on disconnect.
			}
		};

		try {
			const result = await executeLocalControl(request);
			await reply(true, { result });
		} catch (error) {
			await reply(false, { error: error instanceof Error ? error.message : String(error) });
		}
	};

	const flush = async (): Promise<void> => {
		await Effect.runPromise(Effect.yieldNow);
	};

	const dispose = (): void => {
		const shouldClose = modifyState(stateRef, (state): readonly [boolean, SinkState] => {
			if (state._tag !== "Active") return [false, state];
			return [true, { _tag: "Disposed" }];
		});
		if (!shouldClose) return;
		Effect.runFork(Scope.close(scope, Exit.void));
	};

	return {
		sink,
		setConnection,
		handleControl,
		stateAt,
		flush,
		dispose,
	};
}

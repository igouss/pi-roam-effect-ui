// Real CSP-safe browser DevTools sink for `igouss.effect-ui-devtools`.
// - Buffers raw `MessageLog.Entry` history per session for `Controllable.pause` time-travel
// - Encodes `MessageLog.WireEntry` frames off the update path via `MessageLog.makeEncoded`
//   and streams batches to `EffectUiInspector.ingestWireBatch` when `streamingEnabled && recordingEnabled`
// - Tracks mounted `BrowserHost.Controllable` roots per real Effect UI `root.session`
// - Executes `show-entry`, `resume`, and `dispatch` control requests against live roots
// Zero implicit globals, zero iframe srcdoc, zero inline styles, zero loopback ports.

import { BACKGROUND_CONTEXT, type Context as ChordContext, type JsonValue } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import type { EffectUiDebugSink } from "../../src/services/logging.ts";
import { getState, makeState, modifyState, updateState } from "../../src/state.ts";
import { DEFAULT_INSPECTOR_CONFIG, type InspectorConfig, type InspectorControlRequest } from "./contract.ts";

export interface InspectorStreamCapability {
	readonly ingestWireBatch: (
		input: {
			readonly session: string;
			readonly app?: string | undefined;
			readonly batch: ReadonlyArray<JsonValue>;
		},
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

interface SinkState {
	readonly connection: BrowserDevToolsConnection;
	readonly rootsBySession: ReadonlyMap<string, ReadonlySet<BrowserHost.Controllable>>;
	readonly pausedBySession: ReadonlyMap<string, number>;
	readonly historyBySession: ReadonlyMap<string, SessionHistoryState>;
	readonly disposed: boolean;
}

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

export function createBrowserDevToolsSink(options?: BrowserDevToolsSinkOptions): BrowserDevToolsSinkController {
	const sinkId = options?.id ?? DEFAULT_SINK_ID;
	const appName = options?.app ?? "pi-roam";
	const maxSize = Math.max(1, options?.size ?? DEFAULT_HISTORY_SIZE);
	const scope = Effect.runSync(Scope.make());

	const stateRef = makeState<SinkState>({
		connection: {
			config: DEFAULT_INSPECTOR_CONFIG,
			streamCap: undefined,
		},
		rootsBySession: new Map(),
		pausedBySession: new Map(),
		historyBySession: new Map(),
		disposed: false,
	});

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
					webMcpRegistered: false,
				},
				BACKGROUND_CONTEXT,
			)
			.catch(() => {});
	};

	const recordRaw = (entry: MessageLog.Entry): void => {
		updateState(stateRef, (state) => {
			if (state.disposed) return state;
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

	const forwardWireBatch = (batch: ReadonlyArray<MessageLog.WireEntry>): Effect.Effect<void> =>
		Effect.sync(() => {
			const state = getState(stateRef);
			if (state.disposed) return;
			const { config, streamCap } = state.connection;
			if (streamCap === undefined || !config.recordingEnabled || !config.streamingEnabled) return;

			const bySession = new Map<string, Array<JsonValue>>();
			for (const frame of batch) {
				const list = bySession.get(frame.session) ?? [];
				list.push(frame as unknown as JsonValue);
				bySession.set(frame.session, list);
			}
			for (const [session, frames] of bySession) {
				void streamCap
					.ingestWireBatch({ session, app: appName, batch: frames }, BACKGROUND_CONTEXT)
					.catch(() => {});
			}
		});

	const encodedLog = Effect.runSync(
		MessageLog.makeEncoded(forwardWireBatch).pipe(Effect.provideService(Scope.Scope, scope)),
	);

	const stateAt = (session: string, seq: number): ((path: string) => BrowserHost.Recorded | undefined) | undefined => {
		const history = getState(stateRef).historyBySession.get(session);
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
				return !getState(stateRef).disposed;
			},
			record: (entry) => {
				if (getState(stateRef).disposed) return;
				recordRaw(entry);
				encodedLog.record(entry);
			},
		},
		controllables: {
			register: (root) => {
				const added = modifyState(stateRef, (state) => {
					if (state.disposed) return [{ first: false, streamCap: undefined }, state] as const;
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
						if (state.disposed) return [{ last: false, streamCap: undefined }, state] as const;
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

	const setConnection = (next: BrowserDevToolsConnection): void => {
		const info = modifyState(
			stateRef,
			(state): readonly [ReadonlyArray<readonly [string, number | null]>, SinkState] => {
				if (state.disposed) return [[], state];
				const prevCap = state.connection.streamCap;
				const sessionsToAnnounce =
					next.streamCap !== undefined && next.streamCap !== prevCap ? [...state.rootsBySession.keys()] : [];
				return [
					sessionsToAnnounce.map((s) => [s, state.pausedBySession.get(s) ?? null] as const),
					{ ...state, connection: next },
				];
			},
		);
		for (const [session, pausedAtSeq] of info) {
			reportMeta(next.streamCap, session, true, pausedAtSeq);
		}
	};

	const handleControl = async (request: InspectorControlRequest): Promise<void> => {
		const state = getState(stateRef);
		if (state.disposed) return;
		const streamCap = state.connection.streamCap;
		if (streamCap === undefined) return;

		const reply = async (ok: boolean, payload: { readonly result?: JsonValue; readonly error?: string }) => {
			try {
				await streamCap.replyControlResult({ id: request.id, ok, ...payload }, BACKGROUND_CONTEXT);
			} catch {
				// Best-effort reply; server handles timeout on disconnect.
			}
		};

		const roots = [...(state.rootsBySession.get(request.session) ?? [])];
		if (roots.length === 0) {
			await reply(false, { error: `Session "${request.session}" has no mounted root on this page.` });
			return;
		}

		try {
			switch (request.kind) {
				case "show-entry": {
					if (request.seq === undefined) {
						await reply(false, { error: "show-entry requires a seq." });
						return;
					}
					const stateFn = stateAt(request.session, request.seq);
					if (stateFn === undefined) {
						await reply(false, { error: `Entry #${request.seq} is not retained in browser history.` });
						return;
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
					updateState(stateRef, (cur) => {
						const nextPaused = new Map(cur.pausedBySession);
						nextPaused.set(request.session, request.seq!);
						return { ...cur, pausedBySession: nextPaused };
					});
					reportMeta(streamCap, request.session, true, request.seq);
					await reply(true, { result: { fellBack, fallbacks, skipped } });
					return;
				}
				case "resume": {
					for (const root of roots) {
						await Effect.runPromise(root.resume);
					}
					updateState(stateRef, (cur) => {
						if (!cur.pausedBySession.has(request.session)) return cur;
						const nextPaused = new Map(cur.pausedBySession);
						nextPaused.delete(request.session);
						return { ...cur, pausedBySession: nextPaused };
					});
					reportMeta(streamCap, request.session, true, null);
					await reply(true, { result: { resumed: true } });
					return;
				}
				case "dispatch": {
					if (request.instance === undefined) {
						await reply(false, { error: "dispatch requires an instance id." });
						return;
					}
					let found: BrowserHost.ControlledInstance | undefined;
					for (const root of roots) {
						const candidate = root.instance(request.instance);
						if (candidate !== undefined) {
							found = candidate;
							break;
						}
					}
					if (found === undefined) {
						await reply(false, {
							error: `Instance ${request.instance} is not mounted in session "${request.session}".`,
						});
						return;
					}
					const decode = Schema.decodeUnknownSync(
						Schema.toCodecJson(found.message) as unknown as Schema.Codec<unknown, unknown>,
					);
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
					await reply(true, { result: { outcomes } });
					return;
				}
			}
		} catch (error) {
			await reply(false, { error: error instanceof Error ? error.message : String(error) });
		}
	};

	const flush = async (): Promise<void> => {
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 0);
		});
	};

	const dispose = (): void => {
		const shouldClose = modifyState(stateRef, (state) => {
			if (state.disposed) return [false, state] as const;
			return [
				true,
				{
					connection: { config: DEFAULT_INSPECTOR_CONFIG, streamCap: undefined },
					rootsBySession: new Map(),
					pausedBySession: new Map(),
					historyBySession: new Map(),
					disposed: true,
				},
			] as const;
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

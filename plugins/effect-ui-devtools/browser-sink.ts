// Thin CSP-safe browser DevTools sink for `igouss.effect-ui-devtools`.
// Uses Effect UI's own `MessageLog.makeEncoded` + `BrowserHost.Controllables`,
// streams WireEntry batches over authenticated `/chord`, handles event-driven
// `events.controlRequested` (zero polling), and registers CSP-safe WebMCP tools
// when `document.modelContext` is exposed by the browser.

import {
	BACKGROUND_CONTEXT,
	type Host,
	type JsonValue,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	type ThingId,
	ThingsList,
	type WorkspaceId,
	Workspace,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import * as MessageLog from "effect/ui/MessageLog";
import type { EffectUiDebugSink } from "../../src/web/host-tier.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	type InspectorConfig,
	type InspectorControlRequest,
} from "./contract.ts";

const MAX_BUFFER = 500;

interface RecordedState {
	readonly path: string;
	readonly seq: number;
	readonly model: unknown;
	readonly props?: unknown;
}

interface WebMcpModelContext {
	registerTool?: (tool: {
		readonly name: string;
		readonly description: string;
		readonly inputSchema: Record<string, unknown>;
		readonly execute: (args: Record<string, unknown>) => Promise<unknown>;
	}) => void;
	unregisterTool?: (name: string) => void;
}

export interface BrowserDevToolsSinkHandle {
	readonly sink: EffectUiDebugSink;
	readonly dispose: () => Promise<void>;
}

/**
 * Creates a host-scoped `EffectUiDebugSink` streaming WireEntry frames to
 * `EffectUiInspector` and executing `events.controlRequested` (`show-entry`,
 * `resume`, `dispatch`) against mounted `BrowserHost.Controllable` roots.
 */
export function createBrowserDevToolsSink(host: Host<PiRoamPrincipal>): BrowserDevToolsSinkHandle {
	const sinkScope = Scope.makeUnsafe();
	const ac = new AbortController();
	const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
	const sessionId = `page-${Math.random().toString(36).slice(2, 10)}`;

	const controllables = new Set<BrowserHost.Controllable>();
	const rawHistory: Array<{ readonly seq: number; readonly path: string; readonly recorded: BrowserHost.Recorded }> = [];
	const pendingWire: MessageLog.WireEntry[] = [];

	let inspectorRef: Reference<typeof EffectUiInspector.contract> | undefined;
	let config: InspectorConfig = DEFAULT_INSPECTOR_CONFIG;
	let connected = false;
	let disposed = false;
	let webMcpRegistered = false;
	const stops: Array<() => void> = [];

	const stateAtSeq = (targetSeq: number) => (path: string): BrowserHost.Recorded | undefined => {
		let best: BrowserHost.Recorded | undefined;
		for (const item of rawHistory) {
			if (item.seq > targetSeq) break;
			if (item.path === path) best = item.recorded;
		}
		return best;
	};

	const flushPending = () => {
		const ref = inspectorRef;
		if (disposed || !connected || !config.streamingEnabled || ref === undefined || pendingWire.length === 0) return;
		const ingest = ref.ingestWireBatch;
		if (ingest === undefined) return;
		const batch = pendingWire.splice(0, pendingWire.length);
		void ingest({ session: sessionId, batch: batch as unknown as JsonValue[] }, ctx).catch(() => {});
	};

	const handleControl = async (req: InspectorControlRequest) => {
		if (disposed || req.session !== sessionId) return;
		const ref = inspectorRef;
		const reply = ref?.replyControlResult;
		const sendReply = async (ok: boolean, result?: JsonValue, error?: string) => {
			if (reply === undefined || disposed) return;
			await reply({ id: req.id, ok, ...(result !== undefined ? { result } : {}), ...(error !== undefined ? { error } : {}) }, ctx).catch(() => {});
		};

		try {
			if (req.kind === "show-entry") {
				if (req.seq === undefined) {
					await sendReply(false, undefined, "Missing seq for show-entry");
					return;
				}
				const lookup = stateAtSeq(req.seq);
				for (const root of controllables) {
					await Effect.runPromise(root.pause(lookup));
				}
				await sendReply(true, { pausedAtSeq: req.seq });
				return;
			}
			if (req.kind === "resume") {
				for (const root of controllables) {
					await Effect.runPromise(root.resume);
				}
				await sendReply(true, { resumed: true });
				return;
			}
			if (req.kind === "dispatch") {
				if (!config.dispatchAllowed) {
					await sendReply(false, undefined, "Dispatch is disabled");
					return;
				}
				if (req.instance === undefined || !Array.isArray(req.messages)) {
					await sendReply(false, undefined, "Missing instance or messages");
					return;
				}
				for (const root of controllables) {
					const inst = root.instance(req.instance);
					if (inst === undefined) continue;
					const results: unknown[] = [];
					for (const msg of req.messages) {
						results.push(await Effect.runPromise(inst.dispatch(msg)));
					}
					await sendReply(true, { dispatched: results.length } as JsonValue);
					return;
				}
				await sendReply(false, undefined, `Instance ${String(req.instance)} not found on this page`);
			}
		} catch (err) {
			await sendReply(false, undefined, err instanceof Error ? err.message : String(err));
		}
	};

	// Optional CSP-safe WebMCP registration on `document.modelContext`.
	const webMcpTools = ["effect_ui_sessions", "effect_ui_pause", "effect_ui_resume", "effect_ui_dispatch"] as const;
	const registerWebMcp = () => {
		const doc = globalThis.document as unknown as { readonly modelContext?: WebMcpModelContext } | undefined;
		const mc = doc?.modelContext;
		if (mc?.registerTool === undefined) return;
		webMcpRegistered = true;
		mc.registerTool({
			name: "effect_ui_sessions",
			description: "Return the current page's Effect UI DevTools session id and mounted root paths.",
			inputSchema: { type: "object", properties: {}, additionalProperties: false },
			execute: async () => ({ session: sessionId, roots: [...controllables].map((r) => r.path) }),
		});
		mc.registerTool({
			name: "effect_ui_pause",
			description: "Time-travel pause mounted Effect UI roots at sequence number seq.",
			inputSchema: { type: "object", properties: { seq: { type: "number" } }, required: ["seq"], additionalProperties: false },
			execute: async (args) => {
				const seq = Number(args.seq);
				for (const root of controllables) await Effect.runPromise(root.pause(stateAtSeq(seq)));
				return { ok: true, seq };
			},
		});
		mc.registerTool({
			name: "effect_ui_resume",
			description: "Resume live rendering on paused Effect UI roots.",
			inputSchema: { type: "object", properties: {}, additionalProperties: false },
			execute: async () => {
				for (const root of controllables) await Effect.runPromise(root.resume);
				return { ok: true };
			},
		});
		mc.registerTool({
			name: "effect_ui_dispatch",
			description: "Dispatch a message to a mounted Effect UI instance (requires dispatchAllowed).",
			inputSchema: {
				type: "object",
				properties: { instance: { type: "number" }, message: {} },
				required: ["instance", "message"],
				additionalProperties: false,
			},
			execute: async (args) => {
				if (!config.dispatchAllowed) throw new Error("Dispatch is disabled");
				const id = Number(args.instance);
				for (const root of controllables) {
					const inst = root.instance(id);
					if (inst !== undefined) return Effect.runPromise(inst.dispatch(args.message));
				}
				throw new Error(`Instance ${String(id)} not found`);
			},
		});
		stops.push(() => {
			for (const name of webMcpTools) mc.unregisterTool?.(name);
		});
	};
	registerWebMcp();

	// Encode wire entries off the update path using Effect UI's built-in `MessageLog.makeEncoded`.
	const encodedLog = Effect.runSync(
		MessageLog.makeEncoded((batch) =>
			Effect.sync(() => {
				if (disposed || !config.recordingEnabled) return;
				for (const entry of batch) {
					const tagged = { ...entry, session: sessionId } as MessageLog.WireEntry;
					pendingWire.push(tagged);
					if (pendingWire.length > MAX_BUFFER) pendingWire.shift();
				}
				flushPending();
			}),
		).pipe(Effect.provideService(Scope.Scope, sinkScope)),
	);

	// Capture raw Model snapshots alongside wire encoding so `Controllable.pause` can paint live trees.
	const messageLog: MessageLog.MessageLog = {
		get enabled() {
			return !disposed && config.recordingEnabled;
		},
		record: (entry) => {
			if (disposed || !config.recordingEnabled) return;
			if (entry._tag === "Mounted" || entry._tag === "Update") {
				const rec = entry as unknown as RecordedState;
				rawHistory.push({
					seq: rec.seq,
					path: rec.path,
					recorded: { model: rec.model, ...(rec.props !== undefined ? { props: rec.props } : {}) },
				});
				if (rawHistory.length > MAX_BUFFER) rawHistory.shift();
			}
			encodedLog.record(entry);
		},
	};

	const controllablesBridge: BrowserHost.Controllables = {
		register: (root) => {
			controllables.add(root);
			return () => {
				controllables.delete(root);
			};
		},
	};

	// Resolve Pi's root workspace id via `Workspace(PI_WORKSPACE)`, then hold `EffectUiInspector`.
	void (async () => {
		try {
			const piRef = await host.get(Workspace, { workspace: PI_WORKSPACE }, ctx);
			stops.push(() => piRef.release());
			const rootWorkspace: WorkspaceId = piRef.info.value.workspace;
			if (disposed) return;

			const listRef = await host.get(
				ThingsList,
				{ workspace: rootWorkspace, kind: EffectUiInspector.name, from: "" },
				ctx,
			);
			stops.push(() => listRef.release());
			if (disposed || listRef.list === undefined) return;
			const listHandle = await listRef.list.watch(ctx);
			if (disposed) {
				void listHandle.stop();
				return;
			}
			const findInspectorId = (rows: ReadonlyArray<{ readonly thing: ThingId }>): ThingId | undefined =>
				rows[0]?.thing;

			let boundId: ThingId | undefined;
			const attachInspector = async (thingId: ThingId) => {
				if (disposed || boundId === thingId) return;
				boundId = thingId;
				const ref = host.hold(EffectUiInspector.contract, { workspace: rootWorkspace, thing: thingId }, ctx);
				inspectorRef = ref;
				stops.push(() => ref.release());

				// Wait for `config` to become live and follow changes.
				const stateHandle = await ref.state.watch(ctx);
				if (disposed) {
					void stateHandle.stop();
					return;
				}
				stops.push(() => void stateHandle.stop());

				const onLive = async () => {
					if (disposed || ref.state.value.kind !== "live") return;
					connected = true;
					if (ref.config !== undefined) {
						const cfgHandle = await ref.config.watch(ctx);
						if (!disposed) {
							config = cfgHandle.value;
							stops.push(() => void cfgHandle.stop());
							cfgHandle.start(async (call) => {
								if (!disposed && call.kind === "value") {
									config = call.value;
									flushPending();
								}
							});
						}
					}
					if (ref.controlRequested !== undefined) {
						const evSub = await ref.controlRequested.on(
							async (envelope) => {
								await handleControl(envelope.value);
							},
							ctx,
						);
						stops.push(() => void evSub.stop());
					}
					void ref.reportSessionMeta?.(
						{ session: sessionId, connected: true, webMcpRegistered },
						ctx,
					).catch(() => {});
					flushPending();
				};

				if (stateHandle.value.kind === "live") {
					await onLive();
				} else {
					stateHandle.start(async (call) => {
						if (!disposed && call.kind === "value" && call.value.kind === "live") {
							await onLive();
						}
					});
				}
			};

			const initialId = findInspectorId(listHandle.value.rows);
			if (initialId !== undefined) {
				void listHandle.stop();
				await attachInspector(initialId);
			} else {
				stops.push(() => void listHandle.stop());
				listHandle.start(async (call) => {
					if (disposed || call.kind !== "value") return;
					const id = findInspectorId(call.value.rows);
					if (id !== undefined) {
						void listHandle.stop();
						await attachInspector(id);
					}
				});
			}
		} catch {
			// Inspector unavailable or access denied; remain safely detached.
		}
	})();

	return {
		sink: {
			messageLog,
			controllables: controllablesBridge,
		},
		dispose: async () => {
			if (disposed) return;
			disposed = true;
			if (connected && inspectorRef?.reportSessionMeta !== undefined) {
				await inspectorRef
					.reportSessionMeta({ session: sessionId, connected: false, webMcpRegistered: false }, BACKGROUND_CONTEXT)
					.catch(() => {});
			}
			ac.abort();
			for (const stop of stops) stop();
			stops.length = 0;
			controllables.clear();
			await Effect.runPromise(Scope.close(sinkScope, Exit.void));
		},
	};
}

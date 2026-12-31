// CSP-safe, Scope-managed WebMCP bridge for `igouss.effect-ui-devtools`.
// Registers `effect_ui_*` tools directly on `document.modelContext` (when present)
// using `AbortSignal` cleanup — zero iframe overlay, zero loopback ports, and
// `effect_ui_dispatch` gated strictly on `dispatchAllowed === true`.

import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type * as Inspector from "@effect/ui-devtools/Inspector";
import { getState, makeState, modifyState } from "../../src/state.ts";
import type { InspectorEntryFilter } from "./contract.ts";
import {
	queryCountEntries,
	queryDiffState,
	queryGetChain,
	queryGetEntry,
	queryGetState,
	queryListEntries,
	queryListInstances,
	toJson,
} from "./inspector-queries.ts";

export interface WebMcpToolDefinition {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: Readonly<Record<string, unknown>>;
	readonly annotations: {
		readonly debugging: true;
		readonly readOnlyHint: boolean;
		readonly consequentialHint: boolean;
	};
	readonly execute: (input: unknown, client?: { readonly signal?: AbortSignal | undefined }) => Promise<unknown>;
}

export interface ModelContextLike {
	readonly registerTool: (
		tool: WebMcpToolDefinition,
		options?: { readonly signal?: AbortSignal | undefined },
	) => void | Promise<void>;
	readonly waitForToolsUntil?: ((promise: Promise<unknown>) => void) | undefined;
}

export function detectModelContext(): ModelContextLike | undefined {
	const doc = (globalThis as { readonly document?: { readonly modelContext?: unknown } }).document;
	const candidate = doc?.modelContext;
	if (
		typeof candidate === "object" &&
		candidate !== null &&
		typeof (candidate as { readonly registerTool?: unknown }).registerTool === "function"
	) {
		return candidate as ModelContextLike;
	}
	return undefined;
}

export interface WebMcpBridgeHost {
	readonly inspector: Inspector.Inspector;
	readonly isConnected: (session: string) => boolean;
	readonly getPausedAtSeq: (session: string) => number | null;
	readonly isDispatchAllowed: () => boolean;
	readonly showEntry: (session: string, seq: number) => Promise<JsonValue>;
	readonly resume: (session: string) => Promise<JsonValue>;
	readonly dispatch: (session: string, instance: number, messages: ReadonlyArray<JsonValue>) => Promise<JsonValue>;
}

export interface WebMcpBridgeController {
	readonly isRegistered: () => boolean;
	readonly sync: (dispatchAllowed: boolean) => void;
	readonly dispose: () => void;
}

const SESSION_PROP = { type: "string", description: "Effect UI session id. Defaults to newest connected." };

function resolveSession(
	host: WebMcpBridgeHost,
	input: unknown,
): { readonly id: string; readonly session: Inspector.Session } {
	const rec = (typeof input === "object" && input !== null ? input : {}) as { readonly session?: unknown };
	const requested = typeof rec.session === "string" && rec.session.length > 0 ? rec.session : undefined;
	const sessions = host.inspector.sessions();
	if (requested !== undefined) {
		const found = sessions.find((s) => s.id === requested);
		if (found === undefined) throw new Error(`Effect UI session "${requested}" was not found.`);
		return { id: found.id, session: found };
	}
	for (let i = sessions.length - 1; i >= 0; i -= 1) {
		const candidate = sessions[i];
		if (candidate !== undefined && host.isConnected(candidate.id)) return { id: candidate.id, session: candidate };
	}
	const last = sessions.at(-1);
	if (last === undefined) throw new Error("No recorded Effect UI session is available.");
	return { id: last.id, session: last };
}

function buildToolDefs(host: WebMcpBridgeHost, includeDispatch: boolean): ReadonlyArray<WebMcpToolDefinition> {
	const wrap = (
		name: string,
		description: string,
		inputSchema: Readonly<Record<string, unknown>>,
		readOnly: boolean,
		fn: (args: Record<string, unknown>) => unknown | Promise<unknown>,
	): WebMcpToolDefinition => ({
		name: `effect_ui_${name}`,
		description,
		inputSchema,
		annotations: {
			debugging: true,
			readOnlyHint: readOnly,
			consequentialHint: !readOnly,
		},
		execute: async (input) => {
			try {
				const args = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
				return await fn(args);
			} catch (error) {
				return {
					isError: true,
					error: error instanceof Error ? error.message : String(error),
				};
			}
		},
	});

	const tools: Array<WebMcpToolDefinition> = [
		wrap(
			"list_sessions",
			"Lists recorded Effect UI sessions on this page.",
			{ type: "object", properties: {} },
			true,
			() =>
				host.inspector.sessions().map((s) =>
					toJson({
						id: s.id,
						app: s.app,
						instanceCount: s.instanceCount(),
						entryCount: s.entries().length,
						connected: host.isConnected(s.id),
						pausedAtSeq: host.getPausedAtSeq(s.id),
					}),
				),
		),
		wrap(
			"list_instances",
			"Lists component instances of an Effect UI session.",
			{ type: "object", properties: { session: SESSION_PROP } },
			true,
			(args) => queryListInstances(resolveSession(host, args).session),
		),
		wrap(
			"list_entries",
			"Lists recorded Effect UI Wire entries without payloads.",
			{
				type: "object",
				properties: {
					session: SESSION_PROP,
					instance: { type: "number" },
					filter: { enum: ["messages", "commands", "all"] },
					tag: { type: "string" },
					after: { type: "number" },
					limit: { type: "number" },
				},
			},
			true,
			(args) =>
				queryListEntries(resolveSession(host, args).session, {
					instance: typeof args.instance === "number" ? args.instance : undefined,
					filter:
						args.filter === "messages" || args.filter === "commands" || args.filter === "all"
							? (args.filter as InspectorEntryFilter)
							: undefined,
					tag: typeof args.tag === "string" ? args.tag : undefined,
					after: typeof args.after === "number" ? args.after : undefined,
					limit: typeof args.limit === "number" ? args.limit : undefined,
				}),
		),
		wrap(
			"count_entries",
			"Counts recorded Effect UI entries by _tag and message _tag.",
			{ type: "object", properties: { session: SESSION_PROP, instance: { type: "number" } } },
			true,
			(args) =>
				queryCountEntries(
					resolveSession(host, args).session,
					typeof args.instance === "number" ? args.instance : undefined,
				),
		),
		wrap(
			"get_entry",
			"Returns a single Effect UI Wire entry with redacted placeholders preserved.",
			{
				type: "object",
				required: ["seq"],
				properties: { session: SESSION_PROP, seq: { type: "number" }, path: { type: "array" } },
			},
			true,
			(args) =>
				queryGetEntry(
					resolveSession(host, args).session,
					Number(args.seq),
					Array.isArray(args.path) ? (args.path as ReadonlyArray<string | number>) : undefined,
				),
		),
		wrap(
			"get_chain",
			"Returns the causal chain for an Effect UI entry.",
			{ type: "object", required: ["seq"], properties: { session: SESSION_PROP, seq: { type: "number" } } },
			true,
			(args) => queryGetChain(resolveSession(host, args).session, Number(args.seq)),
		),
		wrap(
			"get_state",
			"Returns an Effect UI instance's Wire Model and props now or at seq.",
			{
				type: "object",
				required: ["instance"],
				properties: {
					session: SESSION_PROP,
					instance: { type: "number" },
					at: { type: "number" },
					path: { type: "array" },
				},
			},
			true,
			(args) =>
				queryGetState(
					resolveSession(host, args).session,
					Number(args.instance),
					typeof args.at === "number" ? args.at : undefined,
					Array.isArray(args.path) ? (args.path as ReadonlyArray<string | number>) : undefined,
				),
		),
		wrap(
			"diff_state",
			"Diffs an Effect UI entry's Wire Model against its previous state or from seq.",
			{
				type: "object",
				required: ["seq"],
				properties: { session: SESSION_PROP, seq: { type: "number" }, from: { type: "number" } },
			},
			true,
			(args) =>
				queryDiffState(
					resolveSession(host, args).session,
					Number(args.seq),
					typeof args.from === "number" ? args.from : undefined,
				),
		),
		wrap(
			"show_entry",
			"Time-travels a connected Effect UI root on this page to the state at seq.",
			{ type: "object", required: ["seq"], properties: { session: SESSION_PROP, seq: { type: "number" } } },
			false,
			(args) => host.showEntry(resolveSession(host, args).id, Number(args.seq)),
		),
		wrap(
			"resume",
			"Resumes the live Effect UI view on a paused session.",
			{ type: "object", properties: { session: SESSION_PROP } },
			false,
			(args) => host.resume(resolveSession(host, args).id),
		),
	];

	if (includeDispatch) {
		tools.push(
			wrap(
				"dispatch",
				"Dispatches messages to an Effect UI instance (enabled in Inspector settings).",
				{
					type: "object",
					required: ["instance", "messages"],
					properties: { session: SESSION_PROP, instance: { type: "number" }, messages: { type: "array" } },
				},
				false,
				(args) => {
					if (!host.isDispatchAllowed()) {
						throw new Error("Dispatch is disabled in Effect UI Inspector settings.");
					}
					return host.dispatch(
						resolveSession(host, args).id,
						Number(args.instance),
						Array.isArray(args.messages) ? (args.messages as ReadonlyArray<JsonValue>) : [],
					);
				},
			),
		);
	}

	return tools;
}

type WebMcpLifecycle =
	| { readonly _tag: "Idle" }
	| { readonly _tag: "Registered"; readonly controller: AbortController; readonly dispatchAllowed: boolean }
	| { readonly _tag: "Disposed" };

export function createWebMcpBridge(
	modelContext: ModelContextLike | undefined,
	host: WebMcpBridgeHost,
	initialDispatchAllowed: boolean,
): WebMcpBridgeController {
	if (modelContext === undefined) {
		return {
			isRegistered: () => false,
			sync: () => {},
			dispose: () => {},
		};
	}

	const lifecycleRef = makeState<WebMcpLifecycle>({ _tag: "Idle" });

	const register = (dispatchAllowed: boolean): void => {
		const controller = new AbortController();
		const action = modifyState(
			lifecycleRef,
			(
				state,
			): readonly [{ readonly prev: AbortController | undefined; readonly proceed: boolean }, WebMcpLifecycle] => {
				if (state._tag === "Disposed") return [{ prev: undefined, proceed: false }, state];
				if (state._tag === "Registered" && state.dispatchAllowed === dispatchAllowed) {
					return [{ prev: undefined, proceed: false }, state];
				}
				const prev = state._tag === "Registered" ? state.controller : undefined;
				return [
					{ prev, proceed: true },
					{ _tag: "Registered", controller, dispatchAllowed },
				];
			},
		);
		if (!action.proceed) return;
		action.prev?.abort();
		const defs = buildToolDefs(host, dispatchAllowed);
		const pending = defs.map(async (tool) => {
			try {
				await modelContext.registerTool(tool, { signal: controller.signal });
			} catch {
				// Ignore unsupported/refused individual registrations.
			}
		});
		try {
			modelContext.waitForToolsUntil?.(Promise.all(pending));
		} catch {
			// Optional host API.
		}
	};

	register(initialDispatchAllowed);

	return {
		isRegistered: () => getState(lifecycleRef)._tag === "Registered",
		sync: (dispatchAllowed) => register(dispatchAllowed),
		dispose: () => {
			const prev = modifyState(lifecycleRef, (state): readonly [AbortController | undefined, WebMcpLifecycle] => [
				state._tag === "Registered" ? state.controller : undefined,
				{ _tag: "Disposed" },
			]);
			prev?.abort();
		},
	};
}

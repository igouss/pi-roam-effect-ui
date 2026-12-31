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
	// TODO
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

type WebMcpLifecycle =
	| { readonly _tag: "Idle" }
	| { readonly _tag: "Registered"; readonly controller: AbortController; readonly dispatchAllowed: boolean }
	| { readonly _tag: "Disposed" };

export function createWebMcpBridge(
	modelContext: ModelContextLike | undefined,
	host: WebMcpBridgeHost,
	initialDispatchAllowed: boolean,
): WebMcpBridgeController {
	// TODO
}

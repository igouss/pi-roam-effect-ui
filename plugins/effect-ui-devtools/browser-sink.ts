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

export function createBrowserDevToolsSink(options?: BrowserDevToolsSinkOptions): BrowserDevToolsSinkController {
	// TODO
}

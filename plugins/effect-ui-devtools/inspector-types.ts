// Explicit immutable state and API types for `igouss.effect-ui-devtools`'s Inspector backend.

import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type * as Inspector from "@effect/ui-devtools/Inspector";
import type {
	InspectorConfig,
	InspectorConfigPatch,
	InspectorControlKind,
	InspectorControlRequest,
	InspectorControlResult,
	InspectorEntryFilter,
	InspectorSessionSummary,
} from "./contract.ts";

export type SessionPlayback = { readonly _tag: "Live" } | { readonly _tag: "Paused"; readonly seq: number };
export type WebMcpStatus = "Unregistered" | "Registered";

export type SessionRecord =
	| {
			readonly _tag: "Disconnected";
			readonly id: string;
			readonly app: string | null;
			readonly lastIngestedSeq: number;
			readonly acceptedCount: number;
	  }
	| {
			readonly _tag: "Connected";
			readonly id: string;
			readonly app: string | null;
			readonly lastIngestedSeq: number;
			readonly acceptedCount: number;
			readonly webMcp: WebMcpStatus;
			readonly playback: SessionPlayback;
			readonly picked: JsonValue | null;
			readonly instancesDom: ReadonlyArray<JsonValue>;
	  };

export interface PendingControl {
	readonly request: InspectorControlRequest;
	readonly resolve: (value: JsonValue) => void;
	readonly reject: (error: Error) => void;
	readonly timer: ReturnType<typeof setTimeout>;
	readonly delivered: boolean;
}

export interface InspectorBackendState {
	readonly config: InspectorConfig;
	readonly sessions: ReadonlyMap<string, SessionRecord>;
	readonly pending: ReadonlyMap<string, PendingControl>;
	readonly listeners: ReadonlySet<() => void>;
	readonly controlListeners: ReadonlySet<(request: InspectorControlRequest) => void>;
	readonly nextControlId: number;
}

export interface InspectorStateSnapshot {
	readonly config: InspectorConfig;
	readonly sessions: InspectorSessionSummary[];
	readonly pausedAtSeq: number | null;
	readonly lastIngestedSeq: number;
}

export interface InspectorBackendOptions {
	readonly size?: number | undefined;
	readonly controlTimeoutMs?: number | undefined;
	readonly initialConfig?: InspectorConfig | undefined;
}

export interface InspectorBackend {
	readonly inspector: Inspector.Inspector;
	readonly snapshot: () => InspectorStateSnapshot;
	readonly subscribe: (listener: () => void) => () => void;
	readonly syncConfig: (config: InspectorConfig) => void;
	readonly configure: (patch: InspectorConfigPatch) => InspectorConfig;
	readonly ingestWireBatch: (input: {
		readonly session: string;
		readonly app?: string | undefined;
		readonly batch: ReadonlyArray<JsonValue>;
	}) => { readonly acceptedCount: number; readonly lastIngestedSeq: number };
	readonly clearSession: (sessionId: string) => { readonly ok: boolean };
	readonly listSessions: () => InspectorSessionSummary[];
	readonly listInstances: (sessionId?: string | undefined) => JsonValue[];
	readonly listEntries: (input: {
		readonly session?: string | undefined;
		readonly instance?: number | undefined;
		readonly filter?: InspectorEntryFilter | undefined;
		readonly tag?: string | undefined;
		readonly after?: number | undefined;
		readonly limit?: number | undefined;
	}) => JsonValue[];
	readonly countEntries: (input: {
		readonly session?: string | undefined;
		readonly instance?: number | undefined;
	}) => JsonValue;
	readonly getEntry: (input: {
		readonly session?: string | undefined;
		readonly seq: number;
		readonly path?: ReadonlyArray<string | number> | undefined;
	}) => JsonValue;
	readonly getChain: (input: { readonly session?: string | undefined; readonly seq: number }) => JsonValue;
	readonly getState: (input: {
		readonly session?: string | undefined;
		readonly instance: number;
		readonly at?: number | undefined;
		readonly path?: ReadonlyArray<string | number> | undefined;
	}) => JsonValue;
	readonly diffState: (input: {
		readonly session?: string | undefined;
		readonly seq: number;
		readonly from?: number | undefined;
	}) => JsonValue[];
	readonly findInstances: (input: { readonly session?: string | undefined; readonly selector: string }) => JsonValue;
	readonly getPicked: (sessionId?: string | undefined) => JsonValue | null;
	readonly reportSessionMeta: (input: {
		readonly session: string;
		readonly app?: string | undefined;
		readonly connected: boolean;
		readonly pausedAtSeq?: number | null | undefined;
		readonly webMcpRegistered?: boolean | undefined;
		readonly picked?: JsonValue | null | undefined;
		readonly instancesDom?: ReadonlyArray<JsonValue> | undefined;
	}) => { readonly ok: boolean };
	readonly requestControl: (input: {
		readonly session?: string | undefined;
		readonly kind: InspectorControlKind;
		readonly seq?: number | undefined;
		readonly instance?: number | undefined;
		readonly messages?: ReadonlyArray<JsonValue> | undefined;
	}) => Promise<JsonValue>;
	readonly subscribeControlRequests: (listener: (request: InspectorControlRequest) => void) => () => void;
	readonly replyControlResult: (result: InspectorControlResult) => { readonly ok: boolean };
	readonly dispose: () => void;
}

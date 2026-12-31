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

export const createInspectorBackend = (options?: InspectorBackendOptions): InspectorBackend => {
	// TODO
};

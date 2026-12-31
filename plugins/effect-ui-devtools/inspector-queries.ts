// Pure WireEntry normalization, path selection, and read-query helpers for
// `igouss.effect-ui-devtools`'s Inspector backend.

import { invalid, type JsonValue } from "@earendil-works/pi-roam/v1";
import * as Inspector from "@effect/ui-devtools/Inspector";
import type * as MessageLog from "effect/ui/MessageLog";
import type { InspectorEntryFilter } from "./contract.ts";
import { messages } from "./messages.ts";

export const MESSAGE_TAGS = new Set(["Waiting", "Mounted", "Update", "Failed", "LayerFailed"]);
export const COMMAND_TAGS = new Set([
	"CommandStarted",
	"CommandAwaiting",
	"CommandEnded",
	"CommandInterrupted",
	"CommandDropped",
]);
export const SESSION_WIRE_TAGS = new Set(["SessionStarted", "FetchStarted"]);
export const KNOWN_WIRE_TAGS = new Set([
	...SESSION_WIRE_TAGS,
	...MESSAGE_TAGS,
	...COMMAND_TAGS,
	"PropsChanged",
	"QueryChanged",
	"Unmounted",
	"LayerPending",
	"LayerReady",
	"Unplaced",
	"Placed",
	"MountStarted",
	"MountEnded",
	"SendDropped",
	"SubscriptionStarted",
	"SubscriptionStopped",
]);
const VIEW_SNAPSHOT_TAGS = new Set(["Waiting", "Mounted", "Update"]);
const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
	{
	// TODO
};

export const asWireEntry = (value: JsonValue): MessageLog.WireEntry | undefined => {
	// TODO
};

export const toJson = (value: unknown): JsonValue => {
	// TODO
};

export const selectPath = (root: unknown, path: ReadonlyArray<string | number> | undefined): unknown => {
	// TODO
};

export const messageTagOf = (entry: MessageLog.WireEntry): string | undefined => {
	// TODO
};

export const wireInstanceOf = (entry: MessageLog.WireEntry): number | undefined =>
	{
	// TODO
};

export const wirePathOf = (entry: MessageLog.WireEntry): string | undefined =>
	{
	// TODO
};

export const wireComponentOf = (entry: MessageLog.WireEntry): unknown =>
	{
	// TODO
};

export const wireCausedByOf = (entry: MessageLog.WireEntry): unknown =>
	{
	// TODO
};

export const modelOf = (entry: MessageLog.WireEntry): JsonValue | undefined => {
	// TODO
};

export const propsOf = (entry: MessageLog.WireEntry): JsonValue | undefined => {
	// TODO
};

export const resolveEntry = (session: Inspector.Session, seq: number): MessageLog.WireEntry => {
	// TODO
};

export const queryListInstances = (session: Inspector.Session): JsonValue[] =>
	{
	// TODO
};

export const queryListEntries = (
	session: Inspector.Session,
	input: {
		readonly instance?: number | undefined;
		readonly filter?: InspectorEntryFilter | undefined;
		readonly tag?: string | undefined;
		readonly after?: number | undefined;
		readonly limit?: number | undefined;
	},
): JsonValue[] => {
	// TODO
};

export const queryCountEntries = (session: Inspector.Session, instance?: number | undefined): JsonValue => {
	// TODO
};

export const queryGetEntry = (
	session: Inspector.Session,
	seq: number,
	path?: ReadonlyArray<string | number> | undefined,
): JsonValue => {
	// TODO
};

export const queryGetChain = (session: Inspector.Session, seq: number): JsonValue => {
	// TODO
};

export const queryGetState = (
	session: Inspector.Session,
	instance: number,
	at?: number | undefined,
	path?: ReadonlyArray<string | number> | undefined,
): JsonValue => {
	// TODO
};

export const queryDiffState = (session: Inspector.Session, seq: number, from?: number | undefined): JsonValue[] => {
	// TODO
};

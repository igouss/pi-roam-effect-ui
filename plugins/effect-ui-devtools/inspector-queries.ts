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
	typeof value === "object" && value !== null && !Array.isArray(value);

export const asWireEntry = (value: JsonValue): MessageLog.WireEntry | undefined => {
	if (!isRecord(value)) return undefined;
	if (typeof value._tag !== "string" || !KNOWN_WIRE_TAGS.has(value._tag)) return undefined;
	if (typeof value.seq !== "number" || !Number.isSafeInteger(value.seq) || value.seq < 0) return undefined;
	if (typeof value.session !== "string" || value.session.length === 0 || value.session.length > 256) return undefined;
	if (value.at !== undefined && (typeof value.at !== "number" || !Number.isFinite(value.at))) return undefined;
	if (SESSION_WIRE_TAGS.has(value._tag)) {
		if (value._tag === "SessionStarted" && typeof value.app !== "string") return undefined;
		if (value._tag === "FetchStarted" && (typeof value.query !== "string" || typeof value.logKey !== "string")) {
			return undefined;
		}
	} else if (typeof value.instance !== "number" || !Number.isSafeInteger(value.instance) || value.instance < 0) {
		return undefined;
	}
	if (VIEW_SNAPSHOT_TAGS.has(value._tag) && typeof value.path !== "string") return undefined;
	const base = value.at === undefined ? { ...value, at: 0 } : value;
	if (value._tag === "Mounted") {
		return {
			...base,
			commands: Array.isArray(value.commands) ? value.commands : [],
		} as unknown as MessageLog.WireEntry;
	}
	if (value._tag === "Update") {
		return {
			...base,
			commands: Array.isArray(value.commands) ? value.commands : [],
			source: isRecord(value.source) ? value.source : { _tag: "View" },
		} as unknown as MessageLog.WireEntry;
	}
	return base as unknown as MessageLog.WireEntry;
};

export const toJson = (value: unknown): JsonValue => {
	if (value === undefined) return null;
	return JSON.parse(JSON.stringify(value)) as JsonValue;
};

export const selectPath = (root: unknown, path: ReadonlyArray<string | number> | undefined): unknown => {
	let current = root;
	for (const segment of path ?? []) {
		if (typeof segment === "string" && FORBIDDEN_PATH_KEYS.has(segment)) {
			throw invalid("args", `Forbidden path segment ${JSON.stringify(segment)}.`);
		}
		if (Array.isArray(current) && typeof segment === "number") {
			if (!Number.isInteger(segment) || segment < 0 || segment >= current.length) {
				throw invalid("args", `No value at path segment ${String(segment)}.`);
			}
			current = current[segment];
			continue;
		}
		if (isRecord(current) && Object.hasOwn(current, String(segment))) {
			current = current[String(segment)];
			continue;
		}
		throw invalid("args", `No value at path segment ${JSON.stringify(segment)}.`);
	}
	return current;
};

export const messageTagOf = (entry: MessageLog.WireEntry): string | undefined => {
	if (entry._tag !== "Update") return undefined;
	const msg = (entry as { readonly message?: unknown }).message;
	if (isRecord(msg) && typeof msg._tag === "string") return msg._tag;
	return undefined;
};

export const wireInstanceOf = (entry: MessageLog.WireEntry): number | undefined =>
	"instance" in entry && typeof entry.instance === "number" ? entry.instance : undefined;

export const wirePathOf = (entry: MessageLog.WireEntry): string | undefined =>
	"path" in entry && typeof entry.path === "string" ? entry.path : undefined;

export const wireComponentOf = (entry: MessageLog.WireEntry): unknown =>
	"component" in entry ? entry.component : undefined;

export const wireCausedByOf = (entry: MessageLog.WireEntry): unknown =>
	"causedBy" in entry ? entry.causedBy : undefined;

export const modelOf = (entry: MessageLog.WireEntry): JsonValue | undefined => {
	if (entry._tag === "Update" || entry._tag === "Mounted" || entry._tag === "Waiting") {
		return toJson((entry as { readonly model?: unknown }).model);
	}
	return undefined;
};

export const propsOf = (entry: MessageLog.WireEntry): JsonValue | undefined => {
	if (entry._tag === "Update" || entry._tag === "Mounted" || entry._tag === "Waiting") {
		return toJson((entry as { readonly props?: unknown }).props);
	}
	return undefined;
};

export const resolveEntry = (session: Inspector.Session, seq: number): MessageLog.WireEntry => {
	const resolved = session.resolve(seq);
	if (resolved._tag === "Outside") {
		throw invalid("args", `Effect UI entry #${String(seq)} was not found.`, {
			message: messages.message("errEntryNotFound", seq),
		});
	}
	return resolved;
};

export const queryListInstances = (session: Inspector.Session): JsonValue[] =>
	session.instances().map((inst) => {
		const summary = session.summary(inst.instance);
		return toJson(summary ?? inst);
	});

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
	if (
		input.limit !== undefined &&
		(!Number.isFinite(input.limit) || !Number.isInteger(input.limit) || input.limit < 1)
	) {
		throw invalid("args", "limit must be a positive integer.");
	}
	const cap = Math.min(input.limit ?? 50, 500);
	const filtered = session.entries().filter((entry) => {
		if (input.instance !== undefined && wireInstanceOf(entry) !== input.instance) return false;
		if (input.after !== undefined && entry.seq <= input.after) return false;
		if (input.filter === "messages" && !MESSAGE_TAGS.has(entry._tag)) return false;
		if (input.filter === "commands" && !MESSAGE_TAGS.has(entry._tag) && !COMMAND_TAGS.has(entry._tag)) return false;
		if (input.tag !== undefined && entry._tag !== input.tag && messageTagOf(entry) !== input.tag) return false;
		return true;
	});
	const sliced = input.after !== undefined ? filtered.slice(0, cap) : filtered.slice(-cap);
	return sliced.map((entry) => {
		const msgTag = messageTagOf(entry);
		const causedBy = wireCausedByOf(entry);
		return toJson({
			seq: entry.seq,
			at: entry.at,
			_tag: entry._tag,
			instance: wireInstanceOf(entry),
			path: wirePathOf(entry),
			component: wireComponentOf(entry),
			...(msgTag !== undefined ? { messageTag: msgTag } : {}),
			...(causedBy !== undefined ? { causedBy } : {}),
		});
	});
};

export const queryCountEntries = (session: Inspector.Session, instance?: number | undefined): JsonValue => {
	const byTag: Record<string, number> = {};
	const byMessageTag: Record<string, number> = {};
	let total = 0;
	for (const entry of session.entries()) {
		if (instance !== undefined && wireInstanceOf(entry) !== instance) continue;
		total += 1;
		byTag[entry._tag] = (byTag[entry._tag] ?? 0) + 1;
		const msgTag = messageTagOf(entry);
		if (msgTag !== undefined) {
			byMessageTag[msgTag] = (byMessageTag[msgTag] ?? 0) + 1;
		}
	}
	return toJson({ total, byTag, byMessageTag });
};

export const queryGetEntry = (
	session: Inspector.Session,
	seq: number,
	path?: ReadonlyArray<string | number> | undefined,
): JsonValue => toJson(selectPath(resolveEntry(session, seq), path));

export const queryGetChain = (session: Inspector.Session, seq: number): JsonValue => {
	const entry = resolveEntry(session, seq);
	const back = session.back(seq).map((link) => {
		const target = session.resolve(link.seq);
		return {
			...link,
			_tag: target._tag,
			...(target._tag !== "Outside" ? { instance: wireInstanceOf(target), component: wireComponentOf(target) } : {}),
		};
	});
	const forward = session.forward(seq).map((link) => {
		const target = session.resolve(link.seq);
		return {
			...link,
			_tag: target._tag,
			...(target._tag !== "Outside" ? { instance: wireInstanceOf(target), component: wireComponentOf(target) } : {}),
		};
	});
	const previous = session.previous(seq);
	return toJson({
		entry: {
			seq: entry.seq,
			_tag: entry._tag,
			instance: wireInstanceOf(entry),
			component: wireComponentOf(entry),
			path: wirePathOf(entry),
		},
		back,
		forward,
		...(previous !== undefined ? { previous } : {}),
	});
};

export const queryGetState = (
	session: Inspector.Session,
	instance: number,
	at?: number | undefined,
	path?: ReadonlyArray<string | number> | undefined,
): JsonValue => {
	const known = session.instances().some((i) => i.instance === instance);
	if (!known) {
		throw invalid("args", `Effect UI instance ${String(instance)} was not found.`, {
			message: messages.message("errInstanceNotFound", instance),
		});
	}
	let found: { readonly seq: number; readonly model: JsonValue; readonly props: JsonValue } | undefined;
	if (at !== undefined) {
		for (const entry of session.entries()) {
			if (wireInstanceOf(entry) !== instance) continue;
			if (entry.seq > at) break;
			const model = modelOf(entry);
			const props = propsOf(entry);
			if (model !== undefined) {
				found = { seq: entry.seq, model, props: props ?? null };
			}
		}
	} else {
		const current = session.state(instance);
		if (current !== undefined) {
			found = { seq: current.seq, model: toJson(current.model), props: toJson(current.props) };
		}
	}
	if (found === undefined) {
		throw invalid("args", `Effect UI instance ${String(instance)} was not found.`, {
			message: messages.message("errInstanceNotFound", instance),
		});
	}
	return toJson(selectPath(found, path));
};

export const queryDiffState = (session: Inspector.Session, seq: number, from?: number | undefined): JsonValue[] => {
	const entry = resolveEntry(session, seq);
	const afterModel = modelOf(entry);
	if (afterModel === undefined) return [];
	let beforeModel: JsonValue | undefined;
	if (from !== undefined) {
		beforeModel = modelOf(resolveEntry(session, from));
	} else {
		const prev = session.previous(seq);
		if (prev?.model !== undefined) {
			beforeModel = toJson(prev.model);
		}
	}
	if (beforeModel === undefined) return [];
	return Inspector.diff(beforeModel as never, afterModel as never).map((change) => toJson(change));
};

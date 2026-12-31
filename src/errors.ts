import { type ChordError, isChordError, type MessageData, PluginError } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";

const FALLBACK_ERROR_MESSAGE = "Something went wrong.";

/** Serialized Pi Roam `MessageData` envelope preserved on typed Chord errors. */
export const LocalizedMessageDataSchema = Schema.Struct({
	namespace: Schema.String,
	key: Schema.String,
	params: Schema.Array(Schema.Unknown),
});
export type LocalizedMessageData = typeof LocalizedMessageDataSchema.Type;

/**
 * Raised when a Chord target or member cannot be accessed: denied, revoked,
 * gone, released/ended, or missing a required tick grant.
 */
export class ChordUnavailableError extends Schema.TaggedError<ChordUnavailableError>()("ChordUnavailableError", {
	contract: Schema.optional(Schema.String),
	code: Schema.String,
	reason: Schema.optional(Schema.String),
	why: Schema.optional(Schema.String),
	i18n: Schema.optional(LocalizedMessageDataSchema),
	message: Schema.String,
}) {}

/**
 * Raised when a Chord hold, watch, or call fails due to a transient, broken,
 * transport, timeout, abort, or unexpected runtime error.
 */
export class ChordFailedError extends Schema.TaggedError<ChordFailedError>()("ChordFailedError", {
	contract: Schema.optional(Schema.String),
	code: Schema.String,
	reason: Schema.optional(Schema.String),
	i18n: Schema.optional(LocalizedMessageDataSchema),
	message: Schema.String,
	retryable: Schema.Boolean,
}) {}

/**
 * Raised when a Chord method or plugin action refuses a caller's request.
 */
export class ChordRefusedError extends Schema.TaggedError<ChordRefusedError>()("ChordRefusedError", {
	contract: Schema.optional(Schema.String),
	code: Schema.String,
	reason: Schema.optional(Schema.String),
	i18n: Schema.optional(LocalizedMessageDataSchema),
	message: Schema.String,
}) {}

/**
 * Raised when contract params or host address params fail schema validation.
 */
export class ChordInvalidParamsError extends Schema.TaggedError<ChordInvalidParamsError>()("ChordInvalidParamsError", {
	contract: Schema.optional(Schema.String),
	reason: Schema.String,
	i18n: Schema.optional(LocalizedMessageDataSchema),
	message: Schema.String,
}) {}

export const ChordQueryErrorSchema = Schema.Union([ChordUnavailableError, ChordFailedError, ChordInvalidParamsError]);
export type ChordQueryError = ChordUnavailableError | ChordFailedError | ChordInvalidParamsError;

export const ChordCommandErrorSchema = Schema.Union([
	ChordRefusedError,
	ChordUnavailableError,
	ChordFailedError,
	ChordInvalidParamsError,
]);
export type ChordCommandError = ChordRefusedError | ChordUnavailableError | ChordFailedError | ChordInvalidParamsError;

export function isChordUnavailableError(u: unknown): u is ChordUnavailableError {
	return u instanceof ChordUnavailableError;
}

export function isChordFailedError(u: unknown): u is ChordFailedError {
	return u instanceof ChordFailedError;
}

export function isChordRefusedError(u: unknown): u is ChordRefusedError {
	return u instanceof ChordRefusedError;
}

export function isChordInvalidParamsError(u: unknown): u is ChordInvalidParamsError {
	return u instanceof ChordInvalidParamsError;
}

function isLocalizedMessageData(value: unknown): value is LocalizedMessageData {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as {
		readonly namespace?: unknown;
		readonly key?: unknown;
		readonly params?: unknown;
	};
	return (
		typeof candidate.namespace === "string" && typeof candidate.key === "string" && Array.isArray(candidate.params)
	);
}

/**
 * Safely extracts a localized `MessageData` envelope from either a typed
 * `Chord*Error` (`error.i18n`) or a raw Chord/Plugin error (`error.details.message`).
 */
export function extractLocalizedMessageData(error: unknown): LocalizedMessageData | undefined {
	try {
		if (typeof error !== "object" || error === null) return undefined;
		if ("i18n" in error) {
			const i18n = (error as { readonly i18n?: unknown }).i18n;
			if (isLocalizedMessageData(i18n)) return i18n;
		}
		if ("details" in error) {
			const details = (error as { readonly details?: unknown }).details;
			if (typeof details === "object" && details !== null && "message" in details) {
				const message = (details as { readonly message?: unknown }).message;
				if (isLocalizedMessageData(message)) return message;
			}
		}
		return undefined;
	} catch {
		return undefined;
	}
}

/**
 * Formats any thrown value into a safe human-readable display string.
 * Never overwrites a readable `error.message` with a raw camelCase `details.message.key`.
 * Never throws, even for null-prototype objects or throwing getters.
 */
export function formatChordErrorMessage(error: unknown): string {
	try {
		if (error instanceof Error) {
			if (error.message.length > 0) return error.message;
			const localized = extractLocalizedMessageData(error);
			if (localized !== undefined) return localized.key;
			return error.name || FALLBACK_ERROR_MESSAGE;
		}
		if (typeof error === "string") {
			return error.length > 0 ? error : FALLBACK_ERROR_MESSAGE;
		}
		if (typeof error === "object" && error !== null && "message" in error) {
			const msg = (error as { readonly message?: unknown }).message;
			if (typeof msg === "string" && msg.length > 0) return msg;
		}
		const localized = extractLocalizedMessageData(error);
		if (localized !== undefined) return localized.key;
		const text = String(error);
		return text.length > 0 ? text : FALLBACK_ERROR_MESSAGE;
	} catch {
		return FALLBACK_ERROR_MESSAGE;
	}
}

/**
 * Renders a Chord error in the active language via `i18n.render(...)` when it
 * carries a `MessageData` envelope and a translation resolves; otherwise falls
 * back to the human-readable `formatChordErrorMessage(error)`.
 */
export function renderChordError(error: unknown, i18n?: { readonly render: (data: MessageData) => string }): string {
	const localized = extractLocalizedMessageData(error);
	if (localized !== undefined && i18n !== undefined) {
		try {
			const rendered = i18n.render(localized as MessageData);
			if (rendered.length > 0 && rendered !== localized.key) {
				return rendered;
			}
		} catch {
			// Fall back to human-readable message.
		}
	}
	return formatChordErrorMessage(error);
}

export interface ClassifyChordErrorOptions {
	readonly contract?: string | undefined;
	readonly forCommand?: boolean | undefined;
}

function readStringCode(error: unknown): string | undefined {
	try {
		if (typeof error === "object" && error !== null && "code" in error) {
			const code = (error as { readonly code?: unknown }).code;
			return typeof code === "string" ? code : undefined;
		}
		return undefined;
	} catch {
		return undefined;
	}
}

function readStringReason(error: unknown): string | undefined {
	try {
		if (typeof error === "object" && error !== null && "reason" in error) {
			const reason = (error as { readonly reason?: unknown }).reason;
			return typeof reason === "string" ? reason : undefined;
		}
		return undefined;
	} catch {
		return undefined;
	}
}

function classifyKnownChordError(
	error: ChordError,
	contract: string | undefined,
	forCommand: boolean,
): ChordCommandError {
	const message = formatChordErrorMessage(error);
	const i18n = extractLocalizedMessageData(error);
	const why = i18n?.key;

	switch (error.code) {
		case "forbidden":
		case "gone":
		case "released":
			return new ChordUnavailableError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				...(why !== undefined ? { why } : {}),
				...(i18n !== undefined ? { i18n } : {}),
				message,
			});

		case "invalid":
			if (error.reason === "params" || error.reason === "host_address") {
				return new ChordInvalidParamsError({
					...(contract !== undefined ? { contract } : {}),
					reason: error.reason,
					...(i18n !== undefined ? { i18n } : {}),
					message,
				});
			}
			if (forCommand) {
				return new ChordRefusedError({
					...(contract !== undefined ? { contract } : {}),
					code: error.code,
					reason: error.reason,
					...(i18n !== undefined ? { i18n } : {}),
					message,
				});
			}
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				reason: error.reason,
				...(i18n !== undefined ? { i18n } : {}),
				message,
				retryable: false,
			});

		case "too_large":
			if (forCommand) {
				return new ChordRefusedError({
					...(contract !== undefined ? { contract } : {}),
					code: error.code,
					...(error.reason !== undefined ? { reason: error.reason } : {}),
					...(i18n !== undefined ? { i18n } : {}),
					message,
				});
			}
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				...(i18n !== undefined ? { i18n } : {}),
				message,
				retryable: false,
			});

		case "unavailable":
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				...(i18n !== undefined ? { i18n } : {}),
				message,
				retryable: error.reason !== "undeclared" && error.reason !== "version" && error.reason !== "storage_failed",
			});

		case "contract_mismatch":
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				...(i18n !== undefined ? { i18n } : {}),
				message,
				retryable: error.reason === "updating",
			});

		case "not_ready":
		case "aborted":
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(i18n !== undefined ? { i18n } : {}),
				message,
				retryable: true,
			});
	}
}

/**
 * Classifies a ChordError, PluginError, or unknown failure into one of the
 * typed tagged errors used by `PiChord`, `Query.StreamService`, and `Command.Service`.
 */
export function classifyChordError(
	error: unknown,
	options: { readonly contract?: string | undefined; readonly forCommand: true },
): ChordCommandError;
export function classifyChordError(
	error: unknown,
	options?: { readonly contract?: string | undefined; readonly forCommand?: false | undefined },
): ChordQueryError;
export function classifyChordError(error: unknown, options?: ClassifyChordErrorOptions): ChordCommandError;
export function classifyChordError(error: unknown, options?: ClassifyChordErrorOptions): ChordCommandError {
	const contract = options?.contract;
	const forCommand = options?.forCommand === true;

	if (isChordUnavailableError(error) || isChordFailedError(error) || isChordInvalidParamsError(error)) {
		return error;
	}
	if (isChordRefusedError(error)) {
		if (forCommand) return error;
		return new ChordFailedError({
			...(error.contract !== undefined ? { contract: error.contract } : contract !== undefined ? { contract } : {}),
			code: error.code,
			...(error.reason !== undefined ? { reason: error.reason } : {}),
			...(error.i18n !== undefined ? { i18n: error.i18n } : {}),
			message: error.message,
			retryable: false,
		});
	}

	const i18n = extractLocalizedMessageData(error);

	if (isChordError(error)) {
		return classifyKnownChordError(error, contract, forCommand);
	}

	if (error instanceof PluginError) {
		const message = formatChordErrorMessage(error);
		if (forCommand) {
			return new ChordRefusedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(i18n !== undefined ? { i18n } : {}),
				message,
			});
		}
		return new ChordFailedError({
			...(contract !== undefined ? { contract } : {}),
			code: error.code,
			...(i18n !== undefined ? { i18n } : {}),
			message,
			retryable: false,
		});
	}

	const code = readStringCode(error);
	if (code === "not_found" || code === "forbidden" || code === "gone" || code === "released") {
		const reason = readStringReason(error);
		const why = i18n?.key;
		return new ChordUnavailableError({
			...(contract !== undefined ? { contract } : {}),
			code,
			...(reason !== undefined ? { reason } : {}),
			...(why !== undefined ? { why } : {}),
			...(i18n !== undefined ? { i18n } : {}),
			message: formatChordErrorMessage(error),
		});
	}

	if (code === "invalid") {
		const reason = readStringReason(error) ?? "invalid";
		if (reason === "params" || reason === "host_address") {
			return new ChordInvalidParamsError({
				...(contract !== undefined ? { contract } : {}),
				reason,
				...(i18n !== undefined ? { i18n } : {}),
				message: formatChordErrorMessage(error),
			});
		}
		if (forCommand) {
			return new ChordRefusedError({
				...(contract !== undefined ? { contract } : {}),
				code,
				reason,
				...(i18n !== undefined ? { i18n } : {}),
				message: formatChordErrorMessage(error),
			});
		}
		return new ChordFailedError({
			...(contract !== undefined ? { contract } : {}),
			code,
			reason,
			...(i18n !== undefined ? { i18n } : {}),
			message: formatChordErrorMessage(error),
			retryable: false,
		});
	}

	if (code === "unavailable" || code === "aborted" || code === "not_ready") {
		const reason = readStringReason(error);
		return new ChordFailedError({
			...(contract !== undefined ? { contract } : {}),
			code,
			...(reason !== undefined ? { reason } : {}),
			...(i18n !== undefined ? { i18n } : {}),
			message: formatChordErrorMessage(error),
			retryable: reason !== "undeclared" && reason !== "version" && reason !== "storage_failed",
		});
	}

	return new ChordFailedError({
		...(contract !== undefined ? { contract } : {}),
		code: code ?? "unknown",
		...(i18n !== undefined ? { i18n } : {}),
		message: formatChordErrorMessage(error),
		retryable: false,
	});
}

import { type ChordError, isChordError, PluginError } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";

const FALLBACK_ERROR_MESSAGE = "Something went wrong.";

/**
 * Raised when a Chord target or member cannot be accessed: denied, revoked,
 * gone, released/ended, or missing a required tick grant.
 */
export class ChordUnavailableError extends Schema.TaggedError<ChordUnavailableError>()("ChordUnavailableError", {
	contract: Schema.optional(Schema.String),
	code: Schema.String,
	reason: Schema.optional(Schema.String),
	why: Schema.optional(Schema.String),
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
	message: Schema.String,
}) {}

/**
 * Raised when contract params or host address params fail schema validation.
 */
export class ChordInvalidParamsError extends Schema.TaggedError<ChordInvalidParamsError>()("ChordInvalidParamsError", {
	contract: Schema.optional(Schema.String),
	reason: Schema.String,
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

/**
 * Safely extracts a localized message key from a Chord/Plugin error's
 * `details.message` envelope (`{ namespace, key, params }`). Never throws.
 */
function extractLocalizedMessageKey(error: unknown): string | undefined {
	try {
		if (typeof error !== "object" || error === null || !("details" in error)) {
			return undefined;
		}
		const details = (error as { readonly details?: unknown }).details;
		if (typeof details !== "object" || details === null || !("message" in details)) {
			return undefined;
		}
		const message = (details as { readonly message?: unknown }).message;
		if (typeof message !== "object" || message === null) {
			return undefined;
		}
		const candidate = message as {
			readonly namespace?: unknown;
			readonly key?: unknown;
			readonly params?: unknown;
		};
		return typeof candidate.namespace === "string" &&
			typeof candidate.key === "string" &&
			Array.isArray(candidate.params)
			? candidate.key
			: undefined;
	} catch {
		return undefined;
	}
}

/**
 * Formats any thrown value into a safe display string. Never throws, even for
 * null-prototype objects or throwing `message` / `details` / `toString` getters.
 */
export function formatChordErrorMessage(error: unknown): string {
	try {
		const localizedKey = extractLocalizedMessageKey(error);
		if (localizedKey !== undefined) {
			return localizedKey;
		}
		if (error instanceof Error) {
			return error.message.length > 0 ? error.message : error.name || FALLBACK_ERROR_MESSAGE;
		}
		if (typeof error === "string") {
			return error.length > 0 ? error : FALLBACK_ERROR_MESSAGE;
		}
		const text = String(error);
		return text.length > 0 ? text : FALLBACK_ERROR_MESSAGE;
	} catch {
		return FALLBACK_ERROR_MESSAGE;
	}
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
	const why = extractLocalizedMessageKey(error);

	switch (error.code) {
		case "forbidden":
		case "gone":
		case "released":
			return new ChordUnavailableError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				...(why !== undefined ? { why } : {}),
				message,
			});

		case "invalid":
			if (error.reason === "params" || error.reason === "host_address") {
				return new ChordInvalidParamsError({
					...(contract !== undefined ? { contract } : {}),
					reason: error.reason,
					message,
				});
			}
			if (forCommand) {
				return new ChordRefusedError({
					...(contract !== undefined ? { contract } : {}),
					code: error.code,
					reason: error.reason,
					message,
				});
			}
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				reason: error.reason,
				message,
				retryable: false,
			});

		case "too_large":
			if (forCommand) {
				return new ChordRefusedError({
					...(contract !== undefined ? { contract } : {}),
					code: error.code,
					...(error.reason !== undefined ? { reason: error.reason } : {}),
					message,
				});
			}
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				message,
				retryable: false,
			});

		case "unavailable":
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				message,
				retryable: error.reason !== "undeclared" && error.reason !== "version" && error.reason !== "storage_failed",
			});

		case "contract_mismatch":
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				...(error.reason !== undefined ? { reason: error.reason } : {}),
				message,
				retryable: error.reason === "updating",
			});

		case "not_ready":
		case "aborted":
			return new ChordFailedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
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
			message: error.message,
			retryable: false,
		});
	}

	if (isChordError(error)) {
		return classifyKnownChordError(error, contract, forCommand);
	}

	if (error instanceof PluginError) {
		const message = formatChordErrorMessage(error);
		if (forCommand) {
			return new ChordRefusedError({
				...(contract !== undefined ? { contract } : {}),
				code: error.code,
				message,
			});
		}
		return new ChordFailedError({
			...(contract !== undefined ? { contract } : {}),
			code: error.code,
			message,
			retryable: false,
		});
	}

	const code = readStringCode(error);
	if (code === "not_found" || code === "forbidden" || code === "gone" || code === "released") {
		const reason = readStringReason(error);
		const why = extractLocalizedMessageKey(error);
		return new ChordUnavailableError({
			...(contract !== undefined ? { contract } : {}),
			code,
			...(reason !== undefined ? { reason } : {}),
			...(why !== undefined ? { why } : {}),
			message: formatChordErrorMessage(error),
		});
	}

	if (code === "invalid") {
		const reason = readStringReason(error) ?? "invalid";
		if (reason === "params" || reason === "host_address") {
			return new ChordInvalidParamsError({
				...(contract !== undefined ? { contract } : {}),
				reason,
				message: formatChordErrorMessage(error),
			});
		}
		if (forCommand) {
			return new ChordRefusedError({
				...(contract !== undefined ? { contract } : {}),
				code,
				reason,
				message: formatChordErrorMessage(error),
			});
		}
		return new ChordFailedError({
			...(contract !== undefined ? { contract } : {}),
			code,
			reason,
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
			message: formatChordErrorMessage(error),
			retryable: reason !== "undeclared" && reason !== "version" && reason !== "storage_failed",
		});
	}

	return new ChordFailedError({
		...(contract !== undefined ? { contract } : {}),
		code: code ?? "unknown",
		message: formatChordErrorMessage(error),
		retryable: false,
	});
}

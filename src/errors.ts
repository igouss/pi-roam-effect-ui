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
	// TODO
}

export function isChordFailedError(u: unknown): u is ChordFailedError {
	// TODO
}

export function isChordRefusedError(u: unknown): u is ChordRefusedError {
	// TODO
}

export function isChordInvalidParamsError(u: unknown): u is ChordInvalidParamsError {
	// TODO
}

/**
 * Safely extracts a localized `MessageData` envelope from either a typed
 * `Chord*Error` (`error.i18n`) or a raw Chord/Plugin error (`error.details.message`).
 */
export function extractLocalizedMessageData(error: unknown): LocalizedMessageData | undefined {
	// TODO
}

/**
 * Formats any thrown value into a safe human-readable display string.
 * Never overwrites a readable `error.message` with a raw camelCase `details.message.key`.
 * Never throws, even for null-prototype objects or throwing getters.
 */
export function formatChordErrorMessage(error: unknown): string {
	// TODO
}

/**
 * Renders a Chord error in the active language via `i18n.render(...)` when it
 * carries a `MessageData` envelope and a translation resolves; otherwise falls
 * back to the human-readable `formatChordErrorMessage(error)`.
 */
export function renderChordError(error: unknown, i18n?: { readonly render: (data: MessageData) => string }): string {
	// TODO
}

export interface ClassifyChordErrorOptions {
	readonly contract?: string | undefined;
	readonly forCommand?: boolean | undefined;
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
	// TODO
}

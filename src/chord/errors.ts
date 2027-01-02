// Minimal Chord error model (2 tagged errors) preserving Pi Roam's human
// messages and localized `MessageData` envelopes.

import {
	type ChordErrorCode,
	isChordError,
	type Language,
	type MessageData,
	PluginError,
	renderMessage,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { PiMessageDataSchema } from "../schema.ts";

const isTaggedChordError = <Tag extends "ChordUnavailableError" | "ChordFailedError">(
	error: unknown,
	tag: Tag,
): error is {
	readonly _tag: Tag;
	readonly message: string;
	readonly code?: string | undefined;
	readonly i18n?: MessageData | undefined;
} =>
	typeof error === "object" &&
	error !== null &&
	(error as { readonly _tag?: unknown })._tag === tag &&
	typeof (error as { readonly message?: unknown }).message === "string";

/** Cross-bundle-safe guard for `ChordUnavailableError` (matches `instanceof` or structural `_tag`). */
export function isChordUnavailableError(error: unknown): error is ChordUnavailableError {
	return error instanceof ChordUnavailableError || isTaggedChordError(error, "ChordUnavailableError");
}

/** Cross-bundle-safe guard for `ChordFailedError` (matches `instanceof` or structural `_tag`). */
export function isChordFailedError(error: unknown): error is ChordFailedError {
	return error instanceof ChordFailedError || isTaggedChordError(error, "ChordFailedError");
}

/**
 * Returns `true` for expected lifecycle teardown rejections (`AbortSignal`
 * aborted, Chord `aborted`/`released`, or `AbortError`) that should not trigger
 * error or warning reports during unmount/reload.
 */
export function isExpectedTeardownError(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted === true) return true;
	if (isChordError(error, "aborted") || isChordError(error, "released")) return true;
	if (error instanceof Error && error.name === "AbortError") return true;
	return false;
}

const extractMessageData = (error: unknown): MessageData | undefined => {
	if (!isChordError(error)) return undefined;
	const details = (error as { readonly details?: unknown }).details;
	if (typeof details !== "object" || details === null) return undefined;
	const msg = (details as { readonly message?: unknown }).message;
	if (
		typeof msg === "object" &&
		msg !== null &&
		typeof (msg as Record<string, unknown>).namespace === "string" &&
		typeof (msg as Record<string, unknown>).key === "string" &&
		Array.isArray((msg as Record<string, unknown>).params)
	) {
		return msg as MessageData;
	}
	return undefined;
};

/** Formats any Chord or JS error into a human-readable string, using `language` when available. */
export function formatChordError(error: unknown, language?: Language): string {
	if (isChordUnavailableError(error) || isChordFailedError(error)) {
		if (error.i18n !== undefined && language !== undefined) {
			return renderMessage(error.i18n, language);
		}
		return error.message;
	}
	const i18n = extractMessageData(error);
	if (i18n !== undefined && language !== undefined) {
		return renderMessage(i18n, language);
	}
	if (error instanceof Error && error.message.length > 0) return error.message;
	if (i18n !== undefined) return i18n.key;
	return typeof error === "string" && error.length > 0 ? error : "Unknown Chord error";
}

/** Denial, revocation, missing grant, or gone/ended object. */
export class ChordUnavailableError extends Schema.TaggedError<ChordUnavailableError>()(
	"ChordUnavailableError",
	{
		message: Schema.String,
		i18n: Schema.optional(PiMessageDataSchema),
	},
) {}

/** Transport, validation, broken object, or unexpected Chord failure. */
export class ChordFailedError extends Schema.TaggedError<ChordFailedError>()(
	"ChordFailedError",
	{
		message: Schema.String,
		code: Schema.optional(Schema.String),
		i18n: Schema.optional(PiMessageDataSchema),
	},
) {}

export type ChordErrorValue = ChordUnavailableError | ChordFailedError;

// Exhaustive classification of every `ChordErrorCode`: adding a new code to Chord
// fails `tsc` here instead of silently falling through to `ChordFailedError`.
const CHORD_CODE_KIND: Readonly<Record<ChordErrorCode, "unavailable" | "failed">> = {
	forbidden: "unavailable",
	gone: "unavailable",
	unavailable: "unavailable",
	not_ready: "unavailable",
	contract_mismatch: "unavailable",
	invalid: "failed",
	released: "failed",
	too_large: "failed",
	aborted: "failed",
};

const extractErrorCode = (error: unknown): string | undefined => {
	if (isChordError(error)) return error.code;
	if (error instanceof PluginError) return error.code;
	if (
		typeof error === "object" &&
		error !== null &&
		typeof (error as { readonly code?: unknown }).code === "string" &&
		(error as { readonly name?: unknown }).name === "PluginError"
	) {
		return (error as { readonly code: string }).code;
	}
	return undefined;
};

/** Converts any thrown Chord, Plugin, or JS error into `ChordUnavailableError` or `ChordFailedError`. */
export function toChordError(error: unknown): ChordErrorValue {
	if (error instanceof ChordUnavailableError || error instanceof ChordFailedError) return error;
	if (isTaggedChordError(error, "ChordUnavailableError")) {
		return new ChordUnavailableError({
			message: error.message,
			...(error.i18n !== undefined ? { i18n: error.i18n } : {}),
		});
	}
	if (isTaggedChordError(error, "ChordFailedError")) {
		return new ChordFailedError({
			message: error.message,
			...(error.code !== undefined ? { code: error.code } : {}),
			...(error.i18n !== undefined ? { i18n: error.i18n } : {}),
		});
	}
	const i18n = extractMessageData(error);
	const message = formatChordError(error);
	if (isChordError(error) && CHORD_CODE_KIND[error.code] === "unavailable") {
		return new ChordUnavailableError({ message, ...(i18n !== undefined ? { i18n } : {}) });
	}
	const code = extractErrorCode(error);
	return new ChordFailedError({
		message,
		...(code !== undefined ? { code } : {}),
		...(i18n !== undefined ? { i18n } : {}),
	});
}

/** Converts a denial/ended cause directly into `ChordUnavailableError`. */
export function toChordUnavailable(error: unknown, fallback = "Not available"): ChordUnavailableError {
	if (error instanceof ChordUnavailableError) return error;
	if (isTaggedChordError(error, "ChordUnavailableError")) {
		return new ChordUnavailableError({
			message: error.message,
			...(error.i18n !== undefined ? { i18n: error.i18n } : {}),
		});
	}
	const i18n = extractMessageData(error);
	const message = error === undefined ? fallback : formatChordError(error);
	return new ChordUnavailableError({ message, ...(i18n !== undefined ? { i18n } : {}) });
}

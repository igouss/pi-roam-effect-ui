// Minimal Chord error model (2 tagged errors) preserving Pi Roam's human
// messages and localized `MessageData` envelopes.

import {
	isChordError,
	type Language,
	type MessageData,
	renderMessage,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { PiMessageDataSchema } from "../schema.ts";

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
	if (error instanceof ChordUnavailableError || error instanceof ChordFailedError) {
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

const UNAVAILABLE_CODES = new Set(["denied", "forbidden", "revoked", "gone", "not_found"]);

/** Converts any thrown Chord error into `ChordUnavailableError` or `ChordFailedError`. */
export function toChordError(error: unknown): ChordErrorValue {
	if (error instanceof ChordUnavailableError || error instanceof ChordFailedError) return error;
	const i18n = extractMessageData(error);
	const message = formatChordError(error);
	if (isChordError(error) && UNAVAILABLE_CODES.has(error.code)) {
		return new ChordUnavailableError({ message, ...(i18n !== undefined ? { i18n } : {}) });
	}
	return new ChordFailedError({
		message,
		...(isChordError(error) ? { code: error.code } : {}),
		...(i18n !== undefined ? { i18n } : {}),
	});
}

/** Converts a denial/ended cause directly into `ChordUnavailableError`. */
export function toChordUnavailable(error: unknown, fallback = "Not available"): ChordUnavailableError {
	if (error instanceof ChordUnavailableError) return error;
	const i18n = extractMessageData(error);
	const message = error === undefined ? fallback : formatChordError(error);
	return new ChordUnavailableError({ message, ...(i18n !== undefined ? { i18n } : {}) });
}

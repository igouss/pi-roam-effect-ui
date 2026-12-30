// Single full-stack `@alchemy.run/domain` source of truth for `igouss.smoke-consumer`.
// Defines branded IDs, typed Rejections, Events, Commands, Aggregate (with invariants),
// and Read View — zero duplicate schemas anywhere in contract/server/worker/web.

import * as Schema from "effect/Schema";
import { Aggregate, Command, Event, Rejection, View } from "../../src/domain/index.ts";

export const SmokeDocId = Schema.String.pipe(Schema.brand("SmokeDocId"));
export type SmokeDocId = typeof SmokeDocId.Type;

export const MAX_NOTES_LENGTH = 500;

export const SmokeDocState = Schema.Struct({
	title: Schema.String,
	enabled: Schema.Boolean,
	notes: Schema.String,
});
export type SmokeDocState = typeof SmokeDocState.Type;

// --- Rejections (travel across Chord wire as typed values!) ---

export class TitleEmpty extends Rejection("TitleEmpty", {}) {}

export class NotesTooLong extends Rejection("NotesTooLong", {
	maxLength: Schema.Int,
	actualLength: Schema.Int,
}) {}

// --- Events ---

export class SmokeDocConfigured extends Event("SmokeDocConfigured", {
	title: Schema.String,
	notes: Schema.String,
}) {}

export class SmokeDocToggled extends Event("SmokeDocToggled", {
	enabled: Schema.Boolean,
}) {}

// --- Commands ---

export class ConfigureSmokeDoc extends Command(
	"ConfigureSmokeDoc",
	{
		input: {
			docId: SmokeDocId,
			title: Schema.String,
			notes: Schema.String,
		},
		events: [SmokeDocConfigured],
		rejects: [TitleEmpty, NotesTooLong],
		reply: { updatedVersion: Schema.Int },
	},
	{ description: "Update a smoke document's title and notes." },
) {}

export class ToggleSmokeDoc extends Command(
	"ToggleSmokeDoc",
	{
		input: {
			docId: SmokeDocId,
			enabled: Schema.Boolean,
		},
		events: [SmokeDocToggled],
		rejects: [],
		reply: { enabled: Schema.Boolean },
	},
	{ description: "Enable or disable a smoke document." },
) {}

// --- Aggregate ---

export class SmokeDocAggregate extends Aggregate("SmokeDoc", {
	id: SmokeDocId,
	state: SmokeDocState,
	initial: {
		title: "Untitled Document",
		enabled: true,
		notes: "",
	},
	commands: [ConfigureSmokeDoc, ToggleSmokeDoc],
	keyOf: (cmd) => cmd.docId,
	invariants: {
		NonEmptyTitleWhenEnabled: (state) => !state.enabled || state.title.trim().length > 0,
	},
	decide: {
		ConfigureSmokeDoc: (_state, cmd) => {
			if (cmd.title.trim().length === 0) return new TitleEmpty();
			if (cmd.notes.length > MAX_NOTES_LENGTH) {
				return new NotesTooLong({
					maxLength: MAX_NOTES_LENGTH,
					actualLength: cmd.notes.length,
				});
			}
			return [new SmokeDocConfigured({ title: cmd.title.trim(), notes: cmd.notes })];
		},
		ToggleSmokeDoc: (_state, cmd) => [new SmokeDocToggled({ enabled: cmd.enabled })],
	},
	evolve: {
		SmokeDocConfigured: (state, event) => ({
			...state,
			title: event.title,
			notes: event.notes,
		}),
		SmokeDocToggled: (state, event) => ({
			...state,
			enabled: event.enabled,
		}),
	},
	reply: {
		ConfigureSmokeDoc: (_state, events) => ({ updatedVersion: events.length }),
		ToggleSmokeDoc: (state) => ({ enabled: state.enabled }),
	},
}) {}

// --- Read View ---

export class SmokeDocOverview extends View("SmokeDocOverview", {
	from: [SmokeDocAggregate],
	key: SmokeDocAggregate,
	state: SmokeDocState,
	initial: {
		title: "Untitled Document",
		enabled: true,
		notes: "",
	},
	evolve: {
		SmokeDocConfigured: (view, event) => ({
			...view,
			title: event.title,
			notes: event.notes,
		}),
		SmokeDocToggled: (view, event) => ({
			...view,
			enabled: event.enabled,
		}),
	},
}) {}

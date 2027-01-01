// Compiled Pi Roam ThingKind generated directly from `domain.ts`.

import { editor, viewer } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { defineDomainThing } from "../../src/domain/index.ts";
import { SmokeDocAggregate, SmokeDocConfigured, SmokeDocOverview } from "./domain.ts";
import { messages } from "./messages.ts";
import { smokeConsumerPlugin } from "./plugin.ts";

export const SmokeDocView = smokeConsumerPlugin.view("doc");

export const SmokeDoc = defineDomainThing(smokeConsumerPlugin, {
	name: "smoke-doc",
	aggregate: SmokeDocAggregate,
	idField: "docId",
	views: {
		doc: SmokeDocOverview,
	},
	input: Schema.Struct({
		title: Schema.optional(Schema.String),
		notes: Schema.optional(Schema.String),
	}),
	initialEvents: (_id, input) => [
		new SmokeDocConfigured({
			title: input.title ?? "Untitled Document",
			notes: input.notes ?? "",
		}),
	],
	seed: {
		name: "Smoke Document",
		input: {
			title: "Alpha Smoke Doc",
			notes: "Initial seeded notes.",
		},
	},
	ticks: {
		read: { label: messages.message("tickRead"), atLeast: viewer },
		edit: { label: messages.message("tickEdit"), atLeast: editor },
	},
});

export { messages };

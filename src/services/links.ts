// Pi Roam navigation service wrapping `useLinks()` (FR-6.1).

import type { Destination, Links, Target } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { PiGroupIdSchema, PiPersonIdSchema, PiThingIdSchema, PiViewIdSchema, PiWorkspaceIdSchema } from "../schema.ts";

export const TargetSchema: Schema.Codec<Target> = Schema.Union([
	Schema.Struct({
		kind: Schema.Literal("workspace"),
		workspace: PiWorkspaceIdSchema,
	}),
	Schema.Struct({
		kind: Schema.Literal("thing"),
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
	}),
	Schema.Struct({
		kind: Schema.Literal("person"),
		workspace: PiWorkspaceIdSchema,
		person: PiPersonIdSchema,
	}),
	Schema.Struct({
		kind: Schema.Literal("group"),
		workspace: PiWorkspaceIdSchema,
		group: PiGroupIdSchema,
	}),
]);

export const DestinationSchema: Schema.Codec<Destination> = Schema.Union([
	Schema.Struct({
		kind: Schema.Literal("piece"),
		piece: Schema.Array(Schema.String),
	}),
	Schema.Struct({
		kind: Schema.Literal("settings"),
	}),
	Schema.Struct({
		kind: Schema.Literal("app"),
		app: PiViewIdSchema,
		piece: Schema.optionalKey(Schema.Array(Schema.String)),
	}),
	Schema.Struct({
		kind: Schema.Literal("view"),
		view: PiViewIdSchema,
		piece: Schema.optionalKey(Schema.Array(Schema.String)),
	}),
	Schema.Struct({
		kind: Schema.Literal("default"),
	}),
]);

export interface PiLinksService {
	readonly href: (target: Target, to?: Destination) => string;
	readonly hrefEffect: (target: Target, to?: Destination) => Effect.Effect<string>;
	readonly open: (target: Target, to?: Destination) => void;
	readonly replace: (target: Target, to?: Destination) => void;
	readonly openEffect: (target: Target, to?: Destination) => Effect.Effect<void>;
	readonly replaceEffect: (target: Target, to?: Destination) => Effect.Effect<void>;
}

export class PiLinks extends Context.Service<PiLinks, PiLinksService>()("igouss.effect-ui/PiLinks") {
	static href(target: Target, to?: Destination): Effect.Effect<string, never, PiLinks> {
		// TODO
	}

	static open(target: Target, to?: Destination): Effect.Effect<void, never, PiLinks> {
		// TODO
	}

	static replace(target: Target, to?: Destination): Effect.Effect<void, never, PiLinks> {
		// TODO
	}
}

export class OpenLink extends Command.Service<OpenLink>()("igouss.effect-ui/OpenLink", {
	args: {
		target: TargetSchema,
		to: Schema.optional(DestinationSchema),
	},
}) {
	static to(target: Target, to?: Destination) {
		// TODO
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiLinks,
			(links) =>
				({ target, to }) =>
					links.openEffect(target, to),
		),
	);
}

export class ReplaceLink extends Command.Service<ReplaceLink>()("igouss.effect-ui/ReplaceLink", {
	args: {
		target: TargetSchema,
		to: Schema.optional(DestinationSchema),
	},
}) {
	static to(target: Target, to?: Destination) {
		// TODO
	}

	static readonly live = this.toLayer(
		Effect.map(
			PiLinks,
			(links) =>
				({ target, to }) =>
					links.replaceEffect(target, to),
		),
	);
}

/**
 * Builds a `PiLinksService` reading the latest `Links` instance from `getLinks`
 * so volatile React callbacks never trigger island remounts.
 */
export const makePiLinksService = (getLinks: () => Links): PiLinksService => {
	// TODO
};

export const PiLinksLayer = (service: PiLinksService): Layer.Layer<PiLinks | OpenLink | ReplaceLink> =>
	{
	// TODO
};

export const makePiLinksLayer = (getLinks: () => Links): Layer.Layer<PiLinks | OpenLink | ReplaceLink> =>
	{
	// TODO
};

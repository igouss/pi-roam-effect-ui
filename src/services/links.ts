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
		return Effect.flatMap(PiLinks, (links) => links.hrefEffect(target, to));
	}

	static open(target: Target, to?: Destination): Effect.Effect<void, never, PiLinks> {
		return Effect.flatMap(PiLinks, (links) => links.openEffect(target, to));
	}

	static replace(target: Target, to?: Destination): Effect.Effect<void, never, PiLinks> {
		return Effect.flatMap(PiLinks, (links) => links.replaceEffect(target, to));
	}
}

export class OpenLink extends Command.Service<OpenLink>()("igouss.effect-ui/OpenLink", {
	args: {
		target: TargetSchema,
		to: Schema.optional(DestinationSchema),
	},
}) {
	static to(target: Target, to?: Destination) {
		return OpenLink.make({ target, ...(to !== undefined ? { to } : {}) });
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
		return ReplaceLink.make({ target, ...(to !== undefined ? { to } : {}) });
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
	const open = (target: Target, to?: Destination): void => {
		const links = getLinks();
		if (to !== undefined) {
			links.open(target, to);
		} else {
			links.open(target);
		}
	};
	const replace = (target: Target, to?: Destination): void => {
		const links = getLinks();
		if (to !== undefined) {
			links.replace(target, to);
		} else {
			links.replace(target);
		}
	};
	const href = (target: Target, to?: Destination): string => {
		const links = getLinks();
		return to !== undefined ? links.href(target, to) : links.href(target);
	};
	return {
		href,
		hrefEffect: (target, to) => Effect.sync(() => href(target, to)),
		open,
		replace,
		openEffect: (target, to) => Effect.sync(() => open(target, to)),
		replaceEffect: (target, to) => Effect.sync(() => replace(target, to)),
	};
};

export const PiLinksLayer = (service: PiLinksService): Layer.Layer<PiLinks | OpenLink | ReplaceLink> =>
	Layer.provideMerge(Layer.mergeAll(OpenLink.live, ReplaceLink.live), Layer.succeed(PiLinks, service));

export const makePiLinksLayer = (getLinks: () => Links): Layer.Layer<PiLinks | OpenLink | ReplaceLink> =>
	PiLinksLayer(makePiLinksService(getLinks));

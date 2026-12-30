// Pi Roam navigation service wrapping `useLinks()` (FR-6.1).

import type { GroupId, PersonId, ThingId, ViewId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Destination, Links, Target } from "@earendil-works/pi-roam/v1/web";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";

const WorkspaceIdSchema = Schema.String as unknown as Schema.Codec<WorkspaceId, string>;
const ThingIdSchema = Schema.String as unknown as Schema.Codec<ThingId, string>;
const PersonIdSchema = Schema.String as unknown as Schema.Codec<PersonId, string>;
const GroupIdSchema = Schema.String as unknown as Schema.Codec<GroupId, string>;
const ViewIdSchema = Schema.String as unknown as Schema.Codec<ViewId, string>;

export const TargetSchema: Schema.Codec<Target> = Schema.Union([
	Schema.Struct({
		kind: Schema.Literal("workspace"),
		workspace: WorkspaceIdSchema,
	}),
	Schema.Struct({
		kind: Schema.Literal("thing"),
		workspace: WorkspaceIdSchema,
		thing: ThingIdSchema,
	}),
	Schema.Struct({
		kind: Schema.Literal("person"),
		workspace: WorkspaceIdSchema,
		person: PersonIdSchema,
	}),
	Schema.Struct({
		kind: Schema.Literal("group"),
		workspace: WorkspaceIdSchema,
		group: GroupIdSchema,
	}),
]) as unknown as Schema.Codec<Target>;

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
		app: ViewIdSchema,
		piece: Schema.optional(Schema.Array(Schema.String)),
	}),
	Schema.Struct({
		kind: Schema.Literal("view"),
		view: ViewIdSchema,
		piece: Schema.optional(Schema.Array(Schema.String)),
	}),
	Schema.Struct({
		kind: Schema.Literal("default"),
	}),
]) as unknown as Schema.Codec<Destination>;

export interface PiLinksService {
	readonly href: (target: Target, to?: Destination) => string;
	readonly open: (target: Target, to?: Destination) => void;
	readonly replace: (target: Target, to?: Destination) => void;
}

export class PiLinks extends Context.Service<PiLinks, PiLinksService>()("igouss.effect-ui/PiLinks") {}

export class OpenLink extends Command.Service<OpenLink>()("igouss.effect-ui/OpenLink", {
	args: {
		target: TargetSchema,
		to: Schema.optional(DestinationSchema),
	},
}) {
	static readonly live = this.toLayer(
		Effect.map(
			PiLinks,
			(links) =>
				({ target, to }) =>
					Effect.sync(() => {
						if (to !== undefined) {
							links.open(target, to);
						} else {
							links.open(target);
						}
					}),
		),
	);
}

export class ReplaceLink extends Command.Service<ReplaceLink>()("igouss.effect-ui/ReplaceLink", {
	args: {
		target: TargetSchema,
		to: Schema.optional(DestinationSchema),
	},
}) {
	static readonly live = this.toLayer(
		Effect.map(
			PiLinks,
			(links) =>
				({ target, to }) =>
					Effect.sync(() => {
						if (to !== undefined) {
							links.replace(target, to);
						} else {
							links.replace(target);
						}
					}),
		),
	);
}

/**
 * Builds a `PiLinksService` reading the latest `Links` instance from `getLinks`
 * so volatile React callbacks never trigger island remounts.
 */
export const makePiLinksService = (getLinks: () => Links): PiLinksService => ({
	href: (target, to) => {
		const links = getLinks();
		return to !== undefined ? links.href(target, to) : links.href(target);
	},
	open: (target, to) => {
		const links = getLinks();
		if (to !== undefined) {
			links.open(target, to);
		} else {
			links.open(target);
		}
	},
	replace: (target, to) => {
		const links = getLinks();
		if (to !== undefined) {
			links.replace(target, to);
		} else {
			links.replace(target);
		}
	},
});

export const PiLinksLayer = (service: PiLinksService): Layer.Layer<PiLinks | OpenLink | ReplaceLink> =>
	Layer.provideMerge(Layer.mergeAll(OpenLink.live, ReplaceLink.live), Layer.succeed(PiLinks, service));

export const makePiLinksLayer = (getLinks: () => Links): Layer.Layer<PiLinks | OpenLink | ReplaceLink> =>
	PiLinksLayer(makePiLinksService(getLinks));

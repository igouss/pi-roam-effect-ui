// Raw Chord Host service for Pi Roam page runtime (FR-1, FR-2).

import type { Host, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

/**
 * The raw Chord `Host<PiRoamPrincipal>` backing a Pi Roam page.
 */
export class PiHost extends Context.Service<PiHost, Host<PiRoamPrincipal>>()("igouss.effect-ui/PiHost") {}

/**
 * Provides `PiHost` for a Chord page host.
 */
export const PiHostLayer = (host: Host<PiRoamPrincipal>): Layer.Layer<PiHost> => Layer.succeed(PiHost, host);

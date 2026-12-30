// Worker facet for `igouss.smoke-consumer` — 3 lines!
// Auto-derives `get-doc`, `configure-smoke-doc`, and `toggle-smoke-doc` tools.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { domainThingTools } from "../../src/worker/index.ts";
import { SmokeDoc } from "./contract.ts";

export default defineFacet((_host, self) => {
	domainThingTools(self, SmokeDoc);
});

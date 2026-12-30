// Server facet for `igouss.smoke-consumer` — 3 lines!

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveDomainThing } from "../../src/server/index.ts";
import { SmokeDoc } from "./contract.ts";

export default defineFacet((host, self) => {
	serveDomainThing(host, self, SmokeDoc);
});

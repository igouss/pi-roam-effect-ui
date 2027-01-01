// Worker facet for `igouss.smoke-consumer` — 3 lines!

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { domainThingTools } from "../../src/domain/worker.ts";
import { SmokeDoc } from "./contract.ts";

export default defineFacet((_host, self) => {
	domainThingTools(self, SmokeDoc);
});

import {expect,it} from "vitest";
import {LOCALES,setLocale,t} from "@vunemi/i18n";
import {usesControlOverride} from "../src/accessibility-settings.js";
it("keeps the legacy panel on older systems",()=>{
 expect(usesControlOverride("darwin","25.6")).toBe(false);
 expect(usesControlOverride("darwin","27.4")).toBe(true);
 expect(usesControlOverride("linux","27.4")).toBe(false);
});
for(const {code} of LOCALES) it(code+" explains the new control permission",()=>{
 setLocale(code);
 expect(t("connectors.controlOverride")).toContain("System & App Protection Override");
});

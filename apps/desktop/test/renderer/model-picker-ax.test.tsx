import {renderToStaticMarkup} from "react-dom/server";
import {it,expect,vi} from "vitest";
import {ModelPicker} from "../../src/renderer/src/components/ModelPicker.js";

const root=vi.hoisted(()=>vi.fn((_props:{modal?:boolean})=>null));
vi.mock("@radix-ui/react-dropdown-menu",async load=>({
 ...await load<typeof import("@radix-ui/react-dropdown-menu")>(),Root:root
}));
vi.mock("../../src/renderer/src/store.js",()=>({
 useStore:(select:Function)=>select({providers:[],model:null,running:false,locale:"tr"})
}));
it("keeps the app root exposed to macOS assistive clients when opening the picker",()=>{
 renderToStaticMarkup(<ModelPicker/>);
 expect(root.mock.calls[0]?.[0].modal).toBe(false);
});

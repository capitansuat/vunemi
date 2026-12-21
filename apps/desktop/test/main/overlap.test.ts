import {expect,it} from "vitest";
import {overlapFits} from "../../src/main/engine/service.js";
it("reserves a GiB beyond the second model, and avoids overlap under load or unknown RAM",()=>{
 const g=1024**3;
 expect(overlapFits(4*g,1,2,8,3*g)).toBe(true);
 expect(overlapFits(4*g-1,1,2,8,3*g)).toBe(false);
 expect(overlapFits(4*g,2,2,8,0)).toBe(false);
 expect(overlapFits(4*g,1,11,8,0)).toBe(false);
 expect(overlapFits(null,null,0,8,0)).toBe(false);
});

it("uses live CPU headroom only for moderate load and never overrides pressure or RAM",()=>{
 const g=1024**3;
 expect(overlapFits(5*g,1,11,8,3*g,0.3)).toBe(true);
 expect(overlapFits(5*g,1,16,8,3*g,0.3)).toBe(false);
 expect(overlapFits(5*g,2,11,8,3*g,0.3)).toBe(false);
 expect(overlapFits(5*g-1,1,11,8,3*g,0.3)).toBe(false);
 expect(overlapFits(5*g,1,2,8,3*g,0.91)).toBe(false);
 expect(overlapFits(5*g,1,11,8,3*g,0.65)).toBe(false);
});

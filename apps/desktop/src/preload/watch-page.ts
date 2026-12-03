/** Runs in every frame of a page a watch reads, before its code: takes away what would go round the request guard. Gives it nothing. */

import { contextBridge } from "electron";
import { DIRECT_CONNECTIONS } from "../shared/direct-connections.js";

contextBridge.executeInMainWorld({
  func: (names: string[]) => {
    for (const name of names) Reflect.deleteProperty(globalThis, name);
  },
  args: [DIRECT_CONNECTIONS],
});

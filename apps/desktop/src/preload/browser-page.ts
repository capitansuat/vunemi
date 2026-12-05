/** Runs in every frame of a browser-pane tab, before its code: tells Vunemi when the page asks for a passkey. Gives the page nothing. */

import { contextBridge, ipcRenderer } from "electron";
import { watchPasskeys } from "../shared/passkey-watch.js";

contextBridge.executeInMainWorld({ func: watchPasskeys, args: [() => ipcRenderer.send("vunemi:passkey")] });

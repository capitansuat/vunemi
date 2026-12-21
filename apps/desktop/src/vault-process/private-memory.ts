import type { SecretCrypto, VaultServer } from "@vunemi/vault";
import { PrivateMemoryArchive } from "../main/memory/private-archive.js";

/** These operations are internal to main↔Vault; none are registered as model tools. */
export function servePrivateMemory(server: VaultServer, dir: string, crypto: SecretCrypto): void {
  const store = new PrivateMemoryArchive(dir, crypto);
  server.register("privateMemory.snapshot", () => store.snapshot());
  server.register("privateMemory.document", id => store.document(id));
  server.register("privateMemory.saveProfile", (revision, owner, summary) => store.saveProfile(revision, owner, summary));
  server.register("privateMemory.updateDocument", (revision, id, text) => store.updateDocument(revision, id, text));
  server.register("privateMemory.import", (revision, owner, summary, documents) => store.import(revision, owner, summary, documents));
  server.register("privateMemory.context", request => store.context(request));
  server.register("privateMemory.clear", () => store.clear());
}

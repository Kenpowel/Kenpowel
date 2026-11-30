// Local filesystem object storage; keys start with media/ and are served at /media. Swap for an S3-compatible
// implementation of the same ObjectStorage port in production.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import type { ObjectStorage } from "../core/providers/ports.js";

export class LocalStorage implements ObjectStorage {
  readonly name = "local-filesystem";
  constructor(private root: string, private publicBase = "") {}
  async put(key: string, body: Uint8Array | string, _mime: string) {
    const safe = normalize(key).replace(/^(\.\.(\/|\\|$))+/, "");
    const path = join(this.root, safe);
    mkdirSync(dirname(path), { recursive: true });
    const buf = typeof body === "string" ? Buffer.from(body) : Buffer.from(body);
    writeFileSync(path, buf);
    return { url: `${this.publicBase}/${safe.split("\\").join("/")}`, bytes: buf.length };
  }
}

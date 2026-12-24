import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { promisify } from "node:util";
import { brotliCompressSync, constants, gzip, gzipSync } from "node:zlib";

/**
 * How an answer goes over the wire: compressed when the asker takes it, and
 * not sent at all when the asker already holds it.
 *
 * The dashboard is reached over a VPN at a few megabits. Its script is 1.7 MB
 * as built and about a quarter of that compressed; the chat list is 180 KB
 * and 15 KB. An answer under a packet is sent as it is.
 */

const gzipAsync = promisify(gzip);

/** Under this an answer fits one packet either way. */
const MIN_BYTES = 1024;
/** Fast on a small machine, and within a few percent of the slowest setting on JSON. */
const JSON_LEVEL = 5;

export type Encoding = "br" | "gzip";

/** What the asker takes, best first: `br` for a file compressed once, `gzip` for either. */
export function acceptedEncodings(header: string | string[] | undefined): ReadonlySet<Encoding> {
  const out = new Set<Encoding>();
  for (const part of String(header ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (params.some((p) => /^\s*q=0(\.0*)?\s*$/.test(p))) continue;
    if (name === "br" || name === "gzip") out.add(name);
  }
  return out;
}

/** Whether bytes of this type get smaller: text of every kind, never a picture, a font or a film. */
export function compressible(contentType: string): boolean {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  return type.startsWith("text/") || type === "application/json" || type === "application/javascript" || type === "application/manifest+json" || type === "image/svg+xml" || type === "application/xml";
}

/** A JSON answer's bytes, compressed when the asker takes gzip and it is worth it. */
export async function packJson(text: string, accept: string | string[] | undefined): Promise<{ body: Buffer; headers: Record<string, string> }> {
  const raw = Buffer.from(text, "utf8");
  if (raw.byteLength < MIN_BYTES || !acceptedEncodings(accept).has("gzip")) return { body: raw, headers: {} };
  return { body: await gzipAsync(raw, { level: JSON_LEVEL }), headers: { "content-encoding": "gzip", vary: "accept-encoding" } };
}

/**
 * A mark for what an answer says, so the asker can say what it holds
 * (`if-none-match`) and be told nothing changed instead of being sent it
 * again. Weak: the same words whatever their encoding.
 */
export function etagOf(text: string): string {
  return `W/"${createHash("sha1").update(text).digest("base64url")}"`;
}

/** Whether the asker already holds what the mark names. */
export function holds(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  return String(ifNoneMatch ?? "").split(",").some((mark) => mark.trim() === etag);
}

interface Packed {
  mtimeMs: number;
  size: number;
  br: Buffer;
  gzip: Buffer;
}

/** The dashboard's built files, compressed once each: a few megabytes in all, and the same bytes until the next build. */
const packed = new Map<string, Packed>();

/**
 * A built file's bytes in the best encoding the asker takes, or nothing
 * when it takes none: the file is then streamed as it is. Compressed the
 * first time it is asked for and kept until the file changes.
 */
export function packedFile(file: string, accept: string | string[] | undefined): { body: Buffer; encoding: Encoding } | undefined {
  const takes = acceptedEncodings(accept);
  if (takes.size === 0) return undefined;
  const { mtimeMs, size } = statSync(file);
  if (size < MIN_BYTES) return undefined;
  let entry = packed.get(file);
  if (!entry || entry.mtimeMs !== mtimeMs || entry.size !== size) {
    const raw = readFileSync(file);
    entry = { mtimeMs, size, br: brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength } }), gzip: gzipSync(raw, { level: 9 }) };
    packed.set(file, entry);
  }
  return takes.has("br") ? { body: entry.br, encoding: "br" } : { body: entry.gzip, encoding: "gzip" };
}

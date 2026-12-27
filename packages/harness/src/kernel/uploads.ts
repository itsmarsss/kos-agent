import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, posix } from "node:path";

import { PROJECTS_DIR } from "../sites/server.js";
import { FILE_MAX_BYTES, decodedBytes, megabytes } from "./attachments.js";
import { isReservedName, topRefusal } from "./files.js";
import type { Workspace } from "../store/workspace.js";

/**
 * A file the owner put into a project from the dashboard.
 *
 * The file browser is read-only on purpose; this is the one write it makes
 * room for, and it is kept to the project's own folder. The name is reduced
 * to its last segment before it meets the jail, so "../x" and "a/b" both
 * land as a file in the folder: nothing a browser sends can name a path.
 * A folder inside the project may be named separately, and is checked to
 * still be inside the project once normalised.
 */

export interface Upload {
  name: string;
  /** Base64 payload, without the data: prefix. */
  data: string;
  /** A folder inside the project to put it in; the project's root when empty. */
  dir: string;
}

/** Refuse an upload past what KOS takes of one file, as a chat's attachment is; sized from the encoding before it is decoded. */
function assertUploadFits(name: string, data: string): void {
  const bytes = decodedBytes(data);
  if (bytes > FILE_MAX_BYTES) {
    throw new Error(`${name} is ${megabytes(bytes)}; a file can be up to ${FILE_MAX_BYTES / 1024 / 1024} MB, the most KOS takes of one`);
  }
}

export interface WrittenFile {
  /** Workspace-relative path, forward-slashed. */
  path: string;
  size: number;
}

export function parseUpload(raw: Record<string, unknown>): Upload {
  const name = typeof raw["name"] === "string" ? raw["name"] : "";
  const data = typeof raw["data"] === "string" ? raw["data"] : "";
  const dir = typeof raw["dir"] === "string" ? raw["dir"] : "";
  if (!name.trim()) throw new Error("name required");
  if (!data) throw new Error(`${name} has no content`);
  return { name, data, dir };
}

/** The last segment of whatever was sent, or a refusal when there is none. */
export function uploadName(name: string): string {
  const last = posix.basename(name.replace(/\\/g, "/")).trim();
  if (last === "" || last === "." || last === ".." || last.includes("\0")) {
    throw new Error(`not a file name: ${name}`);
  }
  return last;
}

/**
 * Where inside the project an upload lands: the project's folder, or a
 * folder under it. Normalised first, so "sub/../../other" is seen for what
 * it is and refused rather than landing in another project.
 */
export function uploadDir(slug: string, dir: string): string {
  const root = `${PROJECTS_DIR}/${slug}`;
  const clean = dir.replace(/\\/g, "/").trim().replace(/\/+$/, "");
  if (clean === "" || clean === ".") return root;
  // An absolute path is not a folder inside anything; it is refused rather
  // than quietly read as relative.
  if (clean.startsWith("/") || clean.includes("\0")) throw new Error(`not a folder in the project: ${dir}`);
  const rel = posix.normalize(posix.join(root, clean));
  if (rel !== root && !rel.startsWith(`${root}/`)) {
    throw new Error(`${dir} is not inside the project`);
  }
  return rel;
}

export function writeProjectFile(ws: Workspace, slug: string, upload: Upload): WrittenFile {
  const name = uploadName(upload.name);
  // Sized from the encoding before decoding, so an oversize body is refused
  // without first being turned into the bytes it was too big to be.
  assertUploadFits(name, upload.data);
  const bytes = Buffer.from(upload.data, "base64");
  const rel = `${uploadDir(slug, upload.dir)}/${name}`;
  const abs = ws.resolve(rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
  return { path: rel, size: bytes.byteLength };
}

/**
 * A folder anywhere the file manager may touch, normalised and checked:
 * inside the workspace, not its root, not one of its own files. A blob's
 * folder, a project's, a folder the owner made.
 */
export function uploadDirAnywhere(root: string, dir: string): string {
  const clean = dir.replace(/\\/g, "/").trim().replace(/\/+$/, "");
  if (clean === "" || clean === "." || clean.startsWith("/") || clean.includes("\0")) throw new Error(`not a folder in the workspace: ${dir}`);
  const rel = posix.normalize(clean);
  if (rel === "." || rel === "" || rel.startsWith("../") || rel === "..") throw new Error(`${dir} is not inside the workspace`);
  const top = rel.split("/")[0]!;
  if (isReservedName(top)) throw new Error(`${top} is the workspace's own; nothing is uploaded there`);
  const kept = topRefusal(root, rel);
  if (kept) throw new Error(kept);
  return rel;
}

/** A file the owner put into a folder of the workspace from the dashboard. */
export function writeFileInto(ws: Workspace, dir: string, upload: Upload): WrittenFile {
  const name = uploadName(upload.name);
  assertUploadFits(name, upload.data);
  const bytes = Buffer.from(upload.data, "base64");
  const rel = `${uploadDirAnywhere(ws.root, dir)}/${name}`;
  const abs = ws.resolve(rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
  return { path: rel, size: bytes.byteLength };
}

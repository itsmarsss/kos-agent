/**
 * What Open with the default app takes (docs/security.md, "Show in
 * Finder"): documents, pictures and media whose default apps only show
 * them. Not HTML or SVG (a browser runs their scripts from file://), not a
 * macro-carrying Office format, not a script, a bundle, a shortcut (.webloc,
 * .inetloc, .fileloc) or a terminal file (.command, .terminal, .tool): those
 * are refused by being absent. The host also refuses a folder and anything
 * with an execute bit; the dashboard offers the item only by this list.
 */
export const OPENABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md", ".markdown", ".txt", ".rtf", ".csv", ".tsv", ".log", ".json", ".yaml", ".yml",
  ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".pages", ".numbers", ".key", ".odt", ".ods", ".odp",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".tif", ".tiff", ".bmp",
  ".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".mp4", ".m4v", ".mov", ".webm",
]);

/** Whether a file's name is one Open with the default app takes. */
export function opensInApp(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot > 0 && OPENABLE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

import type { ReactElement, ReactNode } from "react";

/**
 * A figure (kit.css's `.stat`, an artifact's too): its label in a small
 * grey line, the value large in the sans under it, a quiet line under that.
 * For a page that reports (Usage); StatusStrip stays for Settings.
 * In that order in the document too, so a screen reader says the label first.
 */
export function Figure({ label, value, detail, lead = false }: { label: string; value: ReactNode; detail?: ReactNode; /** The page's headline figure: its page colours it. */ lead?: boolean }): ReactElement {
  return (
    <div className={`stat${lead ? " stat--lead" : ""}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {detail !== undefined && detail !== null && detail !== false && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

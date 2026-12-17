import type { ReactElement, ReactNode } from "react";

/**
 * A figure in the artifact look (an artifact's `.stat`, kit.css): its label
 * in a small grey line, the value in the serif under it, a quiet line under
 * that. For a page that reports (Usage); StatusStrip stays for Settings.
 * In that order in the document too, so a screen reader says the label first.
 */
export function Figure({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }): ReactElement {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {detail !== undefined && detail !== null && detail !== false && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

import type { ReactElement, ReactNode } from "react";

/**
 * A figure in the artifact look (page.css's `.stat`): its value large in the
 * serif, its label over it, a quiet line under it. For a page that reports
 * (Usage, a project's headline); StatusStrip stays for Settings.
 */
export function Figure({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }): ReactElement {
  return (
    <div className="figure">
      <span className="figure-value">{value}</span>
      <span className="figure-label">{label}</span>
      {detail !== undefined && <span className="figure-detail">{detail}</span>}
    </div>
  );
}

/** A column the owner drags to size: where its width is kept in this browser, its bounds, and where it starts. */
export interface ColumnSpec {
  key: string;
  min: number;
  max: number;
  fallback: number;
}

export function readWidth(spec: ColumnSpec): number {
  try {
    const n = Number(localStorage.getItem(spec.key));
    return n >= spec.min && n <= spec.max ? n : spec.fallback;
  } catch {
    return spec.fallback;
  }
}

export function saveWidth(spec: ColumnSpec, width: number): void {
  try {
    localStorage.setItem(spec.key, String(width));
  } catch {
    // Remembered for this visit only.
  }
}

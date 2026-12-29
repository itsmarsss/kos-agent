import { useEffect, useState, type RefObject } from "react";

/** Whether `of` has come within `margin` of the window, or of the edge of a row it scrolls in, or the page is about to be printed: what it shows is worth asking KOS for. Print holds only without a token: with one, an address is signed first, and the page is printed by then. Once so, always. */
export function useNear(of: RefObject<Element | null>, margin: string): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = of.current;
    if (!el || near) return;
    const come = (): void => setNear(true);
    if (typeof IntersectionObserver === "undefined") return come();
    const seen = new IntersectionObserver((records) => records.some((r) => r.isIntersecting) && come(), { rootMargin: margin, scrollMargin: margin } as IntersectionObserverInit);
    seen.observe(el);
    window.addEventListener("beforeprint", come);
    return () => {
      seen.disconnect();
      window.removeEventListener("beforeprint", come);
    };
  }, [of, margin, near]);
  return near;
}

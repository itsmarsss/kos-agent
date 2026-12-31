import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { GroupHead, Row, RowGroup, SourceDot, useSheetMode } from "@kos/kit";
import { daysOf, dayWords, titleWords, todayIn, type CalendarFeed, type CalendarItem } from "@kos/shared/calendar";

import { api, HttpError } from "../api.js";
import { goTo } from "../navhistory.js";
import { keep, peek } from "../resource.js";
import { ItemTitle } from "./bits.js";
import { ItemHover } from "./facts.js";
import { noteCalendarOn, useCalendarOn } from "./enabled.js";
import { dayStrip, itemLabel, startWords, whenWords } from "./items.js";
import { useNarrow } from "./narrow.js";
import { placeHref } from "./range.js";

/** The strip's feed, as the dashboard keeps it between visits. */
const STRIP_KEY = "home:calendar";
/** How often Home reads the calendar's cache again. */
const POLL_MS = 60_000;
/** The strip's height when last drawn: its room is held at that while the cache is read. */
const HEIGHT_KEY = "kos.home.strip.h";

function keptHeight(): number | undefined {
  try {
    const h = Number(localStorage.getItem(HEIGHT_KEY));
    return h > 0 ? h : undefined;
  } catch {
    return undefined;
  }
}

function keepHeight(h: number | undefined): void {
  if (h === keptHeight()) return;
  try {
    if (h) localStorage.setItem(HEIGHT_KEY, String(h));
    else localStorage.removeItem(HEIGHT_KEY);
  } catch {
    // Held for this visit only.
  }
}

/**
 * Today on Home, in one band over the panels: what is left of today and the
 * next thing after it, from the calendar's cache (never waiting on an account),
 * schedules' runs left out. Each opens its day on the calendar: as hours at
 * a desk, as the list (a phone's calendar) on a phone, where each is a row
 * and an empty band is not drawn. Gone while the calendar module is off.
 */
export function HomeStrip(): ReactElement | null {
  const on = useCalendarOn();
  const phone = useSheetMode();
  const view = useNarrow() ? "agenda" : "day";
  // Kept between visits, so the strip is there at once on the way back.
  const [feed, setFeed] = useState<CalendarFeed | null>(() => peek<CalendarFeed>(STRIP_KEY) ?? null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (on === false) return;
    let live = true;
    const read = (): void => {
      if (document.visibilityState === "hidden") return;
      void api
        .calendar({ days: 8, cached: true })
        .then((f) => {
          if (!live) return;
          setFeed(f);
          keep(STRIP_KEY, f);
          setNow(Date.now());
          noteCalendarOn(true);
        })
        .catch((err: unknown) => {
          if (err instanceof HttpError && err.status === 409) noteCalendarOn(false);
        });
    };
    read();
    const t = setInterval(read, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [on]);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => keepHeight(on === false ? undefined : box.current?.offsetHeight || keptHeight()));
  if (on === false) return null;
  // Its room held while the cache is read: arriving, it pushed the panels under it down a hundred pixels.
  if (!feed) {
    const h = keptHeight();
    return h ? <section className="panel cal-strip" aria-hidden="true" style={{ height: h, visibility: "hidden" }} /> : null;
  }
  const zone = feed.timezone;
  const today = todayIn(zone, now);
  const strip = dayStrip(feed.items, zone, now);
  const next = strip.next;
  if (phone && strip.today.length === 0 && !next) return null;
  const row = (item: CalendarItem, day: string, later: boolean): ReactElement => (
    <Row
      key={item.id}
      id={item.id}
      size="one"
      label={`${later ? "Next: " : ""}${itemLabel(item, zone)}`}
      title={
        <span className="list-row-title-text">
          <SourceDot source={item.source} color={item.color} />
          {titleWords(item)}
        </span>
      }
      time={startWords(item, zone, today, later)}
      href={placeHref(view, day)}
      onOpen={() => goTo(placeHref(view, day))}
    />
  );
  return (
    <section ref={box} className="panel cal-strip" aria-label="Today on the calendar">
      <header className="panel-head">
        <GroupHead
          title={`Today, ${dayWords(today)}`}
          action={
            <a className="link panel-more" href={placeHref(view, today)}>
              Calendar
            </a>
          }
        />
      </header>
      {phone ? (
        <RowGroup label="Today and next">
          {strip.today.map((item) => row(item, today, false))}
          {strip.more > 0 && <Row id="more" size="one" title={`${strip.more} more`} href={placeHref(view, today)} onOpen={() => goTo(placeHref(view, today))} />}
          {next && row(next, daysOf(next, zone).first, true)}
        </RowGroup>
      ) : strip.today.length === 0 ? (
        <p className="cal-strip-empty">Nothing else today.</p>
      ) : (
        <ul className="cal-strip-list">
          {strip.today.map((item) => (
            <li key={item.id}>
              <ItemHover item={item} zone={zone}>
                <a className="cal-strip-item" href={placeHref(view, today)} aria-label={itemLabel(item, zone)}>
                  <SourceDot source={item.source} color={item.color} />
                  <span className="cal-strip-when">{whenWords(item, zone)}</span>
                  <ItemTitle item={item} />
                </a>
              </ItemHover>
            </li>
          ))}
          {strip.more > 0 && (
            <li>
              <a className="link cal-strip-more" href={placeHref(view, today)}>
                {strip.more} more
              </a>
            </li>
          )}
        </ul>
      )}
      {next && !phone && (
        <ItemHover item={next} zone={zone}>
          <a className="cal-strip-next" href={placeHref(view, daysOf(next, zone).first)} aria-label={`Next: ${itemLabel(next, zone)}`}>
            <span className="cal-strip-label">Next</span>
            <SourceDot source={next.source} color={next.color} />
            <span className="cal-strip-when">{whenWords(next, zone, true)}</span>
            <ItemTitle item={next} />
          </a>
        </ItemHover>
      )}
    </section>
  );
}

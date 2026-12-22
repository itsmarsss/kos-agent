import type { ReactElement } from "react";

import { clampDay } from "./range.js";
import { addDays, dayWords, weekStart, type Day } from "./time.js";

/**
 * A phone's week over its list: the seven days of the week the list starts
 * in, Monday first, each its weekday over its number. The day the list
 * starts on is raised and today is in the accent; a press starts the list
 * there. Each day is a column a finger wide, so no day's box reaches into
 * the next one's.
 */
export function WeekStrip({ at, today, onPick }: { at: Day; today: Day; onPick: (day: Day) => void }): ReactElement {
  const first = weekStart(at);
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  return (
    <div className="cal-week-strip" role="group" aria-label={`Week of ${dayWords(first, "long")}`}>
      {days.map((day) => (
        <button
          key={day}
          type="button"
          className={`cal-week-day${day === today ? " is-today" : ""}`}
          aria-pressed={day === at}
          aria-current={day === today ? "date" : undefined}
          aria-label={`${dayWords(day, "long")}${day === today ? ", today" : ""}`}
          disabled={clampDay(day) !== day}
          onClick={() => onPick(day)}
        >
          <span className="cal-week-day-name">{dayWords(day, "weekday")}</span>
          <span className="cal-week-day-num">{dayWords(day, "number")}</span>
        </button>
      ))}
    </div>
  );
}

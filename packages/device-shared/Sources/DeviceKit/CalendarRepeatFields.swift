import DeviceCore
import SwiftUI

/// Repeats, as Google Calendar asks it and the dashboard does: a preset read
/// from the start day, or Custom (every N days, weeks, months or years; which
/// weekdays; a month's day or its nth weekday), then when it ends, and the
/// rule in a sentence. A rule the editor cannot show is said in words and
/// kept, with Replace to start a new one. A repeating event's rule is the
/// whole series', and says so.
struct CalendarRepeatFields: View {
  @Binding var value: CalendarRepeatDraft
  /// The event's first day, `YYYY-MM-DD` on the owner's clock.
  let start: String
  let clock: CalendarClock
  let series: Bool
  @State private var choosing = false

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Repeats").font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
      if let kept = value.kept {
        Text(verbatim: CalendarRepeatRule.summary(kept, start: start)).font(.kos(.dense)).foregroundStyle(Theme.text)
        Text("Made elsewhere in a way this editor can't show; it is kept as it is.").font(.kos(.small)).foregroundStyle(Theme.faint)
          .fixedSize(horizontal: false, vertical: true)
        Button("Replace") {
          value.kept = nil
          value.key = "custom"
          value.custom = CalendarRepeatRule.custom(from: nil, start: start)
          value.ends = .never
        }
        .buttonStyle(KOSButtonStyle(.secondary, small: true))
      } else {
        presetMenu
        if value.key == "custom" { custom }
        if value.key != "none" { ends }
        if let rule = value.rule(start: start) {
          Text(verbatim: CalendarRepeatRule.summary(rule, start: start) + (series ? " · for the whole series" : ""))
            .font(.kos(.small)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
      }
    }
  }

  private var presets: [CalendarRepeatRule.Preset] { CalendarRepeatRule.presets(for: start) }

  private var presetMenu: some View {
    let options = presets.map { MenuOption($0.key, $0.label) } + [MenuOption("custom", "Custom…")]
    let key = CalendarRepeatRule.offeredKey(value.key, start: start)
    let said = presets.first { $0.key == key }?.label ?? "Custom"
    return Button { choosing.toggle() } label: {
      HStack(spacing: 6) {
        Text(said).lineLimit(1)
        Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Theme.muted)
      }
      .font(.kos(.dense, .medium))
      .foregroundStyle(Theme.text)
      .padding(.horizontal, 10)
      .frame(height: 30)
      .background(Theme.panel2, in: RoundedRectangle(cornerRadius: Theme.radiusSm, style: .continuous))
    }
    .buttonStyle(.plain)
    .pointingHand()
    .fixedSize()
    .accessibilityLabel("Repeats")
    .accessibilityValue(said)
    .menu("Repeats", isOpen: $choosing, options: options, selected: presets.contains { $0.key == key } ? key : "custom") { picked in
      if picked == "custom", value.key != "custom" {
        value.custom = CalendarRepeatRule.custom(from: value.key == "none" ? nil : value.rule(start: start), start: start)
      }
      value.key = picked
    }
  }

  @ViewBuilder
  private var custom: some View {
    let c = value.custom
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        Text("Every").font(.kos(.small, .medium)).foregroundStyle(Theme.muted)
        Stepper(value: Binding(get: { c.interval }, set: { value.custom.interval = max(1, min(1000, $0)) }), in: 1...1000) {
          Text(verbatim: "\(c.interval)").font(.kos(.dense).monospacedDigit()).foregroundStyle(Theme.text)
        }
        .fixedSize()
      }
      KOSChoices(CalendarRepeatRule.Freq.allCases.map { (value: $0, label: unit($0, c.interval)) }, selected: c.freq) { freq in
        value.custom.freq = freq
        if freq == .weekly && value.custom.days.isEmpty { value.custom.days = [CalendarRepeatRule.weekdayCode(start)] }
        if freq == .monthly && value.custom.monthly == nil { value.custom.monthly = .day(Int(start.suffix(2)) ?? 1) }
        if freq == .yearly && value.custom.yearly == nil { value.custom.yearly = (Int(start.dropFirst(5).prefix(2)) ?? 1, Int(start.suffix(2)) ?? 1) }
      }
      if c.freq == .weekly {
        // A letter a day, as Google Calendar draws them, each named in full for a screen reader.
        HStack(spacing: 4) {
          ForEach(CalendarRepeatRule.weekdays, id: \.self) { day in
            let on = c.days.contains(day)
            Button {
              value.custom.days = on ? c.days.filter { $0 != day } : c.days + [day]
            } label: {
              Text(String(day.prefix(1))).font(.kos(.small, .semibold)).frame(width: 28, height: 28)
                .foregroundStyle(on ? Theme.onAccent : Theme.text)
                .background(on ? Theme.accent : Theme.panel, in: Circle())
                .overlay(Circle().strokeBorder(on ? .clear : Theme.line))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(CalendarRepeatRule.dayName(day))
            .accessibilityAddTraits(on ? .isSelected : [])
          }
        }
      }
      if c.freq == .monthly {
        KOSChoices(monthlyOptions, selected: monthlyKey(c.monthly)) { key in
          value.custom.monthly = key == "day" ? .day(Int(start.suffix(2)) ?? 1) : .nth(Int(key.dropFirst(4)) ?? 1, CalendarRepeatRule.weekdayCode(start))
        }
      }
    }
    .padding(10)
    .background(Theme.panel2, in: RoundedRectangle(cornerRadius: Theme.radiusMd, style: .continuous))
  }

  private func unit(_ freq: CalendarRepeatRule.Freq, _ n: Int) -> String {
    let one = ["DAILY": "day", "WEEKLY": "week", "MONTHLY": "month", "YEARLY": "year"][freq.rawValue] ?? ""
    return n == 1 ? one : one + "s"
  }

  private var monthlyOptions: [(value: String, label: String)] {
    let code = CalendarRepeatRule.weekdayCode(start)
    let name = CalendarRepeatRule.dayName(code)
    let (nth, last) = CalendarRepeatRule.nthOf(start)
    let words = [1: "first", 2: "second", 3: "third", 4: "fourth"]
    var out: [(value: String, label: String)] = [("day", "On day \(Int(start.suffix(2)) ?? 1)")]
    if let w = words[nth] { out.append(("nth:\(nth)", "On the \(w) \(name)")) }
    if last { out.append(("nth:-1", "On the last \(name)")) }
    return out
  }

  private func monthlyKey(_ m: CalendarRepeatRule.Monthly?) -> String {
    if case .nth(let n, _) = m { return "nth:\(n)" }
    return "day"
  }

  private var ends: some View {
    VStack(alignment: .leading, spacing: 6) {
      KOSChoices([(value: "never", label: "Never ends"), (value: "until", label: "Ends on a day"), (value: "count", label: "Ends after")], selected: endKey) { key in
        switch key {
        case "until": value.ends = .until(CalendarRepeatRule.day(30, after: start))
        case "count": value.ends = .count(10)
        default: value.ends = .never
        }
      }
      if case .until(let day) = value.ends {
        DatePicker(
          "Last day it repeats on",
          selection: Binding(get: { clock.date(day) ?? Date() }, set: { value.ends = .until(clock.key($0)) }), displayedComponents: [.date]
        )
        .labelsHidden().datePickerStyle(.compact).fixedSize()
      }
      if case .count(let n) = value.ends {
        Stepper(value: Binding(get: { n }, set: { value.ends = .count(max(1, min(1000, $0))) }), in: 1...1000) {
          Text(verbatim: n == 1 ? "once" : "\(n) times").font(.kos(.dense).monospacedDigit()).foregroundStyle(Theme.text)
        }
        .fixedSize()
      }
    }
  }

  private var endKey: String {
    switch value.ends {
    case .never: "never"
    case .until: "until"
    case .count: "count"
    }
  }
}

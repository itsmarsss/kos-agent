import DeviceCore
import SwiftUI

/// The owner's settings for this Mac, behind the gear, in KOS for Chrome's sections, order and words
/// (packages/shared/fixtures/devicecard.json), what only a Mac has last.
///
/// Kept here, on the Mac, on purpose: nothing KOS sends can change them, and
/// where they are stricter than what KOS asks for, they win.
struct SettingsPage: View {
  @ObservedObject var model: HomeModel
  /// The shortcut whose keys are listened for.
  @State private var recording: Shortcut?
  @State private var stopKeys: Bool

  init(model: HomeModel, stopKeys: Bool = false) {
    self.model = model
    _stopKeys = State(initialValue: stopKeys)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      // The popup's .page-head, with no head over it here or there: back, then the title at the name's size.
      HStack(spacing: 10) {
        IconButton(symbol: "chevron.left", label: "Back") { model.page = .home }
        Text("Settings").font(.kos(.body, .semibold)).foregroundStyle(Theme.text)
        Spacer()
      }
      .padding(.top, 2)
      KOSSection("Sessions") {
        Card {
          setting("Longest session") {
            KOSChoices(model.longestChoices.map { ($0, minutesWords($0)) }, selected: model.longestMinutes, choose: model.actions.setLongest)
          }
          Hairline()
          setting("Wait for an answer", "Then it is a no.") {
            KOSChoices(model.promptWaitChoices.map { ($0, seconds($0)) }, selected: model.promptWaitSeconds, choose: model.actions.setPromptWait)
          }
          Hairline()
          setting("End when idle for") {
            KOSChoices(model.idleChoices.map { ($0, minutesWords($0)) }, selected: model.idleMinutes, choose: model.actions.setIdle)
          }
        }
      }
      if !model.grants.isEmpty { grants.transition(.opacity) }
      KOSSection("While KOS works") {
        Card {
          setting("What pauses KOS") {
            KOSChoices(Takeover.allCases.map { ($0, $0.label) }, selected: model.takeover, choose: model.actions.setTakeover)
          }
          Hairline()
          setting("KOS's pointer") {
            KOSChoices(Pace.allCases.map { ($0, $0.label) }, selected: model.pace, choose: model.actions.setPace)
          }
        }
      }
      KOSSection("Shortcuts") {
        Card {
          shortcut(.talk, "Talk to KOS", model.talkKey, set: model.actions.setTalkKey) {
            TalkKey.recorded(code: $0, modifiers: $1, chat: model.chatKey.combo)
          }
          Hairline()
          shortcut(.chat, "Chat with KOS", model.chatKey, set: model.actions.setChatKey) {
            ChatKey.recorded(code: $0, modifiers: $1, talk: model.talkKey.combo)
          }
          Hairline()
          HStack(spacing: 12) {
            RowText("Stop KOS", setting: true)
            Spacer(minLength: 8)
            // A few keys no app uses, chosen and not recorded (StopKey).
            ShortcutButton(title: "Stop KOS", label: model.stopKey.label) { stopKeys.toggle() }
              .menu(
                "Stop KOS", isOpen: $stopKeys, trailing: true, options: StopKey.allCases.map { MenuOption($0, $0.label) }, selected: model.stopKey,
                choose: model.actions.setStopKey)
          }
        }
      }
      KOSSection("Voice") {
        Card {
          SwitchRow("Online speech recognition", "On, your voice goes to Apple.", isOn: model.speechServers, set: model.actions.setSpeechServers)
          Hairline()
          SwitchRow("During a session, hear only Stop", isOn: model.onlyStopInSession, set: model.actions.setOnlyStopInSession)
        }
      }
      KOSSection("Appearance") {
        Card {
          setting("Theme") {
            KOSChoices(ThemeChoice.allCases.map { ($0, $0.label) }, selected: model.theme, choose: model.actions.setTheme)
          }
        }
      }
      KOSSection("App") {
        Card {
          SwitchRow("Connect when opened", isOn: model.connectWhenOpened, set: model.actions.setConnectWhenOpened)
          Hairline()
          SwitchRow("Sounds", isOn: model.sounds, set: model.actions.setSounds)
          Hairline()
          SwitchRow("Show time left", isOn: model.timeInMenuBar, set: model.actions.setTimeInMenuBar)
        }
      }
      KOSSection("Diagnostics") {
        Card {
          HStack(spacing: 12) {
            RowText("Log", "Tasks are kept out.", setting: true)
            Spacer(minLength: 8)
            Button(model.logCopied ? "Copied" : "Copy log", action: model.actions.copyLog).buttonStyle(KOSButtonStyle(.secondary))
          }
        }
      }
      KOSSection("Only on this Mac") {
        Card {
          SwitchRow("Open at login", isOn: model.openAtLogin != .off, set: model.actions.setOpenAtLogin)
          if model.openAtLogin == .needsApproval {
            HStack(spacing: 8) {
              Text("macOS wants you to allow it first.").font(.kos(.small)).foregroundStyle(Theme.warn)
              Spacer(minLength: 8)
              Button("Login Items", action: model.actions.openLoginItems).buttonStyle(KOSButtonStyle(.secondary, small: true))
            }
          }
        }
      }
    }
  }

  /// The owner's standing grants, each with the KOS it was given to when there are several.
  private var grants: some View {
    KOSSection("Always allowed") {
      Card {
        FlowRow(spacing: 6) {
          ForEach(model.grants) { grant in
            Tag(grant.label, remove: (label: "Remove \(grant.name)", action: { model.actions.removeGrant(grant.target, grant.kos) })) {
              if let icon = grant.icon {
                Image(nsImage: icon).resizable().frame(width: 14, height: 14)
              } else {
                Image(systemName: "display").font(.system(size: 10)).foregroundStyle(Theme.muted)
              }
            }
          }
        }
        HStack {
          Spacer()
          Button("Remove all", action: model.actions.removeAllGrants).buttonStyle(KOSButtonStyle(.secondary, small: true))
        }
      }
    }
  }

  private func setting<Control: View>(_ title: String, _ detail: String? = nil, @ViewBuilder control: () -> Control) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      RowText(title, detail, setting: true)
      control()
    }
  }

  private func shortcut(
    _ which: Shortcut, _ title: String, _ binding: TalkKey.Binding, set: @escaping (KeyCombo?) -> Void,
    recorded: @escaping (UInt16, Modifiers) -> TalkKey.Recorded
  ) -> some View {
    HStack(spacing: 12) {
      RowText(title, binding.problem, setting: true)
      Spacer(minLength: 8)
      ShortcutField(
        title: title, binding: binding, recording: Binding(get: { recording == which }, set: { on in if on { recording = which } else if recording == which { recording = nil } }),
        recorded: recorded, set: set)
    }
  }

  private func seconds(_ s: Int) -> String {
    s < 60 ? "\(s) s" : minutesWords(s / 60)
  }
}

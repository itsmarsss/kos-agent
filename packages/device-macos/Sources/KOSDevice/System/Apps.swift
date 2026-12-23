import AppKit
import DeviceCore
import Security

/// The apps on this Mac, running or installed, and the one way KOS brings one to the front.
@MainActor
enum Apps {
  /// Where apps are installed, as the Finder shows them.
  private static let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", "~/Applications"]

  /// An installed app that answers to a name, with where it is.
  private static func installed(named asked: String) -> [(candidate: AppCandidate, url: URL)] {
    let files = FileManager.default
    var found: [(AppCandidate, URL)] = []
    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: asked.trimmingCharacters(in: .whitespaces)), let bundle = Bundle(url: url)?.bundleIdentifier {
      found.append((AppCandidate(name: files.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""), bundle: bundle), url))
    }
    for folder in folders {
      let path = (folder as NSString).expandingTildeInPath
      for file in (try? files.contentsOfDirectory(atPath: path)) ?? [] where file.hasSuffix(".app") {
        let url = URL(fileURLWithPath: path).appendingPathComponent(file)
        let name = String(file.dropLast(4))
        // Only a file whose name could be the one asked for is opened to read its bundle id.
        guard AppNames.pick(asked, from: [AppCandidate(name: name, bundle: "?")]) != .none, let bundle = Bundle(url: url)?.bundleIdentifier else { continue }
        found.append((AppCandidate(name: name, bundle: bundle), url))
      }
    }
    return found
  }

  private static func running() -> [(candidate: AppCandidate, app: NSRunningApplication)] {
    NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.compactMap { app in
      guard let name = app.localizedName, let bundle = app.bundleIdentifier else { return nil }
      return (AppCandidate(name: name, bundle: bundle), app)
    }
  }

  /// The one app a name means, running or installed.
  static func find(_ asked: String) -> AppNames.Pick {
    AppNames.pick(asked, from: running().map(\.candidate) + installed(named: asked).map(\.candidate))
  }

  /// The app in front, started first if it is not running: the running app, and whether it had to be started.
  static func open(_ candidate: AppCandidate, asked: String) async throws -> (app: NSRunningApplication, launched: Bool) {
    if let app = running().first(where: { $0.candidate.bundle == candidate.bundle })?.app {
      app.activate()
      return (app, false)
    }
    guard let url = installed(named: asked).first(where: { $0.candidate.bundle == candidate.bundle })?.url else {
      throw DeviceError(.badRequest, "That app is not on this Mac any more.")
    }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    return (try await NSWorkspace.shared.openApplication(at: url, configuration: configuration), true)
  }

  /// What a standing grant for a running app is keyed by: its bundle id and the team that signed it, as the system
  /// reads its signature from the running code. Nil for an app with no bundle id.
  static func grantTarget(pid: pid_t) -> GrantTarget? {
    guard let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier, !bundle.isEmpty else { return nil }
    return .app(bundle: bundle, team: team(pid: pid))
  }

  /// The team identifier in a running app's code signature; nil for one unsigned or signed ad hoc.
  private static func team(pid: pid_t) -> String? {
    var code: SecCode?
    let attributes = [kSecGuestAttributePid: pid] as CFDictionary
    guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess, let code else { return nil }
    // Only a signature that checks out names a team: a claimed one over changed code names none.
    guard SecCodeCheckValidity(code, [], nil) == errSecSuccess else { return nil }
    var still: SecStaticCode?
    guard SecCodeCopyStaticCode(code, [], &still) == errSecSuccess, let still else { return nil }
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(still, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess else { return nil }
    return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
  }
}

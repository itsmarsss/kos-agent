import AppKit
import DeviceCore
import Security

/// The apps on this Mac, running or installed, and the one way KOS brings one to the front.
@MainActor
enum Apps {
  /// Where apps are installed, as the system itself says: its Applications folders in every domain, and one
  /// folder down (Utilities).
  private static func folders() -> [URL] {
    let files = FileManager.default
    let tops = files.urls(for: .applicationDirectory, in: [.userDomainMask, .localDomainMask, .systemDomainMask])
    let inside = tops.flatMap { top in
      ((try? files.contentsOfDirectory(at: top, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])) ?? [])
        .filter { $0.pathExtension != "app" && (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
    }
    return tops + inside
  }

  /// An installed app that answers to a name, with where it is: by its bundle id as Launch Services has it, else by
  /// the name of its file in the system's Applications folders.
  private static func installed(named asked: String) -> [(candidate: AppCandidate, url: URL)] {
    let files = FileManager.default
    var found: [(AppCandidate, URL)] = []
    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: asked.trimmingCharacters(in: .whitespaces)), let bundle = Bundle(url: url)?.bundleIdentifier {
      found.append((AppCandidate(name: files.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""), bundle: bundle), url))
    }
    for folder in folders() {
      for url in (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? [] where url.pathExtension == "app" {
        let name = url.deletingPathExtension().lastPathComponent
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
    if let app = running(candidate) {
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

  /// The running app of a candidate, when it is running.
  static func running(_ candidate: AppCandidate) -> NSRunningApplication? {
    running().first { $0.candidate.bundle == candidate.bundle }?.app
  }

  /// What a standing grant for a running app is keyed by: its bundle id and who signed it, as the system reads the
  /// running code's signature. Nil for an app with no bundle id.
  static func grantTarget(pid: pid_t) -> GrantTarget? {
    guard let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier, !bundle.isEmpty else { return nil }
    var code: SecCode?
    let attributes = [kSecGuestAttributePid: pid] as CFDictionary
    guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess, let code else { return .app(bundle: bundle, team: nil) }
    var still: SecStaticCode?
    guard SecCodeCheckValidity(code, [], nil) == errSecSuccess, SecCodeCopyStaticCode(code, [], &still) == errSecSuccess, let still else {
      return .app(bundle: bundle, team: nil)
    }
    return .app(bundle: bundle, team: signer(of: still) { SecCodeCheckValidity(code, [], $0) == errSecSuccess })
  }

  /// Where an installed app is.
  static func location(of candidate: AppCandidate, asked: String) -> URL? {
    installed(named: asked).first { $0.candidate.bundle == candidate.bundle }?.url
  }

  /// The same for an app that is not running, from its files: what it would be were it started. Slow for a large
  /// app (its files are hashed), so it is asked away from the main thread.
  nonisolated static func grantTarget(bundle: String, at url: URL) -> GrantTarget {
    var still: SecStaticCode?
    guard SecStaticCodeCreateWithPath(url as CFURL, [], &still) == errSecSuccess, let still, SecStaticCodeCheckValidity(still, [], nil) == errSecSuccess else {
      return .app(bundle: bundle, team: nil)
    }
    return .app(bundle: bundle, team: signer(of: still) { SecStaticCodeCheckValidity(still, [], $0) == errSecSuccess })
  }

  /// Who signed code whose signature checks out: its team, else Apple where the signature is anchored at Apple and
  /// names none (the apps that come with the Mac), else no one (unsigned, or signed ad hoc).
  private nonisolated static func signer(of code: SecStaticCode, meets: (SecRequirement) -> Bool) -> String? {
    var info: CFDictionary?
    if SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
       let team = (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String, !team.isEmpty {
      return team
    }
    var apple: SecRequirement?
    guard SecRequirementCreateWithString("anchor apple" as CFString, [], &apple) == errSecSuccess, let apple, meets(apple) else { return nil }
    return GrantTarget.appleSigner
  }
}

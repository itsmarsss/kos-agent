import DeviceCore
import Foundation
import Network
import OSLog

/// The line to KOS: dialled out, proven both ways, kept up.
///
/// Nothing KOS sends is acted on until KOS has proven it holds the key
/// pinned at pairing. The line is pinged, redialled with backoff when it
/// drops, and redialled at once when the network comes back. A drop is
/// reported straight away, because a session must not outlive its line.
/// A pairing made on the local network holds the far end to KOS's own
/// certificate too (Pairing.pin), before a word is said on it.
@MainActor
public final class Connection: NSObject {
  public enum Status: Equatable {
    case connecting
    case connected(name: String)
    case offline(String)
    /// Something answers at the address, and not as KOS: a web page where KOS used to be served, say. Dialled on, later each time.
    case notThere
    /// The far end could not sign with KOS's key.
    case untrusted
    /// The address kept from pairing is not one a KOS may be at, so nothing dials it: only pairing again mends it.
    case addressRefused
    /// What answers there says it has no such device. Said by a host that has not proved itself it is only a claim, so
    /// the pairing stays; dialled again when the owner asks, or the network comes back.
    case removed
    /// KOS's listener on the local network, which takes phones alone, and this is no phone.
    case phonesOnly
    /// Another copy of this device took the line.
    case replaced
    /// KOS speaks another protocol version.
    case outdated
    /// The owner disconnected on purpose; nothing redials until they connect.
    case disconnected
  }

  private enum Close {
    static let malformed = 4001
    static let unknownDevice = 4003
    static let replaced = 4009
    static let unsupported = 4010
  }

  public static let maxMessageBytes = 16 * 1024 * 1024
  private static let pingEvery: TimeInterval = 20
  private static let handshakeWithin: TimeInterval = 15

  public var onStatus: ((Status) -> Void)?
  /// A call from a proven KOS; the answer to send, or nothing to send none.
  public var onCall: ((Call) async -> Data?)?
  /// The line dropped: end anything live.
  public var onDrop: (() -> Void)?
  /// What this device grants its KOS: dropped when that KOS, on a line it had proved, says it removed this device.
  public weak var grants: (any GrantKeeping)?
  /// That KOS's face, as it is now and whenever the owner changes it.
  public var onFace: ((FaceDrawing) -> Void)?
  /// That KOS's dashboard theme and the palette it is drawn in, as they are now and whenever either changes.
  public var onTheme: ((DashboardTheme) -> Void)?
  /// That KOS's word on this app's build, as it is now and whenever it changes.
  public var onUpdate: ((UpdateNotice) -> Void)?
  /// The proof this device runs on KOS's computer, for a hello to KOS's nonce (HereProof); none sends none.
  public var here: ((_ hostNonce: String, _ deviceId: String) -> String?)?
  /// Whether KOS's proof in its welcome shows it runs on this computer, over this device's nonce (HereProof.verifyHost).
  public var hostHere: ((_ deviceNonce: String, _ deviceId: String, _ proof: String) -> Bool)?
  /// The KOS on this line proved, in its welcome, that it runs on this computer.
  public private(set) var isHere = false
  /// The KOS on this line said, in its welcome, that it shows devices its chats.
  public private(set) var chats = false
  /// The KOS on this line said, in its welcome, that it reads where a yes was given.
  public private(set) var places = false
  /// What to tell KOS about this device in the hello.
  public var state: () -> DeviceState = { DeviceState(consent: .device, permissions: Permissions(screen: false, input: false), displays: []) }

  public private(set) var status: Status = .offline("Not started") {
    didSet { if status != oldValue { onStatus?(status) } }
  }

  private var pairing: Pairing?
  private var task: URLSessionWebSocketTask?
  private lazy var session = URLSession(configuration: .default, delegate: self, delegateQueue: .main)
  /// Bumped on every new dial, so a late event from an old line is ignored.
  private var generation = 0
  private var deviceNonce = ""
  private var proven = false
  private var backoff = Backoff()
  private var redial: Task<Void, Never>?
  private var pingTimer: Timer?
  private var handshakeTimer: Timer?
  private let path = NWPathMonitor()
  private var pathWasDown = false
  /// Set while the owner has disconnected on purpose: no redial, no reconnect on a network change.
  private var heldOff = false
  /// A new address is being tried, and has not ended yet.
  private var proving = false
  /// Its hello went to a host that has not turned out to be another: KOS may have put it in place of another line.
  public private(set) var reached = false
  public private(set) var greeted = false
  /// What the hello said of this device.
  private var stated: DeviceState?
  /// Calls that came on a line still on trial, for when it is that KOS's own (`adopt`); none on any other line.
  private var untaken: [Call]?
  /// Asked as the hello is about to go (ProvingLine).
  public var mayGreet: (() -> Bool)?
  /// Until when the line, put out by another of this device's, dials once more by itself (`backOn`).
  private var onceMore: Date?
  /// How long the hello of a line given up on may still take to reach KOS.
  private static let lateHello: TimeInterval = 30
  /// The certificate the far end must show, for a pairing made on the local network.
  private nonisolated let trust = PinBox()
  /// Where the line writes what the owner may need to read afterwards.
  private let log: Logger
  /// What this app says it is in the hello, and which build of it.
  private let app: AppInfo
  private let build: Build?

  public init(log: Logger, app: AppInfo, build: Build? = nil) {
    self.log = log
    self.app = app
    self.build = build
    super.init()
    path.pathUpdateHandler = { [weak self] update in
      Task { @MainActor in self?.networkChanged(up: update.status == .satisfied) }
    }
    path.start(queue: .main)
  }

  public var isProven: Bool { proven }

  /// Which KOS this line is to, for the log.
  private var label: String {
    guard let pairing else { return "no KOS" }
    return (try? pairing.kosAddress().display) ?? pairing.address
  }

  public func start(_ pairing: Pairing) {
    self.pairing = pairing
    trust.pin = pairing.pin
    heldOff = false
    backoff.reset()
    dial()
  }

  /// Dials a pairing whose address may be wrong, and how that ended: `connected` once the KOS there proved the key
  /// kept at pairing. Until then nobody else is told of the line. Cancelled, it hangs up: `disconnected`.
  public func start(proving pairing: Pairing) async -> Status {
    let told = onStatus
    proving = true
    untaken = []
    var end: Status = await withTaskCancellationHandler {
      await withCheckedContinuation { ended in
        onStatus = { [weak self] status in
          guard status != .connecting else { return }
          self?.onStatus = nil
          self?.proving = false
          ended.resume(returning: status)
        }
        if Task.isCancelled { hold(pairing) } else { start(pairing) }
      }
    } onCancel: {
      Task { @MainActor [weak self] in
        guard let self, self.proving else { return }
        self.hold(pairing)
      }
    }
    // Cancelled as it proved itself: cancelled all the same.
    if Task.isCancelled, case .connected = end {
      hold(pairing)
      end = .disconnected
    }
    // One that did not prove itself is nobody's line: it is stopped unheard.
    if case .connected = end { onStatus = told }
    return end
  }

  /// Keeps the pairing, but not the line: KOS sees this Mac offline until Connect.
  public func hold(_ pairing: Pairing) {
    self.pairing = pairing
    trust.pin = pairing.pin
    heldOff = true
    log.notice("\(self.label, privacy: .public): held off until Connect")
    hangUp(code: .normalClosure)
    status = .disconnected
  }

  /// Tells the KOS on this line that the owner unpaired it here, so it forgets
  /// this device too, then hangs up for good. Off the line, or with no word
  /// back in two seconds, it hangs up anyway: the owner's unpair never waits on KOS.
  public func unpair(then done: @escaping () -> Void) {
    guard proven, let task, let message = try? Outbound.unpair() else {
      stop()
      return done()
    }
    log.notice("\(self.label, privacy: .public): telling KOS this device is unpaired")
    var finished = false
    let finish = { [weak self] in
      guard !finished else { return }
      finished = true
      self?.stop()
      done()
    }
    task.send(.string(String(decoding: message, as: UTF8.self))) { _ in
      Task { @MainActor in finish() }
    }
    Task { @MainActor in
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      finish()
    }
  }

  /// Hangs up for good: unpairing or quitting. The line is not used again; a new pairing gets a new one.
  public func stop() {
    log.notice("\(self.label, privacy: .public): hung up for good")
    pairing = nil
    hangUp(code: .normalClosure)
    status = .offline("Not paired")
    path.cancel()
    session.invalidateAndCancel()
  }

  public func redialNow() {
    guard pairing != nil else { return }
    heldOff = false
    backoff.reset()
    dial()
  }

  /// Dials again after a trial at another address reached KOS (ProvingLine). Once more after that and no further: with
  /// another copy of this device in earnest, the two would put each other out in turn.
  public func backOn() {
    onGuard()
    redialNow()
  }

  /// As backOn, without dialling now: the trial was turned away, and may have been passed on to KOS all the same.
  public func onGuard() {
    onceMore = Date().addingTimeInterval(Self.lateHello)
  }

  /// The trial is over and the line is that KOS's: it hears what changed here since the hello, which went to the old
  /// line alone, and what it called for meanwhile is answered.
  public func adopt() {
    let now = state()
    if now != stated, let message = try? Outbound.state(now) { send(message) }
    let calls = untaken ?? []
    untaken = nil
    calls.forEach(take)
  }

  /// Sends a message on a proven line; a message with no line to go on is dropped, as a session ends with it.
  /// One frame to KOS; `done`, when given, is told once it went, or could not go.
  public func send(_ data: Data, done: (@MainActor () -> Void)? = nil) {
    guard proven, let task else {
      done?()
      return
    }
    let generation = generation
    task.send(.string(String(decoding: data, as: UTF8.self))) { [weak self] error in
      Task { @MainActor in
        done?()
        guard let error, let self, self.generation == generation else { return }
        self.lost(error.localizedDescription)
      }
    }
  }

  // MARK: Dialling

  private func dial() {
    hangUp(code: .goingAway)
    _ = trust.tookRefusal()
    guard let pairing, let address = try? pairing.kosAddress() else {
      status = .addressRefused
      return
    }
    generation += 1
    status = .connecting
    log.notice("\(self.label, privacy: .public): dialling \(address.socketURL.absoluteString, privacy: .public)")
    let task = session.webSocketTask(with: address.socketURL)
    task.maximumMessageSize = Self.maxMessageBytes
    self.task = task
    task.resume()
    listen(on: task, generation: generation)
    handshakeTimer = Timer.scheduledTimer(withTimeInterval: Self.handshakeWithin, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, !self.proven else { return }
        self.lost("KOS did not finish the handshake.")
      }
    }
  }

  private func hangUp(code: URLSessionWebSocketTask.CloseCode) {
    redial?.cancel()
    redial = nil
    pingTimer?.invalidate()
    pingTimer = nil
    handshakeTimer?.invalidate()
    handshakeTimer = nil
    let wasProven = proven
    proven = false
    isHere = false
    // What it called for before it is anybody's is asked of nobody now.
    if untaken != nil { untaken = [] }
    generation += 1
    task?.cancel(with: code, reason: nil)
    task = nil
    if wasProven { onDrop?() }
  }

  private func lost(_ reason: String) {
    log.error("\(self.label, privacy: .public): line lost: \(reason, privacy: .public)")
    down(.offline(reason))
  }

  private func down(_ now: Status) {
    hangUp(code: .goingAway)
    status = now
    scheduleRedial()
  }

  private func scheduleRedial() {
    guard pairing != nil, !heldOff else {
      log.notice("\(self.label, privacy: .public): not redialling (\(self.pairing == nil ? "unpaired" : "held off", privacy: .public))")
      return
    }
    let delay = backoff.next()
    log.notice("\(self.label, privacy: .public): redialling in \(delay, format: .fixed(precision: 1), privacy: .public) s")
    redial = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
      guard !Task.isCancelled else { return }
      self?.dial()
    }
  }

  private func networkChanged(up: Bool) {
    defer { pathWasDown = !up }
    guard up, pathWasDown, pairing != nil, !proven, !heldOff else { return }
    log.notice("\(self.label, privacy: .public): network back, redialling")
    redialNow()
  }

  // MARK: Receiving

  private func listen(on task: URLSessionWebSocketTask, generation: Int) {
    Task { [weak self] in
      while true {
        let message: URLSessionWebSocketTask.Message
        do {
          message = try await task.receive()
        } catch {
          guard let self, self.generation == generation else { return }
          // Not the certificate pinned at pairing: whatever answers there is not KOS, and nothing was said to it.
          if self.trust.tookRefusal() {
            self.log.error("\(self.label, privacy: .public): the far end did not show the certificate pinned at pairing")
            self.hangUp(code: .policyViolation)
            self.status = .untrusted
            self.scheduleRedial()
            return
          }
          // A close KOS sent explains itself in didCloseWith; anything else is a lost line.
          guard task.closeCode == .invalid else { return }
          if !self.proven, Self.isElsewhere(answered: (task.response as? HTTPURLResponse)?.statusCode, error) {
            self.log.error("\(self.label, privacy: .public): something answers there, and it is not KOS")
            self.down(.notThere)
          } else {
            self.lost(Self.describe(error))
          }
          return
        }
        guard let self, self.generation == generation else { return }
        switch message {
        case .string(let text): self.handle(Data(text.utf8))
        case .data(let data): self.handle(data)
        @unknown default: break
        }
      }
    }
  }

  private func handle(_ data: Data) {
    guard let pairing, let task else { return }
    let message: Inbound
    do {
      message = try Inbound.decode(data)
    } catch {
      return
    }
    switch message {
    case .challenge(let version, let nonce):
      guard version == protocolVersion else {
        log.error("\(self.label, privacy: .public): KOS speaks protocol \(version, privacy: .public), this app \(protocolVersion, privacy: .public)")
        hangUp(code: .init(rawValue: Close.unsupported) ?? .protocolError)
        status = .outdated
        return
      }
      guard Handshake.isValidNonce(nonce), let key = try? pairing.signingKey(),
            let signature = try? key.sign(Handshake.devicePayload(hostNonce: nonce, deviceId: pairing.deviceId)) else {
        lost("KOS sent a challenge this app cannot answer.")
        return
      }
      if let mayGreet, !mayGreet() {
        hold(pairing)
        return
      }
      deviceNonce = Handshake.makeNonce()
      let state = state()
      stated = state
      let hello = try? Outbound.hello(
        device: pairing.deviceId, nonce: deviceNonce, signature: signature, app: app, build: build,
        here: here?(nonce, pairing.deviceId), state: state)
      reached = true
      greeted = true
      if let hello { task.send(.string(String(decoding: hello, as: UTF8.self))) { _ in } }

    case .welcome(let name, let signature, let hereProof, let chats, let places):
      guard !proven else { return }
      let payload = Handshake.hostPayload(deviceNonce: deviceNonce, deviceId: pairing.deviceId)
      guard let hostKey = try? pairing.pinnedHostKey(), hostKey.verify(signature: signature, payload: payload) else {
        // Not KOS, whatever its address says. Nothing it sends is acted on.
        log.error("\(self.label, privacy: .public): the far end did not sign with the key pinned at pairing")
        reached = false
        hangUp(code: .init(rawValue: Close.unknownDevice) ?? .policyViolation)
        status = .untrusted
        scheduleRedial()
        return
      }
      proven = true
      self.chats = chats
      self.places = places
      isHere = hereProof.map { hostHere?(deviceNonce, pairing.deviceId, $0) == true } ?? false
      handshakeTimer?.invalidate()
      backoff.reset()
      status = .connected(name: name)
      log.notice("\(self.label, privacy: .public): proven, connected as \(name, privacy: .public)")
      startPinging()

    case .face(let face):
      guard proven else { return }
      onFace?(face)

    case .theme(let theme):
      guard proven else { return }
      onTheme?(theme)

    case .update(let notice):
      guard proven else { return }
      onUpdate?(notice)

    case .call(let call):
      guard proven else { return }
      if untaken != nil { untaken?.append(call) } else { take(call) }
    }
  }

  private func take(_ call: Call) {
    Task { [weak self] in
      guard let self, let reply = await self.onCall?(call) else { return }
      self.send(reply)
    }
  }

  private func startPinging() {
    pingTimer = Timer.scheduledTimer(withTimeInterval: Self.pingEvery, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, let task = self.task else { return }
        let generation = self.generation
        task.sendPing { error in
          guard error != nil else { return }
          Task { @MainActor in
            guard self.generation == generation else { return }
            self.lost("KOS stopped answering.")
          }
        }
      }
    }
  }

  fileprivate func closed(_ task: URLSessionWebSocketTask, code: Int, reason: String) {
    guard task === self.task else { return }
    log.notice("\(self.label, privacy: .public): KOS closed the line with \(code, privacy: .public)")
    // Turned away before the welcome, it was never in another line's place.
    if !proven, [Close.malformed, Close.unknownDevice, Close.unsupported].contains(code) { reached = false }
    switch code {
    case Close.unknownDevice where reason.hasPrefix(Self.phonesAlone):
      hangUp(code: .normalClosure)
      status = .phonesOnly
    case Close.unknownDevice:
      let removed = proven ? pairing?.deviceId : nil
      hangUp(code: .normalClosure)
      status = .removed
      if let removed { grants?.dropGrants(of: removed) }
    case Close.replaced:
      hangUp(code: .normalClosure)
      status = .replaced
      let again = onceMore.map { Date() < $0 } ?? false
      onceMore = nil
      if again { scheduleRedial() }
    // A hello KOS cannot read is from an app it is not made for, as a version it does not speak is: waiting mends neither.
    case Close.unsupported, Close.malformed:
      hangUp(code: .normalClosure)
      status = .outdated
      scheduleRedial()
    default:
      lost("The line to KOS closed.")
    }
  }

  /// How KOS's reason begins when a device that is no phone came to its listener on the local network (REFUSED_REASON,
  /// packages/computer/src/link.ts).
  private static let phonesAlone = "not a phone"

  /// Whether what turned the socket down is not KOS, by the HTTP status it answered. A 5xx is KOS's own when it is
  /// full, or a proxy's in front of one that is starting, and 408 and 429 a listener's own limits: those are no
  /// answer, not another place. A redirect is another place: it is never followed.
  static func isElsewhere(answered status: Int?, _ error: Error) -> Bool {
    if let status, status != 101 { return status < 500 && status != 408 && status != 429 }
    let nsError = error as NSError
    return status == nil && nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorBadServerResponse
  }

  private static func describe(_ error: Error) -> String {
    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorBadServerResponse { return "KOS is not answering." }
    if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCannotConnectToHost || nsError.code == NSURLErrorTimedOut {
      return "KOS is not answering."
    }
    return error.localizedDescription
  }
}

extension Connection: URLSessionWebSocketDelegate {
  /// Never followed: a redirect would take the line, and the next frame on it, to another host or off its encryption.
  public nonisolated func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  public nonisolated func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let (disposition, credential) = trust.answer(challenge)
    completionHandler(disposition, credential)
  }

  public nonisolated func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?
  ) {
    let said = reason.map { String(decoding: $0, as: UTF8.self) } ?? ""
    MainActor.assumeIsolated { self.closed(webSocketTask, code: closeCode.rawValue, reason: said) }
  }
}

extension Connection.Status {
  var isConnected: Bool {
    if case .connected = self { return true }
    return false
  }

  /// Why a new address was not taken, for the owner who typed it; nil when the KOS there proved itself.
  public func refuses(_ address: KOSAddress) -> String? {
    switch self {
    case .connected: nil
    case .notThere: "\(address.display) answers, but KOS is not there."
    case .untrusted: "\(address.display) is not the KOS you paired with."
    case .addressRefused: "That address is not allowed."
    case .removed: "\(address.display) does not know this device."
    case .phonesOnly: "\(address.display) takes phones only."
    case .replaced: "Another copy of this app connected in its place."
    case .outdated: "The KOS at \(address.display) speaks another version."
    case .offline(let why): "\(address.display): \(why)"
    case .connecting, .disconnected: "\(address.display) did not answer."
    }
  }
}

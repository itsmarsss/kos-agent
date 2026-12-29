import DeviceCore
import DeviceLink
import Foundation

/// The line to KOS, as the phone uses it: DeviceLink's Connection, or a
/// stand-in a test drives by hand.
@MainActor
public protocol Line: ProvingLine {
  var onCall: ((Call) async -> Data?)? { get set }
  var onFace: ((FaceDrawing) -> Void)? { get set }
  var onTheme: ((DashboardTheme) -> Void)? { get set }
  var onUpdate: ((UpdateNotice) -> Void)? { get set }
  var state: () -> DeviceState { get set }
  /// The KOS on the line says it shows devices its chats.
  var chats: Bool { get }
  /// The KOS on the line says it reads where a yes was given.
  var places: Bool { get }

  func redialNow()
  /// One frame; `done` is told once it went, or could not go.
  func send(_ data: Data, done: (@MainActor () -> Void)?)
}

extension Connection: Line {}

extension DeviceState {
  /// What a phone tells KOS about itself: the owner allows anything there is to allow on it, and it offers no
  /// screen, no input and no displays, so KOS has nothing of it to work (docs/computer.md, A phone).
  public static let phone = DeviceState(consent: .device, permissions: Permissions(screen: false, input: false), displays: [])
}

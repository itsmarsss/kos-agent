/// The line of a turn that runs, standing the same way on every surface: one function here and one in TypeScript
/// (`chatpieces.ts`), both held to `packages/shared/fixtures/chatpieces.json`, which is the contract.
public enum WorkingLine {
  /// `runs`: its dots move and its clock counts. `still`: both stand as they were, KOS out of reach and nobody knowing.
  /// `words`: its words alone.
  public enum State: String, Codable, Sendable { case runs, still, words }

  /// Out of reach it goes on, or gives way, once KOS answers again.
  public static func state(link: ChatHead.Link, waiting: Bool, stopping: Bool) -> State {
    waiting || stopping ? .words : link == .on ? .runs : .still
  }
}

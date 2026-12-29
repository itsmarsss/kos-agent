import DeviceCore
import Foundation

/// What the dashboard's routes answer, as the phone's pages read them: only
/// the fields a page draws, each list read one item at a time so one that
/// does not read leaves the rest. Times are epoch milliseconds, as KOS sends
/// them; `at` turns one into a date.
public enum Routes {
  /// A list, every item that reads.
  public struct List<Item: Decodable>: Decodable {
    public let items: [Item]

    public init(from decoder: Decoder) throws {
      items = try decoder.singleValueContainer().decode([Lenient<Item>].self).compactMap(\.value)
    }
  }

  /// An approval waiting on the owner (`/api/approvals`, `/api/inbox`).
  public struct Pending: Decodable, Equatable, Identifiable, Sendable {
    public let id: Int
    public let tool: String
    public let args: String?
    public let reason: String?
    /// The action in words, with the ids named.
    public let summary: String?
    public let mechanics: String?
    /// The card as the host lays it out (`askView`): its title, each step's line, where, why it asks.
    public let title: String?
    public let steps: [StepLine]?
    public let said: String?
    public let place: String?
    public let risk: String?
    public let why: String?
    /// Why it asks, as one plain sentence, and the technical reason behind it, shown only under Details.
    public let notice: String?
    public let detail: String?
    /// The notice warns, on the warn's tint; else it is drawn quietly.
    public let warns: Bool?
    public let conversationId: String?
    /// The chat asking, by the name the owner knows it by.
    public let asker: String?
    public let requestedAt: Double
    public let expiresAt: Double?
    /// What a remembered yes covers, as its button says it, when one may be, and exactly what it keeps.
    public let always: String?
    public let alwaysTip: String?
    public let alwaysNote: String?
    /// The secret a secrets tool's ask places, and where.
    public let secret: ChatSecret?
    /// Why approving runs it for no waiting turn, warned of before any yes.
    public let detached: String?
    /// What the asking turn read that the owner did not write, warned of before any yes.
    public let after: String?
    /// The whole of it in a few short lines, for a row that draws them all to approve from; else its card is opened.
    public let whole: [String]?
    /// Whether KOS bars it from all but its button.
    public let barred: AskBarred
    /// What a yes does that the title cannot hold, each whole.
    public let blocks: [AskBlock]?
    /// Only its head was sent, so its card offers no yes: the dashboard's does.
    public let cut: Bool?

    public init(
      id: Int, tool: String, args: String? = nil, reason: String? = nil, summary: String? = nil, mechanics: String? = nil, title: String? = nil,
      steps: [StepLine]? = nil, said: String? = nil, place: String? = nil, risk: String? = nil, why: String? = nil,
      notice: String? = nil, detail: String? = nil, warns: Bool? = nil, conversationId: String? = nil, asker: String? = nil, requestedAt: Double, expiresAt: Double? = nil, always: String? = nil,
      alwaysTip: String? = nil, alwaysNote: String? = nil, secret: ChatSecret? = nil, detached: String? = nil, after: String? = nil, whole: [String]? = nil, barred: AskBarred = .unsaid, blocks: [AskBlock]? = nil, cut: Bool? = nil
    ) {
      self.id = id
      self.secret = secret
      self.detached = detached
      self.after = after
      self.whole = whole
      self.barred = barred
      self.blocks = blocks
      self.cut = cut
      self.tool = tool
      self.args = args
      self.reason = reason
      self.summary = summary
      self.mechanics = mechanics
      self.title = title
      self.steps = steps
      self.place = place
      self.said = said
      self.risk = risk
      self.why = why
      self.notice = notice
      self.detail = detail
      self.warns = warns
      self.conversationId = conversationId
      self.asker = asker
      self.requestedAt = requestedAt
      self.expiresAt = expiresAt
      self.always = always
      self.alwaysTip = alwaysTip
      self.alwaysNote = alwaysNote
    }

    /// An ask for a one-time code: decided only on its card, with the code typed there.
    public var asksCode: Bool { secret?.asksCode == true }
    /// The remembered yes its row offers: none of an ask that is its button's, which keeps it on its card.
    public func rowAlways(onCard: Bool = false) -> String? { barred == .no && !rowYes(onCard: onCard).opens ? always : nil }
    /// How its row offers a yes: by itself where the row draws the whole of it, else by opening the card.
    /// `onCard` for one whose yes is given only there.
    public func rowYes(onCard: Bool = false) -> (label: String, symbol: String, opens: Bool) {
      if asksCode { return ("Type code", "key", true) }
      return onCard || cut == true || (whole ?? []).isEmpty || blocks?.isEmpty == false ? ("Open to approve", "doc.text", true) : ("Approve", "checkmark", false)
    }
  }

  /// One already decided (`/api/approvals/history`), said in words.
  public struct Decided: Decodable, Equatable, Identifiable, Sendable {
    public let id: Int
    public let status: String
    public let summary: String
    public let asker: String?
    public let decidedAt: Double?
    public let requestedAt: Double
    /// Who decided it: the owner's id, a device's, or "auto mode" for a call a chat's Auto let through.
    public let decidedBy: String?

    /// Let through by a chat's Auto, not by the owner.
    public var byAuto: Bool { status == "approved" && decidedBy == "auto mode" }
  }

  /// How many were decided, by outcome.
  public struct Counts: Decodable, Equatable, Sendable {
    public let approved: Int
    public let denied: Int
    public let expired: Int
  }

  /// A job failing now, as the Inbox and the overview say it.
  public struct Failing: Decodable, Equatable, Sendable {
    public let key: String
    public let label: String
    public let streak: Int
    public let error: String?
    public let since: Double
  }

  /// What waits on the owner (`/api/inbox`): the approvals and the jobs failing.
  public struct Inbox: Decodable, Equatable, Sendable {
    public let approvals: [Pending]
    public let failures: [Failing]

    enum CodingKeys: String, CodingKey { case approvals, failures }

    public init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      approvals = (try c.decodeIfPresent([Lenient<Pending>].self, forKey: .approvals) ?? []).compactMap(\.value)
      failures = (try c.decodeIfPresent([Lenient<Failing>].self, forKey: .failures) ?? []).compactMap(\.value)
    }
  }

  /// A project (`/api/projects`).
  public struct Project: Decodable, Equatable, Identifiable, Sendable {
    public let slug: String
    public let name: String
    public let type: String?
    public let status: String
    public let description: String?
    /// The owner's colour for it, #rrggbb.
    public let colour: String?
    public let lastTouchedAt: Double
    public let tableCount: Int?
    public var id: String { slug }
  }

  /// An artifact as the gallery and a project's page list it.
  public struct Artifact: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String
    /// html, or an older widget page's spec.
    public let kind: String
    /// page, doc, deck or sheet.
    public let artifactKind: String
    public let description: String?
    public let projectSlug: String?
    public let blob: String?
    public let updatedAt: Double
    public let trashedAt: Double?

    /// One the phone opens: the HTML ones.
    public var opens: Bool { kind == "html" }
  }

  /// A chat as the dashboard lists it.
  public struct Chat: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let updatedAt: Double
    /// working, needs-you, error or idle.
    public let activity: String?
    public let unread: Bool?
  }

  /// A table a project's migrations made, as its page counts it.
  public struct Table: Decodable, Equatable, Sendable {
    public let name: String
    /// -1 when it could not be counted.
    public let rows: Int
    public let columns: Int
  }

  /// One project's page (`/api/projects/<slug>/detail`).
  public struct ProjectDetail: Decodable, Equatable, Sendable {
    public let project: Project
    public let tables: [Table]
    public let pages: [Artifact]
    public let crons: [Cron]
    /// Its chats; its own orchestrator is not one.
    public let agents: [Chat]
    public let folder: String

    enum CodingKeys: String, CodingKey { case project, tables, pages, crons, agents, folder }

    public init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      project = try c.decode(Project.self, forKey: .project)
      tables = (try c.decodeIfPresent([Lenient<Table>].self, forKey: .tables) ?? []).compactMap(\.value)
      pages = (try c.decodeIfPresent([Lenient<Artifact>].self, forKey: .pages) ?? []).compactMap(\.value)
      crons = (try c.decodeIfPresent([Lenient<Cron>].self, forKey: .crons) ?? []).compactMap(\.value)
      agents = (try c.decodeIfPresent([Lenient<Chat>].self, forKey: .agents) ?? []).compactMap(\.value)
      folder = try c.decodeIfPresent(String.self, forKey: .folder) ?? "projects/\(project.slug)"
    }
  }

  /// A schedule (`/api/crons`).
  public struct Cron: Decodable, Equatable, Identifiable, Sendable {
    public let id: Int
    public let name: String
    public let schedule: String
    public let type: String
    public let enabled: Bool
    public let projectSlug: String?
    public let running: Bool?
    public let lastRunAt: Double?
    public let nextRunAt: Double?
  }

  /// One run of a job (`/api/runs`).
  public struct Run: Decodable, Equatable, Identifiable, Sendable {
    public let id: Int
    public let kind: String
    /// ok, error, running or skipped.
    public let status: String
    public let error: String?
    public let startedAt: Double
    public let ref: String?
    public let durationMs: Double?
  }

  /// A blob (`/api/agents`).
  public struct Blob: Decodable, Equatable, Identifiable, Sendable {
    public let name: String
    public let description: String
    public let conversationId: String
    public let thread: Thread?
    public let job: Job?
    public var id: String { name }

    public struct Thread: Decodable, Equatable, Sendable {
      public let activity: String
      public let unread: Bool
      public let updatedAt: Double
      public let lastSaid: String?
    }

    public struct Job: Decodable, Equatable, Sendable {
      public let id: Int
      public let schedule: String
      public let enabled: Bool
      public let lastRunAt: Double?
      public let nextRunAt: Double?
    }
  }

  /// What `/api/agents` answers.
  public struct Blobs: Decodable, Equatable, Sendable {
    public let agents: [Blob]

    enum CodingKeys: String, CodingKey { case agents }

    public init(from decoder: Decoder) throws {
      agents = (try decoder.container(keyedBy: CodingKeys.self).decodeIfPresent([Lenient<Blob>].self, forKey: .agents) ?? []).compactMap(\.value)
    }
  }

  /// A chat's words, read (`/api/conversations/<id>/messages`): who said what, in order.
  public struct Transcript: Decodable, Equatable, Sendable {
    public let messages: [Message]

    public struct Message: Decodable, Equatable, Sendable {
      /// you or kos.
      public let role: String
      public let text: String
    }
  }

  /// A folder's entries (`/api/files`).
  public struct Folder: Decodable, Equatable, Sendable {
    public let path: String
    public let entries: [Entry]
  }

  public struct Entry: Decodable, Equatable, Identifiable, Sendable {
    public let name: String
    /// Workspace-relative, forward-slashed.
    public let path: String
    /// dir or file.
    public let kind: String
    public let size: Double
    public let modifiedAt: Double
    public var id: String { path }
    public var folder: Bool { kind == "dir" }
  }

  /// A file to read (`/api/file`): its words, or why there are none.
  public struct File: Decodable, Equatable, Sendable {
    public let path: String
    public let size: Double
    public let text: String?
    /// binary or too-large.
    public let omitted: String?
    /// What was read, when the words came out of a document: "docx, 12 paragraphs".
    public let extracted: String?
  }

  /// A claim KOS holds (`/api/memory`).
  public struct Claim: Decodable, Equatable, Identifiable, Sendable {
    public let id: Int
    public let key: String
    public let value: String
    /// fact or preference.
    public let kind: String
    public let scope: String
    public let source: String?
    public let tags: [String]
    public let pinned: Bool
    public let trust: String
    public let updatedAt: Double
  }

  public struct Memory: Decodable, Equatable, Sendable {
    public let facts: [Claim]

    enum CodingKeys: String, CodingKey { case facts }

    public init(from decoder: Decoder) throws {
      facts = (try decoder.container(keyedBy: CodingKeys.self).decodeIfPresent([Lenient<Claim>].self, forKey: .facts) ?? []).compactMap(\.value)
    }
  }

  /// Where a claim came from and what it replaced (`/api/memory/trace`): the claims it took the place of, and the
  /// words it was drawn from.
  public struct Trace: Decodable, Equatable, Sendable {
    public let before: [Claim]
    public let evidence: [Evidence]

    public struct Evidence: Decodable, Equatable, Sendable {
      public let ts: Double
      /// owner or agent, as the log keeps it.
      public let role: String
      public let text: String
    }

    enum CodingKeys: String, CodingKey { case before, history, evidence }

    // A key no claim holds now answers with its history instead of what it replaced.
    public init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      let replaced = try c.decodeIfPresent([Lenient<Claim>].self, forKey: .before) ?? c.decodeIfPresent([Lenient<Claim>].self, forKey: .history) ?? []
      before = replaced.compactMap(\.value).sorted { $0.updatedAt > $1.updatedAt }
      evidence = (try c.decodeIfPresent([Lenient<Evidence>].self, forKey: .evidence) ?? []).compactMap(\.value)
    }
  }

  /// The overview (`/api/home`): what the dashboard's first page draws from, the parts a phone shows.
  public struct Home: Decodable, Equatable, Sendable {
    public let approvals: [Pending]
    public let runs: [Run]
    public let health: Health
    public let projects: [Project]
    public let upcoming: [Upcoming]
    public let spend: Spend?

    enum CodingKeys: String, CodingKey { case approvals, runs, health, projects, upcoming, spend }

    public init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      func list<Item: Decodable>(_ key: CodingKeys) throws -> [Item] { (try c.decodeIfPresent([Lenient<Item>].self, forKey: key) ?? []).compactMap(\.value) }
      approvals = try list(.approvals)
      runs = try list(.runs)
      health = try c.decode(Health.self, forKey: .health)
      projects = try list(.projects)
      upcoming = try list(.upcoming)
      spend = try? c.decodeIfPresent(Spend.self, forKey: .spend)
    }

    public struct Health: Decodable, Equatable, Sendable {
      public let failing: [Failing]
      public let recent: Recent

      public struct Recent: Decodable, Equatable, Sendable {
        public let total: Int
        public let errors: Int
      }
    }

    public struct Upcoming: Decodable, Equatable, Sendable {
      public let id: Int
      public let name: String
      public let at: Double
    }

    public struct Spend: Decodable, Equatable, Sendable {
      public let models: [Model]

      public struct Model: Decodable, Equatable, Sendable {
        public let calls: Int
        public let cost: Double?
      }
    }
  }
}

extension Double {
  /// Epoch milliseconds as a date.
  public var at: Date { Date(timeIntervalSince1970: self / 1000) }
}

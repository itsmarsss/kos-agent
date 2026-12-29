import type {
  ApprovalDecision,
  ApprovalHandler,
  ApprovalRequest,
  ChannelAdapter,
  InboundMessage,
  MessageHandler,
  OutboundMessage,
  ApprovalOutcome,
  StoryExtra,
  TurnPresence,
} from "./types.js";

export interface SentMessage {
  recipientId: string;
  msg: OutboundMessage;
}

export interface SentApproval {
  recipientId: string;
  req: ApprovalRequest;
}

/**
 * An in-process channel adapter for tests and local wiring. It records what was
 * sent and lets a test inject inbound messages and approval decisions, so the
 * channel-agnostic runtime can be exercised end to end without a real surface.
 */
export class InMemoryAdapter implements ChannelAdapter {
  readonly name = "memory";
  readonly sent: SentMessage[] = [];
  readonly approvalsRequested: SentApproval[] = [];
  /** Prompts settled because the decision was taken somewhere else. */
  readonly settled: { id: string; outcome: ApprovalOutcome }[] = [];

  private messageHandler?: MessageHandler;
  private approvalHandler?: ApprovalHandler;

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  onMessage(handler: MessageHandler): void {
    this.messageHandler = handler;
  }

  onApproval(handler: ApprovalHandler): void {
    this.approvalHandler = handler;
  }

  async send(recipientId: string, msg: OutboundMessage): Promise<void> {
    this.sent.push({ recipientId, msg });
  }

  async requestApproval(
    recipientId: string,
    req: ApprovalRequest,
  ): Promise<void> {
    this.approvalsRequested.push({ recipientId, req });
  }

  async settleApproval(
    id: string,
    outcome: ApprovalOutcome,
  ): Promise<void> {
    this.settled.push({ id, outcome });
  }

  /**
   * A presence, when asked for one: what the runtime showed while the turn
   * ran, and how it ended. Off by default so the plain send path is the one
   * most tests exercise.
   */
  withPresence = false;
  /** Its presence draws the turn in place, as a device's panel does. */
  livePresence = false;
  readonly shown: string[] = [];
  /** What rode beside each story shown. */
  readonly extras: StoryExtra[] = [];
  readonly completed: OutboundMessage[] = [];

  async acknowledge(): Promise<TurnPresence | undefined> {
    if (!this.withPresence) return undefined;
    return {
      ...(this.livePresence ? { live: true as const } : {}),
      update: async (status, extra) => {
        this.shown.push(status);
        this.extras.push(extra ?? {});
      },
      complete: async (reply) => {
        this.completed.push(reply);
      },
      fail: async (message) => {
        this.completed.push({ text: `failed: ${message}` });
      },
    };
  }

  /** Test helper: simulate an inbound message from the surface. */
  async receive(msg: InboundMessage): Promise<void> {
    await this.messageHandler?.(msg);
  }

  /** Test helper: simulate an approval decision from the surface. */
  async decide(decision: ApprovalDecision): Promise<void> {
    const how = await this.approvalHandler?.(decision);
    if (how && "outcome" in how) await how.done;
  }
}

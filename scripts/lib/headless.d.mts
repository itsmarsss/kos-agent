/** Types for headless.mjs, for the TypeScript tests that start a Chrome of their own through it. */
export const CHROME: string;

export interface Headless {
  port: number;
  profile: string;
  wsUrl: string;
  /** Asks the browser to quit, kills its group after a grace period, waits for it to exit, then deletes the profile. */
  close(): Promise<void>;
}

export function launchHeadless(options?: { binary?: string; args?: string[]; prefix?: string }): Promise<Headless>;

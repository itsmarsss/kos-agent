/**
 * @kos/harness
 *
 * The operational core of KOS: store, jail, agent loop, model router, tools,
 * cron, memory, and the operational spine. Built out across the KOS.md build
 * order.
 */

import { KOS_VERSION } from "@kos/shared";

export { surfaceName } from "@kos/shared";
export { SECRET_FIELDS, SECRET_KINDS, SECRET_REQUIRED, type SecretFieldName, type SecretKind, type SecretSummary, type SecretValues, type VaultStatus } from "@kos/shared";

export * from "./modules/index.js";
export { JailError, resolvePath } from "./jail/index.js";
export { Workspace, openDatabase, DB_FILENAME, type Db } from "./store/index.js";
export { envFilePath, REPO_ROOT } from "./secrets/envpath.js";
export { applyEnvMove, deviceInfo, HARNESS_ENV, HARNESS_KEYS, harnessNameOf, hasSecretRef, keyFrom, openFromDevice, p256Pair, P256_POINT_BYTES, planEnvMove, scrubDeep, scrubShapes, sealToHost, usesSecret, SecretsRegistry, secretsRoutes, Vault, VaultError, vaultDir, Verifiers, type DeviceSlotInfo, type DeviceUnwrapper, type DeviceUnwrapRequest, type EnvMove, type P256Pair, type SecretMeta, type UnwrapAnswer, type VaultDevices } from "./secrets/index.js";
export { SecretUses } from "./ops/secretuses.js";
export * from "./models/index.js";
export * from "./risk/index.js";
export * from "./agent/index.js";
export * from "./live/index.js";
export * from "./channels/index.js";
export * from "./sandbox/index.js";
export * from "./memory/index.js";
export * from "./systems/index.js";
export * from "./cron/index.js";
export * from "./daemons/index.js";
export * from "./ops/index.js";
export * from "./tools/index.js";
export * from "./widgets/index.js";
export * from "./skills/index.js";
export * from "./kernel/index.js";

export function version(): string {
  return KOS_VERSION;
}
export {
  listSites,
  listSitesFor,
  resolveSiteRequest,
  startSiteServer,
  sitesDirFor,
} from "./sites/server.js";
export type { Site } from "./sites/server.js";
export { createDefaultRouter } from "./models/router.js";
export { installModule, updateModule, removeModule, nameFromSource, type InstalledModule } from "./modules/install.js";
export { isGitSource, originOf, UpdateAsk } from "./modules/source.js";
export { readWorkspaceModules, MODULES_DIR, MODULES_KEY, parseModuleSettings, repinModule } from "./modules/workspace.js";
export {
  MCP_CONFIG_FILE,
  readMcpConfig,
  removeMcpServer,
  serversFromJson,
  setMcpServerEnabled,
  keepingOff,
  upsertMcpServers,
  type McpServerConfig,
} from "./tools/mcp.js";
export { keepTokens, tokenOf, VaultShut, withToken, type KeptTokens } from "./tools/mcptoken.js";
export { approveServers, clearServer, forgetServer, turnOnServer } from "./tools/mcpgate.js";
export { CONNECTIONS_PREFIX, type ConnectionsView } from "./connections/routes.js";
export type { AccountView, AccountStatus, Provider, Capability } from "./connections/types.js";
export { SettingsStore } from "./store/settings.js";

// Live turn narration and the progress stream, so a surface outside the
// kernel (the host's Discord thread mirror) can tell a turn's story as it
// runs and post the incoming message and reply around it.
export { TurnNarrator, storyTail } from "./channels/narrate.js";
export type { ProgressEvent, ProgressListener } from "./kernel/progress.js";
export { printOf, type SentAs } from "./kernel/sent.js";
export { RefusedError, StoppedUnreadError, type SentAgain, type Sender } from "./channels/types.js";
export type { MessageFrom, MessageOrigin, MessageRoom, Quote } from "./models/types.js";
export { FILE_MAX_BYTES, isReadable, type Attachment } from "./kernel/attachments.js";
export { imageTypeOf } from "./files/images.js";
export { loadVapidKey, PushStore, pushStorePath, tokenTag, vapidSubject, WebPush, webPushRoutes, type PushBrowser, type PushLive, type PushNote } from "./webpush/index.js";
export { watchClaudeCode } from "./builds/claudecode.js";
export { failedNotice, heldNotice, readUpdateStatus, readVersion, updateDir, updateNotice, updateRoutes, availableUpdate, type KosVersion, type UpdateView } from "./update/index.js";

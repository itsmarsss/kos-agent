import type { ApiExtension, ApiRequest, ApiResponse } from "../kernel/server.js";
import { requestUpdate, saveUpdateConfig, updateView } from "./files.js";
import type { KosVersion } from "./version.js";

/**
 * Settings, System's updates, under `/api/update`, behind the dashboard
 * token, and a change behind the write key or the token, as every route.
 *
 * - `GET /api/update`: the version, the host's updater and the nightly setting.
 * - `POST /api/update/now`: asks the host's updater to update now; 429 while it takes no more.
 * - `POST /api/update/check`: asks it to look at origin, and change nothing.
 * - `POST /api/update/config { enabled?, hour? }`: the nightly setting, patched.
 */
export const UPDATE_PREFIX = "/api/update";

const ok = (body: unknown): ApiResponse => ({ status: 200, body });
const bad = (status: number, error: string): ApiResponse => ({ status, body: { error } });

const NO_UPDATER = "no updater on this host: on a VM, install it with scripts/vm/setup.sh --auto-update";

export function updateRoutes(version: KosVersion | null, dir: string, now: () => number = Date.now): ApiExtension {
  return {
    prefix: UPDATE_PREFIX,
    handle(req: ApiRequest): ApiResponse | undefined {
      switch (`${req.method} ${req.path}`) {
        case `GET ${UPDATE_PREFIX}`:
          return ok(updateView(version, dir, now()));
        case `POST ${UPDATE_PREFIX}/now`: {
          const { installed, status } = updateView(version, dir, now());
          if (!installed) return bad(409, NO_UPDATER);
          const wait = (status?.nextAsk ?? 0) - now();
          if (wait > 0) return bad(429, `asked for too often in the last hour; again in ${Math.ceil(wait / 60_000)} min`);
          requestUpdate(dir, "update", now());
          return ok(updateView(version, dir, now()));
        }
        case `POST ${UPDATE_PREFIX}/check`: {
          if (!updateView(version, dir, now()).installed) return bad(409, NO_UPDATER);
          requestUpdate(dir, "check", now());
          return ok(updateView(version, dir, now()));
        }
        case `POST ${UPDATE_PREFIX}/config`: {
          const body = (req.body ?? {}) as { enabled?: unknown; hour?: unknown };
          try {
            saveUpdateConfig(dir, { enabled: body.enabled, hour: body.hour });
          } catch (err) {
            return bad(400, err instanceof Error ? err.message : String(err));
          }
          return ok(updateView(version, dir, now()));
        }
        default:
          return undefined;
      }
    },
  };
}

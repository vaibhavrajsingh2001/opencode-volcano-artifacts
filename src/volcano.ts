/**
 * Volcano Frontends REST client: deploy a ZIP, wait for that exact deployment to serve, delete.
 * API reference: https://docs.volcano.dev/docs/platform/api-reference/frontend-endpoints.md
 */

const API_ORIGIN = "https://api.volcano.dev";
const FRONTEND_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IN_FLIGHT = new Set(["queued", "provisioning"]);

export interface VolcanoOptions {
  projectId: string;
  token: string;
  signal?: AbortSignal;
  /** Replaces global fetch. */
  fetch?: typeof globalThis.fetch;
  /** Total budget for one deploy() or remove(), polling included. Default 10 minutes. */
  timeoutMs?: number;
  /** Budget for one HTTP request. Default 60 seconds. */
  requestTimeoutMs?: number;
  /** Pause between readiness polls. Default 3 seconds. */
  pollIntervalMs?: number;
}

export interface DeployedFrontend {
  id: string;
  url: string;
  deploymentId?: string;
}

export class VolcanoError extends Error {
  /** API step that failed: "deploy" or "remove". */
  readonly operation: string;
  /** HTTP status, when the API answered with an error. */
  readonly status: number | undefined;
  /** Machine-readable cause: an API error code, or timeout, deployment_failed, superseded, not_owned, invalid_response. */
  readonly code: string | undefined;

  constructor(
    message: string,
    opts: { operation: string; status?: number; code?: string; cause?: unknown },
  ) {
    super(message, { cause: opts.cause });
    this.name = "VolcanoError";
    this.operation = opts.operation;
    this.status = opts.status;
    this.code = opts.code;
  }
}

interface FrontendRecord {
  id: string;
  name: string;
  status: string;
  project_id?: string;
  site_url?: string;
  current_deployment_id?: string;
  pending_deployment_id?: string;
}

interface DeploymentRecord {
  id: string;
  status: string;
  error_message?: string;
}

interface RequestInitLike {
  method: "GET" | "POST" | "DELETE";
  body?: FormData;
  deadline: number;
}

function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function parseFrontend(value: unknown): FrontendRecord {
  const record = fields(value);
  const id = text(record, "id");
  const name = text(record, "name");
  if (!id || !name) throw new Error("frontend response lacks id or name");
  return {
    id,
    name,
    status: text(record, "status") ?? "",
    project_id: text(record, "project_id"),
    site_url: siteUrl(text(record, "site_url")),
    current_deployment_id: text(record, "current_deployment_id"),
    pending_deployment_id: text(record, "pending_deployment_id"),
  };
}

function siteUrl(value?: string): string | undefined {
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password ? value : undefined;
}

export class Volcano {
  private readonly projectId: string;
  private readonly token: string;
  private readonly signal?: AbortSignal;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly timeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly pollIntervalMs: number;

  constructor(options: VolcanoOptions) {
    if (!options.projectId || !options.token) {
      throw new TypeError("Volcano needs a projectId and a token");
    }
    this.projectId = options.projectId;
    this.token = options.token;
    this.signal = options.signal;
    this.fetchFn = options.fetch ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 10 * 60_000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 60_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 3_000;
  }

  /**
   * Uploads the ZIP to a frontend named `name`, creating or updating it, and resolves once that
   * deployment serves. Throws when the build fails, another deployment supersedes it, or time runs out.
   * `existingId` names a frontend created by an earlier deploy; the client refuses it when it has
   * been deleted and recreated or belongs to another name.
   */
  async deploy(
    name: string,
    archive: Uint8Array,
    existingId?: string,
    options?: {
      onUploading?: () => void;
      onBuilding?: () => void;
      unchanged?: boolean;
      deploymentId?: string;
    },
  ): Promise<DeployedFrontend> {
    if (!FRONTEND_NAME.test(name)) {
      throw new VolcanoError(
        `"${name}" is not a valid frontend name (lowercase letters, digits and hyphens, at most 63 characters)`,
        { operation: "deploy", code: "invalid_name" },
      );
    }
    const deadline = Date.now() + this.timeoutMs;

    // POST upserts by name. A missing ID could mean someone else now owns that name.
    if (existingId) {
      const stored = await this.readFrontend(existingId, "deploy", deadline);
      if (!stored || stored.id !== existingId) {
        throw new VolcanoError("Original Volcano frontend missing. Publish a new artifact instead.", {
          operation: "deploy", code: "disappeared",
        });
      }
      this.assertOwned(stored, "deploy", name);
      if (
        options?.unchanged === true &&
        options.deploymentId &&
        stored.current_deployment_id === options.deploymentId &&
        !stored.pending_deployment_id &&
        stored.status === "active" &&
        stored.site_url
      ) {
        return { id: stored.id, url: stored.site_url, deploymentId: options.deploymentId };
      }
      if (stored.status === "deleting") {
        throw new VolcanoError(`frontend ${existingId} is being deleted`, {
          operation: "deploy",
          code: "deleting",
        });
      }
    }

    // Posting to an existing name updates that frontend, so repeating the upload after a
    // transient answer cannot create a second frontend.
    options?.onUploading?.();
    const response = await this.retryTransient("deploy", async () => {
      const attempt = new FormData();
      attempt.append("name", name);
      attempt.append("framework", "nextjs");
      attempt.append("variable_scope", "scoped");
      attempt.append("archive", zipFile(archive), `${name}.zip`);
      return this.request("deploy", `/projects/${this.path(this.projectId)}/frontends`, {
        method: "POST",
        body: attempt,
        deadline,
      });
    });
    if (response.status !== 200 && response.status !== 201) {
      throw await this.failure("deploy", response);
    }
    options?.onBuilding?.();

    let frontend: FrontendRecord;
    try {
      frontend = parseFrontend(await response.json());
    } catch (cause) {
      throw new VolcanoError("deploy: the API returned an invalid frontend", {
        operation: "deploy",
        code: "invalid_response",
        cause,
      });
    }
    this.assertOwned(frontend, "deploy", name);
    if (existingId && frontend.id !== existingId) {
      throw new VolcanoError(
        `deploy: the API answered with frontend ${frontend.id} instead of ${existingId}`,
        { operation: "deploy", code: "id_mismatch" },
      );
    }
    // A queued deploy is named by pending_deployment_id; otherwise the latest operation is ours.
    const deploymentId = frontend.pending_deployment_id ?? frontend.current_deployment_id;
    if (!deploymentId) {
      throw new VolcanoError(`deploy: the API returned frontend ${frontend.id} without a deployment id`, {
        operation: "deploy",
        code: "invalid_response",
      });
    }

    const serving = await this.waitForDeployment(frontend.id, deploymentId, deadline);
    if (!serving.site_url) {
      throw new VolcanoError(`deploy: frontend ${frontend.id} is ${serving.status} but has no valid site_url`, {
        operation: "deploy",
        code: "invalid_response",
      });
    }
    return { id: serving.id, url: serving.site_url, deploymentId };
  }

  /** Deletes a frontend created by deploy() and resolves once it is gone. Resolves at once when it already is. */
  async remove(id: string, name: string): Promise<void> {
    const deadline = Date.now() + this.timeoutMs;
    const existing = await this.readFrontend(id, "remove", deadline);
    if (!existing) return;
    this.assertOwned(existing, "remove", name);

    if (existing.status !== "deleting") {
      const response = await this.request("remove", this.frontendPath(id), { method: "DELETE", deadline });
      if (response.status !== 202 && response.status !== 404) {
        throw await this.failure("remove", response);
      }
    }

    while (true) {
      const frontend = await this.readFrontend(id, "remove", deadline);
      if (!frontend) return;
      if (Date.now() >= deadline) this.expire("remove");
      await sleep(this.pollIntervalMs);
    }
  }

  private frontendPath(id: string): string {
    return `/projects/${this.path(this.projectId)}/frontends/${this.path(id)}`;
  }

  private path(segment: string): string {
    return encodeURIComponent(segment);
  }

  /** GET one frontend. Resolves undefined when the API reports it gone. */
  private async readFrontend(
    id: string,
    operation: "deploy" | "remove",
    deadline: number,
  ): Promise<FrontendRecord | undefined> {
    const response = await this.request(operation, this.frontendPath(id), { method: "GET", deadline });
    if (response.status === 404) return undefined;
    if (response.status !== 200) throw await this.failure(operation, response);
    try {
      return parseFrontend(await response.json());
    } catch (cause) {
      throw new VolcanoError(`${operation}: the API returned an invalid frontend ${id}`, {
        operation,
        code: "invalid_response",
        cause,
      });
    }
  }

  /** Throws unless the frontend is this project's frontend with the expected name. */
  private assertOwned(frontend: FrontendRecord, operation: "deploy" | "remove", name: string): void {
    if (frontend.project_id && frontend.project_id !== this.projectId) {
      throw new VolcanoError(
        `${operation}: frontend ${frontend.id} belongs to project ${frontend.project_id}, not ${this.projectId}`,
        { operation, code: "not_owned" },
      );
    }
    if (frontend.name !== name) {
      throw new VolcanoError(
        `${operation}: frontend ${frontend.id} is named "${frontend.name}", not "${name}"; leaving it alone`,
        { operation, code: "not_owned" },
      );
    }
  }

  /**
   * Polls until `deploymentId` is serving on `frontendId`. A frontend can serve an older
   * deployment while a new one builds or fails, so the frontend's status alone cannot prove
   * that this deployment went live.
   */
  private async waitForDeployment(
    frontendId: string,
    deploymentId: string,
    deadline: number,
  ): Promise<FrontendRecord> {
    let last: VolcanoError | undefined;

    while (true) {
      try {
        const mine = await this.readDeployment(frontendId, deploymentId, deadline);
        if (mine?.status === "failed") {
          throw new VolcanoError(`deploy: deployment ${deploymentId} of frontend ${frontendId} failed: ${mine.error_message ?? "no error reported"}`, {
            operation: "deploy",
            code: "deployment_failed",
          });
        }
        if (mine?.status === "superseded") {
          throw new VolcanoError(`deploy: deployment ${deploymentId} of frontend ${frontendId} was superseded by a newer deploy`, {
            operation: "deploy",
            code: "superseded",
          });
        }
        if (mine && (mine.status === "deleting" || mine.status === "deleted")) {
          throw new VolcanoError(`deploy: frontend ${frontendId} is being deleted`, {
            operation: "deploy",
            code: "disappeared",
          });
        }
        // Fetch the URL after readiness, or check for failure if the deployment is missing.
        if (!mine || !IN_FLIGHT.has(mine.status)) {
          const frontend = await this.readFrontend(frontendId, "deploy", deadline);
          if (!frontend || frontend.status === "deleting") {
            throw new VolcanoError(`deploy: frontend ${frontendId} disappeared while deploying`, {
              operation: "deploy",
              code: "disappeared",
            });
          }
          if (frontend.status === "failed") {
            throw new VolcanoError(`deploy: frontend ${frontendId} failed to deploy`, {
              operation: "deploy",
              code: "deployment_failed",
            });
          }
          if (mine?.status === "active" || mine?.status === "degraded") return frontend;
        }
      } catch (error) {
        if (!(error instanceof VolcanoError) || !this.isTransient(error)) throw error;
        last = error;
      }
      if (Date.now() >= deadline) this.expire("deploy", last);
      await sleep(this.pollIntervalMs);
    }
  }

  /** Stop paging as soon as the requested deployment is found. */
  private async readDeployment(frontendId: string, deploymentId: string, deadline: number): Promise<DeploymentRecord | undefined> {
    const base = `${this.frontendPath(frontendId)}/deployments`;
    let page = 1;
    while (page <= 10) {
      const response = await this.request("deploy", `${base}?page=${page}&limit=100`, { method: "GET", deadline });
      if (response.status === 404) return undefined;
      if (response.status !== 200) throw await this.failure("deploy", response);
      let body: Record<string, unknown>;
      try {
        body = fields(await response.json());
      } catch (cause) {
        throw new VolcanoError(`deploy: the API returned an invalid deployment list for ${frontendId}`, {
          operation: "deploy",
          code: "invalid_response",
          cause,
        });
      }
      const data = Array.isArray(body.data) ? body.data : [];
      for (const entry of data) {
        const record = fields(entry);
        const id = text(record, "id");
        if (id === deploymentId) return { id, status: text(record, "status") ?? "", error_message: text(record, "error_message") };
      }
      if (body.has_more !== true) break;
      page += 1;
    }
    return undefined;
  }

  /** Runs a request again after a transport failure or a 429/5xx answer, within the deadline. */
  private async retryTransient(
    operation: "deploy" | "remove",
    send: () => Promise<Response>,
  ): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await send();
        if (response.status !== 429 && response.status < 500) return response;
        if (attempt >= 3) return response;
      } catch (error) {
        if (!(error instanceof VolcanoError) || !this.isTransient(error) || attempt >= 3) throw error;
      }
      await sleep(this.pollIntervalMs);
    }
  }

  /** A transport failure or an answer worth retrying: no status, or 429/5xx. */
  private isTransient(error: VolcanoError): boolean {
    return error.code === "network" || error.code === "timeout" || error.status === 429 || (error.status ?? 0) >= 500;
  }

  private expire(operation: "deploy" | "remove", last?: VolcanoError): never {
    throw (
      last ??
      new VolcanoError(`${operation}: timed out after ${this.timeoutMs} ms`, { operation, code: "timeout" })
    );
  }

  private async request(operation: "deploy" | "remove", path: string, init: RequestInitLike): Promise<Response> {
    this.signal?.throwIfAborted();
    const budget = init.deadline - Date.now();
    if (budget <= 0) this.expire(operation);

    const controller = new AbortController();
    const timedOut = new VolcanoError(
      `${operation}: ${init.method} ${path} did not answer within ${Math.min(budget, this.requestTimeoutMs)} ms`,
      { operation, code: "timeout" },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The race also ends calls to a fetch that ignores the abort signal.
      return await Promise.race([
        this.fetchFn(`${API_ORIGIN}${path}`, {
          method: init.method,
          headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
          body: init.body,
          redirect: "error",
          signal: this.signal ? AbortSignal.any([controller.signal, this.signal]) : controller.signal,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort(timedOut);
            reject(timedOut);
          }, Math.min(budget, this.requestTimeoutMs));
        }),
      ]);
    } catch (cause) {
      this.signal?.throwIfAborted();
      if (cause instanceof VolcanoError) throw cause;
      throw new VolcanoError(
        `${operation}: ${init.method} ${path} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        { operation, code: "network", cause },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async failure(operation: "deploy" | "remove", response: Response): Promise<VolcanoError> {
    let detail = `${response.status} ${response.statusText}`.trim();
    let code: string | undefined;
    try {
      const body = fields(await response.json());
      const message = text(body, "error");
      if (message) detail = `${response.status}: ${message}`;
      code = text(body, "code");
    } catch {
      // A body that is not JSON leaves the status as the detail.
    }
    return new VolcanoError(`${operation}: the Volcano API answered ${detail}`, {
      operation,
      status: response.status,
      code,
    });
  }
}

function zipFile(archive: Uint8Array): Blob {
  // Copy so a view into a larger buffer uploads exactly the archive's bytes.
  const bytes = archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer;
  return new Blob([bytes], { type: "application/zip" });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

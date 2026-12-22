import { describe, expect, it } from "bun:test";
import { Volcano, VolcanoError } from "../src/volcano.js";

const PROJECT = "proj-1";
const TOKEN = "pt-secret";
const ZIP = new Uint8Array([80, 75, 3, 4, 0xff]);
const FRONTEND_PATH = "/projects/proj-1/frontends/fe-1";
const URL_BASE = "https://fe-1.frontends.volcano.run";

interface FakeDeployment {
  id: string;
  status: string;
  error_message?: string;
}

/** One frontend as the fake API serves it. */
interface FakeFrontend {
  id: string;
  name: string;
  status: string;
  site_url?: string;
  current_deployment_id?: string;
  pending_deployment_id?: string;
  project_id?: string;
  deployments: FakeDeployment[];
}

interface RecordedCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  /** Multipart form fields, with the archive as raw bytes. */
  form?: { name: string; archive: Uint8Array; archiveName: string };
}

interface FakeApi {
  frontends: FakeFrontend[];
  calls: RecordedCall[];
  fetch: typeof globalThis.fetch;
}

interface FakeOptions {
  frontends?: FakeFrontend[];
  /** Overrides the built-in routing. Return a Response to answer with it, or undefined to fall through. */
  respond?: (call: RecordedCall, api: FakeApi) => Response | undefined;
  /** Delay in ms before each answered request resolves. */
  respondAfterMs?: number;
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

function frontend(overrides: Partial<FakeFrontend> = {}): FakeFrontend {
  return {
    id: "fe-1",
    name: "web",
    status: "active",
    site_url: URL_BASE,
    current_deployment_id: "dep-1",
    project_id: PROJECT,
    deployments: [{ id: "dep-1", status: "active" }],
    ...overrides,
  };
}

/** A fake Volcano API covering the routes the client uses. */
function fakeApi(options: FakeOptions = {}): FakeApi {
  const api: FakeApi = { frontends: structuredClone(options.frontends ?? []), calls: [], fetch: undefined! };

  async function handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const call: RecordedCall = {
      method: request.method,
      path: url.pathname + url.search,
      headers: Object.fromEntries(request.headers),
    };
    api.calls.push(call);
    const custom = options.respond?.(call, api);
    if (custom) return custom;

    // POST /projects/{id}/frontends
    if (request.method === "POST" && url.pathname === "/projects/proj-1/frontends") {
      const form = await request.formData();
      const name = String(form.get("name"));
      const file = form.get("archive") as File;
      call.form = { name, archiveName: file.name, archive: new Uint8Array(await file.arrayBuffer()) };
      let target = api.frontends.find((f) => f.name === name);
      if (!target) {
        target = frontend({
          id: `fe-${api.frontends.length + 1}`,
          name,
          status: "provisioning",
          site_url: undefined,
          current_deployment_id: "dep-new",
          deployments: [{ id: "dep-new", status: "provisioning" }],
        });
        api.frontends.push(target);
        return json(target, 201);
      }
      target.pending_deployment_id = "dep-new";
      target.deployments.unshift({ id: "dep-new", status: "queued" });
      return json(target, 200);
    }

    // /projects/{id}/frontends/{id}[/deployments]
    // /projects/{id}/frontends/{id}[/deployments]
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length < 4 || segments[2] !== "frontends") return json({ error: "not found" }, 404);
    const project = segments[1];
    const id = segments[3];
    const list = segments[4];
    if (project !== PROJECT) return json({ error: "project not owned by the caller" }, 403);
    const target = api.frontends.find((f) => f.id === id);
    if (!target) return json({ error: "frontend not found" }, 404);

    if (list === "deployments") {
      // Offset mode: `page` and `limit`, newest first.
      const limit = Number(url.searchParams.get("limit")) || 10;
      const page = Number(url.searchParams.get("page")) || 1;
      const start = (page - 1) * limit;
      return json({
        data: target.deployments.slice(start, start + limit),
        page,
        limit,
        total: target.deployments.length,
        has_more: start + limit < target.deployments.length,
      });
    }
    if (request.method === "DELETE") {
      api.frontends = api.frontends.filter((f) => f.id !== id);
      return new Response(null, { status: 202 });
    }
    return json(target);
  }

  api.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await handle(input, init);
    if (options.respondAfterMs) await Bun.sleep(options.respondAfterMs);
    return response;
  }) as typeof globalThis.fetch;
  return api;
}

function client(api: FakeApi, overrides: Partial<ConstructorParameters<typeof Volcano>[0]> = {}): Volcano {
  return new Volcano({
    projectId: PROJECT,
    token: TOKEN,
    fetch: api.fetch,
    pollIntervalMs: 0,
    timeoutMs: 1_000,
    ...overrides,
  });
}

/** Runs `change` on the frontend once the client has read the deployment list `n` times. */
function onNthListRead(api: FakeApi, n: number, change: (target: FakeFrontend) => void): void {
  let reads = 0;
  const original = api.fetch;
  api.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/deployments")) {
      reads += 1;
      if (reads === n) change(api.frontends.find((f) => f.id === "fe-1")!);
    }
    return original(input, init);
  }) as typeof globalThis.fetch;
}

async function expectError(run: () => Promise<unknown>, code: string): Promise<VolcanoError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(VolcanoError);
    const volcanoError = error as VolcanoError;
    expect(volcanoError.code).toBe(code);
    return volcanoError;
  }
  throw new Error(`expected a VolcanoError with code ${code}`);
}

describe("Volcano.deploy", () => {
  it("honors OpenCode cancellation before uploading any assets", async () => {
    const api = fakeApi();
    const signal = AbortSignal.abort(new Error("publish cancelled"));
    await expect(client(api, { signal }).deploy("web", ZIP)).rejects.toThrow("publish cancelled");
    expect(api.calls).toEqual([]);
  });

  it("uploads the ZIP as multipart with the bearer token and waits until its deployment serves", async () => {
    const api = fakeApi();
    onNthListRead(api, 2, (target) => {
      target.status = "active";
      target.site_url = URL_BASE;
      target.current_deployment_id = "dep-new";
      target.deployments[0].status = "active";
    });

    const result = await client(api).deploy("web", ZIP);

    expect(result).toEqual({ id: "fe-1", url: URL_BASE, deploymentId: "dep-new" });
    const post = api.calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/projects/proj-1/frontends");
    expect(post.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(post.form).toEqual({ name: "web", archive: ZIP, archiveName: "web.zip" });
  });

  it("resolves on degraded, since the runtime keeps serving", async () => {
    const api = fakeApi();
    onNthListRead(api, 2, (target) => {
      target.status = "degraded";
      target.site_url = URL_BASE;
      target.current_deployment_id = "dep-new";
      target.deployments[0].status = "degraded";
    });

    expect(await client(api).deploy("web", ZIP)).toEqual({ id: "fe-1", url: URL_BASE, deploymentId: "dep-new" });
  });

  it("rejects with deployment_failed when the build fails", async () => {
    const api = fakeApi();
    onNthListRead(api, 2, (target) => {
      target.status = "failed";
      target.current_deployment_id = "dep-new";
      target.deployments[0] = { id: "dep-new", status: "failed", error_message: "next build exited 1" };
    });

    const error = await expectError(() => client(api).deploy("web", ZIP), "deployment_failed");
    expect(error.message).toMatch(/dep-new.*next build exited 1/);
  });

  it("does not report success from the frontend being active on an older deployment", async () => {
    // A redeploy of a serving frontend: the frontend is already `active` on dep-1, so only dep-new's
    // own status proves that the new build went live.
    const api = fakeApi({
      frontends: [frontend({ deployments: [{ id: "dep-1", status: "active" }] })],
    });
    onNthListRead(api, 3, (target) => {
      target.pending_deployment_id = undefined;
      target.current_deployment_id = "dep-new";
      target.deployments[0].status = "active";
    });

    expect(await client(api).deploy("web", ZIP)).toEqual({ id: "fe-1", url: URL_BASE, deploymentId: "dep-new" });
    expect(api.calls.filter((call) => call.path === FRONTEND_PATH)).toHaveLength(1);
  });

  it("rejects with superseded when a newer deploy replaces this one", async () => {
    const api = fakeApi();
    onNthListRead(api, 2, (target) => {
      target.deployments.unshift({ id: "dep-9", status: "provisioning" });
      target.deployments[1].status = "superseded";
    });

    const error = await expectError(() => client(api).deploy("web", ZIP), "superseded");
    expect(error.message).toMatch(/dep-new/);
  });

  it("rejects with timeout when the deployment never becomes ready", async () => {
    const api = fakeApi();

    const error = await expectError(() => client(api, { timeoutMs: 30 }).deploy("web", ZIP), "timeout");
    expect(error.message).toMatch(/timed out/);
  });

  it("gives up on a single request that hangs past the request timeout", async () => {
    const api = fakeApi({ respondAfterMs: 200 });

    const error = await expectError(
      () => client(api, { timeoutMs: 1_000, requestTimeoutMs: 20 }).deploy("web", ZIP),
      "timeout",
    );
    expect(error.message).toMatch(/did not answer/);
  });

  it("rejects with network when fetch throws", async () => {
    const api = fakeApi();
    api.fetch = (async () => {
      throw new TypeError("connection refused");
    }) as unknown as typeof globalThis.fetch;

    const error = await expectError(() => client(api).deploy("web", ZIP), "network");
    expect(error.message).toMatch(/connection refused/);
  });

  it("reports the API's error message and code", async () => {
    const api = fakeApi({
      respond: (call) =>
        call.method === "POST" ? json({ error: "frontend limit exceeded", code: "limit" }, 403) : undefined,
    });

    const error = await expectError(() => client(api).deploy("web", ZIP), "limit");
    expect(error.status).toBe(403);
    expect(error.message).toBe("deploy: the Volcano API answered 403: frontend limit exceeded");
  });

  it("retries a transient server error instead of failing at once", async () => {
    let answers = 0;
    const api = fakeApi({
      respond: (call) => {
        if (call.method !== "POST") return undefined;
        answers += 1;
        return answers === 1 ? json({ error: "try later" }, 503) : undefined;
      },
    });
    onNthListRead(api, 2, (target) => {
      target.status = "active";
      target.site_url = URL_BASE;
      target.current_deployment_id = "dep-new";
      target.deployments[0].status = "active";
    });

    const notifications: string[] = [];
    const result = await client(api).deploy("web", ZIP, undefined, {
      onUploading: () => notifications.push(`uploading:${answers}`),
      onBuilding: () => notifications.push(`building:${answers}`),
    });
    expect(result).toEqual({ id: "fe-1", url: URL_BASE, deploymentId: "dep-new" });
    expect(notifications).toEqual(["uploading:0", "building:2"]);
    expect(answers).toBe(2);
  });

  it("rejects an invalid name before contacting the API", async () => {
    const api = fakeApi();

    const error = await expectError(() => client(api).deploy("Web", ZIP), "invalid_name");
    expect(error.message).toMatch(/not a valid frontend name/);
    expect(api.calls).toEqual([]);
  });

  it("sends no request when the token is missing", async () => {
    const api = fakeApi();
    expect(() => client(api, { token: "" })).toThrow(/projectId and a token/);
    expect(api.calls).toEqual([]);
  });

  it("refuses existingId while that frontend is being deleted", async () => {
    const api = fakeApi({ frontends: [frontend({ status: "deleting" })] });

    const error = await expectError(() => client(api).deploy("web", ZIP, "fe-1"), "deleting");
    expect(error.message).toMatch(/frontend fe-1 is being deleted/);
    expect(api.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("refuses to overwrite a reused name when the original frontend is gone", async () => {
    const api = fakeApi();
    await expectError(() => client(api).deploy("web", ZIP, "fe-old"), "disappeared");
    expect(api.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("reuses the live deployment for unchanged inputs without uploading or announcing a build", async () => {
    const api = fakeApi({ frontends: [frontend()] });
    const notifications: string[] = [];
    const result = await client(api).deploy("web", ZIP, "fe-1", {
      unchanged: true,
      deploymentId: "dep-1",
      onUploading: () => notifications.push("uploading"),
      onBuilding: () => notifications.push("building"),
    });

    expect(result).toEqual({ id: "fe-1", url: URL_BASE, deploymentId: "dep-1" });
    expect(api.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET ${FRONTEND_PATH}`]);
    expect(notifications).toEqual([]);
  });

  it.each([
    { reason: "inputs changed", stored: {}, unchanged: false, deploymentId: "dep-1" },
    { reason: "missing IDs", stored: { current_deployment_id: undefined }, unchanged: true, deploymentId: undefined },
    { reason: "another deployment", stored: {}, unchanged: true, deploymentId: "dep-old" },
    { reason: "pending update", stored: { pending_deployment_id: "dep-2" }, unchanged: true, deploymentId: "dep-1" },
    { reason: "degraded", stored: { status: "degraded" }, unchanged: true, deploymentId: "dep-1" },
    { reason: "invalid URL", stored: { site_url: "invalid" }, unchanged: true, deploymentId: "dep-1" },
  ])("redeploys in place when reuse is unsafe: %o", async ({ stored, unchanged, deploymentId }) => {
    const api = fakeApi({ frontends: [frontend(stored)] });
    onNthListRead(api, 2, (target) => {
      target.site_url = URL_BASE;
      target.status = "active";
      target.current_deployment_id = "dep-new";
      target.pending_deployment_id = undefined;
      target.deployments[0].status = "active";
    });

    const result = await client(api).deploy("web", ZIP, "fe-1", { unchanged, deploymentId });

    expect(result.id).toBe("fe-1");
    expect(result.deploymentId).toBe("dep-new");
    expect(api.calls[0].path).toBe(FRONTEND_PATH);
    expect(api.calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
      "/projects/proj-1/frontends",
    ]);
  });

  it("refuses to deploy over an existingId that has another name", async () => {
    const api = fakeApi({ frontends: [frontend({ name: "other" })] });

    const error = await expectError(
      () => client(api).deploy("web", ZIP, "fe-1", { unchanged: true, deploymentId: "dep-1" }),
      "not_owned",
    );
    expect(error.message).toMatch(/named "other"/);
    expect(api.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("refuses an existingId that belongs to another project", async () => {
    const api = fakeApi({ frontends: [frontend({ project_id: "proj-2" })] });

    const error = await expectError(() => client(api).deploy("web", ZIP, "fe-1"), "not_owned");
    expect(error.message).toMatch(/project proj-2/);
    expect(api.calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("Volcano.remove", () => {
  it("deletes its own frontend and waits until the API reports it gone", async () => {
    let deleted = false;
    const api = fakeApi({
      frontends: [frontend()],
      respond: (call) => {
        if (call.method === "DELETE") {
          deleted = true;
          api.frontends.pop();
          return new Response(null, {status: 202});
        }
        return undefined;
      },
    });

    await client(api).remove("fe-1", "web");

    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET ${FRONTEND_PATH}`,
      `DELETE ${FRONTEND_PATH}`,
      `GET ${FRONTEND_PATH}`,
    ]);
  });

  it("resolves at once when the frontend is already gone", async () => {
    const api = fakeApi();

    await client(api).remove("fe-1", "web");

    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${FRONTEND_PATH}`]);
  });

  it("refuses a frontend with another name", async () => {
    const api = fakeApi({ frontends: [frontend({ name: "other" })] });

    const error = await expectError(() => client(api).remove("fe-1", "web"), "not_owned");
    expect(error.message).toMatch(/named "other"/);
    expect(api.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("rejects with timeout when deletion never finishes", async () => {
    const api = fakeApi({ frontends: [frontend()] });
    api.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if ((init?.method ?? "DELETE") === "DELETE") return new Response(null, { status: 202 });
      return json({ ...frontend(), status: "deleting" });
    }) as typeof globalThis.fetch;

    const error = await expectError(() => client(api, { timeoutMs: 30 }).remove("fe-1", "web"), "timeout");
    expect(error.message).toMatch(/timed out/);
  });

  it("reports the API's refusal to delete", async () => {
    const api = fakeApi({
      frontends: [frontend()],
      respond: (call) =>
        call.method === "DELETE" ? json({ error: "mounted by another frontend", code: "mounted" }, 409) : undefined,
    });

    const error = await expectError(() => client(api).remove("fe-1", "web"), "mounted");
    expect(error.status).toBe(409);
    expect(error.message).toMatch(/mounted by another frontend/);
  });

  it("reports a network failure", async () => {
    const api = fakeApi({ frontends: [frontend()] });
    const original = api.fetch;
    api.fetch = (async (input: RequestInfo | URL, deleteInit?: RequestInit) => {
      if ((deleteInit?.method ?? "") === "DELETE") throw new TypeError("socket hang up");
      return original(input, deleteInit);
    }) as typeof globalThis.fetch;

    const error = await expectError(() => client(api).remove("fe-1", "web"), "network");
    expect(error.message).toMatch(/socket hang up/);
  });
});

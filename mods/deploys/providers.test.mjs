import test from "node:test";
import assert from "node:assert/strict";
import {
  PROVIDER_ORDER,
  PROVIDERS,
  ApiError,
  vercelDeployment,
  vercelEventsToLog,
  renderService,
  renderDeploy,
  renderLogs,
  coolifyApplication,
  coolifyDeployment,
  coolifyLogs,
  cloudflareAccountsFrom,
  cloudflareProject,
  cloudflareDeployment,
  cloudflareLogs,
  listProjects,
  listDeployments,
  loadDetail,
  redeploy,
} from "./providers.js";

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, method: opts.method ?? "GET", headers: opts.headers ?? {}, body: opts.body });
    const r = handler(u, opts) ?? { status: 200, body: null };
    const status = r.status ?? 200;
    const text = typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? null);
    return {
      status,
      ok: status >= 200 && status < 300,
      url: u,
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  };
  return calls;
}

const VER = { token: "tok-v", projectId: "prj_1", projectName: "storefront", teamId: "team_1" };
const REN = { token: "rnd_1", projectId: "srv-1", projectName: "api", projectUrl: "https://api.onrender.com", ownerId: "own-1", branch: "main" };
const COO = { token: "1|abc", url: "https://coolify.example.com", projectId: "app-1", projectName: "web", projectUrl: "https://web.example.com", branch: "main" };
const CF = { token: "cf-tok", accountId: "acc-1", projectId: "site", projectName: "site", projectUrl: "https://site.pages.dev" };

const vercelItem = {
  uid: "dpl_abc123",
  name: "storefront",
  url: "storefront-abc.vercel.app",
  projectId: "prj_1",
  state: "ERROR",
  target: null,
  created: 1700000000000,
  buildingAt: 1700000001000,
  ready: 1700000009000,
  inspectorUrl: "https://vercel.com/acme/storefront/abc",
  source: "git",
  creator: { username: "you" },
  alias: ["storefront-abc-git-fix-acme.vercel.app"],
  meta: {
    githubCommitRef: "fix",
    githubCommitSha: "abc123def4567890",
    githubCommitMessage: "Retry payment once\nmore detail",
    githubCommitOrg: "acme",
    githubCommitRepo: "storefront",
    githubCommitAuthorLogin: "kim",
    githubPrId: "42",
  },
};

test("Vercel is read-only and refuses a redeploy", async () => {
  assert.equal(PROVIDERS.vercel.readOnly, true);
  assert.equal(PROVIDER_ORDER.join(","), "vercel,render,coolify,cloudflare");
  await assert.rejects(() => redeploy("vercel", VER, { id: "dpl_1" }), /read-only/i);
});

test("Vercel deployment normalizes state, target, commit and PR", () => {
  const d = vercelDeployment(vercelItem, VER);
  assert.equal(d.provider, "vercel");
  assert.equal(d.id, "dpl_abc123");
  assert.equal(d.url, "https://storefront-abc.vercel.app");
  assert.equal(d.state, "ERROR");
  assert.equal(d.target, "preview");
  assert.equal(d.branch, "fix");
  assert.equal(d.message, "Retry payment once");
  assert.equal(d.sha, "abc123def4567890");
  assert.equal(d.author, "kim");
  assert.equal(d.pr, "42");
  assert.equal(d.repo, "acme/storefront");
  assert.equal(d.created, 1700000000000);
  const readyProd = vercelDeployment({ ...vercelItem, state: "READY", target: "production", uid: "dpl_ok" }, VER);
  assert.equal(readyProd.state, "READY");
  assert.equal(readyProd.target, "production");
});

test("Vercel events become the last build log lines without ANSI", () => {
  const events = [
    { type: "stderr", text: "\u001b[31mError x\u001b[0m" },
    { type: "stdout", text: "line2" },
    { type: "stdout", text: "line1" },
    { type: "other", text: "skip" },
  ];
  assert.deepEqual(vercelEventsToLog(events, 80), ["line1", "line2", "Error x"]);
  assert.deepEqual(vercelEventsToLog(events, 2), ["line2", "Error x"]);
});

test("Render service maps id, repo hint, url, owner and branch", () => {
  const p = renderService({
    service: {
      id: "srv-1",
      name: "api",
      type: "web_service",
      ownerId: "own-1",
      branch: "main",
      repo: "https://github.com/acme/api",
      dashboardUrl: "https://dashboard.render.com/web/srv-1",
      serviceDetails: { url: "https://api.onrender.com" },
    },
  });
  assert.equal(p.id, "srv-1");
  assert.equal(p.name, "api");
  assert.equal(p.hint, "acme/api");
  assert.equal(p.projectUrl, "https://api.onrender.com");
  assert.equal(p.ownerId, "own-1");
  assert.equal(p.branch, "main");
  assert.equal(p.dashboardUrl, "https://dashboard.render.com/web/srv-1");
});

test("Render deploy states map to the common states", () => {
  const base = {
    id: "dep-1",
    status: "live",
    commit: { id: "abc", message: "Fix it\nsecond line" },
    createdAt: "2026-01-02T03:04:05Z",
    startedAt: "2026-01-02T03:04:06Z",
    finishedAt: "2026-01-02T03:05:06Z",
    trigger: "new_commit",
    buildId: "bld-1",
  };
  const d = renderDeploy(base, REN);
  assert.equal(d.provider, "render");
  assert.equal(d.id, "dep-1");
  assert.equal(d.state, "READY");
  assert.equal(d.message, "Fix it");
  assert.equal(d.sha, "abc");
  assert.equal(d.branch, "main");
  assert.equal(d.url, "https://api.onrender.com");
  assert.equal(d.created, Date.parse("2026-01-02T03:04:05Z"));
  assert.equal(d.ready, Date.parse("2026-01-02T03:05:06Z"));
  assert.equal(d.buildId, "bld-1");
  assert.equal(d.target, null);
  const map = {
    build_in_progress: "BUILDING",
    update_in_progress: "BUILDING",
    pre_deploy_in_progress: "BUILDING",
    build_failed: "ERROR",
    update_failed: "ERROR",
    pre_deploy_failed: "ERROR",
    canceled: "CANCELED",
    deactivated: "CANCELED",
    created: "QUEUED",
    queued: "QUEUED",
  };
  for (const [raw, want] of Object.entries(map)) {
    assert.equal(renderDeploy({ ...base, status: raw }, REN).state, want, raw);
  }
});

test("Render logs keep chronological order and the last N lines", () => {
  const res = { logs: [{ message: "a" }, { message: "\u001b[32mb\u001b[0m" }, { message: "c" }] };
  assert.deepEqual(renderLogs(res, 80), ["a", "b", "c"]);
  assert.deepEqual(renderLogs(res, 2), ["b", "c"]);
});

test("Coolify application maps uuid, repo hint, first domain and branch", () => {
  const p = coolifyApplication({
    uuid: "app-1",
    name: "web",
    git_repository: "https://github.com/acme/web",
    git_branch: "main",
    fqdn: "https://web.example.com,https://www.example.com",
    status: "running",
  });
  assert.equal(p.id, "app-1");
  assert.equal(p.name, "web");
  assert.equal(p.hint, "acme/web");
  assert.equal(p.projectUrl, "https://web.example.com");
  assert.equal(p.branch, "main");
});

test("Coolify deployment states map to the common states", () => {
  const base = {
    deployment_uuid: "u-123456789",
    status: "finished",
    commit: "abc123",
    commit_message: "Deploy thing",
    created_at: "2026-01-02T03:04:05Z",
    updated_at: "2026-01-02T03:05:06Z",
  };
  const d = coolifyDeployment(base, COO);
  assert.equal(d.provider, "coolify");
  assert.equal(d.id, "u-123456789");
  assert.equal(d.state, "READY");
  assert.equal(d.message, "Deploy thing");
  assert.equal(d.sha, "abc123");
  assert.equal(d.url, "https://web.example.com");
  assert.equal(d.branch, "main");
  assert.equal(d.created, Date.parse("2026-01-02T03:04:05Z"));
  const map = {
    queued: "QUEUED",
    in_progress: "BUILDING",
    failed: "ERROR",
    "cancelled-by-user": "CANCELED",
    skipped: "CANCELED",
  };
  for (const [raw, want] of Object.entries(map)) {
    assert.equal(coolifyDeployment({ ...base, status: raw }, COO).state, want, raw);
  }
});

test("Coolify logs strip ANSI and keep the last N lines", () => {
  const q = { logs: "\u001b[32mok\u001b[0m\nstep 2\n\nlast" };
  assert.deepEqual(coolifyLogs(q, 80), ["ok", "step 2", "last"]);
  assert.deepEqual(coolifyLogs(q, 1), ["last"]);
});

test("Cloudflare accounts and project map", () => {
  const accounts = cloudflareAccountsFrom({ success: true, result: [{ id: "acc-1", name: "Acme" }, { id: "acc-2", name: "Two" }] });
  assert.deepEqual(accounts, [{ id: "acc-1", name: "Acme" }, { id: "acc-2", name: "Two" }]);
  const p = cloudflareProject({
    name: "site",
    canonical_deployment: { id: "dep-1" },
    domains: ["site.pages.dev"],
  }, CF);
  assert.equal(p.id, "site");
  assert.equal(p.name, "site");
  assert.equal(p.hint, "site.pages.dev");
  assert.equal(p.projectUrl, "https://site.pages.dev");
});

test("Cloudflare Pages deployment states map from latest_stage", () => {
  const base = {
    id: "f64788e9-fccd-4d4a-a28a-cb84f88f6e12",
    short_id: "f64788e9",
    url: "https://f64788e9.site.pages.dev",
    environment: "production",
    created_on: "2026-01-02T03:04:05Z",
    modified_on: "2026-01-02T03:05:06Z",
    aliases: ["https://site.pages.dev"],
    deployment_trigger: { type: "ad_hoc", metadata: { branch: "main", commit_hash: "abc", commit_message: "Update index" } },
    latest_stage: { name: "deploy", status: "success", started_on: "2026-01-02T03:04:05Z", ended_on: "2026-01-02T03:05:06Z" },
  };
  const d = cloudflareDeployment(base, CF);
  assert.equal(d.provider, "cloudflare");
  assert.equal(d.id, base.id);
  assert.equal(d.shortId, "f64788e9");
  assert.equal(d.state, "READY");
  assert.equal(d.target, "production");
  assert.equal(d.branch, "main");
  assert.equal(d.sha, "abc");
  assert.equal(d.message, "Update index");
  assert.equal(d.url, "https://f64788e9.site.pages.dev");
  assert.equal(d.created, Date.parse("2026-01-02T03:04:05Z"));
  const states = [
    [{ name: "build", status: "active" }, "BUILDING"],
    [{ name: "build", status: "success" }, "BUILDING"],
    [{ name: "deploy", status: "failure" }, "ERROR"],
    [{ name: "deploy", status: "canceled" }, "CANCELED"],
    [{ name: "queued", status: "idle" }, "QUEUED"],
  ];
  for (const [stage, want] of states) {
    assert.equal(cloudflareDeployment({ ...base, latest_stage: stage }, CF).state, want, JSON.stringify(stage));
  }
  assert.equal(cloudflareDeployment({ ...base, environment: "preview" }, CF).target, "preview");
  assert.equal(cloudflareDeployment({ ...base, is_skipped: true }, CF).state, "CANCELED");
});

test("Cloudflare logs keep the last N lines", () => {
  const res = { data: [{ line: "a" }, { line: "\u001b[31mb\u001b[0m" }, { line: "c" }] };
  assert.deepEqual(cloudflareLogs(res, 80), ["a", "b", "c"]);
  assert.deepEqual(cloudflareLogs(res, 1), ["c"]);
});

test("listProjects for Vercel asks the API with the token and maps projects", async () => {
  const calls = stubFetch((u) => {
    if (u.includes("/v2/teams")) return { body: { teams: [] } };
    if (u.includes("/v9/projects")) return { body: { projects: [{ id: "prj_1", name: "storefront" }] } };
    return { body: null };
  });
  const ps = await listProjects("vercel", { token: "tok-v" });
  assert.ok(calls.length >= 1);
  assert.ok(calls.every((c) => c.url.startsWith("https://api.vercel.com/")));
  assert.equal(calls[0].headers.Authorization, "Bearer tok-v");
  assert.deepEqual(ps.map((p) => ({ id: p.id, name: p.name })), [{ id: "prj_1", name: "storefront" }]);
});

test("listDeployments for Render sends the Bearer token and maps deploys", async () => {
  const calls = stubFetch(() => ({
    body: [{ deploy: { id: "dep-1", status: "build_in_progress", commit: { id: "abc", message: "go" }, createdAt: "2026-01-02T03:04:05Z" } }],
  }));
  const list = await listDeployments("render", REN);
  assert.equal(calls[0].url, "https://api.render.com/v1/services/srv-1/deploys?limit=20");
  assert.equal(calls[0].headers.Authorization, "Bearer rnd_1");
  assert.equal(list.length, 1);
  assert.equal(list[0].state, "BUILDING");
  assert.equal(list[0].provider, "render");
});

test("redeploy for Render posts to the deploy endpoint and returns the new deploy", async () => {
  const calls = stubFetch(() => ({
    status: 201,
    body: { id: "dep-2", status: "created", commit: { id: "def", message: "redeploy" }, createdAt: "2026-01-03T03:04:05Z" },
  }));
  const d = await redeploy("render", REN, { id: "dep-1" });
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "https://api.render.com/v1/services/srv-1/deploys");
  assert.equal(JSON.parse(calls[0].body).clearCache, "do_not_clear");
  assert.equal(d.id, "dep-2");
  assert.equal(d.state, "QUEUED");
});

test("redeploy for Coolify posts to /deploy and returns the new deployment id", async () => {
  const calls = stubFetch(() => ({
    body: { deployments: [{ message: "Deployment queued.", resource_uuid: "app-1", deployment_uuid: "new-u" }] },
  }));
  const d = await redeploy("coolify", COO, { id: "old-u" });
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "https://coolify.example.com/api/v1/deploy?uuid=app-1&force=false");
  assert.equal(calls[0].headers.Authorization, "Bearer 1|abc");
  assert.equal(d.id, "new-u");
  assert.equal(d.state, "QUEUED");
  assert.equal(d.provider, "coolify");
});

test("redeploy for Cloudflare retries the Pages deployment", async () => {
  const calls = stubFetch(() => ({
    body: {
      success: true,
      result: {
        id: "new-dep",
        short_id: "newdep01",
        url: "https://newdep01.site.pages.dev",
        environment: "production",
        created_on: "2026-01-03T03:04:05Z",
        latest_stage: { name: "queued", status: "idle" },
        deployment_trigger: { metadata: { branch: "main", commit_hash: "abc", commit_message: "retry" } },
      },
    },
  }));
  const d = await redeploy("cloudflare", CF, { id: "old-dep" });
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "https://api.cloudflare.com/client/v4/accounts/acc-1/pages/projects/site/deployments/old-dep/retry");
  assert.equal(d.id, "new-dep");
  assert.equal(d.state, "QUEUED");
  assert.equal(d.provider, "cloudflare");
});

test("Cloudflare auth errors are flagged as signed out", async () => {
  stubFetch(() => ({
    status: 403,
    body: { success: false, errors: [{ code: 10000, message: "Invalid API Token" }] },
  }));
  await assert.rejects(
    () => listProjects("cloudflare", { token: "bad", accountId: "acc-1" }),
    (e) => e instanceof ApiError && e.signedOut === true && /Invalid API Token/.test(e.message),
  );
});

test("Vercel invalid token is flagged as signed out", async () => {
  stubFetch(() => ({ status: 403, body: { error: { code: "forbidden", invalidToken: true } } }));
  await assert.rejects(
    () => listDeployments("vercel", VER),
    (e) => e instanceof ApiError && e.signedOut === true && /token/i.test(e.message),
  );
});

test("Vercel detail loads aliases, error and the build log", async () => {
  stubFetch((u) => {
    if (u.includes("/v3/deployments/") && u.includes("/events")) {
      return { body: [{ type: "stderr", text: "boom" }, { type: "stdout", text: "line1" }] };
    }
    if (u.includes("/v13/deployments/")) {
      return {
        body: {
          ...vercelItem,
          id: "dpl_abc123",
          readyState: "ERROR",
          alias: ["storefront-abc.vercel.app", "shop.example.com"],
          errorMessage: "Command failed",
        },
      };
    }
    return { body: null };
  });
  const { deployment, aliases, error, log } = await loadDetail("vercel", VER, { id: "dpl_abc123", provider: "vercel" });
  assert.equal(deployment.state, "ERROR");
  assert.deepEqual(aliases, ["shop.example.com"]);
  assert.equal(error, "Command failed");
  assert.deepEqual(log, ["line1", "boom"]);
});

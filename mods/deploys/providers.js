// API adapters for the Deploys mod: Vercel (read-only), Render, Coolify and
// Cloudflare Pages. Pure normalizers are exported so tests can check how each
// service's answers become the common deployment shape; every network call
// goes through `fetch` with the configured token in the Authorization header.

export const PROVIDER_ORDER = ["vercel", "render", "coolify", "cloudflare"];

export const PROVIDERS = {
  vercel: { id: "vercel", name: "Vercel", readOnly: true, hint: "Deployments and build logs, read-only" },
  render: { id: "render", name: "Render", readOnly: false, hint: "Services, deploys, logs and redeploy" },
  coolify: { id: "coolify", name: "Coolify", readOnly: false, hint: "Applications, deployments, logs and redeploy" },
  cloudflare: { id: "cloudflare", name: "Cloudflare Pages", readOnly: false, hint: "Pages projects, deployments, logs and retry" },
};

export class ApiError extends Error {
  constructor(message, { status = 0, signedOut = false } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.signedOut = signedOut;
  }
}

const enc = encodeURIComponent;
const qs = (params) =>
  Object.entries(params ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .join("&");
const stripAnsi = (s) => String(s ?? "").replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
const lastLines = (arr, n) => arr.map((x) => stripAnsi(String(x ?? ""))).filter((t) => t.trim() !== "").slice(-n);
const ms = (v) => {
  if (typeof v === "number") return v;
  const t = Date.parse(v ?? "");
  return Number.isFinite(t) ? t : null;
};
const hostOf = (url) => String(url).replace(/^https?:\/\//, "").split("/")[0];
const cleanUrl = (url) => {
  const s = String(url ?? "").trim();
  return !s ? "" : /^https?:/.test(s) ? s : `https://${s}`;
};
const repoSlug = (url) =>
  String(url ?? "").replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\.git$/, "");

async function request(url, { method = "GET", token, body } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  } catch {
    throw new ApiError(`Could not reach ${hostOf(url)}`);
  }
  let text = "";
  try {
    text = await res.text();
  } catch {}
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, ok: res.ok, data };
}

// ── Vercel (read-only) ───────────────────────────────────────────────────

const VERCEL = "https://api.vercel.com";
const PR_ALIAS = /-pr-(\d+)-/;

function vUrl(path, teamId, query) {
  const q = { ...(query ?? {}) };
  if (teamId) q.teamId = teamId;
  const s = qs(q);
  return `${VERCEL}${path}${s ? `?${s}` : ""}`;
}

async function vcall(token, teamId, method, path, query, body) {
  const { status, data } = await request(vUrl(path, teamId, query), { method, token, body });
  if (status === 401 || (status === 403 && data?.error?.invalidToken)) {
    throw new ApiError("Vercel refused the token.", { status, signedOut: true });
  }
  if (status >= 400 || !status) {
    throw new ApiError(data?.error?.message ? `Vercel: ${data.error.message}` : `Vercel responded ${status}`, { status });
  }
  return data;
}

export function vercelDeployment(x, cfg = {}) {
  const m = x?.meta ?? {};
  const org = m.githubCommitOrg ?? m.githubOrg;
  const repo = m.githubCommitRepo ?? m.githubRepo;
  const aliases = Array.isArray(x?.alias) ? x.alias : [];
  const pr =
    m.githubPrId ??
    aliases.map((a) => PR_ALIAS.exec(a)?.[1]).find(Boolean) ??
    PR_ALIAS.exec(x?.url ?? "")?.[1] ??
    null;
  let message =
    String(m.githubCommitMessage ?? m.gitlabCommitMessage ?? m.bitbucketCommitMessage ?? "").split("\n")[0] || null;
  // CI builds a pull request's merge ref; its message is only two SHAs.
  if (message && /^Merge [0-9a-f]{7,40} into [0-9a-f]{7,40}$/.test(message)) message = pr ? `Pull request #${pr}` : null;
  return {
    provider: "vercel",
    id: x?.uid ?? x?.id,
    projectId: x?.projectId ?? cfg.projectId ?? null,
    name: x?.name ?? cfg.projectName ?? "",
    url: cleanUrl(x?.url),
    state: x?.readyState ?? x?.state ?? "QUEUED",
    target: (x?.target ?? "preview") === "production" ? "production" : "preview",
    created: ms(x?.created ?? x?.createdAt),
    buildingAt: ms(x?.buildingAt),
    ready: ms(x?.ready),
    branch: m.githubCommitRef ?? m.gitlabCommitRef ?? m.bitbucketCommitRef ?? null,
    sha: m.githubCommitSha ?? m.gitlabCommitSha ?? m.bitbucketCommitSha ?? null,
    message,
    author: m.githubCommitAuthorLogin ?? m.githubCommitAuthorName ?? x?.creator?.username ?? null,
    repo: org && repo ? `${org}/${repo}` : null,
    pr: pr ? String(pr) : null,
    inspectorUrl: x?.inspectorUrl ?? null,
    source: x?.source ?? null,
    aliases,
    buildId: null,
  };
}

export function vercelEventsToLog(events, n = 80) {
  const list = Array.isArray(events) ? events : [];
  const out = list
    .filter((e) => e?.type === "stdout" || e?.type === "stderr" || e?.type === "command")
    .map((e) => stripAnsi(e.text ?? e.payload?.text ?? ""))
    .filter((t) => t.trim() !== "")
    .reverse();
  return out.slice(-n);
}

async function vercelProjects(cfg) {
  const teamsRes = await vcall(cfg.token, null, "GET", "/v2/teams", { limit: 20 });
  const teams = Array.isArray(teamsRes?.teams) ? teamsRes.teams : [];
  const scopes = [{ teamId: null, slug: "" }, ...teams.map((t) => ({ teamId: t.id, slug: t.slug ?? "" }))];
  const out = [];
  for (const scope of scopes) {
    let ps;
    try {
      ps = await vcall(cfg.token, scope.teamId, "GET", "/v9/projects", { limit: 100 });
    } catch (e) {
      if (e?.signedOut || (scope.teamId === null && teams.length === 0)) throw e;
      continue;
    }
    for (const p of ps?.projects ?? []) {
      if (out.some((x) => x.id === p.id)) continue;
      out.push({ id: p.id, name: p.name, teamId: scope.teamId, hint: scope.slug });
    }
  }
  return out;
}

// ── Render ───────────────────────────────────────────────────────────────

const RENDER = "https://api.render.com/v1";

async function rcall(token, method, path, query, body) {
  const s = qs(query);
  const { status, data } = await request(`${RENDER}${path}${s ? `?${s}` : ""}`, { method, token, body });
  if (status >= 400 || !status) {
    throw new ApiError(data?.message ? `Render: ${data.message}` : `Render responded ${status}`, {
      status,
      signedOut: status === 401,
    });
  }
  return data;
}

export function renderService(item) {
  const s = item?.service ?? item ?? {};
  return {
    id: s.id,
    name: s.name,
    hint: repoSlug(s.repo) || s.type || "",
    projectUrl: cleanUrl(s.serviceDetails?.url ?? ""),
    ownerId: s.ownerId ?? "",
    branch: s.branch ?? "",
    dashboardUrl: s.dashboardUrl ?? "",
  };
}

const RENDER_STATE = {
  live: "READY",
  build_in_progress: "BUILDING",
  update_in_progress: "BUILDING",
  pre_deploy_in_progress: "BUILDING",
  created: "QUEUED",
  queued: "QUEUED",
  build_failed: "ERROR",
  update_failed: "ERROR",
  pre_deploy_failed: "ERROR",
  canceled: "CANCELED",
  deactivated: "CANCELED",
};

export function renderDeploy(dep, cfg = {}) {
  const status = dep?.status ?? "created";
  const c = dep?.commit ?? {};
  return {
    provider: "render",
    id: dep?.id,
    projectId: cfg.projectId ?? null,
    name: cfg.projectName ?? "",
    url: cfg.projectUrl ?? "",
    state: RENDER_STATE[status] ?? "QUEUED",
    target: null,
    created: ms(dep?.createdAt),
    buildingAt: ms(dep?.startedAt ?? dep?.createdAt),
    ready: ms(dep?.finishedAt),
    branch: cfg.branch ?? null,
    sha: c.id ?? null,
    message: String(c.message ?? "").split("\n")[0] || null,
    author: null,
    pr: null,
    repo: null,
    inspectorUrl: cfg.dashboardUrl ?? null,
    source: dep?.trigger ?? null,
    aliases: [],
    buildId: dep?.buildId ?? null,
  };
}

export function renderLogs(res, n = 80) {
  const logs = Array.isArray(res?.logs) ? res.logs : [];
  return lastLines(logs.map((l) => l?.message ?? ""), n);
}

// ── Coolify ──────────────────────────────────────────────────────────────

function coolifyBase(cfg) {
  const u = String(cfg?.url ?? "").trim().replace(/\/+$/, "");
  if (!u) throw new ApiError("Coolify needs its server URL.");
  return u.endsWith("/api/v1") ? u : `${u}/api/v1`;
}

async function ccall(cfg, method, path, query, body) {
  const s = qs(query);
  const { status, data } = await request(`${coolifyBase(cfg)}${path}${s ? `?${s}` : ""}`, {
    method,
    token: cfg.token,
    body,
  });
  if (status >= 400 || !status) {
    throw new ApiError(data?.message ? `Coolify: ${data.message}` : `Coolify responded ${status}`, {
      status,
      signedOut: status === 401,
    });
  }
  return data;
}

export function coolifyApplication(app) {
  const fq = String(app?.fqdn ?? "").split(",")[0].trim();
  return {
    id: app?.uuid,
    name: app?.name,
    hint: repoSlug(app?.git_repository),
    projectUrl: cleanUrl(fq),
    branch: app?.git_branch ?? "",
  };
}

const COOLIFY_STATE = {
  queued: "QUEUED",
  in_progress: "BUILDING",
  finished: "READY",
  failed: "ERROR",
  "cancelled-by-user": "CANCELED",
  skipped: "CANCELED",
};

export function coolifyDeployment(q, cfg = {}) {
  const status = q?.status ?? "queued";
  const final = status === "finished" || status === "failed" || status === "cancelled-by-user" || status === "skipped";
  return {
    provider: "coolify",
    id: q?.deployment_uuid,
    projectId: cfg.projectId ?? null,
    name: q?.application_name ?? cfg.projectName ?? "",
    url: cleanUrl(q?.deployment_url ?? cfg.projectUrl ?? ""),
    state: COOLIFY_STATE[status] ?? "QUEUED",
    target: null,
    created: ms(q?.created_at),
    buildingAt: ms(q?.created_at),
    ready: final ? ms(q?.updated_at) : null,
    branch: cfg.branch ?? null,
    sha: q?.commit ?? null,
    message: String(q?.commit_message ?? "").split("\n")[0] || null,
    author: null,
    pr: null,
    repo: null,
    inspectorUrl: null,
    source: null,
    aliases: [],
    buildId: null,
  };
}

export function coolifyLogs(obj, n = 80) {
  const t = typeof obj?.logs === "string" ? obj.logs : String(obj?.logs ?? "");
  return lastLines(t.split("\n"), n);
}

// ── Cloudflare Pages ─────────────────────────────────────────────────────

const CF = "https://api.cloudflare.com/client/v4";

async function cfcall(token, method, path, query, body) {
  const s = qs(query);
  const { status, data } = await request(`${CF}${path}${s ? `?${s}` : ""}`, { method, token, body });
  const signedOut = status === 401 || status === 403;
  if (status >= 400 || !status || data?.success === false) {
    const errs = Array.isArray(data?.errors) ? data.errors.map((e) => e?.message).filter(Boolean) : [];
    const msg = errs.length ? errs.join("; ") : `Cloudflare responded ${status}`;
    throw new ApiError(msg, { status, signedOut });
  }
  return data;
}

export function cloudflareAccountsFrom(data) {
  const list = Array.isArray(data?.result) ? data.result : [];
  return list.map((a) => ({ id: a.id, name: a.name }));
}

export function cloudflareProject(p, _cfg = {}) {
  const dom = Array.isArray(p?.domains) && p.domains.length ? p.domains[0] : `${p?.name}.pages.dev`;
  return {
    id: p?.name,
    name: p?.name,
    hint: dom,
    projectUrl: cleanUrl(dom),
  };
}

export function cloudflareDeployment(x, cfg = {}) {
  const stage = x?.latest_stage ?? {};
  const stageStatus = stage.status ?? "idle";
  const stageName = stage.name ?? "";
  let state;
  if (x?.is_skipped) state = "CANCELED";
  else if (stageStatus === "active") state = "BUILDING";
  else if (stageStatus === "success") state = stageName === "deploy" ? "READY" : "BUILDING";
  else if (stageStatus === "failure") state = "ERROR";
  else if (stageStatus === "canceled") state = "CANCELED";
  else state = "QUEUED";
  const final = state === "READY" || state === "ERROR" || state === "CANCELED";
  const meta = x?.deployment_trigger?.metadata ?? {};
  const projectName = x?.project_name ?? cfg.projectName ?? "";
  return {
    provider: "cloudflare",
    id: x?.id,
    shortId: x?.short_id ?? String(x?.id ?? "").replace(/-/g, "").slice(0, 8),
    projectId: projectName || cfg.projectId || null,
    name: projectName,
    url: cleanUrl(x?.url) || cfg.projectUrl || "",
    state,
    target: x?.environment === "production" ? "production" : "preview",
    created: ms(x?.created_on),
    buildingAt: ms(stage.started_on ?? x?.created_on),
    ready: final ? ms(stage.ended_on ?? x?.modified_on) : null,
    branch: meta.branch ?? null,
    sha: meta.commit_hash ?? null,
    message: String(meta.commit_message ?? "").split("\n")[0] || null,
    author: null,
    pr: null,
    repo: null,
    inspectorUrl: cfg.accountId ? `https://dash.cloudflare.com/${cfg.accountId}/pages/view/${projectName}` : null,
    source: x?.deployment_trigger?.type ?? null,
    aliases: Array.isArray(x?.aliases) ? x.aliases : [],
    buildId: null,
  };
}

export function cloudflareLogs(res, n = 80) {
  const data = Array.isArray(res?.data) ? res.data : [];
  return lastLines(data.map((l) => l?.line ?? ""), n);
}

// ── Dispatch ─────────────────────────────────────────────────────────────

export async function cloudflareAccounts(token) {
  const data = await cfcall(token, "GET", "/accounts", { per_page: 50 });
  return cloudflareAccountsFrom(data);
}

export async function listProjects(providerId, cfg) {
  switch (providerId) {
    case "vercel":
      return vercelProjects(cfg);
    case "render": {
      const data = await rcall(cfg.token, "GET", "/services", { limit: 100 });
      return (Array.isArray(data) ? data : []).map(renderService);
    }
    case "coolify": {
      const data = await ccall(cfg, "GET", "/applications");
      return (Array.isArray(data) ? data : []).map(coolifyApplication);
    }
    case "cloudflare": {
      if (!cfg.accountId) throw new ApiError("Cloudflare needs an account ID.");
      const out = [];
      for (let page = 1; page <= 20; page++) {
        const env = await cfcall(cfg.token, "GET", `/accounts/${enc(cfg.accountId)}/pages/projects`, {
          per_page: 10,
          page,
        });
        const res = Array.isArray(env.result) ? env.result : [];
        out.push(...res.map((p) => cloudflareProject(p, cfg)));
        const totalPages = env.result_info?.total_pages ?? 1;
        if (page >= totalPages || res.length === 0) break;
      }
      return out;
    }
    default:
      throw new ApiError(`Unknown service: ${providerId}`);
  }
}

export async function listDeployments(providerId, cfg) {
  switch (providerId) {
    case "vercel": {
      if (!cfg.projectId) return [];
      const res = await vcall(cfg.token, cfg.teamId, "GET", "/v6/deployments", {
        limit: 20,
        projectId: cfg.projectId,
      });
      return (res?.deployments ?? []).map((x) => vercelDeployment(x, cfg));
    }
    case "render": {
      const data = await rcall(cfg.token, "GET", `/services/${enc(cfg.projectId)}/deploys`, { limit: 20 });
      return (Array.isArray(data) ? data : [])
        .map((item) => renderDeploy(item?.deploy ?? item, cfg))
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    }
    case "coolify": {
      const data = await ccall(cfg, "GET", `/deployments/applications/${enc(cfg.projectId)}`, { take: 20 });
      return (data?.deployments ?? [])
        .map((q) => coolifyDeployment(q, cfg))
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    }
    case "cloudflare": {
      const env = await cfcall(
        cfg.token,
        "GET",
        `/accounts/${enc(cfg.accountId)}/pages/projects/${enc(cfg.projectId)}/deployments`,
        { per_page: 25, page: 1 },
      );
      return (Array.isArray(env.result) ? env.result : [])
        .map((x) => cloudflareDeployment(x, cfg))
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
    }
    default:
      throw new ApiError(`Unknown service: ${providerId}`);
  }
}

export async function loadDetail(providerId, cfg, dep) {
  switch (providerId) {
    case "vercel": {
      const id = dep.id;
      const [full, events] = await Promise.all([
        vcall(cfg.token, cfg.teamId, "GET", `/v13/deployments/${enc(id)}`),
        vcall(cfg.token, cfg.teamId, "GET", `/v3/deployments/${enc(id)}/events`, {
          builds: 1,
          direction: "backward",
          limit: 240,
        }).catch((e) => {
          if (e?.signedOut) throw e;
          return null;
        }),
      ]);
      if (!full) throw new ApiError("Vercel did not return the deployment.");
      const deployment = vercelDeployment(full, cfg);
      const rawHost = String(full.url ?? "").replace(/^https?:\/\//, "");
      const aliases = (full.alias ?? []).filter((a) => a && a !== rawHost && a !== full.url);
      return {
        deployment,
        aliases,
        error: full.errorMessage ?? null,
        log: vercelEventsToLog(events, 80),
      };
    }
    case "render": {
      let log = [];
      try {
        const q = { ownerId: cfg.ownerId, resource: cfg.projectId, direction: "forward", limit: 80 };
        if (dep.buildId) q.build = dep.buildId;
        else {
          q.type = "build";
          if (dep.created) q.startTime = new Date(dep.created).toISOString();
        }
        log = renderLogs(await rcall(cfg.token, "GET", "/logs", q), 80);
      } catch (e) {
        if (e?.signedOut) throw e;
      }
      return { deployment: { ...dep }, aliases: [], error: null, log };
    }
    case "coolify": {
      const q = await ccall(cfg, "GET", `/deployments/${enc(dep.id)}`);
      return { deployment: coolifyDeployment(q, cfg), aliases: [], error: null, log: coolifyLogs(q, 80) };
    }
    case "cloudflare": {
      let log = [];
      try {
        const env = await cfcall(
          cfg.token,
          "GET",
          `/accounts/${enc(cfg.accountId)}/pages/projects/${enc(cfg.projectId)}/deployments/${enc(dep.id)}/history/logs`,
        );
        log = cloudflareLogs(env.result, 80);
      } catch (e) {
        if (e?.signedOut) throw e;
      }
      let deployment = dep;
      try {
        const env = await cfcall(
          cfg.token,
          "GET",
          `/accounts/${enc(cfg.accountId)}/pages/projects/${enc(cfg.projectId)}/deployments/${enc(dep.id)}`,
        );
        if (env?.result) deployment = cloudflareDeployment(env.result, cfg);
      } catch (e) {
        if (e?.signedOut) throw e;
      }
      return { deployment, aliases: dep.aliases ?? [], error: null, log };
    }
    default:
      throw new ApiError(`Unknown service: ${providerId}`);
  }
}

export async function redeploy(providerId, cfg, dep) {
  switch (providerId) {
    case "vercel":
      throw new ApiError("Vercel is read-only in this mod.");
    case "render": {
      const res = await rcall(cfg.token, "POST", `/services/${enc(cfg.projectId)}/deploys`, undefined, {
        clearCache: "do_not_clear",
      });
      return renderDeploy(res?.deploy ?? res, cfg);
    }
    case "coolify": {
      const res = await ccall(cfg, "POST", "/deploy", { uuid: cfg.projectId, force: "false" });
      const first = res?.deployments?.[0];
      return {
        ...coolifyDeployment({ deployment_uuid: first?.deployment_uuid ?? null, status: "queued", created_at: new Date().toISOString() }, cfg),
        id: first?.deployment_uuid ?? null,
      };
    }
    case "cloudflare": {
      const env = await cfcall(
        cfg.token,
        "POST",
        `/accounts/${enc(cfg.accountId)}/pages/projects/${enc(cfg.projectId)}/deployments/${enc(dep.id)}/retry`,
      );
      const r = env?.result;
      return r && (r.id || r.short_id) ? cloudflareDeployment(r, cfg) : null;
    }
    default:
      throw new ApiError(`Unknown service: ${providerId}`);
  }
}

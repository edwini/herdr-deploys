// Made-up services for `deploys.demo`: the wizard, the list and the detail
// work without a token or the network. Changes stay in memory.

const MIN = 60000;

export const DEMO_CONFIG = {
  active: "vercel",
  providers: {
    vercel: {
      token: "demo",
      projectId: "prj_store",
      projectName: "storefront",
      projectUrl: "",
      branch: "main",
      teamId: "team_demo",
    },
    render: {
      token: "demo",
      projectId: "srv-api",
      projectName: "api",
      projectUrl: "https://api.onrender.com",
      branch: "main",
      ownerId: "own_demo",
      dashboardUrl: "https://dashboard.render.com/web/srv-api",
    },
    coolify: {
      token: "demo",
      url: "https://coolify.example.com",
      projectId: "app-web",
      projectName: "web",
      projectUrl: "https://web.example.com",
      branch: "main",
    },
    cloudflare: {
      token: "demo",
      accountId: "acc_demo",
      accountName: "Demo account",
      projectId: "site",
      projectName: "site",
      projectUrl: "https://site.pages.dev",
      branch: "main",
    },
  },
};

const DEMO_PROJECTS = {
  vercel: [
    { id: "prj_store", name: "storefront", hint: "acme", teamId: "team_demo" },
    { id: "prj_docs", name: "docs", hint: "acme", teamId: "team_demo" },
  ],
  render: [
    {
      id: "srv-api",
      name: "api",
      hint: "acme/api",
      projectUrl: "https://api.onrender.com",
      ownerId: "own_demo",
      branch: "main",
      dashboardUrl: "https://dashboard.render.com/web/srv-api",
    },
    {
      id: "srv-web",
      name: "web",
      hint: "acme/web",
      projectUrl: "https://acme.onrender.com",
      ownerId: "own_demo",
      branch: "main",
      dashboardUrl: "https://dashboard.render.com/web/srv-web",
    },
  ],
  coolify: [
    { id: "app-web", name: "web", hint: "acme/web", projectUrl: "https://web.example.com", branch: "main" },
  ],
  cloudflare: [
    { id: "site", name: "site", hint: "site.pages.dev", projectUrl: "https://site.pages.dev" },
    { id: "docs", name: "docs", hint: "docs.pages.dev", projectUrl: "https://docs.pages.dev" },
  ],
};

export function demoProjects(providerId) {
  return DEMO_PROJECTS[providerId] ?? [];
}

function mk(provider, o) {
  const created = Date.now() - (o.agoMin ?? 0) * MIN;
  return {
    provider,
    id: o.id,
    shortId: o.shortId ?? null,
    projectId: o.projectId ?? null,
    name: o.name ?? "",
    url: o.url ?? "",
    state: o.state ?? "QUEUED",
    target: o.target ?? null,
    created,
    buildingAt: created + 2000,
    ready: ["READY", "ERROR", "CANCELED"].includes(o.state) ? created + 45000 : null,
    branch: o.branch ?? null,
    sha: o.sha ?? null,
    message: o.message ?? null,
    author: o.author ?? null,
    pr: o.pr ?? null,
    repo: o.repo ?? null,
    inspectorUrl: o.inspectorUrl ?? null,
    source: o.source ?? null,
    aliases: o.aliases ?? [],
    buildId: null,
  };
}

let cache = null;

function seed() {
  return {
    vercel: [
      mk("vercel", {
        id: "dpl_Demo001str",
        projectId: "prj_store",
        name: "storefront",
        url: "https://storefront-demo001-acme.vercel.app",
        state: "READY",
        target: "production",
        agoMin: 35,
        branch: "main",
        sha: "a1b2c3d4e5f6",
        message: "Faster product grid",
        author: "you",
        repo: "acme/storefront",
        inspectorUrl: "https://vercel.com/acme/storefront/demo001",
        source: "git",
      }),
      mk("vercel", {
        id: "dpl_Demo002str",
        projectId: "prj_store",
        name: "storefront",
        url: "https://storefront-demo002-acme.vercel.app",
        state: "BUILDING",
        target: "preview",
        agoMin: 1,
        branch: "cart-totals",
        sha: "b2c3d4e5f6a1",
        message: "Show tax in the cart summary",
        pr: "412",
        author: "you",
        repo: "acme/storefront",
        source: "git",
      }),
      mk("vercel", {
        id: "dpl_Demo003str",
        projectId: "prj_store",
        name: "storefront",
        url: "https://storefront-demo003-acme.vercel.app",
        state: "ERROR",
        target: "preview",
        agoMin: 52,
        branch: "checkout-retry",
        sha: "c3d4e5f6a1b2",
        message: "Retry the payment session once",
        pr: "410",
        author: "kim",
        repo: "acme/storefront",
        source: "git",
      }),
      mk("vercel", {
        id: "dpl_Demo004str",
        projectId: "prj_store",
        name: "storefront",
        url: "https://storefront-demo004-acme.vercel.app",
        state: "CANCELED",
        target: "preview",
        agoMin: 95,
        branch: "wip-grid",
        sha: "d4e5f6a1b2c3",
        message: "WIP grid",
        pr: "409",
        author: "you",
        repo: "acme/storefront",
        source: "git",
      }),
    ],
    render: [
      mk("render", {
        id: "dep-demo001",
        projectId: "srv-api",
        name: "api",
        url: "https://api.onrender.com",
        state: "READY",
        agoMin: 20,
        branch: "main",
        sha: "e5f6a1b2c3d4",
        message: "Add health check",
        author: "you",
        inspectorUrl: "https://dashboard.render.com/web/srv-api/deploys/dep-demo001",
        source: "new_commit",
      }),
      mk("render", {
        id: "dep-demo002",
        projectId: "srv-api",
        name: "api",
        url: "https://api.onrender.com",
        state: "BUILDING",
        agoMin: 2,
        branch: "main",
        sha: "f6a1b2c3d4e5",
        message: "Tune pool size",
        source: "new_commit",
      }),
      mk("render", {
        id: "dep-demo003",
        projectId: "srv-api",
        name: "api",
        url: "https://api.onrender.com",
        state: "ERROR",
        agoMin: 70,
        branch: "main",
        sha: "a1b2c3d4e5f7",
        message: "Bump driver",
        author: "kim",
        source: "new_commit",
      }),
      mk("render", {
        id: "dep-demo004",
        projectId: "srv-api",
        name: "api",
        url: "https://api.onrender.com",
        state: "CANCELED",
        agoMin: 130,
        branch: "main",
        sha: "b2c3d4e5f6a8",
        message: "Retry image build",
        source: "manual",
      }),
    ],
    coolify: [
      mk("coolify", {
        id: "dep-demo-c1",
        projectId: "app-web",
        name: "web",
        url: "https://web.example.com",
        state: "READY",
        agoMin: 45,
        branch: "main",
        sha: "c1d2e3f4a5b6",
        message: "Ship the landing page",
        author: "you",
      }),
      mk("coolify", {
        id: "dep-demo-c2",
        projectId: "app-web",
        name: "web",
        url: "https://web.example.com",
        state: "BUILDING",
        agoMin: 3,
        branch: "main",
        sha: "d2e3f4a5b6c7",
        message: "Update pricing copy",
      }),
      mk("coolify", {
        id: "dep-demo-c3",
        projectId: "app-web",
        name: "web",
        url: "https://web.example.com",
        state: "ERROR",
        agoMin: 80,
        branch: "main",
        sha: "e3f4a5b6c7d8",
        message: "Fix footer links",
        author: "kim",
      }),
      mk("coolify", {
        id: "dep-demo-c4",
        projectId: "app-web",
        name: "web",
        url: "https://web.example.com",
        state: "CANCELED",
        agoMin: 120,
        branch: "main",
        sha: "f4a5b6c7d8e9",
        message: "Draft theme",
      }),
    ],
    cloudflare: [
      mk("cloudflare", {
        id: "f64788e9-0000-4000-8000-000000000001",
        shortId: "f64788e9",
        projectId: "site",
        name: "site",
        url: "https://f64788e9.site.pages.dev",
        state: "READY",
        target: "production",
        agoMin: 30,
        branch: "main",
        sha: "a1b2c3d4e5f6",
        message: "Publish the docs index",
        aliases: ["https://site.pages.dev"],
        inspectorUrl: "https://dash.cloudflare.com/acc_demo/pages/view/site",
      }),
      mk("cloudflare", {
        id: "f64788e9-0000-4000-8000-000000000002",
        shortId: "f64788ea",
        projectId: "site",
        name: "site",
        url: "https://f64788ea.site.pages.dev",
        state: "BUILDING",
        target: "preview",
        agoMin: 2,
        branch: "pricing",
        sha: "b2c3d4e5f6a1",
        message: "Draft pricing page",
        aliases: ["https://pricing.site.pages.dev"],
        inspectorUrl: "https://dash.cloudflare.com/acc_demo/pages/view/site",
      }),
      mk("cloudflare", {
        id: "f64788e9-0000-4000-8000-000000000003",
        shortId: "f64788eb",
        projectId: "site",
        name: "site",
        url: "https://f64788eb.site.pages.dev",
        state: "ERROR",
        target: "preview",
        agoMin: 60,
        branch: "broken-links",
        sha: "c3d4e5f6a1b2",
        message: "Move the API pages",
        author: "kim",
        aliases: ["https://broken-links.site.pages.dev"],
        inspectorUrl: "https://dash.cloudflare.com/acc_demo/pages/view/site",
      }),
      mk("cloudflare", {
        id: "f64788e9-0000-4000-8000-000000000004",
        shortId: "f64788ec",
        projectId: "site",
        name: "site",
        url: "https://f64788ec.site.pages.dev",
        state: "CANCELED",
        target: "preview",
        agoMin: 110,
        branch: "wip",
        sha: "d4e5f6a1b2c3",
        message: "WIP layout",
        inspectorUrl: "https://dash.cloudflare.com/acc_demo/pages/view/site",
      }),
    ],
  };
}

function state() {
  return (cache ??= seed());
}

export function resetDemo() {
  cache = null;
}

export function demoListDeployments(providerId, cfg) {
  const list = state()[providerId] ?? [];
  const pid = cfg?.projectId;
  const filtered = pid ? list.filter((d) => !d.projectId || d.projectId === pid) : list;
  return filtered.slice().sort((a, b) => b.created - a.created);
}

const LOGS = {
  ok: [
    "Cloning repository...",
    "Installing dependencies...",
    "> vite build",
    "transforming modules...",
    "✓ built in 12s",
    "Deployment ready",
  ],
  building: [
    "Cloning repository...",
    "Installing dependencies...",
    "> vite build",
    "transforming (812) src/lib/cart/summary.ts",
  ],
  error: [
    "Installing dependencies...",
    "> vite build",
    "src/routes/checkout/payment.ts:42:11",
    "Error: Cannot find module '$lib/payments/retry'",
    "Build failed with exit code 1",
  ],
};

export function demoDetail(providerId, _cfg, dep) {
  const found = (state()[providerId] ?? []).find((x) => x.id === dep.id) ?? dep;
  const log = found.state === "ERROR" ? LOGS.error : found.state === "BUILDING" ? LOGS.building : LOGS.ok;
  return {
    deployment: found,
    aliases: found.aliases ?? [],
    error: found.state === "ERROR" ? "Build failed with exit code 1" : null,
    log: log.slice(),
  };
}

export function demoRedeploy(providerId, cfg, dep) {
  if (providerId === "vercel") throw new Error("Vercel is read-only in this mod.");
  const list = state()[providerId] ?? [];
  const n = list.length + 1;
  const made = mk(providerId, {
    id: providerId === "cloudflare" ? `f64788e9-0000-4000-8000-${String(n).padStart(12, "0")}` : `demo-new-${n}`,
    shortId: providerId === "cloudflare" ? `demo${String(n).padStart(4, "0")}` : null,
    projectId: dep.projectId ?? cfg.projectId,
    name: dep.name ?? cfg.projectName,
    url: dep.url ?? cfg.projectUrl,
    state: "QUEUED",
    target: dep.target ?? null,
    agoMin: 0,
    branch: dep.branch,
    sha: dep.sha,
    message: "Redeploy",
  });
  list.unshift(made);
  return made;
}

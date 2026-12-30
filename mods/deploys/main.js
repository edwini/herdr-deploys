// Deploys: a left panel in the Herdr app with the shown space's repo and
// branch and the deployments of one configured service: Vercel (read-only),
// Render, Coolify or Cloudflare Pages. Setup picks the service, stores the
// token and the project; a row opens the deployment for its state, build log
// and redeploy (Render, Coolify, Cloudflare Pages); a failed build posts a
// notice. Config: <app home>/deploys-config.json (mode 600).

import { View, div } from "gpui-kit";
import * as fs from "fs/promises";
import { v_flex, h_flex, InputState, Input, TextView } from "gpui-base";
import { spaces, panes, focused, exec, theme, appHome, window, notify, nextCommand, checking, props } from "herdr";
import { tones, tint, stateColor, STATE_WORDS, icon, chip, ago, duration, MONO } from "./look.js";
import {
  PROVIDERS,
  PROVIDER_ORDER,
  listProjects,
  listDeployments,
  loadDetail,
  redeploy,
  cloudflareAccounts,
} from "./providers.js";
import { DEMO_CONFIG, demoProjects, demoListDeployments, demoDetail, demoRedeploy, resetDemo } from "./demo.js";

const BUSY = new Set(["BUILDING", "INITIALIZING", "QUEUED"]);

const cfgFile = () => `${appHome()}/deploys-config.json`;

async function readConfig() {
  try {
    const raw = await fs.readFile(cfgFile(), "utf8");
    const c = JSON.parse(raw);
    return { providers: {}, active: null, ...(c ?? {}) };
  } catch {
    return { providers: {}, active: null };
  }
}

let saveChain = Promise.resolve();
function saveConfig(cfg) {
  const text = JSON.stringify(cfg, null, 2) + "\n";
  saveChain = saveChain
    .then(() => fs.writeFile(cfgFile(), text))
    .then(() => exec("chmod", ["600", cfgFile()]).catch(() => {}))
    .catch(() => {});
  return saveChain;
}

function place(s) {
  const tabs = new Set((s?.tabs ?? []).map((t) => t.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s?.folder || null;
}

export default class Deploys extends View {
  init(_props, cx) {
    this.screen = "loading";
    this.cfg = { providers: {}, active: null };
    this.providerId = null;
    this.repo = { root: "", name: "", branch: "" };
    this.deployments = [];
    this.listState = { loaded: false, loading: false, error: "" };
    this.tab = localStorage.getItem("deploys.tab") ?? "all";
    if (this.tab !== "all" && this.tab !== "failed") this.tab = "all";
    this.at = 0;
    this.cur = null;
    this.detail = null;
    this.detailState = { loading: false, error: "" };
    this.menu = null;
    this.wiz = null;
    this.flash = "";
    this.err = "";
    this.busy = "";
    this.demo = false;
    this.loadedAt = 0;
    this.width = 340;
    this.repoCache = null;

    this.keys = cx.focus_handle();
    this.tokenInput = InputState.new({ placeholder: "Paste the API token…" });
    this.urlInput = InputState.new({ placeholder: "https://coolify.example.com" });
    this.accountInput = InputState.new({ placeholder: "Account ID (optional)" });
    this.tokenInput.set_masked(true);
    this.tokenInput.on("submit", (_e, cx) => this.wizNext(cx));
    this.urlInput.on("submit", (_e, cx) => this.wizNext(cx));
    this.accountInput.on("submit", (_e, cx) => this.wizNext(cx));

    if (checking()) return;

    cx.spawn(async (cx) => {
      this.cfg = await readConfig();
      this.applyConfig(cx);
      cx.notify();
    });
    cx.timer.every(5000, (cx) => this.pollFast(cx));
    cx.timer.every(30000, (cx) => this.pollSlow(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "escape") this.escape(cx);
        else if (c === "reload") this.reload(cx);
        else if (c === "setup") this.openWizard(cx, "service", this.providerId);
        else if (c === "demo") this.toggleDemo(cx);
        else continue;
        cx.notify();
      }
    });
  }

  providerCfg() {
    return this.providerId ? (this.cfg.providers?.[this.providerId] ?? null) : null;
  }

  provider() {
    return this.providerId ? PROVIDERS[this.providerId] ?? null : null;
  }

  applyConfig(cx) {
    const ids = Object.keys(this.cfg.providers ?? {});
    this.providerId = this.cfg.active && this.cfg.providers?.[this.cfg.active] ? this.cfg.active : ids[0] ?? null;
    this.menu = null;
    this.cur = null;
    this.detail = null;
    this.wiz = null;
    if (!this.providerId) {
      this.openWizard(cx, "service");
      return;
    }
    this.screen = "list";
    this.deployments = [];
    this.listState = { loaded: false, loading: false, error: "" };
    this.at = 0;
    this.err = "";
    this.refreshList(cx);
  }

  // ── the shown space's repo and branch ──────────────────────────────────

  async readRepo() {
    const s = spaces().find((x) => x.active);
    const dir = s ? place(s) : focused()?.cwd || null;
    if (!dir) return { root: "", name: "", branch: s?.branch ?? "" };
    if (s?.machine) return { root: "", name: dir.split("/").pop() || "", branch: s?.branch ?? "" };
    let cached = this.repoCache?.[dir];
    if (!cached) {
      const top =
        (await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir }).catch(() => null))?.stdout?.trim() || dir;
      cached = { root: top, name: top.split("/").pop() || top };
      this.repoCache = { ...(this.repoCache ?? {}), [dir]: cached };
    }
    let branch = s?.branch ?? "";
    if (!branch) {
      branch =
        (await exec("git", ["branch", "--show-current"], { cwd: cached.root }).catch(() => null))?.stdout?.trim() ?? "";
    }
    return { ...cached, branch };
  }

  // ── list and detail data ────────────────────────────────────────────────

  refreshList(cx) {
    const cfg = this.providerCfg();
    if (!cfg || !this.providerId) return;
    if (this.listState.loading) return;
    this.listState.loading = true;
    cx.notify();
    const providerId = this.providerId;
    cx.spawn(async (cx) => {
      try {
        const repo = await this.readRepo();
        if (repo) this.repo = repo;
        const list = this.demo ? demoListDeployments(providerId, cfg) : await listDeployments(providerId, cfg);
        if (this.providerId !== providerId) return;
        this.deployments = list;
        this.listState = { loaded: true, loading: true, error: "" };
        this.loadedAt = Date.now();
        this.alertFailures(list);
      } catch (e) {
        if (this.providerId === providerId) {
          if (e?.signedOut) {
            this.listState.error = `${PROVIDERS[providerId]?.name ?? "The service"} refused the token. Open Setup to change it.`;
          } else {
            this.listState.error = String(e?.message ?? e);
          }
        }
      }
      this.listState.loading = false;
      cx.notify();
    });
  }

  pollFast(cx) {
    if (window()?.visible === false || this.demo) return;
    if (this.screen === "deployment" && BUSY.has(this.cur?.state)) this.loadDetail(cx);
    else if (this.screen === "list" && this.deployments.some((d) => BUSY.has(d.state))) this.refreshList(cx);
  }

  pollSlow(cx) {
    if (window()?.visible === false || this.demo) return;
    if (this.screen === "list") this.refreshList(cx);
    else if (this.screen === "deployment") this.loadDetail(cx);
  }

  reload(cx) {
    if (this.screen === "wizard") return;
    if (this.screen === "deployment") return this.loadDetail(cx);
    this.refreshList(cx);
  }

  loadDetail(cx) {
    const d = this.cur;
    const cfg = this.providerCfg();
    if (!d || !cfg || !this.providerId) return;
    const providerId = this.providerId;
    this.detailState = { loading: true, error: "" };
    cx.spawn(async (cx) => {
      try {
        const res = this.demo
          ? demoDetail(providerId, cfg, d)
          : await loadDetail(providerId, cfg, d);
        if (this.cur?.id !== d.id || this.providerId !== providerId) return;
        this.cur = { ...d, ...(res.deployment ?? {}) };
        this.detail = { aliases: res.aliases ?? [], error: res.error ?? null, log: res.log ?? [] };
        this.detailState = { loading: false, error: "" };
        this.replaceRow(this.cur);
      } catch (e) {
        if (this.providerId !== providerId) return;
        this.detailState = {
          loading: false,
          error: e?.signedOut
            ? `${PROVIDERS[providerId]?.name ?? "The service"} refused the token. Open Setup to change it.`
            : String(e?.message ?? e),
        };
      }
      cx.notify();
    });
  }

  replaceRow(d) {
    const i = this.deployments.findIndex((x) => x.id === d.id);
    if (i >= 0) this.deployments[i] = { ...this.deployments[i], ...d };
  }

  // ── failure notices ────────────────────────────────────────────────────

  seenKey() {
    const cfg = this.providerCfg();
    return `deploys.seen.${this.providerId}.${cfg?.projectId ?? ""}`;
  }

  alertFailures(list) {
    let prev = null;
    try {
      prev = JSON.parse(localStorage.getItem(this.seenKey()) ?? "null");
    } catch {}
    const next = {};
    for (const d of list) next[d.id] = d.state;
    if (prev && typeof prev === "object") {
      for (const d of list) {
        if (d.state !== "ERROR") continue;
        const was = prev[d.id];
        const changed = was ? was !== "ERROR" && was !== "CANCELED" : (d.created ?? 0) > Date.now() - 10 * 60000;
        if (changed) this.alertFailure(d);
      }
    }
    try {
      localStorage.setItem(this.seenKey(), JSON.stringify(next));
    } catch {}
  }

  alertFailure(d) {
    const p = this.provider();
    const cfg = this.providerCfg();
    const bits = [cfg?.projectName || d.name, short(d), d.branch, d.message].filter(Boolean);
    notify({
      title: `Build failed · ${p?.name ?? "Deploys"}`,
      body: bits.join(" · "),
      level: "error",
      timeout: 10000,
    });
  }

  // ── selecting and opening ──────────────────────────────────────────────

  shownRows() {
    return this.tab === "failed" ? this.deployments.filter((d) => d.state === "ERROR") : this.deployments;
  }

  setTab(tab, cx) {
    this.tab = tab;
    localStorage.setItem("deploys.tab", tab);
    this.at = 0;
    cx.notify();
  }

  openDeployment(d, cx) {
    this.screen = "deployment";
    this.cur = d;
    this.detail = null;
    this.menu = null;
    this.err = "";
    this.flash = "";
    this.detailState = { loading: true, error: "" };
    this.keys.focus();
    this.loadDetail(cx);
    cx.notify();
  }

  back(cx) {
    if (this.screen !== "deployment") return;
    const id = this.cur?.id;
    this.screen = "list";
    this.menu = null;
    this.err = "";
    this.flash = "";
    this.cur = null;
    this.detail = null;
    this.detailState = { loading: false, error: "" };
    const i = this.shownRows().findIndex((x) => x.id === id);
    if (i >= 0) this.at = i;
    cx.notify();
  }

  escape(cx) {
    if (this.menu) {
      this.menu = null;
      return cx.notify();
    }
    if (this.wiz?.error) {
      this.wiz.error = "";
      return cx.notify();
    }
    if (this.screen === "wizard" && this.wiz) return this.wizBack(cx);
    if (this.screen === "deployment") return this.back(cx);
    cx.notify();
  }

  open(url, cx) {
    if (!url) return;
    let u = String(url);
    if (!/^https?:/.test(u)) u = `https://${u}`;
    if (this.demo) return this.say(`Demo: would open ${u}`, cx);
    cx.open_url(u);
  }

  say(text, cx, isErr = false) {
    this.flash = isErr ? "" : text;
    this.err = isErr ? text : "";
    cx.notify();
  }

  selectProvider(id, cx) {
    if (!this.cfg.providers?.[id]) return;
    this.providerId = id;
    this.cfg.active = id;
    void saveConfig(this.cfg);
    this.menu = null;
    this.cur = null;
    this.detail = null;
    this.deployments = [];
    this.listState = { loaded: false, loading: false, error: "" };
    this.at = 0;
    this.err = "";
    this.flash = "";
    this.refreshList(cx);
    cx.notify();
  }

  openProviderMenu(cx) {
    if (this.menu) {
      this.menu = null;
      return cx.notify();
    }
    const items = [];
    for (const id of Object.keys(this.cfg.providers ?? {})) {
      if (!PROVIDERS[id]) continue;
      const pc = this.cfg.providers[id];
      items.push({
        label: PROVIDERS[id].name,
        hint: pc?.projectName ?? "",
        icon: id === this.providerId ? "check" : "server",
        current: id === this.providerId,
        run: (cx) => this.selectProvider(id, cx),
      });
    }
    items.push({ label: "Add or change service…", icon: "gear", run: (cx) => this.openWizard(cx, "service", this.providerId) });
    this.menu = { title: "Service", items };
    cx.notify();
  }

  openProjectChooser(cx) {
    const providerId = this.providerId;
    const cur = this.providerCfg();
    if (!providerId || !cur) return this.openWizard(cx, "service");
    this.screen = "wizard";
    this.menu = null;
    this.err = "";
    this.flash = "";
    this.wiz = {
      step: "project",
      providerId,
      error: "",
      busy: true,
      projects: [],
      accounts: [],
      draft: {
        token: cur.token,
        url: cur.url,
        accountId: cur.accountId,
        accountName: cur.accountName,
      },
    };
    this.fillWizardInputs();
    cx.notify();
    this.fetchWizardProjects(cx);
  }

  redeploy(cx) {
    const p = this.provider();
    const d = this.cur;
    const cfg = this.providerCfg();
    if (!p || p.readOnly || !d || !cfg || this.busy) return;
    const providerId = this.providerId;
    this.busy = `Redeploying ${short(d)}…`;
    this.err = "";
    this.flash = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const made = this.demo ? demoRedeploy(providerId, cfg, d) : await redeploy(providerId, cfg, d);
        this.busy = "";
        this.flash = `Redeploy started for ${short(d)}.`;
        this.refreshList(cx);
        if (made?.id) this.openDeployment({ ...d, ...made }, cx);
        else this.loadDetail(cx);
      } catch (e) {
        this.busy = "";
        this.err = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  // ── setup wizard ───────────────────────────────────────────────────────

  openWizard(cx, step = "service", providerId = null) {
    this.screen = "wizard";
    this.menu = null;
    this.err = "";
    this.flash = "";
    this.wiz = {
      step: step === "token" || step === "project" || step === "account" ? step : "service",
      providerId: providerId ?? null,
      error: "",
      busy: false,
      projects: [],
      accounts: [],
      draft: null,
    };
    this.fillWizardInputs();
    cx.timer.after(80, () => this.focusWizard(cx));
    cx.notify();
  }

  fillWizardInputs() {
    const id = this.wiz?.providerId;
    const cur = (id && this.cfg.providers?.[id]) || {};
    this.tokenInput.set_value(cur.token ?? "");
    this.urlInput.set_value(cur.url ?? "");
    this.accountInput.set_value(cur.accountId ?? "");
  }

  focusWizard(cx) {
    if (this.screen !== "wizard" || !this.wiz || this.wiz.busy) return;
    if (this.wiz.step === "token") this.tokenInput.focus();
    cx.notify();
  }

  wizChooseService(id, cx) {
    this.wiz = {
      step: "token",
      providerId: id,
      error: "",
      busy: false,
      projects: [],
      accounts: [],
      draft: null,
    };
    this.fillWizardInputs();
    cx.timer.after(80, () => this.focusWizard(cx));
    cx.notify();
  }

  wizNext(cx) {
    const w = this.wiz;
    if (!w || w.busy || w.step !== "token") return;
    const providerId = w.providerId;
    const token = this.tokenInput.value().trim();
    const url = this.urlInput.value().trim();
    const accountId = this.accountInput.value().trim();
    if (!token && !this.demo) {
      w.error = "Paste the token first.";
      return cx.notify();
    }
    if (providerId === "coolify" && !this.demo && !/^https?:\/\//.test(url)) {
      w.error = "Coolify needs the server URL (https://…).";
      return cx.notify();
    }
    const draft = { token: token || "demo" };
    if (providerId === "coolify") draft.url = this.demo ? url || DEMO_CONFIG.providers.coolify.url : url.replace(/\/+$/, "");
    if (providerId === "cloudflare") {
      if (accountId || this.demo) {
        draft.accountId = accountId || "acc_demo";
        draft.accountName = "";
      } else {
        w.error = "";
        w.busy = true;
        cx.notify();
        cx.spawn(async (cx) => {
          try {
            const accounts = await cloudflareAccounts(token);
            if (this.wiz !== w) return;
            if (!accounts.length) {
              w.error = "Paste the Account ID too: the token cannot list accounts.";
            } else if (accounts.length > 1) {
              w.accounts = accounts;
              w.draft = { token };
              w.step = "account";
            } else {
              w.draft = { token, accountId: accounts[0].id, accountName: accounts[0].name };
              w.busy = false;
              this.fetchWizardProjects(cx);
              return;
            }
          } catch (e) {
            if (this.wiz === w) {
              const msg = String(e?.message ?? e);
              w.error = e?.signedOut ? msg : `${msg} Paste the Account ID too if you know it.`;
            }
          }
          w.busy = false;
          cx.notify();
        });
        return;
      }
    }
    w.draft = draft;
    this.fetchWizardProjects(cx);
  }

  fetchWizardProjects(cx) {
    const w = this.wiz;
    if (!w) return;
    const providerId = w.providerId;
    const draft = w.draft ?? {};
    w.busy = true;
    w.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const projects = this.demo ? demoProjects(providerId) : await listProjects(providerId, draft);
        if (this.wiz !== w) return;
        if (!projects.length) {
          w.projects = [];
          w.step = "token";
          w.error = "No projects were found for this token.";
          this.fillWizardInputs();
        } else {
          w.projects = projects;
          w.step = "project";
          w.error = "";
        }
      } catch (e) {
        if (this.wiz !== w) return;
        w.step = "token";
        w.error = String(e?.message ?? e);
        this.fillWizardInputs();
      }
      w.busy = false;
      cx.notify();
      if (w.step === "token") cx.timer.after(80, () => this.focusWizard(cx));
    });
  }

  wizChooseAccount(acc, cx) {
    const w = this.wiz;
    if (!w || w.busy) return;
    w.draft = { ...(w.draft ?? {}), accountId: acc.id, accountName: acc.name };
    this.fetchWizardProjects(cx);
  }

  wizChooseProject(p, cx) {
    const w = this.wiz;
    if (!w) return;
    const providerId = w.providerId;
    const d = w.draft ?? {};
    const entry = {
      token: d.token,
      projectId: p.id,
      projectName: p.name,
      projectUrl: p.projectUrl ?? "",
      branch: p.branch ?? "",
    };
    if (providerId === "vercel") entry.teamId = p.teamId ?? null;
    if (providerId === "render") {
      entry.ownerId = p.ownerId ?? "";
      entry.dashboardUrl = p.dashboardUrl ?? "";
    }
    if (providerId === "coolify") entry.url = d.url ?? this.cfg.providers?.coolify?.url ?? "";
    if (providerId === "cloudflare") {
      entry.accountId = d.accountId ?? this.cfg.providers?.cloudflare?.accountId ?? "";
      entry.accountName = d.accountName ?? "";
      entry.projectId = p.name;
      entry.projectName = p.name;
    }
    this.cfg.providers[providerId] = entry;
    this.cfg.active = providerId;
    void saveConfig(this.cfg);
    this.wiz = null;
    this.providerId = providerId;
    this.screen = "list";
    this.deployments = [];
    this.listState = { loaded: false, loading: false, error: "" };
    this.at = 0;
    this.cur = null;
    this.detail = null;
    this.menu = null;
    this.err = "";
    this.flash = `Watching ${PROVIDERS[providerId].name} · ${p.name}`;
    this.refreshList(cx);
    cx.notify();
  }

  wizBack(cx) {
    const w = this.wiz;
    if (!w) return;
    if (w.step === "token") {
      w.step = "service";
      w.error = "";
    } else if (w.step === "account" || w.step === "project") {
      w.step = "token";
      w.error = "";
      this.fillWizardInputs();
      cx.timer.after(80, () => this.focusWizard(cx));
    } else if (w.step === "service") {
      if (Object.keys(this.cfg.providers ?? {}).length) {
        this.wiz = null;
        this.screen = "list";
        this.applyConfig(cx);
        return;
      }
    }
    cx.notify();
  }

  toggleDemo(cx) {
    cx.spawn(async (cx) => {
      this.demo = !this.demo;
      resetDemo();
      this.cfg = this.demo ? JSON.parse(JSON.stringify(DEMO_CONFIG)) : await readConfig();
      this.menu = null;
      this.wiz = null;
      this.cur = null;
      this.detail = null;
      this.err = "";
      this.flash = this.demo ? "Demo · made-up data" : "";
      this.applyConfig(cx);
      cx.notify();
    });
  }

  // ── keys ───────────────────────────────────────────────────────────────

  onKey(e, cx) {
    const k = e.keystroke;
    if (k === "escape") {
      this.escape(cx);
      cx.stop_propagation();
      return;
    }
    if (this.screen === "list") {
      const n = this.shown?.length ?? 0;
      if (k === "down" && n) {
        this.at = Math.min(n - 1, this.at + 1);
        cx.notify();
      } else if (k === "up" && n) {
        this.at = Math.max(0, this.at - 1);
        cx.notify();
      } else if (k === "enter" && n) {
        const d = this.shown[this.at];
        if (d) this.openDeployment(d, cx);
      } else if (k === "r" || k === "cmd-r") {
        this.reload(cx);
      } else if (k === "left" || k === "right") {
        this.setTab(this.tab === "all" ? "failed" : "all", cx);
      } else {
        return;
      }
      cx.stop_propagation();
    } else if (this.screen === "deployment") {
      if (k === "left" || k === "backspace") {
        this.back(cx);
      } else if (k === "o") {
        if (this.cur?.url) this.open(this.cur.url, cx);
      } else if (k === "i") {
        if (this.cur?.inspectorUrl) this.open(this.cur.inspectorUrl, cx);
      } else if (k === "r" || k === "cmd-r") {
        if (this.provider()?.readOnly) this.reload(cx);
        else this.redeploy(cx);
      } else {
        return;
      }
      cx.stop_propagation();
    }
  }

  // ── drawing ────────────────────────────────────────────────────────────

  stateDot(o, d, size = 8) {
    const color = stateColor(o, d.state);
    return BUSY.has(d.state) && d.state !== "QUEUED"
      ? icon("work", color, size + 4).spin(1100)
      : div().flex_none().w(size).h(size).rounded_full().bg(color);
  }

  topBar(t, o) {
    const loading = this.busy || this.listState.loading || this.detailState.loading || this.wiz?.busy;
    return h_flex()
      .flex_none()
      .gap(4)
      .items_center()
      .child(div().text_size(11).font_semibold().text_color(o.dim).child("DEPLOYS"))
      .child(div().flex_1())
      .when(Boolean(loading), (el) => el.child(icon("work", o.accent, 11).spin(1100)))
      .when(this.screen !== "wizard" && Boolean(this.providerId), (el) =>
        el
          .child(this.iconButton(o, "deploys-refresh", "refresh", "Refresh", (cx) => this.reload(cx)))
          .child(this.iconButton(o, "deploys-setup", "gear", "Setup", (cx) => this.openWizard(cx, "service", this.providerId))),
      );
  }

  iconButton(o, id, iconName, label, click) {
    return h_flex()
      .id(id)
      .flex_none()
      .size(24)
      .items_center()
      .justify_center()
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(o.raised))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.keys.focus();
        click(cx);
      })
      .child(icon(iconName, o.muted, 13));
  }

  btn(o, id, label, click, { primary = false, iconName = null } = {}) {
    return h_flex()
      .id(id)
      .flex_none()
      .h(27)
      .px(10)
      .gap(5)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(primary, (el) => el.bg(o.accent).hover((s) => s.opacity(0.85)))
      .when(!primary, (el) => el.border_1().border_color(o.line).bg(o.surface).hover((s) => s.bg(o.raised)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        click(cx);
      })
      .when(Boolean(iconName), (el) => el.child(icon(iconName, primary ? o.surface : o.muted, 11)))
      .child(
        div()
          .text_size(11.5)
          .font_semibold()
          .text_color(primary ? o.surface : o.muted)
          .child(label),
      );
  }

  inputBox(o, id, state) {
    return h_flex()
      .id(id)
      .h(32)
      .flex_none()
      .px(10)
      .gap(8)
      .items_center()
      .rounded(8)
      .border_1()
      .border_color(o.line)
      .bg(o.sunk)
      .child(Input.new(state).flex_1().h_full().text_size(12.5).text_color(o.fg));
  }

  repoBlock(o) {
    const name = this.repo.name || "No Git repo in this space";
    const branch = this.repo.branch || "";
    return v_flex()
      .flex_none()
      .gap(2)
      .px(2)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(icon("project", o.dim, 12))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12.5)
              .font_medium()
              .text_color(this.repo.name ? o.fg : o.dim)
              .child(name),
          ),
      )
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .pl(18)
          .child(icon("branch", o.dim, 12))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .font_family(MONO)
              .text_size(11.5)
              .text_color(branch ? o.muted : o.dim)
              .child(branch || "no branch"),
          ),
      );
  }

  chipsRow(t, o) {
    const p = this.provider();
    const cfg = this.providerCfg() ?? {};
    return h_flex()
      .flex_none()
      .gap(6)
      .items_center()
      .flex_wrap()
      .when(Boolean(p), (el) =>
        el
          .child(
            chip(o, "prov-chip", [icon("server", o.muted, 11), p.name], {
              click: (cx) => this.openProviderMenu(cx),
            }),
          )
          .when(Boolean(cfg.projectName), (el2) =>
            el2
              .child(
                chip(o, "proj-chip", [icon("project", o.dim, 11), cfg.projectName], {
                  click: (cx) => this.openProjectChooser(cx),
                }),
              )
              .when(Boolean(p?.readOnly), (el3) =>
                el3.child(div().text_size(10.5).text_color(o.dim).child("read-only")),
              ),
          ),
      );
  }

  tabChip(o, id, label, n) {
    const on = this.tab === id;
    return h_flex()
      .id(`deploys-tab-${id}`)
      .flex_none()
      .h(24)
      .px(8)
      .gap(5)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(on, (el) => el.bg(o.raised))
      .when(!on, (el) => el.hover((s) => s.bg(o.hover ?? o.raised)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.setTab(id, cx);
      })
      .child(
        div()
          .text_size(11.5)
          .when(on, (el) => el.font_semibold())
          .text_color(on ? o.fg : o.muted)
          .child(label),
      )
      .child(div().font_family(MONO).text_size(10.5).text_color(o.dim).child(String(n)));
  }

  tabsRow(o) {
    const failed = this.deployments.filter((d) => d.state === "ERROR").length;
    return h_flex()
      .flex_none()
      .gap(4)
      .items_center()
      .child(this.tabChip(o, "all", "All", this.deployments.length))
      .child(this.tabChip(o, "failed", "Failed", failed));
  }

  depCard(o, d, on, index) {
    const color = stateColor(o, d.state);
    return h_flex()
      .id(`dep-${d.id}`)
      .flex_none()
      .gap(6)
      .items_start()
      .px(7)
      .py(6)
      .rounded(7)
      .cursor_pointer()
      .when(on, (el) => el.bg(o.raised))
      .when(!on, (el) => el.hover((s) => s.bg(o.raised)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.at = index;
        this.keys.focus();
        this.openDeployment(d, cx);
      })
      .child(div().flex_none().w(12).h(18).flex().items_center().justify_center().child(this.stateDot(o, d, 8)))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(3)
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .when(on, (el) => el.font_medium())
                  .text_color(d.state === "CANCELED" || d.state === "DELETED" ? o.dim : o.fg)
                  .child(d.message || host(d.url) || short(d)),
              )
              .when(Boolean(d.pr), (el) =>
                el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(o.dim).child(`#${d.pr}`)),
              ),
          )
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(
                div()
                  .flex_none()
                  .text_size(10.5)
                  .font_medium()
                  .text_color(color)
                  .child(STATE_WORDS[d.state] ?? d.state),
              )
              .when(Boolean(d.target), (el) =>
                el.child(
                  div()
                    .flex_none()
                    .text_size(10.5)
                    .text_color(d.target === "production" ? o.accent : o.dim)
                    .child(d.target === "production" ? "prod" : "preview"),
                ),
              )
              .when(Boolean(d.branch), (el) =>
                el.child(
                  h_flex()
                    .flex_none()
                    .gap(3)
                    .items_center()
                    .child(icon("branch", o.dim, 9))
                    .child(
                      div()
                        .font_family(MONO)
                        .text_size(10.5)
                        .text_color(o.dim)
                        .child(String(d.branch).slice(0, 22)),
                    ),
                ),
              )
              .child(div().flex_1())
              .when(Boolean(ago(d.created)), (el) =>
                el.child(div().flex_none().text_size(10.5).text_color(o.dim).child(ago(d.created))),
              ),
          ),
      )
      .when(Boolean(built(d)), (el) =>
        el.child(
          div()
            .flex_none()
            .pt(1)
            .font_family(MONO)
            .text_size(10.5)
            .text_color(d.state === "ERROR" ? o.fix : o.dim)
            .child(built(d)),
        ),
      );
  }

  listView(o) {
    const rows = this.shown ?? [];
    const intro = [];
    if (this.listState.loading && !this.listState.loaded) {
      intro.push(div().px(4).py(8).text_size(11.5).text_color(o.dim).child("Loading deployments…"));
    } else if (!rows.length && !this.listState.error) {
      intro.push(
        div()
          .px(4)
          .py(8)
          .text_size(11.5)
          .text_color(o.dim)
          .child(this.tab === "failed" ? "No failed deployments." : "No deployments yet."),
      );
    }
    return v_flex()
      .id("deploys-list")
      .flex_1()
      .min_h(0)
      .gap(1)
      .overflow_y_scrollbar()
      .children(intro)
      .children(rows.map((d, i) => this.depCard(o, d, i === this.at, i)));
  }

  field(o, label, kids) {
    return h_flex()
      .gap(8)
      .items_start()
      .min_h(22)
      .child(div().flex_none().w(52).pt(2).text_size(11).text_color(o.dim).child(label))
      .child(h_flex().flex_1().min_w(0).gap(6).flex_wrap().items_center().children([kids].flat().filter(Boolean)));
  }

  backButton(o, label, click = (cx) => this.back(cx)) {
    return h_flex()
      .id("deploys-back")
      .flex_none()
      .h(24)
      .px(6)
      .gap(3)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(o.raised))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.keys.focus();
        click(cx);
      })
      .child(icon("back", o.muted, 13))
      .child(div().text_size(11.5).text_color(o.muted).child(label));
  }

  detailView(t, o) {
    const d = this.cur;
    if (!d) return div();
    const p = this.provider();
    const cfg = this.providerCfg() ?? {};
    const x = this.detail ?? { aliases: [], error: null, log: [] };
    const color = stateColor(o, d.state);
    const logText = x.log?.length ? ["```", ...x.log, "```"].join("\n") : null;
    const sourceKids = [
      d.branch ? chip(o, "branch", [icon("branch", o.dim, 11), String(d.branch)], { mono: true }) : null,
      d.sha
        ? chip(o, "sha", [String(d.sha).slice(0, 7)], {
            mono: true,
            click: d.repo ? (cx) => this.open(`https://github.com/${d.repo}/commit/${d.sha}`, cx) : null,
          })
        : null,
      d.pr
        ? chip(o, "pr", [icon("pr", o.accent, 11), `#${d.pr}`], {
            color: o.accent,
            click: d.repo ? (cx) => this.open(`https://github.com/${d.repo}/pull/${d.pr}`, cx) : null,
          })
        : null,
    ].filter(Boolean);
    const builtKids = [
      div().text_color(o.fg).child(built(d) || "–"),
      div().text_color(o.dim).child("·"),
      div().text_color(o.muted).child(`created ${ago(d.created) || "just now"}`),
    ];
    if (d.author) builtKids.push(div().text_color(o.dim).child("·"), div().text_color(o.muted).child(`by ${d.author}`));
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(8)
      .child(
        h_flex()
          .flex_none()
          .gap(6)
          .items_center()
          .child(this.backButton(o, this.tab === "failed" ? "Failed" : "Deployments"))
          .child(chip(o, "state", [this.stateDot(o, d, 6), STATE_WORDS[d.state] ?? d.state], { color }))
          .when(Boolean(d.target), (el) =>
            el.child(
              chip(o, "target", [d.target === "production" ? "Production" : "Preview"], {
                color: d.target === "production" ? o.accent : null,
              }),
            ),
          )
          .child(div().flex_1())
          .child(div().font_family(MONO).text_size(11).text_color(o.dim).child(short(d))),
      )
      .child(
        div()
          .flex_none()
          .text_size(14.5)
          .font_semibold()
          .text_color(o.fg)
          .line_height(1.3)
          .child(d.message || host(d.url) || short(d)),
      )
      .child(
        div()
          .flex_none()
          .text_size(11)
          .text_color(o.dim)
          .child(`${p?.name ?? ""} · ${cfg.projectName || d.name || ""}`),
      )
      .child(
        this.field(
          o,
          "URL",
          d.url
            ? chip(o, "url", [host(d.url)], { mono: true, click: (cx) => this.open(d.url, cx) })
            : div().text_color(o.dim).child("–"),
        ),
      )
      .when((x.aliases ?? []).length > 0, (el) =>
        el.child(
          this.field(
            o,
            "Aliases",
            x.aliases
              .slice(0, 4)
              .map((a, i) => chip(o, `al-${i}`, [host(a)], { mono: true, click: (cx) => this.open(a, cx) })),
          ),
        ),
      )
      .when(sourceKids.length > 0, (el) => el.child(this.field(o, "Source", sourceKids)))
      .child(this.field(o, "Built", builtKids))
      .when(Boolean(x.error), (el) =>
        el.child(this.field(o, "Error", div().flex_1().min_w(0).text_size(11.5).text_color(o.fix).child(x.error))),
      )
      .when(!p?.readOnly, (el) =>
        el.child(
          h_flex()
            .flex_none()
            .gap(8)
            .items_center()
            .child(
              this.btn(o, "deploys-redeploy", this.busy ? this.busy : "Redeploy", (cx) => this.redeploy(cx), {
                primary: true,
                iconName: "play",
              }),
            )
            .when(Boolean(d.inspectorUrl), (el2) =>
              el2.child(this.btn(o, "deploys-dashboard", "Dashboard", (cx) => this.open(d.inspectorUrl, cx))),
            ),
        ),
      )
      .when(Boolean(p?.readOnly), (el) =>
        el.child(
          h_flex()
            .flex_none()
            .gap(8)
            .items_center()
            .child(chip(o, "ro", ["Read-only"], { color: o.dim }))
            .when(Boolean(d.inspectorUrl), (el2) =>
              el2.child(this.btn(o, "deploys-dashboard", "Dashboard", (cx) => this.open(d.inspectorUrl, cx))),
            ),
        ),
      )
      .child(div().flex_none().h(1).bg(o.line))
      .child(
        h_flex()
          .flex_none()
          .gap(6)
          .items_center()
          .child(
            div()
              .text_size(10.5)
              .font_semibold()
              .text_color(o.dim)
              .child(BUSY.has(d.state) ? "BUILD LOG · LIVE" : "BUILD LOG · LAST LINES"),
          ),
      )
      .child(
        v_flex()
          .id("deploys-log")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .child(
            logText
              ? TextView.markdown(`md-${d.id}-${x.log.length}`, logText)
                  .selectable(true)
                  .text_size(11.5)
                  .text_color(o.muted)
                  .on_link_click((url, cx) => this.open(url, cx))
              : div()
                  .text_size(11.5)
                  .text_color(this.detailState.error ? o.fix : o.dim)
                  .child(this.detailState.error || (this.detailState.loading ? "Loading…" : "No build output.")),
          ),
      );
  }

  menuView(t, o) {
    const m = this.menu;
    return v_flex()
      .flex_none()
      .gap(2)
      .p(6)
      .rounded(9)
      .border_1()
      .border_color(o.line)
      .bg(o.raised)
      .child(div().px(6).pb(3).text_size(10.5).font_semibold().text_color(o.dim).child(m.title))
      .children(
        m.items.map((it, i) =>
          h_flex()
            .id(`deploys-menu-${i}`)
            .h(28)
            .px(6)
            .gap(8)
            .items_center()
            .rounded(6)
            .cursor_pointer()
            .when(it.current, (el) => el.bg(tint(o.accent, 0.15)))
            .when(!it.current, (el) => el.hover((s) => s.bg(o.sunk)))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.menu = null;
              it.run(cx);
              cx.notify();
            })
            .when(Boolean(it.icon), (el) => el.child(icon(it.icon, it.current ? o.accent : o.muted, 12)))
            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(o.fg).child(it.label))
            .when(Boolean(it.hint), (el) =>
              el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(o.dim).child(String(it.hint))),
            ),
        ),
      );
  }

  wizardView(t, o) {
    const w = this.wiz;
    if (!w) return div();
    const step = w.step;
    const providerId = w.providerId;
    const p = providerId ? PROVIDERS[providerId] : null;
    const rows = [];
    let body;
    if (step === "service") {
      body = v_flex()
        .gap(8)
        .child(div().text_size(13).font_semibold().text_color(o.fg).child("Set up Deploys"))
        .child(
          div()
            .text_size(11.5)
            .text_color(o.muted)
            .line_height(1.4)
            .child("Pick a service to watch deployments. You can add another one later."),
        )
        .children(
          PROVIDER_ORDER.map((id) => {
            const saved = this.cfg.providers?.[id];
            return h_flex()
              .id(`deploys-svc-${id}`)
              .flex_none()
              .gap(9)
              .items_center()
              .px(9)
              .py(8)
              .rounded(8)
              .border_1()
              .border_color(o.line)
              .bg(o.surface)
              .cursor_pointer()
              .hover((s) => s.bg(o.raised))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.wizChooseService(id, cx);
              })
              .child(icon("server", o.accent, 14))
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .gap(1)
                  .child(div().text_size(12.5).font_medium().text_color(o.fg).child(PROVIDERS[id].name))
                  .child(
                    div()
                      .text_size(11)
                      .text_color(o.muted)
                      .child(saved ? `${saved.projectName} · saved` : PROVIDERS[id].hint),
                  ),
              )
              .child(icon("play", o.dim, 11));
          }),
        );
    } else if (step === "token") {
      body = v_flex()
        .gap(8)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(this.backButton(o, "Services", (cx) => this.wizBack(cx)))
            .child(div().text_size(13).font_semibold().text_color(o.fg).child(p?.name ?? "Setup")),
        )
        .child(
          div()
            .text_size(11.5)
            .text_color(o.muted)
            .line_height(1.4)
            .child(
              providerId === "coolify"
                ? "Paste a Coolify API token and the server URL (for example https://coolify.example.com)."
                : providerId === "cloudflare"
                  ? "Paste a Cloudflare API token with Pages read (and edit to retry). Add the Account ID if the token cannot list accounts."
                  : `Paste an API token for ${p?.name ?? "this service"}.`,
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(div().flex_none().w(52).text_size(11).text_color(o.dim).child("Token"))
            .child(this.inputBox(o, "deploys-token", this.tokenInput).flex_1()),
        )
        .when(providerId === "coolify", (el) =>
          el.child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().flex_none().w(52).text_size(11).text_color(o.dim).child("URL"))
              .child(this.inputBox(o, "deploys-url", this.urlInput).flex_1()),
          ),
        )
        .when(providerId === "cloudflare", (el) =>
          el.child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().flex_none().w(52).text_size(11).text_color(o.dim).child("Account"))
              .child(this.inputBox(o, "deploys-account", this.accountInput).flex_1()),
          ),
        )
        .when(Boolean(w.error), (el) => el.child(div().text_size(11.5).text_color(o.fix).child(w.error)))
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(this.btn(o, "deploys-continue", w.busy ? "Checking…" : "Continue", (cx) => this.wizNext(cx), { primary: true })),
        );
    } else if (step === "account") {
      body = v_flex()
        .gap(8)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(this.backButton(o, "Token", (cx) => this.wizBack(cx)))
            .child(div().text_size(13).font_semibold().text_color(o.fg).child("Cloudflare account")),
        )
        .child(div().text_size(11.5).text_color(o.muted).child("Choose the account with your Pages projects."))
        .child(
          v_flex()
            .id("deploys-accounts")
            .flex_1()
            .min_h(0)
            .gap(3)
            .overflow_y_scrollbar()
            .children(
              (w.accounts ?? []).map((a, i) =>
                h_flex()
                  .id(`deploys-acc-${i}`)
                  .flex_none()
                  .gap(8)
                  .items_center()
                  .px(8)
                  .py(7)
                  .rounded(7)
                  .cursor_pointer()
                  .hover((s) => s.bg(o.raised))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    this.wizChooseAccount(a, cx);
                  })
                  .child(icon("server", o.dim, 12))
                  .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(o.fg).child(a.name))
                  .child(div().font_family(MONO).text_size(10.5).text_color(o.dim).child(a.id)),
              ),
            ),
        )
        .when(Boolean(w.error), (el) => el.child(div().text_size(11.5).text_color(o.fix).child(w.error)));
    } else {
      body = v_flex()
        .gap(8)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(this.backButton(o, "Token", (cx) => this.wizBack(cx)))
            .child(div().text_size(13).font_semibold().text_color(o.fg).child(p?.name ?? "Setup")),
        )
        .child(div().text_size(11.5).text_color(o.muted).child("Choose the project to watch."))
        .child(
          v_flex()
            .id("deploys-projects")
            .flex_1()
            .min_h(0)
            .gap(3)
            .overflow_y_scrollbar()
            .children(
              (w.projects ?? []).map((pr, i) =>
                h_flex()
                  .id(`deploys-proj-${i}`)
                  .flex_none()
                  .gap(8)
                  .items_center()
                  .px(8)
                  .py(7)
                  .rounded(7)
                  .cursor_pointer()
                  .hover((s) => s.bg(o.raised))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    this.wizChooseProject(pr, cx);
                  })
                  .child(icon("project", o.dim, 12))
                  .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(o.fg).child(pr.name))
                  .when(Boolean(pr.hint), (el) =>
                    el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(o.dim).child(String(pr.hint))),
                  ),
              ),
            ),
        )
        .when(Boolean(w.error), (el) => el.child(div().text_size(11.5).text_color(o.fix).child(w.error)));
    }
    return v_flex()
      .flex_1()
      .min_h(0)
      .gap(8)
      .child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .child(div().text_size(11).font_semibold().text_color(o.dim).child("DEPLOYS"))
          .child(div().flex_1())
          .when(Boolean(w.busy), (el) => el.child(icon("work", o.accent, 11).spin(1100)))
          .when(this.demo, (el) => el.child(div().text_size(10.5).text_color(o.dim).child("Demo"))),
      )
      .child(body);
  }

  noteView(o) {
    const err =
      this.err ||
      (this.screen === "list"
        ? this.listState.error
        : this.screen === "deployment"
          ? this.detailState.error || ""
          : "");
    const text = this.busy || err || this.flash;
    if (!text) return null;
    const color = this.busy ? o.accent : err ? o.fix : o.muted;
    return h_flex()
      .flex_none()
      .gap(6)
      .items_center()
      .px(2)
      .when(Boolean(this.busy), (el) => el.child(icon("work", o.accent, 10).spin(1100)))
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(color).child(String(text)));
  }

  render() {
    const t = theme();
    const o = tones(t);
    const bare = Boolean(props()?.bare);
    if (this.screen === "list") {
      this.shown = this.shownRows();
      this.at = Math.max(0, Math.min(this.at, Math.max(0, this.shown.length - 1)));
    }
    const note = this.screen === "list" || this.screen === "deployment" ? this.noteView(o) : null;
    return v_flex()
      .id("deploys")
      .size_full()
      .min_h(0)
      .track_focus(this.keys)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) > 10) {
          this.width = size.width;
          cx.notify();
        }
      })
      .when(!bare, (el) => el.bg(t.background).border_1().border_color(t.border).rounded(10))
      .p(10)
      .gap(8)
      .text_size(13)
      .text_color(t.foreground)
      .when(this.screen === "loading", (el) =>
        el
          .child(h_flex().flex_none().child(div().text_size(11).font_semibold().text_color(o.dim).child("DEPLOYS")))
          .child(div().text_size(11.5).text_color(o.dim).child("Loading…")),
      )
      .when(this.screen === "wizard", (el) => el.child(this.wizardView(t, o)))
      .when(this.screen === "list" || this.screen === "deployment", (el) =>
        el
          .child(this.topBar(t, o))
          .when(this.screen === "list", (el2) =>
            el2
              .child(this.repoBlock(o))
              .child(this.chipsRow(t, o))
              .when(Boolean(this.menu), (el3) => el3.child(this.menuView(t, o)))
              .child(this.tabsRow(o))
              .child(this.listView(o)),
          )
          .when(this.screen === "deployment", (el2) => el2.child(this.detailView(t, o)))
          .when(Boolean(note), (el2) => el2.child(note)),
      );
  }
}

// A deployment's short name: its id without the prefix, as dashboards show it.
function short(d) {
  if (d?.shortId) return String(d.shortId);
  return String(d?.id ?? "")
    .replace(/^(dpl_|dep-)/, "")
    .slice(0, 9);
}

// How long it built: so far while it builds.
function built(d) {
  if (!d?.buildingAt) return "";
  const end = d.ready && !BUSY.has(d.state) ? d.ready : BUSY.has(d.state) ? Date.now() : null;
  if (!end) return "";
  return duration(end - d.buildingAt).replace("<1m", `${Math.max(1, Math.round((end - d.buildingAt) / 1000))}s`);
}

function host(url) {
  return String(url ?? "")
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

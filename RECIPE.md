# Deploys

A Herdr app mod: a right panel on the same side as Files and Changes, shown
and hidden from the tab bar the same way, with the shown space's repo and
branch and the deployments of one configured service — Vercel (read-only),
Render, Coolify or Cloudflare Pages. A row opens the deployment's state,
source and build log; Render, Coolify and Cloudflare Pages can redeploy; a
failed build posts a notice. It is a Herdr app mod (gpui-kit), not a TUI
plugin.

![Deploys](preview.png)

## What you see

The mod is a panel block, not a docked column (`mod.json`: `place: "none"`,
`title: "Deploys"`). In the personal layout it sits next to `files` and
`changes` as a child of the `panel-body` stack with `props: { "bare": true }`;
a personal clone of the tab bar (`sheet-tabs-deploys`) draws a "Deploys"
button next to Files and Changes and toggles the `panel` column and stack
child the same way. Outside a layout (no `bare`) it draws its own card:
`theme().background`, a 1px `border`, 10px radius; in the right panel
(`bare`) it draws no card or background and fills the panel column. In both
cases padding is 10px and gaps are 8px; text is `theme().foreground` at 13px
for the base and 10.5–12.5px for details. Colour marks state only: ready
green (`ansi2`), building yellow (`working`/`ansi3`), failed red (`ansi1`),
queued/canceled `dim`.

**Top bar**: "DEPLOYS" in 11px semibold `dim`; a spinning work icon while
loading; two 24px icon buttons (refresh, gear for Setup).

**Repo block**: project icon and the git top-level folder name in 12.5px
medium, then on a second line with a branch icon the branch in 11.5px mono
`muted`. Without a repo: "No Git repo in this space" and "no branch".

**Chips row**: the active service chip (`server` icon + name, click opens a
menu of configured services plus "Add or change service…") and the project
chip (`project` icon + name, click opens the setup token screen for the active
service, prefilled, to pick another project); Vercel adds a small "read-only"
label.

**Tabs**: "All" and "Failed" chips with counts; the active one has a `raised`
background.

**Deployment rows** (scrolling `v_virtual`-free column, 20 max): a 12px state
slot (an 8px dot, or a spinning `work` icon while building/starting), the first
line of the commit message (13px, `dim` when canceled) with an optional `#PR`,
then a second line: state word (10.5px medium, state colour), target "prod" in
`accent` or "preview" in `dim`, branch mono 10.5px, and how long ago; the
build time sits at the right. The selected row has a `raised` background,
others on hover. Each row is a click target that opens the deployment.

**Deployment screen**: back button ("Deployments" or "Failed"), state chip
(dot + word), target chip, short id at the right; the commit message at
14.5px semibold; "⟨service⟩ · ⟨project⟩" in `dim`; then 52px-label fields:
URL chip, Aliases chips (up to 4), Source chips (branch, short SHA, PR),
Built (build time · created · author), Error in red. Render, Coolify and
Cloudflare Pages show a primary **Redeploy** button (accent, `play` icon) and
a Dashboard button when `inspectorUrl` exists; Vercel shows a "Read-only" chip
and Dashboard. A 1px line, the heading "BUILD LOG · LIVE" (while building)
or "BUILD LOG · LAST LINES", then the log as selectable markdown code (last
80 lines, ANSI stripped) in a scrolling area; empty: "No build output.".

**Setup wizard**:
- *service*: "Set up Deploys", a paragraph, four card rows (Vercel, Render,
  Coolify, Cloudflare Pages) with icon, name, hint (or "⟨project⟩ · saved").
- *token*: back "Services", the service name, a paragraph, a 52px-label field
  with a styled Input (masked token), extra URL field for Coolify, extra
  Account ID field for Cloudflare, error line, primary **Continue**.
- *account* (Cloudflare, more than one account): scrolled list of account
  names with mono ids.
- *project*: scrolled list of project names with a mono hint (repo slug or
  domain); clicking one saves the service and returns to the list.

**Note line**: busy (accent, spinner), error (red) or confirmation (muted).

## How it behaves

- **Service selection**: clicking a service chip toggles a small menu
  (`raised` card, title "Service") listing configured services (accent check
  icon for the active one) and "Add or change service…". Selecting one sets
  `cfg.active`, saves and reloads.
- **Wizard**: choosing a service fills the inputs from any saved config for
  that provider. Continue validates the token (non-empty; Coolify URL must
  start with `http`), lists projects for the provider, and goes to the project
  step. For Cloudflare without an Account ID it first calls `GET /accounts`;
  one account is used directly, several show the account step, none/error asks
  for the Account ID. A saved project stores: `token`, `projectId`,
  `projectName`, `projectUrl`, `branch`, plus `teamId` (Vercel), `ownerId`
  and `dashboardUrl` (Render), `url` (Coolify), `accountId`/`accountName`
  (Cloudflare). Config is written to `${appHome()}/deploys-config.json` and
  `chmod 600`.
- **Repo and branch**: the active space's first pane cwd, else its folder;
  `git rev-parse --show-toplevel` gives the repo name (cached per folder);
  the branch is the space's live `branch`, else `git branch --show-current`.
- **Loading**: list loads on show, after setup/provider/project changes, on
  redeploy, and on timers (5s while something in the list builds or the open
  deployment builds; 30s otherwise); skipped while `window().visible` is
  false. Detail loads on row click, when the deployment changes and on reload.
- **Redeploy**: only when `PROVIDERS[id].readOnly` is false; shows
  "Redeploying ⟨short⟩…", calls the provider's redeploy, sets the note
  "Redeploy started for ⟨short⟩.", reloads the list, and opens the returned
  deployment when the service returned one (else reloads the detail).
- **Failure notices**: on each list load after the first (a previous state map
  in `localStorage` under `deploys.seen.<provider>.<projectId>`), any
  deployment whose state becomes `ERROR` from another state, or a newly listed
  failed one created in the last 10 minutes, calls
  `notify({ title: "Build failed · ⟨service⟩", body: "⟨project⟩ · ⟨short⟩ · ⟨branch⟩ · ⟨message⟩", level: "error", timeout: 10000 })`.
  The state map is saved afterwards.
- **Keys**: the root tracks `this.keys` and handles `on_key_down`: Esc
  (menu → wizard back → deployment back), list ↑/↓/Enter/←/→/r, deployment
  ←/Backspace (back), o (site), i (dashboard), r (reload on Vercel,
  redeploy elsewhere). `keys.json` adds `cmd-shift-e` →
  `deploys.reload` globally and `escape` → `deploys.escape` under
  `mod:deploys`; `nextCommand()` also accepts `reload`, `setup` and `demo`.
- **Demo**: `deploys.demo` sets `this.demo`, swaps the config for
  `DEMO_CONFIG` (four services), and all provider calls go to `demo.js`
  instead of the network; toggling again reloads the real config.
- **States**: common `READY`, `BUILDING`, `QUEUED`, `ERROR`, `CANCELED`
  (`INITIALIZING`/`DELETED` kept for Vercel words). Map per service:
  - Vercel: API states directly (`ERROR`/`READY`/`BUILDING`/`QUEUED`/
    `CANCELED`, `INITIALIZING`, `DELETED`).
  - Render: `live`→READY; `build_in_progress`/`update_in_progress`/
    `pre_deploy_in_progress`→BUILDING; `build_failed`/`update_failed`/
    `pre_deploy_failed`→ERROR; `created`/`queued`→QUEUED; `canceled`/
    `deactivated`→CANCELED.
  - Coolify: `finished`→READY; `in_progress`→BUILDING; `failed`→ERROR;
    `queued`→QUEUED; `cancelled-by-user`/`skipped`→CANCELED.
  - Cloudflare Pages: `latest_stage`: success + name `deploy`→READY; active
    or success on another stage→BUILDING; failure→ERROR; canceled→CANCELED;
    idle→QUEUED; `is_skipped`→CANCELED.

## Built from

- `mods/deploys/mod.json`: `{ "place": "none", "title": "Deploys" }`.
- Personal layout block (not shipped in this repo): in the user's
  `layouts/main-files.json` the `panel-body` stack has
  `{ "id": "deploys", "type": "block", "content": { "mod": "deploys", "props": { "bare": true } } }`
  after `files` and `changes`, and the `tabs` block points `content.mod` at
  `sheet-tabs-deploys`, a `mod.clone` of the shipped `sheet-tabs` that adds
  `deploys` to `enabled` when the layout has the block, counts its width in
  `panelWidths`/`iconWidths`, and draws
  `panelButton("deploys", "Deploys", "mods/deploys/icons/server.svg")` next to
  Files and Changes.
- `mods/deploys/main.js`: one `View` (`Deploys`) with screens `loading`,
  `list`, `deployment`, `wizard` (steps `service`, `token`, `account`,
  `project`). Inputs: one masked token `InputState`, a URL one and an Account
  ID one. Uses `herdr`: `spaces`, `panes`, `focused`, `exec`, `theme`,
  `appHome`, `window`, `notify`, `nextCommand`, `checking`; `node:fs/promises`
  for the config; `gpui-kit`/`gpui-base` `View`, `div`, `v_flex`, `h_flex`,
  `InputState`, `Input`, `TextView`.
- `mods/deploys/providers.js`: `PROVIDER_ORDER`, `PROVIDERS` (name, `readOnly`,
  hint), `ApiError`, the normalizers (`vercelDeployment`, `vercelEventsToLog`,
  `renderService`, `renderDeploy`, `renderLogs`, `coolifyApplication`,
  `coolifyDeployment`, `coolifyLogs`, `cloudflareAccountsFrom`,
  `cloudflareProject`, `cloudflareDeployment`, `cloudflareLogs`) and the API
  calls (`listProjects`, `listDeployments`, `loadDetail`, `redeploy`,
  `cloudflareAccounts`) over `fetch`. Vercel base `https://api.vercel.com`
  (teamId on calls; teams then projects); Render base
  `https://api.render.com/v1`; Coolify base `<url>/api/v1`; Cloudflare base
  `https://api.cloudflare.com/client/v4`. Endpoints are listed in the README.
- `mods/deploys/look.js`: `tones`, `tint`, `stateColor`, `STATE_WORDS`,
  `icon`, `chip`, `ago`, `duration`, `MONO` (from Herdr's `linear` mod).
- `mods/deploys/demo.js`: `DEMO_CONFIG`, `demoProjects`,
  `demoListDeployments`, `demoDetail`, `demoRedeploy`, `resetDemo`.
- `mods/deploys/icons/`: original icons plus `refresh.svg`, `gear.svg`,
  `check.svg`.
- `mods/deploys/providers.test.mjs`: 20 `node:test` tests for the normalizers,
  state maps, logs, API URLs/headers/bodies, read-only Vercel and auth errors.
- `keys.json`, `herdr-plugin.toml` (`herdr-deploys`), `scripts/install-app-mod.sh`
  (copies `mods/deploys`, merges keys without overwriting).

## Watch out

- **Network, programs and files**: reach `api.vercel.com`, `api.render.com`,
  `api.cloudflare.com` and the configured Coolify URL with `fetch()`; run
  `git` and `chmod 600` with `herdr.exec`; write only `deploys-config.json`
  in the app home (tokens stored in plain text, mode 600).
- **Vercel is read-only**: never call redeploy, promote or cancel; never run
  `vercel whoami` or read the CLI auth files. The provider throws
  `Vercel is read-only in this mod.` from `redeploy`.
- **Cloudflare is Pages**: deployments come from
  `/accounts/{id}/pages/projects/{name}/deployments`; a project's API id in
  paths is its **name**. `per_page` is capped (10 for projects, 25 for
  deployments); pagination loops projects up to 20 pages. Build logs exist
  only for Pages builds, so direct-upload deploys show "No build output.".
- **Coolify needs the URL**; the base is `<url>/api/v1`, and a user pasting a
  trailing `/api/v1` is accepted as is. Deployment statuses come from
  `ApplicationDeploymentQueue.status`; logs are in the deployment's `logs`
  field.
- **Render logs** come from `/logs` (not a per-deploy endpoint): by
  `build={buildId}` when the deploy has one, else `type=build` with
  `startTime` at the deploy's creation. `resource`/`build`/`type` are array
  params sent as single values.
- **`exec` has a 30-second limit**; `fetch()` has no timeout option in
  `gpui-shell` (the hosts answer or the request rejects into
  `Could not reach …`).
- **`InputState.new` and `.set_value`** need a live host call: inputs are made
  in `init`, values are filled inside event handlers/timers/`cx.spawn`.
  `set_masked(true)` hides the token.
- **`localStorage`** keeps the tab and the seen-failure maps; `herdr-app check`
  uses empty state in memory.
- **Check only renders the initial `loading` screen**; the other screens were
  verified in the running app with `deploys.demo` and screenshots. Do not call
  the wizard or detail verified without trying them in the app.
- **Right panel composition**: the panel needs a block in the layout's
  `panel-body` stack (id `deploys`) and a tab bar that draws its button; the
  shipped `sheet-tabs` only draws Files and Changes, hence the personal
  `sheet-tabs-deploys` clone. Toggling the panel is the tab bar's
  `layout.select { stack: "panel-body", child: "deploys" }` +
  `layout.show { id: "panel" }` (or `layout.hide { id: "panel" }` when active),
  with the open panel remembered per space in the tab bar's `panels` storage.
- **`props().bare`**: without it the mod draws a rounded card; inside the
  right panel stack the layout passes `bare: true`, matching Files and
  Changes. Remember to pass it in the layout block.
- **Secrets**: config tokens are plain JSON in the app home; `chmod 600` runs
  best-effort.

## Done when

- `node --test mods/deploys/providers.test.mjs` passes (20 tests).
- `herdr-app check mods/deploys` passes and `herdr-app status` has no errors.
- First run with no config shows the service wizard; picking Vercel, Render,
  Coolify or Cloudflare Pages leads to the token screen (masked token; URL for
  Coolify; Account ID field for Cloudflare), then a project list, and picking
  a project saves `deploys-config.json` (mode 600) and shows the list.
- The list header shows the repo name and branch of the shown space, the
  service and project chips, and All/Failed counts; rows show state, message,
  target, branch, time and build duration.
- In the tab bar, Files, Changes and Deploys sit together; the Deploys button
  opens the Deploys panel on the right, pressing it again hides the panel, and
  the choice is remembered for the space like Files and Changes.
- Clicking a row opens the deployment screen with URL, source, built fields,
  error when present and the build log; Vercel shows "Read-only" and no
  Redeploy; Render, Coolify and Cloudflare Pages show **Redeploy**.
- `herdr-app do deploys.demo` shows made-up data; switching to Render shows
  the failed deployment with a Redeploy button and log; the token and project
  wizard screens show prefilled rows; toggling demo again returns to saved
  config.
- `herdr-app do deploys.reload` (and `Cmd/Ctrl+Shift+E` once `keys.json` is
  merged) reloads the list or open deployment.

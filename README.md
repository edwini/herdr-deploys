# Deploys for Herdr

A [Herdr](https://herdr.dev) app mod: a **right panel** on the same side as
**Files** and **Changes**, shown and hidden from the tab bar the same way
(one panel of the right stack at a time, remembered per space). It shows the
shown space's repo and branch and the deployments of one configured service —
**Vercel** (read-only), **Render**, **Coolify** or **Cloudflare Pages**. A row
opens the deployment's state, source and build log. Render, Coolify and
Cloudflare Pages can redeploy; a failed build posts a notice.

![Deploys](preview.png)

## Install

With the Herdr CLI (macOS and Linux):

1. `herdr plugin install edwini/herdr-deploys`
2. In the panel pick a service, paste its API token and pick the project.
3. `Cmd/Ctrl+Shift+E` reloads the panel; the gear opens Setup again.

`herdr plugin install` copies `mods/deploys/` into `<app home>/mods/deploys/`
and merges `keys.json` into the app's `keys.json`.

By hand:

1. Copy `mods/deploys/` into `~/.config/herdr-app/mods/deploys/`.
2. Merge `keys.json` into `~/.config/herdr-app/keys.json`.
3. Run `herdr-app check ~/.config/herdr-app/mods/deploys`.

To try it without any token, run `herdr-app do deploys.demo` while the panel is
shown; the same command leaves demo mode.

## Show and hide it like Files and Changes

Files and Changes are children of the `panel-body` stack in the personal
layout (`layouts/<name>.json`), and the tab bar (`sheet-tabs`) toggles the
`panel` column and selects the stack child. The shipped `sheet-tabs` only
knows the `files` and `changes` buttons, so on this machine the right panel is
set up with:

1. The block in the layout's right panel stack:

   ```json
   { "id": "deploys", "type": "block",
     "content": { "mod": "deploys", "props": { "bare": true } } }
   ```

   next to `files` and `changes` in `panel-body`'s `children`.

2. A personal copy of the tab bar (`herdr-app do mod.clone '{"name":"sheet-tabs","as":"sheet-tabs-deploys"}'`)
   with one extra panel button:

   ```js
   .when(panelIcons && enabled.includes("deploys"), el => el.child(
     panelButton("deploys", "Deploys", "mods/deploys/icons/server.svg")))
   ```

   and `deploys` added to `enabled` when the layout has the block. The layout's
   `tabs` block then points its `content.mod` at `sheet-tabs-deploys`.

The tab bar button selects `deploys` in `panel-body` and shows/hides the
`panel` column exactly as it does for Files and Changes, and remembers the
open panel per space (`panels` in the tab bar's storage). `props().bare` makes
the mod draw without its own rounded card, like Files and Changes do.

## What you see

Outside a layout (`props` without `bare`) the panel draws its own card
(`theme().background`, 1px border, 10px radius, 10px padding). In the right
panel stack (`props.bare`) it drops the card, background, border and radius
and fills the panel column like Files and Changes. Top to bottom:

1. **Top bar**: "DEPLOYS", a spinner while loading, a refresh button and the
   Setup button (gear).
2. **Repo and branch** of the shown space: the git top-level folder's name and
   the branch of the space's first terminal. Without a git repo it says
   "No Git repo in this space" and "no branch".
3. **Chips row**: the active service (click to switch between configured
   services or add one) and its project (click to pick another project from
   the service); Vercel also shows "read-only".
4. **Tabs**: all deployments and the failed ones, each with its count.
5. **Deployment rows** (scrolling): a state dot or spinning icon, the first
   line of the commit message (or the URL), the PR number, the state word in
   its colour, the target for services that have production and previews, the
   branch, how long ago and the build time. Ready is green, building yellow,
   failed red, queued and canceled quiet.
6. **Deployment screen**: back button, state and target chips, short id, the
   commit message, the service and project, then fields: URL, aliases (Vercel
   and Cloudflare Pages), source (branch, short SHA, PR), built (build time,
   created, author), error (when the service gives one). Render, Coolify and
   Cloudflare Pages have a **Redeploy** button; Vercel shows "Read-only" and a
   Dashboard button instead. The bottom is the build log ("BUILD LOG · LIVE"
   while it builds, else "BUILD LOG · LAST LINES"), as selectable markdown in
   a scrolling area.
7. **Note line**: busy, error and confirmation messages.

## How it behaves

- **Setup wizard**: service list (Vercel, Render, Coolify, Cloudflare Pages) →
  token screen (Coolify also asks the server URL; Cloudflare accepts an
  optional Account ID when the token cannot list accounts) → account list for
  Cloudflare when the token sees several → project list from the API. Picking
  a project saves it as the active service.
- **Config**: `<app home>/deploys-config.json` (mode 600), with each service's
  token, optional URL/account id, project id, name, URL, branch and team/owner
  ids. Nothing is read from the Vercel CLI and the Vercel token is never
  renewed (`vercel whoami` is not run).
- **Vercel (read-only)**: lists projects across the token's personal account
  and teams, lists deployments, opens a deployment (aliases, error, last 80
  log lines from `/v3/deployments/{id}/events`). No redeploy, promote or
  cancel calls exist for it.
- **Render**: `GET /v1/services`, `GET /v1/services/{id}/deploys`,
  `POST /v1/services/{id}/deploys` (`clearCache: do_not_clear`) for redeploy,
  and `GET /v1/logs` (filtered by the deploy's build id or by `type=build`
  from its start time) for the log.
- **Coolify**: works with a self-hosted URL or `https://app.coolify.io`
  (base `…/api/v1`): `GET /applications`,
  `GET /deployments/applications/{uuid}`, `GET /deployments/{uuid}` for the
  log, `POST /deploy?uuid=…&force=false` for redeploy.
- **Cloudflare Pages**: `GET /accounts`, `GET /accounts/{id}/pages/projects`
  (pages of 10), `GET …/pages/projects/{name}/deployments`,
  `GET …/deployments/{id}/history/logs`, `POST …/deployments/{id}/retry` for
  redeploy. State comes from `latest_stage`; environment `production` or
  `preview` is the target.
- **Redeploy**: a primary button on the deployment screen (Render, Coolify,
  Cloudflare Pages). After starting it the panel opens the new deployment
  when the service returns one, and reloads the list.
- **Failure notices**: after the first list of a service and project, when a
  deployment changes to failed (or a failed one appears created in the last
  10 minutes), the mod calls `notify()`: "Build failed · ⟨service⟩" with the
  project, short id, branch and commit message. The observed states are kept
  in `localStorage`, so a restart does not repeat old notices.
- **Refresh**: a 5-second timer reloads the detail while it builds, or the
  list while something builds; a 30-second timer refreshes the visible screen.
  Timers pause while the window is hidden. `Cmd/Ctrl+Shift+E` runs
  `deploys.reload` (reloads the list or the open deployment).
- **Keys while the panel has focus**: ↑/↓ choose, Enter opens, ←/→ switch the
  All/Failed tab, r reloads (or redeploys on the deployment screen outside
  Vercel), o opens the site, i opens the dashboard, Esc goes back. The panel
  takes keyboard focus when a row or button is clicked.
- **Demo**: `herdr-app do deploys.demo` toggles made-up projects and
  deployments for all four services, with logs and a retry/redeploy that adds
  a queued deployment in memory.

## Services and tokens

| Service | Token | Permissions |
|---|---|---|
| Vercel | API token from Vercel account settings | read projects and deployments (no CLI login needed) |
| Render | API key (`rnd_…`) | read services/deploys/logs; run deploys to redeploy |
| Coolify | API token (`1\|…`) plus the server URL | read applications/deployments/logs; deploy to redeploy |
| Cloudflare Pages | API token | `Pages Read` (+ `Pages Write` to retry); `Account Read` to list accounts, else paste the Account ID |

## Files, programs and network

The mod reaches `api.vercel.com`, `api.render.com`, `api.cloudflare.com` and
the Coolify URL you configure, through `fetch()` with the token in the
`Authorization: Bearer` header. It runs `git rev-parse --show-toplevel` and
`git branch --show-current` in the shown space's folder, and `chmod 600` on
its config file, through the `herdr` `exec` function. It reads no files
outside its own config and the shown repo (via git) and writes
`deploys-config.json` in the Herdr app home. `keys.json` binds
`cmd-shift-e` to `deploys.reload` in `global` and `escape` to `deploys.escape`
under `mod:deploys`.

## Credits

Originally a fork of [`shoobah/herdr-vercel`](https://github.com/shoobah/herdr-vercel)
(Vercel deployments in a popup). `mods/deploys/look.js` and the icons in
`mods/deploys/icons/` come from the `linear` mod that ships with Herdr; they
belong to Herdr's authors and are not covered by this repo's MIT license. The
rest of the code is under the MIT license in `LICENSE`.

# Explorer deployment

Cloudflare Workers Builds connects `maxvyshniakov/earthlight`
directly to the `earthlight` Worker at `https://earthlight.maxvyshniakov.com`.
Only pushes to `main` deploy. The personal site pulls `main` into its
`personal-site/dev` package with its own workflow; that does not deploy the explorer.

Configured on 2026-10-11. Production trigger:
`07e8320b-2b4c-4551-a17a-71a6421df7af`.

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Root directory | `/` |
| Build command | `bun run assets:ci && bun run verify && bun run build:deploy` |
| Deploy command | `bun run deploy` |
| `BUN_VERSION` | `1.4.5` |
| `NODE_VERSION` | `22` |
| Preview branches | None |

The Cloudflare GitHub App needs selected-repository access to `earthlight`.
The trigger uses the existing `personal-site - Workers Builds` deployment
credential, held by Cloudflare. No local Keychain token is copied into CI.
Bun installs the locked dependencies and runs the project scripts. Wrangler is
pinned in `bun.lock` and runs under Node because Bun 1.3.14 terminated its
undici uploads prematurely; that has not been retested on newer Bun.

The build downloads the few immutable assets its tests and package need
(`scripts/asset-sets.mjs`) and checks their lengths and SHA-256 checksums against
`assets-manifest.json` before running the tests, Astro check and build. Deployment uses the published asset origin and excludes the local
asset copy. `build:deploy` also turns the cloud studies off
(`PUBLIC_EARTHLIGHT_CLOUD_STUDY=off`): the public explorer drops `cloudStudy`,
`cloudStudyView` and `studyView` from its address before the scene starts. Use
`bun run dev` or `bun run build` for them. A failed build leaves the previous
deployment active.

`workers_dev` and `preview_urls` remain disabled. The custom domain keeps its
existing Cloudflare Access policy. This pipeline does not publish new asset
manifests or deploy the public personal site.

## Verify and recover

After a push, inspect the Worker's Builds history for the exact source SHA and
successful deploy step. `/earthlight-version.json` records that SHA, the asset
version and build timestamp, with `Cache-Control: no-store`. It requires the
same Access login as the scene. The deployment annotation also records the SHA.
Check the scene with published assets before treating a release as verified.

Retry a failed build from Cloudflare's build history. A corrective commit on
`main` follows the same checks; use deployment history for an immediate rollback.
Do not rewrite shared Git history to roll back a deployment.

For a deliberate local deployment, run the same build command, then execute
`bun run deploy` with the authorized Cloudflare credential supplied through the
local credential wrapper. The wrapper belongs to the machine, not this repo.

Reference: [Cloudflare Workers Builds API](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/).

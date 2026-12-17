# Integration and releases

Earthlight is the only source for scene rendering, photographic defaults,
camera controls, HUD and scene tests. The personal site embeds
`earthlight/background`; the explorer uses `earthlight/astro` at its subdomain
root. Laboratory pages live under `/lab/`.

The background has no controls or navigation listeners. It uses compact
overviews, disables streamed surface/terrain detail and aurora, caps rendering
resolution and pauses while hidden or while the first ancestor with a box is off
screen. Put it inside the element that shows the scene, such as the hero section. Reduced motion uses the poster. Both modes
use the same renderer and `scene-defaults.ts` grade.

The component preloads the scene's first light (about 77 KB) and picks its
poster for the Sun's current position with a small inline script, before any
module loads. A page with a Content Security Policy must allow that script
(by hash) and fetches from the asset origin.

## Develop and update the consumer

The personal site pulls Earthlight `main`; Earthlight pushes nothing to it.
Its `Update Earthlight on dev` workflow runs on a schedule and on manual
dispatch on GitHub-hosted runners. When `main` differs from the revision pinned
on `personal-site/dev`, it reads this public repository anonymously, downloads
and checks the assets the tests and package need, runs `bun run verify`, updates the package,
verifies the site and pushes a scoped commit to its `dev` with its own job token.
Cloudflare Builds deploys the resulting dev commit. Public-site `main` is not an
automatic target.

This repository holds no credential for the personal site and runs no workflow
for it. The consumer's `earthlight.lock.json` and `/earthlight-version.json`
record the exact source SHA, archive checksum and asset version. See its
`docs/earthlight-delivery.md` for retries and rollback.

In the site, `bun run dev:earthlight` resolves the component to the neighboring
Earthlight checkout. Edits are made here and watched by Astro/Vite. The normal
site build uses the exact package archive committed under `vendor/`, with its
integrity in `bun.lock`; it needs neither a sibling checkout nor registry auth.

For a manual update of committed Earthlight source, run `bun run earthlight:update` in the site, then
`bun run verify`. This creates a package artifact; never edit the archive or
copy scene source back into the site. Old unreferenced vendor archives may be
removed when committing the update. A package registry can replace this
transport later without changing component imports.

`assetBaseURL` selects a versioned media root for either component. The explorer
also accepts `terrainBaseURL` for its same-origin DEM proxy. The asset root is
passed per renderer, including all tile layers, rather than stored globally.
The background package contains a 2.6 MB fallback set for offline development;
`earthlight/astro-integration` serves/copies it when using its exported
`backgroundAssetBase` instead of the media domain.

## Assets and cost boundaries

`bun run assets:prepare` hashes all prepared scene data, writes
`assets-manifest.json`, and generates the background package files. The
manifest version is a hash of the paths, lengths and SHA-256 checksums. Run it
only for a new release.

| Command | Files | Use |
| --- | --- | --- |
| `bun run assets` | The whole release | Development |
| `bun run assets:ci` | What the tests and the package read | CI, a quick `verify` |
| `bun run assets:background` | None; builds `assets/background` from the committed manifest | Packaging |
| `bun run assets:published` | Reads the whole release back, writes nothing | Once after publishing |

Downloads are checked against the manifest and retried twice. A test that reads
another scene file must name it in `scripts/asset-sets.mjs`, or it passes here
and fails in CI.

R2 bucket `media` is private, with neither custom domains nor an `r2.dev` URL.
It contains one archive and manifest per release under
`earthlight/releases/<version>/`. Only release tools access it. Visitor traffic
uses Workers Static Assets at
`https://media.maxvyshniakov.com/earthlight/<version>/`, with immutable caching
and public read CORS. There is no R2 binding in the media Workers.

Cloudflare does not provide a hard R2 spending cap. The uploader checks the
`media` bucket before adding data and refuses projected storage there above
2 GB, archives above 512 MiB, or 100 objects created in it during the current
month. Other buckets in the account belong to other
tools and are neither listed nor counted. These are publishing safeguards, not
account-wide billing limits.

Keep the current release and at most one previous one. Once no consumer
references a version (the explorer deployment and personal-site `dev` and
production packages), delete its `earthlight/releases/<version>/` objects,
its `earthlight-assets-<version>` Worker and its route. Static visitor requests are free and
unlimited. `assets:prepare` and `media:prepare` reject more than 19,000 files
or any file above 25 MiB, below the Workers Free file-count limit
(`scripts/media-limits.mjs`). The host ignores HTTP `Range` and answers 200
with the whole file, so data meant to be read in parts, such as the day
pyramid, is packed into files a view needs whole.

## Publish an asset release

Run the following from the personal-site checkout, using its Keychain wrapper.
The scripts never activate subscriptions or change billing:

```sh
bun --cwd ../earthlight run assets:prepare
bun --cwd ../earthlight run media:prepare
bun scripts/with-cloudflare.mjs bun ../earthlight/scripts/publish-assets.mjs
bun run cf deploy --config ../earthlight/.media/wrangler-root.json
bun run cf deploy --config ../earthlight/.media/wrangler-version.json
```

The root Worker owns the media hostname and only serves a 404. Each immutable
asset version gets a separate static Worker and path route. Older versions
remain available to older packages without doubling a Worker's file count.
Do not remove an asset Worker while a consumer references its version.
Before creating more releases, inspect the account's remaining Worker allowance.

Run `bun run assets:published` to compare every published file with the
manifest; CI does not. Check CORS, cache headers, and absence of public R2 access before deploying consumers.

## Deploy the explorer

Explorer deployment is configured separately from the personal-site delivery
workflow above. Its Cloudflare Workers Builds trigger must target
`maxvyshniakov/earthlight`, branch `main`. See [deployment.md](deployment.md) for
the required settings, verification and recovery procedure.

`bun run build:deploy` builds with the pinned public asset root, records the
source revision in `/earthlight-version.json`, and removes the local data copy
from `dist`. `bun run deploy` publishes that build using Wrangler. The terrain
proxy stays with Earthlight; the personal site no longer has a terrain handler.

The normal `bun run build` retains local data for the full rendering fixtures.
Run `bun run verify` and `bun run verify:scene <url> <output-directory>` against
that preview; then smoke-test the deployed explorer with remote assets.

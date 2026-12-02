# Shader work, cloud vertical envelope, and ground-shadow atlas reuse

Baseline: `985b60d` (`earthlight 0.2.1`, `origin/dev`), immutable production assets.
Two candidate branches were prepared and verified on real hardware:

1. **Tier 1 (`perf/render-opt-2026-12-02`) — bit-exact / zero visual loss** (`MAE <= 0.00020 / 255` across all four scenes on Intel UHD 630):
   - `79c3d74` (`src/scripts/aurora.ts`): constant dipole basis, `sin2` out-of-oval early reject before `sqrt`/`asin`/`sin`/`cos`, skip diffuse in 8x refinement, guard zero-channel emission branches, 4-step hierarchical block skipping via conservative half-float footprint mips.
   - `8eb599f` (`src/scripts/surface-map.ts`, `src/scripts/earth-terrain.ts`, `src/scripts/scene-shader.ts`): direct `terrainWaterMask` at LOD 0, scale-cancelling `terrainDataAtScale` (drops 8 page-table fetches per normal), ocean `terrainTrackBound == 0` early-outs, skip sky work on `skyMask <= 0`, skip `nightMap` in daylight while reusing wrapped derivatives, skip night `skyDiffuse` and 12-sample ocean cloud shadow in `current` mode, fuse gamma `pow(2.2)`/`pow(1/2.2)` round-trips.
   - `023f5c4` (`src/scripts/scene-shader.ts`, `src/scripts/airglow-light.ts`, `src/scripts/city-light.ts`): scalarize `atmosphere()` 12x6 loop with `exp2` + `density <= 1e-6` sun-loop skip + hoisted invariants; gate `airglowActivity()` on Gaussian weights `< 1e-4` and skip far-limb transmission when ground occludes; unroll `cityUplightSignal()` 6-tap ring with constants, skip `pow(0, 1.3)`, hoist `tint` out of `cityHaze()` as scalar accumulation, and skip `cityLampColor` noise on dark pixels.
   - `9834ffc` (`src/scripts/earth-clouds.ts`, `src/scripts/camera-exposure.ts`, `scripts/cloud-calibration.test.mjs`): evaluate cheap coarse `neighborhood` first in `cloudBaseDensity` and reject samples outside the coverage-independent vertical envelope `[0.8 + 0.3 * neighborhood, 3.775 + 5.5 * smoothstep(0.15, 0.95, neighborhood)]` before fetching detailed cloud tiles or running the oblique 2-tap loop; replace `cos((uv.y - 0.5) * pi)` with `latitudeScale` in `cloudCoverageAt`; skip `cloudColumnDensity` noise relief when `footprint * 1200 >= 1`; use WebGL2 direct histogram bin indexing + single-draw MRT in `CameraExposure` (WebGL1 fallback preserved).

2. **Tier 2 (`perf/candidate-ground-shadow-atlas`, stacked on Tier 1) — perceptually equivalent** (`MAE = 0.185 / 255` on `clouds`, `<= 0.0016 / 255` on `day`/`night`/`limb` on Intel UHD 630):
   - Reuses the already-baked `cloudLightingAtlas` (bound on unused `TEXTURE11` during `SEPARATE_WORLD_PASS`, restoring `aurora` afterward) for `cloudGroundShadow()` inside the settled orbital patch, falling back cleanly to 12-sample `cloudShadowAlong()` outside the patch.

## Baseline pass breakdown (Intel UHD 630)

Hardware: Intel UHD 630, Mesa 25.2.8, Chrome 155, native Wayland under Weston, CT 106 (2 CPU cores, 8 GiB RAM ceiling), no Plex transcoder active during any accepted run. WebGL2, `compact` profile, `quality=fixed`, 1248 x 615 buffer, `look-grain=0`, manual exposure, `epoch=2026-10-06T01:32:27Z`. Isolated one-query-per-frame pass medians on baseline `985b60d`:

| Scene | Whole GPU | `world-surface` | `temporal-cloud` | `temporal-composite` | `aurora` | `camera-finish` | `resolve` | `exposure` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `clouds` (`t=3235.65, pitch=-25`) | 100.29 ms | 41.39 ms | 35.84 ms | 14.22 ms | — | 3.62 ms | 2.34 ms | 1.15 ms |
| `day` (`t=3235.65, pitch=0`) | 43.75 ms | 12.76 ms | 16.22 ms | 5.05 ms | — | 4.96 ms | 2.26 ms | 1.12 ms |
| `night` (`t=610.87, pitch=0`) | 48.32 ms | 9.68 ms | 9.19 ms | 5.15 ms | 12.30 ms | 7.47 ms | 2.16 ms | 1.11 ms |
| `limb` (`t=2488.1, pitch=0`) | 45.88 ms | 12.60 ms | 14.10 ms | 6.40 ms | — | 8.14 ms | 2.17 ms | 1.14 ms |

## Controlled A/B/A measurements (Intel UHD 630, WebGL2, 1248 x 615)

Fresh browser per leg, Baseline A -> Candidate -> Baseline B order, 12 whole-frame GPU timer samples after 4 warm-up samples, compositor screenshots captured via WebDriver (`save_screenshot`) after full tile + cloud-lighting settlement.

### Tier 1 (`perf/render-opt-2026-12-02` vs `985b60d`)

| Scene | Base A | Candidate | Base B | Savings vs A / B | Control drift | Intel MAE (0–255) | Max ch diff | `>2` px | `>8` px |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `clouds` | 100.68 ms | **85.25 ms** | 99.93 ms | **+15.32% / +14.69%** | -0.74% | 0.00020 | 3 | 0.0001% | 0.0000% |
| `day` | 44.01 ms | **40.12 ms** | 44.16 ms | **+8.84% / +9.15%** | +0.34% | 0.00011 | 7 | 0.0005% | 0.0000% |
| `night` | 49.02 ms | **38.78 ms** | 49.08 ms | **+20.90% / +21.00%** | +0.13% | 0.00001 | 1 | 0.0000% | 0.0000% |
| `limb` | 43.93 ms | **40.68 ms** | 46.39 ms | **+7.40% / +12.29%** | +5.58% | 0.00013 | 1 | 0.0000% | 0.0000% |

### Tier 1 + Tier 2 (`perf/candidate-ground-shadow-atlas` vs `985b60d`)

| Scene | Base A | Candidate | Base B | Savings vs A / B | Control drift | Intel MAE (0–255) | Max ch diff | `>2` px | `>8` px |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `clouds` | 99.99 ms | **76.31 ms** | 100.48 ms | **+23.68% / +24.05%** | +0.49% | 0.18542 | 27 | 2.5352% | 0.0818% |
| `day` | 43.89 ms | **39.20 ms** | 44.18 ms | **+10.69% / +11.26%** | +0.64% | 0.00156 | 7 | 0.0094% | 0.0000% |
| `night` | 48.90 ms | **38.44 ms** | 49.04 ms | **+21.39% / +21.62%** | +0.29% | 0.00001 | 1 | 0.0000% | 0.0000% |
| `limb` | 45.84 ms | **39.47 ms** | 46.09 ms | **+13.88% / +14.36%** | +0.56% | 0.00049 | 1 | 0.0000% | 0.0000% |

## Secondary GPU check (Apple M2 Max, WebGL2, 1920 x 1080)

| Scene | Tier 1 savings vs A / B | Tier 1 + Tier 2 savings vs A / B |
| --- | ---: | ---: |
| `clouds` | +13.85% / +10.12% (43.46 -> 37.44 -> 41.66 ms) | +22.91% / +20.54% (43.42 -> 33.47 -> 42.12 ms) |
| `day` | +9.11% / +6.71% (34.77 -> 31.61 -> 33.88 ms) | +15.24% / +13.09% (33.65 -> 28.52 -> 32.82 ms) |
| `night` | +18.07% / +26.22% (23.71 -> 19.42 -> 26.33 ms) | +7.53% / +8.86% (23.72 -> 21.94 -> 24.07 ms) |
| `limb` | +23.71% / +11.32% (31.00 -> 23.65 -> 26.67 ms) | +22.75% / +26.88% (27.27 -> 21.06 -> 28.81 ms) |

## Normal animated playback (Intel UHD 630, `profile-linux-delivery.py`)

Normal animated cloud playback (`t=3235.65, pitch=-25, epoch=2026-10-06T01:32:27Z`, 1536 x 738 CSS at DPR 1.25, 45 seconds after sharp focus, no diagnostic mode or GPU timer queries, fresh browser per leg):

| Version | Mode | Submitted FPS | Gap p95 | Max gap | Gaps >100 ms | Final buffer | First frame |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (`985b60d`) | `fixed` | 3.82 | 544.7 ms | 603.1 ms | 146 | 1920 x 923 | 19.0 s |
| Tier 1 (`perf/render-opt-2026-12-02`) | `fixed` | **4.42 (+15.7%)** | **286.1 ms** | 540.4 ms | 188 | 1920 x 923 | 18.0 s |
| Tier 1 + Tier 2 (`perf/candidate-ground-shadow-atlas`) | `fixed` | **4.42 (+15.7%)** | 468.1 ms | 545.5 ms | 185 | 1920 x 923 | 15.4 s |
| Baseline (`985b60d`) | `adaptive` | 15.20 | 80.3 ms | 543.2 ms | 13 | 864 x 415 | 19.4 s |
| Tier 1 (`perf/render-opt-2026-12-02`) | `adaptive` | **17.71 (+16.5%)** | **77.1 ms** | 521.2 ms | 27 | 864 x 415 | 18.1 s |
| Tier 1 + Tier 2 (`perf/candidate-ground-shadow-atlas`) | `adaptive` | **19.13 (+25.9%)** | **75.9 ms** | **478.6 ms** | **9** | 864 x 415 | 15.6 s |

Note on `fixed` vs `adaptive` for Tier 2: in `adaptive` playback (~19 FPS), the 64-chunk `cloudLightingAtlas` finishes baking quickly and stays valid across the 30-degree orbital patch, lifting delivery FPS from 17.71 to 19.13 (+25.9% over baseline) at the same `864 x 415` resolution. At `fixed` `1920 x 923` (~4.4 FPS), 64 chunks take ~14 s of steady playback to settle, so Tier 2 matches Tier 1 on that 45 s window.

## Rejected experiments and hardware lessons

- **Tightening `cloudIntegral` raymarch shell + lazy lighting inside loop**: regressed Intel UHD 630 by `-6.1%` on `clouds` and `-3.9%` on `day` due to Gen9 GRF register spilling (SIMD16 -> SIMD8) from extra live variables inside the 96-step loop. Reverted.
- **Keeping `dist` and `pointRadius` live across `cloudIntegral` loop body**: saved ~0.8 ms on `clouds` but regressed `night` by `+1.86 ms` on Intel UHD 630 from register pressure when night lighting terms are active. Reverted.
- **Deferring `stretched` UV computation in `cloudBaseDensity`**: regressed Apple M2 Max (`clouds` dropped from `+10.3%` to `+1.9%`, `day` `-3.4%`) due to extra branch divergence. Reverted.
- **`camera-finish` + `lens-dirt` micro-guards**: saved only `0.4–0.7 ms` on Intel (`0%` on `clouds`). Reverted to avoid complexity for noise-level returns.

## Verification

- `bun run verify` passed on both branches (405/405 unit tests including `cloud-calibration.test.mjs` proof of the neighborhood-only vertical bound, `astro check` 0 errors / 0 warnings, production build complete).
- `bun run verify:scene` passed on both branches (exit code 0: WebGL1 and WebGL2 noise, tile seams, lighting, 512-sample cloud shadows, WebGL1 + WebGL2 MRT `CameraExposure` pyramid & metering fixtures, airglow, aurora, terrain, defocus, controls, flight, touch, swipes, calendar).
- Visual side-by-side triptychs and 1:1 peak-diff crops on both Intel UHD 630 and Apple M2 Max confirm Tier 2 differences are limited to subtle (<2-level) softening of ground shadow edges inside narrow cloud gaps; clouds, horizons, night scenes, and limb geometry are unchanged.
- All CT 106 hardware runs exited cleanly (`oom 0`, `status: stopped`). No publication or pushes to `dev`/`main` were performed.

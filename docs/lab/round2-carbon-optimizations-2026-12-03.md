# Round 2: Cold startup, camera finish, cloud shell clamping, and quarter-resolution clear air

Baseline: `96c70c9` (`dev`, containing Round 1 `74b461d` + dependency updates), immutable production assets.
Original pre-optimization reference: `985b60d` (`earthlight 0.2.1`, documented in `docs/lab/shader-work-and-cloud-envelope-2026-12-02.md`).

Two verified branches were produced on top of `96c70c9` and tested on real Intel UHD 630 hardware (Mesa 25.2.8, Chrome 155, native Wayland under Weston, Proxmox CT 106, no Plex transcoder active during any accepted run):

1. **Tier 1 (`perf/round2-carbon-2026-12-03`) — zero visual loss** (`MAE <= 0.00008 / 255` on `day`/`night`/`limb`, `<= 0.0069 / 255` on `clouds`):
   - `5dc24af` (`src/scripts/camera-finish.ts`, `src/scripts/camera-glare.ts`, `src/scripts/surface-tiles.ts`, `src/scripts/lens-dirt.ts`, `src/scripts/lens-reflections.ts`, `src/scripts/terrain-detail.ts`, `src/scripts/earth-terrain.ts`, `src/scripts/earth-clouds.ts`, `src/scripts/cloud-temporal.ts`, `src/scripts/scene-renderer.ts`):
     - Hoisted `cameraProgram`, `sceneScale`, `exposureScale`, `grainSeed`, and pre-attenuated Moon/Sun/point fluxes into WebGL2 vertex-shader `flat` outputs in `CameraFinish`, skipping occluded source work in the fragment shader.
     - Bound `CameraGlare`'s direct `level.texture` for exposure metering and made `copyAtlas()` lazy on `get field()`, cutting 8 draws/frame and avoiding unnecessary atlas VRAM work.
     - Packed a 1-bit `settled` flag in bit 7 of the `SurfaceTiles` page table, skipping 1–4 `Fade` fetches on settled tiles.
     - Added `2.56 * R * R` early-out in `dustShadow`, `320 px` radius guard on planet `lensPsf`, `if (f > 0.)` mip skip in `terrain-detail.ts`, merged `terrainTrackBound` in `terrainLightVisibility`, same-texel RGBA `cachedCloudLighting`, and shared `R16F` `resolvedDepth` in `TemporalClouds`.
   - `c52db4d` (`src/scripts/scene-shader.ts`, `src/scripts/cloud-lighting.ts`, `src/scripts/camera-finish.ts`, `src/scripts/lens-reflections.ts`, `src/scripts/scene-renderer.ts`, `scripts/fixtures/night-mode-sources.json`):
     - Flattened `sourceTransmissionFragment` from a nested `16 x 96` raymarch loop into a `20 x 1` parallel ray pass plus a `5 x 1` `sourceTransmissionReduceFragment`.
     - Collapsed `CloudLightingAtlas`'s 4x inlined `cloudShadow` into `for (int c = 0; c < 4; c++)` and deferred bake shader compilation asynchronously until after the first frame renders.
     - Deduplicated `reflectionsAt` in `CameraFinish` into one loop and `fieldReflections` in `lens-reflections.ts` into one loop while keeping inner `lensReflections` unrolled to preserve Intel Gen9 SIMD16 execution.
   - `336a55e` (`src/scripts/earth-clouds.ts`, `scripts/fixtures/night-mode-sources.json`):
     - Pre-clamped the cloud raymarch `[firstStep, stopStep]` range to the constant `[0.8, 9.275]` km cloud shell before the loop (guarding the inner-shell exit with `innerDisc > 0. || groundDistance > 0.` so grazing limb arcs are never clipped) and reused scalar ray distance `t` for `t * invPixelFocal` and `weightedDistance`.

2. **Tier 2 (`perf/candidate-clear-air-quarter`, commit `bffc4dc` stacked on `336a55e`) — REJECTED after mobile/wide-angle twilight limb review**:
   - `src/scripts/clear-air-buffer.ts`, `src/scripts/scene-renderer.ts`, `src/scripts/scene-shader.ts`, `src/scripts/scene-texture-units.ts`, `scripts/fixtures/night-mode-sources.json`:
     - Evaluates Rayleigh scattering, solar aureole, city haze, airglow, and `atmosphericChroma` once per `2 x 2` pixel block in a `W/2 x H/2` MRT pass (`RGBA16F` output-linear sum + scalar `opticalDepth`; `RG16F` `(altKm, groundSign)`).
     - Reconstructs full-resolution clear air in `temporalComposite` via an altitude- and class-guided bilateral upsample (keeping zero inline raymarching in `temporalComposite` so Gen9 stays SIMD16), strictly separating clear sky (`altKm < 0`) from cloud/ground stops (`altKm >= 0`) with a widened `4 x 4` same-class search on the `~0.06%` of pixels straddling a 1-pixel cloud crest or horizon silhouette.
     - **Why rejected**: while the four standard `1x` benchmark scenes showed small diffs (`MAE <= 0.062`), live wide-angle (`lens=0.5`, portrait `412 x 915`) twilight/sunrise limb inspection (`t=1960.38, epoch=2026-12-03T00:30:02.367Z, flight=free, position=0.03644467,0.10750283,1.06132161`) compressed the entire orange-blue sunrise arc into ~4–5 buffer pixels, exposing severe 2x2 stairstepping along the diagonal arc (`max = 250 / 255`, `>8 = 0.2594%` even at `quality=fixed`, and worse under mobile adaptive `renderScale`). Tier 1 matched baseline on the exact same view (`MAE = 0.00003 / 255`, `>8 = 0.0000%`). Not merged into `dev`.

## Controlled A/B/A measurements (Intel UHD 630, WebGL2, 1248 x 615)

Fresh browser per leg, Baseline A (`96c70c9`) -> Candidate -> Baseline B (`96c70c9`), 12 whole-frame GPU timer samples after 4 warm-up samples, `compact` profile, `quality=fixed`, `look-grain=0`, manual exposure, `epoch=2026-10-06T01:32:27Z`.

### Tier 1 (`perf/round2-carbon-2026-12-03` `336a55e` vs `dev` `96c70c9`)

| Scene | Base A | Candidate | Base B | Savings vs A / B | Control drift | Cumulative vs `985b60d` | Intel MAE (0–255) | Max ch diff | `>8` px |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `clouds` | 76.50 ms | **72.31 ms** | 76.01 ms | **+5.48% / +4.87%** | -0.64% | **-27.9%** (100.3 -> 72.3 ms) | 0.00094 | 17 | 0.0013% |
| `clouds` (re-check `4d`) | 76.18 ms | **72.80 ms** | 76.03 ms | **+4.43% / +4.25%** | -0.19% | **-27.4%** | 0.00694 | 10 | 0.0010% |
| `day` (final `4d`) | 39.47 ms | **37.16 ms** | 39.28 ms | **+5.85% / +5.41%** | -0.47% | **-15.1%** (43.8 -> 37.2 ms) | 0.00008 | 7 | 0.0000% |
| `night` | 38.59 ms | **35.92 ms** | 38.34 ms | **+6.92% / +6.32%** | -0.64% | **-25.7%** (48.3 -> 35.9 ms) | 0.00000 | 1 | 0.0000% |
| `limb` | 39.60 ms | **33.29 ms** | 39.29 ms | **+15.94% / +15.27%** | -0.78% | **-27.4%** (45.9 -> 33.3 ms) | 0.00007 | 1 | 0.0000% |

### Tier 2 (`perf/candidate-clear-air-quarter` `bffc4dc` vs `dev` `96c70c9`)

| Scene | Base A | Candidate | Base B | Savings vs A / B | Control drift | Cumulative vs `985b60d` | Intel MAE (0–255) | Max ch diff | `>2` px | `>8` px |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `clouds` | 76.39 ms | **65.59 ms** | 76.24 ms | **+14.14% / +13.97%** | -0.20% | **-34.6%** (100.3 -> 65.6 ms) | 0.06174 | 58 | 0.4125% | 0.0657% |
| `day` | 39.34 ms | **36.34 ms** | 39.44 ms | **+7.61% / +7.85%** | +0.26% | **-16.9%** (43.8 -> 36.3 ms) | 0.03449 | 52 | 0.4078% | 0.0895% |
| `night` | 37.98 ms | **35.24 ms** | 38.31 ms | **+7.22% / +8.01%** | +0.86% | **-27.1%** (48.3 -> 35.2 ms) | 0.00082 | 1 | 0.0000% | 0.0000% |
| `limb` | 39.64 ms | **31.78 ms** | 39.63 ms | **+19.82% / +19.81%** | -0.01% | **-30.7%** (45.9 -> 31.8 ms) | 0.03692 | 38 | 0.4479% | 0.0473% |

Visual inspection of 2x horizon crops on the four standard `1x` benchmark scenes showed small diffs (`night` max channel diff `1`), but wide-angle (`lens=0.5`) twilight limb testing (`412 x 915`, `quality=fixed`) revealed severe 2x2 stairstepping across the ~4–5 px sunrise arc (`max = 250 / 255`, `>8 = 0.2594%`, vs Tier 1 `MAE = 0.00003 / 255`, `>8 = 0.0000%`). Consequently, **only Tier 1 was merged into `dev`**; `clear-air-quarter` remains rejected and unmerged.

## Cold startup and shader compilation (Intel UHD 630, `profile-linux-startup.py`)

Instrumenting `profile-linux-startup.py` on `96c70c9` showed that `CameraFinish` alone consumed ~6.9 s of the 14.5 s fresh-profile compile time because 5 call sites to `lensReflections` inlined ~60 copies of `apertureGhost`, `barrelGhost`, and `fieldGhost` on Mesa's Intel NIR/FS backend.

| Version | Fresh `shaderCompileMs` | Fresh `firstFrame` | Reload `shaderCompileMs` | Reload `firstFrame` |
| --- | ---: | ---: | ---: | ---: |
| Baseline (`96c70c9`) | 14,482 ms | 15,318 ms | 6,027 ms | 6,273 ms |
| Tier 1 (`336a55e`, `R2-3c`) | **10,561 ms (-27.1%)** | **11,598 ms (-24.3%)** | **3,800 ms (-37.0%)** | **4,016 ms (-36.0%)** |
| Tier 2 (`bffc4dc`, `+clearAir`) | **10,799 ms (-25.4%)** | **11,814 ms (-22.9%)** | **4,010 ms (-33.5%)** | **4,231 ms (-32.6%)** |

Against original `985b60d` (~18.1 s cold start), total first-frame time dropped by ~36–39%.

## Normal animated playback (Intel UHD 630, `profile-linux-delivery.py`)

Default animated playback (`1536 x 738` CSS at DPR 1.25, 45 seconds after sharp focus, no diagnostic mode or GPU timer queries, fresh browser per leg):

| Version | Mode | Submitted FPS | Gap p95 | Max gap | Gaps >100 ms | Final buffer | First frame |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (`96c70c9`) | `fixed` | 9.82 | 125.6 ms | 128.5 ms | 300 | 1920 x 923 | 15.62 s |
| Tier 1 (`336a55e`) | `fixed` | **11.49 (+17.0%)** | **102.3 ms** | 124.5 ms | **186 (-38%)** | 1920 x 923 | **11.64 s (-25.5%)** |
| Tier 2 (`bffc4dc`) | `fixed` | **11.89 (+21.1%)** | **101.9 ms** | **105.2 ms** | **132 (-56%)** | 1920 x 923 | **11.56 s (-26.0%)** |
| Baseline (`96c70c9`) | `adaptive` | 36.76 | 49.5 ms | 182.2 ms | 9 | 960 x 461 | 16.09 s |
| Tier 1 (`336a55e`) | `adaptive` | **37.24 (+1.3%)** | 49.7 ms | **139.3 ms** | 9 | **1053 x 506 (+20.4% px)** | **11.88 s (-26.1%)** |
| Tier 2 (`bffc4dc`) | `adaptive` | **37.18 (+1.1%)** | **42.3 ms (-14.5%)** | **140.4 ms** | **6 (-33%)** | **1036 x 498 (+16.6% px)** | **11.64 s (-27.6%)** |

## Rejected experiments and Intel Gen9 hardware lessons

Every rejected iteration hit the same underlying hardware boundary: **Intel Gen9 (UHD 630) SIMD16 -> SIMD8 register-pressure cliff**. Compiling a heavy branch, extra sampler math, or nested loop into a full-screen fragment shader forces SIMD8 even if the branch executes on `<0.2%` of pixels, costing `+1.2 to +5.1 ms` across the entire frame.

- **`terrainHeightBytes` wrapper (`R2-1`)**: regressed Intel UHD 630 on all four scenes (`clouds -1.0%`, `day -1.6%`, `night -4.3%`, `limb -0.4%`). Reverted; kept only the lean wins (`if (f > 0.)` mip skip, merged `terrainTrackBound`, same-texel `cachedCloudLighting`, shared `R16F` `resolvedDepth`).
- **Inner `for (k = 0..7)` loops inside `lensReflections` (`R2-3b`)**: cut fresh compile time by `-31%` (`9,990 ms`), but pushed `CameraFinish` into SIMD8 and slowed runtime by `+1.5 to +3.6 ms` across all four scenes. Reverted the inner `apertureGhost`/`barrelGhost` loops while keeping outer `reflectionsAt` and `fieldReflections` loops (`R2-3c`: `-27.1%` fresh compile, `-37.0%` reload, near-zero runtime cost).
- **GPU `512 x 256` `cloudBound` empty-space pyramid (`R2-4`)**: calling `earthUV()` (`atan`/`asin`) 3x and sampling `cloudBoundAtlas` inside `temporalCloud` slowed `clouds` (`+1.2 ms`), `day` (`+0.8 ms`), and `limb` (`+0.7 ms`). Reverted completely; keeping only the pure scalar `[0.8, 9.275]` km pre-loop `[firstStep, stopStep]` clamp gained `+0.7 to +1.9%` on all four scenes.
- **Clear-air bilateral metric using camera distance (`R2-5 v1`)**: camera distance ramps 5–15 km across 2 oblique pixels on flat ocean, triggering the inline fallback on ~90% of Earth (`day -1.4%`, `night -2.4%`). Fixed by storing altitude above sea level (`altKm`) instead.
- **Clear-air inline raymarch fallback on horizon pixels (`R2-5 v3`)**: eliminated 1-pixel limb differences on `1x` views (`>8 = 0.001%`), but compiling `atmosphere`/`airglow` back into `temporalComposite` forced Gen9 SIMD8 and cost `+5.1 ms` on `clouds` (`67.31 ms`) and `+1.6 to +3.3 ms` on `day`/`night`/`limb`.
- **Quarter-resolution clear air on wide-angle twilight limbs (`R2-5 v5`, `perf/candidate-clear-air-quarter`)**: delivered strong GPU gains (`clouds +14.1%`, `limb +19.8%`, `fixed` delivery `11.89 FPS`), but at `lens=0.5` the entire twilight/sunrise atmospheric gradient fits in ~4–5 buffer pixels; sampling clear air at `W/2 x H/2` produces unacceptable 2x2 sawtooth artifacts along the diagonal limb (`max = 250 / 255`, `>8 = 0.2594%`). Rejected from `dev`; future wide-angle twilight limb views should be included in visual verification gates whenever sub-resolution atmosphere passes are evaluated.

## Verification

- `bun run verify` passed on both branches (`406/406` unit tests, `astro check` 0 errors / 0 warnings, production build complete).
- `bun run verify:scene` passed on both branches (exit code 0 across WebGL1 and WebGL2: noise, tile seams, lighting, cloud shadows, `CameraExposure` pyramid & metering, airglow `limbStep: 1`, aurora, terrain, defocus, controls, flight, touch, swipes, calendar).
- `bun scripts/verify-cloud-lighting.mjs` passed on WebGL1 and WebGL2 (relighting, 64-stripe bake, 0 idle draws, context loss/restore, playback).
- All CT 106 runs exited cleanly (`oom 0`, `swap 0 B`, `status: stopped`). No pushes to `origin/dev` or `origin/main` were performed.

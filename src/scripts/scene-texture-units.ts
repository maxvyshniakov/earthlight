import {NOISE_TABLE_UNIT} from './noise-table.ts';
import {TEMPORAL_FRESH_UNITS,TEMPORAL_HISTORY_UNITS,TEMPORAL_PREVIOUS_UNIT,TEMPORAL_RESOLVED_UNITS} from './cloud-temporal.ts';

/** Central 16-unit WebGL texture map across scene passes. Units reused across
 * mutually exclusive passes are explicit so sampler bindings cannot silently
 * collide when a pass gains a new input. */
export const SCENE_UNITS={
  surfaceMap:0,
  nightMap:1,
  cloudMap:2,
  starMap:3,
  opticalPsf:4,
  milkyWayMap:5,
  dayTileAtlas:6,
  cloudRadiance:6,
  nightTileAtlas:7,
  terrainMap:8,
  cloudTileAtlas:9,
  modisPatch:9,
  cameraState:10,
  auroraMap:11,
  // World-surface does not sample aurora; bind cloudLightingAtlas here during
  // SEPARATE_WORLD_PASS and restore aurora immediately afterward.
  worldCloudLighting:11,
  solarTransmission:12,
  noiseTable:NOISE_TABLE_UNIT,
  cloudDepth:13,
  galaxyTileAtlas:14,
  worldScene:14,
  terrainTileAtlas:15,
  cloudLightingAtlas:15,
  temporalFreshRadiance:TEMPORAL_FRESH_UNITS[0],
  temporalFreshDepth:TEMPORAL_FRESH_UNITS[1],
  temporalHistoryRadiance:TEMPORAL_HISTORY_UNITS[0],
  temporalHistoryDepth:TEMPORAL_HISTORY_UNITS[1],
  temporalPreviousResolved:TEMPORAL_PREVIOUS_UNIT,
  temporalResolvedRadiance:TEMPORAL_RESOLVED_UNITS[0],
  temporalResolvedDepth:TEMPORAL_RESOLVED_UNITS[1],
} as const;

/** Active samplers bound simultaneously in each pass (used by tests to enforce
 * non-overlapping units inside WebGL's 16-unit floor). */
export const SCENE_PASS_UNITS={
  world:{
    surfaceMap:SCENE_UNITS.surfaceMap,
    nightMap:SCENE_UNITS.nightMap,
    cloudMap:SCENE_UNITS.cloudMap,
    starMap:SCENE_UNITS.starMap,
    opticalPsf:SCENE_UNITS.opticalPsf,
    milkyWayMap:SCENE_UNITS.milkyWayMap,
    dayTileAtlas:SCENE_UNITS.dayTileAtlas,
    nightTileAtlas:SCENE_UNITS.nightTileAtlas,
    terrainMap:SCENE_UNITS.terrainMap,
    cloudTileAtlas:SCENE_UNITS.cloudTileAtlas,
    cameraState:SCENE_UNITS.cameraState,
    worldCloudLighting:SCENE_UNITS.worldCloudLighting,
    solarTransmission:SCENE_UNITS.solarTransmission,
    noiseTable:SCENE_UNITS.noiseTable,
    galaxyTileAtlas:SCENE_UNITS.galaxyTileAtlas,
    terrainTileAtlas:SCENE_UNITS.terrainTileAtlas,
  },
  temporalCloud:{
    nightMap:SCENE_UNITS.nightMap,
    cloudMap:SCENE_UNITS.cloudMap,
    milkyWayMap:SCENE_UNITS.milkyWayMap,
    cloudTileAtlas:SCENE_UNITS.cloudTileAtlas,
    cameraState:SCENE_UNITS.cameraState,
    noiseTable:SCENE_UNITS.noiseTable,
    worldScene:SCENE_UNITS.worldScene,
    cloudLightingAtlas:SCENE_UNITS.cloudLightingAtlas,
  },
  temporalResolve:{
    freshRadiance:SCENE_UNITS.temporalFreshRadiance,
    freshDepth:SCENE_UNITS.temporalFreshDepth,
    historyRadiance:SCENE_UNITS.temporalHistoryRadiance,
    historyDepth:SCENE_UNITS.temporalHistoryDepth,
    previousResolved:SCENE_UNITS.temporalPreviousResolved,
    worldScene:SCENE_UNITS.worldScene,
  },
  temporalComposite:{
    nightMap:SCENE_UNITS.nightMap,
    temporalRadiance:SCENE_UNITS.temporalResolvedRadiance,
    opticalPsf:SCENE_UNITS.opticalPsf,
    temporalDepth:SCENE_UNITS.temporalResolvedDepth,
    cameraState:SCENE_UNITS.cameraState,
    auroraMap:SCENE_UNITS.auroraMap,
    solarTransmission:SCENE_UNITS.solarTransmission,
    noiseTable:SCENE_UNITS.noiseTable,
    worldScene:SCENE_UNITS.worldScene,
  },
  cloudBake:{
    cloudMap:SCENE_UNITS.cloudMap,
    cloudTileAtlas:SCENE_UNITS.cloudTileAtlas,
    noiseTable:SCENE_UNITS.noiseTable,
  },
  sourceAttenuation:{
    cloudMap:SCENE_UNITS.cloudMap,
    cloudTileAtlas:SCENE_UNITS.cloudTileAtlas,
    noiseTable:SCENE_UNITS.noiseTable,
  },
} as const;

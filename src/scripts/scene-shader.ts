import { cloudReconstructionShaderFor } from './cloud-reconstruction';
import { pointBrightnessShaderFor } from './point-photometry';
import { galacticLightShaderFor } from './galactic-light';
import { surfaceMapShader } from './surface-map';
import { airglowLightShaderFor } from './airglow-light';
import { lunarLightShader } from './earth-light';
import { cityLightShaderFor } from './city-light';
import { AURORA_RADIANCE_RANGE } from './aurora';
import { SOLAR_IRRADIANCE, SOLAR_RADIUS, SOLAR_RADIANCE, SOLAR_SCATTER_FRACTION } from './solar-light';
import { LUNAR_SAMPLE_COUNT } from './celestial-sky';
import { optics, opticalPsfSourceFor } from './optical-psf';
import { SOLAR_RESOLVED_PX, solarDiskShader } from './solar-disk';
import { nightTileShader, dayTileShader, cloudTileShader } from './surface-tile-shader';
import { dayPyramidShader } from './day-pyramid';
import { cloudShaderFor } from './earth-clouds';
import { terrainShader } from './earth-terrain';
import { sceneColorShader } from './scene-color';
import { atmosphericLightShader } from './atmospheric-light';
import { solarAureoleShader } from './solar-aureole';
import { SOLAR_ROWS } from './limb-refraction';
import { noiseTableShader } from './noise-table';
import { nightScaleGlsl, perNightMode, physicalNight, type NightMode } from './physical-night';
import { preExposure, PRE_EXPOSED_MAX } from './pre-exposure';

// ISS trajectory and sunlight, graded like a photograph taken from orbit.
// All distant lights share a camera rotation. Earth's limb stays stationary;
// surface coordinates rotate on a sphere underneath it. No individual star drift.
export const vertexSource = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

/** Reusable production GLSL, also compiled directly by the GPU fixtures. */
export const sceneNoiseShader=`float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// Interpolated noise needs identical values at corners shared by adjacent
// cells. The fractional jitter hash above produced discontinuities on Mali.
// Keep this permutation integer-valued and below 2^24 until normalization.
float latticePermute(float x) { return mod((34.*x+1.)*x,289.); }
float latticeHash(vec2 p) {
  vec2 q=mod(p,289.);
  return latticePermute(latticePermute(q.x)+q.y)/289.;
}
#ifdef NOISE_TABLE
${noiseTableShader}
#else
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 q = i.xy + vec2(37.0, 17.0) * i.z;
  float a = mix(mix(latticeHash(q), latticeHash(q + vec2(1,0)), f.x),
                mix(latticeHash(q + vec2(0,1)), latticeHash(q + vec2(1,1)), f.x), f.y);
  q += vec2(37,17);
  float b = mix(mix(latticeHash(q), latticeHash(q + vec2(1,0)), f.x),
                mix(latticeHash(q + vec2(0,1)), latticeHash(q + vec2(1,1)), f.x), f.y);
  return mix(a,b,f.z);
}
#endif
`;
export const airglowRayShader=`vec3 airglowSegment(vec3 ray,float start,float end){
  if(end<=start)return vec3(0.);
  float stepLength=(end-start)/16.;
  vec3 emission=vec3(0.);
  for(int i=0;i<16;i++) {
    vec3 point=cameraPosition+ray*(start+(float(i)+.5)*stepLength);
    emission+=airglowDensity(point);
  }
  return emission*(stepLength*6371.);
}
vec3 airglowEmission(vec3 ray,float groundDistance){
  float b=dot(cameraPosition,ray),c=dot(cameraPosition,cameraPosition);
  const float outer=1.+130./6371.,inner=1.+50./6371.;
  float d=b*b-c+outer*outer;
  if(d<=0. || b>=0.)return vec3(0.);
  float start=max(0.,-b-sqrt(d)),end=-b+sqrt(d);
  if(groundDistance>0.)end=min(end,groundDistance);
  float hole=b*b-c+inner*inner;
  float halfGap=sqrt(max(0.,hole));
  vec3 nearLight=airglowSegment(ray,start,min(end,-b-halfGap));
  float farStart=max(start,-b+halfGap);
  if(farStart>=end)return nearLight;
  vec3 farLight=airglowSegment(ray,farStart,end);
  // The far half is seen through the lower atmosphere. Its grazing optical
  // column (exponential atmosphere, 8 km scale height) prevents an abrupt
  // doubling of emission just above the solid limb. The near half is in front.
  float tangentRadius=sqrt(max(0.,c-b*b));
  float tangentHeight=(tangentRadius-1.)*6371.;
  float opticalColumn=exp(-max(0.,tangentHeight)/8.)
    *sqrt(6.283185307*max(tangentRadius,1.)*8./6371.);
  vec3 transmission=exp(-vec3(36.9518,86.0085,210.8801)*opticalColumn);
  return nearLight+farLight*transmission;
}
`;
export const cityEmissionShader=`float cityEmission(vec2 uv) {
  // Terrain was removed at source resolution. Thresholding filtered samples
  // here erased distant cities as their signal averaged into dark neighbors.
  // Share the albedo's wrapped longitude derivatives. At the date line,
  // implicit LOD otherwise averages distant cities into a bright ocean stripe.
  return surfaceMapSample(nightMap,uv).r;
}

`;

/** Finite solar image after occultation and lens spread. Statements use the
 * scene ray, pixel scale and camera declarations in the enclosing entry point. */
export function solarImageShader(psfIntegral=optics.integral){return `  vec2 solarCenter=screenPosition(solarImage.xyz);
  float solarPixels=${SOLAR_RADIUS}*cssHeight*FOCAL;
  vec2 solarDelta=(p-solarCenter)*cssHeight;
  vec3 solarDisk=vec3(0.);
  if(solarVisibility>0. && dot(solarImage.xyz,cameraBasis[2])>0.){
    vec4 solarCamera=solarCameraState();
    // Refraction squeezes the disk along the limb's normal on screen.
    vec3 limbUp=normalize(cameraPosition-dot(cameraPosition,solarImage.xyz)*solarImage.xyz);
    vec2 solarUp=screenPosition(normalize(solarImage.xyz+.001*limbUp))-solarCenter;
    solarUp/=max(length(solarUp),1e-6);
    float solarSquash=clamp(solarImage.w,.05,1.);
    // Below ~5 CSS px the disk is 24 PSF-convolved samples; from ~9 px it is
    // resolved analytically, where the samples would show as separate beads.
    float solarResolved=smoothstep(${SOLAR_RESOLVED_PX[0].toFixed(1)},${SOLAR_RESOLVED_PX[1].toFixed(1)},solarPixels);
    vec3 solarCore=vec3(0.);
    if(length(solarDelta)<solarPixels+130.){
      vec3 sampled=vec3(0.);
      if(solarResolved<1.){
        float weightSum=0.;
        // Uniform area samples of the finite disk, convolved with the same optical
        // response as other sources. Peak clipping belongs to the sensor later.
        for(int i=0;i<24;i++){
          float angle=float(i)*2.39996323;
          vec2 offset=vec2(cos(angle),sin(angle))*sqrt((float(i)+.5)/24.)*solarPixels;
          offset+=solarUp*dot(offset,solarUp)*(solarSquash-1.);
          // Occlude each piece of the source BEFORE spreading its light through
          // the lens. A small footprint makes partial eclipses continuous.
          vec3 sourceRay=normalize(cameraBasis*vec3(solarCenter+offset/cssHeight,FOCAL));
          float earthAngle=asin(clamp(dot(normalize(cameraPosition),sourceRay),-1.,1.))
            +acos(1./length(cameraPosition));
          float sampleRadius=${SOLAR_RADIUS}/sqrt(24.);
          float visible=smoothstep(-sampleRadius,sampleRadius,earthAngle);
          sampled+=lensPsf(solarDelta-offset,solarCenter)*visible;
          weightSum+=visible;
        }
        // Match the analytic visible area; sampling only determines the shape.
        sampled*=solarVisibility/max(.000001,weightSum)
          *3.14159265*solarPixels*solarPixels/${psfIntegral.toFixed(8)};
      }
      vec3 resolved=vec3(0.);
      if(solarResolved>0.){
        // Earth's limb is a second edge across the disk, in CSS px above it.
        float limbAngle=asin(clamp(dot(normalize(cameraPosition),earthRay),-1.,1.))+acos(1./length(cameraPosition));
        resolved=resolvedSolarDisk(solarDelta+solarUp*dot(solarDelta,solarUp)*(1./solarSquash-1.),solarPixels,limbAngle*FOCAL*cssHeight,solarCamera);
      }
      solarCore=mix(sampled,resolved,solarResolved)*(1.-smoothstep(solarPixels+95.,solarPixels+130.,length(solarDelta)));
    }
    // The LUT's rays end ~10 px from each source point; beyond, they are
    // analytic and reach across the frame. Their flux leaves the disk. They
    // come from the visible part only: a disk of the same area, so a rising
    // sliver throws narrower bands than the whole Sun.
    solarDisk=solarCore*(1.-solarRayShare(solarCamera))+solarRays(solarDelta,solarPixels*sqrt(solarVisibility),solarCamera);
    #ifdef SOLAR_TRANSMISSION
    solarDisk*=texture2D(solarTransmission,vec2(.3,.5)).rgb;
    #endif
    solarDisk*=${(SOLAR_RADIANCE*(1-SOLAR_SCATTER_FRACTION)).toFixed(5)};
  }

`;}

export interface SceneShaderParts {
  declarations?:string;
  terrain?:string;
  clouds?:string;
  nightTiles?:string;
  dayTiles?:string;
  cloudTiles?:string;
  cityEmission?:string;
  /** A standalone lab can display the scene without the camera finish. */
  output?:'radiance'|'display';
}
export interface CloudComposite {
  declarations:string;
  expression:string;
}

/** The scene passes for a night mode. The default program's sources are
 * byte-identical to those before the mode became a runtime value. */
export function buildSceneShaders(mode:NightMode,parts:SceneShaderParts={}){
const PHYSICAL_NIGHT=physicalNight(mode),PRE_EXPOSURE=preExposure(mode);
// Scales radiance into or out of the pre-exposed targets; '' by default.
const storePreExposed=PRE_EXPOSURE?'*sceneExposure()':'',readPreExposed=PRE_EXPOSURE?'/sceneExposure()':'';
const stored=(value:string)=>PRE_EXPOSURE?`min(${value}${storePreExposed},vec3(${PRE_EXPOSED_MAX}.))`:value;
const scenePrelude = `
precision highp float;${parts.declarations??''}
precision highp sampler2D;
uniform vec2 resolution;
uniform float time;
// Lens focal length in viewport heights. 1× is 1.25, and a wide angle goes
// below it; an unset uniform therefore renders 1× rather than nothing.
uniform float zoomExcess;
#define FOCAL (1.25*(1.+zoomExcess))
uniform vec4 pointGhosts[3];
uniform float galaxyAmount;
uniform sampler2D surfaceMap;
uniform sampler2D nightMap;
uniform vec2 nightMapResolution;
uniform sampler2D cloudMap;
uniform float mapsReady;
uniform float surfaceEnabled;
uniform vec3 cameraPosition;
uniform mat3 cameraBasis;
uniform sampler2D starMap;
uniform vec4 moon;
uniform vec4 planets[5];
uniform vec3 sunDirection;
uniform float solarVisibility;
// Refracted image of the Sun (limb-refraction.ts): apparent direction and
// vertical compression; w is zero once no air in view can be sunlit.
uniform vec4 solarImage;
#ifdef SOLAR_TRANSMISSION
uniform sampler2D solarTransmission;
#endif
uniform float pixelRatio;
uniform float starsLinear;
uniform float sceneLinear;
uniform mat3 galacticBasis;
uniform sampler2D milkyWayMap;
#ifdef AURORA
uniform sampler2D auroraMap;
#endif
uniform vec4 moonSamples[${LUNAR_SAMPLE_COUNT}];
// Share of the Moon drawn by MoonSurface's resolved pass instead of this sampled disk.
uniform float lunarResolved;
${PHYSICAL_NIGHT?'// The disk tied to moonlight (earth-light.ts, lunarDiskGain).\nuniform float lunarDiskGain;\n':''}${opticalPsfSourceFor(mode)}
${solarDiskShader}
${parts.nightTiles??nightTileShader}
${parts.dayTiles??dayTileShader}
${dayPyramidShader}
${parts.cloudTiles??cloudTileShader}
${sceneColorShader}

${sceneNoiseShader}mat2 rotate(float a) { float c = cos(a), s = sin(a); return mat2(c,-s,s,c); }

vec2 earthUV(vec3 n) {
  return vec2(atan(n.y,n.x)/6.283185307+.5,asin(clamp(n.z,-1.,1.))/3.141592654+.5);
}

${parts.terrain??terrainShader}
${pointBrightnessShaderFor(mode)}
${surfaceMapShader}
${atmosphericLightShader}
${lunarLightShader}
${airglowLightShaderFor(mode)}
${galacticLightShaderFor(mode)}
${cityLightShaderFor(mode)}
${parts.clouds??cloudShaderFor(mode)}

// Shared exposure-normalized sunlight for diffuse ground and clear air.
// E / pi gives the ground's Lambertian response; E also feeds scattering.
// 2.2 preserves the previous .85 encoded ground gain (pi * .85^2.2).
const float solarIrradiance=${SOLAR_IRRADIANCE};

// Single Rayleigh scattering through an exponential atmosphere. Integrate both
// view and sunlight optical depth; Earth blocks the sunlight on the night side.
vec3 atmosphere(vec3 ray,float groundDistance,vec3 background,out vec3 scatter) {
  scatter=vec3(0.);
  const float outer=1.018835;
  const vec3 beta=airExtinction;
  const vec3 betaLog2=-airExtinction*1.442695041;
  const float invScaleH=-6371./8.*1.442695041;
  float b=dot(cameraPosition,ray),c=dot(cameraPosition,cameraPosition);
  float disc=b*b-c+outer*outer;
  if(disc<=0.)return background;
  float entry=max(0.,-b-sqrt(disc)),exitDistance=-b+sqrt(disc);
  if(groundDistance>0.)exitDistance=min(exitDistance,groundDistance);
  if(exitDistance<=entry)return background;
  float stepLength=(exitDistance-entry)/12.;
  float halfStep=stepLength*.5;
  float opticalDepth=0.;
  float cosine=dot(ray,sunDirection);
  float cs=dot(cameraPosition,sunDirection);
  float phase=.0596831*(1.+cosine*cosine);
  for(int i=0;i<12;i++) {
    float t=entry+(float(i)+.5)*stepLength;
    float p2=c+t*(2.*b+t);
    float density=exp2(max(0.,sqrt(max(0.,p2))-1.)*invScaleH);
    float halfOpt=density*halfStep;
    opticalDepth+=halfOpt;
    float sb=cs+t*cosine;
    float sbc=sb*sb-p2;
    if(density>1e-6 && (sb>=0. || sbc+1.<0.)) {
      float sunStep=(-sb+sqrt(max(0.,sbc+outer*outer)))*(1./6.);
      float sunDepth=0.;
      for(int j=0;j<6;j++) {
        float s=(float(j)+.5)*sunStep;
        sunDepth+=exp2(max(0.,sqrt(max(0.,p2+s*(2.*sb+s)))-1.)*invScaleH);
      }
      scatter+=exp2(betaLog2*(opticalDepth+sunDepth*sunStep))*density;
    }
    opticalDepth+=halfOpt;
  }
  scatter*=beta*(stepLength*phase*solarIrradiance);
  return max(vec3(0.),background*exp2(betaLog2*opticalDepth)+scatter);
}
${solarAureoleShader}
// Fixed mesospheric emission profiles, integrated along the visible ray.
// Split at the empty inner sphere so a ground-facing ray cannot skip the thin
// layer. Midpoint samples are deterministic: no temporal shimmer or shell mix.
${airglowRayShader}${parts.cityEmission??cityEmissionShader}vec2 screenPosition(vec3 direction) {
  vec3 v=vec3(dot(direction,cameraBasis[0]),dot(direction,cameraBasis[1]),dot(direction,cameraBasis[2]));
  return FOCAL*v.xy/max(.001,v.z);
}

`;
const volumeCompositeShader=(cloudComposite?:CloudComposite)=>`  float atmosphereDistance=groundDistance;
  if(mapsReady*surfaceEnabled>.5)color=${cloudComposite?.expression??'cloudVolume(earthRay,groundDistance,color,atmosphereDistance)'};
  // Rayleigh scattering lies below the separate mesospheric emission layer.
  vec3 scattering;
  color=atmosphere(earthRay,atmosphereDistance,color,scattering);
  color+=solarAureole(earthRay,atmosphereDistance);
  // Dense cloud tops occlude the air below them; their own uplight is already
  // integrated in cloudVolume. Clear rays continue down to the actual ground.
  color+=cityHaze(earthRay,atmosphereDistance);
  vec3 airglow=airglowEmission(earthRay,groundDistance);
  color+=airglow;
  vec3 auroralLight=vec3(0.);
  #ifdef AURORA
  auroralLight=pow(texture2D(auroraMap,uv).rgb,vec3(2.))*${AURORA_RADIANCE_RANGE.toFixed(1)}*${nightScaleGlsl('aurora',mode)};
  color+=auroralLight;
  #endif

  // CameraFinish owns defocus, internal lens reflections and sensor response.
  // Optical spread is in the camera, after world-space occlusion and air.
  // It may overlap the silhouette only when some photosphere is visible.
  color+=solarDisk*vec3(1.,.97,.92);
  color=sceneToOutputLinear(color);
  color+=atmosphericChroma(scattering,.25)+atmosphericChroma(airglow,.40)+atmosphericChroma(auroralLight,.18);
  color=fitOutputGamut(color);
  gl_FragColor=sceneLinear>.5?vec4(clamp(color${storePreExposed},0.,65000.),1.):${parts.output==='display'?'vec4(linearToDisplay(color),1.)':`packSceneRadiance(color${storePreExposed})`};
`;
const sceneMain=`void main() {
  vec2 uv = gl_FragCoord.xy/resolution;
  float aspect = resolution.x/resolution.y;
  vec2 p = (uv-.5)*vec2(aspect,1.0);
  vec3 viewRay=normalize(vec3(p,FOCAL));
  vec3 earthRay=normalize(cameraBasis*viewRay);
  float b=dot(cameraPosition,earthRay);
  float discriminant=b*b-dot(cameraPosition,cameraPosition)+1.;
  float groundDistance=discriminant>=0. && b<0. ? -b-sqrt(discriminant) : -1.;
  float seaDistance=groundDistance;
  groundDistance=terrainIntersection(earthRay,groundDistance);
  vec3 tangentPoint=cameraPosition+earthRay*max(0.,-b);
  float tangentHeight=(length(tangentPoint)-1.)*6371.;
  float pixelHeight=length(cameraPosition)*6371./resolution.y*.6;
  float skyMask=b>=0.?1.:smoothstep(-pixelHeight,pixelHeight,tangentHeight);
  if(terrainReady>.5 && groundDistance>0. && seaDistance<0.)skyMask=0.;
#ifdef TERRAIN_VIEW
  // Same intersection, normals, streamed heights and shadow rays as the scene.
  // Fixed display response isolates terrain from haze, clouds and auto exposure.
  vec3 diagnostic=vec3(.012);
  if(groundDistance>0.){
    vec3 point=cameraPosition+earthRay*groundDistance,geo=normalize(point);
    vec3 normal=terrainNormal(point,groundDistance);
    vec3 light=sunDirection;
#ifdef TERRAIN_SUN
    vec3 up=normalize(cameraPosition);
    vec3 east=normalize(cross(abs(up.z)<.99?vec3(0.,0.,1.):vec3(0.,1.,0.),up));
    vec3 north=cross(up,east);
    vec2 angles=TERRAIN_SUN*.01745329252;
    light=up*sin(angles.y)+(north*cos(angles.x)+east*sin(angles.x))*cos(angles.y);
#endif
    vec2 mapUV=earthUV(geo);
    float footprint=groundDistance*13751./(resolution.y*FOCAL*max(.02,-dot(geo,earthRay))*max(.02,length(geo.xy)));
    vec3 material=vec3(.55);
#if TERRAIN_VIEW != 1
    material=pyramidDay(mapUV,footprint,detailedDay(mapUV,footprint,surfaceAlbedo(mapUV)));
#endif
#if TERRAIN_VIEW != 3
    float direct=max(0.,dot(normal,light))*smoothstep(-.005,.005,dot(geo,light));
    float visibility=direct>0.?terrainLightVisibility(point,light):1.;
    // Deliberate small uniform fill for this diagnostic only; no exposure meter.
    material=pow(pow(material,vec3(2.2))*(.03+direct*visibility),vec3(1./2.2));
#endif
    diagnostic=material;
  }
  gl_FragColor=vec4(diagnostic,1.);
  return;
#endif
  float altitude=tangentHeight/1800.-.052;
  float solidLimb=-.052;
  // The panorama's derivatives must be evaluated before the visibility branch.
  // Its seam filtering is shared with the reference path.
  vec3 galacticLight=milkyWay(earthRay)*galaxyAmount;
  vec3 color=vec3(0.);
  float cssHeight=resolution.y/pixelRatio;
#ifdef LEAN_SHADER_WORK
  if(skyMask>0.){
#endif
  // The same LVLH camera projects the ground, Sun and inertial sky.
  vec3 stars=texture2D(starMap,uv).rgb;
  vec3 catalogLight=mix(pow(stars,vec3(2.2)),stars,starsLinear)${readPreExposed};
  // Add emitted light; the galactic image has no opacity or extinction mask
  // for foreground stars. Camera exposure handles both daytime and nighttime.
  color=pow(vec3(.0015,.002,.0035),vec3(2.2))*${nightScaleGlsl('sky',mode)}+galacticLight+catalogLight;
  for(int i=0;i<5;i++) {
    vec3 body=planets[i].xyz;
    if(dot(body,cameraBasis[2])>0.){
      vec2 sourcePosition=screenPosition(body);
      vec2 delta=(p-sourcePosition)*cssHeight;
      if(dot(delta,delta)<320.*320.)color+=lensPsf(delta,sourcePosition)*pointBrightness(planets[i].w);
    }
  }
  float moonDistance=length(earthRay-moon.xyz);
  float pixel=1./(resolution.y*FOCAL);
  float lunarRadius=moon.w;
  float disk=1.-smoothstep(lunarRadius-pixel,lunarRadius+pixel,moonDistance);
  color*=1.-disk;
  vec2 lunarCenter=screenPosition(moon.xyz);
  float radiusPixels=lunarRadius*cssHeight*FOCAL;
  float lunarField=clamp(length(lunarCenter)/1.25,0.,1.);
  float lunarSupport=46.+43.*lunarField*lunarField;
  // Convolve a resolved illuminated lunar disk with the SAME lens PSF as stars.
  // Its brightness is accumulated in linear light before sensor clipping.
  if(lunarResolved<1. && dot(moon.xyz,cameraBasis[2])>0. && length((p-lunarCenter)*cssHeight)<radiusPixels+lunarSupport) {
    vec3 lunarLight=vec3(0.);
    for(int i=0;i<${LUNAR_SAMPLE_COUNT};i++) {
      vec2 delta=(p-screenPosition(moonSamples[i].xyz))*cssHeight;
      lunarLight+=lensPsf(delta,lunarCenter)*moonSamples[i].w;
    }
    float area=3.141592654*radiusPixels*radiusPixels;
    color+=lunarLight*area/${optics.integral.toFixed(8)}*${PHYSICAL_NIGHT?'lunarDiskGain':'18.*1.000000e0'}*(1.-lunarResolved);
  }
  // Legacy composition encoding, decoded before the linear HDR output.
  color=pow(max(color,vec3(0.)),vec3(1./2.2));
  color*=skyMask;
#ifdef LEAN_SHADER_WORK
  }
#endif
#ifndef SEPARATE_WORLD_PASS
${solarImageShader()}#endif
  bool surfaceLinearReady=false;
  if (skyMask < 1.) {
    float distance=groundDistance>0.?groundDistance:max(0.,-b-sqrt(max(0.,discriminant)));
    vec3 surfacePoint=cameraPosition+earthRay*distance;
    vec3 geo=normalize(surfacePoint);
    vec3 normal=terrainNormal(surfacePoint,distance);
    float solar=dot(geo,sunDirection);
    float direct=max(0.,dot(normal,sunDirection))*smoothstep(-.005,.005,solar);
    float night=cityActivation(geo);
    float twilight=smoothstep(-.12,.0,solar)*(1.-smoothstep(.0,.12,solar));
    float ground=1.-skyMask;
    vec3 original=vec3(0.);
    vec2 mapUV=earthUV(geo);
    // Equirectangular texels narrow with latitude. Without this factor the
    // polar cap selects unresolved tile detail in wedges meeting at the pole.
    float footprint=distance*13751./(resolution.y*FOCAL*max(.02,-dot(geo,earthRay))*max(.02,length(geo.xy)));
#ifdef LEAN_SHADER_WORK
    vec4 mapGrad=surfaceMapGrad(mapUV);
    vec3 albedo=pyramidDay(mapUV,footprint,detailedDay(mapUV,footprint,surfaceMapSampleGrad(surfaceMap,mapUV,mapGrad).rgb));
    float water=terrainReady>.5?terrainWaterMask(mapUV):1.-smoothstep(.01,.065,albedo.g-albedo.b*.65);
#else
    vec3 albedo=pyramidDay(mapUV,footprint,detailedDay(mapUV,footprint,surfaceAlbedo(mapUV)));
    float water=terrainReady>.5?terrainData(mapUV,0.).b:1.-smoothstep(.01,.065,albedo.g-albedo.b*.65);
#endif
#ifdef CLOUD_PROPERTIES
    // The measured day's sea ice, which the day map lacks; footprint counts
    // 86,400-wide day-map texels per pixel.
    float seaIce=water*cloudPropertiesSeaIce(mapUV,log2(max(1.,footprint*cloudMapWidth/86400.)));
    albedo=pow(mix(pow(albedo,vec3(2.2)),CLOUD_PROPERTIES_SEA_ICE,seaIce),vec3(1./2.2));
    water-=seaIce;
#endif
    vec3 surface=vec3(0.);
#ifdef LEAN_SHADER_WORK
    float lamp=night>0.?detailedNight(mapUV,footprint,surfaceMapSampleGrad(nightMap,mapUV,mapGrad).r):0.;
#else
    float lamp=detailedNight(mapUV,footprint,cityEmission(mapUV));
#endif
    float groundShadow=direct>0.?cloudGroundShadow(surfacePoint+sunDirection*.00003)*terrainSunVisibility(surfacePoint):1.;
    vec3 surfaceSunTransmission=sunlightTransmission(surfacePoint,sunDirection);
    vec3 incidentSun=surfaceSunTransmission*vec3(1.,.97,.92);
    // Direct sunlight loses blue to the air. Return the downward portion as
    // diffuse skylight rather than tinting every snowfield with direct Sun alone.
    // This bounded single-scattering estimate vanishes at night and in vacuum.
    float sunHeight=max(0.,solar);
    vec3 skyIrradiance=(vec3(1.)-surfaceSunTransmission)
      *sunHeight*.5*max(0.,dot(normal,geo));
    vec3 dayIrradiance=incidentSun*direct*groundShadow+skyIrradiance;
    surface+=albedo*pow(dayIrradiance*solarIrradiance/3.141592654,vec3(1./2.2));
    surface+=vec3(.024,.026,.036)*twilight;
    vec3 moonDirection=moonDirectionAt(surfacePoint);
    float lunarGeo=dot(geo,moonDirection);
    float lunarDirect=max(0.,dot(normal,moonDirection))*smoothstep(-.005,.005,lunarGeo);
#ifdef LEAN_SHADER_WORK
    vec3 incidentMoon=solar<.08&&(lunarDirect>0.||(water>.001&&lunarGeo>0.))?moonlightAt(surfacePoint):vec3(0.);
    vec3 albedoLinear=solar<.08?pow(albedo,vec3(2.2)):vec3(0.);
#else
    vec3 incidentMoon=solar<.08?moonlightAt(surfacePoint):vec3(0.);
    vec3 albedoLinear=pow(albedo,vec3(2.2));
#endif
    float lunarShadow=solar<.08&&lunarDirect*lunarIrradiance>.0001?cloudShadowAlong(surfacePoint,moonDirection):1.;
    vec3 lunarDiffuse=albedoLinear*incidentMoon*lunarDirect*lunarShadow/3.141592654;
    // Diffuse downwelling light belongs to the emitting atmosphere, not the
    // observer. The same point receives it from every camera altitude.
    bool skyDiffuseNeeded=solar<.08${PHYSICAL_NIGHT?'':'&&water<.999'};
    vec3 nightSky=skyDiffuseNeeded?airglowIrradiance(surfacePoint)+galacticIrradiance(geo)*nightSkyTransmission(surfacePoint):vec3(0.);
    float skyShadow=skyDiffuseNeeded?cloudShadowAlong(surfacePoint,geo):1.;
    // With physical night light the sea returns ~6% of the diffuse sky
    // (Fresnel reflection of a uniform sky plus water-leaving light).
    vec3 skyDiffuse=${PHYSICAL_NIGHT?'mix(albedoLinear,vec3(.06),water)':'albedoLinear'}*nightSky*skyShadow/3.141592654
      *max(0.,dot(normal,geo))${PHYSICAL_NIGHT?'':'*(1.-water)'};
    vec3 reflected=vec3(0.);
    if(water>.001){
#ifdef LEAN_SHADER_WORK
      // Same glints; skip sources that add exactly zero (no Moon in daylight)
      // and evaluate the three sea-state noise fields once for both lights.
      float glintFootprint=distance/(resolution.y*FOCAL*max(.05,-dot(geo,earthRay)));
      bool sunGlinting=dot(geo,sunDirection)>0.;
      bool moonGlinting=max(incidentMoon.r,max(incidentMoon.g,incidentMoon.b))>0.&&lunarGeo>0.;
      if(dot(geo,-earthRay)>0.&&(sunGlinting||moonGlinting)){
        vec3 waveAlong,waveAcross;vec2 waveVariance;
        oceanSurface(geo,glintFootprint,waveAlong,waveAcross,waveVariance);
        if(sunGlinting){
          float sunGlint=oceanGlint(geo,-earthRay,sunDirection,waveAlong,waveAcross,waveVariance)*groundShadow;
          reflected+=incidentSun*sunGlint*solarIrradiance;
        }
        if(moonGlinting){
          float moonGlint=oceanGlint(geo,-earthRay,moonDirection,waveAlong,waveAcross,waveVariance);
          if(moonGlint>.0001)reflected+=incidentMoon*moonGlint*lunarShadow;
        }
      }
#else
      float sunGlint=oceanReflection(geo,-earthRay,sunDirection,distance/(resolution.y*FOCAL*max(.05,-dot(geo,earthRay))))*groundShadow;
      // Incoming sunlight crosses the air before reflection. The existing
      // view integral applies the separate water-to-camera path exactly once.
      reflected+=incidentSun*sunGlint*solarIrradiance;
      // Parallax from the orbital camera to the reflecting water patch.
      float moonGlint=oceanReflection(geo,-earthRay,moonDirection,distance/(resolution.y*FOCAL*max(.05,-dot(geo,earthRay))));
      if(moonGlint>.0001)reflected+=incidentMoon*moonGlint*lunarShadow;
#endif
    }
    // Emission preserves lamp color and contrast. The camera's highlight
    // shoulder, after cloud/air extinction, owns saturation toward white.
    vec3 cityRadiance=vec3(0.);
#ifdef LEAN_SHADER_WORK
    if(night>0.&&lamp>0.){
      float citySignal=cityLightSignal(lamp);
      if(citySignal>0.)cityRadiance=cityLampColor(geo)*citySignal;
    }
    vec3 surfaceLinear=pow(max(surface,vec3(0.)),vec3(2.2))+lunarDiffuse+skyDiffuse+reflected*water+cityRadiance*night;
    if(skyMask<=0.&&mapsReady*surfaceEnabled>=1.){
      color=max(surfaceLinear,vec3(0.));
      surfaceLinearReady=true;
    }else{
      surface=pow(max(surfaceLinear,vec3(0.)),vec3(1./2.2));
      color+=ground*mix(original,surface,mapsReady*surfaceEnabled);
    }
#else
    surface=pow(pow(max(surface,vec3(0.)),vec3(2.2))+lunarDiffuse+skyDiffuse+reflected*water,vec3(1./2.2));
    float citySignal=cityLightSignal(lamp);
    vec3 cityColor=cityLampColor(geo);
    cityRadiance=cityColor*citySignal;
    surface=pow(pow(max(surface,vec3(0.)),vec3(2.2))+cityRadiance*night,vec3(1./2.2));
    color+=ground*mix(original,surface,mapsReady*surfaceEnabled);
#endif
  }

  // Material/exposure grades above retain the accepted photographic response.
  // All subsequent cloud, air and emission compositing stays in linear light.
  if(!surfaceLinearReady)color=pow(max(color,vec3(0.)),vec3(2.2));
#ifdef SEPARATE_WORLD_PASS
#ifdef COMPACT_WORLD_PASS
  // Store the terrain correction, not the full orbital distance. Its small
  // magnitude retains ground precision even when the camera is far away.
  float baseDistance=-b-sqrt(max(0.,discriminant));
  gl_FragColor=vec4(${stored('color')},groundDistance>0.?groundDistance-baseDistance:-2.);
#else
  gl_FragColor=vec4(${stored('color')},groundDistance);
#endif
#else
${volumeCompositeShader()}#endif

}
`;

const fragmentSource=scenePrelude+sceneMain;

// Flatten source rays into one 20x1 parallel pass (1 ray/pixel, single call
// site to lensAirTransmission/lensCloudDepth) plus a tiny 5x1 reduction pass,
// avoiding a nested 16x96 shader loop that dominated cold shader compilation.
const SOURCE_RAY_COUNT=SOLAR_ROWS+4;
const sourceTransmissionFragment=scenePrelude+`
uniform vec4 solarRows[${SOLAR_ROWS}];
void main(){
  float index=floor(gl_FragCoord.x);
  vec3 ray=moon.xyz;
  float weight=1.;
  if(index>3.5){
    weight=0.;
    for(int i=0;i<${SOLAR_ROWS};i++)if(abs(index-float(i+4))<.5){ray=solarRows[i].xyz;weight=solarRows[i].w;}
    if(weight<=0.){gl_FragColor=vec4(0.);return;}
  }else if(index>.5){
    for(int i=0;i<3;i++)if(abs(index-float(i+1))<.5)ray=normalize(cameraBasis*vec3(pointGhosts[i].xy,FOCAL));
  }
  vec3 air=lensAirTransmission(ray);
  // Rays already darker than 1e-6 do not need their clouds traced.
  vec3 trans=max(air.r,max(air.g,air.b))>1e-6?air*exp(-lensCloudDepth(ray)):vec3(0.);
  gl_FragColor=vec4(trans,weight);
}
`;
const sourceTransmissionReduceFragment=`
precision highp float;
uniform sampler2D sourceRays;
void main(){
  float source=floor(gl_FragCoord.x);
  if(source<.5){gl_FragColor=vec4(texture2D(sourceRays,vec2(.5/${SOURCE_RAY_COUNT}. ,.5)).rgb,1.);return;}
  if(source>1.5){gl_FragColor=vec4(texture2D(sourceRays,vec2((source-.5)/${SOURCE_RAY_COUNT}. ,.5)).rgb,1.);return;}
  vec3 light=vec3(0.);
  float weight=0.;
  for(int i=0;i<${SOLAR_ROWS};i++){
    vec4 row=texture2D(sourceRays,vec2((float(i)+4.5)/${SOURCE_RAY_COUNT}. ,.5));
    light+=row.rgb*row.a;
    weight+=row.a;
  }
  gl_FragColor=vec4(weight>0.?light/weight:vec3(0.),1.);
}
`;

// Compile the same volume/optics code independently from terrain and surface
// shading. The intermediate buffer carries linear radiance and exact distance.
const buildVolumeMain=(cloudComposite?:CloudComposite)=>`void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  vec2 p=(uv-.5)*vec2(resolution.x/resolution.y,1.);
  vec3 earthRay=normalize(cameraBasis*normalize(vec3(p,FOCAL)));
  vec4 world=texture2D(worldScene,uv);
  vec3 color=world.rgb${readPreExposed};
  float groundDistance=world.a;
#ifdef COMPACT_WORLD_PASS
  float b=dot(cameraPosition,earthRay);
  float disc=b*b-dot(cameraPosition,cameraPosition)+1.;
  groundDistance=world.a< -1.?-1.:-b-sqrt(max(0.,disc))+world.a;
#endif
  float cssHeight=resolution.y/pixelRatio;
${solarImageShader()}${volumeCompositeShader(cloudComposite)}
}`;
const buildVolumeFragment=(cloudComposite?:CloudComposite)=>scenePrelude+`
uniform sampler2D worldScene;${cloudComposite?'\n'+cloudComposite.declarations:''}
${buildVolumeMain(cloudComposite)}`;
const volumeFragment=buildVolumeFragment();

// One MRT cloud integral per half-resolution pixel. Snap to the sampled world
// texel so terrain depth and the ray agree, including odd framebuffer sizes.
const halfCloudFragment=scenePrelude+`
uniform sampler2D worldScene;
uniform vec2 cloudResolution;
void main(){
  vec2 uv=(floor(gl_FragCoord.xy/cloudResolution*resolution)+.5)/resolution;
  vec2 p=(uv-.5)*vec2(resolution.x/resolution.y,1.);
  vec3 ray=normalize(cameraBasis*normalize(vec3(p,FOCAL)));
  vec4 world=texture2D(worldScene,uv);
  float b=dot(cameraPosition,ray),c=dot(cameraPosition,cameraPosition);
  float groundDistance=world.a< -1.?-1.:-b-sqrt(max(0.,b*b-c+1.))+world.a;
  float transmission=1.,atmosphereDistance=groundDistance;
  vec3 scattered=vec3(0.);
  if(mapsReady*surfaceEnabled>.5)scattered=cloudIntegral(ray,groundDistance,transmission,atmosphereDistance);
  float entry=max(0.,-b-sqrt(max(0.,b*b-c+1.0018835*1.0018835)));
  float depth=groundDistance>0.?atmosphereDistance-groundDistance:
    (transmission<.999?(atmosphereDistance-entry)*(1.-transmission):0.);
  gl_FragData[0]=vec4(${stored('scattered')},transmission);
  gl_FragData[1]=vec4(depth,world.a,0.,1.);
}
`;
const halfCloudVolumeFragment=buildVolumeFragment({
  declarations:cloudReconstructionShaderFor(mode),
  expression:'reconstructClouds(uv,earthRay,groundDistance,color,atmosphereDistance)',
});
return {scenePrelude,fragmentSource,sourceTransmissionFragment,sourceTransmissionReduceFragment,volumeFragment,halfCloudFragment,halfCloudVolumeFragment,buildVolumeFragment,sceneMain,buildVolumeMain};
}
export const sceneShadersFor=perNightMode(mode=>buildSceneShaders(mode));
/** The default program's scene passes. */
export const {scenePrelude,fragmentSource,sourceTransmissionFragment,sourceTransmissionReduceFragment,volumeFragment,halfCloudFragment,halfCloudVolumeFragment}=sceneShadersFor('current');

"""WebGL2 Intel UHD 630 profiler & A/B/A harness for browser-lab CT 106.

Usage via ../proxmox/files/browser-lab/run.py:
  Baseline pass breakdown:
    --script homelab-aba.py --api webgl2 --scenes clouds,day,night,limb --variants profile
  A/B/A comparison (base URL as positional arg, candidate URL in --variants):
    --script homelab-aba.py --api webgl2 --scenes clouds,day,night --variants http://192.168.0.201:4352
"""
import json
import os
import statistics
import sys
import time
from pathlib import Path
from urllib.parse import urlencode
from selenium import webdriver

os.environ.update(XDG_RUNTIME_DIR="/run/browser-lab", WAYLAND_DISPLAY="wayland-0")
browser, base_url, destination = sys.argv[1:4]
selected = sys.argv[4].split(",") if len(sys.argv) > 4 else ["clouds", "day", "night"]
api = os.environ.get("EARTHLIGHT_API", "webgl2")
variant_arg = os.environ.get("EARTHLIGHT_VARIANTS", "profile").strip()
output = Path(destination)
output.mkdir(parents=True, exist_ok=True)

SCENES = {
    "clouds": {"t": 3235.65, "pitch": -25},
    "day": {"t": 3235.65, "pitch": 0},
    "night": {"t": 610.87, "pitch": 0},
    "limb": {"t": 2488.1, "pitch": 0},
    "sunset": {"t": 1520.0, "pitch": -10},
}

STATE_JS = """
const s=document.querySelector('earthlight-explorer'),c=s?.querySelector('canvas');
const g=c?.getContext('webgl2')||c?.getContext('webgl');
const e=g?.getExtension('WEBGL_debug_renderer_info');
return {
  state:{...s?.dataset},
  width:c?.width,
  height:c?.height,
  viewport:[innerWidth,innerHeight,devicePixelRatio],
  visibility:document.visibilityState,
  renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g?.getParameter(g.RENDERER),
  glError:g?.getError()
};
"""

SETTLED_JS = """
const s=document.querySelector('earthlight-explorer');
return !!(s && s.dataset.focus==='sharp' && s.dataset.assetPhase==='settled' &&
  s.dataset.exposure==='settled' &&
  (!s.dataset.cloudLighting || s.dataset.cloudLighting!=='texture' ||
    (s.dataset.cloudLightingReady==='1' && s.dataset.cloudLightingProgress==='0')) &&
  ['dayTiles','nightTiles','cloudTiles','terrainTiles','galaxyTiles'].every(k=>
    !s.dataset[k] || JSON.parse(s.dataset[k]).pending===0));
"""

MEASURE_WHOLE_JS = """
const warmup = arguments[0], count = arguments[1], done = arguments[arguments.length - 1];
(async () => {
  const s = document.querySelector('earthlight-explorer');
  const c = s.querySelector('canvas');
  const g = c.getContext('webgl2') || c.getContext('webgl');
  const native = g.getExtension('EXT_disjoint_timer_query_webgl2');
  const ext = native ? {
    TIME_ELAPSED_EXT: native.TIME_ELAPSED_EXT,
    GPU_DISJOINT_EXT: native.GPU_DISJOINT_EXT,
    QUERY_RESULT_AVAILABLE_EXT: g.QUERY_RESULT_AVAILABLE,
    QUERY_RESULT_EXT: g.QUERY_RESULT,
    createQueryEXT: () => g.createQuery(),
    beginQueryEXT: (t, q) => g.beginQuery(t, q),
    endQueryEXT: t => g.endQuery(t),
    getQueryObjectEXT: (q, k) => g.getQueryParameter(q, k),
    deleteQueryEXT: q => g.deleteQuery(q),
  } : g.getExtension('EXT_disjoint_timer_query');
  if (!ext) throw Error('GPU timer query extension unavailable');

  const draw = g.drawArrays, bind = g.bindFramebuffer;
  const runOne = () => new Promise((resolve, reject) => {
    let target = g.getParameter(g.FRAMEBUFFER_BINDING);
    let q = null, ended = false, cpu = 0, draws = 0;
    const timeout = setTimeout(() => { restore(); reject(Error('GPU frame timeout')); }, 15000);
    const restore = () => { g.drawArrays = draw; g.bindFramebuffer = bind; clearTimeout(timeout); };
    g.bindFramebuffer = function(k, v) {
      if (k === g.FRAMEBUFFER || k === g.DRAW_FRAMEBUFFER) target = v;
      return bind.call(this, k, v);
    };
    g.drawArrays = function(...args) {
      if (!q) { q = ext.createQueryEXT(); ext.beginQueryEXT(ext.TIME_ELAPSED_EXT, q); }
      const t0 = performance.now();
      draw.apply(this, args);
      cpu += performance.now() - t0;
      draws++;
      if (target === null && !ended) {
        ended = true;
        ext.endQueryEXT(ext.TIME_ELAPSED_EXT);
        restore();
        (async () => {
          const deadline = performance.now() + 15000;
          while (!ext.getQueryObjectEXT(q, ext.QUERY_RESULT_AVAILABLE_EXT)) {
            if (performance.now() > deadline) throw Error('GPU query result timeout');
            await new Promise(r => setTimeout(r, 4));
          }
          const disjoint = g.getParameter(ext.GPU_DISJOINT_EXT);
          const ns = Number(ext.getQueryObjectEXT(q, ext.QUERY_RESULT_EXT));
          ext.deleteQueryEXT(q);
          const err = g.getError();
          if (disjoint) throw Error('GPU disjoint');
          if (err) throw Error('WebGL error ' + err);
          resolve({ frameMs: ns / 1e6, cpuDrawMs: cpu, draws });
        })().catch(reject);
      }
    };
    s.querySelector('.explorer-track input').dispatchEvent(new Event('input'));
  });

  const samples = [];
  for (let i = 0; i < warmup + count; i++) {
    const r = await runOne();
    if (i >= warmup) samples.push(r);
  }
  return { samples };
})().then(done, err => done({ error: String(err.stack || err) }));
"""

# Isolated one-query-per-frame pass profiler: never puts two adjacent queries in the same frame!
MEASURE_PASSES_JS = """
const repeats = arguments[0], done = arguments[arguments.length - 1];
(async () => {
  const s = document.querySelector('earthlight-explorer');
  const c = s.querySelector('canvas');
  const g = c.getContext('webgl2') || c.getContext('webgl');
  const native = g.getExtension('EXT_disjoint_timer_query_webgl2');
  const ext = native ? {
    TIME_ELAPSED_EXT: native.TIME_ELAPSED_EXT,
    GPU_DISJOINT_EXT: native.GPU_DISJOINT_EXT,
    QUERY_RESULT_AVAILABLE_EXT: g.QUERY_RESULT_AVAILABLE,
    QUERY_RESULT_EXT: g.QUERY_RESULT,
    createQueryEXT: () => g.createQuery(),
    beginQueryEXT: (t, q) => g.beginQuery(t, q),
    endQueryEXT: t => g.endQuery(t),
    getQueryObjectEXT: (q, k) => g.getQueryParameter(q, k),
    deleteQueryEXT: q => g.deleteQuery(q),
  } : g.getExtension('EXT_disjoint_timer_query');
  if (!ext) throw Error('GPU timer query extension unavailable');

  const classify = src => {
    if (src.includes('cameraHighlights') || src.includes('sensorChannel')) return 'camera-finish';
    if (src.includes('temporalClouds') && !src.includes('reconstructClouds')) return 'temporal-composite';
    if (src.includes('reconstructClouds')) return 'cloud-reconstruct';
    if (src.includes('cloudLighting') && src.includes('cloudShadow')) return 'cloud-lighting-atlas';
    if (src.includes('solarTransmission') && src.includes('atmosphereDistance') && src.includes('cloudVolume')) return 'volume-composite';
    if (src.includes('cloudVolume') && !src.includes('surfaceAlbedo')) return 'cloud-volume';
    if (src.includes('surfaceAlbedo') && src.includes('cityEmission')) return 'world-surface';
    if (src.includes('aurora')) return 'aurora';
    if (src.includes('glare') || src.includes('bloom')) return 'glare-bloom';
    if (src.includes('solarTransmission')) return 'solar-transmission';
    return 'other:' + src.slice(0, 120).replace(/\\s+/g, ' ');
  };

  const draw = g.drawArrays, bind = g.bindFramebuffer;
  const captureTopology = () => new Promise((resolve, reject) => {
    let target = g.getParameter(g.FRAMEBUFFER_BINDING);
    const passes = [];
    const timeout = setTimeout(() => { restore(); reject(Error('topology timeout')); }, 15000);
    const restore = () => { g.drawArrays = draw; g.bindFramebuffer = bind; clearTimeout(timeout); };
    g.bindFramebuffer = function(k, v) {
      if (k === g.FRAMEBUFFER || k === g.DRAW_FRAMEBUFFER) target = v;
      return bind.call(this, k, v);
    };
    g.drawArrays = function(...args) {
      const prog = g.getParameter(g.CURRENT_PROGRAM);
      const shaders = g.getAttachedShaders(prog) || [];
      const frag = shaders.find(sh => g.getShaderParameter(sh, g.SHADER_TYPE) === g.FRAGMENT_SHADER);
      const src = frag ? g.getShaderSource(frag) : '';
      const vp = [...g.getParameter(g.VIEWPORT)];
      passes.push({ index: passes.length, label: classify(src), viewport: vp, toScreen: target === null, fragLen: src.length });
      draw.apply(this, args);
      if (target === null) { restore(); resolve(passes); }
    };
    s.querySelector('.explorer-track input').dispatchEvent(new Event('input'));
  });

  const measureSingleDraw = targetIdx => new Promise((resolve, reject) => {
    let target = g.getParameter(g.FRAMEBUFFER_BINDING);
    let idx = 0, q = null, ended = false;
    const timeout = setTimeout(() => { restore(); reject(Error('pass timeout ' + targetIdx)); }, 15000);
    const restore = () => { g.drawArrays = draw; g.bindFramebuffer = bind; clearTimeout(timeout); };
    g.bindFramebuffer = function(k, v) {
      if (k === g.FRAMEBUFFER || k === g.DRAW_FRAMEBUFFER) target = v;
      return bind.call(this, k, v);
    };
    g.drawArrays = function(...args) {
      const myIdx = idx++;
      if (myIdx === targetIdx) { q = ext.createQueryEXT(); ext.beginQueryEXT(ext.TIME_ELAPSED_EXT, q); }
      draw.apply(this, args);
      if (myIdx === targetIdx) { ext.endQueryEXT(ext.TIME_ELAPSED_EXT); ended = true; }
      if (target === null) {
        restore();
        if (!q) { resolve(null); return; }
        (async () => {
          const deadline = performance.now() + 15000;
          while (!ext.getQueryObjectEXT(q, ext.QUERY_RESULT_AVAILABLE_EXT)) {
            if (performance.now() > deadline) throw Error('pass query timeout');
            await new Promise(r => setTimeout(r, 4));
          }
          const disjoint = g.getParameter(ext.GPU_DISJOINT_EXT);
          const ns = Number(ext.getQueryObjectEXT(q, ext.QUERY_RESULT_EXT));
          ext.deleteQueryEXT(q);
          if (disjoint) throw Error('GPU disjoint');
          resolve(ns / 1e6);
        })().catch(reject);
      }
    };
    s.querySelector('.explorer-track input').dispatchEvent(new Event('input'));
  });

  const topology = await captureTopology();
  const perPass = topology.map(p => ({ ...p, samples: [] }));
  for (let r = 0; r < repeats; r++) {
    for (let k = 0; k < topology.length; k++) {
      const ms = await measureSingleDraw(k);
      if (ms !== null) perPass[k].samples.push(ms);
    }
  }
  return { perPass };
})().then(done, err => done({ error: String(err.stack || err) }));
"""

def open_scene(url_base, scene_name):
    options = webdriver.ChromeOptions()
    for a in ["--ozone-platform=wayland", "--window-size=1280,800", "--disable-dev-shm-usage", "--remote-debugging-pipe"]:
        options.add_argument(a)
    driver = webdriver.Chrome(options=options)
    driver.set_window_size(1280, 800)
    driver.set_page_load_timeout(180)
    driver.set_script_timeout(180)
    params = {
        "api": api,
        "render": "compact",
        "motion": "0",
        "quality": "fixed",
        "epoch": "2026-10-06T01:32:27Z",
        "look-grain": "0",
        "exposure-mode": "manual",
        "exposure-fixed": "0",
        **SCENES[scene_name],
    }
    driver.get(url_base.rstrip("/") + "/?" + urlencode(params))
    started = time.monotonic()
    while time.monotonic() - started < 180:
        if driver.execute_script(SETTLED_JS):
            state = driver.execute_script(STATE_JS)
            if state["state"].get("assetFailures") != "0":
                raise RuntimeError("Asset failures: " + json.dumps(state))
            if not state.get("renderer") or any(x in state["renderer"].lower() for x in ["llvmpipe", "swiftshader", "softpipe"]):
                raise RuntimeError("Software renderer: " + json.dumps(state))
            return driver, state, time.monotonic() - started
        time.sleep(0.5)
    state = driver.execute_script(STATE_JS)
    driver.quit()
    raise RuntimeError("Settlement timeout: " + json.dumps(state))


def run_leg(url_base, scene_name, tag, with_passes=False):
    driver, state, settled_s = open_scene(url_base, scene_name)
    try:
        whole = driver.execute_async_script(MEASURE_WHOLE_JS, 4, 12)
        if "error" in whole:
            raise RuntimeError(whole["error"])
        vals = [s["frameMs"] for s in whole["samples"]]
        med = statistics.median(vals)
        passes_out = None
        if with_passes:
            p = driver.execute_async_script(MEASURE_PASSES_JS, 6)
            if "error" in p:
                raise RuntimeError(p["error"])
            passes_out = [
                {
                    "index": item["index"],
                    "label": item["label"],
                    "viewport": item["viewport"],
                    "toScreen": item["toScreen"],
                    "fragLen": item["fragLen"],
                    "medianMs": statistics.median(item["samples"]) if item["samples"] else None,
                    "samples": item["samples"],
                }
                for item in p["perPass"]
            ]
        # Capture the presented compositor frame (preserveDrawingBuffer is false, so canvas.toDataURL() is black).
        driver.save_screenshot(str(output / f"{scene_name}-{tag}.png"))
        return {
            "scene": scene_name,
            "tag": tag,
            "url": url_base,
            "settledSeconds": round(settled_s, 2),
            "width": state["width"],
            "height": state["height"],
            "renderer": state["renderer"],
            "renderProfile": state["state"].get("renderProfile"),
            "renderScale": state["state"].get("renderScale"),
            "cloudPass": state["state"].get("cloudPass"),
            "cameraPosition": state["state"].get("cameraPosition"),
            "cameraBasis": state["state"].get("cameraBasis"),
            "medianMs": med,
            "minMs": min(vals),
            "maxMs": max(vals),
            "samples": vals,
            "cpuMedianMs": statistics.median([s["cpuDrawMs"] for s in whole["samples"]]),
            "draws": whole["samples"][0]["draws"],
            "passes": passes_out,
        }
    finally:
        driver.quit()


results = {"mode": variant_arg, "api": api, "scenes": {}}
for scene in selected:
    if scene not in SCENES:
        continue
    if variant_arg == "profile":
        leg = run_leg(base_url, scene, "baseline", with_passes=True)
        results["scenes"][scene] = leg
        print(f"PROFILE {scene}: whole={leg['medianMs']:.2f}ms (draws={leg['draws']}, {leg['width']}x{leg['height']})", flush=True)
        for p in leg["passes"]:
            print(f"  pass[{p['index']}] {p['label']} {p['viewport'][2]}x{p['viewport'][3]}: {p['medianMs']:.2f}ms", flush=True)
    else:
        cand_url = variant_arg
        base_a = run_leg(base_url, scene, "baseA", with_passes=False)
        cand = run_leg(cand_url, scene, "cand", with_passes=False)
        base_b = run_leg(base_url, scene, "baseB", with_passes=False)
        for k in ("width", "height", "renderProfile", "cloudPass", "cameraPosition", "cameraBasis"):
            assert base_a[k] == cand[k] == base_b[k], f"Mismatch on {k}: {base_a[k]} vs {cand[k]} vs {base_b[k]}"
        drift_pct = (base_b["medianMs"] - base_a["medianMs"]) / base_a["medianMs"] * 100.0
        save_a = (base_a["medianMs"] - cand["medianMs"]) / base_a["medianMs"] * 100.0
        save_b = (base_b["medianMs"] - cand["medianMs"]) / base_b["medianMs"] * 100.0
        summary = {
            "baseAMs": base_a["medianMs"],
            "candMs": cand["medianMs"],
            "baseBMs": base_b["medianMs"],
            "saveVsAPct": save_a,
            "saveVsBPct": save_b,
            "minSavePct": min(save_a, save_b),
            "driftPct": drift_pct,
            "baseA": base_a,
            "cand": cand,
            "baseB": base_b,
        }
        results["scenes"][scene] = summary
        print(
            f"ABA {scene}: A={base_a['medianMs']:.2f}ms -> Cand={cand['medianMs']:.2f}ms -> B={base_b['medianMs']:.2f}ms | "
            f"save={save_a:+.2f}% / {save_b:+.2f}% (drift={drift_pct:+.2f}%)",
            flush=True,
        )
    (output / "results.json").write_text(json.dumps(results, indent=2) + "\n")

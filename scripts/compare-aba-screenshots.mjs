import {join} from 'node:path';
import sharp from 'sharp';
const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('Usage: diff-intel.mjs <artifactsDir>');
  process.exit(1);
}

async function compare(pathA, pathB) {
  const a = await sharp(pathA).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const b = await sharp(pathB).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    throw new Error(`Size mismatch: ${a.info.width}x${a.info.height} vs ${b.info.width}x${b.info.height}`);
  }
  let sum = 0, max = 0, gt2 = 0, gt8 = 0, brightA = 0, brightB = 0;
  const n = a.info.width * a.info.height;
  for (let i = 0; i < a.data.length; i += 4) {
    brightA += Math.max(a.data[i], a.data[i+1], a.data[i+2]);
    brightB += Math.max(b.data[i], b.data[i+1], b.data[i+2]);
    const dr = Math.abs(a.data[i] - b.data[i]);
    const dg = Math.abs(a.data[i+1] - b.data[i+1]);
    const db = Math.abs(a.data[i+2] - b.data[i+2]);
    const m = Math.max(dr, dg, db);
    sum += (dr + dg + db) / 3;
    if (m > max) max = m;
    if (m > 2) gt2++;
    if (m > 8) gt8++;
  }
  const meanBrightA = brightA / n, meanBrightB = brightB / n;
  if (meanBrightA < 0.2 || meanBrightB < 0.2) {
    throw new Error(`Blank screenshot detected: meanBrightA=${meanBrightA.toFixed(3)}, meanBrightB=${meanBrightB.toFixed(3)}`);
  }
  return {
    mae: sum / n,
    max,
    gt2Pct: (gt2 / n) * 100,
    gt8Pct: (gt8 / n) * 100,
    meanBrightA,
    meanBrightB,
  };
}

for (const scene of ['clouds', 'day', 'night', 'limb']) {
  const candVsA = await compare(join(dir, `${scene}-baseA.png`), join(dir, `${scene}-cand.png`));
  const bVsA = await compare(join(dir, `${scene}-baseA.png`), join(dir, `${scene}-baseB.png`));
  console.log(
    `${scene.padEnd(6)} | candVsA: mae=${candVsA.mae.toFixed(5)} max=${String(candVsA.max).padStart(2)} >2=${candVsA.gt2Pct.toFixed(4)}% >8=${candVsA.gt8Pct.toFixed(4)}%` +
    ` | BvsA: mae=${bVsA.mae.toFixed(5)} max=${String(bVsA.max).padStart(2)} (bright=${candVsA.meanBrightA.toFixed(1)})`
  );
}
process.exit(0);

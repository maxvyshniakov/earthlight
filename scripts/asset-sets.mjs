/** Scene data the tests read (scripts/*.test.mjs), besides the previews kept in
 * Git. CI downloads these and the package's background files instead of the
 * whole release, so a test that reads another file must add it here. */
export const TEST_ASSETS=[
  'earth-clouds-nasa-4096.avif',
  'earth-terrain-4096.dem','earth-terrain-4096-v2.dem','earth-terrain-4096-v3.dem',
  'earth-terrain-8192.dem','earth-terrain-8192-v2.dem','earth-terrain-8192-v3.dem',
  'milky-way.avif','mobile/galaxy-2048.avif','optical-psf-iris9.bin',
  'stars-hyg.bin','stars-hyg-v2.bin','stars-hyg-m5-v2.bin',
  'terrain-tiles/598.png','terrain-tiles/599.png',
];

/** Manifest entries a clean checkout needs to test, build and package. */
export function ciAssets(manifest) {
  const files=new Map(manifest.files.map(file=>[file.path,file]));
  return [...new Set([...TEST_ASSETS,...manifest.background])].map(path=>{
    const file=files.get(path);
    if(!file)throw Error(`Not in the asset manifest: ${path}`);
    return file;
  });
}

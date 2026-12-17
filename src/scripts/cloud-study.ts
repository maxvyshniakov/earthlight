/** The cloud studies (`cloudStudy`, `cloudStudyView`, and the `studyView`
 * shortcut to the MODIS one) are lab comparisons. The measured clouds' data is
 * never published, so the public explorer turns them off
 * (`PUBLIC_EARTHLIGHT_CLOUD_STUDY=off`, scripts/build-app.mjs); the development
 * server and an ordinary build keep them. */
export const CLOUD_STUDY_PARAMS=['cloudStudy','cloudStudyView','studyView'] as const;

/** The same address without a cloud study, or null when it names none. */
export function withoutCloudStudy(address:string):URL|null {
  const url=new URL(address);
  const named=CLOUD_STUDY_PARAMS.filter(key=>url.searchParams.has(key));
  for(const key of named)url.searchParams.delete(key);
  return named.length?url:null;
}

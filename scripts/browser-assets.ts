// Runs after vite build. A missing model only turns the resume match off on
// this build (the page says so), so it never fails the build. Local builds
// have no data/model unless the refresh has been run.
import { copyBrowserAssets } from '../server/browser-assets';

const report = copyBrowserAssets('dist/client');
console.log(JSON.stringify({ browserAssets: report }));
if (!report.model) console.warn('The resume match model was not copied into the site, so the match page will report it as unavailable.');

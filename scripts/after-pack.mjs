// Hook `afterPack` de electron-builder: el ffmpeg libre y el fichero con el `appId` de esta build.
import replaceWithFreeFfmpeg from './after-pack-free-ffmpeg.mjs';
import { writeAppIdFile } from './lib/appIdFile.mjs';

export default async function afterPack(context) {
  await replaceWithFreeFfmpeg(context);
  const file = writeAppIdFile(context.packager.getResourcesDir(context.appOutDir), context.packager.appInfo.id);
  console.log(`[app-id] ${context.packager.appInfo.id} -> ${file}`);
}

import { addAsset, importFile } from './store';

/** Brings a finished picture from the photo editor into the video project. */
export async function addToVideo(blob: Blob, name: string) {
  addAsset(await importFile({ blob, name }));
}

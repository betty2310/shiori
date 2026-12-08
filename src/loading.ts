/**
 * The page's entry. The loading screen is plain HTML, so it shows from the first paint.
 * This small module downloads the VRM with real progress while the 3D code (main.ts with
 * three.js and three-vrm, a separate chunk) loads in parallel, then main.ts parses the file
 * and calls finishLoading() after the first frame.
 */

/** Size of public/models/shiori.vrm in bytes, set at build time (vite.config.ts). */
declare const __MODEL_BYTES__: number;

const DEFAULT_MODEL = 'models/shiori.vrm';
// ?vrm=<url> loads another VRM file instead of public/models/shiori.vrm.
export const modelUrl = new URLSearchParams(location.search).get('vrm') ?? DEFAULT_MODEL;

const loader = document.querySelector<HTMLElement>('#loader')!;
const title = loader.querySelector<HTMLElement>('.loader-title')!;
const bar = loader.querySelector<HTMLElement>('.loader-bar')!;
const fill = bar.querySelector<HTMLElement>('span')!;
const detail = loader.querySelector<HTMLElement>('.loader-detail')!;
const retry = loader.querySelector<HTMLButtonElement>('.loader-retry')!;

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

function show(stage: 'download' | 'prepare' | 'error', heading: string, text: string) {
  loader.dataset.stage = stage;
  title.textContent = heading;
  detail.textContent = text;
  retry.hidden = stage !== 'error';
  bar.hidden = stage === 'error';
}

function showProgress(loaded: number, total: number) {
  // A file that grew since the build (or a stale cache) can pass the expected size.
  const known = total > 0 && loaded <= total;
  bar.classList.toggle('is-indeterminate', !known);
  if (known) {
    const percent = Math.floor((loaded / total) * 100);
    fill.style.transform = `scaleX(${loaded / total})`;
    bar.setAttribute('aria-valuenow', String(percent));
    detail.textContent = `${mb(loaded)} / ${mb(total)} MB · ${percent}%`;
  } else {
    bar.removeAttribute('aria-valuenow');
    detail.textContent = `${mb(loaded)} MB`;
  }
}

/** Shows the error and resolves when the visitor presses retry. */
function showError(error: unknown): Promise<void> {
  console.warn('Shiori failed to load:', error);
  const reason = error instanceof Error ? error.message : String(error);
  const offline = !navigator.onLine ? 'You are offline. ' : '';
  show('error', 'Could not load Shiori', `${offline}Check your network connection and try again. (${reason})`);
  retry.focus();
  return new Promise((resolve) => retry.addEventListener('click', () => resolve(), { once: true }));
}

async function download(url: string): Promise<ArrayBuffer> {
  show('download', 'Loading Shiori…', '');
  showProgress(0, 0);
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  // GitHub Pages gzips the file: then Content-Length is the compressed size, but the stream gives
  // decompressed bytes. So the progress uses the size from the build for the default model.
  const length = Number(response.headers.get('content-length'));
  const total = !response.headers.has('content-encoding') && length > 0 ? length : url === DEFAULT_MODEL ? __MODEL_BYTES__ : 0;

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    showProgress(loaded, total);
  }
  const data = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return data.buffer;
}

/** Downloads the model; after a failure it waits for retry and downloads again. */
async function downloadModel(): Promise<ArrayBuffer> {
  for (;;) {
    try {
      const data = await download(modelUrl);
      show('prepare', 'Preparing Shiori…', 'Building the 3D model');
      return data;
    } catch (error) {
      await showError(error);
    }
  }
}

/** The VRM file. main.ts awaits it. */
export const model = downloadModel();

/** Hides the loading screen; main.ts calls it after the first frame of the model. */
export function finishLoading() {
  document.body.classList.remove('is-loading');
  loader.classList.add('is-done');
  // After the 320 ms fade in style.css.
  setTimeout(() => (loader.hidden = true), 400);
}

// The 3D code. If it fails (a chunk did not download, the file does not parse, no WebGL),
// retry reloads the page: a module that failed cannot run again.
import('./main').catch(async (error) => {
  await showError(error);
  location.reload();
});

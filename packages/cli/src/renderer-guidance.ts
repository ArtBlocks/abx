import type {ServiceDescriptor} from '@artblocks/abx-sdk';

type ManagedRender = NonNullable<ServiceDescriptor['render']>;

/** Where a creator publishes renders produced on their own infrastructure. */
export const PUBLISH_EXTERNAL_RENDERS_DOCS = 'https://docs.abx.io/docs/protocol/effects#publishing-externally-rendered-outputs';

/** The declared page-load limit, as a sentence. Empty when the service did not declare one. */
function loadLimitSentence(load: number | undefined): string {
  return load === undefined
    ? ''
    : `The page must finish loading (DOMContentLoaded, including synchronous script work) within ${load}ms; render.captureDelay starts after that and does not extend it.`;
}

export function managedRendererConstraintNote(render: ManagedRender | null | undefined): string | null {
  if (!render?.attached) return null;
  const load = loadLimitSentence(render.constraints?.maxLoadMs);
  if (render.constraints?.hardwareAcceleration !== false) return load || null;
  const delay = render.constraints.maxCaptureDelayMs;
  return (
    `This managed renderer is CPU/headless: GPU/WebGL hardware acceleration is unavailable. ` +
    `Software-compatible projects can use render.captureDelay${delay !== undefined ? ` up to ${delay}ms` : ''}; ` +
    `projects that require GPU acceleration need a GPU-capable effects worker.` +
    (load ? ` ${load}` : '')
  );
}

export function renderFailureGuidance(render: ManagedRender | null | undefined): string {
  const delay = render?.constraints?.maxCaptureDelayMs;
  const load = render?.constraints?.maxLoadMs;
  const gpu = render?.constraints?.hardwareAcceleration === false
    ? ' This managed renderer explicitly has no GPU/WebGL hardware acceleration; use a GPU-capable effects worker if the project requires it.'
    : ' If the project requires GPU/WebGL hardware acceleration, use a GPU-capable effects worker.';
  return (
    `A missing or failed thumbnail can mean the page did not call abx.done()` +
    `${load !== undefined ? `, the page took longer than ${load}ms to load (render.captureDelay does not extend that)` : ''}, capture needs more time` +
    `${delay !== undefined ? ` (render.captureDelay supports up to ${delay}ms here)` : ' (try a larger render.captureDelay)'}, or the browser could not render the project.` +
    gpu
  );
}

/**
 * The per-token fix shown next to a FAILED render in `abx verify --remote`.
 *
 * `abx render --force --remote` renders on this machine and publishes through the remote's
 * credentialed control plane, so it only helps someone holding that remote's token (and a backend
 * that can publish a URL). Interpret the managed renderer's fixed failure messages when available.
 * Other providers and older status records may omit retry information.
 */
export function failedRenderHint(opts: {
  address: string;
  tokenId: string;
  /** How to name the remote on the command line (`abx`, a named remote, or its URL). */
  remoteLabel: string;
  hasToken: boolean;
  managedRender: ManagedRender | null | undefined;
  error?: string;
}): string {
  const rerender = `abx render ${opts.address} ${opts.tokenId} --force --remote ${opts.remoteLabel}`;
  if (!opts.managedRender?.attached) return `fix, then \`${rerender}\``;
  const error = opts.error ?? '';
  const terminal = / \(terminal after [1-9]\d* attempts\)$/.exec(error);
  const retryScheduled = error.endsWith(' (retry scheduled)');
  const reason = error.replace(/ \((?:terminal after [1-9]\d* attempts|retry scheduled)\)$/, '');
  const retry = terminal
    ? 'Automatic retries have stopped for these inputs.'
    : retryScheduled
      ? 'The renderer scheduled another attempt.'
      : 'Check the renderer status for retry information.';
  const load = opts.managedRender.constraints?.maxLoadMs;
  let advice = '';
  if (reason === 'the page exceeded the navigation time budget') {
    advice = load === undefined
      ? ' Reduce the work before DOMContentLoaded. A longer capture delay does not change the navigation deadline.'
      : ` Reduce the work before DOMContentLoaded to fit the ${load}ms load limit. A longer capture delay does not change the navigation deadline.`;
  } else if (reason === 'render exceeded the time budget' || reason === 'render_timeout') {
    advice = ' Check which phase timed out before tuning the page or capture settings.';
  } else if (reason === 'WebGL/GPU hardware acceleration is unavailable in the hosted renderer') {
    advice = ' Use a GPU-capable effects worker or adapt the project for software rendering.';
  }
  return (
    `${retry}${advice} You can publish your own render` +
    `${opts.hasToken ? ` (\`${rerender}\` with a backend that can publish a URL)` : ''}: ${PUBLISH_EXTERNAL_RENDERS_DOCS}`
  );
}

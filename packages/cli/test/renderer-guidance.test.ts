// The words `abx remote` and `abx verify --remote` print about a service's render limits. Pure: the
// descriptor-driven end-to-end runs live in remote-render-constraints and verify-remote-integrity.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  failedRenderHint,
  managedRendererConstraintNote,
  PUBLISH_EXTERNAL_RENDERS_DOCS,
  renderFailureGuidance,
} from '../src/renderer-guidance.js';

const ADDR = '0xb5D472600107a56c0A36838FFf7030A864439a30';
const managed = (constraints: Record<string, unknown>) => ({attached: true, effects: null, constraints});

test('the constraint note states the load limit only when the service declares one', () => {
  const declared = managedRendererConstraintNote(managed({hardwareAcceleration: false, maxCaptureDelayMs: 45_000, maxLoadMs: 30_000}));
  assert.match(declared ?? '', /render\.captureDelay up to 45000ms/);
  assert.match(declared ?? '', /within 30000ms; render\.captureDelay starts after that and does not extend it/);
  const older = managedRendererConstraintNote(managed({hardwareAcceleration: false, maxCaptureDelayMs: 45_000}));
  assert.doesNotMatch(older ?? '', /finish loading/);
  // A GPU-capable (or silent) service still reports a declared load limit, and nothing otherwise.
  assert.match(managedRendererConstraintNote(managed({maxLoadMs: 20_000})) ?? '', /within 20000ms/);
  assert.equal(managedRendererConstraintNote(managed({})), null);
});

test('the failure guidance names the load clock separately from the capture delay', () => {
  const g = renderFailureGuidance(managed({hardwareAcceleration: false, maxCaptureDelayMs: 45_000, maxLoadMs: 30_000}));
  assert.match(g, /longer than 30000ms to load \(render\.captureDelay does not extend that\)/);
  assert.match(g, /render\.captureDelay supports up to 45000ms here/);
  assert.doesNotMatch(renderFailureGuidance(managed({maxCaptureDelayMs: 45_000})), /ms to load/);
});

test('a managed failed render without the token points at publishing your own render, not a command', () => {
  const hint = failedRenderHint({
    address: ADDR,
    tokenId: '0',
    remoteLabel: 'abx',
    hasToken: false,
    error: 'the page exceeded the navigation time budget (retry scheduled)',
    managedRender: managed({hardwareAcceleration: false, maxCaptureDelayMs: 45_000, maxLoadMs: 30_000}),
  });
  assert.doesNotMatch(hint, /--force --remote/);
  assert.match(hint, /scheduled another attempt/);
  assert.match(hint, /fit the 30000ms load limit/);
  assert.ok(hint.endsWith(`publish your own render: ${PUBLISH_EXTERNAL_RENDERS_DOCS}`));
});

test('an older managed service omits the undeclared limit', () => {
  const hint = failedRenderHint({address: ADDR, tokenId: '0', remoteLabel: 'abx', hasToken: false, error: 'the page exceeded the navigation time budget', managedRender: managed({maxCaptureDelayMs: 45_000})});
  assert.match(hint, /Reduce the work before DOMContentLoaded/);
});

test('a managed token holder gets the re-render command as the publish-your-own path', () => {
  const hint = failedRenderHint({address: ADDR, tokenId: '3', remoteLabel: 'abx', hasToken: true, error: 'render exceeded the time budget (retry scheduled)', managedRender: managed({maxLoadMs: 30_000})});
  assert.match(hint, new RegExp(`\`abx render ${ADDR} 3 --force --remote abx\` with a backend that can publish a URL`));
  assert.match(hint, /scheduled another attempt/);
});

test('a terminal GPU failure directs creators to GPU-capable rendering', () => {
  const hint = failedRenderHint({
    address: ADDR,
    tokenId: '3',
    remoteLabel: 'abx',
    hasToken: false,
    error: 'WebGL/GPU hardware acceleration is unavailable in the hosted renderer (terminal after 5 attempts)',
    managedRender: managed({maxLoadMs: 30_000}),
  });
  assert.match(hint, /Automatic retries have stopped for these inputs/);
  assert.match(hint, /GPU-capable effects worker/);
  assert.doesNotMatch(hint, /load limit|capture delay|scheduled|--force --remote/i);
});

test('a legacy timeout does not identify a phase or promise a retry', () => {
  const hint = failedRenderHint({
    address: ADDR,
    tokenId: '3',
    remoteLabel: 'abx',
    hasToken: false,
    error: 'render exceeded the time budget',
    managedRender: managed({maxLoadMs: 30_000}),
  });
  assert.match(hint, /Check the renderer status for retry information/);
  assert.match(hint, /Check which phase timed out/);
  assert.doesNotMatch(hint, /load limit|scheduled/);
});

test('a remote with no managed renderer keeps the re-render hint', () => {
  const url = 'https://node.example';
  for (const managedRender of [undefined, {attached: false, effects: null}]) {
    assert.equal(
      failedRenderHint({address: ADDR, tokenId: '0', remoteLabel: url, hasToken: true, managedRender}),
      `fix, then \`abx render ${ADDR} 0 --force --remote ${url}\``,
    );
  }
});

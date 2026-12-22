// `contentTypeFromPath` is a pure extension-map lookup with no storage-backend dependency. Storage keeps
// re-exporting it unchanged (see packages/cli/test/attach.test.ts for coverage exercising that
// re-export path specifically).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {contentTypeFromPath} from '../src/mime.ts';

test('contentTypeFromPath: known extensions map, case-insensitively', () => {
  assert.equal(contentTypeFromPath('a.PNG'), 'image/png');
  assert.equal(contentTypeFromPath('song.flac'), 'audio/flac');
  assert.equal(contentTypeFromPath('cert.pdf'), 'application/pdf');
  assert.equal(contentTypeFromPath('readme.md'), 'text/markdown; charset=utf-8');
  assert.equal(contentTypeFromPath('ipfs://QmDir/master.tiff'), 'image/tiff');
});

test('contentTypeFromPath: no extension or an unknown one → the honest floor', () => {
  assert.equal(contentTypeFromPath('QmNoExtension'), 'application/octet-stream');
  assert.equal(contentTypeFromPath('archive.rar'), 'application/octet-stream');
  assert.equal(contentTypeFromPath('ipfs://QmDir/png'), 'application/octet-stream');
  assert.equal(contentTypeFromPath('ipfs://QmDir/v1.2/readme'), 'application/octet-stream');
});

test('contentTypeFromPath: a URL query or fragment does not hide the extension', () => {
  assert.equal(contentTypeFromPath('https://cdn.example/art.png?v=2'), 'image/png');
  assert.equal(contentTypeFromPath('https://host/coa.pdf#page=2'), 'application/pdf');
  assert.equal(contentTypeFromPath('https://host/render/1.json?w=1200#x'), 'application/json');
});

test('contentTypeFromPath: a local path keeps `?` and `#` in the file name', () => {
  assert.equal(contentTypeFromPath('/art/edition#1.png'), 'image/png');
  assert.equal(contentTypeFromPath('C:\\art.v2\\master.tiff'), 'image/tiff');
  assert.equal(contentTypeFromPath('C:\\art.v2\\notes'), 'application/octet-stream');
});

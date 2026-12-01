import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PRIOR_CANONICAL_GENERATORS, resolveGenerator} from '@artblocks/abx-sdk';
import {onChainSingletonHints} from '../src/commands/project.js';

const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
const SEPOLIA = 11155111;
const base = {chain: 'sepolia', chainId: SEPOLIA, address: '0x00000000000000000000000000000000000000aa'};

// The narrowed hint: "same documents, repoint" is a fact only for the PREVIOUS canonical generation.

test('the previous canonical generator gets the repoint hint, naming the current generator', () => {
  const [g] = onChainSingletonHints({...base, generatorCurrent: false, generatorPrior: true, rendererCurrent: null, rendererPrior: false});
  const text = plain(g.text);
  assert.match(text, /PREVIOUS canonical/);
  assert.match(text, /same documents/);
  assert.ok(text.includes(`--value ${resolveGenerator(SEPOLIA)}`), 'names the current generator');
  assert.ok(PRIOR_CANONICAL_GENERATORS[SEPOLIA], 'a prior generator is recorded for the chain');
});

test('a custom field renderer gets neither a repoint suggestion nor a "same documents" claim', () => {
  const [g] = onChainSingletonHints({...base, generatorCurrent: false, generatorPrior: false, rendererCurrent: null, rendererPrior: false});
  const text = plain(g.text);
  assert.match(text, /not a canonical ABX generator/);
  assert.doesNotMatch(text, /set-field|repoint|same documents|same bytes/i);
});

test('current pointers report current; an unshipped chain says nothing about the generator', () => {
  const hints = onChainSingletonHints({...base, generatorCurrent: true, generatorPrior: false, rendererCurrent: true, rendererPrior: false});
  assert.deepEqual(hints.map((h) => h.level), ['ok', 'ok']);
  assert.equal(onChainSingletonHints({...base, generatorCurrent: null, generatorPrior: false, rendererCurrent: null, rendererPrior: false}).length, 0);
});

test('only the spec v12 renderer gets the repoint hint; a custom renderer gets no command and no "same bytes"', () => {
  const [prior] = onChainSingletonHints({...base, generatorCurrent: null, generatorPrior: false, rendererCurrent: false, rendererPrior: true});
  assert.match(plain(prior.text), /PREVIOUS canonical one \(spec v12\).*same bytes/);
  assert.ok(plain(prior.text).includes(`abx set-renderer ${base.address}`), 'the prior renderer is told how to repoint');
  const [other] = onChainSingletonHints({...base, generatorCurrent: null, generatorPrior: false, rendererCurrent: false, rendererPrior: false});
  assert.doesNotMatch(plain(other.text), /same bytes|same documents/);
  assert.doesNotMatch(plain(other.text), /set-renderer|set-field|repoint/i, 'no repoint command for a custom renderer');
});

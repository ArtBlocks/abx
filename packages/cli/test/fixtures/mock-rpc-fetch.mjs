// Preloaded into a spawned CLI (`node --import <this file> …`): answers JSON-RPC over `fetch` so a
// deploy dry-run needs no network and no local port. Answers the chain id, code/balance/gas lookups
// and the factory's `predictDeterministicAddress`; REVERTS every other call, which is how a real
// transfer validator answers the probe's unknown-selector call (so `--721c recommended` probes "ok").
const PREDICT_SELECTOR = '0x5414dff0'; // predictDeterministicAddress(bytes32)
const CLONE_WORD = '0x' + '0'.repeat(62) + '22';
const realFetch = globalThis.fetch;
if (process.env.ABX_TEST_CONFIRM === '1') {
  Object.defineProperty(process.stdin, 'isTTY', {value: true});
}

function answer(req) {
  const {id, method, params} = req;
  let result;
  if (method === 'eth_chainId') result = '0xaa36a7'; // sepolia
  else if (method === 'eth_getCode') result = '0x01';
  else if (method === 'eth_getBalance') result = '0x0';
  else if (method === 'eth_gasPrice') result = '0x2';
  else if (method === 'eth_estimateGas') result = '0x493e0';
  else if (method === 'eth_call') {
    const data = params[0].data ?? params[0].input ?? '0x';
    if (data.slice(0, 10) === PREDICT_SELECTOR) result = CLONE_WORD;
  }
  return result === undefined
    ? {jsonrpc: '2.0', id, error: {code: 3, message: 'execution reverted'}}
    : {jsonrpc: '2.0', id, result};
}

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (new URL(url).origin !== 'http://rpc.mock.invalid') return realFetch(input, init);
  const body = JSON.parse(String(init?.body ?? '{}'));
  const out = Array.isArray(body) ? body.map(answer) : answer(body);
  return new Response(JSON.stringify(out), {status: 200, headers: {'content-type': 'application/json'}});
};

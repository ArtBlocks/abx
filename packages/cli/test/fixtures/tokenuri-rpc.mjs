import {encodeAbiParameters, toFunctionSelector} from 'viem';

const {edition, response, code} = JSON.parse(process.env.ABX_TEST_TOKENURI);
const endpoint = process.env.ABX_RPC_URLS_BASE_SEPOLIA;
const error = (code, message) => ({error: {code, message}});

function answer({id, method, params}) {
  let payload;
  if (method === 'eth_chainId') payload = {result: '0x14a34'};
  if (method === 'eth_getCode') {
    payload = code === null ? error(-32602, 'private-provider-details') : {result: code};
  }
  if (method === 'eth_call') {
    const selector = params[0].data.slice(0, 10);
    if (selector === toFunctionSelector('supportsInterface(bytes4)')) {
      payload = {result: encodeAbiParameters([{type: 'bool'}], [edition])};
    } else if (selector === toFunctionSelector(edition ? 'uri(uint256)' : 'tokenURI(uint256)')) {
      payload = typeof response === 'string'
        ? {result: encodeAbiParameters([{type: 'string'}], [response])}
        : {error: response};
    }
  }
  return {jsonrpc: '2.0', id, ...(payload ?? error(-32601, 'unexpected mock request'))};
}

globalThis.fetch = async (input, init) => {
  if (String(input?.url ?? input) !== endpoint) throw new Error('Unexpected mock endpoint');
  const body = JSON.parse(init.body);
  const result = Array.isArray(body) ? body.map(answer) : answer(body);
  return Response.json(result);
};

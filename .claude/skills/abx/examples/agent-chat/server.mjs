import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';

const [configPath] = process.argv.slice(2);
if (!configPath) throw new Error('Usage: node server.mjs agents.json');

const agents = new Map();
const config = JSON.parse(readFileSync(configPath, 'utf8'));
if (!Array.isArray(config) || config.length === 0) throw new Error('Configure at least one agent.');
for (const {chainId, collection, tokenId, name, systemPrompt} of config) {
  if (typeof chainId !== 'string' || !/^[1-9]\d*$/.test(chainId) ||
      typeof collection !== 'string' || !/^0x[0-9a-f]{40}$/i.test(collection) ||
      typeof tokenId !== 'string' || !/^(0|[1-9]\d*)$/.test(tokenId) ||
      typeof name !== 'string' || !name.trim() ||
      typeof systemPrompt !== 'string' || !systemPrompt.trim()) {
    throw new Error('Each agent needs decimal chainId and tokenId strings, collection, name, and systemPrompt.');
  }
  const path = `/chat/${chainId}/${collection.toLowerCase()}/${tokenId}`;
  if (agents.has(path)) throw new Error('Duplicate agent route ' + path);
  agents.set(path, {name, systemPrompt});
}

const endpoint = new URL(process.env.ABX_CHAT_MODEL_URL ?? 'http://127.0.0.1:11434/v1/chat/completions');
if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
  throw new Error('Set ABX_CHAT_MODEL_URL to an HTTP(S) model endpoint without embedded credentials.');
}
const model = process.env.ABX_CHAT_MODEL ?? 'smollm2:135m';
// The optional key authenticates this server to the model provider.
const modelApiKey = process.env.ABX_CHAT_MODEL_API_KEY;
const port = Number(process.env.ABX_CHAT_PORT ?? 3000);
const messageLimit = 2000;
const bodyLimit = 24_000;
// Every NFT route shares these concurrent request slots. Apply per-client rate limits at the proxy.
const maxConcurrentModelRequests = 4;
let inFlightModelRequests = 0;

const htmlEntities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const escapeHtml = (text) => text.replace(/[&<>"']/g, (character) => htmlEntities[character]);

function page(response, status, title, content) {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  });
  response.end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 1rem/1.5 system-ui; max-width: 38rem; margin: 3rem auto; padding: 0 1rem; }
  label, textarea { display: block; }
  textarea { box-sizing: border-box; width: 100%; margin: .5rem 0; font: inherit; }
  button { font: inherit; }
  .reply { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
<main><h1>${escapeHtml(title)}</h1>${content}</main>
</html>`);
}

function chatPage(response, agent, status = 200, question = '', reply = '') {
  const answer = reply
    ? `<h2>${status === 200 ? 'Reply' : 'Could not reply'}</h2><p class="reply">${escapeHtml(reply)}</p>`
    : '';
  page(response, status, agent.name, `
<form method="post">
  <label for="message">Message</label>
  <textarea id="message" name="message" rows="5" required maxlength="${messageLimit}">${escapeHtml(question)}</textarea>
  <button type="submit">Send</button>
</form>${answer}`);
}

async function complete(agent, message) {
  const result = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(modelApiKey ? {authorization: 'Bearer ' + modelApiKey} : {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({
      model, stream: false, max_tokens: 256,
      messages: [
        {role: 'system', content: agent.systemPrompt},
        {role: 'user', content: message},
      ],
    }),
  });
  if (!result.ok) throw new Error('Model request failed.');
  const data = await result.json();
  const reply = data.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) throw new Error('Model reply was empty.');
  return reply;
}

// Anyone who can reach this listener can chat. Put any visitor authentication at the proxy.
const server = createServer({requestTimeout: 15_000}, async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname.toLowerCase();
    if (request.method === 'GET' && path === '/') {
      const links = [...agents].map(([route, {name}]) => `<li><a href="${route}">${escapeHtml(name)}</a></li>`);
      return page(response, 200, 'Agent chat', `<ul>${links.join('')}</ul>`);
    }
    const agent = agents.get(path);
    if (!agent) return page(response, 404, 'Agent not found', '');
    if (request.method === 'GET') return chatPage(response, agent);
    if (request.method !== 'POST') {
      response.setHeader('allow', 'GET, POST');
      return chatPage(response, agent, 405, '', 'Use GET or POST.');
    }
    // Block cross-site browser form submissions. Direct clients can still submit messages.
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      return chatPage(response, agent, 403, '', 'Open the chat page to send a message.');
    }
    if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
      return chatPage(response, agent, 415, '', 'Send a URL-encoded message field.');
    }

    const chunks = [];
    let size = 0;
    for await (const chunk of request.iterator({destroyOnReturn: false})) {
      size += chunk.length;
      if (size > bodyLimit) {
        response.setHeader('connection', 'close');
        return chatPage(response, agent, 413, '', 'The message is too large.');
      }
      chunks.push(chunk);
    }
    const message = new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('message')?.trim();
    if (!message || message.length > messageLimit) {
      return chatPage(response, agent, 400, '', 'Enter a message of up to 2,000 characters.');
    }
    if (inFlightModelRequests >= maxConcurrentModelRequests) {
      return chatPage(response, agent, 503, message, 'The chat service is busy. Try again shortly.');
    }

    inFlightModelRequests++;
    try {
      chatPage(response, agent, 200, message, await complete(agent, message));
    } catch {
      chatPage(response, agent, 502, message, 'Check that the model server is running and the model is available.');
    } finally {
      inFlightModelRequests--;
    }
  } catch {
    if (!response.headersSent) page(response, 400, 'Invalid request', '');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('Agent chat at http://127.0.0.1:' + server.address().port);
});

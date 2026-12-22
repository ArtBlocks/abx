import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {test} from 'node:test';

const example = resolve(import.meta.dirname, '../../../.claude/skills/abx/examples/agent-chat');
const agents = JSON.parse(readFileSync(resolve(example, 'agents.json'), 'utf8')) as {
  chainId: string; collection: string; tokenId: string; name: string; systemPrompt: string;
}[];

test('one chat server sends each NFT persona to the same model', {timeout: 15_000}, async (t) => {
  const requests: {path?: string; authorization?: string; body: unknown}[] = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({
      path: request.url,
      authorization: request.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
    });
    const reply = requests.length === 1 ? '<first reply>' : 'Second reply';
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({choices: [{message: {content: reply}}]}));
  });
  t.after(() => {
    upstream.closeAllConnections();
    return new Promise<void>((done) => upstream.close(() => done()));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const modelUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1/chat/completions`;

  const chat = spawn(process.execPath, ['server.mjs', 'agents.json'], {
    cwd: example,
    env: {
      ABX_CHAT_PORT: '0',
      ABX_CHAT_MODEL_URL: modelUrl,
      ABX_CHAT_MODEL: 'one-model',
      ABX_CHAT_MODEL_API_KEY: 'fixture-token',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => {
    if (chat.exitCode !== null || chat.signalCode !== null) return;
    const exited = once(chat, 'exit');
    chat.kill();
    return exited;
  });
  const output = createInterface({input: chat.stdout});
  const [line] = await once(output, 'line', {signal: AbortSignal.timeout(5000)});
  output.close();
  const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin);

  const message = 'What should I do with <digital art>?';
  const post = (url: string, text = message) => fetch(url, {
    method: 'POST', body: new URLSearchParams({message: text}), signal: AbortSignal.timeout(5000),
  });
  const urls = agents.map(({chainId, collection, tokenId}) => `${origin}/chat/${chainId}/${collection}/${tokenId}`);
  for (const [index, url] of urls.entries()) {
    const result = await fetch(url);
    assert.equal(result.status, 200);
    const page = await result.text();
    assert.ok(page.includes(`<h1>${agents[index].name}</h1>`));
    assert.doesNotMatch(page, /fixture-token|You are /);
    const reply = await post(url);
    assert.equal(reply.status, 200);
    const html = await reply.text();
    assert.match(html, /&lt;digital art&gt;/);
    assert.ok(html.includes(index === 0 ? '&lt;first reply&gt;' : 'Second reply'));
    assert.doesNotMatch(html, /<first reply>|fixture-token/);
  }

  assert.equal((await post(urls[0].replace('/11155111/', '/1/'))).status, 404);
  assert.equal((await post(urls[0], '')).status, 400);
  assert.equal((await post(urls[0], 'x'.repeat(24_001))).status, 413);
  assert.deepEqual(requests, agents.map(({systemPrompt}) => ({
    path: '/v1/chat/completions',
    authorization: 'Bearer fixture-token',
    body: {
      model: 'one-model', stream: false, max_tokens: 256,
      messages: [{role: 'system', content: systemPrompt}, {role: 'user', content: message}],
    },
  })));
});

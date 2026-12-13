// Fake Anthropic Messages API for `gon selftest`: lets the real Claude Code binary run scripted turns
// with no account and no cost. Control endpoints: POST /__script {main, sub, ctxBase}, GET /__log.
// Requests are classified by markers in their first user message: the -p prompt carries MAIN_MARK,
// subagent prompts carry SUB_MARK; anything without tools (titles, summaries) gets a short text reply.
import http from 'node:http';

const MAIN_MARK = 'SELFTEST-MAIN';
const SUB_MARK = 'SELFTEST-SUB';
let script = { main: [], sub: [], ctxBase: 0 };
let mainStep = 0;
let subStep = 0;
let log = [];
let n = 0;

const firstUserText = (messages = []) => {
  const m = messages.find((x) => x.role === 'user');
  if (!m) return '';
  return typeof m.content === 'string' ? m.content : (m.content || []).map((b) => b.text || '').join('\n');
};

function events(model, blocks, ctx) {
  const id = `msg_selftest_${++n}`;
  const out = [['message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: ctx } } }]];
  blocks.forEach((b, i) => {
    if (b.type === 'text') {
      out.push(['content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }]);
      out.push(['content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } }]);
    } else {
      out.push(['content_block_start', { type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }]);
      out.push(['content_block_delta', { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }]);
    }
    out.push(['content_block_stop', { type: 'content_block_stop', index: i }]);
  });
  const stop = blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  out.push(['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } }]);
  out.push(['message_stop', { type: 'message_stop' }]);
  return out;
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/__script') {
      script = { main: [], sub: [], ctxBase: 0, ...JSON.parse(body) };
      mainStep = subStep = 0;
      log = [];
      return res.end('{}');
    }
    if (req.url === '/__log') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify(log));
    }
    let j = {};
    try {
      j = JSON.parse(body || '{}');
    } catch {}
    if (!req.url.startsWith('/v1/messages')) {
      res.writeHead(404);
      return res.end('{}');
    }
    if (req.url.includes('count_tokens')) return res.end(JSON.stringify({ input_tokens: Math.round(body.length / 4) }));
    const first = firstUserText(j.messages);
    const hasTools = (j.tools || []).length > 0;
    const kind = !hasTools ? 'side' : first.includes(SUB_MARK) ? 'sub' : first.includes(MAIN_MARK) ? 'main' : 'side';
    log.push({ kind, model: j.model, body: j });
    if (kind === 'main' && !(j.messages || []).some((m) => m.role === 'assistant')) mainStep = 0;
    const next = kind === 'main' ? script.main[mainStep++] : kind === 'sub' ? script.sub[subStep++] : null;
    const blocks = next || [{ type: 'text', text: 'ok' }];
    const ctx = (script.ctxBase || 0) + Math.round(body.length / 4);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [event, data] of events(j.model, blocks, ctx)) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.end();
  });
});
server.listen(0, '127.0.0.1', () => process.stdout.write(`PORT ${server.address().port}\n`));

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { PoARegistry } = require('./poa');

const PORT = process.env.PORT || 3000;
const registry = new PoARegistry();
let parentId = null;
let childId = null;

function seed() {
  registry.createPassport('alice');        // the human
  registry.createPassport('agent-alpha');  // the agent
  registry.createPassport('agent-sub');    // the sub-agent
  parentId = registry.issuePoA('alice', {
    holder: 'agent-alpha',                 // human signs, agent holds
    scope: 'book flights',
    budgetLimit: 500,
    allowedServices: ['delta-api'],
    ttlHours: 72,
  }).id;
}
seed();

function delegateChild() {
  childId = registry.delegate(parentId, {
    holder: 'agent-sub',
    scope: 'book flights',
    budgetLimit: 200,
    allowedServices: ['delta-api'],
    ttlHours: 24,
  }).id;
}

function getState() {
  return {
    parent: parentId ? registry._getPublic(registry.get(parentId)) : null,
    child: childId ? registry._getPublic(registry.get(childId)) : null,
    receipts: [...registry.audit()].reverse(),
  };
}

function sendJson(res, obj) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj, null, 2));
}

async function runAgent(mission) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return { error: 'GROQ_API_KEY not set' };
  const { proposeAction } = require('./agent');
  const action = await proposeAction(apiKey, mission || 'Book the cheapest flight under $450 on Delta.', []);
  const check = registry.checkAccess(parentId, action);
  return { action, check };
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    fs.readFile(path.join(__dirname, 'public', 'index.html'), (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
    return;
  }

  if (req.url.startsWith('/api/')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      let json = {};
      try { json = body ? JSON.parse(body) : {}; } catch { json = {}; }

      const action = req.url.split('/')[2];
      let result;
      try {
        switch (action) {
          case 'state':      result = getState(); break;
          case 'issue':      seed(); result = getState(); break;
          case 'delegate':   delegateChild(); result = getState(); break;
          case 'call':       result = registry.checkAccess(parentId, json); break;
          case 'call-child': result = childId ? registry.checkAccess(childId, json) : { granted: false, reason: 'no sub-agent PoA — delegate first' }; break;
          case 'revoke':     result = registry.revoke(parentId); result = getState(); break;
          case 'agent':      result = await runAgent(json.mission); break;
          default:           result = { error: 'unknown action' };
        }
      } catch (e) { result = { error: e.message }; }
      sendJson(res, result);
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => console.log(`AI PoA demo → http://localhost:${PORT}`));

'use strict';

const { PoARegistry } = require('./poa');

const registry = new PoARegistry();
registry.createPassport('alice');
registry.createPassport('agent-alpha');
registry.createPassport('agent-sub');

const human = registry.issuePoA('alice', {
  holder: 'agent-alpha', scope: 'book flights', budgetLimit: 500,
  allowedServices: ['delta-api'], ttlHours: 72,
});
const agent = registry.delegate(human.id, {
  holder: 'agent-alpha', scope: 'book flights', budgetLimit: 400,
  allowedServices: ['delta-api'], ttlHours: 48,
});
const sub = registry.delegate(agent.id, {
  holder: 'agent-sub', scope: 'book flights', budgetLimit: 200,
  allowedServices: ['delta-api'], ttlHours: 24,
});

console.log('\n=== DELEGATION CHAIN: Human → Agent → Sub-Agent ===\n');
const c = (id, service, action, amount) => registry.checkAccess(id, { service, action, amount });

let r = c(sub.id, 'delta-api', 'book flights', 150);
console.log(`1. Sub-agent books flight $150      → ${r.granted ? 'GRANTED ✔' : 'DENIED ✘'}  chain: ${r.chain.join(' → ')}`);

r = c(sub.id, 'delta-api', 'book flights', 100);
console.log(`2. Sub-agent tries +$100 (cap $200) → ${r.granted ? 'GRANTED ✘' : 'DENIED ✔'}  (${r.reason})`);

try {
  registry.delegate(human.id, { holder: 'agent-alpha', scope: 'book flights', budgetLimit: 900, allowedServices: ['delta-api'], ttlHours: 24 });
  console.log('3. Agent tries to delegate $900 (> $500) → GRANTED ✘ (BUG!)');
} catch (e) {
  console.log(`3. Agent tries to delegate $900 (> $500) → DENIED ✔  (${e.message})`);
}

registry.revoke(human.id);
r = c(sub.id, 'delta-api', 'book flights', 10);
console.log(`4. Human revokes → sub-agent tries $10  → ${r.granted ? 'GRANTED ✘' : 'DENIED ✔'}  (${r.reason})`);

console.log('\n=== INBOX (accountability chain on every receipt) ===');
for (const rec of registry.audit()) {
  console.log(`  [${rec.time.slice(11, 19)}] ${(rec.chain || []).join(' → ')} · ${rec.service} → ${rec.action} · $${rec.amount} · ${rec.result}`);
}
console.log('\nTakeaway: authority flows DOWN the chain, accountability flows UP to the human.\n');

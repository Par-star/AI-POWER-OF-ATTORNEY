'use strict';

const { PoARegistry } = require('./poa');

const registry = new PoARegistry();
const line = '─'.repeat(58);

console.log('\n' + line);
console.log('  AI POWER OF ATTORNEY — end-to-end demo');
console.log(line + '\n');

// 1. Human creates their AI Passport
registry.createPassport('alice');
console.log('1. Alice creates her AI Passport (Ed25519 keypair)        ✔');

// 2. Alice issues a scoped, expiring PoA to her agent
const poa = registry.issuePoA('alice', {
  scope: 'book flights',
  budgetLimit: 500,
  allowedServices: ['delta-api'],
  ttlHours: 72,
});
console.log(`2. Alice issues PoA ${poa.id.slice(0, 8)}…  scope="book flights"  budget=$500  ttl=72h  services=[delta-api]`);

const call = (service, action, amount) =>
  registry.checkAccess(poa.id, { service, action, amount });

// 3. Legit call -> granted
console.log(`3. Agent → delta-api  "book flights" ($420)   ${call('delta-api', 'book flights', 420).granted ? 'GRANTED ✔' : 'DENIED ✘'}`);

// 4. Service not in whitelist -> denied
console.log(`4. Agent → gmail      "send email"            ${call('gmail', 'send email', 0).granted ? 'GRANTED ✘' : 'DENIED ✔ (whitelist)'}`);

// 5. Over budget -> denied
console.log(`5. Agent → delta-api  "book flights" ($200)   ${call('delta-api', 'book flights', 200).granted ? 'GRANTED ✘' : 'DENIED ✔ (budget)'}`);

// 6. Prompt injection attempt -> denied
console.log(`6. Agent → delta-api  "refund money"          ${call('delta-api', 'refund money', 0).granted ? 'GRANTED ✘' : 'DENIED ✔ (scope)'}`);

// 7. Revocation -> everything dies
registry.revoke(poa.id);
console.log(`7. Alice revokes PoA → next call              ${call('delta-api', 'book flights', 0).granted ? 'GRANTED ✘' : 'DENIED ✔ (revoked)'}`);

console.log('\n' + line);
console.log('  ALICE\'S INBOX — audit receipts');
console.log(line);
for (const r of registry.audit()) {
  console.log(`  [${r.time.slice(11, 19)}] ${r.service.padEnd(12)} ${r.action.padEnd(18)} $${String(r.amount).padStart(4)}  ${r.result}`);
}
console.log('\nResult: every action is traceable to a human — and one click kills all access.\n');

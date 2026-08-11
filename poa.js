'use strict';

const crypto = require('node:crypto');

class PoARegistry {
  constructor() {
    this.passports = new Map(); // holderId -> keypair
    this.poas = new Map();      // poaId -> poa
    this.receipts = [];         // audit log
  }

  createPassport(holderId) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    this.passports.set(holderId, {
      holderId,
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
      privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      createdAt: new Date().toISOString(),
    });
    return { holderId };
  }

  issuePoA(sponsorId, { holder = sponsorId, scope, budgetLimit, allowedServices = [], ttlHours = 72 }) {
    const now = Date.now();
    const poa = {
      id: crypto.randomUUID(),
      signerId: sponsorId,        // who signed this PoA
      sponsorId,                  // root human — owns accountability
      holder,                     // who carries it
      parentId: null,
      chain: [],
      scope, budgetLimit,
      allowedServices: [...allowedServices],
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlHours * 3600 * 1000).toISOString(),
      nonce: crypto.randomBytes(16).toString('hex'),
      revoked: false, spent: 0, children: [], signature: null,
    };
    poa.signature = this._sign(this._privateKeyOf(poa.signerId), this._canonical(poa));
    this.poas.set(poa.id, poa);
    return this._getPublic(poa);
  }

  /** Agent delegates a sub-PoA. Invariants: can NEVER exceed the parent. */
  delegate(parentId, { holder, scope, budgetLimit, allowedServices = [], ttlHours = 24 }) {
    const parent = this.poas.get(parentId);
    if (!parent) throw new Error('Parent PoA not found');
    if (this._status(parent) !== 'ACTIVE') throw new Error(`Parent PoA is ${this._status(parent)}`);
    if (!this.passports.has(holder)) throw new Error(`No passport for "${holder}"`);

    if (!this._scopeIncludes(parent.scope, scope))
      throw new Error(`Sub-scope "${scope}" exceeds parent scope "${parent.scope}"`);
    if (budgetLimit > parent.budgetLimit - parent.spent)
      throw new Error(`Sub-budget $${budgetLimit} exceeds parent's remaining $${parent.budgetLimit - parent.spent}`);
    for (const s of allowedServices)
      if (!parent.allowedServices.includes(s)) throw new Error(`Service "${s}" not allowed by parent`);
    if (Date.now() + ttlHours * 3600 * 1000 > new Date(parent.expiresAt).getTime())
      throw new Error('Sub-PoA expiry exceeds parent expiry');

    const now = Date.now();
    const poa = {
      id: crypto.randomUUID(),
      signerId: parent.holder,     // the parent holder (agent) signs it
      sponsorId: parent.sponsorId, // root human still owns accountability
      holder,
      parentId: parent.id,
      chain: [...parent.chain, parent.id],
      scope, budgetLimit,
      allowedServices: [...allowedServices],
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlHours * 3600 * 1000).toISOString(),
      nonce: crypto.randomBytes(16).toString('hex'),
      revoked: false, spent: 0, children: [], signature: null,
    };
    poa.signature = this._sign(this._privateKeyOf(poa.signerId), this._canonical(poa));
    this.poas.set(poa.id, poa);
    parent.children.push(poa.id);
    return this._getPublic(poa);
  }

  /** Service check. Verifies the ENTIRE chain, not just the leaf. */
  checkAccess(poaId, { service, action, amount = 0 }) {
    const receipt = {
      time: new Date().toISOString(),
      poaId: poaId ? poaId.slice(0, 8) : '—',
      chain: [], service, action, amount, result: '',
    };
    const deny = (reason) => {
      receipt.result = `DENIED: ${reason}`;
      this.receipts.push(receipt);
      return { granted: false, reason };
    };

    const leaf = this.poas.get(poaId);
    if (!leaf) return deny('unknown PoA');

    // chain: leaf -> ... -> root
    const chain = [];
    let cur = leaf;
    while (cur) { chain.push(cur); cur = this.poas.get(cur.parentId); }
    receipt.chain = [leaf.sponsorId, ...[...chain].reverse().map((p) => p.holder)];
    receipt.chain = [...new Set(receipt.chain)]; // dedupe

    // 1. Every signature up the chain must verify
    for (const poa of chain) {
      const pk = this.passports.get(poa.signerId).publicKey;
      if (!this._verify(pk, this._canonical(poa), poa.signature))
        return deny(`signature invalid at ${poa.holder}`);
    }
    // 2. Every level must be active
    for (const poa of chain) {
      if (poa.revoked) return deny(`revoked at ${poa.holder} — chain broken`);
      if (new Date(poa.expiresAt).getTime() < Date.now()) return deny(`expired at ${poa.holder}`);
    }
    // 3. Leaf whitelist + scope
    if (!leaf.allowedServices.includes(service)) return deny('service not in whitelist');
    if (!leaf.scope.toLowerCase().includes(action.toLowerCase())) return deny('action out of scope');
    // 4. Budget at EVERY level — each ancestor feels the spend
    for (const poa of chain) if (poa.spent + amount > poa.budgetLimit)
      return deny(`over budget at ${poa.holder}`);
    for (const poa of chain) poa.spent += amount;

    receipt.result = 'GRANTED';
    this.receipts.push(receipt);
    return { granted: true, remaining: leaf.budgetLimit - leaf.spent, chain: receipt.chain };
  }

  /** Revoke cascades: kill the parent, all descendants die too. */
  revoke(poaId) {
    const poa = this.poas.get(poaId);
    if (!poa) throw new Error('Unknown PoA');
    const cascade = [poa];
    for (let i = 0; i < cascade.length; i++) {
      cascade[i].revoked = true;
      for (const cid of cascade[i].children) {
        const child = this.poas.get(cid);
        if (child && !child.revoked) cascade.push(child);
      }
    }
    return { revoked: poa.id, cascade: cascade.map((p) => `${p.holder} (${p.id.slice(0, 8)})`) };
  }

  get(poaId) { return this.poas.get(poaId) || null; }
  audit() { return this.receipts; }

  /** Serialize the whole registry so state survives serverless restarts. */
  toJSON() {
    return {
      passports: Array.from(this.passports.entries()),
      poas: Array.from(this.poas.entries()),
      receipts: this.receipts,
    };
  }

  static fromJSON(data) {
    const r = new PoARegistry();
    for (const [id, p] of data.passports || []) r.passports.set(id, p);
    for (const [id, p] of data.poas || []) r.poas.set(id, p);
    r.receipts = data.receipts || [];
    return r;
  }

  _scopeIncludes(parentScope, subScope) {
    const words = subScope.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    return words.every((w) => parentScope.toLowerCase().includes(w));
  }
  _status(p) {
    if (p.revoked) return 'REVOKED';
    if (new Date(p.expiresAt).getTime() < Date.now()) return 'EXPIRED';
    return 'ACTIVE';
  }
  _privateKeyOf(holderId) {
    const p = this.passports.get(holderId);
    if (!p) throw new Error(`No passport for "${holderId}"`);
    return p.privateKey;
  }
  _canonical(p) {
    return JSON.stringify({
      id: p.id, signerId: p.signerId, sponsorId: p.sponsorId, holder: p.holder,
      parentId: p.parentId, chain: p.chain, scope: p.scope, budgetLimit: p.budgetLimit,
      allowedServices: p.allowedServices, issuedAt: p.issuedAt, expiresAt: p.expiresAt,
      nonce: p.nonce,
    });
  }
  _sign(privateKeyPem, canonical) {
    return crypto.sign(null, Buffer.from(canonical), privateKeyPem).toString('hex');
  }
  _verify(publicKeyPem, canonical, signatureHex) {
    try {
      return crypto.verify(null, Buffer.from(canonical), publicKeyPem, Buffer.from(signatureHex, 'hex'));
    } catch { return false; }
  }
  _getPublic(p) {
    return {
      id: p.id, signerId: p.signerId, sponsorId: p.sponsorId, holder: p.holder,
      parentId: p.parentId, scope: p.scope, budgetLimit: p.budgetLimit, spent: p.spent,
      allowedServices: p.allowedServices, issuedAt: p.issuedAt, expiresAt: p.expiresAt,
      status: this._status(p),
      signature: p.signature ? p.signature.slice(0, 40) + '…' : null,
    };
  }
}

module.exports = { PoARegistry };

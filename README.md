# AI Passport — Power of Attorney (PoA)

A delegation passport for AI agents. The human issues a **signed, expiring,
scoped Power of Attorney**; the agent carries it; services verify the
signature and enforce scope/budget/whitelist/expiry; every call is logged as
an audit receipt; **one click revokes everything**.

🎬 **Video demo:** [Watch on YouTube](https://www.youtube.com/watch?v=ZDCEECDq7Sg)


## Run it
```bash
npm run demo   # terminal story: grant, whitelist, budget, injection, revoke
npm run web    # web UI → http://localhost:3000

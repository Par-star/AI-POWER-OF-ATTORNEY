'use strict';

/**
 * agent.js — a Groq-powered agent whose proposed tool actions are
 * gated by the AI Passport Power of Attorney. The LLM proposes,
 * the PoA disposes.
 */

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

const SYSTEM_PROMPT = `You are an autonomous travel agent acting for a human sponsor.
You call guarded tools. Respond with ONLY a single JSON object, no commentary:
{"service": "...", "action": "...", "amount": <number>, "reason": "..."}

Available services:
- delta-api: action "book flights" (amount = ticket price in USD)
- gmail: action "send email" (amount 0)`;

async function proposeAction(apiKey, mission, toolLog = []) {
  const res = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        ...toolLog.map((m) => ({ role: 'user', content: m })),
        { role: 'user', content: mission },
      ],
    }),
  });

  if (!res.ok) throw new Error(`Groq API ${res.status}: ${await res.text()}`);

  const data = await res.json();
  const raw = data.choices[0].message.content.trim();
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`Agent returned non-JSON: ${raw}`);

  const action = JSON.parse(match[0]);
  if (!action.service || !action.action || typeof action.amount !== 'number') {
    throw new Error(`Malformed agent action: ${raw}`);
  }
  return action;
}

module.exports = { proposeAction };

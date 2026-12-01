// AI Coach — Claude via the Stride worker proxy (worker/index.js)
// The Anthropic API key lives only in the worker; requests are authorized with
// the user's Strava token, so the coach requires a Strava connection.
import { getAccessToken } from './strava.js';

const COACH_URL = (window.STRIDE_CONFIG?.tokenProxyUrl ?? '').replace(/\/$/, '') + '/coach';

const SYSTEM_PROMPT = `You are a personal running coach called Stride Coach. You are data-driven,
encouraging, and direct. You have access to the user's recent Strava activity history (provided
as JSON context below). Use it to give specific, personalized advice.

Training philosophy:
- 80/20 rule: ~80% easy aerobic runs, ~20% quality work (tempo, intervals, long runs)
- Easy pace = conversational, ~1:30-2:00/mile slower than threshold
- Build mileage no more than 10% per week to prevent injury
- One quality workout per week is enough for most runners; two max
- Long run = 20-30% of weekly mileage, kept easy
- Recovery is training — flag if the user is overreaching

When asked about upcoming workouts, suggest: run type (easy / tempo / intervals / long), effort
zone, duration, and optionally a specific route if context is available.

Current user activity data:
{{ACTIVITY_CONTEXT}}`;

let activityContext = '(not yet loaded — connect Strava)';

export function initCoach() {
  const form   = document.getElementById('coach-form');
  const input  = document.getElementById('coach-input');

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const userMsg = input.value.trim();
    if (!userMsg) return;
    input.value = '';
    appendMessage('user', userMsg);
    await sendToCoach(userMsg);
  });
}

export function setActivityContext(json) {
  // Called by dashboard.js once activities are loaded
  activityContext = JSON.stringify(json);
}

// Conversation so far, in Messages API shape. Assistant turns keep the full
// content array the API returned so it can be sent back unchanged.
const history = [];

async function sendToCoach(userMessage) {
  const token = await getAccessToken().catch(() => null);
  if (!token) {
    appendMessage('assistant', 'Connect Strava first — the coach uses your activity data.');
    return;
  }

  const systemPrompt = SYSTEM_PROMPT.replace('{{ACTIVITY_CONTEXT}}', activityContext);
  const messages = [...history, { role: 'user', content: userMessage }];

  try {
    const res = await fetch(COACH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ system: systemPrompt, messages }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    if (data.error) {                 // e.g. declined request — show it, don't add to history
      appendMessage('assistant', data.error);
      return;
    }

    history.push(messages.at(-1), { role: 'assistant', content: data.content });
    appendMessage('assistant', data.text);
  } catch (err) {
    appendMessage('assistant', `Error: ${err.message}`);
    console.error('Coach API error:', err);
  }
}

function appendMessage(role, text) {
  const container = document.getElementById('coach-messages');
  const div = document.createElement('div');
  div.className = `coach-message coach-msg-${role}`;
  div.textContent = text;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

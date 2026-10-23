// AI Coach — Claude API integration
// Uses claude-sonnet-4-20250514 via Anthropic API
//
// TODO: move API key to a serverless proxy (Vercel/Netlify function) before sharing the app
const CLAUDE_MODEL   = 'claude-sonnet-4-20250514';
const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

// Set claudeApiKey in config.js (copied from config.example.js). Never hardcode it here.
let API_KEY = window.STRIDE_CONFIG?.claudeApiKey ?? '';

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

async function sendToCoach(userMessage) {
  if (!API_KEY) {
    API_KEY = prompt('Enter your Claude API key (stored only in this browser):')?.trim() ?? '';
    if (!API_KEY) {
      appendMessage('assistant', 'Claude API key not configured.');
      return;
    }
    localStorage.setItem('stride_claude_key', API_KEY);
  }

  const systemPrompt = SYSTEM_PROMPT.replace('{{ACTIVITY_CONTEXT}}', activityContext);

  // TODO: maintain a proper conversation history array (not just single turn)
  const body = {
    model: CLAUDE_MODEL,
    max_tokens: 1024,
    system: systemPrompt,
    messages: [{ role: 'user', content: userMessage }],
  };

  try {
    const res = await fetch(CLAUDE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error?.message || res.statusText);
    }

    const data = await res.json();
    const reply = data.content?.[0]?.text ?? '(empty response)';
    appendMessage('assistant', reply);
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

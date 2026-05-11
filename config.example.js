// ── Stride config template ────────────────────────────────────────────────
// Copy this file to config.js, fill in your values, and never commit config.js.
// config.js is listed in .gitignore so it won't appear in git status.
//
// Keys needed:
//   stravaClientId — from https://www.strava.com/settings/api
//   claudeApiKey   — from https://console.anthropic.com/
//
// Note: stravaClientSecret is NOT stored here. It belongs server-side only
// (a Vercel/Netlify proxy function for the OAuth token exchange).

window.STRIDE_CONFIG = {
  stravaClientId: 'YOUR_STRAVA_CLIENT_ID',
  claudeApiKey:   'YOUR_CLAUDE_API_KEY', };
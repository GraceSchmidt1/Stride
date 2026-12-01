// ── Stride config template ────────────────────────────────────────────────
// Copy this file to config.js, fill in your values, and never commit config.js.
// config.js is listed in .gitignore so it won't appear in git status.
//
// Keys needed:
//   stravaClientId — from https://www.strava.com/settings/api
//   claudeApiKey   — from https://console.anthropic.com/
//
//   tokenProxyUrl  — URL of the deployed worker/ (see worker/README.md)
//
// Note: the Strava client secret is NOT stored here. It lives only in the
// Cloudflare Worker as an encrypted secret.

window.STRIDE_CONFIG = {
  stravaClientId:     'YOUR_STRAVA_CLIENT_ID',
  tokenProxyUrl:      'https://stride-strava-auth.YOUR_SUBDOMAIN.workers.dev',
  claudeApiKey:   'YOUR_CLAUDE_API_KEY', };
// ── Stride config template ────────────────────────────────────────────────
// Copy this file to config.js, fill in your values, and never commit config.js.
// config.js is listed in .gitignore so it won't appear in git status.
//
// Keys needed:
//   stravaClientId — from https://www.strava.com/settings/api
//
//   tokenProxyUrl  — URL of the deployed worker/ (see worker/README.md)
//
// Note: the Strava client secret and the Claude API key are NOT stored here.
// They live only in the Cloudflare Worker as encrypted secrets.

window.STRIDE_CONFIG = {
  stravaClientId:     'YOUR_STRAVA_CLIENT_ID',
  tokenProxyUrl:      'https://stride-strava-auth.YOUR_SUBDOMAIN.workers.dev',
};

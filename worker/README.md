# Stride API proxy

A Cloudflare Worker for the GitHub Pages frontend. It holds the Strava client secret
and the Anthropic API key so the browser never sees either.

| Route | Purpose |
|---|---|
| `POST /` | Strava OAuth code and refresh-token exchange |
| `POST /coach` | AI coach chat (Claude Sonnet 5.5) |

- Only accepts `POST` from origins listed in `ALLOWED_ORIGINS` (`wrangler.toml`)
- `/` only forwards `authorization_code` and `refresh_token` grants
- `/coach` requires a valid Strava access token for an athlete listed in
  `ALLOWED_ATHLETE_IDS`, and caps conversation size and output tokens, so nobody
  else can spend your Anthropic credits
- Stores and logs nothing; responses are sent with `Cache-Control: no-store`

## Deploy (free tier)

```bash
cd worker
npx wrangler login
npx wrangler secret put STRAVA_CLIENT_ID      # paste your Strava client ID
npx wrangler secret put STRAVA_CLIENT_SECRET  # paste your Strava client secret
npx wrangler secret put ANTHROPIC_API_KEY     # paste your Claude API key
npx wrangler deploy
```

`deploy` prints the Worker URL, e.g. `https://stride-strava-auth.<you>.workers.dev`.
Set it as `tokenProxyUrl` in `index.html` (and in `config.js` if you use one locally).

### Allow yourself to use the coach

Add your Strava athlete ID (the number in your Strava profile URL) to
`ALLOWED_ATHLETE_IDS` in `wrangler.toml`, then `npx wrangler deploy` again. If you
skip this, the coach replies with your athlete ID so you can copy it in.

If you serve locally on a port other than 8000, add that origin to `ALLOWED_ORIGINS`
and redeploy.

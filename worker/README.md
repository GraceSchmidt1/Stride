# Strava token proxy

A Cloudflare Worker that exchanges Strava OAuth codes and refresh tokens for the
GitHub Pages frontend. It holds the Strava client secret so the browser never sees it.

- Only accepts `POST` from origins listed in `ALLOWED_ORIGINS` (`wrangler.toml`)
- Only forwards `authorization_code` and `refresh_token` grants
- Stores and logs nothing; Strava's response passes straight through with `Cache-Control: no-store`

## Deploy (free tier)

```bash
cd worker
npx wrangler login
npx wrangler secret put STRAVA_CLIENT_ID      # paste your Strava client ID
npx wrangler secret put STRAVA_CLIENT_SECRET  # paste your Strava client secret
npx wrangler deploy
```

`deploy` prints the Worker URL, e.g. `https://stride-strava-auth.<you>.workers.dev`.
Set it as `tokenProxyUrl` in `index.html` (and in `config.js` if you use one locally).

If you serve locally on a port other than 8000, add that origin to `ALLOWED_ORIGINS`
and redeploy.

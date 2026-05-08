# Cadence

> Personal running coach and route planner powered by Strava, Nashville sidewalk data, and AI.

---

## What It Does

Cadence is a web app that helps you run smarter. It generates routes from real sidewalk data, interprets your Strava history to track fitness progress, and acts as an AI coach — planning workouts, flagging trends, and keeping you motivated.

---

## Current Status

**Phase 0 — In progress**

- [ ] Project scaffold (GitHub Pages)
- [ ] Strava OAuth integration
- [ ] Nashville sidewalk data loaded on map
- [ ] Basic route generation (Dijkstra's algorithm on sidewalk graph)

See the [dev guide](./docs/dev-guide.md) for the full roadmap.

---

## Planned Features

- **Route Generator** — input a target distance, get a route. Adjust manually after generation. Export as GPX.
- **Progress Dashboard** — rolling averages for pace, mileage, HR, and VO2 max estimate with trend indicators.
- **AI Coach** — workout interpretation, next-session suggestions, and motivation via Claude API.
- **Segment Farming** — surface nearby Strava segments and flag close PRs.

---

## Data Sources

| Source | Use |
|---|---|
| [Nashville Open Data — Sidewalks](https://data.nashville.gov/datasets/f52f7f76ce6c482281c7c5bb6cb406ec_0/explore) | Route graph edges |
| [Strava API](https://developers.strava.com/) | Activity history, GPS streams, segments |
| [Claude API](https://docs.anthropic.com/) | AI coaching and workout interpretation |

---

## Tech Stack

- **Frontend**: HTML / CSS / JavaScript (GitHub Pages)
- **Maps**: Leaflet.js + Turf.js
- **AI**: Claude API (`claude-sonnet-4-20250514`)
- **Auth**: Strava OAuth 2.0

---

## Getting Started

### Prerequisites
- A Strava account with some activity history
- A Strava API application ([create one here](https://www.strava.com/settings/api))
- A Claude API key ([get one here](https://console.anthropic.com/))

### Setup

```bash
git clone https://github.com/your-username/cadence.git
cd cadence
```

Copy the environment config and fill in your keys:

```bash
cp .env.example .env
```

```
STRAVA_CLIENT_ID=your_client_id
STRAVA_CLIENT_SECRET=your_client_secret
CLAUDE_API_KEY=your_api_key
```

> ⚠️ Never commit `.env`. API keys should be proxied server-side before this is shared publicly.

Open `index.html` in a browser or serve locally:

```bash
npx serve .
```

---

## Project Structure

```
cadence/
├── index.html
├── docs/
│   └── dev-guide.md       # Full development guide
├── src/
│   ├── map/               # Leaflet map + sidewalk graph
│   ├── routes/            # Route generation algorithm
│   ├── strava/            # Strava API client + OAuth
│   ├── coach/             # Claude API integration
│   └── dashboard/         # Progress metrics + charts
├── data/
│   └── nashville-sidewalks.geojson
└── .env.example
```

---

## Roadmap

| Phase | Goal |
|---|---|
| 0 | Scaffold, Strava OAuth, GitHub Pages deploy |
| 1 | Sidewalk map + route generation |
| 2 | Progress dashboard |
| 3 | AI coach panel |
| 4 | Route personalization from history, GPX export |
| 5 | Segment farming tab |
| 6 | Native iOS app (WorkoutKit + Apple Foundation Models) |

---

## License

MIT
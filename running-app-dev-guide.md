# Running App — Development Guide
> A personal training web app powered by Strava, Nashville sidewalk data, and AI coaching.

---

## Project Vision

A web-based personal trainer and route planner that:
- Generates optimal running routes from real sidewalk data
- Interprets Strava workout history to track fitness progress
- Acts as an AI coach: plans workouts, gives feedback, motivates
- Starts as a GitHub Pages site; evolves into a native app

---

## Phase 1: GitHub Pages Web App (Start Here)

### Stack
- **Frontend**: HTML/CSS/JS or lightweight React — deployed via GitHub Pages
- **AI**: Claude API calls made from the client (personal Claude account for now)
- **Data**: Strava API + Nashville Open Data sidewalk GeoJSON
- **No backend required initially** — all processing client-side or via Claude API

### Goals for Phase 1
- [ ] Strava OAuth integration (read athlete + activity data)
- [ ] Load and render Nashville sidewalk GeoJSON on a map (Leaflet.js or Mapbox)
- [ ] Basic route generation algorithm
- [ ] Display workout history with progress metrics
- [ ] AI coach chat panel (Claude API)
- [ ] Deploy to GitHub Pages with a clean UI

---

## Data Sources

### 1. Nashville Sidewalk Data
- **URL**: https://data.nashville.gov/datasets/f52f7f76ce6c482281c7c5bb6cb406ec_0/explore
- **Format**: GeoJSON / Shapefile (download as GeoJSON for web use)
- **Use**: Graph edges for route generation; nodes = intersections/endpoints
- **Notes**: Filter to connected sidewalk segments only; treat disconnected segments as separate subgraphs

### 2. Strava API
- **Docs**: https://developers.strava.com/
- **Auth**: OAuth 2.0 — requires user to authorize, returns access token
- **Key endpoints**:
  - `GET /athlete` — profile, stats
  - `GET /athlete/activities` — full history (paginated)
  - `GET /activities/{id}/streams` — GPS, heart rate, pace, cadence per activity
  - `GET /segments` — Strava segments (for segment farming tab)
- **Notes**: Rate limit is 100 requests/15 min, 1000/day. Cache activity data locally (localStorage or IndexedDB).

### 3. Apple Health / WorkoutKit (Future — Phase 2+)
- **Framework**: WorkoutKit (iOS 17+)
- **Capabilities**:
  - Create and preview interval workouts (single goal, pace-based, custom)
  - Sync scheduled workouts to Apple Watch via WorkoutKit
  - Appear in native Workout app + Fitness app on iPhone
- **On-device AI**: Apple Foundation Models framework (Apple Intelligence) — private, no cloud
- **Hold for native iOS app phase**; design data models now to be compatible

---

## Core Features

### Route Generator
**Algorithm**: Dijkstra's or A* on the sidewalk graph
- Input: desired distance (e.g. 5 miles), start location
- Output: a loop or out-and-back route that hits the target distance ±5%
- Post-generation: allow manual waypoint adjustment on the map
- Export: save route as PNG or GPX file (GPX preferred — importable to Garmin/Apple Watch)

**Personalization layer**:
- Pull historical Strava GPS tracks
- Weight sidewalk segments that appear in past routes higher (go where you normally go)
- Toggle: "familiar routes" vs "explore new paths"

**Implementation notes**:
- Convert GeoJSON sidewalk segments into an adjacency graph on load
- Store graph in memory; no backend needed
- Use Turf.js for geospatial calculations (distance, snapping, buffering)

### Progress Dashboard
Mirror the "updating averages" pattern from the marketing dashboard:
- Metrics to track: avg pace, avg HR, weekly mileage, long run distance, VO2 max estimate
- Show trend arrows (improving / plateauing / declining)
- Rolling 4-week and 8-week windows
- Flag stagnation: if metric hasn't improved in N weeks, surface it

### AI Coach Panel
Claude API integration — system prompt defines the coach persona:
- **Route planning**: "Based on my history, suggest this week's runs"
- **Workout interpretation**: "Was Tuesday's run good? Am I improving?"
- **Next workout suggestions**: type (easy, tempo, intervals, long run), effort zone, duration
- **Motivation**: weekly check-ins, milestone callouts, encouraging nudges
- **Knowledge base**: embed training plan reference and performance benchmarks directly into system prompt (no RAG needed for v1)

**Knowledge bank to build** (use as system prompt context):
- Standard training plan structures (Hal Higdon, 80/20, polarized)
- Pace zones by effort (easy, aerobic, threshold, VO2 max)
- What constitutes improvement vs stagnation for each metric
- Recovery guidelines, taper rules, injury prevention signals

### Segment Farming Tab (Optional Add-on)
- Pull local Strava segments via API
- Show which segments the user has attempted and their PR
- Surface segments that appear in generated routes
- Flag segments where a PR is close to a KOM/top-10

---

## AI / Model Architecture

### Phase 1: Claude API (Web)
- Call `claude-sonnet-4-20250514` from the browser
- Pass Strava data summary + user question as context
- Keep data summaries compact (last 8 weeks of activities as JSON)
- No data goes to Anthropic beyond what you send in the prompt

### Phase 2: Apple Foundation Models (Native App)
- On-device inference via Foundation Models framework
- Zero data leaves the device
- Use for: workout interpretation, coaching suggestions, plan generation
- Compatible with Strava + Garmin (via Apple Health sync)

### What Needs a Model vs What Doesn't
| Feature | Model needed? | Notes |
|---|---|---|
| Route generation | ❌ No | Pure graph algorithm (Dijkstra/A*) |
| Progress metrics | ❌ No | Math on Strava data |
| Trend arrows | ❌ No | Rolling average comparison |
| Workout interpretation | ✅ Yes | Claude API or on-device |
| Next workout suggestions | ✅ Yes | Coach persona prompt |
| Motivation messages | ✅ Yes | Keep lightweight |
| Segment analysis | ❌ No | Strava API + simple math |

---

## UI / UX Direction
- Clean, athletic aesthetic — dark mode preferred
- Map front-and-center on the route tab
- Dashboard uses card-based layout with metric tiles
- Coach panel as a persistent side panel or bottom drawer
- Mobile-first (will eventually become a native app)
- Publish to GitHub Pages; use a custom domain if desired

---

## Development Roadmap

| Phase | Deliverable |
|---|---|
| 0 | Repo setup, GitHub Pages scaffold, Strava OAuth working |
| 1 | Sidewalk data loaded on map, basic route generation |
| 2 | Progress dashboard with Strava data |
| 3 | Claude API coach panel (basic Q&A) |
| 4 | Route personalization from history, GPX export |
| 5 | Segment farming tab |
| 6 | Native iOS app with WorkoutKit + Apple Foundation Models |

---

## Open Questions / Decisions

- **Route export format**: GPX is more useful than PNG (importable to watch/Garmin). PNG for sharing only.
- **Strava data caching**: Use IndexedDB to avoid hitting rate limits on every load.
- **Graph storage**: Pre-process Nashville GeoJSON into a graph JSON file at build time to avoid client-side processing lag.
- **Claude API key**: Keep in environment variable or use a lightweight proxy if sharing the app. Don't expose in client JS.
- **Scaling**: GitHub Pages + Claude API is fine for personal use indefinitely. A small serverless function (Vercel/Netlify) can proxy API calls if needed to hide the key.

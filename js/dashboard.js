// Progress dashboard — pulls Strava activity history and computes metrics
import { isAuthenticated, getActivities } from './strava.js';

const WEEKS_SHORT = 4;
const WEEKS_LONG  = 8;

export async function initDashboard() {
  if (!isAuthenticated()) return;

  try {
    const activities = await fetchAllActivities();
    const runs = activities.filter(a => a.type === 'Run');
    renderMetrics(runs);
    renderActivityList(runs.slice(0, 20));
  } catch (err) {
    console.error('Dashboard load failed:', err);
  }
}

async function fetchAllActivities() {
  // TODO: add IndexedDB caching; only fetch activities newer than last cached
  const results = [];
  let page = 1;
  while (true) {
    const batch = await getActivities({ page, perPage: 100 });
    if (!batch.length) break;
    results.push(...batch);
    page++;
  }
  return results;
}

function renderMetrics(runs) {
  if (!runs.length) return;

  const now = Date.now() / 1000;
  const weeksAgo = w => now - w * 7 * 86400;

  const recent4  = runs.filter(r => r.start_date_local_ts > weeksAgo(WEEKS_SHORT));
  const recent8  = runs.filter(r => r.start_date_local_ts > weeksAgo(WEEKS_LONG));

  // TODO: compute real rolling metrics from Strava data
  // Metrics needed:
  //   avgPace      — avg(moving_time / distance) converted to min/mile
  //   avgHR        — avg(average_heartrate)
  //   weeklyMiles  — sum of distance in most recent full week
  //   longRun      — max(distance) in last 4 weeks
  //   vo2MaxEst    — Jack Daniels formula: 0.8664 * (velocity_m_per_s * 60 * 1.02) ... approximate

  setMetric('metric-pace',     '--:--',  null);
  setMetric('metric-hr',       '-- bpm', null);
  setMetric('metric-mileage',  '-- mi',  null);
  setMetric('metric-long-run', '-- mi',  null);
  setMetric('metric-vo2',      '--',     null);
}

function setMetric(id, value, trend) {
  const card = document.getElementById(id);
  if (!card) return;
  card.querySelector('.metric-value').textContent = value;
  const trendEl = card.querySelector('.metric-trend');
  trendEl.textContent = trend === null ? '—' : trend > 0 ? '▲ improving' : trend < 0 ? '▼ declining' : '→ steady';
  trendEl.className = 'metric-trend ' + (trend === null ? '' : trend > 0 ? 'up' : trend < 0 ? 'down' : '');
}

function renderActivityList(runs) {
  const el = document.getElementById('activity-list');
  if (!runs.length) {
    el.innerHTML = '<p class="empty-state">No runs found.</p>';
    return;
  }

  el.innerHTML = runs.map(run => {
    const miles = (run.distance / 1609.34).toFixed(2);
    const date  = new Date(run.start_date_local).toLocaleDateString();
    return `
      <div class="activity-item">
        <div>
          <div class="activity-name">${run.name}</div>
          <div class="activity-meta">${date}</div>
        </div>
        <div class="activity-meta">${miles} mi</div>
      </div>`;
  }).join('');
}

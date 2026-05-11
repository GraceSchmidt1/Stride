import { initStrava, handleStravaCallback } from './strava.js';
import { initMap } from './route.js';
import { initDashboard } from './dashboard.js';
import { initCoach } from './coach.js';
import { initSegments } from './segments.js';

// ── Tab switching ──────────────────────────────────────────────────────────
const tabBtns = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

tabBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    tabBtns.forEach(b => b.classList.remove('active'));
    tabPanels.forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${target}`).classList.add('active');
  });
});

// ── Boot ───────────────────────────────────────────────────────────────────
async function boot() {
  // Handle Strava OAuth callback redirect
  if (location.search.includes('code=')) {
    await handleStravaCallback();
  }

  await initStrava();
  initMap();
  initDashboard();
  initCoach();
  initSegments();
}

boot();

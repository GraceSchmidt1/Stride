// Segment farming — local Strava segments, PRs, and KOM gaps
import { isAuthenticated, getStarredSegments } from './strava.js';

export async function initSegments() {
  if (!isAuthenticated()) return;

  try {
    const segments = await getStarredSegments();
    renderSegments(segments);
  } catch (err) {
    console.error('Segments load failed:', err);
  }
}

function renderSegments(segments) {
  const el = document.getElementById('segment-list');
  if (!segments.length) {
    el.innerHTML = '<p class="empty-state">No starred segments found. Star segments in Strava to track them here.</p>';
    return;
  }

  el.innerHTML = segments.map(seg => {
    // TODO: fetch athlete segment stats (GET /segments/{id}/all_efforts) for PR + KOM gap
    const miles = (seg.distance / 1609.34).toFixed(2);
    return `
      <div class="segment-item">
        <div>
          <div class="activity-name">${seg.name}</div>
          <div class="activity-meta">${miles} mi · ${seg.city ?? ''}</div>
        </div>
        <div class="activity-meta">PR: -- · KOM: --</div>
      </div>`;
  }).join('');
}

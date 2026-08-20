// ---------- Storage ----------
const STORAGE_KEY = 'chicagoTripData';

const DAY_COLORS = ['#2f6f4e', '#2f5f8f', '#8a4fae', '#c7862c', '#c23b6a', '#3a8f8f', '#7a7530'];

function loadState() {
  const defaults = {
    airbnb: null,
    days: [],
    activeDay: 'all',
    stops: [],
    basemap: 'voyager',
  };
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try { return { ...defaults, ...JSON.parse(raw) }; } catch (e) { /* fall through to default */ }
  }
  return defaults;
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

let state = loadState();

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function sortedDays() {
  return [...state.days].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

function dayDisplayLabel(day) {
  if (day.date) {
    const [y, m, d] = day.date.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  return day.label || 'Day';
}

function dayColor(dayId) {
  const idx = sortedDays().findIndex(d => d.id === dayId);
  return DAY_COLORS[idx >= 0 ? idx % DAY_COLORS.length : 0];
}

// ---------- Geocoding (OpenStreetMap Nominatim, free, no API key) ----------
async function geocode(query) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'json');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '1');
  // bias results toward Chicago without excluding results elsewhere
  url.searchParams.set('viewbox', '-88.0,42.1,-87.3,41.5');
  url.searchParams.set('bounded', '0');

  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  if (!res.ok) throw new Error('Geocoding request failed');
  const results = await res.json();
  if (!results.length) throw new Error('No match found for that address');
  return {
    lat: parseFloat(results[0].lat),
    lng: parseFloat(results[0].lon),
    displayName: results[0].display_name,
  };
}

// ---------- Map ----------
const BASEMAPS = {
  voyager: {
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
  },
  positron: {
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
  },
  dark: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
  },
  osm: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
  },
};

const map = L.map('map').setView([41.8781, -87.6298], 12);

let currentTileLayer = null;
function setBasemap(key) {
  const style = BASEMAPS[key] || BASEMAPS.voyager;
  if (currentTileLayer) map.removeLayer(currentTileLayer);
  currentTileLayer = L.tileLayer(style.url, {
    attribution: style.attribution,
    subdomains: 'abcd',
    maxZoom: 20,
  }).addTo(map);
}
setBasemap(state.basemap);
document.getElementById('basemapSelect').value = state.basemap;
document.getElementById('basemapSelect').addEventListener('change', (e) => {
  state.basemap = e.target.value;
  saveState();
  setBasemap(state.basemap);
});

let markersLayer = L.layerGroup().addTo(map);
let pathLayer = L.layerGroup().addTo(map);

const HOME_ICON_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z"/></svg>';

function makeDivIcon(className, color, label) {
  return L.divIcon({
    className: `leaflet-div-icon ${className}`,
    html: `<div class="pin-shape" style="background:${color}"><span>${label || ''}</span></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 26],
    popupAnchor: [0, -26],
  });
}

function mapLinksHtml(name, lat, lng) {
  const googleUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  const appleUrl = `https://maps.apple.com/?ll=${lat},${lng}&q=${encodeURIComponent(name || 'Location')}`;
  return `
    <div class="popup-map-links">
      <a href="${googleUrl}" target="_blank" rel="noopener">Google Maps</a>
      <a href="${appleUrl}" target="_blank" rel="noopener">Apple Maps</a>
    </div>
  `;
}

// Open a marker's popup on hover instead of only on click, with a short grace
// period so the cursor can move from the pin onto the popup (e.g. to click a
// map link) without it snapping shut.
function attachHoverPopup(marker) {
  let closeTimer = null;
  const cancelClose = () => clearTimeout(closeTimer);
  const scheduleClose = () => {
    closeTimer = setTimeout(() => marker.closePopup(), 250);
  };

  marker.on('mouseover', () => { cancelClose(); marker.openPopup(); });
  marker.on('mouseout', scheduleClose);
  marker.on('popupopen', (e) => {
    const el = e.popup.getElement();
    if (!el) return;
    el.addEventListener('mouseenter', cancelClose);
    el.addEventListener('mouseleave', scheduleClose);
  });
}

function renderMap() {
  markersLayer.clearLayers();
  pathLayer.clearLayers();

  const bounds = [];

  if (state.airbnb) {
    const icon = makeDivIcon('airbnb-icon', '#d1622f', HOME_ICON_SVG);
    const m = L.marker([state.airbnb.lat, state.airbnb.lng], { icon }).addTo(markersLayer);
    m.bindPopup(`<strong>🏠 ${escapeHtml(state.airbnb.name || 'Airbnb')}</strong><br>${escapeHtml(state.airbnb.address)}${mapLinksHtml(state.airbnb.name, state.airbnb.lat, state.airbnb.lng)}`);
    attachHoverPopup(m);
    bounds.push([state.airbnb.lat, state.airbnb.lng]);
  }

  const visibleStops = getVisibleStops();

  visibleStops.forEach((stop, i) => {
    const color = dayColor(stop.dayId);
    const icon = makeDivIcon('stop-icon', color, i + 1);
    const m = L.marker([stop.lat, stop.lng], { icon }).addTo(markersLayer);
    const dayLabel = dayLabelFor(stop.dayId);
    m.bindPopup(`<strong>${escapeHtml(stop.name)}</strong><br>${escapeHtml(stop.address)}${stop.time ? `<br>🕒 ${escapeHtml(stop.time)}` : ''}${dayLabel ? `<br>📅 ${escapeHtml(dayLabel)}` : ''}${stop.notes ? `<br><em>${escapeHtml(stop.notes)}</em>` : ''}${mapLinksHtml(stop.name, stop.lat, stop.lng)}`);
    attachHoverPopup(m);
    bounds.push([stop.lat, stop.lng]);
  });

  // Draw path(s): if a specific day is active, connect its stops in order.
  // If "all" is active, draw one path per day.
  if (state.activeDay === 'all') {
    sortedDays().forEach(day => {
      const dayStops = stopsForDay(day.id);
      if (dayStops.length > 1) {
        const latlngs = dayStops.map(s => [s.lat, s.lng]);
        L.polyline(latlngs, { color: dayColor(day.id), weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(pathLayer);
      }
    });
  } else {
    const dayStops = stopsForDay(state.activeDay);
    if (dayStops.length > 1) {
      const latlngs = dayStops.map(s => [s.lat, s.lng]);
      L.polyline(latlngs, { color: dayColor(state.activeDay), weight: 4, opacity: 0.85 }).addTo(pathLayer);
    }
  }

  if (bounds.length) {
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
  }
}

// ---------- Data helpers ----------
function stopsForDay(dayId) {
  return state.stops
    .filter(s => s.dayId === dayId)
    .sort((a, b) => a.order - b.order);
}

function getVisibleStops() {
  if (state.activeDay === 'all') {
    return sortedDays().flatMap(d => stopsForDay(d.id));
  }
  return stopsForDay(state.activeDay);
}

function dayLabelFor(dayId) {
  const d = state.days.find(d => d.id === dayId);
  return d ? dayDisplayLabel(d) : '';
}

function nextOrderForDay(dayId) {
  const dayStops = stopsForDay(dayId);
  return dayStops.length ? Math.max(...dayStops.map(s => s.order)) + 1 : 0;
}

// Two-click confirm: first click turns the button into a "Confirm?" state for a
// few seconds; a second click within that window runs the action. Avoids native
// confirm()/prompt() dialogs, which are blocking and unsupported in some embedded browsers.
function confirmAction(button, message, onConfirm) {
  if (button.dataset.confirming === 'true') {
    clearTimeout(button._confirmTimeout);
    onConfirm();
    return;
  }
  const original = button.textContent;
  button.dataset.confirming = 'true';
  button.textContent = message;
  button._confirmTimeout = setTimeout(() => {
    button.dataset.confirming = 'false';
    button.textContent = original;
  }, 3000);
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Rendering: sidebar ----------
function renderAirbnb() {
  const el = document.getElementById('airbnbDisplay');
  if (state.airbnb) {
    el.classList.remove('empty');
    el.innerHTML = `<strong>${escapeHtml(state.airbnb.name || 'Airbnb')}</strong><br>${escapeHtml(state.airbnb.address)}`;
  } else {
    el.classList.add('empty');
    el.textContent = 'No Airbnb address set yet.';
  }
}

function renderDayTabs() {
  const list = document.getElementById('dayTabList');
  list.innerHTML = '';

  const allTab = document.createElement('button');
  allTab.className = 'day-tab' + (state.activeDay === 'all' ? ' active' : '');
  allTab.textContent = 'All Days';
  allTab.onclick = () => { state.activeDay = 'all'; saveState(); renderAll(); };
  list.appendChild(allTab);

  sortedDays().forEach(day => {
    const tab = document.createElement('button');
    tab.className = 'day-tab' + (state.activeDay === day.id ? ' active' : '');
    tab.innerHTML = `${escapeHtml(dayDisplayLabel(day))} <span class="remove-day" title="Delete this day">✕</span>`;
    const removeBtn = tab.querySelector('.remove-day');
    removeBtn.onclick = (e) => {
      e.stopPropagation();
      confirmAction(removeBtn, 'Confirm ✕', () => {
        state.stops = state.stops.filter(s => s.dayId !== day.id);
        state.days = state.days.filter(d => d.id !== day.id);
        if (state.activeDay === day.id) state.activeDay = 'all';
        saveState();
        renderAll();
      });
    };
    tab.onclick = () => { state.activeDay = day.id; saveState(); renderAll(); };
    list.appendChild(tab);
  });

  // populate the "add stop" day select
  const select = document.getElementById('stopDay');
  select.innerHTML = '';
  if (!state.days.length) {
    const opt = document.createElement('option');
    opt.textContent = 'Add a day first ->';
    opt.disabled = true;
    select.appendChild(opt);
  } else {
    sortedDays().forEach(day => {
      const opt = document.createElement('option');
      opt.value = day.id;
      opt.textContent = dayDisplayLabel(day);
      select.appendChild(opt);
    });
  }
}

function renderStopList() {
  const title = document.getElementById('stopListTitle');
  title.textContent = state.activeDay === 'all' ? 'All Stops' : `${dayLabelFor(state.activeDay)} — Path`;

  const list = document.getElementById('stopList');
  list.innerHTML = '';

  const stops = state.activeDay === 'all'
    ? sortedDays().flatMap(d => stopsForDay(d.id))
    : stopsForDay(state.activeDay);

  if (!stops.length) {
    const li = document.createElement('li');
    li.style.color = '#918c7c';
    li.style.fontSize = '13px';
    li.textContent = 'No stops yet.';
    list.appendChild(li);
    return;
  }

  stops.forEach((stop, i) => {
    const li = document.createElement('li');
    li.className = 'stop-item';
    const dayStops = stopsForDay(stop.dayId);
    const posInDay = dayStops.findIndex(s => s.id === stop.id);

    li.innerHTML = `
      <div class="stop-top">
        <div>
          <div class="stop-name">${posInDay + 1}. ${escapeHtml(stop.name)}</div>
          <div class="stop-meta">${escapeHtml(stop.address)}${stop.time ? ' · 🕒 ' + escapeHtml(stop.time) : ''}</div>
          ${stop.notes ? `<div class="stop-notes">${escapeHtml(stop.notes)}</div>` : ''}
        </div>
        <span class="stop-day-pill">${escapeHtml(dayLabelFor(stop.dayId))}</span>
      </div>
      <div class="stop-actions">
        <button data-action="up">↑ Move up</button>
        <button data-action="down">↓ Move down</button>
        <button data-action="delete" class="delete">Delete</button>
      </div>
    `;

    li.querySelector('[data-action="up"]').onclick = () => moveStop(stop.id, -1);
    li.querySelector('[data-action="down"]').onclick = () => moveStop(stop.id, 1);
    const deleteBtn = li.querySelector('[data-action="delete"]');
    deleteBtn.onclick = () => {
      confirmAction(deleteBtn, 'Confirm?', () => {
        state.stops = state.stops.filter(s => s.id !== stop.id);
        saveState();
        renderAll();
      });
    };

    list.appendChild(li);
  });
}

function moveStop(stopId, direction) {
  const stop = state.stops.find(s => s.id === stopId);
  if (!stop) return;
  const dayStops = stopsForDay(stop.dayId);
  const idx = dayStops.findIndex(s => s.id === stopId);
  const swapIdx = idx + direction;
  if (swapIdx < 0 || swapIdx >= dayStops.length) return;
  const other = dayStops[swapIdx];
  const tmp = stop.order;
  stop.order = other.order;
  other.order = tmp;
  saveState();
  renderAll();
}

function renderAll() {
  renderAirbnb();
  renderDayTabs();
  renderStopList();
  renderMap();
}

// ---------- Event wiring ----------
document.getElementById('airbnbForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('airbnbAddress');
  const address = input.value.trim();
  if (!address) return;
  try {
    const result = await geocode(address);
    state.airbnb = { name: 'Airbnb', address, lat: result.lat, lng: result.lng };
    saveState();
    input.value = '';
    renderAll();
  } catch (err) {
    alert('Could not find that address: ' + err.message);
  }
});

document.getElementById('addDayForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('newDayDate');
  const date = input.value;
  if (!date) return;
  if (state.days.some(d => d.date === date)) {
    input.value = '';
    return;
  }
  const day = { id: uid(), date };
  state.days.push(day);
  state.activeDay = day.id;
  input.value = '';
  saveState();
  renderAll();
});

document.getElementById('stopForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const status = document.getElementById('stopFormStatus');
  const name = document.getElementById('stopName').value.trim();
  const address = document.getElementById('stopAddress').value.trim();
  const dayId = document.getElementById('stopDay').value;
  const time = document.getElementById('stopTime').value.trim();
  const notes = document.getElementById('stopNotes').value.trim();

  if (!state.days.length) {
    status.textContent = 'Add a day before adding stops.';
    status.className = 'error';
    return;
  }
  if (!name || !address || !dayId) return;

  status.textContent = 'Looking up address...';
  status.className = '';

  try {
    const result = await geocode(address);
    state.stops.push({
      id: uid(),
      name,
      address,
      lat: result.lat,
      lng: result.lng,
      dayId,
      time,
      notes,
      order: nextOrderForDay(dayId),
    });
    saveState();
    document.getElementById('stopForm').reset();
    status.textContent = `Added "${name}".`;
    status.className = 'success';
    renderAll();
  } catch (err) {
    status.textContent = 'Could not find that address: ' + err.message;
    status.className = 'error';
  }
});

document.getElementById('exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'chicago-trip-itinerary.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

document.getElementById('importInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!imported.days || !imported.stops) throw new Error('Invalid file format');
      state = imported;
      state.activeDay = 'all';
      saveState();
      renderAll();
    } catch (err) {
      alert('Could not import that file: ' + err.message);
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

document.getElementById('sidebarHandle').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('expanded');
});

// ---------- Init ----------
renderAll();

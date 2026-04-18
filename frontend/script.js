const API_BASE = 'http://localhost:5000';

const STATE_COLORS = {
    'IDLE': '#7f8c8d',
    'MOVING': '#3498db',
    'PLATOON': '#27ae60'
};

const LANE_OFFSETS = {
    'LEFT': -0.00002,
    'CENTER': 0,
    'RIGHT': 0.00002
};

let map;
let frames = [];
let currentFrame = 0;
let isPlaying = true;
let speed = 1;
let intervalId = null;
let podMarkers = {};
let platoonPolyline = null;

async function init() {
    map = L.map('map').setView([19.076, 72.8777], 15);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19
    }).addTo(map);

    await loadFrames();
    setupControls();
    startAnimation();
    updateDisplay();
}

async function loadFrames() {
    try {
        const response = await fetch(`${API_BASE}/frames`);
        frames = await response.json();
        document.getElementById('timeline').max = frames.length - 1;
    } catch (error) {
        console.error('Error loading frames:', error);
    }
}

function setupControls() {
    document.getElementById('playPauseBtn').addEventListener('click', togglePlayPause);
    document.getElementById('resetBtn').addEventListener('click', resetAnimation);

    document.querySelectorAll('.speed-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            speed = parseFloat(e.target.dataset.speed);
        });
    });

    document.getElementById('timeline').addEventListener('input', (e) => {
        currentFrame = parseInt(e.target.value);
        updateDisplay();
    });
}

function togglePlayPause() {
    isPlaying = !isPlaying;
    document.getElementById('playPauseBtn').textContent = isPlaying ? 'Pause' : 'Play';
    if (isPlaying) {
        startAnimation();
    } else {
        stopAnimation();
    }
}

function resetAnimation() {
    currentFrame = 0;
    document.getElementById('timeline').value = 0;
    updateDisplay();
}

function startAnimation() {
    if (intervalId) clearInterval(intervalId);
    const interval = 1000 / speed;
    intervalId = setInterval(() => {
        currentFrame = (currentFrame + 1) % frames.length;
        document.getElementById('timeline').value = currentFrame;
        updateDisplay();
    }, interval);
}

function stopAnimation() {
    if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
    }
}

function updateDisplay() {
    if (frames.length === 0) return;

    const frame = frames[currentFrame];
    const timestamp = frame.timestamp;
    const pods = frame.pods;

    document.getElementById('timestamp').textContent = `Time: ${timestamp.toFixed(1)}s`;
    document.getElementById('podCount').textContent = `Pods: ${pods.length}`;

    updatePodMarkers(pods);
    updatePlatoonLine(pods);
}

function updatePodMarkers(pods) {
    const bounds = [];

    pods.forEach(pod => {
        const pos = pod.position;
        const laneOffset = pod.metadata?.lane_offset || 'CENTER';
        const offset = LANE_OFFSETS[laneOffset] || 0;

        const lat = pos.lat + offset;
        const lon = pos.lon + offset;

        bounds.push([lat, lon]);

        if (!podMarkers[pod.pod_id]) {
            podMarkers[pod.pod_id] = createPodMarker(pod, lat, lon);
        } else {
            podMarkers[pod.pod_id].setLatLng([lat, lon]);
            updateMarkerIcon(podMarkers[pod.pod_id], pod);
        }
    });

    Object.keys(podMarkers).forEach(podId => {
        if (!pods.find(p => p.pod_id === podId)) {
            map.removeLayer(podMarkers[podId]);
            delete podMarkers[podId];
        }
    });

    if (bounds.length > 0) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    }
}

function createPodMarker(pod, lat, lon) {
    const color = STATE_COLORS[pod.state] || STATE_COLORS['IDLE'];

    const icon = L.divIcon({
        className: 'pod-marker',
        html: `<div style="
            background: ${color};
            width: 20px;
            height: 20px;
            border-radius: 50%;
            border: 3px solid white;
            box-shadow: 0 2px 6px rgba(0,0,0,0.3);
        "></div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
    });

    const marker = L.marker([lat, lon], { icon }).addTo(map);

    const popupContent = `
        <div class="pod-popup">
            <h4>${pod.pod_id}</h4>
            <div>State: <span class="pod-${pod.state.toLowerCase()}">${pod.state}</span></div>
            <div>Speed: ${pod.physics.speed_ms.toFixed(1)} m/s</div>
            <div>Lane: ${pod.metadata?.lane_offset || 'CENTER'}</div>
            <div>Acceleration: ${pod.physics.acceleration_ms2} m/s²</div>
            <div>Trend: ${pod.physics.trend}</div>
        </div>
    `;

    marker.bindPopup(popupContent);

    return marker;
}

function updateMarkerIcon(marker, pod) {
    const color = STATE_COLORS[pod.state] || STATE_COLORS['IDLE'];

    const icon = L.divIcon({
        className: 'pod-marker',
        html: `<div style="
            background: ${color};
            width: 20px;
            height: 20px;
            border-radius: 50%;
            border: 3px solid white;
            box-shadow: 0 2px 6px rgba(0,0,0,0.3);
        "></div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
    });

    marker.setIcon(icon);

    const popupContent = `
        <div class="pod-popup">
            <h4>${pod.pod_id}</h4>
            <div>State: <span class="pod-${pod.state.toLowerCase()}">${pod.state}</span></div>
            <div>Speed: ${pod.physics.speed_ms.toFixed(1)} m/s</div>
            <div>Lane: ${pod.metadata?.lane_offset || 'CENTER'}</div>
            <div>Acceleration: ${pod.physics.acceleration_ms2} m/s²</div>
            <div>Trend: ${pod.physics.trend}</div>
        </div>
    `;

    marker.setPopupContent(popupContent);
}

function updatePlatoonLine(pods) {
    const platoonPods = pods.filter(p => p.state === 'PLATOON');

    if (platoonPolyline) {
        map.removeLayer(platoonPolyline);
        platoonPolyline = null;
    }

    if (platoonPods.length >= 2) {
        const lineCoords = platoonPods.map(pod => {
            const laneOffset = pod.metadata?.lane_offset || 'CENTER';
            const offset = LANE_OFFSETS[laneOffset] || 0;
            return [pod.position.lat + offset, pod.position.lon + offset];
        });

        platoonPolyline = L.polyline(lineCoords, {
            color: '#27ae60',
            weight: 4,
            opacity: 0.7,
            dashArray: '10, 10'
        }).addTo(map);
    }
}

document.addEventListener('DOMContentLoaded', init);
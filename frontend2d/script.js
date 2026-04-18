const STATE_COLORS = {
    'IDLE': { bg: '#888888', class: 'idle', label: 'IDLE' },
    'MOVING': { bg: '#3498db', class: 'moving', label: 'MOVING' },
    'PLATOON': { bg: '#27ae60', class: 'platoon', label: 'PLATOON' },
    'REACHED': { bg: '#9b59b6', class: 'reached', label: 'REACHED' },
    'CHARGING': { bg: '#f39c12', class: 'charging', label: 'CHARGING' },
    'USER_LEAD': { bg: '#e74c3c', class: 'user', label: 'USER' }
};

const SUBSTATE_COLORS = {
    'STATIONARY': '#888888',
    'ACCELERATE': '#3498db',
    'STABLE': '#27ae60',
    'MERGE': '#f39c12',
    'DEMERGE': '#e74c3c',
    'STOPPED': '#9b59b6'
};

let map;
let frames = [];
let currentFrame = 0;
let isPlaying = false;
let speed = 1;
let intervalId = null;
let podMarkers = {};
let routeLines = [];
let progressLines = [];
let trailLines = [];
let speedArrows = [];
let platoonCircles = [];
let heatmapLayer = null;
let miniMap = null;
let bookmarks = [];
let analyticsData = {};
let referencePoint = { lat: 19.076, lon: 72.8777 };
const TRAIL_LENGTH = 10;
let trailEnabled = false;
let vectorsEnabled = false;

function initMap() {
    map = L.map('map').setView([referencePoint.lat, referencePoint.lon], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    L.control.scale({ imperial: false }).addTo(map);

    const darkMap = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; CARTO', subdomains: 'abcd', maxZoom: 19
    });

    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        attribution: '&copy; Esri'
    });

    L.control.layers({
        'Street': L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'),
        'Dark': darkMap,
        'Satellite': satellite
    }).addTo(map);
}

function createPodIcon(pod) {
    const isLead = pod.pod_id === 'USER_LEAD';
    const stateInfo = isLead ? STATE_COLORS['USER_LEAD'] : (STATE_COLORS[pod.state] || STATE_COLORS['IDLE']);
    const substate = pod.substate || '';
    
    let label = pod.pod_id.replace('POD_', '').replace('USER_LEAD', 'U');
    if (isLead) label = 'U';

    const icon = L.divIcon({
        className: 'pod-marker',
        html: `<div class="pod-icon ${stateInfo.class}" style="${substate ? 'border-left: 3px solid ' + (SUBSTATE_COLORS[substate] || '#fff') : ''}">${label}</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18]
    });
    return icon;
}

function updatePodMeshes(pods) {
    const activeIds = new Set();

    pods.forEach(pod => {
        activeIds.add(pod.pod_id);
        const pos = pod.position;

        if (podMarkers[pod.pod_id]) {
            podMarkers[pod.pod_id].setLatLng([pos.lat, pos.lon]);
            podMarkers[pod.pod_id].setIcon(createPodIcon(pod));
            podMarkers[pod.pod_id].getPopup().setContent(createPodPopupContent(pod));
        } else {
            const marker = L.marker([pos.lat, pos.lon], { icon: createPodIcon(pod) })
                .bindPopup(createPodPopupContent(pod))
                .addTo(map);
            podMarkers[pod.pod_id] = marker;
        }
    });

    Object.keys(podMarkers).forEach(podId => {
        if (!activeIds.has(podId)) {
            map.removeLayer(podMarkers[podId]);
            delete podMarkers[podId];
        }
    });
}

function createPodPopupContent(pod) {
    const isLead = pod.pod_id === 'USER_LEAD';
    const stateInfo = isLead ? STATE_COLORS['USER_LEAD'] : (STATE_COLORS[pod.state] || STATE_COLORS['IDLE']);
    const substate = pod.substate || 'N/A';
    const substateColor = SUBSTATE_COLORS[substate] || '#888';
    const road = pod.metadata?.current_road || 'Unknown';
    const dist = pod.metadata?.dist_remaining !== undefined ? pod.metadata.dist_remaining + 'm' : 'N/A';
    
    return `
        <div class="pod-popup">
            <h4>${pod.pod_id}</h4>
            <p><span class="label">State:</span> <span style="color:${stateInfo.bg}">${pod.state}</span></p>
            <p><span class="label">Substate:</span> <span style="color:${substateColor}">${substate}</span></p>
            <p><span class="label">Road:</span> ${road}</p>
            <p><span class="label">Remaining:</span> ${dist}</p>
            <p><span class="label">Lat:</span> ${pod.position.lat.toFixed(6)}</p>
            <p><span class="label">Lon:</span> ${pod.position.lon.toFixed(6)}</p>
        </div>
    `;
}

function extractAndDrawRoutes() {
    routeLines.forEach(line => map.removeLayer(line));
    routeLines = [];
    progressLines.forEach(line => map.removeLayer(line));
    progressLines = [];

    if (frames.length === 0) return;

    const firstFrame = frames[0];
    const lastFrame = frames[frames.length - 1];
    
    const allCoords = [];
    firstFrame.pods.forEach(pod => {
        const lastPodData = lastFrame.pods.find(p => p.pod_id === pod.pod_id);
        if (lastPodData) {
            allCoords.push([pod.position.lat, pod.position.lon]);
            allCoords.push([lastPodData.position.lat, lastPodData.position.lon]);
        }
    });

    if (allCoords.length >= 2) {
        const bounds = L.latLngBounds(allCoords);
        map.fitBounds(bounds, { padding: [50, 50] });
    }

    const uniqueRoutes = new Map();
    
    frames.forEach((frame, frameIdx) => {
        frame.pods.forEach(pod => {
            if (!uniqueRoutes.has(pod.pod_id)) {
                uniqueRoutes.set(pod.pod_id, []);
            }
            uniqueRoutes.get(pod.pod_id).push({
                lat: pod.position.lat,
                lon: pod.position.lon,
                frame: frameIdx
            });
        });
    });

    uniqueRoutes.forEach((coords, podId) => {
        coords.sort((a, b) => a.frame - b.frame);
        const routeCoords = coords.map(c => [c.lat, c.lon]);
        
        const isLead = podId === 'USER_LEAD';
        const color = isLead ? '#e74c3c' : '#3498db';
        const weight = isLead ? 6 : 4;
        const dashArray = isLead ? null : '10, 5';

        const polyline = L.polyline(routeCoords, {
            color: color,
            weight: weight,
            opacity: 0.7,
            dashArray: dashArray
        }).bindTooltip(podId, { permanent: false, direction: 'center' }).addTo(map);

        routeLines.push(polyline);
    });
}

function drawProgressLine(podId, progress) {
    if (frames.length === 0 || currentFrame >= frames.length) return;
    
    const frame = frames[currentFrame];
    const pod = frame.pods.find(p => p.pod_id === podId);
    if (!pod) return;

    const routeCoords = [];
    
    for (let i = 0; i <= currentFrame; i++) {
        const f = frames[i];
        const p = f.pods.find(pod => pod.pod_id === podId);
        if (p) {
            routeCoords.push([p.position.lat, p.position.lon]);
        }
    }

    if (routeCoords.length >= 2) {
        const isLead = podId === 'USER_LEAD';
        const color = isLead ? '#e74c3c' : '#27ae60';
        
        const line = L.polyline(routeCoords, {
            color: color,
            weight: 8,
            opacity: 0.9
        }).addTo(map);
        
        progressLines.push(line);
    }
}

function clearProgressLines() {
    progressLines.forEach(line => map.removeLayer(line));
    progressLines = [];
}

function drawTrailEffect() {
    trailLines.forEach(line => map.removeLayer(line));
    trailLines = [];

    if (currentFrame < 1) return;

    const pods = frames[currentFrame].pods;
    pods.forEach(pod => {
        const trailCoords = [];
        for (let i = Math.max(0, currentFrame - TRAIL_LENGTH); i <= currentFrame; i++) {
            const f = frames[i];
            const p = f.pods.find(podId => podId.pod_id === pod.pod_id);
            if (p) trailCoords.push([p.position.lat, p.position.lon]);
        }

        if (trailCoords.length >= 2) {
            const isLead = pod.pod_id === 'USER_LEAD';
            const color = isLead ? '#e74c3c' : '#3498db';
            
            const polyline = L.polyline(trailCoords, {
                color: color,
                weight: 3,
                opacity: 0.4,
                smoothFactor: 1
            }).addTo(map);
            trailLines.push(polyline);
        }
    });
}

function drawSpeedVectors() {
    speedArrows.forEach(arrow => map.removeLayer(arrow));
    speedArrows = [];

    if (currentFrame < 1 || currentFrame >= frames.length - 1) return;

    const currentPods = frames[currentFrame].pods;
    const nextPods = frames[currentFrame + 1].pods;

    currentPods.forEach(pod => {
        const nextPod = nextPods.find(p => p.pod_id === pod.pod_id);
        if (!nextPod) return;

        const dx = nextPod.position.lon - pod.position.lon;
        const dy = nextPod.position.lat - pod.position.lat;
        
        if (Math.abs(dx) < 0.0001 && Math.abs(dy) < 0.0001) return;

        const angle = Math.atan2(dy, dx) * 180 / Math.PI;
        const distance = Math.sqrt(dx * dx + dy * dy);
        const magnitude = Math.min(distance * 1000, 30);

        const isLead = pod.pod_id === 'USER_LEAD';
        const color = isLead ? '#e74c3c' : '#27ae60';

        const arrowIcon = L.divIcon({
            className: 'speed-arrow',
            html: `<div style="width: 0; height: 0; border-left: 8px solid transparent; border-right: 8px solid transparent; border-bottom: ${magnitude}px solid ${color}; transform: rotate(${angle + 90}deg); opacity: 0.7;"></div>`,
            iconSize: [16, magnitude],
            iconAnchor: [8, magnitude / 2]
        });

        const arrow = L.marker([pod.position.lat, pod.position.lon], {
            icon: arrowIcon,
            interactive: false
        }).addTo(map);
        speedArrows.push(arrow);
    });
}

function updatePlatoonConnections(pods) {
    // Clear previous platoon circles to prevent layer leak
    platoonCircles.forEach(circle => map.removeLayer(circle));
    platoonCircles = [];

    const platoonPods = pods.filter(p => p.state === 'PLATOON' || p.substate === 'MERGE');
    
    platoonPods.forEach(pod => {
        const pos = pod.position;
        const circle = L.circle([pos.lat, pos.lon], {
            radius: 50,
            color: '#27ae60',
            fillColor: '#27ae60',
            fillOpacity: 0.1,
            weight: 2,
            dashArray: '5, 10'
        }).addTo(map);
        platoonCircles.push(circle);
    });
}

function updateDisplay() {
    if (frames.length === 0) return;

    const frame = frames[currentFrame];
    const timestamp = frame.timestamp;
    const pods = frame.pods;

    document.getElementById('time').textContent = `${timestamp.toFixed(1)}s`;
    document.getElementById('count').textContent = pods.length;
    document.getElementById('status').textContent = isPlaying ? 'Playing' : 'Paused';
    document.getElementById('timeline').max = frames.length - 1;
    document.getElementById('timeline').value = currentFrame;
    document.getElementById('timelineValue').textContent = `${currentFrame + 1}/${frames.length}`;

    const stateCounts = {};
    pods.forEach(p => {
        stateCounts[p.state] = (stateCounts[p.state] || 0) + 1;
    });
    document.getElementById('states').textContent = Object.entries(stateCounts)
        .map(([s, c]) => `${s}: ${c}`).join(', ');

    updatePodList(pods);
    updatePodMeshes(pods);
    updatePlatoonConnections(pods);
    if (trailEnabled) drawTrailEffect();
    if (vectorsEnabled) drawSpeedVectors();
    updateAnalytics();
}

function updatePodList(pods) {
    const listEl = document.getElementById('podList');
    listEl.innerHTML = pods.map(pod => {
        const isLead = pod.pod_id === 'USER_LEAD';
        const stateInfo = isLead ? STATE_COLORS['USER_LEAD'] : (STATE_COLORS[pod.state] || STATE_COLORS['IDLE']);
        return `
            <div class="pod-item">
                <span class="pod-dot ${stateInfo.class}"></span>
                <span class="pod-id">${pod.pod_id}</span>
                <span class="pod-state">${pod.state}</span>
            </div>
        `;
    }).join('');
}

function togglePlayPause() {
    isPlaying = !isPlaying;
    document.getElementById('playPauseBtn').textContent = isPlaying ? 'Pause' : 'Play';
    if (isPlaying) startAnimation();
    else stopAnimation();
    updateDisplay();
}

function resetAnimation() {
    currentFrame = 0;
    updateDisplay();
}

function startAnimation() {
    if (intervalId) clearInterval(intervalId);
    const interval = 1000 / speed;
    intervalId = setInterval(() => {
        currentFrame = (currentFrame + 1) % frames.length;
        updateDisplay();
    }, interval);
}

function stopAnimation() {
    if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
    }
}

async function loadJSONFile(file) {
    try {
        const text = await file.text();
        frames = JSON.parse(text);

        if (frames.length > 0) {
            const firstPod = frames[0].pods[0];
            if (firstPod?.position) {
                referencePoint.lat = firstPod.position.lat;
                referencePoint.lon = firstPod.position.lon;
            }
        }

        document.getElementById('fileName').textContent = file.name;
        document.getElementById('fileInfo').textContent = `${frames.length} frames, ${frames[0]?.pods?.length || 0} pods`;
        currentFrame = 0;
        
        calculateAnalytics();
        extractAndDrawRoutes();
        updateDisplay();

        if (!isPlaying) togglePlayPause();

    } catch (error) {
        console.error('Error loading file:', error);
        alert('Error loading JSON file: ' + error.message);
    }
}

function setupControls() {
    document.getElementById('playPauseBtn').addEventListener('click', togglePlayPause);
    document.getElementById('resetBtn').addEventListener('click', resetAnimation);

    document.getElementById('jsonFile').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) loadJSONFile(file);
    });

    const dropzone = document.getElementById('dropzone');
    
    dropzone.addEventListener('click', () => document.getElementById('jsonFile').click());
    
    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer.files[0];
        if (file) loadJSONFile(file);
    });

    document.querySelectorAll('.speed-btns button').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.speed-btns button').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            speed = parseFloat(e.target.dataset.speed);
            if (isPlaying) startAnimation();
        });
    });

    document.getElementById('timeline').addEventListener('input', (e) => {
        currentFrame = parseInt(e.target.value);
        updateDisplay();
    });

    document.getElementById('bookmarkBtn')?.addEventListener('click', addBookmark);

    document.getElementById('trailBtn')?.addEventListener('click', function() {
        this.classList.toggle('active');
        trailEnabled = this.classList.contains('active');
        if (trailEnabled) {
            drawTrailEffect();
        } else {
            trailLines.forEach(line => map.removeLayer(line));
            trailLines = [];
        }
    });

    document.getElementById('vectorBtn')?.addEventListener('click', function() {
        this.classList.toggle('active');
        vectorsEnabled = this.classList.contains('active');
        if (vectorsEnabled) {
            drawSpeedVectors();
        } else {
            speedArrows.forEach(arrow => map.removeLayer(arrow));
            speedArrows = [];
        }
    });

    document.getElementById('heatmapBtn')?.addEventListener('click', function() {
        this.classList.toggle('active');
        toggleHeatmap();
    });

    document.getElementById('minimapBtn')?.addEventListener('click', function() {
        this.classList.toggle('active');
        const minimap = document.getElementById('minimap');
        if (this.classList.contains('active')) {
            minimap.style.display = 'block';
            createMiniMap();
        } else {
            minimap.style.display = 'none';
            if (miniMap) {
                miniMap.remove();
                miniMap = null;
            }
        }
    });
}

function calculateAnalytics() {
    if (frames.length === 0) return;

    analyticsData = {
        totalDistance: {},
        avgSpeed: {},
        stateDuration: {},
        totalTime: frames[frames.length - 1].timestamp
    };

    const podIds = new Set();
    frames.forEach(frame => {
        frame.pods.forEach(pod => podIds.add(pod.pod_id));
    });

    podIds.forEach(podId => {
        analyticsData.totalDistance[podId] = 0;
        analyticsData.avgSpeed[podId] = { sum: 0, count: 0 };
        analyticsData.stateDuration[podId] = { IDLE: 0, MOVING: 0, PLATOON: 0, REACHED: 0, CHARGING: 0 };
    });

    for (let i = 1; i < frames.length; i++) {
        const prevFrame = frames[i - 1];
        const currFrame = frames[i];
        const dt = currFrame.timestamp - prevFrame.timestamp;

        currFrame.pods.forEach(pod => {
            const prevPod = prevFrame.pods.find(p => p.pod_id === pod.pod_id);
            if (!prevPod) return;

            const dist = haversineDistance(
                prevPod.position.lat, prevPod.position.lon,
                pod.position.lat, pod.position.lon
            );
            analyticsData.totalDistance[pod.pod_id] += dist;

            if (dt > 0) {
                const speed = (dist / dt) * 1000;
                analyticsData.avgSpeed[pod.pod_id].sum += speed;
                analyticsData.avgSpeed[pod.pod_id].count++;
            }

            if (analyticsData.stateDuration[pod.pod_id][pod.state] !== undefined) {
                analyticsData.stateDuration[pod.pod_id][pod.state] += dt;
            }
        });
    }

    Object.keys(analyticsData.avgSpeed).forEach(podId => {
        const data = analyticsData.avgSpeed[podId];
        analyticsData.avgSpeed[podId] = data.count > 0 ? (data.sum / data.count).toFixed(1) : 0;
    });
}

function haversineDistance(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

function updateAnalytics() {
    const analyticsEl = document.getElementById('analyticsContent');
    if (!analyticsEl || Object.keys(analyticsData).length === 0) return;

    let html = '<div class="analytics-summary">';
    let totalDist = 0;
    Object.values(analyticsData.totalDistance).forEach(d => totalDist += d);
    html += `<p>Total Distance: ${(totalDist * 1000).toFixed(0)}m</p>`;
    html += `<p>Simulation Time: ${analyticsData.totalTime?.toFixed(1) || 0}s</p>`;
    html += '</div>';

    html += '<div class="pod-analytics">';
    Object.keys(analyticsData.totalDistance).forEach(podId => {
        const dist = analyticsData.totalDistance[podId];
        const speed = analyticsData.avgSpeed[podId];
        const states = analyticsData.stateDuration[podId];
        
        html += `<div class="pod-analytics-item">
            <strong>${podId}</strong>
            <span>${(dist * 1000).toFixed(0)}m</span>
            <span>${speed} m/s</span>
        </div>`;
    });
    html += '</div>';

    analyticsEl.innerHTML = html;
}

function addBookmark() {
    bookmarks.push({
        frame: currentFrame,
        timestamp: frames[currentFrame]?.timestamp || 0,
        label: `Frame ${currentFrame + 1}`
    });
    updateBookmarkList();
}

function updateBookmarkList() {
    const listEl = document.getElementById('bookmarkList');
    if (!listEl) return;

    listEl.innerHTML = bookmarks.map((b, i) => `
        <div class="bookmark-item" onclick="jumpToBookmark(${b.frame})">
            <span>${b.label}</span>
            <span class="bookmark-time">${b.timestamp.toFixed(1)}s</span>
            <span class="bookmark-remove" onclick="removeBookmark(${i}, event)">×</span>
        </div>
    `).join('');
}

function jumpToBookmark(frame) {
    currentFrame = parseInt(frame);
    updateDisplay();
}

function removeBookmark(index, event) {
    event.stopPropagation();
    bookmarks.splice(index, 1);
    updateBookmarkList();
}

function createMiniMap() {
    if (frames.length === 0) return;

    const allCoords = [];
    frames.forEach(frame => {
        frame.pods.forEach(pod => {
            allCoords.push([pod.position.lat, pod.position.lon]);
        });
    });

    if (allCoords.length === 0) return;

    const bounds = L.latLngBounds(allCoords);
    
    miniMap = L.map('minimap', {
        center: bounds.getCenter(),
        zoom: 10,
        zoomControl: false,
        attributionControl: false
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 15
    }).addTo(miniMap);

    const rect = L.rectangle(bounds, {
        color: '#3498db',
        weight: 2,
        fillOpacity: 0.1
    }).addTo(miniMap);

    miniMap.fitBounds(bounds);
}

function createHeatmap() {
    if (heatmapLayer) {
        map.removeLayer(heatmapLayer);
        heatmapLayer = null;
    }

    const heatmapGroup = L.layerGroup().addTo(map);
    
    const densityMap = {};
    frames.forEach(frame => {
        frame.pods.forEach(pod => {
            const key = `${pod.position.lat.toFixed(3)},${pod.position.lon.toFixed(3)}`;
            densityMap[key] = (densityMap[key] || 0) + 1;
        });
    });

    Object.entries(densityMap).forEach(([key, count]) => {
        const [lat, lon] = key.split(',').map(Number);
        const intensity = Math.min(count / 5, 1);
        
        const color = intensity > 0.7 ? '#e74c3c' : 
                      intensity > 0.4 ? '#f39c12' : 
                      '#3498db';
        
        L.circle([lat, lon], {
            radius: 100 + (intensity * 100),
            color: color,
            fillColor: color,
            fillOpacity: 0.3 * intensity,
            weight: 1
        }).addTo(heatmapGroup);
    });

    heatmapLayer = heatmapGroup;
}

function toggleHeatmap() {
    if (!heatmapLayer) {
        createHeatmap();
    } else {
        map.removeLayer(heatmapLayer);
        heatmapLayer = null;
    }
}

function toggleTrail() {
    drawTrailEffect();
}

function toggleVectors() {
    drawSpeedVectors();
}

document.addEventListener('DOMContentLoaded', () => {
    initMap();
    setupControls();
    updateDisplay();
});
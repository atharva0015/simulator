import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

// ═══════════════════════════════════════════════════
//  CONSTANTS
// ═══════════════════════════════════════════════════

const STATE_COLORS = {
    'IDLE':     0x6b7280,
    'MOVING':   0x4d8bff,
    'PLATOON':  0x34d399,
    'CHARGING': 0xfb923c,
    'ERROR':    0xf87171,
    'REACHED':  0xa78bfa
};

const LANE_OFFSETS = {
    'LEFT': -4, 'CENTER': 0, 'RIGHT': 4,
    'FAR_LEFT': -8, 'FAR_RIGHT': 8
};

const DEFAULT_CENTER = { lat: 19.100, lon: 72.870 };
const TILE_ZOOM = 15;
const TILE_SIZE = 256;
const TILE_SUBDOMAINS = ['a', 'b', 'c', 'd'];

// ═══════════════════════════════════════════════════
//  GLOBALS
// ═══════════════════════════════════════════════════

let scene, camera, renderer, controls, composer;
let frames = [], currentFrame = 0, isPlaying = false, speed = 1;
let intervalId = null, podMeshes = {}, platoonLine = null;
let clock = new THREE.Clock();
let selectedPodId = null;
let raycaster = new THREE.Raycaster();
let mouse = new THREE.Vector2();
let minimapCtx = null;
let trailParticles = [];
let tileGroup = null;
let refCenter = { ...DEFAULT_CENTER };
let refPixel = null;
let tilesLoaded = 0, tilesTotal = 0;

// ═══════════════════════════════════════════════════
//  MERCATOR PROJECTION
// ═══════════════════════════════════════════════════

function lonToTileX(lon, zoom) {
    return ((lon + 180) / 360) * Math.pow(2, zoom);
}

function latToTileY(lat, zoom) {
    const latRad = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * Math.pow(2, zoom);
}

function tileXToLon(x, zoom) {
    return x / Math.pow(2, zoom) * 360 - 180;
}

function tileYToLat(y, zoom) {
    const n = Math.PI - 2 * Math.PI * y / Math.pow(2, zoom);
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function latLonToPixel(lat, lon, zoom) {
    const n = Math.pow(2, zoom);
    const x = ((lon + 180) / 360) * n * TILE_SIZE;
    const latRad = lat * Math.PI / 180;
    const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n * TILE_SIZE;
    return { x, y };
}

function latLonToWorld(lat, lon) {
    if (!refPixel) {
        refPixel = latLonToPixel(refCenter.lat, refCenter.lon, TILE_ZOOM);
    }
    const pixel = latLonToPixel(lat, lon, TILE_ZOOM);
    return {
        x: pixel.x - refPixel.x,
        z: pixel.y - refPixel.y   // Y-down in map = Z-forward in scene
    };
}

// ═══════════════════════════════════════════════════
//  TILE MANAGER
// ═══════════════════════════════════════════════════

function loadMapTiles(centerLat, centerLon, padTiles = 4) {
    // Remove old tiles
    if (tileGroup) {
        scene.remove(tileGroup);
        tileGroup.traverse(child => {
            if (child.isMesh) {
                child.geometry.dispose();
                child.material.dispose();
                if (child.material.map) child.material.map.dispose();
            }
        });
    }

    // Update reference
    refCenter = { lat: centerLat, lon: centerLon };
    refPixel = latLonToPixel(centerLat, centerLon, TILE_ZOOM);

    tileGroup = new THREE.Group();
    scene.add(tileGroup);

    const centerTileX = Math.floor(lonToTileX(centerLon, TILE_ZOOM));
    const centerTileY = Math.floor(latToTileY(centerLat, TILE_ZOOM));

    const minTX = centerTileX - padTiles;
    const maxTX = centerTileX + padTiles;
    const minTY = centerTileY - padTiles;
    const maxTY = centerTileY + padTiles;

    tilesTotal = (maxTX - minTX + 1) * (maxTY - minTY + 1);
    tilesLoaded = 0;

    const textureLoader = new THREE.TextureLoader();
    textureLoader.crossOrigin = 'anonymous';

    const loadingEl = document.getElementById('loading-overlay');
    if (loadingEl) loadingEl.classList.remove('hidden');

    for (let tx = minTX; tx <= maxTX; tx++) {
        for (let ty = minTY; ty <= maxTY; ty++) {
            const subdomain = TILE_SUBDOMAINS[(tx + ty) % TILE_SUBDOMAINS.length];
            const url = `https://${subdomain}.basemaps.cartocdn.com/dark_all/${TILE_ZOOM}/${tx}/${ty}@2x.png`;

            // Position: top-left corner of this tile in pixel coords
            const tilePixelX = tx * TILE_SIZE;
            const tilePixelY = ty * TILE_SIZE;

            // World position (center of tile)
            const worldX = (tilePixelX + TILE_SIZE / 2) - refPixel.x;
            const worldZ = (tilePixelY + TILE_SIZE / 2) - refPixel.y;

            const planeGeo = new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE);
            const planeMat = new THREE.MeshBasicMaterial({
                color: 0x111118,  // placeholder color until texture loads
                side: THREE.FrontSide
            });
            const plane = new THREE.Mesh(planeGeo, planeMat);
            plane.rotation.x = -Math.PI / 2;
            plane.position.set(worldX, 0, worldZ);
            tileGroup.add(plane);

            // Load texture
            textureLoader.load(
                url,
                (texture) => {
                    texture.minFilter = THREE.LinearFilter;
                    texture.magFilter = THREE.LinearFilter;
                    texture.colorSpace = THREE.SRGBColorSpace;
                    plane.material.map = texture;
                    plane.material.color.set(0xffffff);
                    plane.material.needsUpdate = true;

                    tilesLoaded++;
                    if (tilesLoaded >= tilesTotal) {
                        if (loadingEl) loadingEl.classList.add('hidden');
                    }
                },
                undefined,
                () => {
                    // Error loading tile — keep dark placeholder
                    tilesLoaded++;
                    if (tilesLoaded >= tilesTotal) {
                        if (loadingEl) loadingEl.classList.add('hidden');
                    }
                }
            );
        }
    }
}

// ═══════════════════════════════════════════════════
//  LIGHTING
// ═══════════════════════════════════════════════════

function addLights() {
    const ambient = new THREE.AmbientLight(0x334466, 0.8);
    scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0x8899cc, 0.5);
    dirLight.position.set(200, 400, 150);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 10;
    dirLight.shadow.camera.far = 1000;
    dirLight.shadow.camera.left = -500;
    dirLight.shadow.camera.right = 500;
    dirLight.shadow.camera.top = 500;
    dirLight.shadow.camera.bottom = -500;
    scene.add(dirLight);

    const hemi = new THREE.HemisphereLight(0x2a3050, 0x101015, 0.3);
    scene.add(hemi);
}

// ═══════════════════════════════════════════════════
//  POD CREATION
// ═══════════════════════════════════════════════════

function createPodMesh(pod, x, z) {
    const group = new THREE.Group();
    const color = STATE_COLORS[pod.state] || STATE_COLORS['IDLE'];

    // Pod body — slab/vehicle shape
    const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x1a1a2e,
        roughness: 0.2,
        metalness: 0.8
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(4, 1.8, 8), bodyMat);
    body.position.y = 3;
    body.castShadow = true;
    group.add(body);

    // Canopy — transparent cabin
    const cabinMat = new THREE.MeshStandardMaterial({
        color: 0x222244,
        roughness: 0.15,
        metalness: 0.9,
        transparent: true,
        opacity: 0.65
    });
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.4, 4), cabinMat);
    cabin.position.set(0, 4.5, -0.3);
    cabin.castShadow = true;
    group.add(cabin);

    // State accent strip (bottom glow)
    const stripMat = new THREE.MeshStandardMaterial({
        color, emissive: color, emissiveIntensity: 2,
        transparent: true, opacity: 0.9
    });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.12, 8.1), stripMat);
    strip.position.y = 2.05;
    strip.name = 'accentStrip';
    group.add(strip);

    // Side accent lines
    const sideGeo = new THREE.BoxGeometry(0.06, 0.4, 7);
    [-2.05, 2.05].forEach(xOff => {
        const side = new THREE.Mesh(sideGeo, stripMat.clone());
        side.position.set(xOff, 3, 0);
        side.name = 'sideStrip';
        group.add(side);
    });

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.35, 10);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111115, roughness: 0.8, metalness: 0.4 });
    [[-1.8, 2, 2.5], [1.8, 2, 2.5], [-1.8, 2, -2.5], [1.8, 2, -2.5]].forEach(p => {
        const w = new THREE.Mesh(wheelGeo, wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(...p);
        group.add(w);
    });

    // Headlights
    const headMat = new THREE.MeshStandardMaterial({
        color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 3
    });
    [-1.2, 1.2].forEach(xOff => {
        const hl = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6), headMat);
        hl.position.set(xOff, 3, 4.1);
        group.add(hl);
    });

    // Taillights
    const tailMat = new THREE.MeshStandardMaterial({
        color: 0xff1111, emissive: 0xff1111, emissiveIntensity: 2
    });
    [-1.2, 1.2].forEach(xOff => {
        const tl = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 6), tailMat);
        tl.position.set(xOff, 3, -4.1);
        group.add(tl);
    });

    // Ground glow ring
    const ringGeo = new THREE.RingGeometry(3, 3.8, 32);
    const ringMat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.35, side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.15;
    ring.name = 'stateRing';
    group.add(ring);

    // Ground glow disc (soft)
    const discGeo = new THREE.CircleGeometry(5, 24);
    const discMat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.08, side: THREE.DoubleSide
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.1;
    disc.name = 'groundGlow';
    group.add(disc);

    // Vertical "shadow beam" line from pod to ground
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.1, 0),
        new THREE.Vector3(0, 2, 0)
    ]);
    const lineMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.25 });
    const beam = new THREE.Line(lineGeo, lineMat);
    beam.name = 'beam';
    group.add(beam);

    group.position.set(x, 0, z);
    group.userData = { targetX: x, targetZ: z, podId: pod.pod_id, podData: pod };
    scene.add(group);

    return group;
}

function animatePodTo(mesh, pod, x, z) {
    const color = STATE_COLORS[pod.state] || STATE_COLORS['IDLE'];

    mesh.children.forEach(child => {
        if (child.name === 'accentStrip' || child.name === 'sideStrip') {
            child.material.color.setHex(color);
            child.material.emissive.setHex(color);
        }
        if (child.name === 'stateRing' || child.name === 'groundGlow') {
            child.material.color.setHex(color);
        }
        if (child.name === 'beam') {
            child.material.color.setHex(color);
        }
    });

    mesh.userData.targetX = x;
    mesh.userData.targetZ = z;
    mesh.userData.podData = pod;
}

// ═══════════════════════════════════════════════════
//  PLATOON LINE
// ═══════════════════════════════════════════════════

function updatePlatoonLine(pods) {
    if (platoonLine) {
        scene.remove(platoonLine);
        if (platoonLine.geometry) platoonLine.geometry.dispose();
        if (platoonLine.material) platoonLine.material.dispose();
        platoonLine = null;
    }

    const platoonPods = pods.filter(p => p.state === 'PLATOON');
    if (platoonPods.length >= 2) {
        const points = platoonPods.map(pod => {
            const offset = LANE_OFFSETS[pod.metadata?.lane_offset || 'CENTER'] || 0;
            const world = latLonToWorld(pod.position.lat, pod.position.lon);
            return new THREE.Vector3(world.x + offset, 3, world.z);
        });

        const curve = new THREE.CatmullRomCurve3(points);
        const tubeGeo = new THREE.TubeGeometry(curve, 30, 0.2, 6, false);
        const tubeMat = new THREE.MeshStandardMaterial({
            color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 1.5,
            transparent: true, opacity: 0.5
        });
        platoonLine = new THREE.Mesh(tubeGeo, tubeMat);
        scene.add(platoonLine);
    }
}

// ═══════════════════════════════════════════════════
//  TRAIL PARTICLES
// ═══════════════════════════════════════════════════

function addTrailParticle(x, z, color) {
    if (trailParticles.length > 400) return;

    const geo = new THREE.PlaneGeometry(0.6, 0.6);
    const mat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.35, side: THREE.DoubleSide
    });
    const p = new THREE.Mesh(geo, mat);
    p.position.set(
        x + (Math.random() - 0.5) * 1.5,
        0.15,
        z + (Math.random() - 0.5) * 1.5
    );
    p.rotation.x = -Math.PI / 2;
    scene.add(p);
    trailParticles.push({ mesh: p, life: 1.0 });
}

function updateTrails(delta) {
    for (let i = trailParticles.length - 1; i >= 0; i--) {
        const t = trailParticles[i];
        t.life -= delta * 0.7;
        t.mesh.material.opacity = t.life * 0.3;
        t.mesh.scale.setScalar(t.life);
        if (t.life <= 0) {
            scene.remove(t.mesh);
            t.mesh.geometry.dispose();
            t.mesh.material.dispose();
            trailParticles.splice(i, 1);
        }
    }
}

// ═══════════════════════════════════════════════════
//  ROUTE PATH VISUALIZATION
// ═══════════════════════════════════════════════════

let routePath = null;

function drawRoutePath() {
    if (routePath) {
        scene.remove(routePath);
        routePath.geometry.dispose();
        routePath.material.dispose();
        routePath = null;
    }

    if (frames.length < 2) return;

    // Gather unique positions from the lead pod across all frames
    const leadId = frames[0].pods[0]?.pod_id;
    if (!leadId) return;

    const points = [];
    const step = Math.max(1, Math.floor(frames.length / 100)); // Sample ~100 points
    for (let i = 0; i < frames.length; i += step) {
        const pod = frames[i].pods.find(p => p.pod_id === leadId);
        if (pod) {
            const w = latLonToWorld(pod.position.lat, pod.position.lon);
            points.push(new THREE.Vector3(w.x, 0.3, w.z));
        }
    }

    if (points.length < 2) return;

    const curve = new THREE.CatmullRomCurve3(points);
    const linePoints = curve.getPoints(200);
    const lineGeo = new THREE.BufferGeometry().setFromPoints(linePoints);
    const lineMat = new THREE.LineBasicMaterial({
        color: 0x4d8bff,
        transparent: true,
        opacity: 0.18
    });
    routePath = new THREE.Line(lineGeo, lineMat);
    scene.add(routePath);
}

// ═══════════════════════════════════════════════════
//  DISPLAY UPDATE
// ═══════════════════════════════════════════════════

function updateDisplay() {
    if (frames.length === 0) return;

    const frame = frames[currentFrame];
    document.getElementById('stat-time').textContent = `${frame.timestamp.toFixed(1)}s`;
    document.getElementById('stat-pods').textContent = frame.pods.length;
    document.getElementById('stat-frame').textContent = `${currentFrame + 1}/${frames.length}`;

    const states = {};
    frame.pods.forEach(p => states[p.state] = (states[p.state] || 0) + 1);
    document.getElementById('states-bar').innerHTML =
        Object.entries(states).map(([s, c]) => `<span class="state-chip">${s}: ${c}</span>`).join('');

    updatePodMeshes(frame.pods);
    updatePlatoonLine(frame.pods);
    updateMinimap(frame.pods);
    updatePodInfoPanel();
}

function updatePodMeshes(pods) {
    const activeIds = new Set();

    pods.forEach(pod => {
        activeIds.add(pod.pod_id);
        const laneOffset = pod.metadata?.lane_offset || 'CENTER';
        const offset = LANE_OFFSETS[laneOffset] || 0;

        const world = latLonToWorld(pod.position.lat, pod.position.lon);
        world.x += offset;

        if (!podMeshes[pod.pod_id]) {
            podMeshes[pod.pod_id] = createPodMesh(pod, world.x, world.z);
        } else {
            animatePodTo(podMeshes[pod.pod_id], pod, world.x, world.z);
        }
    });

    Object.keys(podMeshes).forEach(id => {
        if (!activeIds.has(id)) {
            scene.remove(podMeshes[id]);
            delete podMeshes[id];
        }
    });
}

// ═══════════════════════════════════════════════════
//  POD SELECTION
// ═══════════════════════════════════════════════════

function onCanvasClick(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    let closestHit = null, closestDist = Infinity;

    Object.values(podMeshes).forEach(group => {
        const meshes = group.children.filter(c => c.isMesh);
        const hits = raycaster.intersectObjects(meshes, false);
        if (hits.length > 0 && hits[0].distance < closestDist) {
            closestDist = hits[0].distance;
            closestHit = group;
        }
    });

    selectedPodId = closestHit ? closestHit.userData.podId : null;
    updatePodInfoPanel();
}

function updatePodInfoPanel() {
    const panel = document.getElementById('pod-info-panel');
    if (!selectedPodId || !podMeshes[selectedPodId]) {
        panel.classList.remove('visible');
        return;
    }

    const podData = podMeshes[selectedPodId]?.userData?.podData;
    if (!podData) { panel.classList.remove('visible'); return; }

    panel.classList.add('visible');
    document.getElementById('info-id').textContent = podData.pod_id;
    document.getElementById('info-state').textContent = podData.state || '—';
    document.getElementById('info-substate').textContent = podData.substate || '—';

    const meta = podData.metadata || {};
    document.getElementById('info-road').textContent = meta.current_road || '—';
    document.getElementById('info-dist').textContent =
        meta.dist_remaining != null ? `${meta.dist_remaining}m` : '—';
    document.getElementById('info-highway').textContent =
        meta.highway_mode != null ? (meta.highway_mode ? 'Yes' : 'No') : '—';
}

// ═══════════════════════════════════════════════════
//  MINIMAP
// ═══════════════════════════════════════════════════

function initMinimap() {
    const canvas = document.getElementById('minimap');
    const container = document.getElementById('minimap-container');
    canvas.width = container.clientWidth - 20;
    canvas.height = container.clientHeight - 32;
    minimapCtx = canvas.getContext('2d');
}

function updateMinimap(pods) {
    if (!minimapCtx) return;
    const w = minimapCtx.canvas.width, h = minimapCtx.canvas.height;

    minimapCtx.clearRect(0, 0, w, h);
    minimapCtx.fillStyle = 'rgba(8,8,16,0.85)';
    minimapCtx.fillRect(0, 0, w, h);

    if (!pods || pods.length === 0) return;

    // Compute bounds of pods
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const positions = pods.map(pod => {
        const world = latLonToWorld(pod.position.lat, pod.position.lon);
        minX = Math.min(minX, world.x);
        maxX = Math.max(maxX, world.x);
        minZ = Math.min(minZ, world.z);
        maxZ = Math.max(maxZ, world.z);
        return { world, pod };
    });

    const rangeX = Math.max(maxX - minX, 50);
    const rangeZ = Math.max(maxZ - minZ, 50);
    const padding = 0.15;

    // Draw route path hint
    minimapCtx.strokeStyle = 'rgba(77,139,255,0.1)';
    minimapCtx.lineWidth = 1;
    minimapCtx.beginPath();
    positions.forEach(({ world }, i) => {
        const mx = ((world.x - minX) / rangeX * (1 - 2 * padding) + padding) * w;
        const mz = ((world.z - minZ) / rangeZ * (1 - 2 * padding) + padding) * h;
        i === 0 ? minimapCtx.moveTo(mx, mz) : minimapCtx.lineTo(mx, mz);
    });
    minimapCtx.stroke();

    // Draw pods
    positions.forEach(({ world, pod }) => {
        const mx = ((world.x - minX) / rangeX * (1 - 2 * padding) + padding) * w;
        const mz = ((world.z - minZ) / rangeZ * (1 - 2 * padding) + padding) * h;

        const col = STATE_COLORS[pod.state] || STATE_COLORS['IDLE'];
        const r = (col >> 16) & 255, g = (col >> 8) & 255, b = col & 255;
        const isSel = pod.pod_id === selectedPodId;

        // Glow
        minimapCtx.beginPath();
        minimapCtx.arc(mx, mz, isSel ? 7 : 5, 0, Math.PI * 2);
        minimapCtx.fillStyle = `rgba(${r},${g},${b},0.15)`;
        minimapCtx.fill();

        // Dot
        minimapCtx.beginPath();
        minimapCtx.arc(mx, mz, isSel ? 3.5 : 2, 0, Math.PI * 2);
        minimapCtx.fillStyle = `rgb(${r},${g},${b})`;
        minimapCtx.fill();

        if (isSel) {
            minimapCtx.strokeStyle = '#fff';
            minimapCtx.lineWidth = 1;
            minimapCtx.stroke();
        }
    });
}

// ═══════════════════════════════════════════════════
//  CAMERA
// ═══════════════════════════════════════════════════

let cameraAnim = null;

function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

function setCameraView(view) {
    // Compute center of current pods (if loaded) or use ref
    let cx = 0, cz = 0;
    if (frames.length > 0 && frames[currentFrame]) {
        const pods = frames[currentFrame].pods;
        if (pods.length > 0) {
            let sx = 0, sz = 0;
            pods.forEach(p => {
                const w = latLonToWorld(p.position.lat, p.position.lon);
                sx += w.x; sz += w.z;
            });
            cx = sx / pods.length;
            cz = sz / pods.length;
        }
    }

    const views = {
        'top':    { pos: [cx, 600, cz + 1],       target: [cx, 0, cz] },
        'iso':    { pos: [cx - 200, 250, cz + 250], target: [cx, 0, cz] },
        'street': { pos: [cx, 40, cz + 100],       target: [cx, 5, cz] },
        'free':   { pos: [cx - 100, 180, cz + 250], target: [cx, 0, cz] }
    };

    if (!views[view]) return;
    const { pos, target } = views[view];

    cameraAnim = {
        startPos: camera.position.clone(),
        startTarget: controls.target.clone(),
        endPos: new THREE.Vector3(...pos),
        endTarget: new THREE.Vector3(...target),
        t: 0,
        duration: 1.2
    };

    document.querySelectorAll('#view-group .ctrl-btn').forEach(b => b.classList.remove('active'));
    document.querySelector(`#view-group .ctrl-btn[data-view="${view}"]`)?.classList.add('active');
}

function centerOnPods() {
    if (frames.length === 0) return;
    setCameraView('iso');
}

function updateCameraAnim(delta) {
    if (!cameraAnim) return;
    cameraAnim.t += delta / cameraAnim.duration;
    if (cameraAnim.t >= 1) {
        camera.position.copy(cameraAnim.endPos);
        controls.target.copy(cameraAnim.endTarget);
        cameraAnim = null;
    } else {
        const e = easeOutCubic(cameraAnim.t);
        camera.position.lerpVectors(cameraAnim.startPos, cameraAnim.endPos, e);
        controls.target.lerpVectors(cameraAnim.startTarget, cameraAnim.endTarget, e);
    }
    controls.update();
}

// ═══════════════════════════════════════════════════
//  PLAYBACK
// ═══════════════════════════════════════════════════

function togglePlayPause() {
    isPlaying = !isPlaying;
    document.getElementById('playPauseBtn').textContent = isPlaying ? '⏸ Pause' : '▶ Play';
    document.getElementById('stat-status').textContent = isPlaying ? 'Playing' : 'Paused';
    if (isPlaying) startAnimation();
    else stopAnimation();
}

function resetAnimation() {
    currentFrame = 0;
    document.getElementById('timeline').value = 0;
    updateDisplay();
}

function startAnimation() {
    if (intervalId) clearInterval(intervalId);
    intervalId = setInterval(() => {
        if (frames.length === 0) return;
        currentFrame = (currentFrame + 1) % frames.length;
        document.getElementById('timeline').value = currentFrame;
        updateDisplay();
    }, 1000 / speed);
}

function stopAnimation() {
    if (intervalId) { clearInterval(intervalId); intervalId = null; }
}

// ═══════════════════════════════════════════════════
//  FILE LOADING
// ═══════════════════════════════════════════════════

async function loadJSONFile(file) {
    try {
        const text = await file.text();
        frames = JSON.parse(text);

        if (frames.length > 0 && frames[0].pods.length > 0) {
            // Compute bounds
            let minLat = Infinity, maxLat = -Infinity;
            let minLon = Infinity, maxLon = -Infinity;

            frames.forEach(f => f.pods.forEach(p => {
                minLat = Math.min(minLat, p.position.lat);
                maxLat = Math.max(maxLat, p.position.lat);
                minLon = Math.min(minLon, p.position.lon);
                maxLon = Math.max(maxLon, p.position.lon);
            }));

            const centerLat = (minLat + maxLat) / 2;
            const centerLon = (minLon + maxLon) / 2;

            // Compute how many tiles we need (with padding)
            const latRange = maxLat - minLat;
            const lonRange = maxLon - minLon;
            const tileSpanX = Math.ceil(lonRange / (360 / Math.pow(2, TILE_ZOOM))) + 2;
            const tileSpanY = Math.ceil(latRange / (180 / Math.pow(2, TILE_ZOOM))) + 2;
            const padTiles = Math.max(3, Math.ceil(Math.max(tileSpanX, tileSpanY) / 2) + 1);

            // Reload tiles centered on the data
            loadMapTiles(centerLat, centerLon, padTiles);

            // Clear old pods
            Object.values(podMeshes).forEach(m => scene.remove(m));
            podMeshes = {};
            selectedPodId = null;
        }

        document.getElementById('timeline').max = frames.length - 1;
        currentFrame = 0;
        document.getElementById('timeline').value = 0;

        document.getElementById('dropzone').innerHTML =
            `<strong style="color:var(--accent)">${file.name}</strong><br>
             <span style="color:var(--text-secondary)">${frames.length} frames · ${frames[0]?.pods?.length || 0} pods</span>`;
        document.getElementById('fileInfoText').textContent = `${file.name} — ${frames.length} frames`;

        // Draw route path
        drawRoutePath();

        updateDisplay();

        // Auto-center camera on pods
        setTimeout(() => setCameraView('iso'), 500);

        if (!isPlaying) togglePlayPause();
    } catch (error) {
        console.error('Error loading file:', error);
        document.getElementById('dropzone').innerHTML =
            `<span style="color:var(--red)">Error loading file</span><br><span style="font-size:10px">${error.message}</span>`;
    }
}

// ═══════════════════════════════════════════════════
//  CONTROLS SETUP
// ═══════════════════════════════════════════════════

function setupControls() {
    document.getElementById('playPauseBtn').addEventListener('click', togglePlayPause);
    document.getElementById('resetBtn').addEventListener('click', resetAnimation);
    document.getElementById('centerBtn').addEventListener('click', centerOnPods);

    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('jsonFile');
    dropzone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) loadJSONFile(file);
    });

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer.files[0];
        if (file) loadJSONFile(file);
    });

    document.querySelectorAll('#speed-group .ctrl-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#speed-group .ctrl-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            speed = parseFloat(e.target.dataset.speed);
            if (isPlaying) startAnimation();
        });
    });

    document.getElementById('timeline').addEventListener('input', (e) => {
        currentFrame = parseInt(e.target.value);
        updateDisplay();
    });

    document.querySelectorAll('#view-group .ctrl-btn').forEach(btn => {
        btn.addEventListener('click', (e) => setCameraView(e.target.dataset.view));
    });

    renderer.domElement.addEventListener('click', onCanvasClick);

    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
        composer.setSize(window.innerWidth, window.innerHeight);
        initMinimap();
    });
}

// ═══════════════════════════════════════════════════
//  RENDER LOOP
// ═══════════════════════════════════════════════════

function animate() {
    requestAnimationFrame(animate);

    const delta = clock.getDelta();
    const elapsed = clock.getElapsedTime();

    // Smooth pod movement
    Object.values(podMeshes).forEach(mesh => {
        const { targetX, targetZ } = mesh.userData;
        const dx = targetX - mesh.position.x;
        const dz = targetZ - mesh.position.z;
        const dist = Math.sqrt(dx * dx + dz * dz);

        if (dist > 0.05) {
            const move = Math.min(80 * delta, dist);
            mesh.position.x += (dx / dist) * move;
            mesh.position.z += (dz / dist) * move;

            // Trail
            const state = mesh.userData.podData?.state;
            if ((state === 'MOVING' || state === 'PLATOON') && Math.random() > 0.55) {
                addTrailParticle(mesh.position.x, mesh.position.z, STATE_COLORS[state]);
            }
        }

        // Face direction of travel
        if (Math.abs(dx) > 0.3 || Math.abs(dz) > 0.3) {
            mesh.rotation.y = Math.atan2(dx, dz);
        }

        // Pulsing ring
        const ring = mesh.children.find(c => c.name === 'stateRing');
        if (ring) {
            ring.material.opacity = 0.15 + Math.sin(elapsed * 3 + mesh.userData.podId.charCodeAt(0)) * 0.12;
        }

        // Selection highlight
        if (mesh.userData.podId === selectedPodId) {
            const strip = mesh.children.find(c => c.name === 'accentStrip');
            if (strip) strip.material.emissiveIntensity = 2 + Math.sin(elapsed * 4) * 1;
        }
    });

    // Trails
    updateTrails(delta);

    // Camera animation
    updateCameraAnim(delta);

    controls.update();
    composer.render();
}

// ═══════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════

async function init() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0a14);
    scene.fog = new THREE.FogExp2(0x0a0a14, 0.0005);

    camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 5000);
    camera.position.set(-200, 300, 300);

    renderer = new THREE.WebGLRenderer({
        canvas: document.getElementById('canvas'),
        antialias: true,
        powerPreference: 'high-performance'
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Post-processing
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        0.5,   // strength
        0.3,   // radius
        0.85   // threshold
    ));

    // Controls
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.minDistance = 15;
    controls.maxDistance = 1500;
    controls.target.set(0, 0, 0);

    addLights();

    // Load initial map tiles around Mumbai
    loadMapTiles(DEFAULT_CENTER.lat, DEFAULT_CENTER.lon, 4);

    setupControls();
    initMinimap();
    animate();

    // Check for URL parameter to autoload file
    const urlParams = new URLSearchParams(window.location.search);
    const fileParam = urlParams.get('file');
    if (fileParam) {
        try {
            const loadingEl = document.getElementById('loading-overlay');
            if (loadingEl) {
                loadingEl.innerHTML = '<div class="loading-spinner"></div>Loading simulation data...';
                loadingEl.classList.remove('hidden');
            }
            
            const response = await fetch('/' + fileParam);
            if (!response.ok) throw new Error('Network response was not ok');
            const blob = await response.blob();
            // Create a fake File object to pass to loadJSONFile
            const file = new File([blob], fileParam.split('/').pop(), { type: "application/json" });
            await loadJSONFile(file);
        } catch (error) {
            console.error('Error autoloading file:', error);
            document.getElementById('dropzone').innerHTML = 
                `<span style="color:var(--red)">Error autoloading file</span><br><span style="font-size:10px">${error.message}</span>`;
        }
    }
}

document.addEventListener('DOMContentLoaded', init);

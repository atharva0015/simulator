import json
import math
import random
import numpy as np

# --- CONFIGURATION ---
EARTH_RADIUS = 6371000
TIME_STEP = 1.0 
MERGE_RADIUS = 50.0
EXIT_THRESHOLD = 500.0
ARRIVAL_THRESHOLD = 15.0 
OUTPUT_FILE = "mamba_simulation.json"

def get_distance(p1, p2):
    lat1, lon1, lat2, lon2 = map(math.radians, [p1[0], p1[1], p2[0], p2[1]])
    a = math.sin((lat2-lat1)/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
    return EARTH_RADIUS * 2 * math.asin(math.sqrt(a))

def interpolate_path(start, end, num_points=100):
    path = []
    for i in range(num_points):
        t = i / (num_points - 1)
        lat = start[0] + (end[0] - start[0]) * t
        lon = start[1] + (end[1] - start[1]) * t
        path.append([lat, lon])
    return path

def get_mock_road_name(lat):
    roads_north = ["Mathuradas Vasanji Road", " Swami Vivekanand Road", "Western Express Highway"]
    roads_south = ["Netaji Subhash Chandra Bose Road", "Anna Salai", "Mount Road"]
    
    if lat > 19.13:
        return random.choice(roads_north)
    elif lat > 19.05:
        return "MG Road"
    else:
        return random.choice(roads_south)

def generate_simulation(pickup_lat, pickup_lon, dest_lat, dest_lon, total_seconds=60, fleet_size=10):
    print(f"Generating: {pickup_lat},{pickup_lon} -> {dest_lat},{dest_lon}")
    
    timeline = []
    prev_platoon_ids = set()
    
    road_path = interpolate_path(
        [pickup_lat, pickup_lon],
        [dest_lat, dest_lon],
        num_points=200
    )
    
    current_fleet = []
    for i in range(fleet_size):
        start_idx = max(0, 0 - (i * 2))
        current_fleet.append({
            "id": "USER_LEAD" if i == 0 else f"POD_{i:02d}",
            "path_index": start_idx,
            "speed_ms": 0.0,
            "acceleration": round(random.uniform(0.4, 0.7), 2),
            "on_highway": False,
            "current_road": ""
        })
    
    for tick in range(1, total_seconds + 1):
        current_time = float(tick)
        
        for pod in current_fleet:
            if pod["path_index"] < len(road_path) - 1:
                if current_time > 1.0:
                    pod["speed_ms"] += pod["acceleration"]
                    if pod["speed_ms"] > 22.0:
                        pod["speed_ms"] = 22.0
                    move_steps = max(1, int(pod["speed_ms"] / 5))
                    pod["path_index"] = min(pod["path_index"] + move_steps, len(road_path) - 1)
            
            pos = road_path[pod["path_index"]]
            pod["current_road"] = get_mock_road_name(pos[0])
            pod["on_highway"] = any(term in pod["current_road"] for term in ["Highway", "Express", "Flyover"])
        
        platoon_candidates = []
        for p in current_fleet:
            pos = road_path[p["path_index"]]
            dist_to_end = get_distance(pos, road_path[-1])
            if p["on_highway"] and dist_to_end > EXIT_THRESHOLD:
                platoon_candidates.append(p)
        
        current_platoon_ids = set()
        if len(platoon_candidates) >= 2:
            try:
                coords = np.radians([road_path[p["path_index"]] for p in platoon_candidates])
                eps_rad = MERGE_RADIUS / EARTH_RADIUS
                clustering = DBSCAN(eps=eps_rad, min_samples=2, metric='haversine').fit(coords)
                for i, label in enumerate(clustering.labels_):
                    if label != -1:
                        current_platoon_ids.add(platoon_candidates[i]["id"])
            except:
                for i, p1 in enumerate(platoon_candidates):
                    for p2 in platoon_candidates[i+1:]:
                        pos1 = road_path[p1["path_index"]]
                        pos2 = road_path[p2["path_index"]]
                        if get_distance(pos1, pos2) < MERGE_RADIUS:
                            current_platoon_ids.add(p1["id"])
                            current_platoon_ids.add(p2["id"])
        
        frame_pods = []
        for pod in current_fleet:
            pos = road_path[pod["path_index"]]
            dist_to_end = get_distance(pos, road_path[-1])
            
            if dist_to_end <= ARRIVAL_THRESHOLD:
                state, substate = "REACHED", "STOPPED"
            elif current_time == 1.0 or pod["speed_ms"] == 0:
                state, substate = "IDLE", "STATIONARY"
            elif pod["id"] in current_platoon_ids:
                state, substate = "PLATOON", ("MERGE" if pod["id"] not in prev_platoon_ids else "STABLE")
            else:
                state = "MOVING"
                substate = "DEMERGE" if pod["id"] in prev_platoon_ids else "ACCELERATE"
            
            frame_pods.append({
                "pod_id": pod["id"],
                "position": {"lat": round(pos[0], 6), "lon": round(pos[1], 6)},
                "state": state,
                "substate": substate,
                "metadata": {
                    "current_road": pod["current_road"],
                    "highway_mode": pod["on_highway"],
                    "dist_remaining": round(dist_to_end, 1)
                }
            })
        
        timeline.append({"timestamp": current_time, "pods": frame_pods})
        prev_platoon_ids = current_platoon_ids
    
    return timeline

def save_simulation(timeline, filename):
    with open(filename, "w") as f:
        json.dump(timeline, f, indent=2)
    print(f"Saved: {filename} ({len(timeline)} frames, {len(timeline[0]['pods'])} pods)")

def run_demo():
    print("=" * 50)
    print("  MAMBA SIMULATION GENERATOR")
    print("=" * 50)
    
    demos = [
        {"name": "mumbai_airport.json", "pickup": (19.0998, 72.8679), "dest": (19.1357, 72.8478)},
        {"name": "bandra_worli.json", "pickup": (19.0543, 72.8401), "dest": (19.0275, 72.8176)},
        {"name": "powai_goregaon.json", "pickup": (19.1176, 72.9134), "dest": (19.1647, 72.8490)}
    ]
    
    for demo in demos:
        print(f"\nGenerating: {demo['name']}")
        
        timeline = generate_simulation(
            demo['pickup'][0], demo['pickup'][1],
            demo['dest'][0], demo['dest'][1],
            total_seconds=60,
            fleet_size=10
        )
        
        save_simulation(timeline, demo['name'])
    
    print("\n" + "=" * 50)
    print("All simulations generated!")
    print("=" * 50)

if __name__ == "__main__":
    run_demo()
import json
import os


def load_simulation_data(filepath):
    if not os.path.exists(filepath):
        raise FileNotFoundError(f"Data file not found: {filepath}")
    
    with open(filepath, 'r') as f:
        data = json.load(f)
    
    if not isinstance(data, list):
        raise ValueError("Data must be a list of timestamp frames")
    
    pods_by_id = {}
    timestamps = []
    
    for frame in data:
        ts = frame.get('timestamp')
        if ts is None:
            raise ValueError("Frame missing 'timestamp' field")
        timestamps.append(ts)
        
        for pod in frame.get('pods', []):
            pod_id = pod.get('pod_id')
            if pod_id:
                pods_by_id[pod_id] = pod
    
    min_lat = min(p['position']['lat'] for f in data for p in f['pods'])
    max_lat = max(p['position']['lat'] for f in data for p in f['pods'])
    min_lon = min(p['position']['lon'] for f in data for p in f['pods'])
    max_lon = max(p['position']['lon'] for f in data for p in f['pods'])
    
    start_lat = data[0]['pods'][0]['position']['lat']
    start_lon = data[0]['pods'][0]['position']['lon']
    
    return {
        'frames': data,
        'timestamps': timestamps,
        'bounds': {
            'min_lat': min_lat,
            'max_lat': max_lat,
            'min_lon': min_lon,
            'max_lon': max_lon,
            'start_lat': start_lat,
            'start_lon': start_lon
        },
        'pod_ids': list(pods_by_id.keys())
    }


def get_pod_by_id(frames, pod_id):
    for frame in frames:
        for pod in frame['pods']:
            if pod['pod_id'] == pod_id:
                return pod
    return None
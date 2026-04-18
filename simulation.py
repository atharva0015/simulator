import time


class Simulation:
    def __init__(self, data, fps=30):
        self.frames = data['frames']
        self.timestamps = data['timestamps']
        self.bounds = data['bounds']
        self.pod_ids = data['pod_ids']
        
        self.fps = fps
        self.frame_time = 1.0 / fps
        
        self.current_time = self.timestamps[0]
        self.current_frame_idx = 0
        
        self.speed_multiplier = 1.0
        self.is_paused = False
        
        self._accumulator = 0.0
        self._last_real_time = time.time()
        
        self._build_pod_frames_index()
    
    def _build_pod_frames_index(self):
        self.pod_frames = {}
        
        for pod_id in self.pod_ids:
            self.pod_frames[pod_id] = []
        
        for frame in self.frames:
            ts = frame['timestamp']
            for pod in frame['pods']:
                pod_id = pod['pod_id']
                if pod_id in self.pod_frames:
                    self.pod_frames[pod_id].append({
                        'timestamp': ts,
                        'pod': pod
                    })
    
    def update(self):
        if self.is_paused:
            self._last_real_time = time.time()
            return
        
        current_real = time.time()
        delta = (current_real - self._last_real_time) * self.speed_multiplier
        self._last_real_time = current_real
        
        self._accumulator += delta
        
        max_time = self.timestamps[-1]
        
        while self._accumulator >= self.frame_time:
            self._advance_frame(self.frame_time)
            self._accumulator -= self.frame_time
            
            if self.current_time >= max_time:
                self.current_time = max_time
                self.current_frame_idx = len(self.frames) - 1
                break
    
    def _advance_frame(self, delta_time):
        self.current_time += delta_time
        
        while self.current_frame_idx < len(self.frames) - 1:
            next_ts = self.timestamps[self.current_frame_idx + 1]
            if self.current_time >= next_ts:
                self.current_frame_idx += 1
            else:
                break
    
    def get_current_frame_idx(self):
        return self.current_frame_idx
    
    def get_interpolation_alpha(self):
        if self.current_frame_idx >= len(self.frames) - 1:
            return 1.0
        
        current_ts = self.timestamps[self.current_frame_idx]
        next_ts = self.timestamps[self.current_frame_idx + 1]
        
        if next_ts == current_ts:
            return 0.0
        
        alpha = (self.current_time - current_ts) / (next_ts - current_ts)
        return max(0.0, min(1.0, alpha))
    
    def get_pods_at_time(self):
        frame_idx = self.current_frame_idx
        next_idx = min(frame_idx + 1, len(self.frames) - 1)
        
        alpha = self.get_interpolation_alpha()
        
        current_frame = self.frames[frame_idx]
        next_frame = self.frames[next_idx]
        
        pods = {}
        
        all_pod_ids = set()
        for pod in current_frame['pods']:
            all_pod_ids.add(pod['pod_id'])
        for pod in next_frame['pods']:
            all_pod_ids.add(pod['pod_id'])
        
        for pod_id in all_pod_ids:
            current_pod = None
            next_pod = None
            
            for pod in current_frame['pods']:
                if pod['pod_id'] == pod_id:
                    current_pod = pod
                    break
            
            for pod in next_frame['pods']:
                if pod['pod_id'] == pod_id:
                    next_pod = pod
                    break
            
            if current_pod and next_pod and alpha > 0:
                interpolated = self._interpolate_pod(current_pod, next_pod, alpha)
                pods[pod_id] = interpolated
            elif current_pod:
                pods[pod_id] = current_pod.copy()
            elif next_pod:
                pods[pod_id] = next_pod.copy()
        
        return pods
    
    def _interpolate_pod(self, pod1, pod2, alpha):
        pos1 = pod1['position']
        pos2 = pod2['position']
        
        interp_lat = pos1['lat'] + (pos2['lat'] - pos1['lat']) * alpha
        interp_lon = pos1['lon'] + (pos2['lon'] - pos1['lon']) * alpha
        
        speed1 = pod1.get('physics', {}).get('speed_ms', 0)
        speed2 = pod2.get('physics', {}).get('speed_ms', 0)
        interp_speed = speed1 + (speed2 - speed1) * alpha
        
        accel1 = pod1.get('physics', {}).get('acceleration_ms2', 0)
        accel2 = pod2.get('physics', {}).get('acceleration_ms2', 0)
        interp_accel = accel1 + (accel2 - accel1) * alpha
        
        state = pod2.get('state', pod1.get('state', 'IDLE'))
        
        lane = pod2.get('metadata', {}).get('lane_offset', 
                pod1.get('metadata', {}).get('lane_offset', 'CENTER'))
        
        return {
            'pod_id': pod1['pod_id'],
            'position': {'lat': interp_lat, 'lon': interp_lon},
            'destination': pod2.get('destination', pod1.get('destination')),
            'heading': pod1.get('heading', 45),
            'state': state,
            'physics': {
                'speed_ms': interp_speed,
                'acceleration_ms2': interp_accel,
                'trend': pod2.get('physics', {}).get('trend', 'CONSTANT')
            },
            'metadata': {
                'time_elapsed': pod2.get('metadata', {}).get('time_elapsed', '1s'),
                'lane_offset': lane
            }
        }
    
    def toggle_pause(self):
        self.is_paused = not self.is_paused
    
    def adjust_speed(self, delta):
        self.speed_multiplier = max(0.25, min(4.0, self.speed_multiplier + delta))
    
    def reset(self):
        self.current_time = self.timestamps[0]
        self.current_frame_idx = 0
        self._accumulator = 0.0
        self._last_real_time = time.time()
import math


class CoordinateMapper:
    def __init__(self, bounds, screen_width, screen_height):
        self.bounds = bounds
        self.screen_width = screen_width
        self.screen_height = screen_height
        
        self.horizon_y = int(screen_height * 0.25)
        self.road_bottom = screen_height - 40
        
        self.top_road_width = 80
        self.bottom_road_width = min(screen_width - 100, 600)
        
        self.vanishing_point = (screen_width // 2, self.horizon_y)
        
        self.lane_offsets = {
            'LEFT': -1,
            'CENTER': 0,
            'RIGHT': 1
        }
    
    def latlon_to_screen(self, lat, lon, lane_offset='CENTER'):
        lat_range = self.bounds['max_lat'] - self.bounds['min_lat']
        lon_range = self.bounds['max_lon'] - self.bounds['min_lon']
        
        if lat_range == 0:
            lat_range = 0.001
        if lon_range == 0:
            lon_range = 0.001
        
        lat_norm = (lat - self.bounds['min_lat']) / lat_range
        lon_norm = (lon - self.bounds['min_lon']) / lon_range
        
        y_screen = self.horizon_y + (self.road_bottom - self.horizon_y) * lat_norm
        
        perspective = self._get_perspective_factor(y_screen)
        road_width_at_y = self.top_road_width + (self.bottom_road_width - self.top_road_width) * perspective
        
        center_x = self.screen_width // 2
        lane_shift = self.lane_offsets.get(lane_offset, 0)
        lane_width = road_width_at_y / 3
        
        x_screen = center_x + (lon_norm - 0.5) * road_width_at_y + lane_shift * lane_width
        
        return int(x_screen), int(y_screen)
    
    def _get_perspective_factor(self, y):
        if y <= self.horizon_y:
            return 0.0
        if y >= self.road_bottom:
            return 1.0
        
        t = (y - self.horizon_y) / (self.road_bottom - self.horizon_y)
        return t
    
    def get_scale(self, y):
        perspective = self._get_perspective_factor(y)
        return 0.5 + perspective * 0.7
    
    def get_lane_x(self, lane_offset, y):
        perspective = self._get_perspective_factor(y)
        road_width_at_y = self.top_road_width + (self.bottom_road_width - self.top_road_width) * perspective
        lane_width = road_width_at_y / 3
        
        center_x = self.screen_width // 2
        lane_shift = self.lane_offsets.get(lane_offset, 0)
        
        return center_x + lane_shift * lane_width
    
    def interpolate_position(self, pos1, pos2, alpha, lane_offset='CENTER'):
        lat = pos1['lat'] + (pos2['lat'] - pos1['lat']) * alpha
        lon = pos1['lon'] + (pos2['lon'] - pos1['lon']) * alpha
        return self.latlon_to_screen(lat, lon, lane_offset)
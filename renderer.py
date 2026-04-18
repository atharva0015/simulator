import pygame
import math


STATE_COLORS = {
    'IDLE': (136, 136, 136),
    'MOVING': (52, 152, 219),
    'PLATOON': (46, 204, 113)
}


class Renderer:
    def __init__(self, screen, mapper):
        self.screen = screen
        self.mapper = mapper
        self.font = pygame.font.Font(None, 24)
        self.small_font = pygame.font.Font(None, 18)
        self.large_font = pygame.font.Font(None, 32)
        
        self.colors = {
            'sky': (30, 30, 50),
            'ground': (40, 40, 60),
            'road': (60, 60, 80),
            'road_edge': (200, 200, 200),
            'lane': (255, 255, 255),
            'text': (255, 255, 255),
            'panel': (20, 20, 30, 180),
            'selected': (255, 215, 0)
        }
    
    def clear(self):
        self.screen.fill(self.colors['sky'])
    
    def draw_ground(self):
        pygame.draw.rect(self.screen, self.colors['ground'], 
                      (0, self.mapper.horizon_y, self.mapper.screen_width, self.mapper.screen_height - self.mapper.horizon_y))
    
    def draw_road(self):
        vp = self.mapper.vanishing_point
        
        top_left = (vp[0] - self.mapper.top_road_width // 2, vp[1])
        top_right = (vp[0] + self.mapper.top_road_width // 2, vp[1])
        bottom_left = (vp[0] - self.mapper.bottom_road_width // 2, self.mapper.road_bottom)
        bottom_right = (vp[0] + self.mapper.bottom_road_width // 2, self.mapper.road_bottom)
        
        road_polygon = [top_left, top_right, bottom_right, bottom_left]
        pygame.draw.polygon(self.screen, self.colors['road'], road_polygon)
        pygame.draw.polygon(self.screen, self.colors['road_edge'], road_polygon, 3)
        
        self._draw_lane_lines()
    
    def _draw_lane_lines(self):
        vp = self.mapper.vanishing_point
        
        lane_positions = [-1/3, 1/3]
        
        for lane_x_frac in lane_positions:
            top_x = vp[0] + lane_x_frac * self.mapper.top_road_width
            bottom_x = vp[0] + lane_x_frac * self.mapper.bottom_road_width
            
            pygame.draw.line(self.screen, self.colors['lane'], 
                      (top_x, vp[1]), 
                      (bottom_x, self.mapper.road_bottom), 2)
    
    def draw_pod(self, pod, screen_x, screen_y, is_selected=False):
        scale = self.mapper.get_scale(screen_y)
        
        base_width = 50
        base_height = 28
        
        width = int(base_width * scale)
        height = int(base_height * scale)
        
        state = pod.get('state', 'IDLE')
        color = STATE_COLORS.get(state, STATE_COLORS['IDLE'])
        
        rect = pygame.Rect(screen_x - width//2, screen_y - height//2, width, height)
        
        pygame.draw.rect(self.screen, color, rect, border_radius=int(4*scale))
        
        if is_selected:
            pygame.draw.rect(self.screen, self.colors['selected'], rect, 3, border_radius=int(4*scale))
        else:
            pygame.draw.rect(self.screen, (255, 255, 255), rect, 1, border_radius=int(4*scale))
        
        front_width = int(8 * scale)
        pygame.draw.rect(self.screen, (30, 30, 30), 
                     (rect.right - front_width, rect.top + 2, front_width, height - 4),
                     border_radius=2)
        
        self._draw_headlights(screen_x, screen_y, width, height, scale)
        
        self._draw_pod_id(pod['pod_id'], screen_x, screen_y - height - int(8*scale), scale)
        
        if state == 'PLATOON':
            self._draw_platoon_indicator(screen_x, screen_y + height//2 + int(4*scale), scale)
    
    def _draw_headlights(self, cx, cy, w, h, scale):
        light_color = (255, 255, 200)
        pygame.draw.ellipse(self.screen, light_color,
                           (cx + w//2 - int(6*scale), cy - int(2*scale), int(4*scale), int(4*scale)))
        pygame.draw.ellipse(self.screen, light_color,
                           (cx + w//2 - int(6*scale), cy + int(2*scale) - int(4*scale), int(4*scale), int(4*scale)))
    
    def _draw_pod_id(self, pod_id, cx, cy, scale):
        font = self.small_font
        if scale > 0.8:
            font = self.font
        
        text = font.render(pod_id, True, (255, 255, 255))
        text_rect = text.get_rect(center=(cx, cy))
        bg_rect = text_rect.inflate(8, 4)
        
        s = pygame.Surface((bg_rect.width, bg_rect.height))
        s.set_alpha(150)
        s.fill((0, 0, 0))
        self.screen.blit(s, bg_rect)
        
        self.screen.blit(text, text_rect)
    
    def _draw_platoon_indicator(self, cx, cy, scale):
        pygame.draw.circle(self.screen, (46, 204, 113), (cx, cy), int(4*scale))
    
    def draw_platoon_connection(self, pods_screen_pos):
        if len(pods_screen_pos) < 2:
            return
        
        sorted_pods = sorted(pods_screen_pos, key=lambda p: p[1])
        
        for i in range(len(sorted_pods) - 1):
            pos1 = sorted_pods[i]
            pos2 = sorted_pods[i + 1]
            
            if abs(pos1[1] - pos2[1]) < 50:
                pygame.draw.line(self.screen, (46, 204, 113), 
                                (pos1[0], pos1[1]), (pos2[0], pos2[1]), 2)
    
    def draw_ui(self, current_time, pod_count, selected_pod, speed_multiplier, is_paused):
        self._draw_stats_panel(current_time, pod_count, speed_multiplier, is_paused)
        
        if selected_pod:
            self._draw_selected_panel(selected_pod)
    
    def _draw_stats_panel(self, current_time, pod_count, speed_multiplier, is_paused):
        panel = pygame.Surface((200, 90))
        panel.set_alpha(180)
        panel.fill((20, 20, 30))
        self.screen.blit(panel, (10, 10))
        
        time_text = f"Time: {current_time:.1f}s"
        count_text = f"Pods: {pod_count}"
        speed_text = f"Speed: {speed_multiplier}x"
        status_text = "PAUSED" if is_paused else "PLAYING"
        
        for i, text in enumerate([time_text, count_text, speed_text, status_text]):
            color = (255, 50, 50) if text == "PAUSED" else (255, 255, 255)
            surf = self.font.render(text, True, color)
            self.screen.blit(surf, (20, 18 + i * 20))
    
    def _draw_selected_panel(self, pod):
        panel = pygame.Surface((220, 120))
        panel.set_alpha(200)
        panel.fill((20, 20, 30))
        self.screen.blit(panel, (self.mapper.screen_width - 230, 10))
        
        x = self.mapper.screen_width - 220
        
        pod_id = pod.get('pod_id', 'N/A')
        state = pod.get('state', 'N/A')
        speed = pod.get('physics', {}).get('speed_ms', 0)
        lane = pod.get('metadata', {}).get('lane_offset', 'N/A')
        
        texts = [
            f"Selected: {pod_id}",
            f"State: {state}",
            f"Speed: {speed:.1f} m/s",
            f"Lane: {lane}"
        ]
        
        for i, text in enumerate(texts):
            color = STATE_COLORS.get(state, (255, 255, 255))
            if i == 1:
                color = STATE_COLORS.get(state, (255, 255, 255))
            
            surf = self.small_font.render(text, True, color)
            self.screen.blit(surf, (x, 18 + i * 24))
    
    def draw_controls_help(self):
        panel = pygame.Surface((180, 70))
        panel.set_alpha(150)
        panel.fill((20, 20, 30))
        self.screen.blit(panel, (10, self.mapper.screen_height - 80))
        
        controls = [
            "SPACE - Pause/Play",
            "+/- - Speed",
            "CLICK - Select Pod"
        ]
        
        for i, text in enumerate(controls):
            surf = self.small_font.render(text, True, (200, 200, 200))
            self.screen.blit(surf, (20, self.mapper.screen_height - 70 + i * 20))
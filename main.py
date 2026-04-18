import pygame
import sys

from loader import load_simulation_data
from mapper import CoordinateMapper
from renderer import Renderer
from simulation import Simulation


SCREEN_WIDTH = 960
SCREEN_HEIGHT = 640
FPS = 30


def main():
    pygame.init()
    
    screen = pygame.display.set_mode((SCREEN_WIDTH, SCREEN_HEIGHT))
    pygame.display.set_caption("Autonomous Transit Pod Simulator")
    
    data_file = "timeline_simulation.json"
    
    try:
        data = load_simulation_data(data_file)
    except Exception as e:
        print(f"Error loading data: {e}")
        return
    
    mapper = CoordinateMapper(data['bounds'], SCREEN_WIDTH, SCREEN_HEIGHT)
    renderer = Renderer(screen, mapper)
    sim = Simulation(data, fps=FPS)
    
    selected_pod_id = None
    
    clock = pygame.time.Clock()
    running = True
    
    while running:
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False
            
            elif event.type == pygame.KEYDOWN:
                if event.key == pygame.K_SPACE:
                    sim.toggle_pause()
                elif event.key in (pygame.K_PLUS, pygame.K_EQUALS):
                    sim.adjust_speed(0.25)
                elif event.key == pygame.K_MINUS:
                    sim.adjust_speed(-0.25)
                elif event.key == pygame.K_r:
                    sim.reset()
                elif event.key == pygame.K_ESCAPE:
                    running = False
            
            elif event.type == pygame.MOUSEBUTTONDOWN:
                if event.button == 1:
                    mouse_pos = event.pos
                    pods = sim.get_pods_at_time()
                    
                    for pod_id, pod in pods.items():
                        lane = pod.get('metadata', {}).get('lane_offset', 'CENTER')
                        x, y = mapper.latlon_to_screen(
                            pod['position']['lat'], 
                            pod['position']['lon'],
                            lane
                        )
                        
                        scale = mapper.get_scale(y)
                        width = int(50 * scale)
                        height = int(28 * scale)
                        
                        if (mouse_pos[0] >= x - width//2 and 
                            mouse_pos[0] <= x + width//2 and
                            mouse_pos[1] >= y - height//2 and 
                            mouse_pos[1] <= y + height//2):
                            selected_pod_id = pod_id
                            break
        
        sim.update()
        
        pods = sim.get_pods_at_time()
        
        renderer.clear()
        renderer.draw_ground()
        renderer.draw_road()
        
        pods_with_pos = []
        for pod_id, pod in pods.items():
            lane = pod.get('metadata', {}).get('lane_offset', 'CENTER')
            x, y = mapper.latlon_to_screen(
                pod['position']['lat'], 
                pod['position']['lon'],
                lane
            )
            pods_with_pos.append((pod, x, y))
        
        pods_with_pos.sort(key=lambda p: p[2])
        
        platoon_pods = []
        for pod, x, y in pods_with_pos:
            is_selected = (pod['pod_id'] == selected_pod_id)
            
            if pod.get('state') == 'PLATOON':
                platoon_pods.append((x, y))
            
            lane = pod.get('metadata', {}).get('lane_offset', 'CENTER')
            x_final, y_final = mapper.latlon_to_screen(
                pod['position']['lat'],
                pod['position']['lon'],
                lane
            )
            renderer.draw_pod(pod, x_final, y_final, is_selected)
        
        renderer.draw_platoon_connection(platoon_pods)
        
        selected_pod = pods.get(selected_pod_id) if selected_pod_id else None
        
        renderer.draw_ui(
            sim.current_time,
            len(pods),
            selected_pod,
            sim.speed_multiplier,
            sim.is_paused
        )
        
        renderer.draw_controls_help()
        
        pygame.display.flip()
        
        clock.tick(FPS)
    
    pygame.quit()
    sys.exit()


if __name__ == "__main__":
    main()
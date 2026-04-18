from flask import Flask, jsonify, request
from flask_cors import CORS
import json
import os

app = Flask(__name__)
CORS(app)

DATA_FILE = os.path.join(os.path.dirname(__file__), '..', 'highway_simulation.json')

def load_data():
    with open(DATA_FILE, 'r') as f:
        return json.load(f)

data = load_data()

@app.route('/frames', methods=['GET'])
def get_all_frames():
    return jsonify(data)

@app.route('/frame/<int:index>', methods=['GET'])
def get_frame(index):
    if 0 <= index < len(data):
        return jsonify(data[index])
    return jsonify({'error': 'Frame index out of range'}), 404

@app.route('/frame/count', methods=['GET'])
def get_frame_count():
    return jsonify({'count': len(data)})

@app.route('/next', methods=['GET'])
def get_next_frame():
    index = request.args.get('index', 0, type=int)
    if 0 <= index < len(data):
        return jsonify({'frame': data[index], 'index': index})
    return jsonify({'error': 'Invalid index'}), 404

@app.route('/bounds', methods=['GET'])
def get_bounds():
    min_lat = min(f['pods'][0]['position']['lat'] for f in data for p in f['pods'])
    max_lat = max(f['pods'][0]['position']['lat'] for f in data for p in f['pods'])
    min_lon = min(f['pods'][0]['position']['lon'] for f in data for p in f['pods'])
    max_lon = max(f['pods'][0]['position']['lon'] for f in data for p in f['pods'])
    return jsonify({
        'min_lat': min_lat,
        'max_lat': max_lat,
        'min_lon': min_lon,
        'max_lon': max_lon,
        'center': [(min_lat + max_lat) / 2, (min_lon + max_lon) / 2]
    })

if __name__ == '__main__':
    print(f"Loaded {len(data)} frames")
    print("Starting server at http://localhost:5000")
    app.run(debug=True, host='0.0.0.0', port=5000)
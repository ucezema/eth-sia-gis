"""build_map.py - Python (folium) build of the Oromia SIA round 2 GIS.

    python python/build_map.py                                   # data/ogis_data.json -> site/index.html
    python python/build_map.py --data data/ogis_data_demo.json --out site/demo.html

The page is one self-contained HTML file (data, CSS and the shared app/ogis.js are written into it);
Leaflet itself loads from a CDN. Put it on GitHub Pages as index.html.
"""
import argparse, json
from pathlib import Path
import folium
from folium.plugins import Fullscreen, LocateControl
from branca.element import Element, MacroElement
from jinja2 import Template

ROOT = Path(__file__).resolve().parents[1]

TILES = [  # (name, url, attribution) - first one is shown on load
    ('Light grey', 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
     'Tiles &copy; Esri'),
    ('Streets (OpenStreetMap)', 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', '&copy; OpenStreetMap contributors'),
    ('Satellite', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
     'Tiles &copy; Esri, Maxar, Earthstar Geographics'),
]


class StartApp(MacroElement):
    """Runs OGIS_init(map, DATA) once folium has created the map."""
    _template = Template('{% macro script(this, kwargs) %}OGIS_init({{ this._parent.get_name() }}, OGIS_DATA);{% endmacro %}')


def build(data_path, out_path):
    D = json.loads(Path(data_path).read_text())
    m = folium.Map(location=[8.0, 39.0], zoom_start=6, tiles=None, control_scale=True, prefer_canvas=False)
    for i, (name, url, attr) in enumerate(TILES):
        folium.TileLayer(url, name=name, attr=attr, max_zoom=18, show=(i == 0)).add_to(m)
    folium.LayerControl(position='bottomright', collapsed=True).add_to(m)
    Fullscreen(position='topleft').add_to(m)
    LocateControl(position='topleft').add_to(m)
    title = D['meta']['title'] + (' (DEMO)' if D['meta']['demo'] else '')
    m.get_root().header.add_child(Element(
        f'<title>{title}</title><meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<style>{(ROOT / "app/ogis.css").read_text()}</style>'))
    m.get_root().html.add_child(Element(
        f'<script>var OGIS_DATA = {json.dumps(D, separators=(",", ":"))};</script>'
        f'<script>{(ROOT / "app/ogis.js").read_text()}</script>'))
    StartApp().add_to(m)
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    m.save(out_path)
    print(f'saved {out_path} ({Path(out_path).stat().st_size / 1e6:.2f} MB)')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', default=str(ROOT / 'data/ogis_data.json'))
    ap.add_argument('--out', default=str(ROOT / 'site/python/index.html'))
    a = ap.parse_args()
    build(a.data, a.out)

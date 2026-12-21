"""crosswalk.py - links each Oromia woreda in the campaign dashboard to a boundary polygon.

The dashboard uses its own woreda names (and splits cities into sub-cities/kebeles). The boundaries are the
OCHA 2025 woredas embedded in the same dashboard. Rules, in order:
  1. City/town zones (Adama City, Bishoftu City, Shashamane City, single towns): every unit -> the town polygon.
  2. Manual overrides (OVERRIDE below) - edit these if a match is wrong.
  3. The dashboard's own crosswalk (geoXwalk).
  4. Same name inside the matching OCHA zone, then a fuzzy match inside that zone (score >= 0.72).
  5. Anything left -> the zone, flagged 'zone_fallback' so it is never silently dropped.
Writes data/crosswalk_oromia.csv (review this file) and returns the table.
"""
import re, difflib
import pandas as pd

ZONE_TO_OCHA = {
    'Arsi': 'Arsi', 'Buno Bedele': 'Buno Bedele', 'East Shewa': 'East Shewa', 'East Wollega': 'East Wellega',
    'Guji': 'Guji', 'Horo Guduru Wollega': 'Horo Gudru Wellega', 'Jimma Zone': 'Jimma', 'North Shewa': 'North Shewa (OR)',
    'South West Shewa': 'South West Shewa', 'West Arsi': 'West Arsi', 'West Shewa': 'West Shewa', 'Shaggar City': 'Shager City'}
CITY_TO_POLY = {
    'Adama City': 'Adama town', 'Agaro Town': 'Agaro town', 'AmboTown': 'Ambo town', 'Asella Town': 'Asela town',
    'Batu Town': 'Batu town', 'Bishoftu City': 'Bishoftu town', 'Dodola Town': 'Dodola town', 'Holeta town': 'Holeta town',
    'Jimma City': 'Jimma town', 'Modjo Town': 'Mojo town', 'Nekemte Town': 'Nekemte town', 'Sendafa Beke Town': 'Sendafa town',
    'Shano Town': 'Sheno town', 'Shashamane City': 'Shashemene town', 'Shekiso Town': 'Shakiso town', 'Woliso Town': 'Woliso town'}
# dashboard zone | dashboard woreda  ->  OCHA woreda name   (checked by hand; edit as needed)
OVERRIDE = {
    'Arsi|Honkolo Wabe': 'Inkolo Wabe', 'Arsi|Sirka': 'Shirka', 'Arsi|Gololcha': 'Golocha', 'Arsi|Dhera Town': 'Dera town',
    'Arsi|Huruta Town': 'Lude Hitosa', 'Arsi|Ticho': 'Tena',
    "East Shewa|Ade'a": "Ada'a", 'East Shewa|Bora': 'Bora (OR)', 'East Shewa|Lume': 'Lome (OR)', 'East Shewa|Meki Town': 'Dugda',
    'Guji|Girja': 'Girja /Harenfema', 'Guji|Adola Rede': 'Adola', 'Guji|Adola Woyyu': 'Adola town',
    "Guji|Arda Jila Me'e Bokko": 'Arda Jila',
    'Horo Guduru Wollega|Hababo Guduru': 'Ababo', 'Horo Guduru Wollega|Jardega Jarte': 'Jarte Jardega',
    'East Wollega|Angar Gute': 'Gida Ayana', 'East Wollega|Gudeya Bila': 'Bila Seyo',
    'Jimma Zone|Chora Botor': 'Botor Tolay', 'Jimma Zone|Kersa': 'Kersa (Jimma)', 'Jimma Zone|Mana': 'Mena (Jimma)',
    'Jimma Zone|Limmu Gannat town': 'Limu Kosa', 'Jimma Zone|Nedi Gibe': 'Kersa (Jimma)',
    'Buno Bedele|Chora': 'Chora (Buno Bedele)', 'Buno Bedele|Bedelle Town': 'Bedele town',
    'South West Shewa|Becho': 'Becho (SW Shewa)', 'South West Shewa|Gooroo': 'Goro (SW Shewa)',
    'South West Shewa|Sebeta': 'Sebeta Hawas',
    'West Arsi|N/Arsi Rural': 'Arsi Negele', 'West Arsi|N/Arsi Town': 'Arsi Negele town',
    'West Shewa|Ejere': 'Ejere /Addis Alem', 'West Shewa|Dire Enchini': 'Tikur Enchini',
}
STOP = r'\b(town|city|administration|woreda|wereda|rural|zuria|sp|special)\b'
norm = lambda s: re.sub(r'[^a-z0-9]', '', re.sub(STOP, '', str(s).lower().replace('\u2019', "'")))


def build(D, geo):
    feats = [f['properties'] for f in geo['woreda']['features'] if f['properties']['region'] == 'Oromia']
    by_name = {}
    for p in feats: by_name.setdefault(norm(p['name']), []).append(p)
    xw = {k.lower(): v for k, v in D.get('geoXwalk', {}).items() if v}
    rows = []
    for w in (w for w in D['woredas'] if w['region'] == 'Oromia'):
        z, nm = w['zone'], w['name']
        hit, how = None, None
        if z == 'Shaggar City':
            rows.append(dict(zone=z, woreda=nm, map_pcode='ET0420', map_name='Shager City (whole city)',
                             ocha_zone='Shager City', match='city_zone')); continue
        if z in CITY_TO_POLY:
            hit, how = next((p for p in feats if p['name'] == CITY_TO_POLY[z]), None), 'city_polygon'
        if hit is None and f'{z}|{nm}' in OVERRIDE:
            tgt = norm(OVERRIDE[f'{z}|{nm}'])
            cand = by_name.get(tgt, [])
            hit, how = (cand[0] if cand else None), 'override'
        ocha_zone = ZONE_TO_OCHA.get(z)
        pool = [p for p in feats if p['parent'] == ocha_zone] if ocha_zone else feats
        if hit is None and nm.lower() in xw:
            cand = [p for p in pool if norm(p['name']) == norm(xw[nm.lower()])]
            hit, how = (cand[0] if cand else None), 'dashboard_xwalk'
        if hit is None:
            cand = [p for p in pool if norm(p['name']) == norm(nm)]
            if cand: hit, how = cand[0], 'exact'
        if hit is None and pool:
            names = {norm(p['name']): p for p in pool}
            best = difflib.get_close_matches(norm(nm), list(names), 1, 0.72)
            if best: hit, how = names[best[0]], f'fuzzy {difflib.SequenceMatcher(None, norm(nm), best[0]).ratio():.2f}'
        if hit is None:                       # keep it visible at zone level
            rows.append(dict(zone=z, woreda=nm, map_pcode=None, map_name=None, ocha_zone=ocha_zone, match='zone_fallback'))
            continue
        rows.append(dict(zone=z, woreda=nm, map_pcode=hit['p3'], map_name=hit['name'], ocha_zone=hit['parent'], match=how))
    return pd.DataFrame(rows)

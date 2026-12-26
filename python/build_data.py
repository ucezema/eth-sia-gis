"""build_data.py - pulls the campaign dashboard and writes the Oromia GIS data (data/ogis_data.json).

Usage (from the project folder):
    python python/build_data.py                 # download the live dashboard from GitHub
    python python/build_data.py --zip index.zip # use a local copy
    python python/build_data.py --demo          # add simulated campaign values (for testing; marked DEMO)

Steps: download index.zip -> read the data block (window.SIA_DATA) and boundaries (window.__GEO_D) ->
keep Oromia -> link woredas to map polygons with config/woreda_crosswalk_oromia.csv -> add up each map unit by day.
"""
import argparse, io, json, re, sys, zipfile, urllib.request, random
from pathlib import Path
import pandas as pd
from shapely.geometry import shape, mapping
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://github.com/ephi-ps/epsdv/raw/main/index.zip'
REGION = 'Oromia'


# ------------------------------------------------------------------ read the dashboard
def read_dashboard(zip_path=None):
    raw = Path(zip_path).read_bytes() if zip_path else urllib.request.urlopen(URL, timeout=120).read()
    html = zipfile.ZipFile(io.BytesIO(raw)).read('index.html').decode('utf-8')
    dec = json.JSONDecoder()
    i = html.index('window.SIA_DATA = ') + len('window.SIA_DATA = ')
    data, _ = dec.raw_decode(html[i:])
    j = html.index('window.__GEO_D = ') + len('window.__GEO_D = ')
    geo, _ = dec.raw_decode(html[j:])
    return data, geo


# ------------------------------------------------------------------ helpers
def num(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def wmean(vals, wts):
    p = [(v, w or 1) for v, w in zip(vals, wts) if v is not None]
    return round(sum(v * w for v, w in p) / sum(w for _, w in p), 1) if p else None


def ssum(vals):
    v = [x for x in vals if x is not None]
    return sum(v) if v else None


# ------------------------------------------------------------------ main build
def build(D, G, demo=False):
    cfg = json.loads((ROOT / 'config/indicators.json').read_text())
    xw = pd.read_csv(ROOT / 'config/woreda_crosswalk_oromia.csv')
    days = D['days']; nd = len(days)
    # The dashboard repeats the latest cumulative values on days not reached yet. A day counts as reported once any
    # woreda (any region) has a daily tally / monitoring value for it, or 5% of woredas have supervision visits.
    allw = D['woredas']
    def day_reported(i):
        g = lambda f: sum(1 for w in allw if w.get('d') and i < len(w['d']) and num((w['d'][i] or {}).get(f)) is not None)
        return g('vaxD') + g('imInD') + g('imOutD') > 0 or g('supTeamsD') >= 0.05 * len(allw)
    LAST = max([i for i in range(nd) if day_reported(i)], default=-1)
    W = [w for w in D['woredas'] if w['region'] == REGION]
    key = lambda z, n: f'{z}|{n}'
    xmap = {key(r.zone, r.woreda): (r.map_pcode, r.map_name) for r in xw.itertuples()}
    unmapped = [key(w['zone'], w['name']) for w in W if key(w['zone'], w['name']) not in xmap]
    if unmapped:
        print('WARNING - woredas not in the crosswalk (add them to config/woreda_crosswalk_oromia.csv):', unmapped)
    dist0 = {key(r['zone'], r['woreda']): r for r in D['distribution']['records'] if r['region'] == REGION}
    # distribution sheet spells woredas differently: the crosswalk holds the matching distribution row
    dist = {key(r.zone, r.woreda): dist0.get(key(r.dist_zone, r.dist_woreda)) for r in xw.itertuples()
            if isinstance(r.dist_woreda, str)}
    hfs = {}
    for h in D['hfMaster']:
        if h['region'] == REGION: hfs.setdefault(key(h['zone'], h['woreda']), []).append(h['hf'])

    # ---- geometry: woreda polygons (+ whole Shager City) used by the crosswalk
    polys = {f['properties']['p3']: f for f in G['woreda']['features'] if f['properties']['region'] == REGION}
    zones = {f['properties']['p2']: f for f in G['zone']['features'] if f['properties']['region'] == REGION}
    def geom_of(pc):
        f = polys.get(pc) or zones.get(pc)
        return shape(f['geometry']) if f else None

    # ---- group dashboard woredas into map units
    units = {}
    for w in W:
        pc, nm = xmap.get(key(w['zone'], w['name']), (None, None))
        if not isinstance(pc, str): continue
        u = units.setdefault(pc, dict(id=pc, name=nm, zones=[], woredas=[], _w=[]))
        u['woredas'].append(w['name']); u['_w'].append(w)
        if w['zone'] not in u['zones']: u['zones'].append(w['zone'])

    rnd = random.Random(7)
    feats, out_units = [], []
    for pc, u in units.items():
        ws = u.pop('_w'); teams = [w.get('planTeams') or 0 for w in ws]
        v = {}
        v['planTeams'] = sum(teams)
        dr = [dist.get(key(w['zone'], w['name'])) for w in ws]
        al = sum((r['alloc'].get('Number of bOPV Vial', 0) or 0) + (r['alloc'].get('Number of nOPV2 Vial', 0) or 0) for r in dr if r)
        de = sum((r['deliv'].get('Number of bOPV Vial', 0) or 0) + (r['deliv'].get('Number of nOPV2 Vial', 0) or 0) for r in dr if r)
        v['vials'] = al or None
        v['delivPct'] = round(100 * de / al, 1) if al else None
        hubs = [r['hub'] for r in dr if r and r.get('hub')]
        v['hub'] = max(set(hubs), key=hubs.count) if hubs else None
        v['nHF'] = sum(len(hfs.get(key(w['zone'], w['name']), [])) for w in ws)
        # ---- per-day values (aggregated over the dashboard woredas in this unit)
        dd = lambda f: [[num((w['d'][i] or {}).get(f)) if w.get('d') and i < len(w['d']) else None for w in ws] for i in range(nd)]
        tg = [num(w.get('tgt')) or 0 for w in ws]
        v['tgt'] = sum(tg) or None
        vaxC, vaxD, tgD = dd('vax'), dd('vaxD'), dd('tgtD')
        v['vaxCum'] = [ssum(x) if i <= LAST else None for i, x in enumerate(vaxC)]
        v['vaxDay'] = [ssum(x) if i <= LAST and v['vaxCum'][i] is not None else None for i, x in enumerate(vaxD)]
        v['tgtDay'] = [round(ssum(x) or 0) or None for x in tgD]
        # cumulative coverage = vaccinated so far / total target; daily coverage = vaccinated that day / daily target
        v['cov'] = [round(100 * v['vaxCum'][i] / v['tgt'], 1) if v['vaxCum'][i] is not None and v['tgt'] else None for i in range(nd)]
        v['covDay'] = [round(100 * (v['vaxDay'][i] or 0) / v['tgtDay'][i], 1) if v['vaxCum'][i] is not None and v['tgtDay'][i] else None
                       for i in range(nd)]
        adm = [i <= LAST and any(num(w['d'][i].get('vax')) is not None for w in ws if w.get('d') and i < len(w['d'])) for i in range(nd)]
        cut = lambda xs, ok=None: [x if i <= LAST and (ok is None or ok[i]) else None for i, x in enumerate(xs)]
        v['imIn'] = cut([wmean(x, teams) for x in dd('imIn')])
        v['imOut'] = cut([wmean(x, teams) for x in dd('imOut')])
        v['wast'] = cut([wmean(x, teams) for x in dd('wast')], adm)
        for f in ('ref', 'zerodose', 'zdVax', 'undervax', 'uvcVax', 'afp', 'aefi'):
            v[f] = cut([ssum(x) for x in dd(f)], adm)
        for f in ('afpD', 'aefiD'):
            v[f] = cut([ssum(x) for x in dd(f)], adm)
        reach = []
        for i in range(nd):
            rs = [(w['d'][i] or {}).get('reach') if w.get('d') and i < len(w['d']) else None for w in ws]
            a = sum(r[0] for r in rs if r and r[0] is not None); b = sum(r[1] for r in rs if r and r[1])
            has = any(((w['d'][i] or {}).get('supD') or 0) > 0 or (w['d'][i] or {}).get('sup') is not None for w in ws if w.get('d') and i < len(w['d']))
            reach.append(round(100 * a / b, 1) if b and has and i <= LAST else None)
        v['reachPct'] = reach
        pr, act = [], []
        for i in range(nd):
            ps = [(w['d'][i] or {}).get('priority') or {} for w in ws if w.get('d') and i < len(w['d'])] if i <= LAST else []
            lv = [p.get('level') for p in ps if p.get('level')]          # level 0 = no admin data yet -> ignored
            pr.append(min(lv) if lv else None)
            act.append('; '.join(dict.fromkeys(p.get('action') for p in ps if p.get('action'))) or None)
        v['priority'] = pr
        if demo: demo_values(v, nd, rnd, D['covBar'])
        out_units.append(dict(u, v=v, action=act, hfs=v.pop('nHF')))
        g = geom_of(pc)
        if g is not None:
            feats.append(dict(type='Feature', properties=dict(id=pc, name=u['name']),
                              geometry=mapping(g.simplify(0.002, preserve_topology=True))))
    # ---- context layers
    zl = [dict(type='Feature', properties=dict(name=f['properties']['name']),
               geometry=mapping(shape(f['geometry']).simplify(0.003, preserve_topology=True))) for f in zones.values()]
    rg = [f for f in G['region']['features'] if f['properties']['name'] == REGION]
    region = dict(type='Feature', properties=dict(name=REGION),
                  geometry=mapping(shape(rg[0]['geometry']).simplify(0.003, preserve_topology=True))) if rg else None
    used = {f['properties']['id'] for f in feats}
    shager = 'ET0420' in used
    others = [dict(type='Feature', properties=dict(name=f['properties']['name']),
                   geometry=mapping(shape(f['geometry']).simplify(0.003, preserve_topology=True)))
              for pcx, f in polys.items() if pcx not in used and not (shager and f['properties']['p2'] == 'ET0420')]
    pts = {}
    for k, src in [('Supervision', 'points'), ('Social mobilization', 'smPoints'), ('Independent monitoring', 'imPoints')]:
        pts[k] = [{kk: p.get(kk) for kk in ('lat', 'lon', 'day', 'zone', 'woreda', 'level', 'agency', 'kind', 'hh', 'reluctance', 'hf')}
                  for p in (D.get(src) or []) if p and p.get('region') in (REGION, None) and num(p.get('lat')) and num(p.get('lon'))]
    daily_keys = [i['key'] for i in cfg['indicators'] if i['kind'] == 'daily']
    has_campaign = any(x is not None for u in out_units for k in daily_keys for x in (u['v'].get(k) or []))
    has_admin = any(x is not None for u in out_units for x in u['v']['vaxCum'])
    return dict(
        meta=dict(title='Oromia polio SIA round 2 - GIS', region=REGION, round=D['round'], processedAt=D.get('processedAt'),
                  campaignStarted=has_campaign, adminReported=has_admin, lastDay=LAST, demo=demo, source=URL, woredas=len(W), mapUnits=len(out_units),
                  unmapped=unmapped, covBar=D['covBar']),
        days=days, indicators=cfg['indicators'], groups=cfg['groups'],
        units=sorted(out_units, key=lambda u: (u['zones'][0], u['name'])),
        geo=dict(type='FeatureCollection', features=feats),
        zones=dict(type='FeatureCollection', features=zl), region=region, points=pts,
        others=dict(type='FeatureCollection', features=others),
        hubs=D['distribution']['centerHub']['hubs'])


def demo_values(v, nd, rnd, covBar):
    """Simulated campaign values so the campaign layers can be tried without real data. Never published as real data."""
    pace = rnd.uniform(0.75, 1.12); imb = rnd.uniform(0, 9); sup = rnd.uniform(0.25, 1.0)
    v['cov'] = [round(min(110, covBar[i] * pace + rnd.uniform(-6, 6)), 1) for i in range(nd)]
    for i in range(1, nd): v['cov'][i] = max(v['cov'][i], v['cov'][i - 1])
    T = v.get('tgt') or 5000; td = [x or T / 4 for x in (v.get('tgtDay') or [None] * nd)]
    v['vaxCum'] = [round(c * T / 100) for c in v['cov']]
    v['vaxDay'] = [v['vaxCum'][0]] + [v['vaxCum'][i] - v['vaxCum'][i - 1] for i in range(1, nd)]
    v['covDay'] = [round(100 * v['vaxDay'][i] / td[i], 1) for i in range(nd)]
    v['imIn'] = [round(max(0, imb + rnd.uniform(-2, 3)), 1) for i in range(nd)]
    v['imOut'] = [round(max(0, imb * 1.3 + rnd.uniform(-2, 4)), 1) for i in range(nd)]
    v['wast'] = [round(max(0, rnd.uniform(5, 26)), 1) for i in range(nd)]
    v['reachPct'] = [round(min(100, sup * 60 * (i + 1) / nd + rnd.uniform(0, 10)), 1) for i in range(nd)]
    acc = {k: 0 for k in ('ref', 'zerodose', 'undervax', 'afp', 'aefi')}
    for k in list(acc) + ['zdVax', 'uvcVax', 'afpD', 'aefiD']: v[k] = []
    for i in range(nd):
        nw = {'ref': rnd.choice([0, 0, 1, 3, 8, 20]), 'zerodose': rnd.choice([0, 2, 5, 15, 40]),
              'undervax': rnd.choice([0, 3, 10, 25, 60]), 'afp': 1 if rnd.random() < 0.03 else 0, 'aefi': 1 if rnd.random() < 0.02 else 0}
        for k in acc: acc[k] += nw[k]; v[k].append(acc[k])
        v['zdVax'].append(round(acc['zerodose'] * 0.9)); v['uvcVax'].append(round(acc['undervax'] * 0.92))
        v['afpD'].append(nw['afp']); v['aefiD'].append(nw['aefi'])
    v['priority'] = [1 if c < covBar[i] - 15 or m > 10 else 2 if c < covBar[i] - 5 else 3 if c < covBar[i] or m > 5 else 4
                     for i, (c, m) in enumerate(zip(v['cov'], v['imIn']))]
    v['delivPct'] = round(rnd.choice([rnd.uniform(30, 89), rnd.uniform(90, 100), 100]), 1)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip'); ap.add_argument('--demo', action='store_true'); ap.add_argument('--out', default=str(ROOT / 'data/ogis_data.json'))
    a = ap.parse_args()
    D, G = read_dashboard(a.zip)
    out = build(D, G, a.demo)
    Path(a.out).write_text(json.dumps(out, separators=(',', ':')))
    m = out['meta']
    print(f"{m['woredas']} woredas -> {m['mapUnits']} map units | last reported day: {m['lastDay']+1} | campaign data: {m['campaignStarted']} | admin: {m['adminReported']} | demo: {m['demo']} | "
          f"{Path(a.out).stat().st_size/1e6:.2f} MB -> {a.out}")

/* ogis.js - interactive front end for the Oromia polio SIA round 2 GIS.
   Shared by the R (leaflet) and Python (folium) builds: each build makes a Leaflet map and calls
   OGIS_init(map, DATA), where DATA is the JSON written by build_data (units, geometry, indicators...).
   Plain JavaScript + Leaflet only, so it runs as a static page on GitHub Pages. */
(function () {
  'use strict';
  var NODATA = '#E5E7EB';

  window.OGIS_init = function (map, D) {
    // R build has no fullscreen / locate plugins: add a small built-in control (Python build already has them)
    if (!map.toggleFullscreen && !document.querySelector('.leaflet-control-locate')) {
      var Tools = L.Control.extend({ options: { position: 'topleft' }, onAdd: function () {
        var c = L.DomUtil.create('div', 'leaflet-bar');
        function btn(txt, title, fn) { var a = L.DomUtil.create('a', '', c); a.href = '#'; a.innerHTML = txt; a.title = title;
          a.style.fontSize = '16px'; L.DomEvent.on(a, 'click', function (e) { L.DomEvent.stop(e); fn(); }); }
        btn('&#x26F6;', 'Full screen', function () { var el = map.getContainer();
          if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); });
        btn('&#x25CE;', 'Show my location', function () { map.locate({ setView: true, maxZoom: 11 }); });
        L.DomEvent.disableClickPropagation(c); return c; } });
      new Tools().addTo(map);
      var me = null; map.on('locationfound', function (e) { if (me) map.removeLayer(me);
        me = L.circleMarker(e.latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#2563EB', fillOpacity: 1 }).addTo(map); });
      document.addEventListener('fullscreenchange', function () { setTimeout(function () { map.invalidateSize(); }, 200); });
    }
    if (!map || !D || map._ogis) return;
    map._ogis = true;
    var IND = {}; D.indicators.forEach(function (i) { IND[i.key] = i; });
    var U = {}; D.units.forEach(function (u) { U[u.id] = u; });
    var zonesAll = []; D.units.forEach(function (u) { u.zones.forEach(function (z) { if (zonesAll.indexOf(z) < 0) zonesAll.push(z); }); });
    zonesAll.sort();
    var S = { ind: D.meta.adminReported ? 'cov' : (D.meta.campaignStarted ? 'reachPct' : 'delivPct'), day: Math.max(0, lastDay()), zone: '', sel: null, labels: true, alerts: true };
    readHash();

    // ---------------------------------------------------------------- helpers
    function lastDay() {                       // last campaign day with any data
      var n = -1;
      D.indicators.forEach(function (ind) { if (ind.kind !== 'daily') return;
        D.units.forEach(function (u) { (u.v[ind.key] || []).forEach(function (x, i) { if (x != null && i > n) n = i; }); }); });
      return n;
    }
    function val(u, key, day) {
      var x = u.v[key];
      if (Array.isArray(x)) return x[day == null ? S.day : day];
      return x;
    }
    function fmt(x, ind) {
      if (x == null) return '–';
      if (ind.scale === 'category') return (ind.categoryLabels && ind.categoryLabels[x]) || String(x);
      var s = typeof x === 'number' ? (Math.abs(x) >= 1000 ? Math.round(x).toLocaleString() : (Math.round(x * 10) / 10)) : x;
      var un = ind.unit === 'cases' && x === 1 ? 'case' : ind.unit === 'children' && x === 1 ? 'child' : ind.unit;
      return s + (ind.unit === '%' ? '%' : (un ? ' ' + un : ''));
    }
    var BRK = {};
    function nice(x) { if (x < 10) return Math.round(x); var p = Math.pow(10, Math.floor(Math.log10(x)) - 1); return Math.round(x / p) * p; }
    function breaks(ind, day) {                // fixed breaks, or 5 quantile classes for 'graduated' counts
      if (ind.scale !== 'graduated') return ind.breaks;
      day = day == null ? S.day : day;
      var k = ind.key + '|' + day; if (BRK[k]) return BRK[k];
      var xs = D.units.map(function (u) { return val(u, ind.key, day); }).filter(function (x) { return x != null && x > 0; }).sort(function (a, b) { return a - b; });
      var b = [];
      if (xs.length >= 5) [0.2, 0.4, 0.6, 0.8].forEach(function (q) { var v = nice(xs[Math.floor(q * (xs.length - 1))]); if (v > 0 && b.indexOf(v) < 0 && (!b.length || v > b[b.length - 1])) b.push(v); });
      else if (xs.length) b = [nice(xs[0]) || 1];
      return (BRK[k] = b.length ? b : [1]);
    }
    function colorsFor(ind, b) { var c = ind.colors; return c.slice(c.length - b.length - 1); }
    function cls(x, ind, day) {               // -> {i: class index, c: colour, l: label}
      if (x == null) return { i: -1, c: NODATA, l: 'No data' };
      if (ind.scale === 'category') return { i: String(x), c: (ind.categories || {})[x] || '#999', l: fmt(x, ind) };
      if (ind.scale === 'vsExpected') {
        var e = D.meta.covBar[day == null ? S.day : day];
        var k = x < e - 15 ? 0 : x < e ? 1 : 2;
        return { i: k, c: ind.colors[k], l: ['More than 15 pts below expected', 'Below expected', 'On track (≥ ' + e + '%)'][k] };
      }
      var b = breaks(ind, day), k = 0; while (k < b.length && x >= b[k]) k++;
      return { i: k, c: colorsFor(ind, b)[k], l: binLabel(ind, k, b) };
    }
    function binLabel(ind, k, b) {
      b = b || breaks(ind); var u = ind.unit === '%' ? '%' : '', n = function (x) { return Number(x).toLocaleString(); };
      if (ind.scale === 'bins' && b[0] === 1 && k === 0) return 'None reported';
      if (k === 0) return '< ' + n(b[0]) + u;
      if (k === b.length) return '≥ ' + n(b[b.length - 1]) + u;
      if (ind.scale === 'bins' && ind.unit !== '%') return b[k] - b[k - 1] === 1 ? n(b[k - 1]) : n(b[k - 1]) + '–' + n(b[k] - 1);
      return n(b[k - 1]) + '–' + n(b[k]) + u;
    }
    function legendItems(ind) {
      if (ind.scale === 'category') return Object.keys(ind.categories).map(function (k) { return { i: k, c: ind.categories[k], l: (ind.categoryLabels || {})[k] || k }; });
      if (ind.scale === 'vsExpected') { var e = D.meta.covBar[S.day]; return [{ i: 2, c: ind.colors[2], l: 'On track (≥ ' + e + '% expected by ' + D.days[S.day] + ')' }, { i: 1, c: ind.colors[1], l: 'Below expected' }, { i: 0, c: ind.colors[0], l: 'More than 15 pts below' }]; }
      if (ind.scale === 'graduated' && !D.units.some(function (u) { return val(u, ind.key) != null; })) return [];
      var b = breaks(ind), it = colorsFor(ind, b).map(function (c, k) { return { i: k, c: c, l: binLabel(ind, k, b) }; });
      return ind.better === 'high' || ind.better === 'none' ? it.reverse() : it;
    }
    function badness(u, ind) {                 // larger = needs attention first
      var x = val(u, ind.key);
      if (x == null) return -1e9;
      if (ind.scale === 'vsExpected') return D.meta.covBar[S.day] - x;
      if (ind.key === 'priority') return 10 - x;
      if (ind.better === 'high') return -x;
      return x;                                  // low is better, or 'none': largest first
    }
    function inZone(u) { return !S.zone || u.zones.indexOf(S.zone) >= 0; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

    // ---------------------------------------------------------------- base layers
    if (D.region) L.geoJSON(D.region, { interactive: false, style: { color: '#0D4D95', weight: 2.5, fill: false } }).addTo(map);
    if (D.others && D.others.features.length)      // Oromia woredas that are not in this round
      L.geoJSON(D.others, { style: { color: '#cbd5e1', weight: 0.6, fillColor: '#F8FAFC', fillOpacity: 0.7 } })
        .bindTooltip(function (l) { return esc(l.feature.properties.name) + '<br><span class="z">Not in round 2</span>'; }, { sticky: true, className: 'ogis-tip' }).addTo(map);
    var unitLayer = L.geoJSON(D.geo, {
      style: style,
      onEachFeature: function (f, l) {
        l.on('mouseover', function () { if (S.sel !== f.properties.id) l.setStyle({ weight: 2.5, color: '#111' }); l.bringToFront(); });
        l.on('mouseout', function () { unitLayer.resetStyle(l); });
        l.on('click', function () { select(f.properties.id, false); });
        l.bindTooltip(function () { return tip(f.properties.id); }, { sticky: true, direction: 'top', className: 'ogis-tip' });
      }
    }).addTo(map);
    L.geoJSON(D.zones, { interactive: false, style: { color: '#555', weight: 1.1, dashArray: '4 3', fill: false } }).addTo(map);
    var labelLayer = L.layerGroup().addTo(map);
    unitLayer.eachLayer(function (l) {
      var c = l.getBounds().getCenter();
      try { var p = (l.feature.geometry.type === 'Polygon') ? l.getCenter() : c; c = p; } catch (e) { }
      L.marker(c, { interactive: false, icon: L.divIcon({ className: 'ogis-lbl', html: '<span>' + esc(l.feature.properties.name.replace(/ town$/i, '')) + '</span>', iconSize: null }) }).addTo(labelLayer);
    });
    map.on('zoomend', function () { var z = map.getZoom(); map.getContainer().classList.toggle('ogis-lbl-hide', !S.labels || z < 8); });
    // AFP / AEFI alert markers (one marker per area with at least one case up to the chosen day)
    var alertLayer = L.layerGroup().addTo(map), CENTER = {};
    unitLayer.eachLayer(function (l) { var c; try { c = l.getCenter(); } catch (e) { c = l.getBounds().getCenter(); } CENTER[l.feature.properties.id] = c; });
    function drawAlerts() {
      alertLayer.clearLayers();
      if (!S.alerts) return 0;
      var n = 0;
      D.units.forEach(function (u) {
        var a = val(u, 'afp') || 0, e = val(u, 'aefi') || 0; if (!(a || e) || !CENTER[u.id]) return; n++;
        var h = (a ? '<span class="afp">AFP ' + a + '</span>' : '') + (e ? '<span class="aefi">AEFI ' + e + '</span>' : '');
        L.marker(CENTER[u.id], { zIndexOffset: 1000, icon: L.divIcon({ className: 'ogis-alert', html: h, iconSize: null }) })
          .bindTooltip('<b>' + esc(u.name) + '</b><br>' + (a ? 'AFP cases: <b>' + a + '</b>' + (val(u, 'afpD') ? ' (' + val(u, 'afpD') + ' new on ' + D.days[S.day] + ')' : '') + '<br>' : '') +
            (e ? 'AEFI cases: <b>' + e + '</b>' + (val(u, 'aefiD') ? ' (' + val(u, 'aefiD') + ' new on ' + D.days[S.day] + ')' : '') : '') + '<br><span class="z">cumulative to ' + D.days[S.day] + '</span>', { className: 'ogis-tip', direction: 'top' })
          .on('click', function () { select(u.id, true); }).addTo(alertLayer);
      });
      return n;
    }
    function fitAll() { map.fitBounds(unitLayer.getBounds(), window.innerWidth > 700 ? { paddingTopLeft: [360, 10], paddingBottomRight: [20, 10] } : { padding: [10, 10] }); }
    fitAll();

    // GPS points from the dashboard (supervision, social mobilization, IM) - appear once the campaign reports them
    var overlays = {};
    Object.keys(D.points || {}).forEach(function (k) {
      var pts = D.points[k]; if (!pts || !pts.length) return;
      var g = L.layerGroup();
      pts.forEach(function (p) {
        L.circleMarker([p.lat, p.lon], { radius: 4, weight: 1, color: '#fff', fillColor: k === 'Supervision' ? '#1F6FC5' : k === 'Social mobilization' ? '#8E44AD' : '#E8700A', fillOpacity: 0.9 })
          .bindPopup('<b>' + esc(k) + '</b><br>' + Object.keys(p).filter(function (x) { return p[x] != null && x !== 'lat' && x !== 'lon'; }).map(function (x) { return esc(x) + ': ' + esc(p[x]); }).join('<br>'))
          .addTo(g);
      });
      overlays[k + ' visits (' + pts.length + ')'] = g;
    });
    if (Object.keys(overlays).length) L.control.layers(null, overlays, { position: 'bottomright', collapsed: true }).addTo(map);

    // ---------------------------------------------------------------- styling
    function style(f) {
      var u = U[f.properties.id], ind = IND[S.ind];
      var c = u ? cls(val(u, S.ind), ind).c : NODATA;
      var dim = u && !inZone(u);
      var sel = S.sel === f.properties.id;
      return { fillColor: c, fillOpacity: dim ? 0.12 : 0.82, color: sel ? '#000' : '#ffffff', weight: sel ? 3 : 0.8, opacity: dim ? 0.4 : 1 };
    }
    function tip(id) {
      var u = U[id], ind = IND[S.ind];
      return '<b>' + esc(u.name) + '</b><br><span class="z">' + esc(u.zones.join(', ')) + '</span><br>' + esc(ind.label) + ': <b>' + fmt(val(u, S.ind), ind) + '</b>' + (ind.kind === 'daily' ? ' <span class="z">(' + D.days[S.day] + ')</span>' : '');
    }

    // ---------------------------------------------------------------- control panel
    var P = L.DomUtil.create('div', 'ogis-panel');
    map.getContainer().appendChild(P);
    L.DomEvent.disableClickPropagation(P); L.DomEvent.disableScrollPropagation(P);
    var groups = D.groups.map(function (g) {
      return '<optgroup label="' + esc(g) + '">' + D.indicators.filter(function (i) { return i.group === g; }).map(function (i) { return '<option value="' + i.key + '">' + esc(i.label) + '</option>'; }).join('') + '</optgroup>';
    }).join('');
    var badge = D.meta.demo ? '<span class="b demo">DEMO DATA – simulated, not real</span>' :
      (D.meta.campaignStarted ? '<span class="b live">Campaign data</span>' + (D.meta.adminReported ? '' : '<span class="b pre">Admin tally not yet reported for Oromia: coverage, vaccinated, zero-dose / under-immunized and AFP / AEFI layers fill when it arrives</span>') : '<span class="b pre">Pre-campaign: campaign layers fill from ' + esc(D.meta.round.campaign_start) + '</span>');
    P.innerHTML =
      '<div class="hd"><button class="tg" title="Hide / show panel">☰</button><div><div class="t">' + esc(D.meta.title) + '</div>' +
      '<div class="s">Data: ' + esc(D.meta.processedAt) + ' · ' + D.meta.woredas + ' woredas · ' + D.units.length + ' map areas</div>' + badge + '</div></div>' +
      '<div class="bd">' +
      '<label>Indicator</label><select id="o-ind">' + groups + '</select><div class="help" id="o-help"></div>' +
      '<div class="row"><div><label>Day</label><select id="o-day">' + D.days.map(function (d, i) { return '<option value="' + i + '">' + esc(d) + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Zone</label><select id="o-zone"><option value="">All zones</option>' + zonesAll.map(function (z) { return '<option>' + esc(z) + '</option>'; }).join('') + '</select></div></div>' +
      '<label>Find a woreda</label><input id="o-find" list="o-list" placeholder="Type a name…"><datalist id="o-list">' +
      D.units.map(function (u) { return '<option value="' + esc(u.name) + '">'; }).join('') +
      D.units.map(function (u) { return u.woredas.filter(function (w) { return w !== u.name; }).map(function (w) { return '<option value="' + esc(w) + '">' + esc(u.name) + '</option>'; }).join(''); }).join('') + '</datalist>' +
      '<div class="lg" id="o-legend"></div>' +
      '<label class="chk"><input type="checkbox" id="o-alerts" checked> Show AFP / AEFI alert markers <span id="o-nal"></span></label>' +
      '<div class="al"><div class="alh">Needs attention first <span id="o-alc"></span></div><ol id="o-list-act"></ol></div>' +
      '<div class="btns"><button id="o-lbl">Labels</button><button id="o-reset">Reset view</button><button id="o-share">Copy link</button></div>' +
      '</div>';
    var $ = function (id) { return P.querySelector('#' + id); };
    var MOBILE = window.innerWidth <= 700;
    if (MOBILE) P.classList.add('min');            // phones: start with the map, panel folded
    P.querySelector('.tg').onclick = function () { P.classList.toggle('min'); if (MOBILE && !P.classList.contains('min')) I.classList.add('hidden'); };
    $('o-ind').value = S.ind; $('o-day').value = S.day; $('o-zone').value = S.zone;
    $('o-ind').onchange = function () { S.ind = this.value; refresh(); };
    $('o-day').onchange = function () { S.day = +this.value; refresh(); };
    $('o-zone').onchange = function () { S.zone = this.value; refresh(); zoomZone(); };
    $('o-find').onchange = function () {
      var q = this.value.toLowerCase();
      var u = D.units.filter(function (u) { return u.name.toLowerCase() === q || u.woredas.some(function (w) { return w.toLowerCase() === q; }); })[0];
      if (u) select(u.id, true);
    };
    $('o-alerts').onchange = function () { S.alerts = this.checked; refresh(); };
    $('o-lbl').onclick = function () { S.labels = !S.labels; map.fire('zoomend'); };
    $('o-reset').onclick = function () { S.zone = ''; $('o-zone').value = ''; select(null); fitAll(); refresh(); };
    $('o-share').onclick = function () {
      writeHash(); var t = location.href;
      if (navigator.clipboard) navigator.clipboard.writeText(t); this.textContent = 'Link copied'; var b = this; setTimeout(function () { b.textContent = 'Copy link'; }, 1500);
    };

    // ---------------------------------------------------------------- info panel (click a woreda)
    var I = L.DomUtil.create('div', 'ogis-info hidden'); map.getContainer().appendChild(I);
    L.DomEvent.disableClickPropagation(I); L.DomEvent.disableScrollPropagation(I);

    function spark(u, key) {
      var ind = IND[key], xs = u.v[key]; if (!Array.isArray(xs)) return '';
      var vals = xs.filter(function (x) { return x != null; }); if (!vals.length) return '<div class="z">No campaign data yet</div>';
      var W = 230, H = 56, n = xs.length, mx = Math.max.apply(null, vals.concat(key === 'cov' ? D.meta.covBar : [1])), sx = function (i) { return 8 + i * (W - 16) / (n - 1); }, sy = function (v) { return H - 12 - (v / mx) * (H - 20); };
      var line = '', dots = '';
      xs.forEach(function (x, i) { if (x == null) return; line += (line ? 'L' : 'M') + sx(i).toFixed(1) + ',' + sy(x).toFixed(1); dots += '<circle cx="' + sx(i) + '" cy="' + sy(x) + '" r="' + (i === S.day ? 4 : 2.5) + '" fill="' + cls(x, ind, i).c + '" stroke="#333" stroke-width=".6"/>'; });
      var exp = key === 'cov' ? '<path d="' + D.meta.covBar.map(function (e, i) { return (i ? 'L' : 'M') + sx(i) + ',' + sy(e); }).join('') + '" stroke="#888" stroke-dasharray="3 2" fill="none"/>' : '';
      var lab = D.days.map(function (d, i) { return '<text x="' + sx(i) + '" y="' + (H - 1) + '" font-size="8" text-anchor="middle" fill="#666">' + d.replace('Day ', 'D').replace('Mop-up ', 'M') + '</text>'; }).join('');
      return '<svg width="' + W + '" height="' + H + '">' + exp + '<path d="' + line + '" stroke="#333" fill="none"/>' + dots + lab + '</svg>' + (key === 'cov' ? '<div class="z">dashed = expected coverage</div>' : '');
    }
    function showInfo(id) {
      var u = U[id]; if (!u) { I.classList.add('hidden'); return; }
      var rows = D.indicators.map(function (ind) {
        var x = val(u, ind.key), c = cls(x, ind);
        return '<tr' + (ind.key === S.ind ? ' class="cur"' : '') + '><td>' + esc(ind.label) + (ind.kind === 'daily' ? '' : ' <span class="z">(pre-campaign)</span>') + '</td><td><span class="sw" style="background:' + c.c + '"></span>' + fmt(x, ind) + '</td></tr>';
      }).join('');
      var act = (u.action || [])[S.day];
      var n = function (x) { return x == null ? '–' : Math.round(x).toLocaleString(); }, pc = function (x) { return x == null ? '' : ' <b>(' + x + '%)</b>'; };
      var adm = val(u, 'vaxCum') != null ? '<table class="adm"><tr><th></th><th>Vaccinated</th><th>Target</th></tr>' +
        '<tr><td>' + esc(D.days[S.day]) + ' (daily)</td><td>' + n(val(u, 'vaxDay')) + '</td><td>' + n(val(u, 'tgtDay')) + pc(val(u, 'covDay')) + '</td></tr>' +
        '<tr><td>Cumulative</td><td>' + n(val(u, 'vaxCum')) + '</td><td>' + n(u.v.tgt) + pc(val(u, 'cov')) + '</td></tr>' +
        '<tr><td>Zero-dose found</td><td>' + n(val(u, 'zdVax')) + '</td><td>of ' + n(val(u, 'zerodose')) + ' found</td></tr>' +
        '<tr><td>Under-immunized found</td><td>' + n(val(u, 'uvcVax')) + '</td><td>of ' + n(val(u, 'undervax')) + ' found</td></tr></table>' +
        ((val(u, 'afp') || val(u, 'aefi')) ? '<div class="act alrt"><b>Alerts to ' + esc(D.days[S.day]) + ':</b> AFP ' + (val(u, 'afp') || 0) + ' · AEFI ' + (val(u, 'aefi') || 0) + '</div>' : '')
        : '<div class="z">Target 0-59 months: ' + n(u.v.tgt) + ' (admin tally not reported yet)</div>';
      I.innerHTML = '<button class="x">×</button><div class="t">' + esc(u.name) + '</div><div class="z">' + esc(u.zones.join(', ')) + ' · ' + u.hfs + ' health facilities</div>' +
        adm + (act ? '<div class="act"><b>Action (' + D.days[S.day] + '):</b> ' + esc(act) + '</div>' : '') +
        (IND[S.ind].kind === 'daily' ? '<div class="sp"><div class="z">' + esc(IND[S.ind].label) + ' by day</div>' + spark(u, S.ind) + '</div>' : '') +
        '<table>' + rows + '</table>' +
        (u.woredas.length > 1 || u.woredas[0] !== u.name ? '<div class="z wl"><b>Dashboard woredas in this area (' + u.woredas.length + '):</b> ' + esc(u.woredas.join(', ')) + '</div>' : '') +
        '<div class="z">Day shown: ' + esc(D.days[S.day]) + '</div>';
      I.classList.remove('hidden');
      I.querySelector('.x').onclick = function () { select(null); };
    }
    function select(id, zoom) {
      S.sel = id; unitLayer.setStyle(style); showInfo(id); writeHash();
      if (MOBILE && id) P.classList.add('min');
      if (id && zoom) unitLayer.eachLayer(function (l) { if (l.feature.properties.id === id) map.fitBounds(l.getBounds(), window.innerWidth > 700 ? { maxZoom: 10, paddingTopLeft: [360, 40], paddingBottomRight: [360, 40] } : { maxZoom: 10, padding: [40, 40] }); });
    }
    function zoomZone() {
      if (!S.zone) return;
      var b = null; unitLayer.eachLayer(function (l) { var u = U[l.feature.properties.id]; if (u && inZone(u)) b = b ? b.extend(l.getBounds()) : L.latLngBounds(l.getBounds().getSouthWest(), l.getBounds().getNorthEast()); });
      if (b) map.fitBounds(b, window.innerWidth > 700 ? { paddingTopLeft: [360, 20], paddingBottomRight: [20, 20] } : { padding: [20, 20] });
    }

    // ---------------------------------------------------------------- refresh everything after a change
    function refresh() {
      var ind = IND[S.ind];
      $('o-day').disabled = ind.kind !== 'daily';
      $('o-help').textContent = ind.help || '';
      unitLayer.setStyle(style);
      var nal = drawAlerts();
      var totA = 0, totE = 0; D.units.forEach(function (u) { totA += val(u, 'afp') || 0; totE += val(u, 'aefi') || 0; });
      $('o-nal').textContent = '(' + totA + ' AFP, ' + totE + ' AEFI to ' + D.days[S.day] + ')';
      var shown = D.units.filter(inZone);
      // legend with counts (click a class to highlight it)
      var counts = {}; shown.forEach(function (u) { var c = cls(val(u, S.ind), ind); counts[c.i] = (counts[c.i] || 0) + 1; });
      var items = legendItems(ind).concat([{ i: -1, c: NODATA, l: 'No data' }]);
      $('o-legend').innerHTML = '<div class="lgt">' + esc(ind.label) + (ind.kind === 'daily' ? ' – ' + esc(D.days[S.day]) : '') + '</div>' +
        items.filter(function (it) { return it.i === -1 ? counts[-1] : !(ind.scale === 'category' && !counts[it.i]); }).concat(D.others && D.others.features.length ? [{ i: 'x', c: '#F8FAFC', l: 'Not in round 2' }] : []).map(function (it) {
          return '<div class="li" data-i="' + it.i + '"><span class="sw" style="background:' + it.c + '"></span>' + esc(it.l) + '<span class="n">' + (it.i === 'x' ? '' : (counts[it.i] || 0)) + '</span></div>';
        }).join('');
      Array.prototype.forEach.call($('o-legend').querySelectorAll('.li'), function (el) {
        el.onmouseenter = function () { var k = el.getAttribute('data-i'); unitLayer.eachLayer(function (l) { var u = U[l.feature.properties.id]; if (u && inZone(u) && String(cls(val(u, S.ind), ind).i) === k) l.setStyle({ weight: 3, color: '#000' }); }); };
        el.onmouseleave = function () { unitLayer.setStyle(style); };
      });
      // action list: worst first
      var ranked = shown.filter(function (u) { var x = val(u, S.ind); return x != null && !(ind.better === 'low' && ind.unit !== '%' && x === 0); }).sort(function (a, b) { return badness(b, ind) - badness(a, ind); }).slice(0, 12);
      var noRank = ind.scale === 'category' && ind.better === 'none';
      P.querySelector('.alh').firstChild.textContent = ind.better === 'none' ? 'Largest first ' : 'Needs attention first ';
      P.querySelector('.al').style.display = noRank ? 'none' : '';
      $('o-alc').textContent = ranked.length ? '' : '(no data yet for this indicator)';
      $('o-list-act').innerHTML = ranked.map(function (u) {
        var x = val(u, S.ind), c = cls(x, ind);
        return '<li data-id="' + u.id + '"><span class="sw" style="background:' + c.c + '"></span>' + esc(u.name) + ' <span class="z">' + esc(u.zones[0]) + '</span><b>' + fmt(x, ind) + '</b></li>';
      }).join('');
      Array.prototype.forEach.call($('o-list-act').querySelectorAll('li'), function (li) { li.onclick = function () { select(li.getAttribute('data-id'), true); }; });
      if (S.sel) showInfo(S.sel);
      writeHash();
    }

    // ---------------------------------------------------------------- shareable link (#ind=cov&day=2&zone=Arsi&sel=ET040801)
    function writeHash() {
      var h = 'ind=' + S.ind + '&day=' + S.day + (S.zone ? '&zone=' + encodeURIComponent(S.zone) : '') + (S.sel ? '&sel=' + S.sel : '');
      try { history.replaceState(null, '', '#' + h); } catch (e) { }
    }
    function readHash() {
      (location.hash || '').replace(/^#/, '').split('&').forEach(function (kv) {
        var p = kv.split('='), k = p[0], v = decodeURIComponent(p[1] || '');
        if (k === 'ind' && IND[v]) S.ind = v;
        if (k === 'day' && +v >= 0 && +v < D.days.length) S.day = +v;
        if (k === 'zone' && zonesAll.indexOf(v) >= 0) S.zone = v;
        if (k === 'sel' && U[v]) S.sel = v;
      });
    }
    refresh(); map.fire('zoomend');
    if (S.zone) zoomZone();
    if (S.sel) select(S.sel, true);
  };
})();

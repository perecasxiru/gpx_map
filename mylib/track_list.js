// Track filtering (tag chips + text search) and the searchable track list panel.
// Both the map and the list use the same state, so they always show the same tracks.

const trackFilterState = { tags: [], query: '' };
const trackRoutes = [];   // every route, including the ones hidden by a filter (filled by handleRouteLoaded)
let trackListControl = null;

const LIST_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#333" stroke-width="2.2" stroke-linecap="round"><path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>';

const TRACK_SORTS = {
    recent: { label: 'Més recents', cmp: (a, b) => (b.meta.date || '').localeCompare(a.meta.date || '') },
    oldest: { label: 'Més antigues', cmp: (a, b) => (a.meta.date || '9').localeCompare(b.meta.date || '9') },
    longest: { label: 'Més llargues', cmp: (a, b) => (b.meta.km || 0) - (a.meta.km || 0) },
    gain: { label: 'Més desnivell', cmp: (a, b) => (b.meta.gain || 0) - (a.meta.gain || 0) },
    name: { label: 'Nom', cmp: (a, b) => a.name.localeCompare(b.name, 'ca') },
};

function normalizeText(s) {
    return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatDate(iso) {
    return iso ? iso.split('-').reverse().join('/') : '';
}

// OR inside a tag group (Caminada or Travessa), AND across groups (... and 100Cims-Essencials).
function matchesTags(trackTags, selectedTags) {
    const byType = {};
    for (const tag of selectedTags) {
        const type = tag.split('-')[0];
        (byType[type] = byType[type] || []).push(tag);
    }
    return Object.values(byType).every(group => group.some(tag => trackTags.includes(tag)));
}

// Every word must appear in the name, date (yyyy-mm-dd), tags or reached peaks. Accents are ignored.
function matchesQuery(route, words) {
    if (!words.length) return true;
    const meta = route.options.meta || {};
    const haystack = normalizeText([route.options.name, meta.date, (route.tags || []).join(' '), peakNames(meta).join(' ')].join(' '));
    return words.every(word => haystack.includes(word));
}

function allRoutes() {
    return trackRoutes;
}

function routeById(id) {
    return trackRoutes.find(r => L.stamp(r) === id) || null;
}

// Hidden tracks are taken off the map (the canvas renderer has no per-line display toggle).
function setRouteVisible(route, visible) {
    const group = routes._layers;
    if (visible && !group.hasLayer(route)) group.addLayer(route);
    else if (!visible && group.hasLayer(route)) group.removeLayer(route);
}

function trackFiltersActive() {
    return trackFilterState.tags.length > 0 || trackFilterState.query.trim() !== '';
}

function applyTrackFilters() {
    const words = normalizeText(trackFilterState.query).split(/\s+/).filter(Boolean);
    for (const route of allRoutes()) {
        // The selected track stays visible (e.g. opened from a shared link while a filter is active)
        route._visible = route.isSelected()
            || (matchesTags(route.tags || [], trackFilterState.tags) && matchesQuery(route, words));
        setRouteVisible(route, route._visible);
    }
    refreshTrackPanels();
    if (trackListControl) trackListControl.updateIndicator();
}

function refreshTrackPanels() {
    if (typeof trackListControl !== 'undefined' && trackListControl) trackListControl.render();
    if (typeof trackStatsControl !== 'undefined' && trackStatsControl) trackStatsControl.render();
}

function selectRoute(route) {
    setTracksHidden(false);   // opening a track (list, peak popup, shared link) shows the tracks again
    if (!route.isSelected()) routes.setSelection(route);
    route.eachLayer(layer => routes.highlight(route, layer));
    map.flyToBounds(route.getBounds(), { padding: [40, 40], maxZoom: 15, duration: 0.6 });
}

function loadPref(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
}

function savePref(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
}

L.Control.TrackList = L.Control.extend({
    options: { position: 'topleft' },

    onAdd: function(map) {
        const c = L.DomUtil.create('div', 'leaflet-bar track-list');
        const sort = loadPref('trackListSort', 'recent');
        c.innerHTML = `
            <a class="track-list-toggle" href="#" title="Llista de rutes" role="button">${LIST_ICON}</a>
            <div class="track-list-panel">
                <div class="track-list-head">
                    <input type="search" class="track-list-search" placeholder="Cerca: nom, any, cim…" autocomplete="off">
                    <select class="track-list-sort" title="Ordena">
                        ${Object.entries(TRACK_SORTS).map(([k, s]) =>
                            `<option value="${k}"${k === sort ? ' selected' : ''}>${s.label}</option>`).join('')}
                    </select>
                    <button class="track-list-close" type="button" title="Tanca">&times;</button>
                </div>
                <div class="track-list-tags"></div>
                <div class="track-list-summary"></div>
                <ul class="track-list-items"></ul>
            </div>`;

        L.DomEvent.disableClickPropagation(c);
        L.DomEvent.disableScrollPropagation(c);

        this._container = c;
        this._search = c.querySelector('.track-list-search');
        this._sort = c.querySelector('.track-list-sort');
        this._summary = c.querySelector('.track-list-summary');
        this._list = c.querySelector('.track-list-items');
        this._tags = c.querySelector('.track-list-tags');
        this._tags.addEventListener('click', e => {
            const chip = e.target.closest('[data-tag]');
            if (chip) this._toggleTag(chip.dataset.tag);
            else if (e.target.closest('.track-list-clear')) this._clearFilters();
        });

        c.querySelector('.track-list-toggle').addEventListener('click', e => { e.preventDefault(); this.open(); });
        c.querySelector('.track-list-close').addEventListener('click', () => this.close());

        this._search.addEventListener('input', () => {
            trackFilterState.query = this._search.value;
            applyTrackFilters();
        });
        this._search.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                this._search.value = '';
                trackFilterState.query = '';
                applyTrackFilters();
            }
        });
        this._sort.addEventListener('change', () => {
            savePref('trackListSort', this._sort.value);
            this.render();
        });

        this._list.addEventListener('click', e => {
            const route = this._routeFromEvent(e);
            if (!route) return;
            selectRoute(route);
            if (window.innerWidth < 600) this.close();   // give the map back on phones
        });
        this._list.addEventListener('mouseover', e => this._hover(e, true));
        this._list.addEventListener('mouseout', e => this._hover(e, false));

        routes.on('selection_changed', () => this._markActive());
        return c;
    },

    // Tag chips, one row per tag group ("Tipus", "100Cims"...): OR inside a row, AND across rows.
    setTags: function(uniqueTags) {
        const counts = {};
        for (const route of allRoutes())
            for (const tag of route.tags || []) counts[tag] = (counts[tag] || 0) + 1;
        this._tags.innerHTML = Object.entries(uniqueTags).map(([type, values]) => `
            <div class="track-list-tag-group">
                <span class="track-list-tag-type">${escapeHtml(type)}</span>
                ${[...values].map(value => {
                    const tag = `${type}-${value}`;
                    return `<button type="button" class="track-list-tag" data-tag="${escapeHtml(tag)}">${escapeHtml(value)}` +
                        ` <span>${counts[tag] || 0}</span></button>`;
                }).join('')}
            </div>`).join('') +
            '<button type="button" class="track-list-clear" hidden>Treu els filtres</button>';
        this._syncTags();
    },

    _toggleTag: function(tag) {
        const tags = trackFilterState.tags;
        trackFilterState.tags = tags.includes(tag) ? tags.filter(t => t !== tag) : [...tags, tag];
        saveWithExpiry('trackTags', trackFilterState.tags);   // kept for an hour, like before
        this._syncTags();
        applyTrackFilters();
    },

    _clearFilters: function() {
        trackFilterState.tags = [];
        trackFilterState.query = '';
        this._search.value = '';
        saveWithExpiry('trackTags', []);
        this._syncTags();
        applyTrackFilters();
    },

    _syncTags: function() {
        this._tags.querySelectorAll('[data-tag]').forEach(chip =>
            chip.classList.toggle('active', trackFilterState.tags.includes(chip.dataset.tag)));
        this._tags.querySelector('.track-list-clear').hidden = !trackFiltersActive();
    },

    // The list button is highlighted while a filter hides tracks, also when the panel is closed.
    updateIndicator: function() {
        const active = trackFiltersActive();
        L.DomUtil[active ? 'addClass' : 'removeClass'](this._container, 'filtered');
        const clear = this._tags.querySelector('.track-list-clear');
        if (clear) clear.hidden = !active;
    },

    open: function() {
        L.DomUtil.addClass(this._container, 'open');
        this.render();
        if (window.innerWidth >= 600) this._search.focus();
    },

    close: function() {
        L.DomUtil.removeClass(this._container, 'open');
    },

    _routeFromEvent: function(e) {
        const li = e.target.closest('li[data-id]');
        return li ? routeById(+li.dataset.id) : null;
    },

    _hover: function(e, entering) {
        const li = e.target.closest('li[data-id]');
        if (!li || li.contains(e.relatedTarget)) return;
        const route = routeById(+li.dataset.id);
        if (!route || route.isSelected()) return;
        route.eachLayer(layer => entering ? routes.highlight(route, layer) : routes.unhighlight(route, layer));
    },

    _markActive: function() {
        const selected = routes.getSelection();
        this._list.querySelectorAll('li.active').forEach(li => li.classList.remove('active'));
        if (!selected || !selected.isSelected()) return;
        const li = this._list.querySelector(`li[data-id="${L.stamp(selected)}"]`);
        if (li) {
            li.classList.add('active');
            li.scrollIntoView({ block: 'nearest' });
        }
    },

    render: function() {
        if (!L.DomUtil.hasClass(this._container, 'open')) return;

        const items = allRoutes()
            .filter(r => r._visible !== false)
            .map(r => ({ route: r, name: r.options.name || '', meta: r.options.meta || {} }))
            .sort((TRACK_SORTS[this._sort.value] || TRACK_SORTS.recent).cmp);

        const km = items.reduce((s, i) => s + (i.meta.km || 0), 0);
        const gain = items.reduce((s, i) => s + (i.meta.gain || 0), 0);
        this._summary.textContent =
            `${items.length} ${items.length === 1 ? 'ruta' : 'rutes'} ·${Math.round(km).toLocaleString('ca')} km · +${gain.toLocaleString('ca')} m`;

        this._list.innerHTML = items.length ? items.map(({ route, name, meta }) => {
            const facts = [
                meta.km != null ? `${meta.km.toFixed(1)} km` : '',
                meta.gain != null ? `+${meta.gain} m` : '',
                formatDate(meta.date),
            ].filter(Boolean).join(' · ');
            const peaks = peakNames(meta);
            const peaksHtml = peaks.length ? `<div class="track-list-peaks">▲ ${escapeHtml(peaks.join(', '))}</div>` : '';
            return `<li data-id="${L.stamp(route)}">
                <span class="track-list-swatch" style="background:${route.options.originalStyle.color}"></span>
                <div><div class="track-list-name">${escapeHtml(name)}</div><div class="track-list-meta">${facts}</div>${peaksHtml}</div>
            </li>`;
        }).join('') : '<li class="track-list-empty">Cap ruta coincideix amb el filtre.</li>';

        this._markActive();
    },
});

// Track links inside peak popups ("Rutes: ...")
document.addEventListener('click', e => {
    const link = e.target.closest('.peak-track');
    if (!link) return;
    e.preventDefault();
    const route = allRoutes().find(r => r.options.file === link.dataset.file);
    if (!route) return;
    map.closePopup();
    selectRoute(route);
});

// uniqueTags: { type: Set(values) } from every track's tags (handleRouteLoaded in utils.js)
function addTrackList(map, uniqueTags) {
    const known = new Set(Object.entries(uniqueTags).flatMap(([type, values]) => [...values].map(v => `${type}-${v}`)));
    trackFilterState.tags = (loadWithExpiry('trackTags', []) || []).filter(tag => known.has(tag));
    trackListControl = new L.Control.TrackList().addTo(map);
    trackListControl.setTags(uniqueTags);
    applyTrackFilters();
}


// Show / hide every track at once: "Rutes" row in the right-hand layers panel ("Altres",
// utils.js), remembered on this device.
const TRACKS_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#e0457b" stroke-width="3" stroke-linecap="round"><path d="M3 18c3-7 6-1 9-6s5-7 9-7"/></svg>';
let tracksRow = null;

function tracksHidden() {
    return !map.hasLayer(routes._layers);
}

function setTracksHidden(hidden) {
    if (hidden !== tracksHidden()) {
        if (hidden) map.removeLayer(routes._layers);
        else map.addLayer(routes._layers);
        savePref('tracksHidden', hidden ? '1' : '0');
    }
    if (tracksRow) tracksRow.checkbox.checked = !hidden;
}

// control: the right-hand layers panel (peaks, GCs...)
function addTracksToggle(map, control) {
    tracksRow = addExtraLayerRow(control, {
        html: `<span>${TRACKS_ICON}</span> Rutes`,
        checked: true,
        onChange: on => setTracksHidden(!on),
    });
    setTracksHidden(loadPref('tracksHidden', '0') === '1');
}

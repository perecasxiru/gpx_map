// EVENT: Each time a route is loaded...
function handleRouteLoaded(e, uniqueTagsRef, tracks){
    const route = e.route;
    const routeName = (route.options && route.options.filename || '').toLowerCase();

    const matchingTrack = tracks.find(track =>
        track.file.split('/').pop().replace(/\.[^/.]+$/, '').toLowerCase() === routeName
    );

    if (!matchingTrack) {
        console.warn('No matching track for route:', routeName, tracks);
        return;
    }

    route.tags = matchingTrack.tags;
    const tooltip = trackTooltip(route.options.name, route.options.meta);

    trackRoutes.push(route);
    route.eachLayer(layer => {
        if (layer.getTooltip()) layer.setTooltipContent(tooltip);
    });

    for (let tag of matchingTrack.tags) {
        const [type, value] = tag.split('-');
        if (!uniqueTagsRef[type]) uniqueTagsRef[type] = new Set();
        uniqueTagsRef[type].add(value);
    }
}

function trackTooltip(name, meta) {
    if (!meta) return name;
    const parts = [];
    if (meta.km != null) parts.push(`${meta.km.toFixed(1)} km`);
    if (meta.gain != null) parts.push(`+${meta.gain} m`);
    if (meta.date) parts.push(meta.date.split('-').reverse().join('/'));
    let html = `${name}<br><span style="font-weight: normal">${parts.join(' · ')}</span>`;
    const peaks = peakNames(meta);
    if (peaks.length) {
        const shown = peaks.slice(0, 4).join(', ') + (peaks.length > 4 ? ` +${peaks.length - 4}` : '');
        html += `<br><span style="font-weight: normal">▲ ${shown}</span>`;
    }
    return html;
}

function peakNames(meta) {
    return [...new Set(((meta && meta.peaks) || []).map(p => p[1]))];
}

function filterPathsByTags(selectedTags) {
    // Matching rules live in track_list.js (OR inside a tag group, AND across groups).
    trackFilterState.tags = selectedTags;
    applyTrackFilters();
}

function updateTagFilterFromMap(tagLayers) {
    const selectedTags = [];

    if (typeof tagLayers === 'object' && tagLayers !== null) {
        for (const [tag, layer] of Object.entries(tagLayers)) {
            if (map.hasLayer(layer)) {
                selectedTags.push(tag);
            }
        }
    }

    filterPathsByTags(selectedTags);
}

function getLabelText(checkbox) {
    const fullText = checkbox.parentElement.textContent.trim();
    return fullText.replace(/\s*\(.*?\)\s*$/, '').trim();
}
function customCheckoxes(checkboxes, label, defaultValue='[]') {
    const savedLabels = loadWithExpiry(label, defaultValue);
    for (let i = 0; i < checkboxes.length; i++) {
        const label = getLabelText(checkboxes[i]);
        // console.log(label, savedLabels);
        if (!savedLabels.includes(label)) {
            checkboxes[i].checked = false;
        } else {
            if (!checkboxes[i].checked) checkboxes[i].click(); // Ensure event is triggered
        }
    }
    for (let i = 0; i < checkboxes.length; i++) {
        checkboxes[i].addEventListener("change", () => {
            const selectedLabels = [];
            for (let j = 0; j < checkboxes.length; j++) {
                if (checkboxes[j].checked) {
                    const label = getLabelText(checkboxes[j]);
                    selectedLabels.push(label);
                }
            }
            saveWithExpiry(label, selectedLabels);
            // console.log(selectedLabels)
        });
    }
}

function styleOverlayLabels(labels) {
    labels.forEach(label => {
        const text = label.textContent;
        if (!text.includes('-HEADER')) return;

        const match = text.match(/^(.*)-HEADER\s*\((\d+\s*\/\s*\d+)\)$/);
        const title = match ? match[1] : text.replace('-HEADER', '');
        const count = match ? match[2] : null;

        label.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-end; width: 100%;">
        <b>${title}</b>
        ${count ? `<span style="font-weight: normal; font-size: 11px; line-height: 1;">${count}</span>` : ''}
      </div>
    `;

        Object.assign(label.style, {
            pointerEvents: 'none',
            cursor: 'default',
            fontSize: '15px',
            marginTop: '8px',
            borderBottom: '1px solid #ccc',
            paddingBottom: '2px',
        });

        const input = label.querySelector('input');
        if (input) input.style.display = 'none';
    });
}


function createFilters(map, mapFilterLayerControl, uniqueTags){
    const tagLayers = {};  // { [fullTag]: LayerGroup }
    const groupedLayerControl = {}; // { [type]: { [value]: LayerGroup } }

    // 1. Create one layer per tag, grouped by type
    for (const [type, values] of Object.entries(uniqueTags)) {
        groupedLayerControl[type] = {};
        values.forEach(value => {
            const fullTag = `${type}-${value}`;
            const layer = L.layerGroup();
            tagLayers[fullTag] = layer;
            groupedLayerControl[type][value] = layer;
        });
    }

    for (const [type, group] of Object.entries(groupedLayerControl)) {
        mapFilterLayerControl._addLayer(L.layerGroup(), `${type}-HEADER`, true);  // or change label format
        for (const [value, layer] of Object.entries(group)) {
            mapFilterLayerControl._addLayer(layer, `${value}`, true);  // or change label format
        }
    }

    map.on('overlayadd', () => updateTagFilterFromMap(tagLayers));
    map.on('overlayremove', () => updateTagFilterFromMap(tagLayers));
}

const styleToggleButton = btn => {
    Object.assign(btn.style, {
        backgroundSize: '80% 80%',
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'center',
        width: '30px',
        height: '30px',
    });
};


function uploadGPX(map, routes){
    let layer;
        // FileLayer
    L.Control.FileLayerLoad.TITLE = 'Load local GPX file';
    L.Control.FileLayerLoad.LABEL =
        '<svg title="upload a gpx file" style="width: 20px;height: 100%;" version="1.1" id="folder" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" width="30px" height="30px" viewBox="0 0 450.583 450.584" style="enable-background:new 0 0 450.583 450.584;" xml:space="preserve"><g fill="#000000"><path d="M448.21,188.658c-1.897-2.242-4.688-3.535-7.629-3.535H9.999c-2.938,0-5.729,1.293-7.629,3.535c-1.898,2.242-2.717,5.207-2.234,8.106l29.547,177.704c1.838,11.158,11.379,19.256,22.688,19.256h345.842c11.31,0,20.851-8.098,22.687-19.24l29.549-177.72C450.929,193.864,450.111,190.899,448.21,188.658z"/><path d="M413.984,104.678c0-7.661-6.211-13.874-13.875-13.874H194.212V70.735c0-7.664-6.211-13.875-13.873-13.875H50.472c-7.662,0-13.873,6.211-13.873,13.875v82.418h377.386L413.984,104.678L413.984,104.678z"/></g></svg>'
        + '<p class="help"></p>';

    let fileLayer = L.Control.fileLayerLoad({
        formats: ['.gpx'],
        position: "topleft",
        fitBounds: true,
        layerOptions: {
            style: function (geoJsonFeature) {
                return {
                    color: '#3366cc',
                    opacity: 0.85,
                    weight: 4,
                    clickable: false
                };
            },
            onEachFeature: function(d, layer) {
                routes._elevation.addData(d, layer);
            },
            pointToLayer: function(data, latlng) {
             	// return L.circleMarker(latlng, {});
             }
        },
    });

    fileLayer.addTo(map);

    fileLayer.loader.on('data:error', function(e) {
        console.error(e);
    });

    fileLayer.loader.on('data:loading', function(e) {
        document.querySelector('.help').style.display = 'none';
        // console.info(e);
        routes._elevation.clear();
    });

    fileLayer.loader.on('data:loaded', function(e) {
        console.info(e);
        // layersControl.addOverlay(e.layer, e.filename);
        if (layer) layer.remove();
        layer = e.layer;
        if (!routes._elevation._map)
            routes._elevation.addTo(map);
        // else routes._elevation.redraw();
    });
}

function downloadGPX(map, routes) {
    // Delegated listener: the plugin rebuilds the summary with innerHTML, which drops
    // listeners attached to elements inside it.
    document.addEventListener('click', e => {
        if (!e.target.closest('.download-gpx-btn')) return;
        const route = routes.getSelection();
        // The map shows a simplified line; download the original, full-resolution GPX.
        const file = route && route.isSelected() && route.options.file;
        if (!file) {
            alert('Selecciona una ruta primer.');
            return;
        }
        const a = document.createElement('a');
        a.href = encodeURI(file);
        a.download = file.split('/').pop();
        a.click();
    });

    // The plugin (re)renders the summary asynchronously, whenever a track is shown.
    // Watch it instead of guessing a delay, and decorate it every time.
    const decorate = summary => {
        // The plugin hard-codes 2 decimals for elevations ("2538.00 m")
        summary.querySelectorAll('.summaryvalue').forEach(v => {
            const trimmed = v.innerHTML.replace(/\.00(?=&nbsp;|\s)/, '');
            if (trimmed !== v.innerHTML) v.innerHTML = trimmed;
        });
        if (summary.children.length && !summary.querySelector('.download-gpx-btn')) {
            summary.insertAdjacentHTML('afterbegin',
                '<button type="button" class="download-gpx-btn" title="Descarrega el GPX original">⬇️</button>' +
                '<button type="button" class="share-gpx-btn" title="Comparteix l\'enllaç a aquesta ruta">🔗</button>');
        }
        syncWikilocLink(summary);
    };
    // Link to the track's Wikiloc page (from the GPX metadata), only for tracks that have one.
    // Only touches the DOM when something changes, so the observer below doesn't loop.
    const syncWikilocLink = summary => {
        const route = routes.getSelection();
        const url = summary.children.length && route && route.isSelected() && route.options.meta && route.options.meta.wikiloc;
        let link = summary.querySelector('.wikiloc-btn');
        if (!url) {
            if (link) link.remove();
            return;
        }
        if (!link) {
            const share = summary.querySelector('.share-gpx-btn');
            if (!share) return;
            share.insertAdjacentHTML('afterend',
                '<a class="wikiloc-btn" target="_blank" rel="noopener" title="Obre la ruta a Wikiloc">' +
                '<img src="https://sc.wklcdn.com/wikiloc/assets/styles/images/logo/wikiloc_logo.svg?v=3.0" alt="Wikiloc"></a>');
            link = summary.querySelector('.wikiloc-btn');
        }
        if (link.getAttribute('href') !== url) link.setAttribute('href', url);
    };
    // A new selection doesn't always re-render the summary, so re-check on every change.
    routes.on('selection_changed', () =>
        document.querySelectorAll('#elevation-div .elevation-summary').forEach(syncWikilocLink));
    const root = document.getElementById('elevation-div') || document.body;
    new MutationObserver(() => root.querySelectorAll('.elevation-summary').forEach(decorate))
        .observe(root, { childList: true, subtree: true });
}

function addRightClickPopup(map) {
    map.on('contextmenu', function (e) {
        const lat = e.latlng.lat.toFixed(6);
        const lng = e.latlng.lng.toFixed(6);

        const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
        const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`;
        // Same "trails passing near this point" search as the peak and GC popups
        const wikilocUrl = generateWikilocURL(e.latlng.lat, e.latlng.lng);

        const popupContent = `
            <div style="font-size:14px;">
                <b>Coordinates:</b><br>
                ${lat}, ${lng}<br><br>
                <a href="${googleMapsUrl}" target="_blank">🌍 Open in Google Maps</a><br>
                <a href="${streetViewUrl}" target="_blank">🚶 Open in Street View</a><br><br>
                <center>
                    <a href="${wikilocUrl}" target="_blank" title="Rutes de Wikiloc que passen a prop">
                        <img src="https://sc.wklcdn.com/wikiloc/assets/styles/images/logo/wikiloc_logo.svg?v=3.0" alt="Search on Wikiloc" width="50em">
                    </a>
                </center>
            </div>
        `;

        L.popup()
            .setLatLng(e.latlng)
            .setContent(popupContent)
            .openOn(map);
    });
}




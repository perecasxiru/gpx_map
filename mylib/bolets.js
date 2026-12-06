// Private "bolets" layer. The spots are in bolets.enc, encrypted with a password
// (scripts/bolets_encrypt.mjs); they are decrypted here, in the browser, and the password
// never leaves the device.
//
// The 🍄 button is hidden until this device knows about the layer: open the map once with
// #bolets (asks the password) or #bolets=<password>. The password is then remembered on this
// device; a wrong or changed password is forgotten and asked again.

const BOLETS_FILE = 'bolets.enc';
const BOLETS_KEY = 'boletsPassword';
// Same pin as the peak markers (templates_markers.js), purple, with a white mushroom.
const BOLETS_COLOR = 'rgb(128, 60, 160)';
const BOLETS_PIN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500" class="marker">
    <path d="M256,13c106.8,0,194,87.2,194,194c0,132.4-162.3,268.4-194,294C223.7,476.6,62,346.1,62,207C62,100.2,148.6,13,256,13z" style="fill: ${BOLETS_COLOR};"/>
    <path d="M146,222 C146,142 200,98 256,98 C312,98 366,142 366,222 Z" style="fill: #fff;"/>
    <circle cx="214" cy="160" r="19" style="fill: ${BOLETS_COLOR};"/>
    <circle cx="292" cy="148" r="15" style="fill: ${BOLETS_COLOR};"/>
    <circle cx="262" cy="196" r="13" style="fill: ${BOLETS_COLOR};"/>
    <rect x="222" y="232" width="68" height="86" rx="24" style="fill: #fff;"/>
</svg>`;
const BOLETS_ICON = L.divIcon({
    className: 'marker bolet-marker',
    html: BOLETS_PIN,
    iconSize: [40, 40],         // same as the peaks
    iconAnchor: [20, 40],       // the tip of the pin is on the spot
    popupAnchor: [0, -36],
    tooltipAnchor: [12, -24],
});

function boletsStored() {
    try { return localStorage.getItem(BOLETS_KEY); } catch (e) { return null; }
}

function boletsStore(password) {
    try {
        if (password) localStorage.setItem(BOLETS_KEY, password);
        else localStorage.removeItem(BOLETS_KEY);
    } catch (e) { /* private mode: asked again next time */ }
}

async function decryptBolets(enc, password) {
    const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(enc.salt), iterations: enc.iterations },
        baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(enc.iv) }, key, bytes(enc.data));
    return JSON.parse(new TextDecoder().decode(plain));
}

// "bolets": "rovellons" or ["rovellons", "fredolics"]
function boletKinds(s) {
    return [].concat(s.bolets || []).map(String).filter(Boolean);
}

// "data": "2021-10-10" or ["2020-10-10", "2021-10-10"], shown oldest first
function boletDates(s) {
    return [].concat(s.data || []).map(String).filter(Boolean).sort().map(formatDate).join(', ');
}

function boletLabel(s) {
    const kinds = boletKinds(s);
    return kinds.length ? kinds.join(', ') : (s.nom || 'Bolets');
}

function boletPopup(s) {
    const lat = Number(s.lat).toFixed(6), lon = Number(s.lon).toFixed(6);
    const kinds = boletKinds(s);
    const lines = [
        `<b>${escapeHtml(kinds.length ? kinds.join(', ') : 'Bolets')}</b>`,
        s.nom ? escapeHtml(s.nom) : '',
        boletDates(s) ? `📅 ${escapeHtml(boletDates(s))}` : '',
        s.diversos_anys ? '🔁 Diversos anys' : '',
        s.nota ? `<i>${escapeHtml(s.nota)}</i>` : '',
        `${lat}, ${lon}`,
        `<a href="https://www.google.com/maps/search/?api=1&query=${lat},${lon}" target="_blank">🌍 Google Maps</a>`,
    ];
    return `<div style="text-align: center">${lines.filter(Boolean).join('<br>')}</div>`;
}

L.Control.Bolets = L.Control.extend({
    options: { position: 'topleft' },

    onAdd: function(map) {
        const c = L.DomUtil.create('div', 'leaflet-bar bolets-control');
        // A form inside the control, not window.prompt(): browsers silently block prompts
        // in background tabs, in editor previews and with some privacy settings.
        c.innerHTML = `
            <a href="#" title="Bolets" role="button">🍄</a>
            <form class="bolets-form">
                <input type="password" placeholder="Contrasenya" autocomplete="current-password">
                <button type="submit">OK</button>
            </form>`;
        L.DomEvent.disableClickPropagation(c);
        L.DomEvent.disableScrollPropagation(c);
        this._container = c;
        this._button = c.querySelector('a');
        this._form = c.querySelector('form');
        this._input = c.querySelector('input');
        this._button.addEventListener('click', e => { e.preventDefault(); this.toggle(); });
        this._form.addEventListener('submit', e => {
            e.preventDefault();
            if (this._input.value) this.unlock(this._input.value);
        });
        this._input.addEventListener('keydown', e => { if (e.key === 'Escape') this._askPassword(false); });
        this._layer = null;
        return c;
    },

    toggle: function() {
        if (this._layer) {
            if (this._map.hasLayer(this._layer)) this._map.removeLayer(this._layer);
            else this._layer.addTo(this._map);
            this._sync();
        } else if (boletsStored()) {
            this.unlock(boletsStored());
        } else {
            this._askPassword(!L.DomUtil.hasClass(this._container, 'asking'));
        }
    },

    _askPassword: function(show) {
        L.DomUtil[show ? 'addClass' : 'removeClass'](this._container, 'asking');
        if (show) {
            this._input.value = '';
            this._input.focus();
        }
    },

    unlock: async function(password, quiet = false) {
        let enc, spots;
        try {
            const res = await fetch(BOLETS_FILE, { cache: 'no-cache' });
            if (!res.ok) throw new Error(res.status);
            enc = await res.json();
        } catch (e) {
            showToast('No es poden carregar els bolets');   // offline or no file: keep the password
            return;
        }
        try {
            spots = await decryptBolets(enc, password);
        } catch (e) {
            boletsStore(null);   // wrong (or changed) password: forget it and ask again
            showToast('Contrasenya incorrecta');
            this._askPassword(true);
            return;
        }
        boletsStore(password);
        this._askPassword(false);
        if (this._layer) this._map.removeLayer(this._layer);
        this._layer = L.layerGroup(spots.map(s =>
            L.marker([Number(s.lat), Number(s.lon)], { icon: BOLETS_ICON })
                .bindTooltip(escapeHtml(boletLabel(s)) + (boletDates(s) ? ` · ${escapeHtml(boletDates(s))}` : '')
                    + (s.diversos_anys ? ' · diversos anys' : ''))
                .bindPopup(boletPopup(s))));
        this._layer.addTo(this._map);
        this._sync();
        if (!quiet) showToast(`${spots.length} ${spots.length === 1 ? 'lloc' : 'llocs'} de bolets`);
    },

    _sync: function() {
        const visible = this._map.hasLayer(this._layer);
        L.DomUtil[visible ? 'addClass' : 'removeClass'](this._button, 'active');
        savePref('boletsVisible', visible ? '1' : '0');   // shown again on the next visit
    },
});

let boletsControl = null;

function initBolets(map) {
    // #bolets (asks the password) or #bolets=<password>; the part after # is never sent to the server.
    const fromHash = () => {
        const m = location.hash.match(/[#&]bolets(?:=([^&]*))?/);
        if (!m) return;
        // Take it out of the address bar (and of what gets shared) right away.
        history.replaceState(null, '', location.pathname + location.search +
            location.hash.replace(/[#&]bolets(=[^&]*)?/, '').replace(/^&/, '#'));
        if (!boletsControl) boletsControl = new L.Control.Bolets().addTo(map);
        if (m[1]) boletsControl.unlock(decodeURIComponent(m[1]));
        else boletsControl.toggle();   // remembered password: show; otherwise: password box
    };
    // Typing #bolets after the address of an open page doesn't reload it.
    window.addEventListener('hashchange', fromHash);
    if (location.hash.match(/[#&]bolets/)) fromHash();
    else if (boletsStored()) {   // invisible for everyone else
        boletsControl = new L.Control.Bolets().addTo(map);
        if (loadPref('boletsVisible', '0') === '1') boletsControl.unlock(boletsStored(), true);
    }
}

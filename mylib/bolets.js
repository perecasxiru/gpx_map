// Private "bolets" layer. The spots are in bolets.enc, encrypted with a password
// (scripts/bolets_encrypt.mjs); they are decrypted here, in the browser, and the password
// never leaves the device.
//
// The 🍄 button is hidden until this device knows about the layer: open the map once with
// #bolets (asks the password) or #bolets=<password>. The password is then remembered on this
// device; a wrong or changed password is forgotten and asked again.

const BOLETS_FILE = 'bolets.enc';
const BOLETS_KEY = 'boletsPassword';
const BOLETS_ICON = L.divIcon({
    className: 'bolet-marker',
    html: '🍄',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -12],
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
        s.data ? `📅 ${escapeHtml(formatDate(s.data))}` : '',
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
        c.innerHTML = '<a href="#" title="Bolets" role="button">🍄</a>';
        L.DomEvent.disableClickPropagation(c);
        this._button = c.querySelector('a');
        this._button.addEventListener('click', e => { e.preventDefault(); this.toggle(); });
        this._layer = null;
        return c;
    },

    toggle: async function() {
        if (this._layer) {
            if (this._map.hasLayer(this._layer)) this._map.removeLayer(this._layer);
            else this._layer.addTo(this._map);
            this._sync();
            return;
        }
        await this.unlock();
    },

    unlock: async function(password) {
        password = password || boletsStored() || window.prompt('Contrasenya dels bolets:');
        if (!password) return;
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
            boletsStore(null);   // wrong (or changed) password: forget it
            showToast('Contrasenya incorrecta');
            return;
        }
        boletsStore(password);
        this._layer = L.layerGroup(spots.map(s =>
            L.marker([Number(s.lat), Number(s.lon)], { icon: BOLETS_ICON })
                .bindTooltip(escapeHtml(boletLabel(s)) + (s.data ? ` · ${escapeHtml(formatDate(s.data))}` : ''))
                .bindPopup(boletPopup(s))));
        this._layer.addTo(this._map);
        this._sync();
        showToast(`${spots.length} ${spots.length === 1 ? 'lloc' : 'llocs'} de bolets`);
    },

    _sync: function() {
        L.DomUtil[this._map.hasLayer(this._layer) ? 'addClass' : 'removeClass'](this._button, 'active');
    },
});

function initBolets(map) {
    // #bolets or #bolets=<password> (the part after # is never sent to the server)
    const m = location.hash.match(/[#&]bolets(?:=([^&]*))?/);
    if (!m && !boletsStored()) return;   // invisible for everyone else
    const control = new L.Control.Bolets().addTo(map);
    if (m) {
        // Take it out of the address bar (and of what gets shared) right away.
        history.replaceState(null, '', location.pathname + location.search +
            location.hash.replace(/[#&]bolets(=[^&]*)?/, '').replace(/^&/, '#'));
        control.unlock(m[1] ? decodeURIComponent(m[1]) : undefined);
    }
}

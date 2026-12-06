// Encrypt bolets.json (plain, git-ignored, never committed) into bolets.enc (committed).
//
//   node scripts/bolets_encrypt.mjs            asks the password (twice)
//   BOLETS_PASSWORD=... node scripts/...        non-interactive
//
// bolets.json: a list of spots, like the GCs:
//   [
//     {"lat": 41.70123, "lon": 2.16789, "data": "2026-10-12", "bolets": ["rovellons", "fredolics"]},
//     {"lat": 41.71, "lon": 2.17, "data": "2026-11-02", "bolets": "llenegues", "nom": "Font del Prat", "nota": "sota els pins"}
//   ]
// lat and lon are required; data is yyyy-mm-dd; bolets is one kind or a list; nom and nota are optional.
//
// Encryption: PBKDF2-SHA256 (600 000 iterations) -> AES-256-GCM, with the same Web Crypto
// API the browser uses to decrypt it (mylib/bolets.js). The repo is public: the strength
// of this layer is the strength of the password, so use a long passphrase.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'bolets.json');
const OUT = join(ROOT, 'bolets.enc');
const ITERATIONS = 600000;
const { subtle } = globalThis.crypto;

function ask(question) {
    // Hidden input: print the question, then swallow the echoed characters.
    return new Promise(resolve => {
        const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl._writeToOutput = s => { if (s.includes(question)) process.stdout.write(question); };
        rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    });
}

function validate(spots) {
    if (!Array.isArray(spots)) throw new Error('bolets.json must be a list [...]');
    spots.forEach((s, i) => {
        const lat = Number(s.lat), lon = Number(s.lon);
        if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || s.lat === '' || s.lon === '')
            throw new Error(`spot ${i + 1}: lat/lon missing or wrong`);
        if (s.data !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(s.data))
            throw new Error(`spot ${i + 1}: data must be yyyy-mm-dd, not "${s.data}"`);
    });
}

let spots;
try {
    spots = JSON.parse(readFileSync(SRC, 'utf8'));
    validate(spots);
} catch (e) {
    console.error(`bolets.json: ${e.message}`);
    process.exit(1);
}

let password = process.env.BOLETS_PASSWORD;
if (!password) {
    password = await ask('Password: ');
    if ((await ask('Repeat:   ')) !== password) {
        console.error('The passwords are different, nothing written.');
        process.exit(1);
    }
}
if (password.length < 12) console.warn('Warning: short password. The encrypted file is public; use a long passphrase.');

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const baseKey = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
const key = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(spots)));

const b64 = buf => Buffer.from(buf).toString('base64');
writeFileSync(OUT, JSON.stringify({ v: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) }) + '\n');
console.log(`bolets.enc written: ${spots.length} spot(s). Commit bolets.enc (never bolets.json).`);

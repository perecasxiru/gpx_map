// Encrypt bolets.json (plain, git-ignored, never committed) into bolets.enc (committed).
//
//   node scripts/bolets_encrypt.mjs                  uses .bolets_password, or asks the password (twice)
//   node scripts/bolets_encrypt.mjs --save-password  asks the password and saves it in .bolets_password
//   node scripts/bolets_encrypt.mjs --if-changed     only re-encrypt if bolets.json differs from bolets.enc
//                                                    (used by the git pre-commit hook, .githooks/pre-commit)
//   BOLETS_PASSWORD=... node scripts/...              password from the environment
//
// .bolets_password is git-ignored and only readable by you (chmod 600). It holds the password in
// plain text on this computer: anyone with access to your user account can read it.
//
// bolets.json: a list of spots, like the GCs:
//   [
//     {"lat": 41.70123, "lon": 2.16789, "data": "2026-10-12", "bolets": ["rovellons", "fredolics"]},
//     {"lat": 41.71, "lon": 2.17, "data": "2026-11-02", "bolets": "llenegues", "nom": "Font del Prat", "nota": "sota els pins"},
//     {"lat": 41.72, "lon": 2.18, "data": ["2020-10-10", "2021-10-10"], "bolets": ["rovellons"]},
//     {"lat": 41.73, "lon": 2.19, "bolets": ["rovellons"], "diversos_anys": true}
//   ]
// lat and lon are required; data is yyyy-mm-dd, or a list of them; bolets is one kind or a list;
// nom and nota are optional; diversos_anys: true for a spot that gives bolets several years when
// you don't have the dates (shown as "Diversos anys").
//
// Encryption: PBKDF2-SHA256 (600 000 iterations) -> AES-256-GCM, with the same Web Crypto
// API the browser uses to decrypt it (mylib/bolets.js). The repo is public: the strength
// of this layer is the strength of the password, so use a long passphrase.
import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'bolets.json');
const OUT = join(ROOT, 'bolets.enc');
const PASSWORD_FILE = join(ROOT, '.bolets_password');
const args = process.argv.slice(2);
const SAVE_PASSWORD = args.includes('--save-password');
const IF_CHANGED = args.includes('--if-changed');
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
        for (const d of [].concat(s.data ?? []))
            if (!/^\d{4}-\d{2}-\d{2}$/.test(d))
                throw new Error(`spot ${i + 1}: data must be yyyy-mm-dd (or a list of them), not "${d}"`);
        if (s.diversos_anys !== undefined && typeof s.diversos_anys !== 'boolean')
            throw new Error(`spot ${i + 1}: diversos_anys must be true or false`);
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
if (!password && !SAVE_PASSWORD && existsSync(PASSWORD_FILE)) {
    password = readFileSync(PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '');
}
if (!password) {
    if (!process.stdin.isTTY) {
        console.error('No password: create .bolets_password with `node scripts/bolets_encrypt.mjs --save-password`.');
        process.exit(1);
    }
    password = await ask('Password: ');
    if ((await ask('Repeat:   ')) !== password) {
        console.error('The passwords are different, nothing written.');
        process.exit(1);
    }
    if (SAVE_PASSWORD) {
        writeFileSync(PASSWORD_FILE, password + '\n', { mode: 0o600 });
        chmodSync(PASSWORD_FILE, 0o600);
        console.log('Password saved in .bolets_password (git-ignored, readable only by you).');
    }
}
if (password.length < 12) console.warn('Warning: short password. The encrypted file is public; use a long passphrase.');

const unb64 = s => Uint8Array.from(Buffer.from(s, 'base64'));

async function deriveKey(salt, iterations, usage) {
    const baseKey = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
        baseKey, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

if (IF_CHANGED && existsSync(OUT)) {
    // Each run uses a new random salt, so re-encrypting unchanged spots would still change
    // bolets.enc. Decrypt the current file and compare instead.
    try {
        const enc = JSON.parse(readFileSync(OUT, 'utf8'));
        const key = await deriveKey(unb64(enc.salt), enc.iterations, 'decrypt');
        const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(enc.iv) }, key, unb64(enc.data));
        if (new TextDecoder().decode(plain) === JSON.stringify(spots)) {
            console.log(`bolets.enc already up to date (${spots.length} spot(s)).`);
            process.exit(0);
        }
    } catch (e) {
        console.log('bolets.enc was made with another password: re-encrypting with the current one.');
    }
}

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const key = await deriveKey(salt, ITERATIONS, 'encrypt');
const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(spots)));

const b64 = buf => Buffer.from(buf).toString('base64');
writeFileSync(OUT, JSON.stringify({ v: 1, iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) }) + '\n');
console.log(`bolets.enc written: ${spots.length} spot(s). Commit bolets.enc (never bolets.json).`);

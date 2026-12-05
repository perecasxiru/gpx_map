"""Ask which peaks and old geocaches a newly uploaded track really reached (Termux).

Candidates: every 100 Cims / sostre / 3000 (peaks_ignore.json included) and every
old GC not found yet within CANDIDATE_RADIUS_M of the track. A checkbox dialog
(Termux:API) lists them, closest first:

- the ticked peaks are stored in the track's "peaks" in tracks_info.js, which
  replaces the automatic PEAK_RADIUS_M detection for that track (build_tracks.py);
  ticking nothing stores an empty list, so a peak the track only passed by is not marked;
- the ticked GCs get the track's date as "Found_by_me" in gc_olds_info.js.

No dialog (no termux-dialog), cancel, or no answer within DIALOG_TIMEOUT_S: nothing
is stored and the automatic detection applies, as before.
"""
import json
import os
import re
import shutil
import signal
import subprocess
from datetime import date

import build_tracks as bt

CANDIDATE_RADIUS_M = 150
DIALOG_TIMEOUT_S = 60
GC_FILE = os.path.join(bt.ROOT, "gc_olds_info.js")
KIND_LABELS = {"100cims": "100 Cims", "sostres": "Sostre", "3000s": "3000"}


def _gc_found(gc):
    return "/" in (gc.get("Found_by_me") or "")   # same rule as the map (templates_markers.js)


def candidates(lines):
    """[{"label", "peaks": [[kind, name]], "gc": code|None, "d": metres}], closest first."""
    peaks, _ = bt.load_peaks(include_ignored=True)
    by_name = {}
    # One entry per name: La Mola is both a 100 Cims and a sostre.
    for (kind, name), d in bt.near(lines, [(lat, lon, (kind, name)) for kind, name, lat, lon, _ in peaks],
                                   CANDIDATE_RADIUS_M):
        c = by_name.setdefault(name, {"peaks": [], "gc": None, "d": d})
        c["peaks"].append([kind, name])
        c["d"] = min(c["d"], d)
    out = []
    for name, c in by_name.items():
        kinds = " / ".join(KIND_LABELS.get(k, k) for k, _ in c["peaks"])
        out.append({**c, "label": f"▲ {name} ({kinds}) · {round(c['d'])} m"})

    gcs = [g for g in bt.load_js_array(GC_FILE, "json_gc_olds") if not _gc_found(g)]
    for g, d in bt.near(lines, [(float(g["Latitude"]), float(g["Longitude"]), g) for g in gcs],
                        CANDIDATE_RADIUS_M):
        out.append({"label": f"◆ {g['Code']} {g['Waypoint_Name']} · {round(d)} m",
                    "peaks": [], "gc": g["Code"], "d": d})
    out.sort(key=lambda c: c["d"])
    return out


def ask(title, labels):
    """Indexes ticked in a Termux checkbox dialog, or None (no dialog, cancelled or timed out)."""
    if not shutil.which("termux-dialog"):
        return None
    # termux-dialog takes the options comma-separated
    values = ",".join(label.replace(",", " ") for label in labels)
    # Own process group: on timeout kill termux-dialog and the helper it starts.
    p = subprocess.Popen(["termux-dialog", "checkbox", "-t", title, "-v", values],
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                         start_new_session=True)
    try:
        out, _ = p.communicate(timeout=DIALOG_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        p.communicate()
        return None
    try:
        result = json.loads(out or "{}")
    except ValueError:
        return None
    # -1 = OK, -2 = cancel. An unexpected reply falls back to the automatic detection
    # rather than being read as "nothing reached".
    if result.get("code") != -1 or not isinstance(result.get("values"), list):
        return None
    return [v["index"] for v in result["values"] if isinstance(v.get("index"), int)]


def mark_gcs_found(codes, when):
    """Set "Found_by_me" for these codes in gc_olds_info.js, leaving the rest of the file as is."""
    with open(GC_FILE, encoding="utf-8") as f:
        text = f.read()
    for code in codes:
        # Within the same {...} object only, and only if not found yet.
        pattern = re.compile(r'("Code":\s*"%s"[^}]*?"Found_by_me":\s*)""' % re.escape(code))
        text, n = pattern.subn(lambda m: m.group(1) + json.dumps(when), text, count=1)
        print(f"  ◆ {code} found on {when}" if n else f"! {code} not updated in gc_olds_info.js")
    with open(GC_FILE, "w", encoding="utf-8") as f:
        f.write(text)


def confirm_track(track):
    """Ask about one tracks_info.js entry; sets track["peaks"] and updates gc_olds_info.js if answered."""
    name, first_time, lines, _ = bt.parse_gpx(os.path.join(bt.ROOT, track["file"]))
    cands = candidates(lines)
    if not cands:
        return   # nothing within reach: the automatic detection finds nothing either
    title = f"Assolits: {name or os.path.basename(track['file'])}"
    ticked = ask(title, [c["label"] for c in cands])
    if ticked is None:
        print(f"  no answer for {track['file']}: automatic peak detection")
        return
    chosen = [cands[i] for i in ticked if 0 <= i < len(cands)]
    track["peaks"] = [p for c in chosen for p in c["peaks"]]
    print(f"  ▲ peaks: {', '.join(p[1] for p in track['peaks']) or 'none'}")
    codes = [c["gc"] for c in chosen if c["gc"]]
    if codes:
        when = date.fromisoformat(first_time[:10]) if first_time else date.today()
        mark_gcs_found(codes, when.strftime("%d/%m/%Y"))

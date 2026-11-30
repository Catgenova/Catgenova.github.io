"""Build the AH Vault import list from ahsummoners' hero data.

One entry per hero in the game's HEROES table: name, element, stars (rarity),
sect, and the animation sheets mapped onto the vault's slots by file name
(the files follow the vault's naming: <hero>idle1.png, <hero>skill3.png ...).
Frame counts come from the game data; "auto" ones are worked out here from
transparent gaps and square cells. Portraits are left out on purpose.
"""
import json, os, re, subprocess, sys, urllib.parse
from PIL import Image

R = (os.environ.get('AHS_REPO') or '/home/user/ahsummoners').rstrip('/') + '/'
H = json.load(open(sys.argv[1]))
sha = subprocess.run(['git', '-C', R, 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()
SLOTS = ["idle", "idle1", "idle2", "skill1", "skill2", "skill3", "death"]


def slot_of(path):
    b = re.sub(r'\s*\(\d+\)(?=\.png$)', '', os.path.basename(path).lower())  # "Orridle (1).png" is a copy, not idle1
    b = re.sub(r'[\s()]+', '', b)
    b = re.sub(r'\.png$', '', b)
    b = re.sub(r'\d$', '', b) if re.search(r'idle\d\d$', b) else b  # "Orridle(1)" -> handled below
    if b.endswith('death'): return ['death']
    if re.search(r'skill1(and|n)2$', b) or b.endswith('skill12'): return ['skill1', 'skill2']
    if b.endswith('skill23'): return ['skill2']
    m = re.search(r'skill([123])$', b)
    if m: return ['skill' + m.group(1)]
    m = re.search(r'i(?:dle|lde)(?:png)?([0-9]?)$', b)
    if m:
        n = m.group(1)
        if n == '': return ['idle']
        if n in ('1', '2'): return ['idle' + n]
        return []  # idle3, idle4: no vault slot
    return []  # ready, buff, jumpslash ...


def empty_cols(im):
    a = im.getchannel('A')
    w, h = im.size
    px = a.load()
    return [all(px[x, y] <= 8 for y in range(0, h, 2)) for x in range(w)]


def guess(im):
    w, h = im.size
    e = empty_cols(im)
    def fits(n):
        for i in range(1, n):
            x = round(i * w / n)
            if not (e[min(w - 1, x)] or e[max(0, x - 1)]): return False
        return True
    sq = round(w / h)
    if sq > 1 and fits(sq): return sq
    runs, inrun = 0, False
    for v in e:
        if not v and not inrun: runs += 1
        inrun = not v
    valid = [n for n in range(1, min(128, w) + 1) if fits(n)]
    return sorted(valid, key=lambda n: (abs(n - runs), n))[0] if valid else 1


out, notes = [], []
for h in H:
    # No bosses (not yet): skip anything flagged as a boss or enemy, or drawn from assets/bosses/.
    if h.get('isBoss') or h.get('enemyOnly') or any('/bosses/' in s.get('src', '') for s in h['strips'].values()):
        notes.append(f"{h['name']}: boss/enemy, left out"); continue
    files = {}
    for key, s in h['strips'].items():
        p = urllib.parse.unquote(s['src'])
        if p not in files: files[p] = {'keys': [], 'frames': s.get('frames'), 'fps': s.get('fps'), 'loop': s.get('loop')}
        files[p]['keys'].append(key)
    slots = {}
    for p, f in files.items():
        if not os.path.exists(R + p):
            notes.append(f"{h['name']}: missing file {p}"); continue
        targets = slot_of(p)
        if not targets:
            notes.append(f"{h['name']}: no vault slot for {os.path.basename(p)} ({'/'.join(f['keys'])})"); continue
        for i, t in enumerate(targets):
            if t in slots:
                if i == 0: notes.append(f"{h['name']}: {t} has two files, kept {os.path.basename(slots[t]['path'])}, skipped {os.path.basename(p)}")
                continue
            im = Image.open(R + p).convert('RGBA')
            w, hh = im.size
            frames = f['frames'] if isinstance(f['frames'], int) and f['frames'] > 0 else None
            g = guess(im)
            if frames is None:
                frames = g
                notes.append(f"{h['name']}: {t} frame count auto -> {frames} ({w}x{hh})")
            elif frames != g and abs(w / frames - hh) > hh * 0.25:
                notes.append(f"{h['name']}: {t} game says {frames} frames, image {w}x{hh} looks like {g}; using {frames}")
            loop = f['loop'] if isinstance(f['loop'], bool) else t.startswith('idle')
            slots[t] = {'slot': t, 'path': p, 'frames': frames, 'fps': f['fps'] or 8, 'loop': loop, 'w': w, 'h': hh}
    if 'idle' not in slots:
        notes.append(f"{h['name']}: no idle sheet")
    out.append({'gameId': h['id'], 'name': h['name'], 'title': h.get('title', ''), 'element': h['element'],
                'stars': h['rarity'], 'sect': h['sect'],
                'files': [slots[s] for s in SLOTS if s in slots]})

out.sort(key=lambda x: (x['sect'] or 'zz', -(x['stars'] or 0), x['name']))
json.dump({'source': 'https://github.com/Catgenova/ahsummoners', 'commit': sha, 'heroes': out},
          open(sys.argv[2], 'w'), indent=1)
total = sum(len(x['files']) for x in out)
print(f"{len(out)} heroes, {total} sheets, commit {sha[:10]}")
from collections import Counter
print(Counter(f['slot'] for x in out for f in x['files']))
print(len(notes), "notes:")
print('\n'.join(notes))

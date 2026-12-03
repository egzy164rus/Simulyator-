#!/usr/bin/env python3
"""Отрисовать карту города (граф из graph.js) в PNG для визуальной проверки.
Использование: node tools/dump_map.mjs > map.json; python3 tools/render_map.py map.json out.png [xmin zmin xmax zmax] [size]
"""
import json, sys
from PIL import Image, ImageDraw

src = json.load(open(sys.argv[1]) if sys.argv[1].endswith(".json") else sys.stdin)
out = sys.argv[1] if sys.argv[1].endswith(".png") else sys.argv[2]
args = [a for a in sys.argv[1:] if not a.endswith(".json")]
if len(args) >= 5:
    xmin, zmin, xmax, zmax = map(float, args[1:5])
else:
    b = src['bounds']
    xmin, zmin, xmax, zmax = b['x0'], b['z0'], b['x1'], b['z1']
size = int(args[5]) if len(args) >= 6 else 1800
scale = size / max(xmax - xmin, zmax - zmin)
W = int((xmax - xmin) * scale); H = int((zmax - zmin) * scale)
T = lambda p: ((p[0] - xmin) * scale, (p[1] - zmin) * scale)

img = Image.new('RGB', (W, H), (58, 84, 52))
d = ImageDraw.Draw(img, 'RGBA')

def poly(pts, fill, outline=None, width=1):
    d.polygon([T(p) for p in pts], fill=fill, outline=outline, width=width)

def line(pts, fill, width=1):
    d.line([T(p) for p in pts], fill=fill, width=width, joint='curve')

# река
if src.get('river'):
    d.polygon([T(p) for p in src['river']], fill=(70, 110, 150))

# кварталы
for z in src.get('zones', []):
    poly(z['poly'], {'park': (48, 100, 48), 'private': (96, 104, 70)}.get(z['kind'], (70, 96, 62)))

# земля под дорогами (тротуары + проезжая часть)
for e in src['edges']:
    if e['kind'] == 'road':
        line(e['path'], (176, 172, 164), width=max(1, round(e['hw'] * 2 * scale + 2 * e['sw'] * scale)))
for n in src['nodes']:
    if n['kind'] == 'cross':
        poly(n['poly'], (176, 172, 164))

# проезжая часть
for e in src['edges']:
    if e['kind'] == 'road':
        line(e['path'], (52, 54, 58), width=max(1, round(e['hw'] * 2 * scale)))
    else:
        line(e['path'], (60, 62, 66), width=max(1, round(e['hw'] * scale)))
for n in src['nodes']:
    if n['kind'] == 'cross':
        poly(n['poly'], (52, 54, 58))

# разметка: осевая и полосы
for e in src['edges']:
    if e['kind'] != 'road':
        continue
    if e.get('median', 0) > 0.2:
        line(e['path'], (60, 110, 60), width=max(1, round(e['median'] * scale)))
    else:
        line(e['path'], (225, 225, 225), width=1)
    for off in e.get('laneLines', []):
        line(off, (200, 200, 200), width=1)

# полосы: прямые (синие) и обратные (красные) — правостороннее движение
for l in src.get('lanes', []):
    line(l['pts'], (80, 150, 255, 150) if l['dir'] == 'fwd' else (255, 90, 90, 150), width=1)

# тротуарные углы
for c in src.get('corners', []):
    poly(c['piece'], (200, 196, 188, 255))

# коннекторы (проверка поворотов)
for c in src.get('connectors', []):
    line(c['pts'], {'straight': (120, 200, 255, 90), 'right': (120, 255, 140, 110), 'left': (255, 170, 90, 110), 'loop': (255, 255, 255, 160)}[c['kind']], width=1)

# контактная сеть: опоры, кронштейны, тросы, провода
for pl in src.get('poles', []):
    for arm in pl['arms']:
        d.line([T(pl['p']), T(arm)], fill=(255, 235, 120, 255), width=1)
    x, y = T(pl['p']); r = 1
    d.ellipse([x - r, y - r, x + r, y + r], fill=(250, 250, 250))
for rp in src.get('ropes', []):
    d.line([T(rp['a']), T(rp['b'])], fill=(255, 235, 120, 255), width=1)
for w in src.get('wires', []):
    line(w['pts'], (255, 60, 200, 255), width=1)

# остановки
for st in src.get('stops', []):
    x, y = T(st['p']); r = 3 if st['kind'] == 'terminal' else 2
    d.rectangle([x - r, y - r, x + r, y + r], fill=(255, 255, 255), outline=(0, 90, 200))

# маршруты (каждый со своим сдвигом, чтобы общие участки были видны)
for R in src.get('routes', []):
    col = tuple(int(R['color'][i:i + 2], 16) for i in (1, 3, 5)) + (255,)
    k = (R['n'] - 7.5) * 0.9
    line([(p[0] + k, p[1] + k) for p in R['pts']], col, width=2)

# остановки / POI
for p in src.get('pois', []):
    x, y = T(p['p']); r = 4
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 215, 0), outline=(0, 0, 0))

img.save(out)
print(out, W, H, 'scale', round(scale, 4))

#!/usr/bin/env python3
"""План района: проезжая часть, тротуары, пятна зданий, маршрут, остановки.
node tools/dump_area.mjs 0 128 220 > /tmp/area.json
python3 tools/render_area.py /tmp/area.json /tmp/area.png
"""
import json, sys, math
from PIL import Image, ImageDraw

data = json.load(open(sys.argv[1], encoding='utf-8'))
out = sys.argv[2]
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 3.2  # px на метр

cx, cz = data['center']
rad = data['radius']
size = int(rad * 2 * scale)
img = Image.new('RGB', (size, size), (32, 44, 32))
d = ImageDraw.Draw(img, 'RGBA')


def T(p):
    return ((p[0] - cx) * scale + size / 2, (p[1] - cz) * scale + size / 2)


def band(pts, width_m, fill):
    d.line([T(p) for p in pts], fill=fill, width=max(1, int(width_m * scale)), joint='curve')
    r = width_m * scale / 2
    for p in (pts[0], pts[-1]):
        x, y = T(p)
        d.ellipse([x - r, y - r, x + r, y + r], fill=fill)


# лужайка/грунт
# тротуары (вся полоса дороги: hw + sw с каждой стороны)
for e in data['edges']:
    band(e['path'], 2 * (e['hw'] + e['sw']), (150, 148, 138, 255))
# проезжая часть
for e in data['edges']:
    band(e['path'], 2 * e['hw'], (58, 60, 62, 255))
    band(e['path'], 2 * e['hw'], (58, 60, 62, 255))
# осевая
for e in data['edges']:
    if e['hw'] > 4:
        band(e['path'], 0.3, (210, 210, 190, 160))

# маршрут троллейбуса
route = data['route'] if isinstance(data['route'], list) else []
if route:
    band(route, 1.2, (230, 60, 60, 190))

# здания
for b in data['buildings']:
    C, ex, uz, W, D = b['C'], b['ex'], b['uz'], b['W'], b['D']
    pts = []
    for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        pts.append(T([C[0] + ex[0] * sx * W / 2 + uz[0] * sz * D / 2,
                      C[1] + ex[1] * sx * W / 2 + uz[1] * sz * D / 2]))
    fill = (196, 206, 216, 255) if not b['infill'] else (188, 150, 96, 255)
    d.polygon(pts, fill=fill, outline=(24, 28, 34, 255))
    # фасад (сторона, обращённая к улице) — жирная линия по +uz
    fx = C[0] + uz[0] * D / 2, C[1] + uz[1] * D / 2
    hx, hz = ex[0] * W / 2, ex[1] * W / 2
    d.line([T([fx[0] - hx, fx[1] - hz]), T([fx[0] + hx, fx[1] + hz])], fill=(20, 90, 200, 255), width=2)

# остановки
for st in data.get('stops', []):
    x, y = T(st['p'])
    d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(255, 210, 60, 255), outline=(20, 20, 20, 255))

# троллейбус
x, y = T(data['center'])
yaw = math.radians(data['busYawDeg'])
for dx, dz in ((-1.28, -6), (1.28, -6), (1.28, 6), (-1.28, 6)):
    pass
px = [-1.28, 1.28, 1.28, -1.28]
pz = [-6, -6, 6, 6]
pts = []
for a, b in zip(px, pz):
    pxw = x + (a * -math.sin(yaw) + b * math.cos(yaw)) * scale
    pzw = y + (a * math.cos(yaw) + b * math.sin(yaw)) * scale
    pts.append((pxw, pzw))
d.polygon(pts, fill=(40, 90, 190, 255), outline=(255, 255, 255, 255))

# масштабная линейка
bar = 20 * scale
d.rectangle([20, size - 30, 20 + bar, size - 24], fill=(240, 240, 240, 255))
d.text((20, size - 22), '20 м', fill=(240, 240, 240, 255))
img.save(out)
print('ok', out, f'{size}x{size}', 'scale', scale)

"""앱 아이콘과 스플래시 그림 생성. 실행: python3 scripts/make-icons.py (numpy, Pillow 필요)

디자인: 앱 배경과 같은 대리석을 깎아 세운 연필 덤벨. 높이 지도를 만들고 빛과 그림자를 계산한다.
스플래시(index.html)에는 돌판, 연필, 원판 네 개를 나눠 넣어 원판이 연필에 꽂힌다. 다 겹치면 아이콘과 같은 그림이다.
이어서 scripts/make-splash.mjs를 실행해 아이폰 시작 이미지도 다시 만든다.
"""
import base64
import io
import re
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / 'public'
N = 1024
LEAD = np.array((70, 34, 20)) / 255
# 가로로 놓인 0~100 좌표의 원판: x, y, 너비, 높이, 모서리
PLATES = [(30, 29, 8, 42, 3), (23.5, 35, 5, 30, 2.2), (60, 29, 8, 42, 3), (69.5, 35, 5, 30, 2.2)]


def blur(a, s):
    p = int(s * 3) + 2
    k = np.exp(-0.5 * (np.arange(-p, p + 1) / s) ** 2)
    k /= k.sum()
    b = np.pad(a, p, mode='reflect')
    for axis in (0, 1):
        b = np.apply_along_axis(lambda m: np.convolve(m, k, 'same'), axis, b)
    return b[p:-p, p:-p]


def marble():
    a = np.asarray(Image.open(PUB / 'textures/stone-bg-light.webp').convert('RGB')).astype(float) / 255
    a = np.tile(a, (3, 3, 1))[120:120 + N, 40:40 + N]
    return np.clip(np.array((225, 218, 208)) / 255 * (1 + 1.25 * (a / a.mean((0, 1)) - 1)), 0, 1)


def round_rect(u, v, x, y, w, h, r):
    qx, qy = abs(u - x - w / 2) - w / 2 + r, abs(v - y - h / 2) - h / 2 + r
    return np.minimum(np.maximum(qx, qy), 0) + np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) - r


def shape(scale, plates, pencil):
    """연필과 고른 원판의 높이와 윤곽까지의 거리(안쪽이 음수), 연필심 영역"""
    yy, xx = np.mgrid[0:N, 0:N]
    px, py = (xx + 0.5) * 100 / N - 50, (yy + 0.5) * 100 / N - 50
    c = np.sqrt(0.5)
    u, v = (px - py) * c / scale + 48.5, (px + py) * c / scale + 50
    q = v - 50
    tube = lambda r: np.sqrt(np.clip(1 - (q / r) ** 2, 0, 1))
    tip = np.maximum((abs(q) * 15 - (u - 9) * 6) / np.hypot(6, 15), u - 25) * scale
    bar, band, end = (round_rect(u, v, *r) * scale for r in (
        (23, 44, 52, 12, 1.5), (74, 44, 5, 12, 0.3), (79, 43.6, 9.5, 12.8, 3)))
    h = np.zeros((N, N))
    for d in (bar, band):
        h = np.maximum(h, np.where(d < 0, tube(6.2) * 3.6, 0))
    h = np.maximum(h, np.where(end < 0, tube(6.6) * 3.84, 0) * np.clip(-end / 1.2, 0, 1) ** 0.4)
    h = np.maximum(h, np.where(tip < 0, tube(np.clip((u - 9) * 0.4, 0.01, 6)) * 3.6, 0))
    dist = [bar, band, end, tip] if pencil else []
    if not pencil:
        h[:] = 0
    for x, y, w, ht, r in plates:
        d = round_rect(u, v, x, y, w, ht, r) * scale
        t = np.clip(-d / 3.2, 0, 1)
        h = np.maximum(h, np.where(d < 0, (tube(ht / 2 + 1.2) * ht * 0.11 + 1.3) * 1.25 * np.sqrt(1 - (1 - t) ** 2), 0))
        dist.append(d)
    return h * scale, np.min(dist, 0), np.clip(0.5 - tip * 4.2, 0, 1) * (u < 14.2)


def light(h, albedo, grain):
    ray = np.array((-0.42, -0.74, 0.80))
    ray /= np.linalg.norm(ray)
    unit = N / 100
    h = blur(h, 2.2)
    gy, gx = np.gradient((h + grain * 0.22) * unit)
    facing = np.clip((-gx * ray[0] - gy * ray[1] + ray[2]) / np.sqrt(1 + gx * gx + gy * gy), 0, None) / ray[2]
    flat = np.hypot(ray[0], ray[1])
    shadow = np.zeros_like(h)
    for k in range(3, 120, 3):  # 빛 쪽으로 거슬러 올라가며 가리는 높이를 찾는다
        dx, dy = round(ray[0] / flat * k), round(ray[1] / flat * k)
        blocker = np.roll(h, (-dy, -dx), (0, 1))
        shadow = np.maximum(shadow, np.clip((blocker - h - k * ray[2] / flat / unit) / (0.3 + k * 0.02), 0, 1))
    dim = np.clip(blur(h, 30) - h, 0, None) * 0.07 + np.clip(blur(h, 10) - h, 0, None) * 0.12
    lum = (0.40 + 0.60 * np.clip(facing, 0, 1.32)) * (1 - 0.42 * blur(shadow, 7)) * np.exp(-dim)
    fall = 1.03 - 0.08 * np.linspace(0, 1, N)[:, None, None]
    # 어두운 곳일수록 따뜻한 색으로
    return np.clip(albedo * np.power(np.clip(lum, 0.02, 2)[..., None], np.array((0.88, 1.0, 1.15))) * fall, 0, 1)


def render(scale, plates=PLATES, pencil=True):
    """(그림, 연필과 원판 안쪽 정도)"""
    stone = marble()
    gray = stone.mean(2)
    grain = gray - blur(gray, 10)
    if not plates and not pencil:
        return light(np.zeros((N, N)), stone, grain), None
    h, dist, lead = shape(scale, plates, pencil)
    lead = lead * pencil
    inside = np.clip(0.5 - dist * 4.2, 0, 1)
    albedo = stone * (1 + 0.02 * inside[..., None])
    albedo = np.clip(albedo * (1 - lead[..., None]) + LEAD * lead[..., None], 0, 1)
    return light(h, albedo, grain), inside


def image(a, size):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype('uint8')).resize((size, size), Image.LANCZOS)


def data_uri(im, quality):
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=quality, alpha_quality=90, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()


# 스플래시 겹: 물체 안쪽은 그대로, 바깥은 아래 그림을 어둡게 하는 그림자만 남긴다
TINT = np.array((0.16, 0.11, 0.07))


def layer(after, before, inside, face):
    shade = np.clip(((before - after) / np.maximum(before - TINT, 0.05)).mean(2), 0, 1)
    alpha = np.maximum(inside, np.where(shade > 0.012, shade, 0))
    return np.dstack([np.where(inside[..., None] > 0.5, face, TINT), alpha])


def build(scale):
    """(완성 그림, 겹 목록). 원판은 하나씩 따로 깎아야 떨어져 있을 때도 반듯하다"""
    bare, _ = render(scale, [], pencil=False)
    rod, rod_in = render(scale, [])
    parts = [layer(rod, bare, rod_in, rod)]
    for plate in PLATES:
        face, mask = render(scale, [plate], pencil=False)
        parts.append(layer(render(scale, [plate])[0], rod, mask, face))
    full = bare
    for part in parts:
        full = full * (1 - part[..., 3:]) + part[..., :3] * part[..., 3:]
    return full, [bare, *parts]


full, layers = build(1.1)
for name, size in (('icon-512', 512), ('icon-192', 192), ('apple-touch-icon', 180)):
    image(full, size).save(PUB / f'{name}.png', optimize=True)
image(build(0.88)[0], 512).save(PUB / 'icon-maskable-512.png', optimize=True)  # 안드로이드가 둥글게 깎아도 남는 크기

page = ROOT / 'index.html'
html = page.read_text()
tags = ('splash-tile', 'splash-pencil', 'splash-left-big', 'splash-left-small', 'splash-right-big', 'splash-right-small')
for tag, art in zip(tags, layers):
    uri = data_uri(image(art, 600 if tag == 'splash-tile' else 336), 50 if tag == 'splash-tile' else 80)  # 돌판은 크게 시작한다
    html, count = re.subn(rf'(<img id="{tag}"[^>]* src=")[^"]*"', lambda m: m.group(1) + uri + '"', html)
    assert count == 1, tag
page.write_text(html)
print('icons written')

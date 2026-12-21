#!/usr/bin/env python3
"""Draw the Ledger app icons (PNG) with the standard library only.

Run from anywhere:  python3 codebase/ledger/cicd/make-icons.py
Writes app/icons/{icon-192,icon-512,icon-maskable-512,apple-touch-icon}.png.
The glyph is the `logo` icon from _shared/icons.js on a 24-unit grid.
"""
import math
import struct
import zlib
from pathlib import Path

EMBER = (0xDC, 0x5B, 0x3B)
WHITE = (255, 255, 255)
STROKE = 1.75


def arc(cx, cy, r, start, end, steps=8):
    return [(cx + r * math.cos(math.radians(start + (end - start) * i / steps)),
             cy + r * math.sin(math.radians(start + (end - start) * i / steps))) for i in range(steps + 1)]


def glyph_segments():
    cover = [(6, 4), (17, 4)] + arc(17, 6, 2, -90, 0) + [(19, 20), (8, 20)] + arc(8, 18, 2, 90, 180) + [(6, 4)]
    fold = arc(8, 17, 2, 180, 270) + [(19, 15)]
    lines = [cover, fold, [(10, 8), (15, 8)], [(10, 11.5), (13, 11.5)]]
    return [(a, b) for line in lines for a, b in zip(line, line[1:])]


def distance(px, py, a, b):
    (ax, ay), (bx, by) = a, b
    dx, dy = bx - ax, by - ay
    length = dx * dx + dy * dy
    t = 0 if length == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / length))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def render(size, glyph_share, radius_share):
    """glyph_share: part of the icon the 24-unit grid fills. radius_share: corner radius / size."""
    segments = glyph_segments()
    scale = size * glyph_share / 24
    offset = (size - 24 * scale) / 2
    radius = size * radius_share
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            cx, cy = x + 0.5, y + 0.5
            # Rounded-square coverage (1 inside, 0 outside, soft edge).
            qx, qy = abs(cx - size / 2) - (size / 2 - radius), abs(cy - size / 2) - (size / 2 - radius)
            outside = math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - radius
            alpha = max(0.0, min(1.0, 0.5 - outside))
            gx, gy = (cx - offset) / scale, (cy - offset) / scale
            ink = 0.0
            if -1 < gx < 25 and -1 < gy < 25:
                nearest = min(distance(gx, gy, a, b) for a, b in segments)
                ink = max(0.0, min(1.0, 0.5 - (nearest - STROKE / 2) * scale))
            row += bytes(round(EMBER[i] + (WHITE[i] - EMBER[i]) * ink) for i in range(3)) + bytes([round(alpha * 255)])
        rows.append(bytes(row))
    return rows


def write_png(path, size, rows):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b'')
    path.write_bytes(png)
    print(f'make-icons: wrote={path.name} size={size}')


def main():
    out = Path(__file__).resolve().parent.parent / 'app' / 'icons'
    out.mkdir(parents=True, exist_ok=True)
    # "any" icons: rounded square. Maskable and Apple: full bleed, glyph inside the safe zone.
    write_png(out / 'icon-192.png', 192, render(192, 0.56, 0.22))
    write_png(out / 'icon-512.png', 512, render(512, 0.56, 0.22))
    write_png(out / 'icon-maskable-512.png', 512, render(512, 0.46, 0))
    write_png(out / 'apple-touch-icon.png', 180, render(180, 0.56, 0))


if __name__ == '__main__':
    main()

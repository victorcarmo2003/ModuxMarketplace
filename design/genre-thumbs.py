"""Gera as thumbs 1:1 dos gêneros da home (public/genres/*.webp) a partir de design/genres-src.

    py design/genre-thumbs.py

- rpg/fps/tycoon: recorte quadrado enquadrando o assunto principal.
- simulator: tira o fundo branco do logo (flood fill a partir das bordas) e põe sobre um
  arco-íris radial.
"""
import colorsys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
SRC = ROOT / 'genres-src'
OUT = ROOT.parent / 'public' / 'genres'
SIZE = 512


def square(im, x0=None, y0=0):
    w, h = im.size
    s = min(w, h)
    if x0 is None:
        x0 = (w - s) // 2
    return im.crop((x0, y0, x0 + s, y0 + s))


def rainbow_radial(size, inner=0.10, cycles=1.0, sat=0.78, val=0.98):
    """Anéis de cor do centro para fora (matiz varia com a distância ao centro)."""
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    c = (size - 1) / 2
    d = np.sqrt((x - c) ** 2 + (y - c) ** 2) / (c * 1.42)  # 0 no centro, ~1 no canto
    hue = ((d - inner).clip(0, None) * cycles) % 1.0
    rgb = np.zeros((size, size, 3), np.float32)
    flat = hue.ravel()
    lut = np.array([colorsys.hsv_to_rgb(hh / 360.0, sat, val) for hh in range(360)], np.float32)
    rgb = lut[(flat * 359).astype(int)].reshape(size, size, 3)
    # Centro um pouco mais claro para o logo destacar.
    glow = np.exp(-(d / 0.45) ** 2)[..., None]
    rgb = rgb * (1 - 0.35 * glow) + 0.35 * glow
    return Image.fromarray((rgb.clip(0, 1) * 255).astype(np.uint8), 'RGB')


def cutout_white(im, thresh=38):
    """Alfa: transparente onde o branco do fundo se liga às bordas da imagem."""
    rgb = im.convert('RGB')
    marked = rgb.copy()
    w, h = marked.size
    key = (255, 0, 255)
    for seed in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1), (0, h // 2), (w - 1, h // 2)]:
        if sum(marked.getpixel(seed)) > 690:
            ImageDraw.floodfill(marked, seed, key, thresh=thresh)
    m = np.array(marked)
    bg = (m[..., 0] == 255) & (m[..., 1] == 0) & (m[..., 2] == 255)
    alpha = Image.fromarray(np.where(bg, 0, 255).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(1.2))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    return out


def simulator():
    logo = cutout_white(Image.open(SRC / 'simulator.jpg'))
    logo = logo.crop(logo.getbbox())
    canvas_size = 1024
    bg = rainbow_radial(canvas_size).convert('RGBA')
    target = int(canvas_size * 0.86)
    scale = target / max(logo.size)
    logo = logo.resize((int(logo.width * scale), int(logo.height * scale)), Image.LANCZOS)
    # Sombra suave atrás do logo.
    shadow = Image.new('RGBA', logo.size, (0, 0, 0, 0))
    shadow.putalpha(logo.getchannel('A').point(lambda a: int(a * 0.45)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    pos = ((canvas_size - logo.width) // 2, (canvas_size - logo.height) // 2)
    bg.alpha_composite(shadow, (pos[0], pos[1] + 14))
    bg.alpha_composite(logo, pos)
    return bg.convert('RGB')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    jobs = {
        'rpg': square(Image.open(SRC / 'rpg.jpg').convert('RGB'), x0=60),
        'fps': square(Image.open(SRC / 'fps.webp').convert('RGB'), x0=170),
        'tycoon': square(Image.open(SRC / 'tycoon.avif').convert('RGB')),
        'simulator': simulator(),
    }
    for name, im in jobs.items():
        im.resize((SIZE, SIZE), Image.LANCZOS).save(OUT / f'{name}.webp', 'WEBP', quality=86, method=6)
        print(name, 'ok')


if __name__ == '__main__':
    main()

import io
import json
import math
import os
import random
from functools import lru_cache
import re
from http.server import HTTPServer, BaseHTTPRequestHandler

from PIL import Image, ImageColor, ImageDraw, ImageFont
import crayon_lib as C
import penwash_lib as P

C.set_size(800, 600)
P.set_size(800, 600)


@lru_cache(maxsize=12)
def handwriting_font(size):
    return ImageFont.truetype(os.environ.get(
        "PENCIL_FONT", "/usr/share/fonts/truetype/arphic/ukai.ttc"), size)


def handwriting(canvas, coords, rgb, crayon):
    x, y, size, text = coords
    if (any(type(v) is not int for v in (x, y, size)) or
            not 0 <= x < 800 or not 0 <= y < 600 or not 12 <= size <= 96 or
            not isinstance(text, str) or not 1 <= len(text) <= 40 or
            not text.strip() or not text.isprintable()):
        raise ValueError
    font = handwriting_font(size)
    rng = random.Random(text)
    for char in text:
        if x >= 800:
            break
        side = size * 2
        mask = Image.new("L", (side, side))
        ImageDraw.Draw(mask).text((size, size), char, 235, font=font, anchor="mm",
                                  stroke_width=int(crayon and size >= 28))
        mask = mask.rotate(rng.uniform(-6, 6), resample=Image.Resampling.BICUBIC)
        if crayon:
            grain = Image.effect_noise(mask.size, 45).point(lambda a: min(255, a + 72))
            mask.paste(0, mask=Image.eval(grain, lambda a: 255 - a))
        glyph = Image.new("RGBA", mask.size, rgb)
        glyph.putalpha(mask)
        canvas.alpha_composite(glyph, (x - size // 2, y - size // 2 + round(rng.uniform(-.06, .06) * size)))
        x += max(size // 2, round(font.getlength(char))) + 1


def render(data):
    style, ops = data["style"], data["ops"]
    if style not in ("crayon", "penwash") or not isinstance(ops, list) or not 1 <= len(ops) <= 300:
        raise ValueError
    crayon = style == "crayon"
    canvas = Image.new("RGBA", (800, 600)) if data.get("transparent") else P.paper()
    budget = 300000
    for op in ops:
        kind, color, *coords = op
        if kind not in ("oval", "line", "fill", "text") or not re.fullmatch("#[0-9a-fA-F]{6}", color):
            raise ValueError
        rgb = ImageColor.getrgb(color)
        if kind == "text":
            handwriting(canvas, coords, rgb, crayon)
            continue
        if any(type(x) not in (float, int) or not 0 <= x <= 800 for x in coords):
            raise ValueError
        if kind == "oval":
            x, y, rx, ry = coords
            if not (1 <= rx <= 400 and 1 <= ry <= 300 and y <= 600):
                raise ValueError
            pts = P.ellipse_pts(x, y, rx, ry, n=36, rough=.025)
        else:
            if kind == "line":
                w = min(16, max(1, coords.pop(0)))
            if len(coords) % 2 or not (4 if kind == "line" else 6) <= len(coords) <= 64:
                raise ValueError
            pts = list(zip(coords[::2], coords[1::2]))
            if any(y > 600 for x,y in pts):
                raise ValueError
        budget -= sum(math.dist(a,b) for a,b in zip(pts, pts[1:]))
        if budget < 0:
            raise ValueError
        if kind == "line":
            width = (.75*w, 1.2*w)
            canvas = C.crayon_line(canvas, pts, rgb, width=width) if crayon else P.pen_path(canvas, pts, ink=rgb, width=width)
        elif crayon:
            mask = C.soft_mask(pts, feather=2, grow=1)
            box = mask.getbbox()
            if box:
                count = min(2200, 80 + (box[2]-box[0])*(box[3]-box[1])//65)
                canvas = C.crayon(canvas, mask, rgb, n=count, direction=-28)
                canvas = C.crayon_line(canvas, pts+[pts[0]], rgb)
        else:
            canvas = P.wash(canvas, pts, rgb, alpha=(100,155))
            canvas = P.pen_path(canvas, pts+[pts[0]], width=(.8,1.5))
    out = io.BytesIO()
    canvas.save(out, "PNG")
    return out.getvalue()


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/draw" or self.headers.get_content_type() != "application/json":
            return self.send_error(400)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 262144:
                return self.send_error(413)
            png = render(json.loads(self.rfile.read(size)))
        except (OSError, ValueError, TypeError, IndexError, KeyError, RecursionError):
            return self.send_error(422)
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(png)))
        self.end_headers()
        self.wfile.write(png)


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 17835), Handler).serve_forever()

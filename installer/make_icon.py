"""Make installer/assets/app.ico (violet-to-blue rounded square with a white note)."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

size = 512
img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
grad = Image.new("RGBA", (size, size))
px = grad.load()
for y in range(size):
    for x in range(size):
        t = (x + y) / (2 * size - 2)
        r = int(139 + (59 - 139) * t)
        g = int(92 + (130 - 92) * t)
        b = int(246 + (246 - 246) * t)
        px[x, y] = (r, g, b, 255)
mask = Image.new("L", (size, size), 0)
ImageDraw.Draw(mask).rounded_rectangle([16, 16, size - 16, size - 16], radius=110, fill=255)
img.paste(grad, (0, 0), mask)

d = ImageDraw.Draw(img)
# music note: two heads, stems, beam
d.ellipse([120, 320, 210, 390], fill="white")
d.ellipse([290, 280, 380, 350], fill="white")
d.rectangle([192, 140, 214, 355], fill="white")
d.rectangle([362, 100, 384, 315], fill="white")
d.polygon([(192, 140), (384, 100), (384, 160), (192, 200)], fill="white")
# small sparkle
d.ellipse([370, 360, 412, 402], fill=(255, 255, 255, 210))
d.ellipse([404, 392, 432, 420], fill=(255, 255, 255, 170))

out = Path(__file__).parent / "assets" / "app.ico"
out.parent.mkdir(parents=True, exist_ok=True)
img.save(out, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
print("wrote", out, out.stat().st_size, "bytes")

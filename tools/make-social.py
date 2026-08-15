"""
Compose the GitHub social-preview card (1280x640).

GitHub renders this whenever the repo link is shared. Without it the unfurl is a
blank grey box, which for a game repo is the worst possible first impression.

Composition note: the source frame has the dragon centre-left, so a full-width
bottom text band buries the character. The frame is mirrored instead, which puts
the dragon on the right and opens the left third for type. Mirroring a 3D render
costs nothing and there is no text in the scene to reverse.
"""
import os
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 640
SRC = "docs/media/hero.jpg"
OUT = "docs/media/social-preview.png"

BOLD = [r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]
SEMI = [r"C:\Windows\Fonts\seguisb.ttf", r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]
LIGHT = [r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf"]


def font(paths, size):
    for p in paths:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


# ---- background ----
src = Image.open(SRC).convert("RGB").transpose(Image.FLIP_LEFT_RIGHT)
scale = W / src.width
src = src.resize((W, round(src.height * scale)), Image.LANCZOS)
# Crop the vertical window that keeps the dragon whole and trims dead grass.
top = max(0, min(src.height - H, 40))
bg = src.crop((0, top, W, top + H)).convert("RGBA")

# Left-to-right scrim: opaque enough for type on the left, clear over the dragon.
scrim = Image.new("RGBA", (W, H), (0, 0, 0, 0))
sd = ImageDraw.Draw(scrim)
for x in range(W):
    t = x / W
    a = int(232 * max(0.0, 1.0 - (t / 0.62)) ** 1.35)
    sd.line([(x, 0), (x, H)], fill=(7, 10, 24, a))
bg = Image.alpha_composite(bg, scrim)

# Gentle bottom fade so the footer line always has contrast.
foot = Image.new("RGBA", (W, H), (0, 0, 0, 0))
fd = ImageDraw.Draw(foot)
for y in range(int(H * 0.72), H):
    # max(0.0, ...) matters: int(H*0.72) rounds below H*0.72, and a negative
    # base raised to a fractional power is complex, not negative.
    a = int(150 * max(0.0, (y - H * 0.72) / (H * 0.28)) ** 1.4)
    fd.line([(0, y), (W, y)], fill=(7, 10, 24, a))
bg = Image.alpha_composite(bg, foot).convert("RGB")

d = ImageDraw.Draw(bg, "RGBA")

GOLD = (244, 199, 92)
CREAM = (255, 247, 230)
BODY = (223, 231, 246)
MUTE = (168, 180, 205)

f_eyebrow = font(SEMI, 23)
f_title = font(BOLD, 86)
f_sub = font(LIGHT, 27)
f_meta = font(LIGHT, 21)

x = 62
y = 126

d.rectangle([x, y, x + 86, y + 4], fill=GOLD)
y += 26
d.text((x, y), "ONE PROMPT · CLAUDE CODE OPUS 5", font=f_eyebrow, fill=GOLD)
y += 46

for line in ("DRAGON'S", "REACH"):
    d.text((x + 3, y + 4), line, font=f_title, fill=(0, 0, 0, 165))
    d.text((x, y), line, font=f_title, fill=CREAM)
    y += 92

y += 22
for line in ("A fully procedural Spyro-style", "3D platformer in Three.js."):
    d.text((x, y), line, font=f_sub, fill=BODY)
    y += 36

y += 16
d.text((x, y), "Every restart builds a brand new realm.", font=f_meta, fill=MUTE)
y += 28
d.text((x, y), "Playable in the browser · MIT", font=f_meta, fill=MUTE)

bg.save(OUT, "PNG", optimize=True)
print(f"{OUT}  {bg.width}x{bg.height}  {os.path.getsize(OUT)//1024}KB")

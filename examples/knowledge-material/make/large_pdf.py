"""Makes the two large PDF files for the measurement, on demand; they are never committed.

  manual-2000-pages.pdf   2,000 pages of text and tables with an outline, all invented
  manual-screens.pdf      about 90 MB: 260 pages, on each a "photograph" of a screen

Run: python examples/knowledge-material/make/large_pdf.py <folder>   (Python 3.11, reportlab 4.4.10, Pillow 10)
"""

import io
import pathlib
import random
import sys

from PIL import Image, ImageDraw
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

OUT = pathlib.Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
chance = random.Random(658)
THINGS = "order delivery invoice batch routing machine shift plant supplier price stock label tool quota posting period".split()
ACTIONS = "opens checks saves blocks releases prints moves counts plans closes reverses copies sends confirms".split()
WHERE = "in the morning|after the shift|per plant|for each line|without a message|in the background|by hand|once a day".split("|")


def sentence():
    return f"The {chance.choice(THINGS)} {chance.choice(THINGS)} {chance.choice(ACTIONS)} the {chance.choice(THINGS)} {chance.choice(WHERE)}."


def text_page(pdf, number):
    y = 780
    pdf.setFont("Helvetica-Bold", 15)
    title = f"{number} The {chance.choice(THINGS)} {chance.choice(THINGS)} screen"
    pdf.drawString(56, y, title)
    pdf.bookmarkPage(str(number))
    pdf.addOutlineEntry(title, str(number), 0)
    pdf.setFont("Helvetica", 10)
    for _ in range(16):
        y -= 15
        pdf.drawString(56, y, sentence())
    y -= 30
    for row in range(18):
        cells = ["Code", "Field", "Meaning"] if row == 0 else [f"M{number:04d}-{row:02d}", f"{chance.choice(THINGS).upper()}_{chance.choice(THINGS).upper()}", sentence()]
        pdf.setFont("Helvetica-Bold" if row == 0 else "Helvetica", 9)
        for x, cell in zip((56, 130, 270), cells):
            pdf.drawString(x, y, cell)
        pdf.line(56, y - 4, 540, y - 4)
        y -= 16
    pdf.setFont("Helvetica", 8)
    pdf.drawString(56, 30, "Invented manual, edition 1")
    pdf.drawRightString(540, 30, f"Page {number}")
    pdf.showPage()


def screen():
    """A window with fields and rows, grainy like a photograph, so that it does not pack well."""
    image = Image.new("RGB", (1400, 900), (236, 239, 243))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 1400, 50), fill=(40, 70, 110))
    for row in range(22):
        draw.rectangle((40, 80 + row * 36, 1360, 108 + row * 36), outline=(150, 150, 150), fill=(255, 255, 255))
        draw.text((52, 88 + row * 36), sentence(), fill=(20, 20, 20))
    grain = Image.effect_noise((1400, 900), 34).convert("RGB")
    data = io.BytesIO()
    Image.blend(image, grain, 0.22).save(data, "JPEG", quality=78)
    data.seek(0)
    return data


manual = canvas.Canvas(str(OUT / "manual-2000-pages.pdf"), pagesize=A4, invariant=1)
for page in range(1, 2001):
    text_page(manual, page)
manual.save()

screens = canvas.Canvas(str(OUT / "manual-screens.pdf"), pagesize=A4, invariant=1)
for page in range(1, 261):
    screens.setFont("Helvetica-Bold", 14)
    screens.drawString(56, 790, f"Screen {page}")
    screens.setFont("Helvetica", 10)
    for line in range(6):
        screens.drawString(56, 768 - line * 15, sentence())
    screens.drawImage(ImageReader(screen()), 56, 330, 484, 311)
    screens.drawString(56, 300, f"Message S-{page:04d}: {sentence()}")
    screens.showPage()
screens.save()
for file in sorted(OUT.glob("manual-*.pdf")):
    print(file.name, round(file.stat().st_size / 1e6, 1), "MB")

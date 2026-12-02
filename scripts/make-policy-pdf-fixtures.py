"""Synthetic policy PDFs for the policy-upload tests (tests/fixtures/policy-*.pdf).

    python3 scripts/make-policy-pdf-fixtures.py

Three two-page PDFs with the same wording (the organizer's fictional policy sentences plus a team-written
second page): policy-text.pdf has real text on both pages; policy-scanned.pdf has each page only as an
image, like a scanned document; policy-mixed.pdf has a text page 1 and a scanned page 2.
policy-locked.pdf is policy-text.pdf with an open password ("test"); policy-blank-scan.pdf is one blank scanned page.
seven-pages.pdf (seven short text pages) tests the statement page limit.
Needs reportlab and Pillow. Output is byte-identical between runs (reportlab invariant mode).
"""
import io
import os

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests", "fixtures")
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"
BANNER = "SYNTHETIC TEST DOCUMENT - made by the CovWatch team for upload tests. Not a real agreement."
PAGES = [
    ["FICTIONAL LOAN POLICY",
     "Leverage is gross debt divided by trailing twelve-month EBITDA, maximum 3.00.",
     "DSCR is trailing twelve-month available cash flow divided by trailing",
     "twelve-month debt service, minimum 1.20.",
     "These definitions apply only to this synthetic exercise."],
    ["REPORTING",
     "The borrower delivers quarterly financial statements within 45 days",
     "after each quarter end, with a signed compliance certificate.",
     "Annual statements are due within 120 days after fiscal year end."],
]
W, H = letter
DPI = 200


def text_page(cv, lines):
    cv.setFont("Helvetica", 8)
    cv.drawString(54, H - 40, BANNER)
    cv.setFont("Times-Roman", 12)
    y = H - 90
    for line in lines:
        cv.drawString(72, y, line)
        y -= 20
    cv.showPage()


def blank_page(cv, lines):
    buf = io.BytesIO()
    Image.new("L", (int(W / 72 * DPI), int(H / 72 * DPI)), 255).save(buf, format="JPEG", quality=85)
    buf.seek(0)
    cv.drawImage(ImageReader(buf), 0, 0, width=W, height=H)
    cv.showPage()


def scanned_page(cv, lines):
    # Render the page as a greyscale bitmap at 200 dpi, then place only the image: no text layer.
    px = (int(W / 72 * DPI), int(H / 72 * DPI))
    img = Image.new("L", px, 255)
    d = ImageDraw.Draw(img)
    s = DPI / 72
    d.text((54 * s, 40 * s - 8 * s), BANNER, fill=0, font=ImageFont.truetype(FONT, int(8 * s)))
    body = ImageFont.truetype(FONT, int(12 * s))
    y = 90 * s - 12 * s
    for line in lines:
        d.text((72 * s, y), line, fill=0, font=body)
        y += 20 * s
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    buf.seek(0)
    cv.drawImage(ImageReader(buf), 0, 0, width=W, height=H)
    cv.showPage()


def build(name, kinds, encrypt=None, pages=PAGES):
    cv = canvas.Canvas(os.path.join(OUT, name), pagesize=letter, invariant=1, encrypt=encrypt)
    cv.setAuthor("CovWatch team (synthetic fixture)")
    cv.setTitle("Synthetic policy for upload tests")
    for kind, lines in zip(kinds, pages):
        {"text": text_page, "scan": scanned_page, "blank": blank_page}[kind](cv, lines)
    cv.save()


build("policy-text.pdf", ["text", "text"])
build("policy-scanned.pdf", ["scan", "scan"])
build("policy-mixed.pdf", ["text", "scan"])
build("policy-locked.pdf", ["text", "text"], encrypt="test")
build("policy-blank-scan.pdf", ["blank"], pages=[[]])
build("seven-pages.pdf", ["text"] * 7, pages=[[f"Page {i + 1} of a synthetic seven-page PDF (statement page-limit test)."] for i in range(7)])
for n in ("policy-text.pdf", "policy-scanned.pdf", "policy-mixed.pdf", "policy-locked.pdf", "policy-blank-scan.pdf", "seven-pages.pdf"):
    print(n, os.path.getsize(os.path.join(OUT, n)), "bytes")

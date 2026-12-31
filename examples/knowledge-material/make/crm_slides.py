"""Writes the three slide decks of the invented CRM to crm-slides/, with speaker notes: one German, one
English on another subject, and the German one in English (BASICS), for the demo company in English.

Beside plain slides each deck has what a reader must cope with: a table with merged cells, a text box
that stands after a later one in the file, a hidden slide, a slide that is only a picture, and a text
that lies outside the slide, where nobody sees it.

Run: python examples/knowledge-material/make/crm_slides.py   (Python 3.11, python-pptx 1.0.2, Pillow 10)
"""

import datetime
import io
import pathlib
import zipfile

from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.util import Cm, Pt

ROOT = pathlib.Path(__file__).resolve().parents[3]
OUT = pathlib.Path(__file__).resolve().parents[1] / "crm-slides"
FONT = ROOT / "packages/diagram-ui/node_modules/@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-Regular.woff2"

DE = {
    "file": "crm-grundlagen-de.pptx",
    "title": "CRM: Grundlagen für den Außendienst",
    "subtitle": "Schulungsunterlage, Version 2026.1 · Beispiel CRM GmbH",
    "slides": [
        {
            "title": "Kundenkonto finden",
            "bullets": [
                (0, "Suche oben rechts: Name, Ort oder Kundennummer"),
                (0, "Drei Buchstaben genügen, Groß- und Kleinschreibung ist egal"),
                (1, "„mei han“ findet Meier in Hannover"),
                (0, "Nichts gefunden: erst mit weniger Buchstaben suchen, dann neu anlegen"),
            ],
            "notes": "Die häufigste Ursache für doppelte Kunden ist eine zu genaue Suche. Bitte zeigen: Rechtsform weglassen, also „Muster“ statt „Muster GmbH & Co. KG“. Ein neues Konto prüft das CRM beim Sichern auf ähnliche Namen.",
        },
        {
            "title": "Besuchsbericht erfassen",
            "bullets": [
                (0, "Konto öffnen → Aktivität → Besuchsbericht"),
                (0, "Pflicht: Datum, Gesprächspartner, Ergebnis"),
                (0, "Nächster Schritt mit Termin, daraus wird eine Aufgabe"),
                (0, "Diktieren mit dem Mikrofon am Textfeld"),
            ],
            "notes": "Der Bericht ist nach dem Sichern sieben Tage lang änderbar. Danach nur noch durch die Vertriebsleitung. Fotos vom Besuch werden beim Hochladen verkleinert.",
        },
        {
            "title": "Phasen einer Verkaufschance",
            "table": [
                ["Phase", "Aussicht", "Was vorliegen muss"],
                ["1 Kontakt", "10 %", "Bedarf ist bekannt"],
                ["2 Klärung", "30 %", "Technische Daten vollständig"],
                ["3 Angebot", "50 %", "Angebot ist verschickt"],
                ["4 Verhandlung", "75 %", "Preis und Termin besprochen"],
                ["5 Abschluss", "100 % oder 0 %", "Auftrag oder Absage mit Grund"],
            ],
            "notes": "Eine Chance ohne Aktivität seit 60 Tagen färbt sich orange. Sie wird nicht von selbst geschlossen. Eine verlorene Chance braucht einen Verlustgrund, sonst lässt sie sich nicht sichern.",
        },
        {
            "title": "Unterwegs ohne Netz arbeiten",
            "bullets": [
                (0, "Vor der Fahrt: App öffnen → Offline-Paket laden"),
                (0, "Enthalten sind die eigenen Konten der letzten zwölf Monate"),
                (0, "Änderungen gehen beim nächsten Netz von allein zum Server"),
            ],
            "box": "Das Paket gilt 14 Tage. Danach fragt die App nach einer neuen Anmeldung.",
            "notes": "Wer in der Fertigungshalle des Kunden kein Netz hat, kann trotzdem Berichte schreiben. Haben zwei Personen dasselbe Feld geändert, gewinnt die spätere Änderung; die frühere steht im Verlauf.",
        },
        {
            "title": "Wenn der Abgleich hakt",
            "table": [
                ["Meldung", "Bedeutung", "Abhilfe"],
                ["CRM-E12", "Anmeldung abgelaufen", "In der App abmelden und neu anmelden"],
                ["CRM-E15", "Speicher des Geräts voll", "Offline-Paket auf sechs Monate verkleinern"],
                ["CRM-E19", "Version der App zu alt", "App aktualisieren"],
                ["Bleibt die Meldung, Protokoll über Menü → Hilfe → Protokoll senden verschicken", None, None],
            ],
            "notes": "CRM-E15 tritt vor allem auf älteren Telefonen auf. Fotos zuerst übertragen, dann das Paket verkleinern.",
        },
        {
            "title": "Alte Phasen bis 2025",
            "hidden": True,
            "bullets": [(0, "Früher gab es sieben Phasen"), (0, "Phase 6 und 7 wurden in Phase 5 zusammengelegt")],
            "notes": "Nur zeigen, wenn jemand nach den alten Auswertungen fragt.",
        },
        {
            "picture": ["Kalender verbinden", "Menü → Konto → Kalender", "Termine laufen in beide Richtungen", "Private Termine bleiben privat"],
            "alt": "Bildschirmfoto der Einstellung",
        },
    ],
    "outside": "Entwurf, nicht zeigen: Folie 9 noch prüfen",
}

EN = {
    "file": "crm-administration-en.pptx",
    "title": "CRM: Administration",
    "subtitle": "Training material, version 2026.1 · Beispiel CRM GmbH",
    "slides": [
        {
            "title": "Import contacts from a trade fair",
            "bullets": [
                (0, "Settings → Data → Import → Contacts"),
                (0, "CSV file, UTF-8, one contact per row"),
                (0, "Required columns: last name, company, consent"),
                (1, "Rows without consent are skipped and listed"),
                (0, "Assign a campaign so that the source stays visible"),
            ],
            "notes": "Always run the test import first. An import can be undone as a whole within 24 hours with Undo import; after that the contacts have to be deleted one by one.",
        },
        {
            "title": "Merge duplicate accounts",
            "bullets": [
                (0, "Data quality → Duplicates shows pairs with a similarity in percent"),
                (0, "Choose the account that stays (the master)"),
                (0, "Field by field: which value wins"),
                (0, "Activities, opportunities and files move to the master"),
            ],
            "notes": "A merge cannot be undone. If one of the two accounts has a customer number from the ERP, it must be the master, otherwise the next synchronization creates the duplicate again.",
        },
        {
            "title": "Who gets a new lead?",
            "table": [
                ["Rule", "Condition", "Goes to"],
                ["1", "Existing customer", "owner of the account"],
                ["2", "Postal code 0 to 4", "team north"],
                ["3", "Postal code 5 to 9", "team south"],
                ["4", "Everything else", "back office"],
            ],
            "notes": "The rules are checked from top to bottom, the first match wins. A lead that nobody opens within two working days goes back to the back office and the team leader is informed.",
        },
        {
            "title": "A contact wants to be forgotten",
            "bullets": [
                (0, "Contact → Privacy → Block or Anonymize"),
                (0, "Block: no more mailings, the data stay visible"),
                (0, "Anonymize: name and address are replaced, the history of the account stays"),
            ],
            "box": "Contacts with an open order can only be blocked.",
            "notes": "The report Privacy → Requests shows date, person and result, for the case that an authority asks. Answer within one month.",
        },
        {
            "title": "Synchronization with the ERP",
            "table": [
                ["Code", "Meaning", "Remedy"],
                ["CRM-E31", "Customer number missing", "Create the customer in the ERP first"],
                ["CRM-E34", "Country unknown to the ERP", "Use the two-letter ISO code"],
                ["CRM-E38", "Payment terms not allowed", "Leave the field empty, the ERP sets it"],
                ["Errors are repeated every 15 minutes, 20 times at most", None, None],
            ],
            "notes": "Settings → Integration → ERP lists all records that wait. After correcting the record choose Retry; there is no need to wait for the next run.",
        },
        {
            "title": "Functions in testing",
            "hidden": True,
            "bullets": [(0, "Route planning on a map"), (0, "Not released, do not promise it to customers")],
            "notes": "Internal.",
        },
        {
            "title": "Someone leaves the company",
            "bullets": [
                (0, "Deactivate the user, never delete"),
                (0, "Users → Transfer records: accounts, open opportunities, tasks"),
                (0, "The licence is free again at once"),
            ],
            "notes": "Deleting a user would remove the author from old visit reports. Transfer first, then deactivate. Automatic mails sent in the name of the person stop as well.",
        },
        {
            "picture": ["Reset two-factor sign-in", "Users → Security → Reset", "The person scans a new code", "Old devices are signed out"],
            "alt": "Screenshot",
        },
    ],
    "outside": "Draft, do not show: ask for a better picture",
}


BASICS = {
    "file": "crm-basics-en.pptx",
    "vendor": "Example CRM GmbH",
    "title": "CRM: Basics for field sales",
    "subtitle": "Training material, version 2026.1 · Example CRM GmbH",
    "slides": [
        {
            "title": "Find a customer account",
            "bullets": [
                (0, "Search at the top right: name, city or customer number"),
                (0, "Three letters are enough, upper and lower case make no difference"),
                (1, "“mei han” finds Meier in Hanover"),
                (0, "Nothing found: first search with fewer letters, then create a new account"),
            ],
            "notes": "The most frequent cause of duplicate customers is a search that is too exact. Please show: leave out the legal form, so “Muster” instead of “Muster GmbH & Co. KG”. When a new account is saved, the CRM checks it for similar names.",
        },
        {
            "title": "Record a visit report",
            "bullets": [
                (0, "Open the account → Activity → Visit report"),
                (0, "Required: date, contact person, result"),
                (0, "Next step with a date, which becomes a task"),
                (0, "Dictate with the microphone next to the text field"),
            ],
            "notes": "The report can be changed for seven days after saving. After that only by the head of sales. Photos of the visit are made smaller during the upload.",
        },
        {
            "title": "Stages of a sales opportunity",
            "table": [
                ["Stage", "Probability", "What must be there"],
                ["1 Contact", "10%", "The need is known"],
                ["2 Clarification", "30%", "Technical data complete"],
                ["3 Quotation", "50%", "Quotation has been sent"],
                ["4 Negotiation", "75%", "Price and date discussed"],
                ["5 Closing", "100% or 0%", "Order, or rejection with a reason"],
            ],
            "notes": "An opportunity without activity for 60 days turns orange. It is not closed by itself. A lost opportunity needs a reason for the loss, otherwise it cannot be saved.",
        },
        {
            "title": "Work offline on the road",
            "bullets": [
                (0, "Before the trip: open the app → download the offline package"),
                (0, "It contains your own accounts of the last twelve months"),
                (0, "Changes are sent to the server automatically once you are back online"),
            ],
            "box": "The package is valid for 14 days. After that the app asks you to sign in again.",
            "notes": "If you have no network in the customer's production hall, you can still write reports. If two people have changed the same field, the later change wins; the earlier one is in the history.",
        },
        {
            "title": "When the synchronization gets stuck",
            "table": [
                ["Message", "Meaning", "Remedy"],
                ["CRM-E12", "Sign-in expired", "Sign out in the app and sign in again"],
                ["CRM-E15", "Device storage full", "Reduce the offline package to six months"],
                ["CRM-E19", "Version of the app too old", "Update the app"],
                ["If the message persists, send the log with Menu → Help → Send log", None, None],
            ],
            "notes": "CRM-E15 occurs mainly on older phones. First transfer the photos, then reduce the package.",
        },
        {
            "title": "Old stages until 2025",
            "hidden": True,
            "bullets": [(0, "There used to be seven stages"), (0, "Stages 6 and 7 were merged into stage 5")],
            "notes": "Show only if someone asks about the old statistics.",
        },
        {
            "picture": ["Connect the calendar", "Menu → Account → Calendar", "Appointments sync both ways", "Private appointments stay private"],
            "alt": "Screenshot of the setting",
        },
    ],
    "outside": "Draft, do not show: slide 9 still to be checked",
}


def picture(lines):
    image = Image.new("L", (960, 540), 246)
    draw = ImageDraw.Draw(image)
    draw.rectangle((40, 40, 920, 500), outline=120, width=3)
    for row, line in enumerate(lines):
        draw.text((90, 90 + row * 95), line, fill=30, font=ImageFont.truetype(str(FONT), 40 if row else 52))
    data = io.BytesIO()
    image.quantize(16).save(data, "PNG", optimize=True)
    data.seek(0)
    return data


def place(shape, top, height):
    shape.left, shape.top, shape.width, shape.height = Cm(2), Cm(top), Cm(29), Cm(height)


def build(deck):
    show = Presentation()
    show.slide_width, show.slide_height = Cm(33.867), Cm(19.05)
    layouts = {layout.name: layout for layout in show.slide_layouts}
    first = show.slides.add_slide(layouts["Title Slide"])
    first.shapes.title.text = deck["title"]
    first.placeholders[1].text = deck["subtitle"]
    place(first.shapes.title, 5, 4)
    place(first.placeholders[1], 10, 3)
    for item in deck["slides"]:
        if "picture" in item:
            slide = show.slides.add_slide(layouts["Blank"])
            shape = slide.shapes.add_picture(picture(item["picture"]), 0, 0, show.slide_width, show.slide_height)
            shape._element.nvPicPr.cNvPr.set("descr", item["alt"])
            continue
        slide = show.slides.add_slide(layouts["Title Only" if "table" in item else "Title and Content"])
        if "box" in item:
            # Drawn at the bottom of the slide, but written before the title and the list.
            box = slide.shapes.add_textbox(Cm(2), Cm(16), Cm(29), Cm(1.6))
            box.text_frame.text = item["box"]
            tree = slide.shapes._spTree
            tree.remove(box._element)
            tree.insert(2, box._element)
        slide.shapes.title.text = item["title"]
        place(slide.shapes.title, 1, 2.5)
        if "table" not in item:
            place(slide.placeholders[1], 4.5, 10.5)
        if "table" in item:
            rows = item["table"]
            table = slide.shapes.add_table(len(rows), 3, Cm(2), Cm(5), Cm(29), Cm(1.4 * len(rows))).table
            for y, row in enumerate(rows):
                for x, text in enumerate(row):
                    if text is not None:
                        table.cell(y, x).text = text
                        table.cell(y, x).text_frame.paragraphs[0].font.size = Pt(16)
                if row[1] is None:
                    table.cell(y, 0).merge(table.cell(y, 2))
        else:
            frame = slide.placeholders[1].text_frame
            for index, (level, text) in enumerate(item["bullets"]):
                paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
                paragraph.text, paragraph.level = text, level
        if item.get("hidden"):
            slide._element.set("show", "0")
        slide.notes_slide.notes_text_frame.text = item["notes"]
    second = show.slides[1]
    second.shapes.add_textbox(Cm(36), Cm(2), Cm(12), Cm(2)).text_frame.text = deck["outside"]

    about = show.core_properties
    about.title, about.author = deck["title"], deck.get("vendor", "Beispiel CRM GmbH")
    about.last_modified_by = about.author
    about.created = about.modified = datetime.datetime(2026, 2, 2, 8, 0, 0)
    about.revision = 1
    raw = io.BytesIO()
    show.save(raw)

    # The same bytes on every run: one time for all entries, no thumbnail of the template.
    OUT.mkdir(exist_ok=True)
    with zipfile.ZipFile(raw) as source, zipfile.ZipFile(OUT / deck["file"], "w", zipfile.ZIP_DEFLATED) as target:
        for name in source.namelist():
            data = source.read(name)
            if name == "docProps/thumbnail.jpeg":
                continue
            if name == "_rels/.rels":
                parts = data.decode().split("<Relationship ")
                data = "<Relationship ".join(part for part in parts if "thumbnail" not in part).encode()
                if not data.rstrip().endswith(b"</Relationships>"):
                    data += b"</Relationships>"
            if name == "docProps/app.xml":
                data = data.replace(b"Microsoft Macintosh PowerPoint", b"python-pptx")
            target.writestr(zipfile.ZipInfo(name, (2026, 2, 2, 8, 0, 0)), data, zipfile.ZIP_DEFLATED)
    print(deck["file"], (OUT / deck["file"]).stat().st_size, "bytes,", len(show.slides), "slides")


for deck in (DE, EN, BASICS):
    build(deck)

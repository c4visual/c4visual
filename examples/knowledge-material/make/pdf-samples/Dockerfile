# The tools that make four of the sample PDF files, in an image of their own: nothing of it is shipped.
# LibreOffice (MPL-2.0), groff (GPL-3.0), Ghostscript (AGPL-3.0), Tesseract (Apache-2.0) and the Liberation
# fonts (OFL-1.1) from Debian 12. The files they write belong to whoever wrote the text.
FROM debian:12
RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends libreoffice-writer-nogui groff ghostscript \
    tesseract-ocr tesseract-ocr-deu fonts-liberation > /dev/null \
  && rm -rf /var/lib/apt/lists/*
RUN useradd -m muster
USER muster

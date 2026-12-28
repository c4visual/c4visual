#!/bin/sh
# Runs inside the image of the Dockerfile beside it: /in is this folder, /scan holds sheet.jpg of
# chromium.mjs, /out takes the files.
set -eu
export HOME=/tmp
cd /tmp
cp /in/warehouse.html warehouse.html
soffice --headless --infilter="HTML (StarWriter)" --convert-to \
  'pdf:writer_web_pdf_Export:{"UseTaggedPDF":{"type":"boolean","value":"true"},"ExportBookmarks":{"type":"boolean","value":"true"}}' \
  warehouse.html > /dev/null 2>&1
cp warehouse.pdf /out/01-libreoffice-tagged.pdf
groff -k -t -ms -Tpdf /in/report.ms > /out/03-groff.pdf
# The standard fonts stay outside, as in most files of this kind: only their names are written.
groff -k -t -ms -Tps /in/exchange.ms > exchange.ps
gs -q -dBATCH -dNOPAUSE -sDEVICE=pdfwrite -sOutputFile=/out/06-ghostscript.pdf -c \
  '<< /EmbedAllFonts false /NeverEmbed [/Times-Roman /Times-Bold /Times-Italic /Courier] >> setdistillerparams' -f exchange.ps
tesseract /scan/sheet.jpg sheet --dpi 150 -l deu pdf 2> /dev/null
cp sheet.pdf /out/08-scan-with-text-layer.pdf

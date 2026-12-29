# Import fixtures

Spreadsheets saved by the real applications, read by `test/read.test.ts` (the `.xls` and
the `.ods` into the same sheets as the `.xlsx`). Keep the bytes as
they are (`.gitattributes` marks them binary).

One workbook with two sheets: "Systeme" (shared strings with umlauts, typographic quotes, `&`,
`<>`, a line break and leading spaces; numbers; a boolean constant and a boolean formula; a
number, a string and an error `#DIV/0!` as cached formula values; a blank row 5) and
"Schnittstellen" (a cell far right in H3).

| File | Saved by |
|---|---|
| `excel.xlsx` | Excel for Microsoft 365 (de-DE), "Excel-Arbeitsmappe" |
| `excel.xls` | the same workbook as "Excel 97-2003-Arbeitsmappe" |
| `excel-encrypted.xlsx` | the same workbook with a password to open it ("geheim") |
| `excel-semicolon-1252.csv` | "CSV (Trennzeichen-getrennt)": `;`, Windows-1252, the "Systeme" sheet |
| `excel-utf8-bom.csv` | "CSV UTF-8 (durch Trennzeichen getrennt)": `;`, UTF-8 with BOM |
| `excel-tab.txt` | "Text (Tabstopp-getrennt)": tab, Windows-1252 |
| `excel-unicode.txt` | "Unicode-Text": tab, UTF-16LE with BOM |
| `libreoffice.xlsx` | LibreOffice Calc 7.4 (headless), `excel.xlsx` opened and saved as "Excel 2007-365" |
| `libreoffice.ods` | LibreOffice Calc 7.4, the same workbook as ODF spreadsheet |
| `template-excel.xlsx` | Excel for Microsoft 365 (de-DE): the German import template of `apps/server/test/import-template-model.ts` opened and saved as "Excel-Arbeitsmappe" |
| `template-excel-from-csv.xlsx` | Excel for Microsoft 365 (de-DE): that template's systems `.csv` opened as on a double click (`;`) and saved as "Excel-Arbeitsmappe" |
| `template-libreoffice.xlsx` | LibreOffice Calc 7.4 (headless): the same German template opened and saved as "Excel 2007-365" |

Excel saved them through its COM automation with personal information removed from the file
properties (`Workbook.RemovePersonalInformation`); LibreOffice ran in the `node:24` Docker image
(`apt-get install libreoffice-calc-nogui`, `soffice --headless --convert-to xlsx`). Constructed
cases (inline strings, the strict namespace, zip bombs, row limits) are built in the tests
(`test/import-fixtures.ts`; `.ods` and `.xls` ones in `test/import-legacy-fixtures.ts`).

The site names follow the example workspace: a few cell texts were later replaced in place
("MES Prüffeld" in the workbook and its text exports, of the same length in every encoding;
the templates' site lists `werk_a, werk_b`). The `.xlsx` and `.ods` files were re-zipped for that
with their entries and XML otherwise unchanged; every other byte of the other files is as saved.

## Word files

Read by `test/word.test.ts` and `test/word-refusals.test.ts`. One fictional work instruction: title, table of
contents, headings, bold, italic, a link, an arrow of the font Wingdings, a numbered and a bulleted list, a
drawn picture with an alternative text, a table with merged cells, a footnote, a comment, a text box, a header
and a tracked change.

| File | Saved by |
|---|---|
| `word.docx` | Word for Microsoft 365 (de-DE), "Word-Dokument" |
| `word-strict.docx` | the same document as "Strict Open XML-Dokument" |
| `word-encrypted.docx` | the same document with a password to open it ("geheim") |
| `word-97.doc` | the same document as "Word 97-2003-Dokument" |
| `word-libreoffice.docx` | LibreOffice Writer 7.4.7 (headless), `word.docx` opened and saved as "Word 2007-365" |

Word saved them through its COM automation with personal information removed
(`Document.RemovePersonalInformation`), so authors read "Author". LibreOffice ran once in a
`debian:12` container (`apt-get install --no-install-recommends libreoffice-writer-nogui`,
`soffice --headless --convert-to 'docx:MS Word 2007 XML' word.docx`). Constructed cases are built in the tests
(`test/word-fixtures.ts`).

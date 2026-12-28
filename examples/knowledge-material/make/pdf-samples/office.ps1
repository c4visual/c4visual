# Makes three of the sample PDF files with the programs of Microsoft Office on Windows:
#   01-word.pdf        word-warehouse.html, opened and exported by Word as a tagged PDF
#   02-excel.pdf       excel-interfaces.csv, a list over several pages with a repeated header row
#   03-powerpoint.pdf  powerpoint-report.pptx (made by pdf_samples.py), exported by PowerPoint
# Run: pwsh examples/knowledge-material/make/pdf-samples/office.ps1 -Fonts <folder with the Liberation fonts>
# The fonts are lent to the programs for the time of the run. Close Office before.
param([Parameter(Mandatory)][string]$Fonts)
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$out = Join-Path $here "../../pdf-samples"
New-Item -ItemType Directory -Force $out | Out-Null
$out = (Resolve-Path $out).Path
Add-Type -Name Font -Namespace Lend -MemberDefinition @'
[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern int AddFontResourceW(string file);
[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern bool RemoveFontResourceW(string file);
'@
if (Get-Process WINWORD, EXCEL, POWERPNT -ErrorAction SilentlyContinue) { throw "Close Word, Excel and PowerPoint first." }
$lent = Get-ChildItem $Fonts -Filter "LiberationS*.ttf" | ForEach-Object FullName
$lent | ForEach-Object { [void][Lend.Font]::AddFontResourceW($_) }
try {
  $word = New-Object -ComObject Word.Application
  try {
    $doc = $word.Documents.Open((Join-Path $here "word-warehouse.html"), $false, $true)
    $doc.PageSetup.PaperSize = 7
    $doc.Sections(1).Headers(1).Range.Text = "LVS Kurzanleitung"
    [void]$doc.Sections(1).Footers(1).PageNumbers.Add()
    $doc.RemoveDocumentInformation(99)
    # PDF, no opening, for printing, all pages, content only, without properties, bookmarks from headings, tagged
    $doc.ExportAsFixedFormat((Join-Path $out "01-word.pdf"), 17, $false, 0, 0, 1, 1, 0, $false, $true, 1, $true)
    $doc.Close($false)
  } finally { $word.Quit() }

  $excel = New-Object -ComObject Excel.Application
  try {
    $excel.DisplayAlerts = $false
    $excel.Workbooks.OpenText((Join-Path $here "excel-interfaces.csv"), 65001, 1, 1, 1, $false, $false, $true)
    $book = $excel.ActiveWorkbook
    $sheet = $book.Worksheets(1)
    $sheet.Cells.Font.Name = "Liberation Sans"
    $sheet.Cells.Font.Size = 10
    $sheet.Rows(1).Font.Bold = $true
    $sheet.UsedRange.Borders.LineStyle = 1
    [void]$sheet.UsedRange.Columns.AutoFit()
    $sheet.PageSetup.Orientation = 2
    $sheet.PageSetup.PaperSize = 9
    $sheet.PageSetup.PrintTitleRows = '$1:$1'
    $sheet.PageSetup.CenterHeader = "Schnittstellen des ERP"
    $sheet.PageSetup.CenterFooter = "Seite &P von &N"
    $book.RemoveDocumentInformation(99)
    $book.ExportAsFixedFormat(0, (Join-Path $out "02-excel.pdf"), 0, $false)
    $book.Close($false)
  } finally { $excel.Quit() }

  $power = New-Object -ComObject PowerPoint.Application
  try {
    $show = $power.Presentations.Open((Join-Path $here "powerpoint-report.pptx"), -1, 0, 0)
    $show.SaveCopyAs((Join-Path $out "03-powerpoint.pdf"), 32)
    $show.Close()
  } finally { $power.Quit() }
} finally {
  $lent | ForEach-Object { [void][Lend.Font]::RemoveFontResourceW($_) }
}
Get-ChildItem $out | Select-Object Name, Length

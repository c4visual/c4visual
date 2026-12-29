# Arbeitsanweisungen einbringen

<p class="lead">Für Projektteams und Key-User: von Word-Dateien auf dem Laufwerk zu Anweisungen, die bei ihrem Prozessschritt stehen, auch für ein System, das erst noch kommt.</p>

In C4visual steht eine Anweisung dort, wo gearbeitet wird: beim Schritt des Prozesses. Wer den Prozess liest, findet
sie, und ein Szenario trägt den neuen Text bis zum Go-live.

![Die Seite Anleitungen mit den Dokumenten des Beispielunternehmens nach Prozess, einem Suchfeld und der Wahl von Abteilung und Rolle](../../img/instructions-de.png "Die Anleitungen des Beispielunternehmens, nach Prozess.")

## Entscheiden, was hierher gehört

| Text | Wohin er gehört |
|---|---|
| *Wie ein Schritt im System geht* | Hierher, als **Arbeitsanweisung** beim Schritt |
| *Wie man einen Schritt nach einer Änderung testet* | Hierher, als **Testfall** beim Schritt |
| *Bekannte Fehler und Einstellungen eines Systems* | Hierher, als **Systemanleitung** beim System. Die IT pflegt sie |
| *Was andere über ein System geschrieben haben*: das Handbuch des Herstellers, ein Wiki | Zum System, als Wissensquelle, die ein Experte anlegt ([Wissen über Ihre Systeme](../model/knowledge-sources.md)). Niemand gibt sie frei, und das steht auf jeder Seite |
| *Ein gelenktes Dokument*: mit Dokumentnummer, Ablaufdatum, Unterschrift oder dem Nachweis, dass es gelesen wurde | In Ihre Dokumentenlenkung. Hier steht nur der Link darauf |

::: warning C4visual ist keine Dokumentenlenkung
C4visual zeigt, wer einen Text freigegeben oder übernommen hat, und bewahrt jede Version auf. Es kennt keine
Dokumentnummern, keine Ablaufdaten, keine Lesebestätigungen, keine Schulungsnachweise und keine elektronischen Unterschriften. Verlangt
eine Norm, ein Kunde oder ein Audit das, bleibt das Dokument in dem System, das Sie dafür nutzen, und Sie
[verknüpfen es](keep-your-department-current.md#eine-anleitung-verknüpfen-die-in-einem-anderen-system-liegt).
:::

## Wenn es Anweisungen gibt, aber noch keine Prozesse

Erfassen Sie zuerst die Prozesse. Eine Anweisung ohne Prozess kann nur zur ganzen Abteilung gehören, und niemand
findet sie bei einem Schritt.

- *Mit den Formularen:* **Neuer Prozess**, dann **Schritte auflisten**. Fünf bis zehn Schritte reichen für den Anfang
  ([Einen neuen Prozess anlegen](keep-your-department-current.md#einen-neuen-prozess-anlegen)).
- *Aus den Anweisungen selbst*, wo Ihr Admin das eingeschaltet hat: Bringen Sie sie zuerst ohne Prozess ein. Sobald sie auf `main` stehen, lässt
  **Prozess daraus entwerfen** auf der Seite **Anleitungen** den KI-Assistenten den Prozess entwerfen und jede Anweisung an
  ihren Schritt stellen ([Ein Interview zu Anleitungen](interview.md#ein-interview-zu-anleitungen)). Die Texte gehen an den
  KI-Anbieter: Nehmen Sie Namen und Kundendaten vorher heraus.

Beginnen Sie mit den Prozessen Ihrer Wertströme. Die Seite eines solchen Prozesses sagt, wenn er keine Arbeitsanweisung
hat. Sobald Ihre Abteilung die erste hat, warnt auch **Mein Bereich** bei jedem ihrer Prozesse auf einem Wertstrom, dem
eine fehlt. Ihr Admin kann diese Warnungen von Anfang an einschalten oder ausschalten
([Warnungen bei fehlenden Arbeitsanweisungen](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen)).

## Die Word-Dateien vorbereiten

1. *Zuerst aussortieren.* Bringen Sie ein, was genutzt wird und stimmt. Zehn gute Anweisungen helfen mehr als dreihundert
   alte.
2. *Alte Dateien umwandeln.* C4visual liest `.docx`, nicht das ältere `.doc`. Das Skript unten wandelt einen ganzen Ordner
   um.
3. *Jeder Datei einen guten Namen geben.* Aus dem Dateinamen wird der Name des Dokuments: *Bestellung anlegen.docx*, nicht
   *AA_0815_v3_final.docx*.
4. *Namen und Kundendaten prüfen*, auch in Bildschirmfotos. Ein Text bleibt für immer in der Versionsgeschichte
   ([Dokumente und personenbezogene Daten](../operate/documents.md#namen-in-texten-und-bildern)).

### Einen Ordner mit .doc-Dateien umwandeln

Sie brauchen einen Windows-Rechner mit Word. Kopieren Sie den Ordner vorher und arbeiten Sie mit der Kopie. Öffnen Sie
*PowerShell*, tragen Sie Ihren Ordner in die erste Zeile ein und fügen Sie alles ein:

```powershell
$folder = "C:\Anweisungen"
$word = New-Object -ComObject Word.Application
$word.DisplayAlerts = 0
$word.AutomationSecurity = 3   # Makros nie ausführen
Get-ChildItem -LiteralPath $folder -Recurse -File |
  Where-Object { $_.Extension -eq ".doc" -and $_.Name -notlike '~$*' } |
  ForEach-Object {
    $file = $_.FullName
    $target = [IO.Path]::ChangeExtension($file, ".docx")
    if (Test-Path -LiteralPath $target) { Write-Warning "Gibt es schon: $target"; return }
    try {
      $document = $word.Documents.Open($file, $false, $true, $false, "-")
      $document.SaveAs2($target, 16)
      $document.Close($false)
    } catch { Write-Warning "Nicht umgewandelt: $file" }
  }
$word.Quit()
```

Danach liegt jede `.docx`-Datei neben ihrer `.doc`-Datei, und die alten Dateien bleiben, wie sie sind. Eine Datei mit
Passwort wird gemeldet und ausgelassen. Sehen Sie sich zwei oder drei Ergebnisse an, bevor Sie weitermachen.

## Einbringen

[Word-Dateien einbringen](keep-your-department-current.md#word-dateien-einbringen) beschreibt die Seite Schritt für
Schritt. Für ein ganzes Projekt:

1. *Beginnen Sie mit einem Prozess* und seinen zwei oder drei Anweisungen. Lesen Sie sie neben dem Diagramm, korrigieren
   Sie bei Bedarf die Word-Dateien und bringen Sie sie noch einmal ein, mit **Text des vorhandenen Dokuments ersetzen**.
2. *Dann Abteilung für Abteilung.* In einen Import passen bis zu 50 Dateien.
3. *Dann entscheidet jemand über die Vorschläge.* Ein Key-User der Abteilung liest sie nacheinander und gibt sie frei; dann steht
   **Freigegeben von … am …** über den Texten. Oder ein Experte übernimmt die eines Imports zusammen
   ([Die Vorschläge eines Word-Imports zusammen übernehmen](review-and-decide.md#die-vorschläge-eines-word-imports-zusammen-übernehmen));
   dann steht **Übernommen von … am …** darüber, bis die Abteilung sie bestätigt.

Für neue Anweisungen gibt es Word-Vorlagen und eine Seite Anleitung: [Eine Anweisung schreiben, die hilft](write-instructions.md).
Ein neuer Text oder eine kleine Korrektur braucht keine Word-Datei: [Schreiben Sie sie in C4visual](keep-your-department-current.md#eine-anleitung-schreiben-oder-korrigieren).
Sie haben nur Folien oder Bildschirmfotos? Wo der Admin es eingeschaltet hat, [entwirft die KI daraus einen Text](ai-drafts.md#aus-ihren-dateien-einen-entwurf-bekommen).

## Für ein System schreiben, das erst noch kommt

Solange Sie ein neues ERP vorbereiten, gilt die alte Anweisung. Schreiben Sie die neuen deshalb in einem Szenario:

1. Ein Experte [legt ein Szenario an](scenarios.md#ein-szenario-anlegen), für den Go-live, und ändert dort die Systeme der
   Schritte.
2. Öffnen Sie das Szenario in der Liste der Stände und bringen Sie dann Ihre Word-Dateien ein. **Die Dokumente kommen in** nennt
   das Szenario. Bei einem Dokument, das es schon gibt, wählen Sie **Text des vorhandenen Dokuments ersetzen**: Es
   behält seinen Platz beim Schritt, nur sein Text im Szenario ändert sich.
3. Tester und Key-User lesen das Szenario. Auf der Seite eines Dokuments zeigt **Mit main vergleichen**, was sich ändern
   wird.
4. Die Abteilungen überarbeiten ihre Texte im Szenario und geben sie dort frei
   ([Den Überblick behalten, was noch fehlt](#den-überblick-behalten-was-noch-fehlt)). Auf `main` gilt der alte Text weiter.
5. Am Tag des Go-live [schlägt ein Experte das Szenario für main vor](scenarios.md#ein-szenario-für-main-vorschlagen) und übernimmt es. Ab
   dann lesen alle den neuen Text, und der QR-Code auf einem alten Ausdruck führt dorthin.

Korrigiert in der Zwischenzeit jemand den alten Text auf `main`, fragt die nächste
[Aktualisierung des Szenarios](scenarios.md#ein-szenario-aus-main-aktualisieren), welcher der beiden ganzen Texte bleibt.
C4visual mischt nie zwei Texte.

### Den Überblick behalten, was noch fehlt

Im Szenario listet **Betroffene Dokumente** die Arbeitsanweisungen, Testfälle und Systemanleitungen, die die Änderung trifft, jede mit
dem Grund und ihrem Stand ([Welche Anleitungen betroffen sind](scenarios.md#welche-anleitungen-betroffen-sind)).

1. Öffnen Sie die Liste nach jeder Änderung an einem Schritt oder einem System. **Nicht überarbeitet** heißt: Der Schritt ist jetzt ein
   anderer, und der Text ist noch der alte.
2. Wählen Sie eine **Abteilung** und schicken Sie ihren Leuten die Adresse der Seite. Sie enthält Ihre Auswahl, also sehen sie
   ihren eigenen Teil.
3. Ein Key-User öffnet ein Dokument aus der Liste und korrigiert es, oder er bestätigt es mit **Gilt weiterhin**. Nach der Freigabe
   steht in der Zeile **Fertig**. Hat eine Abteilung keinen Key-User, bleibt sie bei **Übernommen**, auch wenn ein Experte den Text bestätigt
   hat: Benennen Sie dort vor dem Go-live einen Key-User.
4. Viele Texte zu überarbeiten? Wo es eingeschaltet ist, macht **Mit KI überarbeiten** in der Zeile einen ersten Entwurf für den neuen Schritt
   ([Einen Text überarbeiten, wenn sich sein Schritt geändert hat](ai-drafts.md#einen-text-überarbeiten-wenn-sich-sein-schritt-geändert-hat)). Jeden davon
   prüft trotzdem ein Mensch.

Die Liste hält nichts auf. Ob Sie mit einer offenen Zeile live gehen, entscheidet das Projektteam.

### Den Testtag vorbereiten

1. Stellen Sie in der Liste die **Art** auf **Testfall**. Darunter sagt **Geänderte Prozesse** zu jedem Prozess, wie viele Testfälle er
   hat. Wo **kein Testfall** steht, entscheiden Sie, ob die Änderung einen wert ist, und schreiben ihn oder
   [lassen sich welche vorschlagen](ai-drafts.md#testfälle-vorschlagen-lassen).
2. Lassen Sie die Testfälle überarbeiten und freigeben wie die Arbeitsanweisungen. Sie beschreiben, was im *neuen* System passieren soll.
3. **Exportieren** speichert die Liste als Excel, mit den Zeilen, die Sie sehen. Ergänzen Sie Spalten für wer was testet und für das
   Ergebnis: C4visual hält keine Testergebnisse fest.
4. Am Testtag öffnet jeder den Testfall im Szenario oder nimmt den Ausdruck mit und vergleicht jeden Schritt mit dem erwarteten
   Ergebnis.
5. Stimmt der *Text* nicht? **Stimmt nicht oder fehlt?** auf seiner Seite sagt es der Abteilung. Stimmt das *System* nicht? Das gehört in
   die Liste Ihres Projekts.

::: tip Mit dem Beispielunternehmen ausprobieren
Im Szenario `scenario/soll-2027` bekommt der Einkauf ein neues ERP. Dort nennt **Betroffene Dokumente** die Arbeitsanweisung *Bestellung
anlegen* und ihren Testfall als **Nicht überarbeitet**. Überarbeitet hat sie noch niemand, das können also Sie tun, von Hand oder
[mit der KI](ai-drafts.md#ein-beispiel-der-einkauf-bekommt-ein-neues-erp). Die Anweisung zur Freigabe
mit Unterschrift fehlt in der Liste: Ihr Schritt bleibt, wie er ist.
:::

### Wenn die Werke nacheinander umstellen

Legen Sie *ein Szenario je Go-live-Termin* an, zum Beispiel *erp-werk-nord-maerz* und *erp-werk-sued-juni*. Jedes enthält
nur, was sich an seinem Tag ändert, und jedes kommt an seinem Tag nach `main`.

- Arbeitet ein Werk noch im alten System und das andere schon im neuen, gelten beide Anweisungen. Machen Sie daraus zwei
  Dokumente mit dem Werk im Namen, *Bestellung anlegen (Werk Süd)*, statt eines Textes mit zwei Hälften.
- Nach dem ersten Go-live aktualisieren Sie das zweite Szenario aus `main`.
- Mit dem letzten Go-live löschen Sie die Dokumente des alten Systems: jedes öffnen, **Bearbeiten** und dann **Dokument löschen** wählen. Das kann ein
  Key-User der Abteilung oder ein Experte.

## Nach dem Import: den alten Ordner schließen

Zwei Kopien sagen bald zweierlei. An dem Tag, an dem die Dokumente auf `main` stehen:

1. Stellen Sie den alten Ordner auf *schreibgeschützt*. Löschen Sie ihn noch nicht.
2. Legen Sie darin einen Link auf die Seite **Anleitungen** ab. Wählen Sie dort vorher Ihre Abteilung: Die Adresse enthält
   Ihre Auswahl.
3. Ersetzen Sie Ausdrucke an der Wand durch neue. Ihr QR-Code öffnet die Version, die heute gilt.

## Wie es weitergeht

- [Eine Anweisung schreiben, die hilft](write-instructions.md): eine Seite, mit Word-Vorlagen.
- [Eine Anleitung lesen und drucken](read-the-architecture.md#eine-anleitung-lesen-und-drucken): für alle, die damit arbeiten.
- [Dokumente und ihre Bilder](../operate/documents.md): für Admins, vor dem ersten Import.

# Dokumente und ihre Bilder

<p class="lead">Für Admins: was vor den ersten Arbeitsanweisungen zu klären ist, wo ihre Texte und Bilder liegen und wie man sie an einem gemeinsamen Terminal liest.</p>

Arbeitsanweisungen, Testfälle und Systemanleitungen sind Texte in Git und Bilder in der Datenbank. Wie die Teams sie
einbringen, steht in [Arbeitsanweisungen einbringen](../use/work-instructions.md).

::: warning Kommen Sie von Version 0.6.0 oder älter?
Drei Dinge beginnen mit dem Upgrade, und keines hat einen Schalter: Key-User geben die Dokumente ihrer Abteilung frei, jeder Leser kann
ohne Namen einen Fehler melden, und C4visual hält fest, wer einen Text geschrieben und wer ihn bestätigt hat. Prüfen Sie *vorher*, wer die Rolle
Key-User hat, und informieren Sie den Betriebsrat. Sobald die neue Version läuft, tragen Sie unter **Administration → Hinweise** ein, wo Leser
Hilfe bekommen. Welche E-Mails beginnen, steht in [E-Mail-Benachrichtigungen](email-notifications.md#was-sich-mit-version-061-ändert).
:::

## Vor dem ersten Import



| Klären | Mit wem | Warum |
|---|---|---|
| Ein Key-User für jede Abteilung mit Dokumenten | Fachbereiche, IT | Ohne ihn kann niemand ihre Texte freigeben, siehe [unten](#wer-einen-text-freigeben-kann) |
| Namen unter den Texten und die Hinweise der Leser | Betriebsrat, Datenschutz | Siehe [unten](#wer-einen-text-freigegeben-hat-sehen-alle) |
| Wo Leser sofort Hilfe bekommen | IT-Hotline, Fachbereiche | Ein Hinweis bekommt keine Antwort: [Hilfe für Leser](customization.md#hilfe-für-leser) |
| Welche Dokumente in der Dokumentenlenkung bleiben | Qualitätsmanagement | Siehe [unten](#was-in-der-dokumentenlenkung-bleibt) |
| Wer bei Prozessen ohne Arbeitsanweisung gewarnt wird | Fachbereiche, IT | Ohne andere Wahl Abteilungen, die schon eine haben: [die Einstellung](customization.md#warnungen-bei-fehlenden-arbeitsanweisungen) |
| Platz für die Bilder | IT-Betrieb | Die Datenbank und jeder ihrer Dumps wachsen mit |
| Wer sich um welche Dokumente kümmert | Fachbereiche, IT | [Wer sich worum kümmert](../getting-started/rollout.md#wer-sich-worum-kümmert) |

### Wer einen Text freigeben kann

| Der Text gehört zu | Wer ihn freigibt | Was darüber steht |
|---|---|---|
| Einer Abteilung mit Key-User | Ihre Key-User, auch eigene Texte | **Freigegeben von … am …** |
| Einer Abteilung ohne Key-User | Niemand. Ein Experte übernimmt und bestätigt ihn | **Übernommen von … am …** |
| Dem Katalog: eine Systemanleitung | Experten und Admins | **Freigegeben von … am …** |

Geben Sie deshalb jeder Abteilung mit Dokumenten mindestens einen Key-User, besser zwei wegen der Urlaubszeit: die Rolle
*Key-User* mit dieser Abteilung ([Rollen und Abteilungen planen](sign-in.md#rollen-und-abteilungen-planen)). Eine eigene Rolle
für das Freigeben gibt es nicht. Wer die Rolle hat, darf schreiben *und* freigeben; wer nicht freigeben soll, darf sie nicht haben.
Ein Experte kann jeden Text übernehmen, aber im Namen der Abteilung gibt nur ein Key-User frei.

Was auf sie wartet, sehen Key-User unter **Zu erledigen** in **Mein Bereich**. Ist E-Mail eingerichtet, bekommen sie außerdem eine
E-Mail, wenn ein Text wartet, und montags eine Zusammenfassung
([wer welche E-Mail bekommt und wann die erste kommt](email-notifications.md#was-sich-mit-version-061-ändert)).

Steht dort, dass sich von einer Version gerade nicht alles lesen lässt, versucht es der Server von selbst wieder. Bleibt es dabei, nennt `docker compose logs c4visual`
den Grund in den Zeilen `texts of a version not looked up` und `open reader reports of a version not looked up`.

### Wer einen Text freigegeben hat, sehen alle

Jedes Dokument zeigt und druckt **den Namen der Person**, die seinen Text freigegeben oder übernommen hat, mit dem Datum.
Alle, die sich anmelden und das Modell lesen dürfen, sehen ihn, und er bleibt, wenn die Person das Unternehmen verlassen
hat. Er sagt, wer hinter einem Text steht, und lässt sich nicht abschalten.

**Freigegeben von … am …** steht dort, wenn ein Key-User der Abteilung den Text angenommen hat. Key-User nehmen einen
Vorschlag an, der nichts als Dokumente ihrer eigenen Abteilung ändert, auch einen, den sie selbst geschrieben haben;
C4visual hält dann beide Namen fest. **Übernommen von … am …** trägt den Namen eines Experten: Der Text gilt, aber die
Abteilung hat noch nicht gesagt, dass er stimmt. So steht es bei den meisten Texten aus der Zeit vor Version 0.6.1, weil
damals nur Experten und Admins Änderungen annahmen. **Zuletzt bestätigt von … am …** nennt, wer zuletzt gesagt hat, dass ein
Text noch stimmt, nachdem sich sein Schritt geändert hatte
([Bestätigen, dass eine Anleitung noch stimmt](../use/keep-your-department-current.md#bestätigen-dass-eine-anleitung-noch-stimmt)).

Sprechen Sie *vor* dem ersten Import mit dem Betriebsrat und nennen Sie den Zweck: Wer eine Anweisung liest, muss wissen,
wer dahintersteht. Diese Namen und Daten speichert C4visual unbefristet:

- wer einen Text *geschrieben* (ab Version 0.6.1) und wer ihn *freigegeben* oder übernommen hat, zu jeder Fassung;
- wer mit **Gilt weiterhin** *bestätigt* hat, dass ein Text noch stimmt, und wann. Die Seite zeigt die letzte Bestätigung.

Daraus geht hervor, wer an welchem Tag an welchem Text gearbeitet hat. Vereinbaren Sie, dass niemand damit die Arbeit einer Person
bewertet. C4visual zählt nichts je Person und führt keine Liste, wer ein Dokument gelesen hat
([Sicherheitsübersicht](security.md#was-wo-gespeichert-ist)).

### Leser melden Fehler ohne ihren Namen

Mit **Stimmt nicht oder fehlt?** sagen alle, die lesen dürfen, dass ein Text falsch ist oder fehlt. Sprechen Sie auch darüber mit dem Betriebsrat.

| Gespeichert | Nicht gespeichert |
|---|---|
| Der Text des Hinweises und ob etwas nicht stimmt oder fehlt | Der Name des Lesers und alles, was zu ihm führt |
| Die Stelle und der Stand, der gelesen wurde | Die Uhrzeit |
| Der Tag | Wer den Hinweis erledigt, verworfen oder weitergegeben hat |

**Erraten lässt sich trotzdem manchmal, wer es war**: an den Worten, oder weil nur drei Leute mit dieser Anleitung arbeiten. Auch hält das Protokoll des Servers fest, wer wann
welche Seite geöffnet hat; ein Admin, der darauf achtet, könnte es herausfinden ([In einem Hinweis eines Lesers](running.md#in-einem-hinweis-eines-lesers)). Sagen
Sie das offen, wenn Sie es einführen. Den Text lesen die Key-User der Abteilung und alle Experten und Admins; alle anderen sehen nur, dass ein Hinweis
offen ist. Ein geschlossener Hinweis wird nach 90 Tagen gelöscht; ältere Sicherungen der Datenbank enthalten ihn noch. Löscht jemand einen Hinweis
endgültig, hält das Protokoll fest, wer es war, aber nicht den Text.

### Was in der Dokumentenlenkung bleibt

C4visual hat Versionen und Freigaben, ist aber **kein System zur Dokumentenlenkung**: keine Dokumentnummern, keine
Ablaufdaten, keine Lesebestätigungen, keine Schulungsnachweise, keine elektronischen Unterschriften. Verlangt eine Norm,
ein Kunde oder eine Behörde das, bleibt das Dokument in dem System, das Sie dafür haben, und C4visual verlinkt es.

## Namen in Texten und Bildern

| | Ein Text | Ein Bild |
|---|---|---|
| Wo er oder es liegt | In Git, mit jeder Version | In der Datenbank, einmal je Inhalt |
| Endgültig löschen | Nicht möglich: Git behält seine Geschichte, und ebenso Klone und Spiegelung | **Administration → Bilder**, „Endgültig löschen“; dasselbe Bild wird danach abgelehnt |
| Alte Sicherungen | Enthalten ihn | Enthalten es, bis sie ersetzt sind |

- Schreiben Sie *Rollen statt Namen* in die Texte: die Einkaufsleitung, nicht eine Person. Der Import erinnert vor dem
  Senden daran.
- Machen Sie Bildschirmfotos im *Testsystem* oder mit erfundenen Daten. C4visual entfernt Ort, Gerät und Autor aus einer
  Bilddatei, aber nicht, was das Bild zeigt.
- Word-Dateien, die gerade eingebracht werden, bleiben höchstens 24 Stunden, nur für diese Person.

Was zu tun ist, wenn jemand die Löschung seiner Daten verlangt, steht unter
[Personenbezogene Daten](running.md#personenbezogene-daten).

## Bilder und ihre Grenzen

Das größte einzelne Bild (10 MB) und alle zusammen (2000 MB) sind zwei Einstellungen:
[Bilder von Dokumenten](customization.md#bilder-von-dokumenten). **Administration → Bilder** zeigt, wie voll der Speicher
ist, und lässt Sie Bilder löschen, die heute kein Dokument nennt, auch nicht in einem archivierten Szenario (es lässt sich wiederherstellen), und
die vor mindestens 30 Tagen zuletzt hochgeladen wurden. Einer älteren Fassung eines Textes können dann ihre Bilder fehlen. Ein übliches Bildschirmfoto braucht 50 bis 300 KB, in
2000 MB passen also mehrere tausend.

Ist der Speicher voll, werden neue Bilder abgelehnt, und alles andere geht weiter.

Die Bilder von [Wissensquellen](customization.md#wissensquellen) haben eine eigene Grenze (3000 MB) und eigene Listen: Wählen Sie oben auf der Seite
„Wissensquellen“. Sie zählen nicht zu den 2000 MB, aber die Datenbank und ihre Dumps wachsen auch mit ihnen.

## Das Archiv der Dokumente, neben der Sicherung

Ein Experte lädt alle Dokumente eines Stands mit ihren Bildern herunter: Architektur, „Katalog exportieren“, „Dokumente
mit Bildern (.zip)“. Darin liegen Textdateien (`.md`) mit den Bildern daneben, die sich ohne C4visual öffnen lassen.

- *Gut dafür:* bei einem Ausfall lesen, einem Prüfer einen Stand übergeben, den Stand eines Go-live aufheben.
- *Kein Ersatz für die Sicherung:* Es enthält keine Geschichte, keine Freigaben, keine Prozesse und keine Wissensquellen und lässt sich nicht
  wieder einbringen. Die [Sicherung](backup.md) braucht beide Hälften, das Repository und die Datenbank: Ohne die Datenbank
  kommen die Texte ohne ihre Bilder zurück und ohne die Angabe, wer sie freigegeben hat.

Damit die Anweisungen bei einem Ausfall zur Hand sind, laden Sie das Archiv einmal im Monat herunter und legen es dorthin,
wo die Schichtleitungen es erreichen.

## Ein Lesekonto für ein gemeinsames Terminal

An einem Terminal im Lager oder in der Fertigung meldet sich niemand für einen Blick auf eine Anweisung an. Geben Sie dem
Terminal ein eigenes Konto:

1. Legen Sie es mit der Rolle *Betrachter* an und mit keiner weiteren, eines je Terminal, zum Beispiel `terminal-lager`.
   Bei [lokalen Konten](sign-in.md#ohne-firmen-login) mit „Konto anlegen“, bei einem Firmen-Login als gewöhnliches Konto
   in der Gruppe für Betrachter.
2. Melden Sie sich einmal am Terminal an, öffnen Sie „Anleitungen“, wählen Sie die Abteilung und machen Sie diese Seite zur
   Startseite des Browsers. Der Browser merkt sich die Auswahl.
3. Eine Anmeldung hält 12 Stunden. Für ein Terminal darf es länger sein: [Sitzungen](customization.md#sitzungen). Die
   Einstellung gilt für alle, wägen Sie sie also gegen gemeinsam genutzte Bürorechner ab.

::: warning Was ein Betrachter kann
Ein Betrachter ändert nichts am Modell, liest es aber *ganz* und darf Kommentare zu Prozessen schreiben, die dann den
Namen des Terminals tragen. Hinweise mit **Stimmt nicht oder fehlt?** tragen keinen Namen, dafür eignet sich das Terminal also gut. Beschränken Sie den Browser auf die Adresse von C4visual (Kioskmodus), und nutzen Sie das Konto
nirgendwo sonst.
:::

Ein Ausdruck braucht kein Terminal: Sein QR-Code öffnet die heute gültige Version auf jedem Telefon, das C4visual
erreicht und dessen Besitzer sich anmeldet.

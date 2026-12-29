# Wenn etwas nicht klappt

<p class="lead">Für die Arbeit in der App, nicht als Anleitung zur Server-Reparatur: was Sie prüfen, wenn Ihnen der Zugriff fehlt, eine Aktion fehlt oder abgelehnt wird, ein Interview oder eine Sitzung im Weg ist oder eine Landschaft leer bleibt, und was Sie der IT mitteilen.</p>

Hintergründe stehen unter [Häufige Fragen](faq.md).

::: tip Die Hilfe öffnet sich neben Ihrer Arbeit
**Hilfe** im Kontomenü öffnet die installierten Anleitungen in einem neuen Tab; Ihre Arbeit in der
App bleibt also, wie sie ist. In der Navigation der Hilfe steht diese Seite unter *Nutzen*.
:::

## Ich kann mich anmelden, habe aber keinen Zugriff auf das Unternehmen

Eine Person ohne Rolle landet unter **Meine Interviews**. Ohne eigene Einladungen oder Historie
steht dort, dass dem Konto noch keine Rolle zugewiesen ist; ein Link in den Arbeitsbereich zeigt
**Kein Zugriff**. Bitten Sie die IT, die Rollen-Zuordnung oder die direkte Rolle zu prüfen. Eine
Einladung zum Interview gibt nur den Zugriff auf dieses Interview und seinen Vorschlag. Die
[Anmeldeanleitung](../operate/sign-in.md#die-erste-anmeldung-prüfen) der IT erklärt die Prüfung.

Meldet die lokale Anmeldung, dass der Browser die Sitzung nicht behalten hat, verwenden Sie die
korrekte HTTPS-Adresse des Unternehmens. Schwächen Sie nicht die Cookie-Einstellungen des Browsers
ab. Die IT prüft öffentliche Adresse und Proxy nach der
[Installationsanleitung](../operate/reverse-proxy.md).

## Ich sehe kein Formular oder keine Aktion zum Speichern

Prüfen Sie Stand und Ansichtsmodus:

- Ein Snapshot oder ein schreibgeschütztes Beispiel lässt sich nicht bearbeiten.
- Der Modus **Management** blendet die Eingaben aus; die Modi **Key-User** und **Expert** zeigen nur
  die Aktionen, die Ihre Rolle erlaubt.
- Ein Key-User schlägt Änderungen für seine Abteilungen vor, nicht für den Katalog oder andere
  Bereiche.

Siehe [Key-User-Leitfaden](keep-your-department-current.md) und
[den Plan und frühere Stände](read-the-architecture.md#den-plan-oder-einen-früheren-stand-ansehen).

## Eine Seite oder ein Eintrag im Menü fehlt

Eine Anleitung nennt eine Seite, eine Schaltfläche oder ein Formular, das Sie nicht haben? Vielleicht hat Ihr Unternehmen diesen
Bereich ausgeschaltet: Wertströme, Kennzahlen und Berichte, Fähigkeiten, Kommentare an Prozessen oder Wissen zu Systemen. Ein
alter Link auf eine solche Seite sagt das. Gelöscht ist nichts. Ein Admin kann den Bereich wieder einschalten
([Funktionen ein oder aus](../operate/customization.md#funktionen-ein-oder-aus)).

## Ein Vorschlag, Speichern oder Import wurde abgelehnt

Behalten Sie die Meldung und, falls angezeigt, den Diagnosecode: In die Suche getippt (<kbd>Strg K</kbd>), führt er zu dem, was er heißt und wie Sie
den Befund beheben. Prüfen Sie dann, was sich geändert hat:

| Was die Ablehnung sagt | Was Sie tun |
|---|---|
| Ein Verweis fehlt oder ist mehrdeutig | Korrigieren Sie den genannten Eintrag. Ein ähnlich geschriebener Name bezeichnet nicht unbedingt dasselbe Element. |
| Der Zielstand wurde geändert | Lesen Sie die Erläuterung zum Aktualisieren und prüfen Sie die neue Vorschau vor dem erneuten Senden. Bewahren Sie währenddessen ungespeicherten Text auf. |
| Eine Rollen- oder Abteilungsgrenze | Fragen Sie den zuständigen Key-User oder Experten. Ein anderer Ansichtsmodus gibt keine zusätzlichen Rechte. |
| Die Importdatei wurde geändert | Prüfen Sie sie erneut: Die Vorschau einer Datei gibt keine andere frei. Eine neue Installation kann mit dem Systemblatt beginnen, das Abteilungen und Standorte nennen darf; prüfen Sie seine Vorschau, statt vorher unnötig einen Arbeitsbereich per Kommandozeile anzulegen. |

Siehe [Vorschlagsweg](keep-your-department-current.md#wie-eine-änderung-zum-vorschlag-wird),
[Prüfung](review-and-decide.md), [Speichern im Editor](../model/expert-tools.md#speichern-oder-als-vorschlag-speichern) und
[den Import](../model/import.md).

## Eine Word-Datei oder ein Bild wurde abgelehnt

Die Meldung nennt den Grund. Das sind die häufigsten:

| Was sie sagt | Was Sie tun |
|---|---|
| Eine Datei einer alten Word-Version (`.doc`) | Öffnen Sie sie in Word und speichern Sie sie als `.docx`. Für einen ganzen Ordner gibt es [ein Skript](work-instructions.md#einen-ordner-mit-doc-dateien-umwandeln). |
| Mit einem Passwort geschützt, oder sie enthält Makros | Entfernen Sie das Passwort, oder speichern Sie sie als Word-Dokument ohne Makros. |
| Kein lesbarer Text | Der Text steht in Textfeldern. Schreiben Sie ihn direkt auf die Seite. |
| Die Datei oder das Bild ist zu groß | Verkleinern Sie die Bilder oder schneiden Sie sie zu. Nennt die Meldung eine Grenze in MB, kann Ihr Admin sie erhöhen. |
| Der Speicher für Bilder ist voll | Da hilft nur ein Admin: [Bilder und ihre Grenzen](../operate/documents.md#bilder-und-ihre-grenzen). |

## Unter **Wissen** finde ich nichts, oder eine Datei wird nicht gelesen

- Ohne den Wissens-Container geht die Suche nur nach Wörtern, und eine deutsche Frage findet kaum eine
  englische Seite: Suchen Sie mit einem Wort in der Sprache der Quelle.
- Tabellen und Spalten zeigt nur der Modus **Expert**. Eine Seite, die nur ein Bild ist, findet die Suche nicht.
- Neue Dateien und Wikis kommen nur herein, solange der Wissens-Container verbunden ist. Ein Admin sieht das
  unter **Administration**, **Wissens-Container** ([Wenn es nicht klappt](../operate/knowledge-container.md#wenn-es-nicht-klappt)).

## Ich finde **Freigeben** nicht

**Freigeben** steht nur an einem Vorschlag, der nichts als Dokumente Ihrer eigenen Abteilung ändert, und nur ohne Konflikt. Fehlt es, sagt eine Zeile
unter dem Titel, warum: Jemand anderes entscheidet, es gibt einen Konflikt, oder Sie müssen oben in den Modus **Key-User** wechseln. Außerdem brauchen Sie die Rolle Key-User für diese Abteilung: Fragen Sie Ihren Admin
([Eine Anleitung freigeben](keep-your-department-current.md#eine-anleitung-freigeben)).

## Das Interview ist nicht verfügbar oder gehört einem anderen Tab

- Die IT muss den Assistenten einschalten, bevor ein neues Interview beginnen kann.
- Die Abteilung muss erfasst sein. Ein Experte oder ein Admin lädt ein bekanntes Konto ein oder die
  E-Mail-Adresse der Firmenanmeldung der Person: Diese Einladung wartet unter **Warten auf erste
  Anmeldung**, bis sich die Person zum ersten Mal mit dieser Adresse anmeldet.
- Lesen Sie vor dem Beginn den aktuellen Datenhinweis.
- Gehört das Interview einem anderen Tab, nutzen Sie die angezeigten Möglichkeiten zum Mitlesen
  oder Übernehmen; senden Sie dieselbe Antwort nicht mehrfach in beiden Tabs.
- Ein gesendetes Interview bleibt gesendet: Eine Rückfrage beantworten Sie im Gespräch des
  Vorschlags.

Siehe [Interview-Leitfaden](interview.md).

## Während der Bearbeitung ist die Sitzung abgelaufen

Melden Sie sich über den angebotenen Anmeldeweg erneut an. Löschen Sie nicht als erste Maßnahme den
Speicher des Browsers. Der Editor kann für dieselbe Person einen lokalen Entwurf behalten; eine
ausdrückliche Abmeldung entfernt deren Entwürfe nach der Bestätigung, die sie verlangt. Siehe
[Entwürfe und schreibgeschützte Stände](../model/expert-tools.md#entwürfe-und-nur-lesbare-stände).

::: warning Wenn das Speichern fehlgeschlagen ist
Meldet die Seite eine fehlgeschlagene Speicherung, bewahren Sie Text und Meldung für die IT auf.
:::

## Eine Landschaft ist leer oder ihre Zeichnung ist fehlgeschlagen

Prüfen Sie Stand, Filter und eingeklappte Gruppen. Szenario, Snapshot und Demo können ein anderes
Modell enthalten. Entfernen Sie nur die Filter, die Sie entfernen möchten. Bei einem Layout-Fehler
helfen die angebotenen Filter-, Einklapp- und Wiederholen-Aktionen; sie ändern das Modell nicht.
Schlägt derselbe Fall weiter fehl, geben Sie der IT Stand, Ansichtsmodus und aktive Filter, mit der
Fehlermeldung. Siehe [die Unternehmenslandschaft](read-the-architecture.md#mit-der-unternehmenslandschaft-beginnen).

## Die Hilfe ist Englisch oder ein Verweis ist nicht verfügbar

Die Leitfäden und die Diagnosen gibt es auf Deutsch und Englisch, die anderen Referenzseiten nur auf Englisch. Eine solche
Seite zeigt die deutsche Hilfe in ihrem eigenen deutschen Rahmen, mit dem Hinweis, dass der
Text englisch ist; der Sprachwechsel führt zur anderen Fassung eines Leitfadens.

Die installierten Leitfäden und Bilder brauchen kein Internet. Ein externer Verweis kann weiterhin
Internetzugang erfordern, ebenso ein Link auf eine interne Projektseite oder eine Datei außerhalb
der Leitfäden: Er öffnet diese Datei im öffentlichen Repository auf GitHub.

## Was sollte ich der IT mitteilen?

Beschreiben Sie Aktion, Stand, Ansichtsmodus, die sichtbare Meldung oder den Code und ob der Fall
erneut auftritt. **Über C4visual** im Kontomenü zeigt Version und Commit des Builds; nennen Sie
beides, wenn Sie die IT um Hilfe bitten.

::: warning Was nicht hineingehört
Teilen Sie Bilder und Modellinhalte nur über den im Unternehmen vereinbarten Weg. Fügen Sie nie
Passwörter, API-Tokens, Browser-Cookies oder private Interviewantworten bei.
:::

## Wie es weitergeht

- [Häufige Fragen](faq.md): Rechte, Vorschläge, KI, Import und Export.
- [Den eigenen Bereich pflegen](keep-your-department-current.md): wie eine Änderung zum Vorschlag
  wird.
- [Das Abteilungsinterview](interview.md): von der Einladung bis zum Vorschlag.

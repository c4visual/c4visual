# Eine Demo für Ihr Team vorbereiten

<p class="lead">Richten Sie das Beispielunternehmen für eine Teamübung ein, bevor Sie seine Adresse an die Leserinnen und Leser des Rundgangs weitergeben.</p>

Leser außerhalb der IT brauchen für den [Rundgang](../getting-started/tour.md) die Adresse und
ihre Konten, nicht Node oder pnpm. Wählen Sie eine dieser drei Varianten; führen Sie nie eine Übung
durch, die über echte Unternehmensdaten schreibt. Für einen Blick auf einem Rechner genügt der
[Schnellstart](../getting-started/quick-start.md): eine Datei, das Beispielunternehmen und eine
Anmeldung je Rolle, ohne Checkout.

In jeder bringt das Beispielunternehmen seine Dokumente mit: Arbeitsanweisungen, zwei Testfälle und eine Anleitung zu seinem ERP, neun davon mit Text
und Bildern. Zu drei Systemen hat es auch [Wissensquellen](customization.md#wissensquellen), alle erfunden: zum ERP das Wiki des Herstellers und die Liste aller Tabellen, zum MES ein Handbuch als PDF, zum CRM Schulungsfolien. Das Laden legt
Bilder, Seiten und Tabellen in die Datenbank, ohne den Wissens-Container. Die schreibgeschützte Demo neben echten Daten hat keine Wissensquellen.

Vier der Anweisungen sind freigegeben, damit Sie beides sehen: **Freigegeben von Einkauf (Beispielunternehmen)**. Hinter diesen Freigaben steht kein Mensch. Es gibt sie nur in einem
Beispielunternehmen, das mit 0.6.4 oder später geladen wurde, und nie in der schreibgeschützten Demo neben echten Daten. Die Systemanleitung *ERP: bekannte Fehlermeldungen*
gehört der IT und keiner Abteilung. In einem Beispielunternehmen, in das Sie schreiben können, steht sie als freigegeben von der Person da, die es geladen hat, denn was ein Admin einbringt, gilt als Wort der IT; gelesen hat sie niemand für Sie.

## Deutsch oder Englisch

Das Beispielunternehmen gibt es auf Deutsch und auf Englisch (ab 0.6.7). Es ist dasselbe Unternehmen: dieselben IDs, Verknüpfungen, Befunde und Zahlen, mit anderen
Namen, Anleitungen, Bildern und Wissensquellen. Die Namen von Tabellen und Spalten sind in beiden deutsch, wie in der Datenbank eines deutschen
Unternehmens. Wer es lädt, wählt:

- *In einer leeren Installation:* **Beispielunternehmen laden** fragt nach der **Sprache des Beispielunternehmens**. Die Sprache der Oberfläche ist vorausgewählt.
- *Neben den eigenen Daten:* **Beispielunternehmen daneben laden** unten in der Stand-Auswahl fragt dasselbe.
- *Aus einem Checkout:* `pnpm demo up --language en`.

Danach lässt sich die Sprache nicht mehr ändern; DE / EN oben schaltet nur die Oberfläche um. **Haben Sie das deutsche mit einer früheren Version geladen**,
ändert ein Upgrade nichts daran. Das englische bekommen Sie, indem Sie es schreibgeschützt daneben laden: Klicken Sie oben links auf `main`, dann auf
**Beispielunternehmen daneben laden** und **Englisch**. Eine Installation, die die schreibgeschützte Demo schon hat, behält diese. Für ein englisches zum
Schreiben beginnen Sie mit einer leeren Installation.

## Eine eigene, vorbereitete Demo aus einem Checkout

Diese Variante liefert die benannten Demonstrationskonten, vorbereitete Vorschläge und ein
Interview für den vollständigen Rundgang. Die Teilnehmenden melden sich auf der eigenen
Anmeldeseite von C4visual mit [lokalen Konten](sign-in.md) an (es ist kein
Firmen-Login eingerichtet). Das vorbereitete Interview lief gegen einen Ersatz für das SDK, nicht
gegen einen kostenpflichtigen KI-Aufruf; danach ist der KI-Assistent wieder aus.

Ohne weitere Angabe kommt das Beispielunternehmen auf Deutsch: `pnpm demo up --language en` richtet es auf Englisch ein, mit seinen
Vorschlägen und seinem Interview. Das erste `up` entscheidet, und eine andere Sprache braucht ein Zurücksetzen.

Voraussetzungen: Docker mit Compose v2, Node 24 oder neuer, pnpm über `corepack enable` und ein
Checkout dieser Quellversion. Führen Sie im Repository aus:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo up
pnpm demo status
```

Die Ausgabe nennt die Adresse (normalerweise <http://127.0.0.1:4100>) sowie Benutzername und
Passwort jedes Rollenkontos; die Passwörter werden für diese Installation erzeugt. Geben Sie dem
Team diese Adresse und die Übungskonten über den üblichen Kanal Ihres Unternehmens. Eine
localhost-Adresse funktioniert nur auf diesem Rechner. Die Ausgabe nennt außerdem einen
Einrichtungs-Administrator (`setup`): den Notfall-Administrator aus der Umgebung, mit dem sich
`pnpm demo` anmeldet, um die Konten anzulegen; der Rundgang verwendet ihn nicht.

Das eigene Compose-Projekt heißt `c4visual-demo`. Seine Ports für App und Mock-SDK sind 4100/4101,
getrennt von der CI. Seine Schlüssel und die Passwörter der Konten bleiben in `~/.c4visual-demo`,
bis zum Zurücksetzen. Ein späteres `up` lässt das gespeicherte Modell und die Konten, wie sie sind.
Das erste `up` legt die Konten an, befüllt das Unternehmen und führt das vorbereitete Interview mit
dem SDK-Ersatz durch. Eine Demo, die eine frühere Version mit ihrer Test-Anmeldung eingerichtet
hat, verlangt zuerst `pnpm demo down --reset`.

Anhalten, ohne die Daten der Demo zu löschen:

```sh
pnpm demo down
```

Um diese Wegwerf-Demo zu verwerfen und frisch zu beginnen, verwenden Sie `pnpm demo down --reset`
und dann `pnpm demo up`. Das Zurücksetzen löscht die Daten der eigenen Demo; sichern Sie vorher,
was Sie behalten möchten.

## Eine frische Testinstallation

Ein Administrator kann [C4visual installieren](install.md) und die Aktion für das
Beispielunternehmen in der leeren Landschaft verwenden. Sie steht nur zur Verfügung, wenn es keine
Repository-Refs und keine eingerichtete Push-Spiegelung gibt. Sie schreibt Unternehmen, Snapshot
und Szenario in das eigene Repository der Installation, dauerhaft in dessen Historie. Sie legt
weder die Rollenkonten der eigenen Demo noch deren vorbereitete Vorschläge und Interview an.

Legen Sie Konten an oder verwenden Sie den Identity Provider des Unternehmens, wie unter
[Anmeldung und Rollen](sign-in.md) beschrieben. Soll diese Testinstallation zu einer
echten Unternehmensinstallation werden, folgen Sie **Neu beginnen** in
[C4visual installieren](install.md#installieren), mit einer vorherigen Sicherung für alles, was
wichtig ist. Es gibt keine Aktion zum Entfernen der Demo, die die Historie löscht.

## Schreibgeschützt neben einem bestehenden Unternehmensmodell

Ein Administrator kann die Demo über die Fußzeile der Stand-Auswahl neben echte Refs laden. Das legt
`demo/main`, `demo/ist-2026-q3` und `demo/soll-2027` an; keine gewöhnliche Ref wird überschrieben.
Diese Refs sind schreibgeschützt: Niemand bearbeitet sie oder schlägt ihre Änderungen vor, und
git-Clones und die Spiegelung lassen sie aus. Es gibt keine Aktion zum Entfernen. Siehe
[die Anleitung zur Anpassung](customization.md).

Nutzen Sie diese Variante, um die Ansichten zu erklären. Die Schreibübungen des Rundgangs brauchen
stattdessen eine schreibbare Wegwerf-Testinstallation. Laden Sie die Sprache,
die Ihre Leser brauchen, denn sie bleibt, und geben Sie ihnen die Adresse der Demo-Ref.

Weiter: Geben Sie dem Team den [Rundgang](../getting-started/tour.md) oder seine [englische Fassung](../../getting-started/tour.md);
jeder gehört zum Beispielunternehmen in seiner Sprache. Für Ihr eigenes Unternehmen
nutzen Sie [die Prüfpunkte der Einführung](../getting-started/rollout.md).

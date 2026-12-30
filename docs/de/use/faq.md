# Häufige Fragen

<p class="lead">Kurze Antworten für alle, die C4visual verwenden: wo Sie beginnen, was ein Ansichtsmodus und ein Vorschlag ändern, ob Sie KI brauchen, was Sie importieren und exportieren können und warum eine Seite auf Englisch ist.</p>

Wenn eine Aktion fehlschlägt, lesen Sie zuerst [Wenn etwas nicht klappt](troubleshooting.md).

::: tip Wo Sie diese Seite finden
Öffnen Sie **Hilfe** im Kontomenü oder mit der Befehlspalette. In der Navigation der Hilfe steht
diese Seite unter *Nutzen*.
:::

## Wie beginnen wir mit unserem eigenen Unternehmen?

Wählen Sie eine nützliche Frage und einen Pilotbereich. Folgen Sie dann
[Vom leeren System zum Unternehmensmodell](../getting-started/rollout.md). Ein Experte kann eine
Systemliste direkt in eine leere Installation importieren. Ein Upload per Kommandozeile ist eine
Alternative, kein nötiger Schritt davor.

## Gibt mir ein Ansichtsmodus mehr Rechte?

Nein. Die Modi **Management**, **Key-User** und **Expert** verändern, wie viele Einzelheiten die
Ansicht zeigt. Rolle und Abteilungszuordnung bestimmen, was der Server erlaubt: Auch im Modus
**Expert** darf ein Betrachter keine Änderungen speichern. Siehe
[Ansichtsmodi](read-the-architecture.md#wählen-wie-viel-detail-sie-sehen) und
[Rollen](../operate/sign-in.md#die-vier-rollen).

## Warum sehe ich andere Bereiche, darf aber nur meinen eigenen ändern?

| Wer | Liest | Ändert |
|---|---|---|
| Eine Person mit einer App-Rolle | Das Unternehmensmodell | Was die Rolle erlaubt |
| Ein Key-User | Das Unternehmensmodell | Vorschläge nur für die eigenen Abteilungen; direkt den Status der Prozesse und die Freigabe der Anleitungen der eigenen Abteilungen |
| Eine zum Interview eingeladene Person ohne Rolle | Nur ihr eigenes Interview | Nur den Vorschlag dieses Interviews, soweit erlaubt |

Siehe [Key-User-Leitfaden](keep-your-department-current.md) und
[Interview-Leitfaden](interview.md).

## Veröffentlicht das Senden eines Vorschlags die Änderung?

Nein. Das Senden legt einen Vorschlag an oder aktualisiert ihn; ein Experte prüft und führt ihn in
das gemeinsame Modell zusammen. Ändert er nichts als Dokumente einer Abteilung, darf ihn auch ein Key-User der Abteilung
freigeben. Eine Rückfrage beantworten Sie im Gespräch des Vorschlags. Die
Antwort nach einem Interview öffnet weder das gesendete Interview erneut noch gibt sie Dateirechte
zurück. Siehe [Vorschläge verfolgen](keep-your-department-current.md#ihre-vorschläge-verfolgen) und
[nach dem Interview](interview.md#nach-dem-senden).

## Warum steht über einer Anleitung **Übernommen** und nicht **Freigegeben**?

Ein Experte hat den Text angenommen, und aus der Abteilung hat noch niemand gesagt, dass er stimmt. Arbeiten Sie trotzdem danach. Ein Key-User der
Abteilung öffnet ihn und wählt **Gilt weiterhin**; dann steht **Freigegeben von … am …** darüber. In einer Abteilung ohne Key-User bleibt es bei
**Übernommen** ([Was eine Freigabe sagt](keep-your-department-current.md#was-eine-freigabe-sagt)).

## Warum gibt es plötzlich Warnungen zu fehlenden Arbeitsanweisungen?

Ihre Abteilung hat ihre erste Arbeitsanweisung. Von da an nennt C4visual ihre anderen Prozesse auf einem Wertstrom, die noch keine haben. Oder ein Admin hat **Immer**
gewählt. Ein Upgrade allein bringt keine solchen Warnungen. Ein Admin kann das für das Unternehmen oder für eine Abteilung ändern
([Warnungen bei fehlenden Arbeitsanweisungen](../operate/customization.md#warnungen-bei-fehlenden-arbeitsanweisungen)).

## Warum bekomme ich keine Antwort auf meinen Hinweis?

Weil C4visual nicht speichert, von wem er ist. Steht die Zeile über offene Hinweise nicht mehr auf der Seite,
ist der Hinweis erledigt. Brauchen Sie jetzt Hilfe, steht vielleicht im Dialog, wo es sie gibt
([Sagen, dass etwas nicht stimmt oder fehlt](read-the-architecture.md#sagen-dass-etwas-nicht-stimmt-oder-fehlt)).

## Brauchen wir KI, um das Unternehmen zu modellieren?

Nein. Formulare, Prozess-Editor, Tabellen-Import und Architekturdateien funktionieren ohne den
Assistenten, Anweisungen und Testfälle ebenso. Für Interviews und [Entwürfe von Texten](ai-drafts.md) muss er eingeschaltet sein, für die Entwürfe mit einem eigenen Schalter. Lesen Sie vor dem Beginn den Datenhinweis;
er erklärt, was übertragen wird und welche Aufbewahrung eingestellt ist. Die
[Einrichtung](../operate/ai-assistant.md) übernimmt die IT, nicht die Person im Fachbereich.

## Gilt, was unter **Wissen** steht, und brauchen wir dafür einen zweiten Container?

Es gelten die eigenen Dokumente Ihres Unternehmens. Handbücher, Wikis und Tabellenlisten von anderen stehen
darunter und sagen, von wem sie sind: **Vom Hersteller**, zum Beispiel. Sie zu lesen und nach Wörtern zu durchsuchen braucht keinen zweiten
Container, neue einzubringen und nach Sinn zu suchen schon
([Der Wissens-Container](../operate/knowledge-container.md#brauchen-sie-ihn)). Keine Suche geht an einen
KI-Anbieter, und ein KI-Client liest eine Quelle erst, wenn jemand dafür Ja gesagt hat
([Wissen über Ihre Systeme](../model/knowledge-sources.md)).

## Was heißt ein Befund, und hält er uns auf?

Klicken Sie im Modus **Key-User** oder **Expert** auf seinen Namen: Dort steht, was er heißt, warum er wichtig
ist und wie Sie ihn beheben. Abgelehnt wird nur eine Änderung, die einen neuen Fehler mitbringt; Warnungen und
Hinweise halten nichts auf ([Die Befunde abarbeiten](read-the-architecture.md#die-befunde-abarbeiten)).

## Können wir Visio-, draw.io- oder Structurizr-Diagramme importieren?

Für diese Formate gibt es in dieser Version keinen direkten Import. Nutzen Sie die Diagramme als
Gesprächsgrundlage und übertragen Sie Bestände über die Excel-/CSV-Vorlage oder
Architekturdateien. C4visual leitet daraus die Ansichten ab. Siehe
[Tabellen-Import](../model/import.md).

## Können wir PDF oder PowerPoint exportieren?

PDF ja, PowerPoint noch nicht. **Exportieren** im Kopf einer Ansicht speichert ein Diagramm als SVG,
PNG oder PDF und eine Tabelle als CSV oder Excel; ein SVG oder PNG setzen Sie auf eine Folie. Mit
Links auf denselben Stand können Sie dasselbe Modell gemeinsam besprechen. Siehe
[Ein Bild oder eine Tabelle in einen Bericht übernehmen](read-the-architecture.md#ein-bild-oder-eine-tabelle-in-einen-bericht-übernehmen).

## Können wir das Beispielunternehmen entfernen und neu beginnen?

Beim Laden in eine leere Installation kommt das Beispiel in die Repository-Historie. Es gibt keine
Aktion, die es entfernt. Bitten Sie die IT, neu zu beginnen, wie es die
[Installationsanleitung](../operate/install.md#installieren) beschreibt, mit einer Sicherung davor, falls etwas
erhalten bleiben soll.

Das schreibgeschützte Beispiel neben Ihren Daten ersetzt Ihr Modell nicht; auch dafür gibt es keine
Aktion zum Entfernen. Für eine Übung im Team verwenden Sie eine eigene
[Demo-Installation](../operate/demo.md).

## Warum kann ich meinen Vorschlag nicht senden?

Lesen Sie den Grund der Ablehnung. Fehlende Verweise, ein geänderter Zielstand und eine
Abteilungsgrenze brauchen unterschiedliche Korrekturen; derselbe erneute Versuch behebt sie nicht.
Siehe [Vorschlagsweg](keep-your-department-current.md#wie-eine-änderung-zum-vorschlag-wird) oder
[Interview prüfen und senden](interview.md#prüfen-und-senden).

## Warum ist eine Seite auf Englisch?

Die Leitfäden und die [Diagnosen](../reference/diagnostics.md) gibt es auf Deutsch und Englisch; die anderen Referenzseiten (die Sprache, die
Kommandozeile, die Konfiguration und das Glossar) nur auf Englisch. Die Hilfe öffnet
den Leitfaden Ihres Ansichtsmodus in der Sprache Ihrer Oberfläche, und ihr Sprachwechsel führt zur
anderen Fassung einer Seite. Eine englische Referenzseite zeigt die deutsche Hilfe in ihrem eigenen deutschen
Rahmen, mit dem Hinweis, dass der Text englisch ist.

Hilfeseiten und Bilder gehören zu dieser Installation und funktionieren ohne Internet; externe
Verweise können weiterhin Internetzugang benötigen.

## Wie es weitergeht

- [Wenn etwas nicht klappt](troubleshooting.md): was Sie prüfen, wenn eine Aktion fehlschlägt.
- [Vom leeren System zum Unternehmensmodell](../getting-started/rollout.md): die Reihenfolge der
  Arbeit bei der Einführung.
- [Die Unternehmensarchitektur lesen](read-the-architecture.md): die Ansichten und wie Sie sie
  lesen.

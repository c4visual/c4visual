# Öffentlicher Demo-Modus

<p class="lead">Eine Installation, in der sich jeder ohne Anmeldung umsehen kann: das Beispielunternehmen, nur lesend.</p>

`C4V_PUBLIC_DEMO=true` macht aus einer Installation eine öffentliche Demo: Wer ihre Adresse öffnet,
sieht sich ohne Anmeldung im Beispielunternehmen Muster Antriebstechnik um und kann nichts ändern
([ADR-0037](../../adr/0037-public-read-only-demo.md)). Nutzen Sie sie, um Kolleginnen und Kollegen
C4visual zu zeigen, ohne Konten zu vergeben.

Eine öffentliche Demo ist eine eigene Installation. Sie steht nie neben Unternehmensdaten: Der
Server verweigert in diesem Modus den Start auf allem außer dem Beispielunternehmen. Um C4visual
auf dem eigenen Rechner auszuprobieren, ist der [Schnellstart](../getting-started/quick-start.md)
der kürzere Weg.

## Was Besucher bekommen

- **Ein Banner auf jeder Seite:** „Öffentliche Demo:“ und „Beispielunternehmen, nur lesen“, mit
  einem Link zum Repository von C4visual.
- **Jede Ansicht des Beispielunternehmens:** die Landschaft, die Prozesse, die Stammdaten-Karte und
  -Matrix, die Fähigkeiten, die Anleitungen mit ihren Bildern, was andere über seine Systeme geschrieben haben, die Diagnosen, `main`, das Szenario `scenario/soll-2027` und den
  Snapshot `snapshot/ist-2026-q3`, mit dem Vergleich zwischen ihnen. Der Ansichtsmodus (Management,
    Key-User, Expert), die Sprache und das Farbschema funktionieren; die Wahl bleibt im Browser des
  Besuchers.
- **Die Suche**, auch in den Texten der Anleitungen, den Seiten der Wissensquellen und den Listen der Tabellen. Wonach ein Besucher sucht, wird weder gespeichert noch protokolliert.
- **Nichts, womit sich schreiben ließe.** Kein Hochladen, kein Speichern im Editor, kein Vorschlag,
  kein Kommentar, kein Hinweis ohne Namen („Stimmt nicht oder fehlt?“), kein API-Token, kein MCP, kein git, kein Interview, keine Administration. Der
  Server lehnt jedes davon für einen Besucher ab, was auch immer die Seite anbietet.
- **Kein Konto.** Jeder Besucher ist derselbe Betrachter, angezeigt als „Gast“. Der Server speichert
  nichts über einen Besucher: Eine Sitzung ist ein zufälliges Token, eine Stunde gültig; die App
  holt sich die nächste von selbst. Das Menü des Avatars enthält nur „Über C4visual“: die Version,
  den Commit, die Lizenz und die Hinweise zu Drittanbieter-Software.

## Was der Server ablehnt

Mit `C4V_PUBLIC_DEMO=true` startet der Server nicht, und sagt warum, wenn:

| Was er vorfindet | Warum |
|---|---|
| Ein Repository, das nicht das Beispielunternehmen ist: ein anderer Branch, Tag oder eine andere Ref, eine geänderte oder hinzugefügte Datei, ein Commit über den der Demo hinaus oder eine Historie, die von ihr abweicht | Nichts außer der Demo darf öffentlich sein. Das Repository wird mit dem Beispielunternehmen der laufenden Version verglichen, Ref für Ref, Commit für Commit und Datei für Datei |
| Ein leeres Repository, ohne `C4V_PUBLIC_DEMO_ADMIN_LOGIN=true` | Niemand könnte das Beispielunternehmen laden |
| Eine Datenbank, die Änderungsvorschläge, Kommentare zu Prozessen, Hinweise von Lesern, KI-Berichte zu Wertströmen oder andere Wissensquellen, Bilder oder Bestätigungen von Dokumenten als die des Beispielunternehmens enthält | Nichts davon stammt vom Beispielunternehmen, es gehört also zu einer anderen Installation, und Besucher könnten es lesen. [Beginnen Sie neu](#upgrades), mit beiden Volumes leer: Mit einer leeren Datenbank allein hätten die Dokumente keine Bilder |
| Irgendeine `C4V_OIDC_*`-Variable | In einer öffentlichen Demo meldet sich niemand über einen Identity Provider an |
| Irgendeine `C4V_MIRROR_*`-Variable | Eine Demo wird nicht auf einen git-Host gespiegelt |
| `ANTHROPIC_API_KEY` oder `ANTHROPIC_API_KEY_FILE` | Die Interview-KI kostet pro Aufruf Geld |
| `C4V_SMTP_URL`, `C4V_SMTP_URL_FILE` oder `C4V_MAIL_FROM` | Eine Demo verschickt keine [E-Mail-Benachrichtigungen](email-notifications.md): Niemand darin hat eine Adresse |
| `C4V_GIT_HTTP=true` oder `C4V_MCP_OAUTH=true` | Git über HTTPS und die MCP-Anmeldung sind in einer öffentlichen Demo aus; lassen Sie beide Variablen leer |
| `C4V_KNOWLEDGE_TOKEN` oder `C4V_KNOWLEDGE_TOKEN_FILE` | Dort darf niemand etwas einbringen. Das Beispielunternehmen hat seine Wissensquellen auch ohne den [Wissens-Container](knowledge-container.md) |
| `C4V_LOCAL_ACCOUNTS=true` | Eine öffentliche Demo hat keine [lokalen Konten](sign-in.md#ohne-firmen-login); lassen Sie die Variable leer |

## Einrichten

Sie brauchen, was jede Installation braucht ([Voraussetzungen](install.md#voraussetzungen)):
einen Host mit Docker, einen DNS-Namen und einen Reverse Proxy mit TLS.

1. **Installieren** Sie wie unter [Installation](install.md#installieren), Schritte 1 bis 6,
   mit diesen Werten in der `.env` neben den drei Pflichtwerten:

   ```sh
   C4V_PUBLIC_DEMO=true
   C4V_PUBLIC_DEMO_ADMIN_LOGIN=true     # only until the demo company is loaded (step 3)
   C4V_ADMIN_USERNAME=admin
   C4V_ADMIN_PASSWORD_HASH=...          # as in the install guide, step 4
   C4V_TRUST_PROXY=...                  # your reverse proxy, see "Limits" below
   ```

      Lassen Sie `C4V_OIDC_*`, `C4V_MIRROR_*`, `ANTHROPIC_API_KEY*`, `C4V_SMTP_URL*`, `C4V_MAIL_FROM`, `C4V_KNOWLEDGE_TOKEN*`,
   `C4V_GIT_HTTP`, `C4V_MCP_OAUTH` und `C4V_LOCAL_ACCOUNTS` leer.

2. **Laden Sie das Beispielunternehmen.** Öffnen Sie `<C4V_PUBLIC_URL>/login?method=local`, melden
   Sie sich als lokaler Administrator an und wählen Sie „Beispielunternehmen laden“ in der leeren
   Landschaft. Wählen Sie dort, ob es deutsch oder englisch ist: Eine öffentliche Demo enthält eine Sprache, und Besucher können sie
   nicht umschalten ([so verlinken Sie eine zweite Demo in der anderen Sprache](#die-demo-in-der-anderen-sprache)). Die Adresse ohne `/login` zeigt Besuchern ab diesem Moment die Demo.

3. **Schließen Sie die Tür des Administrators.** Leeren Sie `C4V_PUBLIC_DEMO_ADMIN_LOGIN` in der
   `.env` und führen Sie `docker compose up -d` aus. Der Server prüft das Repository erneut und
   startet; die Sitzungen und API-Tokens des lokalen Administrators enden, und die Anmeldeseite
   bietet keine Methode mehr an. Von nun an kann niemand die Installation ohne Zugang zum Host
   ändern.

4. **Prüfen Sie sie als Besucher.** Öffnen Sie `C4V_PUBLIC_URL` in einem privaten Browserfenster:
   die Landschaft von Muster Antriebstechnik mit dem Banner, keine Anmeldeseite. Die Log-Zeile
   `public demo: anonymous visitors read this install` nennt, was der Server vorgefunden hat
   (`"content":"demo"`), und ob sich der Administrator anmelden darf.

Solange `C4V_PUBLIC_DEMO_ADMIN_LOGIN=true` gilt, ist, was der Administrator ändert, sofort
öffentlich, und alles über das Laden des Beispielunternehmens hinaus verhindert den nächsten Start.
Legen Sie keine API-Tokens, Snapshots oder Szenarien an, und laden Sie das Beispielunternehmen
nicht ein zweites Mal neben sich selbst.

## Grenzen

Der Server begrenzt, was Besucher von ihm verlangen können, je Client-Adresse (ein
IPv6-Client zählt nach seinem /64, dem Netz, das ein Anschluss für sich hat):

| Grenze | Wert | Darüber hinaus |
|---|---|---|
| Neue Besuchersitzungen je Adresse | 10 pro Minute | 429 `rate_limited` mit `Retry-After` |
| Neue Besuchersitzungen insgesamt | 240 pro Minute | dasselbe, für alle, bis die Minute endet |
| Anfragen von Besuchersitzungen je Adresse | 600 pro Minute | dasselbe |
| Anmeldeversuche des lokalen Administrators, solange sein Schalter an ist | 5 pro Minute je Adresse, 30 insgesamt | dasselbe; auch das richtige Passwort wird abgelehnt, bis die Minute endet |
| Eine Besuchersitzung | 1 Stunde | die App fordert eine neue an |

- **Setzen Sie `C4V_TRUST_PROXY`** auf die Adresse Ihres Reverse Proxys, wie der Container sie
  sieht (der Kommentar in `.env.example` zeigt, wie Sie sie finden). Ohne die Variable scheint jeder
  Besucher vom Proxy zu kommen, und alle teilen sich die Grenzen einer Adresse.
- **Begrenzen Sie Anfragen auch am Reverse Proxy.** Die Grenzen des Servers sind eine Untergrenze:
  Sie liegen in seinem Speicher, und eine Flut von vielen Adressen kommt an ihnen vorbei. Geben Sie
  dem Proxy vor dem Server eine Anfragebegrenzung je Client-Adresse (nginx: `limit_req_zone` und
  `limit_req`; Traefik: die Middleware `rateLimit`; IIS: Dynamic IP Restrictions), oder schalten
  Sie ein CDN mit DDoS-Schutz davor. Die Einrichtung des Proxys selbst ist die aus der
  [Installationsanleitung](reverse-proxy.md).
- **Lesen per Commit-ID.** Besucher können die beim Start oder Laden der Demo geprüften Commits
  lesen. Spätere Änderungen eines Admins sind ebenfalls lesbar, solange ein aktueller Ref auf den
  Commit oder einen seiner Nachfolger zeigt und der Commit von einer geprüften Demo-Wurzel
  abstammt. Der Server verwendet bereits kompilierte Modelle wieder.
- **Dimensionierung:** Das Minimum der [Installationsanleitung](install.md#dimensionierung)
  genügt; eine öffentliche Demo tut kaum etwas außer zwischengespeicherte Modelle auszuliefern.

## Suchmaschinen

Die Seiten tragen `<meta name="robots" content="noindex">`, sodass Suchmaschinen die Demo auslassen.
`C4V_PUBLIC_DEMO_NOINDEX=false` entfernt das Tag, für eine Demo, die gefunden werden soll. Die
Sicherheits-Header der [Installationsanleitung](reverse-proxy.md#sicherheits-header) sind
dieselben wie in jeder Installation.

## Rechtliche Seiten

Eine öffentliche Seite, die aus Deutschland betrieben wird, braucht in der Regel ein Impressum und
eine Datenschutzerklärung, die jede Seite verlinkt. Die Demo liefert keins von beiden; verweisen
Sie das Banner auf Ihre:

```sh
C4V_PUBLIC_DEMO_IMPRINT_URL=https://example.com/impressum
C4V_PUBLIC_DEMO_PRIVACY_URL=https://example.com/datenschutz
```

Das Banner zeigt dann „Impressum“ und „Datenschutz“ (englisch Legal notice, Privacy) neben dem Link
zum Repository, auf jeder Seite und auf der Anmeldeseite. Jeder Wert ist eine `http(s)`-URL, die
in einem neuen Tab öffnet, oder ein Pfad auf der eigenen Adresse der Demo wie `/impressum`, der an
Ort und Stelle öffnet: Diesen Pfad liefert Ihr Reverse Proxy vor der App aus. Setzen Sie einen,
beide oder keinen; der Server lehnt andere Schemata, `//host`-Adressen und beide Variablen
außerhalb einer öffentlichen Demo ab. Was die Seiten sagen, verantworten Sie als Betreiber der Demo.

## Die Demo in der anderen Sprache

Eine öffentliche Demo enthält eine Sprache, und Besucher haben keinen Umschalter dafür. Betreiben Sie auch die andere,
als eigene Installation unter eigener Adresse, dann verlinken Sie die beiden:

```sh
C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL=https://demo.example.com/
```

Das Banner zeigt dann „Demo in English“ oder „Demo auf Deutsch“, je nachdem, welche die andere ist. Der Wert ist eine
ganze `http(s)`-Adresse; der Server lehnt alles andere ab, und die Variable außerhalb einer öffentlichen Demo. Bis ein
Besucher klickt, wird nichts geladen, und die Prüfung beim Start beachtet sie nicht.

## Logs und personenbezogene Daten

Die Datenbank hält nichts über einen Besucher. Das Anfrage-Log enthält die Client-Adresse jeder
Anfrage (die, die Ihr Proxy nennt), wie in jeder Installation; wie lange Sie diese Logs aufbewahren,
entscheiden Sie als Betreiber der Demo, und eine öffentliche Seite muss das in der Regel in ihrer
Datenschutzerklärung angeben. Die App lädt nichts von anderen Hosts (keine Schriften, keine
Skripte, keinen Tracker), ein Besuch erreicht also nur Ihren Server. Der Link im Banner führt zum
Host des Repositorys, wenn ein Besucher ihn anklickt.

## Upgrades

Das Beispielunternehmen gehört zum Image. Nach einem Upgrade, dessen Beispielunternehmen sich vom
geladenen unterscheidet, verweigert der Server den Start
(`differs from the demo company of this version`). Eine öffentliche Demo enthält nichts, was es zu
behalten lohnt, also führen Sie das Upgrade durch, indem Sie neu beginnen:

```sh
docker compose down -v      # removes the repository and the database
docker compose up -d        # with C4V_PUBLIC_DEMO_ADMIN_LOGIN=true, then steps 2 and 3 above
```

Auch zurück geht es nur mit einem Neubeginn: Eine Demo, die mit 0.6.4 oder später geladen wurde, startet mit 0.6.3 nicht mehr, weil das
Beispielunternehmen seither vier Freigaben mitbringt. Eine auf Englisch geladene Demo startet nicht mit 0.6.6 oder früher: Diese Versionen kennen nur das deutsche.

Ein Neustart beendet die Sitzungen der Besucher; ihre offenen Seiten holen sich von selbst neue.

## Abschalten

Leeren Sie `C4V_PUBLIC_DEMO` und starten Sie neu. Die Installation ist dann eine gewöhnliche, die
das Beispielunternehmen enthält: Besucher sehen die Anmeldeseite, und das gemeinsame Besucherkonto
verliert seine Sitzungen und seine Rolle. Um die Installation für Ihr Unternehmen zu nutzen,
[beginnen Sie neu](install.md#installieren) mit leeren Volumes.

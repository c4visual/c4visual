# Der Wissens-Container

<p class="lead">Ein optionaler zweiter Container, der Dateien und Wiki-Seiten für das Wissen über Ihre Systeme liest: ob Sie ihn brauchen, wie Sie ihn einschalten und wie Sie ihn aus dem Firmennetz heraushalten.</p>

## Brauchen Sie ihn?

**Nicht für den Betrieb von C4visual.** Nach der Installation ist er aus. Ohne ihn wird kein zweites Image geladen, es läuft kein zweiter Container, und eine Aktualisierung verlangt nichts von Ihnen.

| Sie wollen | Sie brauchen ihn |
|---|---|
| Das Wiki eines Herstellers, Handbücher oder eine [Tabellenliste](../model/knowledge-sources.md) einbringen | Ja |
| Lesen, nachschlagen und löschen, was schon eingebracht wurde | Nein |
| Mit einer deutschen Frage eine englische Seite finden ([Suche nach Sinn](#suche-nach-sinn)) | Ja |
| Das [Beispielunternehmen](demo.md) zeigen | Nein |

**Warum ein eigener Container:** Dokumentation von außen ist die gefährlichste Eingabe, die C4visual bekommt, und sie zu lesen braucht Speicher. Deshalb hat dieser Container keinen Schlüssel zu irgendetwas anderem: kein Datenbankpasswort, kein
Repository, keinen KI-Schlüssel, keine Daten und keinen offenen Port. Er fragt den Server nach Aufträgen und gibt Seiten zurück, die der Server wie jede andere fremde Eingabe prüft ([ADR-0053](../../adr/0053-knowledge-base-about-the-systems.md)).

**Was er kostet:**

| | |
|---|---|
| Speicher | 2 GB, oder 1 GB nur zum Lesen von Dateien und Seiten, ohne die [Suche nach Sinn](#suche-nach-sinn), zusätzlich zu Server und Datenbank |
| Prozessoren | Bis zu 2, nur während er arbeitet |
| Festplatte | Etwa 620 MB für sein Image, 330 davon das Suchmodell, das bei einer Aktualisierung gleich bleibt. Was er einbringt, liegt in der Datenbank; sie und jede Sicherung wachsen also ([Wissensquellen](customization.md#wissensquellen)) |
| Maschine | Die, auf der C4visual läuft. Die Images gibt es für x86-64 (amd64) und arm64. Die Suche nach Sinn wurde nur auf amd64 gemessen: Wie schnell sie auf arm64 ist, weiß noch niemand. |
| Arbeit | Einen Wert erzeugen, eine Regel am Reverse Proxy, eine Firewall-Regel. Später werden beide Container zusammen aktualisiert |

**Welcher Weg Ihrer ist:**

| C4visual läuft | Weiter bei |
|---|---|
| Mit Docker Compose auf einem Linux-Server | [Einschalten](#einschalten) |
| Auf Kubernetes | [Kubernetes](#kubernetes) |
| Mit Docker Desktop unter Windows oder macOS | [Docker Desktop](#docker-desktop) |
| Als einzelne Container, zum Beispiel auf Unraid | [Zwei einzelne Container, ohne Compose](#zwei-einzelne-container-ohne-compose) |
| Mit dem [Schnellstart](../getting-started/quick-start.md) (`compose.quickstart.yaml`) | [Schnellstart](#schnellstart) |

## Einschalten

Mit Docker Compose auf einem Linux-Server. Sie brauchen C4visual 0.6.3 oder neuer und den Speicher dafür ([Dimensionierung](#dimensionierung)).

1. **Erzeugen Sie seine Zugangsdaten**, einen Wert mit mindestens 32 Zeichen, und tragen Sie ihn mit dem Schalter in `.env` ein:

   ```sh
   openssl rand -hex 32
   ```

   ```ini
   COMPOSE_PROFILES=knowledge
   C4V_KNOWLEDGE_TOKEN=<der erzeugte Wert>
   ```

   Dieser Wert ist das Einzige, was beide Container gemeinsam haben. Er öffnet die Pfade unter `/internal/knowledge/`, auf denen der Container nach
   Aufträgen fragt, und sonst nichts. **Schützen Sie ihn wie ein Passwort:** Mit der [Suche nach Sinn](#suche-nach-sinn)
   kann, wer ihn hat und diese Pfade erreicht, Texte von Dokumenten und Wissensquellen bekommen und die Fragen, die gestellt werden. Keine Sitzung und kein API-Token öffnet die Routen des Containers.

2. **Laden und starten:**

   ```sh
   docker compose pull
   docker compose up -d
   ```

3. **Schließen Sie seine Routen am Reverse Proxy**, damit sie nur innerhalb des Hosts antworten:
   [Die Routen des Wissens-Containers](reverse-proxy.md#die-routen-des-wissens-containers).

4. **Halten Sie ihn aus dem Firmennetz heraus**, mit der [Firewall-Regel](#die-firewall-regel) weiter unten. Docker allein tut das nicht.

5. **Prüfen Sie es:** „Administration“ · „Wissens-Container“ zeigt den Zustand „Verbunden“ mit der Version und dem letzten Kontakt. „Selbsttest starten“ schickt einen kleinen Auftrag
   über den ganzen Weg.

Ein leeres `C4V_KNOWLEDGE_TOKEN` zählt als nicht gesetzt. Läuft der Container ohne Zugangsdaten, sagen beide Seiten, was fehlt: sein Log und die Seite in der Administration.

**Die Zugangsdaten aus einer Datei:** Setzen Sie stattdessen `C4V_KNOWLEDGE_TOKEN_FILE`, und binden Sie die Datei in `compose.override.yaml` schreibgeschützt in beide Dienste ein.
Setzen Sie nur eine der beiden Variablen; mit beiden verweigert der Server den Start.

```yaml
services:
  c4visual:
    volumes:
      - /etc/c4visual/knowledge-token:/run/secrets/knowledge-token:ro
  knowledge:
    volumes:
      - /etc/c4visual/knowledge-token:/run/secrets/knowledge-token:ro
```

mit `C4V_KNOWLEDGE_TOKEN_FILE=/run/secrets/knowledge-token` in `.env`. Der Benutzer `node` des Images (uid 1000) muss sie lesen können.

## Kubernetes

Die Schritte 1, 3 und 5 aus [Einschalten](#einschalten) gelten auch hier: die Zugangsdaten erzeugen, die Routen am Ingress schließen und am Ende den Selbsttest starten. Die [Referenzmanifeste](kubernetes.md) enthalten den Container als optionale
kustomize-Komponente. In Ihrem Overlay:

```yaml
resources:
  - https://github.com/c4visual/c4visual//deploy/kubernetes/base?ref=v<version>
components:
  - https://github.com/c4visual/c4visual//deploy/kubernetes/components/knowledge?ref=v<version>
images:
  - name: ghcr.io/c4visual/c4visual
    digest: sha256:<digest>       # das IMAGE-DIGEST des Release
  - name: ghcr.io/c4visual/c4visual-knowledge
    digest: sha256:<digest>       # das KNOWLEDGE-IMAGE-DIGEST des Release
```

Ergänzen Sie im Secret `c4visual-secrets` den Schlüssel `C4V_KNOWLEDGE_TOKEN`. Mit der privaten `secrets.env` der [Installation](kubernetes.md#auf-kubernetes-installieren) erzeugen und ergänzen diese Zeilen den Wert, und er landet nicht im
Verlauf Ihrer Shell. Eine Warnung über eine fehlende Annotation ist harmlos. Legt ein Secret-Manager das Secret an, ergänzen Sie den Schlüssel dort.

```sh
printf '\nC4V_KNOWLEDGE_TOKEN=%s\n' "$(openssl rand -hex 32)" >> secrets.env
kubectl create secret generic c4visual-secrets --namespace c4visual --from-env-file=secrets.env --dry-run=client -o yaml | kubectl apply -f -
```

Wenden Sie dann das Overlay an, und starten Sie den Server neu, weil er das Secret nur beim Start liest:

```sh
kubectl apply -k .
kubectl --namespace c4visual rollout restart deployment/c4visual
kubectl --namespace c4visual rollout status deployment/c4visual-knowledge
```

Hat der Container gerade noch den alten Server gefragt, kann es bis zu einer Minute dauern, bis die Seite ihn als verbunden zeigt.

Es ist ein Deployment `c4visual-knowledge` mit einem Pod und ohne Service. Der Pod erfüllt den Pod Security Standard `restricted`, hat kein Token eines Service-Accounts und
bekommt genau diesen einen Schlüssel des Secrets und den Proxy, wenn Sie einen setzen. Die Zahl der Prozesse lässt sich am Pod nicht begrenzen; das ist `podPidsLimit` im kubelet der Knoten.

**Um ein Wiki im Internet zu lesen**, setzen Sie `C4V_KNOWLEDGE_HOSTS` (und `C4V_KNOWLEDGE_CONTACT`) in der ConfigMap `c4visual-config`, die beide lesen. `C4V_KNOWLEDGE_PROXY` ist ein Schlüssel des Secrets,
weil darin ein Passwort stehen kann. [Was es tut](#ein-wiki-im-internet-lesen).

**Seine NetworkPolicy** lässt nichts hinein und hinaus nur das DNS des Clusters, den Server und Port 443 auf öffentlichen Adressen (also auch die API des Clusters, wo sie eine öffentliche Adresse hat; der Pod hat kein Token dafür). Sie wirkt nur, wo das Netzwerk-Plugin des Clusters Policies
durchsetzt: Prüfen Sie das mit einer Verbindung, die scheitern muss, hier zur API des Clusters:

```sh
kubectl --namespace c4visual exec deployment/c4visual-knowledge -- node -e 'require("node:net").connect(443, "kubernetes.default").on("connect", () => { console.log("NOT enforced"); process.exit(); }).on("error", (e) => console.log("closed", e.code)).setTimeout(4000, () => { console.log("closed"); process.exit(); })'
```

`closed` ist richtig. `NOT enforced` heißt, dass diese Policy fehlt oder das Netzwerk-Plugin sie nicht beachtet. Hat die API des Clusters eine öffentliche Adresse, nehmen Sie stattdessen einen Rechner in Ihrem Firmennetz mit einem Port,
der dort offen ist. PostgreSQL taugt nicht als Probe, weil eine eigene Policy es ebenfalls schließt.

Policies ergänzen sich; was er sonst noch erreichen darf, gehört also in eine eigene Policy neben dieser. Für einen Proxy unter `10.1.2.3`, Port 3128:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: c4visual-knowledge-proxy
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/name: c4visual
      app.kubernetes.io/component: knowledge
  policyTypes:
    - Egress
  egress:
    - to:
        - ipBlock:
            cidr: 10.1.2.3/32
      ports:
        - port: 3128
          protocol: TCP
```

Ein Cluster, dessen DNS nicht als Pods mit dem Label `k8s-app: kube-dns` läuft (ein DNS-Cache auf jedem Knoten, OpenShift), braucht eine solche Policy auch für Port 53. Die öffentlichen Adressen
Ihres eigenen Unternehmens kennt die Policy nicht: Schließen Sie sie an Ihrer Firewall.

**Getestet:** Der CI-Job `kubernetes` schaltet die Komponente in seinem kind-Cluster ein und prüft, dass der Container unter `restricted` läuft, den Server und Port 443 außen erreicht und weder
PostgreSQL noch die API des Clusters noch Port 80.

## Docker Desktop

Zum Ausprobieren unter Windows oder macOS, wie [Docker Desktop allgemein](install.md#plattformen), nicht für ein ganzes Unternehmen. Sie brauchen den Ordner mit `compose.yaml` und `.env`, in dem C4visual schon läuft.

1. **Geben Sie Docker Desktop genug Speicher:** was C4visual jetzt hat und 2 GB dazu ([Dimensionierung](#dimensionierung)). Mit WSL 2 legt Windows die Grenze fest; sonst steht sie in Docker Desktop unter *Settings* · *Resources*.
2. **Erzeugen Sie die Zugangsdaten.** Windows bringt kein `openssl` mit; das Image von C4visual kann es. In PowerShell oder einem Terminal, in diesem Ordner:

   ```sh
   docker compose exec c4visual node -p "require('node:crypto').randomBytes(32).toString('hex')"
   ```

3. **Tragen Sie den Wert in `.env` ein,** mit dem Schalter, und speichern Sie die Datei:

   ```ini
   COMPOSE_PROFILES=knowledge
   C4V_KNOWLEDGE_TOKEN=<der erzeugte Wert>
   ```

4. **Laden und starten:**

   ```sh
   docker compose pull
   docker compose up -d
   ```

5. **Prüfen Sie es:** „Administration“ · „Wissens-Container“ zeigt „Verbunden“. „Selbsttest starten“ schickt einen kleinen Auftrag über den ganzen Weg.
6. **Bringen Sie die erste Datei ein:** Wo das geht, steht unter [Eine Quelle anlegen](../model/knowledge-sources.md#eine-quelle-anlegen), was Sie vorher prüfen, unter [Dateien einbringen](../model/knowledge-sources.md#dateien-einbringen).

**Die Firewall-Regel passt hier nicht,** denn sie ist für einen Linux-Host gemacht. Docker Desktop führt die Container in einer eigenen virtuellen Maschine aus, und was sie senden,
[geht als Verkehr Ihres Rechners hinaus](https://docs.docker.com/desktop/features/networking/), vom Prozess `com.docker.backend`. Ihr Netz schützt deshalb die Firewall Ihres Unternehmens für diesen Rechner: Was dieses
Programm nicht erreichen darf, erreicht auch der Container nicht. Bringen Sie dort nur Dateien ein, denen Sie vertrauen.

## Schnellstart

Zum Ausprobieren, wie der [Schnellstart](../getting-started/quick-start.md) selbst. Er hat keine `.env`, in die ein Schalter gehört. Stattdessen bringt eine zweite Datei den Container dazu, und Sie erzeugen nichts: Der erste Start schreibt die
Zugangsdaten in ein eigenes Docker-Volume.

1. **Geben Sie Docker genug Speicher:** 2 GB mehr als jetzt ([Dimensionierung](#dimensionierung)).
2. **Holen Sie beide Dateien,** im Ordner des Schnellstarts. Sie gehören zu einer Version; holen Sie also auch die erste noch einmal. Damit wird C4visual auf diese Version aktualisiert, und Ihre Daten bleiben.

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/compose.quickstart.yaml
   curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/compose.quickstart.knowledge.yaml
   ```

   In Windows PowerShell 5 schreiben Sie `curl.exe` statt `curl`.

3. **Starten Sie mit beiden:**

   ```sh
   docker compose -f compose.quickstart.yaml -f compose.quickstart.knowledge.yaml up -d
   ```

4. **Prüfen Sie es:** „Administration“ · „Wissens-Container“ zeigt „Verbunden“. Steht dort „Verschiedene Versionen“, sind die beiden Dateien nicht von derselben Version: Wiederholen Sie die Schritte 2 und 3.

**Ab jetzt nennt jeder Befehl beide Dateien,** auch `logs`, `ps` und `down`. Mit der ersten Datei allein gestartet, ist der Server wieder ohne den Container: Die Seite sagt „Nicht eingerichtet“, und was eingebracht wurde,
bleibt und lässt sich lesen. Der Container selbst läuft ohne Arbeit weiter, bis Sie ihn wie unten entfernen. Haben Sie einen anderen Port gesetzt, setzen Sie `C4V_HTTP_PORT` auch vor diesem Befehl.

**Um ein Wiki aus dem Internet zu lesen,** nennen Sie vor jedem Start seinen Host, zum Beispiel `C4V_KNOWLEDGE_HOSTS=wiki.example.com` (PowerShell: `$env:C4V_KNOWLEDGE_HOSTS = "wiki.example.com"`);
was Sie vorher bedenken sollten, steht unter [Ein Wiki im Internet lesen](#ein-wiki-im-internet-lesen). Die Firewall-Regel passt hier nur auf einem Linux-Host. Mit Docker Desktop gilt dasselbe wie [oben](#docker-desktop).

**Ausschalten** und den Container entfernen; was eingebracht wurde, bleibt:

```sh
docker compose -f compose.quickstart.yaml up -d --remove-orphans
```

**Alles entfernen,** auch die Daten und die Zugangsdaten:

```sh
docker compose -f compose.quickstart.yaml -f compose.quickstart.knowledge.yaml down -v
```

## Dimensionierung

| Einstellung in `.env` | Standard | Was sie begrenzt |
|---|---|---|
| `C4V_KNOWLEDGE_MEMORY` | `2g` | Speicher, einschließlich der 64 MB für sein `/tmp`. Das Suchmodell braucht 0,8 GB, solange es arbeitet. Er liest eine große Datei zur Zeit: Ein PDF mit 2.000 Seiten brauchte in unserer Messung 400 MB und zehn Sekunden |
| `C4V_KNOWLEDGE_CPUS` | `2` | Prozessoren. Nicht mehr, als der Host hat, sonst startet Docker den Container nicht |

- **Zu wenig Speicher** beendet das Lesen einer Datei, nicht den Container. Eine hochgeladene Datei endet mit ihrem Grund, und Sie senden sie mit einer höheren Grenze noch einmal, denn C4visual bewahrt sie nicht
  auf. Das Lesen einer Website wird noch einmal versucht und endet nach drei Fehlschlägen ohne Fortschritt mit seinem Grund.
- Er darf bis zu 256 Prozesse haben. Sein Root-Dateisystem ist schreibgeschützt, und er behält zwischen den Aufträgen nichts; Platz braucht nur sein Image.
- Rechnen Sie seinen Speicher zu dem des Hosts dazu: bei einer [Mindestinstallation](install.md#dimensionierung) mit 2 GB also 4 GB.
- **Zum Lesen allein reicht 1 GB** (`C4V_KNOWLEDGE_MEMORY=1g`). Unter 1,5 GB startet der Container das Suchmodell nicht, und die Suche geht nach Wörtern.

## Suche nach Sinn

Die Suche im Wissen geht immer nach Wörtern. Mit dem Container geht sie auch nach Sinn, sodass eine deutsche Frage eine englische Seite findet. Das macht ein kleines Modell,
das im Image steckt: Es vergleicht Texte, schreibt nichts, und **keine Frage und kein Text verlässt dafür die Installation**. Mit dem Hauptschalter für KI hat es nichts zu tun.

- **Sie beginnt von selbst.** Neue Texte werden im Hintergrund durchgearbeitet, auf unserer Maschine mit 2 Prozessoren etwa 12 Abschnitte je Sekunde: 200 Seiten in zwei Minuten, 20.000 Seiten in
  3 bis 4 Stunden. Bis dahin findet die Suche den Rest nach Wörtern. Auch während der Container eine Datei liest, geht die Suche nach Wörtern. Eine Zeile über den Treffern sagt, wenn eine Antwort deshalb nur nach Wörtern ging.
- **Was der Container dafür bekommt:** die Texte aller veröffentlichten Dokumente und Wissensquellen und jede Frage, wenige auf einmal. Er behält nichts davon ([Was er sieht](security.md#der-wissens-container)).
- **Wie weit sie ist,** steht unter Administration · „Wissens-Container“ im Teil „Suche“.
- **Was sie braucht:** Das Modell startet mit dem ersten Text und endet nach zehn Minuten ohne Arbeit. Von der ersten Suche an hält der Server die Zahlen in seinem Speicher: etwa 50 MB für 200.000 Abschnitte.
- **Abschalten** mit `C4V_KNOWLEDGE_MEANING=false` in `.env` und `docker compose up -d`. Was berechnet ist, bleibt in der Datenbank und wird nach dem Einschalten wieder verwendet.

## Ein Wiki im Internet lesen

Nach der Installation aus: Ohne einen Host in `.env` baut der Container keine Verbindung ins Internet auf. Mit einem Host können Experten eine Wissensquelle der Art
Wiki aus dessen Seiten füllen ([so geht es](../model/knowledge-sources.md#ein-wiki-im-internet-lesen)).

1. **Klären Sie zuerst die Rechte.** Dass alle eine Seite lesen können, heißt nicht, dass das Unternehmen eine Kopie aufbewahren darf. Lesen Sie die Bedingungen der Website, oder fragen Sie
   den Betreiber. C4visual gibt keinen Rechtsrat.
2. **Nennen Sie die Hosts** in `.env`, genau so, wie sie in der Adresse stehen, und starten Sie beide Container neu. Liegen die Bilder der Seiten auf einem anderen Host, nennen Sie auch diesen:

   ```ini
   C4V_KNOWLEDGE_HOSTS=wiki.example.com, images.example.com
   C4V_KNOWLEDGE_CONTACT=it@example.com
   ```

   ```sh
   docker compose up -d
   ```

   Es gibt kein `*` und keine Einstellung in der App: Nur wer `.env` hat, entscheidet, was gelesen wird. `C4V_KNOWLEDGE_CONTACT` ist optional. Die Adresse geht mit jeder Anfrage hinaus, damit der
   Betreiber der Website Ihnen schreiben kann, statt Sie auszusperren.
3. **Hinter einem Proxy** setzen Sie `C4V_KNOWLEDGE_PROXY=http://proxy.example.com:3128`. Private Adressen muss dann der Proxy selbst ablehnen, weil der Container die Adresse hinter einem Namen nicht mehr
   sieht. In [der Firewall-Regel](#die-firewall-regel) gehört der Proxy in `ALLOWED`, ebenso ein Host mit einem anderen Port als 443. Ein Proxy, der TLS mit einem eigenen Zertifikat
   aufbricht, braucht die CA Ihres Unternehmens in diesem Container: Binden Sie die PEM-Datei schreibgeschützt ein, und nennen Sie sie in `NODE_EXTRA_CA_CERTS`, beim Dienst `knowledge` so wie für den Server unter
   [Hinter einem TLS-prüfenden Proxy](install.md#hinter-einem-tls-prüfenden-proxy). Das Zertifikat wird immer geprüft; keine Einstellung schaltet das ab.

**So liest er:** eine Website zur Zeit in der ganzen Installation, eine Seite nach der anderen mit mindestens einer Sekunde dazwischen, länger, wenn die Website es verlangt; eine, die mehr als zwei Minuten verlangt, wird nicht gelesen. 10.000 Seiten dauern drei Stunden
oder mehr. Es geht im Hintergrund weiter, übersteht Neustarts, und ein Experte kann es anhalten und weitergehen lassen. Ein MediaWiki fragt er über dessen Schnittstelle (`api.php`), wenn die `robots.txt` das erlaubt: erst nach der Liste der Artikel, dann nach einem nach dem anderen. Viele große Wikis verbieten es; sie liest er Seite für Seite. Nach einem Rechtevorbehalt sieht er zu Beginn jedes Laufs auf der Seite nach, die Sie nennen; einen, der nur an einem einzelnen Artikel steht, sieht er Seite für Seite, aber nicht über die Schnittstelle. Er meldet sich nirgends an und sendet keine Cookies. **Hinaus gehen** die Adressen der Seiten,
der Name `C4visual` mit der Version und Ihre Kontaktadresse. Der Betreiber der Website sieht Ihre Adresse im Internet und was gelesen wird.

**Noch einmal lesen:** Ist eine Website in Verwendung, findet ein Experte an der Quelle „Jetzt aktualisieren“ und „Automatisch aktualisieren“: nie, wöchentlich oder monatlich. Es steht auf „Nie“, bis jemand etwas anderes wählt. Jedes Mal zählen die Hosts, die dann erlaubt sind, und die `robots.txt` der Website.
Eine fällige Aktualisierung wartet, wenn der Container aus ist, eine andere Website gelesen wird oder ein vorbereiteter Stand offen ist, und läuft danach einmal. Ist sie fertig, wird sie von selbst verwendet. Ein Experte entscheidet, wenn sie unvollständig ist, weniger als halb so viele Seiten hat wie bisher,
eine andere Lizenz nennt oder wenn vielleicht eine Seite dabei ist, die schon einmal endgültig entfernt wurde. Was wartet, steht unter „Zu erledigen“. Ist das Wissen zu Systemen [ausgeschaltet](customization.md#funktionen-ein-oder-aus), sieht es dort niemand; die Aktualisierungen laufen weiter.

**Was ihn aufhält und niemand übergehen kann:** ein Verbot in der `robots.txt` der Website; ein Rechtevorbehalt, den Maschinen lesen können (`tdmrep.json`, der Header oder das Meta-Tag `tdm-reservation` und
Kennzeichen, die die Nutzung durch eine KI oder eine Kopie verbieten); und eine Prüfung, ob ein Mensch liest. Dann, und für ein Wiki hinter einer Anmeldung oder im eigenen Netz, ist eine Zip-Datei mit den Seiten der Weg.

## Die Firewall-Regel

**Was Docker tut und was nicht.** Der Container teilt ein internes Netz mit dem Server und hat ein zweites, `knowledge-out`, als Weg ins Internet. PostgreSQL erreicht er nicht, weder über den Namen noch über die Adresse. Alles andere, was der Host erreicht,
erreicht er auch: das Internet, aber ebenso die Rechner Ihres Firmennetzes und Dienste auf dem Host selbst. C4visual lehnt private Adressen ab, doch das bindet nur Code, der
noch gehorcht. Eine schädliche Datei, die den Container übernommen hat, täte das nicht. Die Regel unten gilt für den Container selbst.

Mit ihr erreicht der Container nur noch:

- den Server, über ihr gemeinsames Netz;
- die DNS-Server, die Sie nennen, und die, die Docker für ihn fragt;
- Port 443 auf öffentlichen Adressen;
- einen Proxy oder einen anderen Port, den Sie nennen.

Das übrige Firmennetz, der Host und die Metadaten-Adresse der Cloud bleiben zu. **Was die Regel nicht verhindert:** Ein übernommener Container kann das, woran er arbeitet, weiterhin an einen Server im
Internet schicken, über Port 443 oder in den Namen, nach denen er fragt.

**Ausprobiert auf** Ubuntu 26.04 mit Docker Engine 29 und dem üblichen Firewall-Backend (iptables), auf einem Host mit einem Rechner in einem privaten Netz daneben: Vor der Regel erreichte der Container
diesen Rechner und den Host, danach keinen von beiden; Server, Namen und Port 443 gingen weiter, auch nach einem Neustart von Docker, einem Neustart des Hosts und mit einem neu angelegten
Netz. Für den Server ändert die Regel nichts: Er erreicht Ihren Identitätsanbieter oder Mailserver im Firmennetz weiterhin. Nicht ausprobiert: Docker ohne root-Rechte, Docker Desktop,
`firewalld` und das experimentelle nftables-Backend von Docker, das keine Kette `DOCKER-USER` hat.

1. **Geben Sie den Bridges beider Netze feste Namen**, die die Regel verwenden kann. In `compose.override.yaml`:

   ```yaml
   networks:
     knowledge:
       driver_opts:
         com.docker.network.bridge.name: c4v-knowledge
     knowledge-out:
       driver_opts:
         com.docker.network.bridge.name: c4v-know-out
   ```

   Gibt es die Netze schon, müssen sie neu angelegt werden. Die App ist einen Moment weg, Daten werden nicht angefasst:

   ```sh
   docker compose down
   docker compose up -d
   ```

2. **Speichern Sie die Regel** als `/usr/local/sbin/c4visual-knowledge-firewall`, mit Ihren DNS-Servern darin. Welche Docker fragt, sagt der Container selbst, in der Zeile `ExtServers`:

   ```sh
   docker compose exec knowledge cat /etc/resolv.conf
   ```

   Einer in der Form `host(127.0.0.53)` braucht keinen Eintrag, weil Docker ihn vom Host aus fragt. Gehören Ihrem Unternehmen öffentliche Adressen, ergänzen Sie sie in `CLOSED`.

   ```sh
   #!/bin/sh
   # What the knowledge container of C4visual may reach. Run it again after a change: it replaces its own rules.
   set -eu

   # Your DNS servers, separated by spaces.
   DNS="192.0.2.53"
   # Only when needed: a proxy or another port, for example "10.1.2.3:3128".
   ALLOWED=""
   # Never reachable. Add the public addresses that belong to your company.
   CLOSED="0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12
     192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4"

   # The network with the server, and the container's own way out.
   BRIDGES="c4v-knowledge c4v-know-out"
   CHAIN=C4V-KNOWLEDGE

   # The chain is replaced in one step, so there is no moment without rules.
   {
     echo "*filter"
     echo ":$CHAIN - [0:0]"
     echo "-A $CHAIN -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN"
     for bridge in $BRIDGES; do
       echo "-A $CHAIN -i $bridge -o $bridge -j RETURN"
     done
     for server in $DNS; do
       echo "-A $CHAIN -d $server -p udp --dport 53 -j RETURN"
       echo "-A $CHAIN -d $server -p tcp --dport 53 -j RETURN"
     done
     for target in $ALLOWED; do
       echo "-A $CHAIN -d ${target%:*} -p tcp --dport ${target##*:} -j RETURN"
     done
     echo "-A $CHAIN -m addrtype --dst-type LOCAL -j REJECT"
     for range in $CLOSED; do
       echo "-A $CHAIN -d $range -j REJECT"
     done
     echo "-A $CHAIN -p tcp --dport 443 -j RETURN"
     echo "-A $CHAIN -j REJECT"
     echo "COMMIT"
   } | iptables-restore --wait --noflush

   # To other machines (Docker's chain for your rules) and to this host itself.
   iptables --wait -N DOCKER-USER 2>/dev/null || true
   for bridge in $BRIDGES; do
     for chain in DOCKER-USER INPUT; do
       iptables --wait -C "$chain" -i "$bridge" -j "$CHAIN" 2>/dev/null ||
         iptables --wait -I "$chain" -i "$bridge" -j "$CHAIN"
     done
   done

   # The networks have no IPv6. Should somebody switch it on, nothing leaves over it.
   ip6tables --wait -N DOCKER-USER 2>/dev/null || true
   for bridge in $BRIDGES; do
     ip6tables --wait -C DOCKER-USER -i "$bridge" ! -o "$bridge" -j REJECT 2>/dev/null ||
       ip6tables --wait -I DOCKER-USER -i "$bridge" ! -o "$bridge" -j REJECT
     ip6tables --wait -C INPUT -i "$bridge" -j REJECT 2>/dev/null ||
       ip6tables --wait -I INPUT -i "$bridge" -j REJECT
   done
   ```

3. **Lassen Sie sie bei jedem Start des Hosts vor Docker laufen.** Speichern Sie dies als `/etc/systemd/system/c4visual-knowledge-firewall.service`:

   ```ini
   [Unit]
   Description=What the knowledge container of C4visual may reach
   After=network-pre.target
   Before=docker.service

   [Service]
   Type=oneshot
   RemainAfterExit=yes
   ExecStart=/usr/local/sbin/c4visual-knowledge-firewall

   [Install]
   WantedBy=docker.service
   ```

   ```sh
   sudo chmod 755 /usr/local/sbin/c4visual-knowledge-firewall
   sudo systemctl daemon-reload
   sudo systemctl enable --now c4visual-knowledge-firewall.service
   ```

   Nachdem Sie das Skript geändert haben, und nachdem ein anderes Werkzeug seine eigenen Firewall-Regeln neu geladen hat (zum Beispiel `ufw reload`), führen Sie
   `sudo systemctl restart c4visual-knowledge-firewall.service` aus.

4. **Prüfen Sie es aus dem Container heraus.** Die erste Zeile muss `closed` melden, für einen Rechner Ihres Firmennetzes, den der Host selbst erreicht, hier ein Intranet-Server unter
   `10.1.2.3`; die anderen müssen `open` melden:

   ```sh
   reach() { docker compose exec -T knowledge node -e 'const s = require("node:net").connect({ host: process.argv[1], port: Number(process.argv[2]) });
     const end = (text) => { console.log(process.argv[1], text); process.exit(); };
     s.on("connect", () => end("open")); s.on("error", () => end("closed")); setTimeout(() => end("closed"), 4000)' "$1" "$2"; }
   reach 10.1.2.3 443
   reach c4visual 3000
   reach github.com 443
   ```

Bei [zwei einzelnen Containern](#zwei-einzelne-container-ohne-compose) gibt es kein Compose: Schreiben Sie `docker exec c4visual-knowledge` statt `docker compose exec -T knowledge`.

Auch der Selbsttest aus Schritt 5 oben muss danach noch gut ausgehen.

## Die Zugangsdaten wechseln

Tragen Sie einen neuen Wert in `.env` (oder in die Datei) ein, und starten Sie beide neu:

```sh
docker compose up -d --force-recreate c4visual knowledge
```

Der alte Wert gilt sofort nicht mehr. Ein laufender Auftrag geht beim letzten gespeicherten Teil weiter; einer, der eine hochgeladene Datei liest, fragt noch einmal nach der Datei,
weil C4visual sie nicht aufbewahrt.

## Ausschalten

Entfernen Sie `COMPOSE_PROFILES=knowledge` aus `.env`, und beenden Sie **danach** seinen Container, denn Compose lässt den Container eines ausgeschalteten Profils, wie er ist:

```sh
docker compose --profile knowledge rm --stop --force knowledge
docker compose up -d
```

Lassen Sie die Zugangsdaten in `.env`, wenn es nur für eine Weile ist: Bis zu 50 Sekunden lang steht auf der Seite noch „Verbunden“, dann „Gerade kein Kontakt“ und nach 90 Sekunden, dass der Container nicht erreichbar ist. Nach einem Neustart des Servers steht dort zuerst bis zu einer halben Minute lang „Wartet auf den Container“. Ohne Zugangsdaten sagt sie, dass er nicht
eingerichtet ist. Was eingebracht wurde, bleibt in beiden Fällen. Die leeren Docker-Netze `c4visual_knowledge` und `c4visual_knowledge-out` bleiben übrig und tun nichts.

## Beide zusammen aktualisieren

Beide Images tragen dieselbe Version, und der Server gibt einem Container mit einer anderen Version keine Aufträge: Die Seite in der Administration nennt beide Versionen.
`docker compose pull` und `docker compose up -d` aus [Aktualisieren](upgrade.md) nehmen beide mit.

Wenn `.env` das Image des Servers nennt (`C4V_IMAGE`), zum Beispiel mit einem Digest, nennen Sie dort auch dieses, und ändern Sie bei jeder Aktualisierung beide Zeilen:

```ini
C4V_IMAGE=ghcr.io/c4visual/c4visual:<version>@sha256:<IMAGE-DIGEST des Release>
C4V_KNOWLEDGE_IMAGE=ghcr.io/c4visual/c4visual-knowledge:<version>@sha256:<KNOWLEDGE-IMAGE-DIGEST des Release>
```

Es ist signiert wie das Image des Servers; [Das Image prüfen](install.md#das-image-prüfen) geht mit seinem Namen anstelle des Servers. Seine npm-Pakete und ihre Lizenzen liegen in `/app` des
Images und bei den Dateien des Release (`c4visual-knowledge-image-…`).

## Eigene Compose-Datei oder eigene Netze

Eine Aktualisierung braucht die neuen Teile von `compose.yaml` nicht. Wenn Sie eine eigene Compose-Datei pflegen, funktioniert ohne sie alles wie bisher. Für den Container übernehmen
Sie aus der `compose.yaml` des Release: den Dienst `knowledge`; die Netze `knowledge` (mit `internal: true`) und `knowledge-out`; und für den Dienst `c4visual` die Variablen
`C4V_KNOWLEDGE_TOKEN`, `C4V_KNOWLEDGE_TOKEN_FILE` und `C4V_KNOWLEDGE_HOSTS` sowie die Zeilen `networks: [default, knowledge]`.

Nennt eine `compose.override.yaml` Netze für `c4visual`, ergänzt Compose die beiden des Servers, `default` und `knowledge`, um Ihre. Der Server erreicht weiterhin alles, was er erreicht hat. Ist er
aber in mehr als einem gewöhnlichen Netz, wählt Docker, über welches sein veröffentlichter Port hereinkommt. Prüfen Sie deshalb nach der Aktualisierung `remoteAddress` im Log, und nennen Sie, wenn
`C4V_TRUST_PROXY` gesetzt ist, das Gateway, das dort wirklich steht, oder machen Sie Ihr anderes Netz `internal`, wenn niemand darüber hinaus muss.

Was immer Sie ändern: `C4V_TRUST_PROXY` nennt nur Ihren Reverse Proxy, nie einen weiten Bereich, in dem eines der Netze des Containers liegt. Sonst könnte der Container Client-Adressen
erfinden.

## Hosts ohne Internet

Für hochgeladene Dateien braucht der Container kein Internet. Bringen Sie die Images so auf den Host wie die anderen:

```sh
docker pull ghcr.io/c4visual/c4visual:<version>
docker pull ghcr.io/c4visual/c4visual-knowledge:<version>
docker pull postgres:17@sha256:<Digest aus compose.yaml>
docker tag postgres:17@sha256:<Digest aus compose.yaml> postgres:17-c4visual
docker save --output c4visual-<version>.tar ghcr.io/c4visual/c4visual:<version> \
  ghcr.io/c4visual/c4visual-knowledge:<version> postgres:17-c4visual
# auf dem Host ohne Internet:
docker load --input c4visual-<version>.tar
```

Ein Digest übersteht den Weg über eine Datei nicht immer, deshalb bekommt PostgreSQL einen eigenen Tag. Nennen Sie ihn in `compose.override.yaml` auf diesem Host:

```yaml
services:
  postgres:
    image: postgres:17-c4visual
```

Eine eigene Registry geht auch: Nennen Sie deren Images mit `C4V_IMAGE` und `C4V_KNOWLEDGE_IMAGE` in `.env`.

## Beide aus dem Quellcode bauen

Wie in [Das Image aus dem Quellcode bauen](install.md#das-image-aus-dem-quellcode-bauen), mit einer Datei mehr. In `.env`:

```ini
C4V_IMAGE=c4visual:local
C4V_KNOWLEDGE_IMAGE=c4visual-knowledge:local
```

```sh
docker compose -f compose.yaml -f compose.build.yaml -f compose.build.knowledge.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
```

Bauen Sie immer beide aus demselben Checkout: Ein anderer Commit zählt als andere Version.

## Zwei einzelne Container, ohne Compose

Für Plattformen, die einzelne Container statt einer Compose-Datei starten, zum Beispiel Unraid. Die Schritte 1, 3, 4 und 5 aus [Einschalten](#einschalten) gelten auch hier: die Zugangsdaten, die Routen am Reverse Proxy, die Firewall-Regel und der Selbsttest. Dieser Container braucht zwei einfache Variablen: die Adresse des Servers und die Zugangsdaten. Die Zugangsdaten braucht auch der
Server.

| Variable | An welchem Container | Wert |
|---|---|---|
| `C4V_KNOWLEDGE_TOKEN` | an beiden | derselbe erzeugte Wert |
| `C4V_KNOWLEDGE_SERVER_URL` | am Wissens-Container | der Server, wie dieser Container ihn sieht, zum Beispiel `http://c4visual:3000` |

Legen Sie ein Docker-Netz an, und nehmen Sie beide Container hinein, damit der Name `c4visual` funktioniert; PostgreSQL bleibt draußen: Der Server ist dann in zwei Netzen. Legen Sie es mit
`--internal` an: Sonst kann der veröffentlichte Port des Servers darüber hereinkommen, und `C4V_TRUST_PROXY` passt nicht mehr. Der Wissens-Container bekommt ein zweites Netz als Weg ins Internet. Die
Grenzen aus `compose.yaml` setzt dort niemand für Sie, setzen Sie sie also von Hand:

```sh
docker network create --internal --opt com.docker.network.bridge.name=c4v-knowledge c4visual_knowledge
docker network create --opt com.docker.network.bridge.name=c4v-know-out c4visual_knowledge-out
docker network connect c4visual_knowledge c4visual
docker create --name c4visual-knowledge --restart unless-stopped --init \
  --network c4visual_knowledge \
  --read-only --tmpfs /tmp:size=64m --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 2g --memory-swap 2g --cpus 2 --pids-limit 256 \
  --env C4V_KNOWLEDGE_SERVER_URL=http://c4visual:3000 \
  --env C4V_KNOWLEDGE_TOKEN=<der erzeugte Wert> \
  ghcr.io/c4visual/c4visual-knowledge:<version>
docker network connect c4visual_knowledge-out c4visual-knowledge
docker start c4visual-knowledge
```

Auf Unraid gehören die Optionen ab `--init` in *Extra Parameters* der Vorlage (ohne `--network`, `--env` und das Image, die eigene Felder haben). Es wird kein Port und kein Pfad zugeordnet.
Die beiden Netze tragen die Namen, nach denen [die Firewall-Regel](#die-firewall-regel) sucht. Auf einer Plattform ohne systemd, wie Unraid, passt Schritt 3 dort nicht:
Lassen Sie das Skript beim eigenen Start der Plattform laufen, vor ihren Containern. Auf einem echten Unraid sind diese Schritte noch nicht ausprobiert.

**Aktualisieren Sie beide zusammen,** auch wenn ein Werkzeug die Aktualisierungen einzeln anbietet. Dazwischen zeigt die Seite in der Administration „Verschiedene Versionen“ mit
beiden Nummern. Das ist normal, und es geht nichts verloren: Die Aufträge warten, bis beide gleich sind, danach gehen sie weiter.

## Wenn es nicht klappt

| Die Seite sagt | Was zu tun ist |
|---|---|
| Nicht eingerichtet | Dem Server fehlen die Zugangsdaten: Setzen Sie `C4V_KNOWLEDGE_TOKEN`, und starten Sie ihn neu; den Schnellstart starten Sie [mit beiden Dateien](#schnellstart). Ein Container, der ohne die richtigen Zugangsdaten fragt, wird dort ebenfalls genannt |
| Noch nicht gemeldet, nicht erreichbar | `docker compose ps` und `docker compose logs knowledge`. Steht `COMPOSE_PROFILES=knowledge` noch in `.env`? Beim Schnellstart: Nannte der letzte Befehl beide Dateien? Auch eine Firewall-Regel zwischen beiden zeigt sich hier |
| Verschiedene Versionen | Bringen Sie beide auf dieselbe Version ([oben](#beide-zusammen-aktualisieren)) |
| Verbunden, aber aus dem Internet wird nichts gelesen | Der Dialog der Quelle nennt den Grund. Einen Host, den der Container nicht kennt: `C4V_KNOWLEDGE_HOSTS` ist bei beiden verschieden, starten Sie beide neu. Einen Host, der nicht gefunden wird: der DNS-Server oder [die Firewall-Regel](#die-firewall-regel) |

Der Server hängt nicht vom Container ab: `/api/v1/health` bleibt ohne ihn `ok`. Die eigene Zustandsprüfung des Containers schlägt fehl, wenn seine Arbeit stillsteht oder er keine Zugangsdaten hat, nicht, wenn
der Server weg ist.

# Aktualisieren

<p class="lead">Von einem Release zum nächsten: was Sie zuerst lesen, die Schritte, und wie oft.</p>

## Vor dem Aktualisieren

Auf Kubernetes gelten die Schritte aus [Auf Kubernetes aktualisieren](kubernetes.md#auf-kubernetes-aktualisieren);
die Release Notes lesen Sie genauso. Ist der [Wissens-Container](knowledge-container.md#beide-zusammen-aktualisieren) eingeschaltet, nehmen die Schritte
unten beide Images mit; ohne ihn ist für ihn nichts zu tun.

Lesen Sie vor dem Aktualisieren den Eintrag des neuen Release in den [Änderungen](changelog.md):
Er nennt die Schritte, die ein Update braucht, etwa eine Einstellung, die vor dem Start der neuen
Version zu ändern ist. Ab dem Release nach 0.3.4 beginnt jeder Eintrag mit `Upgrade notes`, vier
Zeilen dazu, ob das Datenbankschema migriert, ob sich das PostgreSQL-Image ändert, welche
Konfiguration sich ändert und welche Handgriffe nötig sind (`unchanged` und `none` stehen
ausdrücklich da). Lesen Sie sie auch für jedes Release, das Sie überspringen.

**Sie dürfen Releases überspringen.** Der Server wendet alle ausstehenden Datenbankmigrationen der Reihe
nach an, von welcher Version Sie auch kommen. Eine Aktualisierung in einem Schritt ist ab Version 0.4.0
getestet: Jedes Release startet auf den Daten des letzten Release jeder Nebenversion seither. Von einer
älteren Version geht es genauso, ist aber nicht getestet: Erstellen Sie die Sicherung aus Schritt 1 und
probieren Sie die Aktualisierung nach Möglichkeit zuerst an einer wiederhergestellten Kopie.

## Die Schritte

1. Lesen Sie die Release Notes und **erstellen Sie eine Sicherung**
   ([Sichern und wiederherstellen](backup.md#eine-sicherung-erstellen)). Datenbankmigrationen
   gehen nur vorwärts; ein Zurückgehen heißt, zuerst das alte Release wieder zu nehmen (seinen Tag auschecken, das alte `C4V_IMAGE` eintragen und
   das alte `C4V_KNOWLEDGE_IMAGE`, falls es in `.env` steht; aus dem Quellcode gebaut: das alte `C4V_VERSION` eintragen und neu bauen) und dann diese Sicherung wiederherzustellen. Eine ältere
   Version verweigert den Start auf einer Datenbank, die eine neuere Version migriert hat: Mit
   `restart: unless-stopped` startet ihr Container dann in einer Schleife neu, und
   `docker compose logs c4visual` zeigt `startup failed` mit
   `The database was migrated by a newer C4visual than this build`. Starten Sie wieder die neuere
   Version, oder stellen Sie die Sicherung wieder her.
2. Holen Sie das neue Release, setzen Sie `C4V_IMAGE` in `.env` auf seine Version
   (`ghcr.io/c4visual/c4visual:<new version>`), ebenso `C4V_KNOWLEDGE_IMAGE`, falls es dort steht, laden Sie sein Image,
   [prüfen](install.md#das-image-prüfen) Sie es und starten Sie es:

   ```sh
   git fetch --tags
   git checkout <new release tag>
   docker compose pull
   docker compose up -d
   ```

   [Aus dem Quellcode](install.md#das-image-aus-dem-quellcode-bauen) gebaut: Setzen Sie `C4V_VERSION` in
   `.env` auf die neue Version (oder ihren Tag) und bauen Sie neu, statt zu laden; der Build-Befehl
   stempelt den neuen Commit ein. Eine Zeile `C4V_COMMIT` in `.env` wirkt nicht; Sie können sie
   löschen. Mit dem Wissens-Container bauen Sie [beide Images](knowledge-container.md#beide-aus-dem-quellcode-bauen).

   ```sh
   docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
   docker compose up -d
   ```

   Der Server wendet ausstehende Datenbankmigrationen beim Start an und kompiliert zwischengespeicherte
   Modelle beim ersten Zugriff mit der neuen Engine neu. Vergleichen Sie `.env.example` mit Ihrer
   `.env` auf neue Variablen.

   Ihre eigenen Compose-Einstellungen (Ressourcengrenzen, die Unternehmens-CA, die Schlüsseldatei
   der KI, das Token der Spiegelung) gehören in die eine `compose.override.yaml` neben
   `compose.yaml`, die `docker compose up -d` von selbst liest. Eine Installation, die mit
   zusätzlichen Dateien gestartet wurde (`-f compose.ai.yaml`, `-f compose.mirror.yaml`), verliert
   mit dem einfachen Befehl deren Einbindungen, und der Server verweigert dann den Start: Übernehmen
   Sie ihre Zeilen vor der Aktualisierung in `compose.override.yaml`.
3. Prüfen Sie `docker compose ps` und `docker compose logs c4visual`. Die Zeile `server ready`, das
   öffentliche `/api/v1/health` und der Dialog „Über C4visual“ im Kontomenü nennen dieselbe laufende
   Version und den vollständigen Commit; die MCP-Initialisierung meldet diese Version. Ein
   Entwicklungs-Image lautet `<root version>-dev+<12 commit digits>`; ein Build ohne Stempel lautet
   ausdrücklich `dev+unknown` und meldet einen leeren Commit (null). Alte Images (und der Cache
   eines Builds aus dem Quellcode) bleiben auf der Festplatte, bis `docker image prune` (und
   `docker builder prune`) sie entfernen.
4. Aktualisieren Sie danach die Kommandozeile `c4visual` und die VS-Code-Erweiterung auf dasselbe
   Release ([Werkzeuge für Experten](../model/expert-tools.md)). Der Server kommt zuerst: Neuere Werkzeuge können Dateien
   annehmen, die ein älterer Server noch ablehnt.

## Dateien, Rhythmus und Basis-Images

**Ihre Architekturdateien.** Eine Aktualisierung schreibt die `.c4v`-, `.bpmn`- und `.md`-Dateien im
Git-Repository nie um. Ein Arbeitsbereich, der kompiliert, kompiliert auch mit späteren Releases;
ein Release, das die Sprache ändert, sagt das in seinen Release Notes, und eine inkompatible
Änderung kommt mit einer neuen Hauptversion der Sprache und einem Migrationshinweis für bestehende
Dateien (das [Kompatibilitätsversprechen](../../reference/language-specification.md) der
Sprachreferenz).

**Wie oft.** Aktualisieren Sie auf jedes Release, mindestens einmal im Monat und innerhalb einer
Woche nach einem Release, das eine Sicherheitskorrektur nennt
([Sicherheitsrichtlinie](../../../SECURITY.md): nur das neueste Release bekommt Korrekturen). Die
Basis-Images sind
per Digest festgelegt: das Node-24-Image des Dockerfiles (`node:24-trixie-slim@sha256:…`) und das
PostgreSQL-17-Image aus `compose.yaml` (`postgres:17@sha256:…`). Zwischen zwei Aktualisierungen
ändert sich nichts an Ihrer Installation. Wenn Debian, Node oder PostgreSQL Korrekturen
veröffentlichen, schlägt Dependabot dem Projekt innerhalb einer Woche die neuen Digests vor, und ein
wöchentlicher Neubau prüft das Image auf bekannte Schwachstellen (Trivy); das nächste Release
bringt die Korrekturen. Ein aus dem Quellcode gebautes Image kann die Debian-Sicherheitsupdates
zwischen zwei Releases übernehmen: Bauen Sie es einmal im Monat ohne den Schicht-Cache neu, damit
das Image sie auf die Basispakete der Laufzeit anwendet und git und seine Zertifikate neu
installiert. Das schließt Korrekturen ein, die veröffentlicht werden, bevor das Node-Image der
Herausgeber neu gebaut ist:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --no-cache --build-arg C4V_COMMIT=$(git rev-parse HEAD) c4visual
docker compose up -d
```

Eine neue Node-Hauptversion kommt mit C4visual selbst: Ein neueres Release ändert das Dockerfile,
und die Aktualisierung oben wendet es an.

**PostgreSQL-Hauptversionen** (z. B. 17 → 18) brauchen einen Dump und ein Wiederherstellen:
Sichern Sie, ändern Sie das Image in `compose.yaml` (Tag und Digest;
`docker buildx imagetools inspect postgres:18` gibt den Digest aus) und
[stellen Sie](backup.md#wiederherstellen) dann in das neue, leere Volume wieder her.

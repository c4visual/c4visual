# Reverse Proxy

<p class="lead">Der Proxy vor C4visual: was er leisten muss, vollständige Beispiele für Caddy, Traefik, nginx und IIS, und wie Sie sie prüfen.</p>

Der Proxy terminiert TLS und leitet alles an `http://127.0.0.1:3000` (`C4V_HTTP_PORT`) weiter. Der
Server braucht keine besonderen Anfrage-Header; er bildet seine eigenen Links (die
OIDC-Redirect-URLs, die Links in MCP- und Git-Antworten, den Code auf einem gedruckten Dokument)
aus `C4V_PUBLIC_URL`, und `https` dort macht das Sitzungscookie `Secure`. Was der Proxy tun muss:

- **Header:** Der Server sendet mit jeder Antwort seine eigenen Header `Content-Security-Policy`,
  `X-Content-Type-Options` und `Referrer-Policy`: Überschreiben Sie sie nicht, und ergänzen Sie am
  Proxy keine zweite CSP und kein `X-Frame-Options` (Browser setzen jede Richtlinie durch, die sie
  erhalten, sodass eine zweite die App beschädigen kann). HSTS (`Strict-Transport-Security`)
  gehört an den Proxy, weil TLS dort endet. Einzelheiten:
  [Sicherheits-Header](#sicherheits-header).
- **Größe des Anfrageinhalts:** Erlauben Sie Anfrageinhalte von mindestens dem Doppelten von
  `C4V_UPLOAD_MAX_MB` plus 1 MB für Uploads (41 MB beim Standard von 20; die Beispiele nutzen
  64 MB als Reserve), vom 1,4-Fachen von `C4V_PICTURE_MAX_MB` plus 1 MB für Bilder (15 MB beim Standard
  von 10) und mindestens `C4V_GIT_MAX_PUSH_MB` (Standard 100) auf `/git`. Mit dem Wissens-Container außerdem mindestens
  `C4V_KNOWLEDGE_FILE_MAX_MB` und `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (Standard je 100); dafür brauchen die Beispiele eine Änderung
  ([Große Dateien für den Container](#die-routen-des-wissens-containers)).
- **`/git`** ([Git-Zugriff](git-and-mirror.md#git-zugriff)): in beide Richtungen
  gestreamt, ungepuffert und unkomprimiert, mit unverändert durchgereichtem Header
  `Authorization`; ein großer erster Clone oder Push dauert Minuten, erlauben Sie deshalb
  300 Sekunden zwischen zwei Lesevorgängen. Ein Proxy, der eine eigene Basic-Authentifizierung
  betreibt, muss `/git` C4visual überlassen.
- **Gestreamte Antworten:** Eine Interviewantwort kommt als `text/event-stream`; der Proxy muss sie
  weitergeben, sobald sie eintrifft, ohne sie zu puffern oder zu komprimieren.
- **Lese-Zeitlimit:** „KI-Bewertung erstellen“ und „Als Vorschlag entwerfen“ an einem Wertstrom
  ([KI-Assistent](ai-assistant.md)) sind je eine Anfrage, die bis zu zwei Minuten dauert. Erlauben
  Sie überall mindestens 180 Sekunden zwischen zwei Lesevorgängen; mit der Vorgabe eines Proxys von
  60 Sekunden antwortet er stattdessen mit `504`. Caddy, das Traefik-Beispiel und das IIS-Beispiel
  brauchen nichts; das nginx-Beispiel setzt es.
- **MCP-Anmeldung** ([so geht sie](install.md#mcp-anmeldung)): `/.well-known/oauth-protected-resource`,
  `/.well-known/oauth-authorization-server` und `/oauth/` gehen wie alles andere an C4visual. Ein
  Proxy, der `/.well-known/` selbst beantwortet (über seine eigenen ACME-Challenges hinaus), muss
  diese Pfade durchreichen.
- **Komprimierung:** Der Server komprimiert seine API-Antworten ab 1 KB (Brotli oder gzip, wenn
  der Browser es annimmt), sodass ein großes Modell (Megabytes JSON) ohne Komprimierung am Proxy
  schnell lädt. `/git`, die gestreamten Antworten und die Dateien der Web-App gehen unkomprimiert
  hinaus. Ein Proxy, der komprimiert, muss `/git` und `text/event-stream` auslassen.
- **Client-Adressen im Log:** Hinter dem Proxy zeigt das Anfrage-Log des Servers die Adresse des
  Proxys (`remoteAddress`). Um dort die Adresse des Browsers zu sehen, sendet der Proxy
  `X-Forwarded-For` (Caddy und Traefik tun das standardmäßig, das nginx-Beispiel unten setzt ihn;
  prüfen Sie es bei einem anderen Proxy), und `C4V_TRUST_PROXY` nennt die Adresse oder den
  Adressbereich des Proxys, wie der Server ihn sieht, zum Beispiel
  `C4V_TRUST_PROXY=172.18.0.1`. Mit `compose.yaml` und dem Proxy auf demselben Host ist das das
  Gateway des Compose-Netzes `c4visual_default`:
  `docker network inspect c4visual_default --format '{{(index .IPAM.Config 0).Gateway}}'`. Der
  Header jedes anderen wird ignoriert, sodass ein Client, der Port 3000 direkt erreicht, seine
  Adresse nicht fälschen kann. Zwei Dinge nutzen ihn: das Log und die Anmeldegrenze jeder Anmeldung
  mit Passwort, des lokalen Administrators und der lokalen Konten (10 Fehlversuche in 10 Minuten je
  Client-Adresse, ein IPv6-Client zählt nach seinem /64,
  [Der lokale Administrator](sign-in.md#der-lokale-administrator)). Ohne `C4V_TRUST_PROXY`
  hat jeder Browser die Adresse des Proxys, und diese Grenze zählt für die ganze Installation.
  Nichts anderes wird nach Adresse erlaubt oder abgelehnt, und das Audit-Log speichert keine.
- **Anmeldegrenze am Proxy (optional):** C4visual begrenzt die lokale Anmeldung selbst; eine Grenze
  auf `/api/v1/auth/login` am Proxy hält eine Flut auf, bevor sie den Server erreicht. In nginx
  zum Beispiel mit diesen Zeilen im Block `http`, die einen IPv6-Client wie der Server nach seinem
  /64 zählen, dem Netz eines Anschlusses:

  ```nginx
  map $binary_remote_addr $client_key {
      default                         $binary_remote_addr;
      "~(?s)^(?<client_net>.{8}).{8}$" $client_net;
  }
  limit_req_zone $client_key zone=c4vlogin:1m rate=30r/m;
  ```

  und `limit_req zone=c4vlogin burst=10 nodelay;` in einer `location = /api/v1/auth/login`, die
  wie der Rest weiterleitet.
- **Eine Adresse.** Die Seiten der App senden ihre Änderungen mit dem Header `Origin` des
  Browsers, und der Server nimmt eine Änderung aus einer Anmeldesitzung nur an, wenn diese Origin
  die von `C4V_PUBLIC_URL` ist oder der Host, an den die Anfrage ging. Andere Origins, auch andere
  Namen und Ports derselben Domain, erhalten 403 `Origin not allowed`, und der Server protokolliert
  `cross-origin request refused` mit der Origin. Schlägt nach einer Änderung am Proxy jedes
  Speichern so fehl, passt `C4V_PUBLIC_URL` nicht zu der Adresse, die die Benutzer öffnen.

Jedes Beispiel unten ist für `c4visual.example.com` vollständig; ersetzen Sie den Namen und die
Pfade der Zertifikate.

**Getestet:** Die Beispiele für Caddy, Traefik und nginx laufen wie geschrieben, jeweils vor einem
Stack aus `compose.yaml`, und bestehen die Prüfungen aus [Die Header prüfen](#die-header-prüfen),
die Umleitung von http auf https, beide Anmeldungen, die MCP-Anmeldung, einen Upload, Git-Clone und
-Push auf `/git` und eine ungepuffert gestreamte Interviewantwort. Das IIS-Beispiel ist auf einem
echten IIS-Server ungetestet.


## Sicherheits-Header

Der Server setzt diese Header bei jeder Antwort (die App-Hülle, ihre Dateien, die API, `/mcp` und
`/git`), sodass der Proxy sie unverändert durchreicht:

| Header | Wert |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; …` (das Firmenlogo erhält eine strengere) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |

Der Proxy ergänzt nur `Strict-Transport-Security` (HSTS): Der Server sieht hinter dem Proxy
einfaches HTTP, deshalb weiß nur der Proxy, dass der Browser über HTTPS kam. Jedes Beispiel unten
setzt `max-age=31536000` (ein Jahr), ohne `includeSubDomains` oder `preload`, die auch jeden
anderen Namen der Unternehmensdomain an HTTPS binden würden; ergänzen Sie sie nur, wenn die
HSTS-Richtlinie Ihres Unternehmens es so vorsieht.

Lassen Sie jeden anderen Sicherheits-Header aus dem Proxy heraus. Härtungs-Snippets und
Anleitungen ergänzen sie in großer Zahl, und jeder davon schadet hier:

- **Eine zweite `Content-Security-Policy`.** Ein Browser setzt jede Richtlinie durch, die er
  erhält, also darf eine Antwort nur, was alle zusammen erlauben: Ein allgemeines
  `default-src 'self'` ohne `style-src 'unsafe-inline'` beschädigt die Dialoge und Menüs, eines
  ohne `img-src data:` die Brotkrumen der Unterprozesse in der Prozessansicht. Ersetzt man
  stattdessen die Richtlinie des Servers, gehen `frame-ancestors 'none'` und die strengere
  Richtlinie des Logos verloren.
- **`X-Frame-Options`.** Das `frame-ancestors 'none'` des Servers verbietet das Einbetten in Frames
  bereits, und Browser ignorieren `X-Frame-Options`, wenn eine CSP `frame-ancestors` enthält; ein
  zweiter Header schafft nur eine zweite Stelle, die stimmen muss.
- **Eine weitere `Referrer-Policy`.** `no-referrer` lässt den Browser bei einem `POST` an dieselbe
  Origin `Origin: null` senden, was der MCP-Endpunkt ablehnt (`403`).
- **`X-Content-Type-Options` noch einmal.** Harmlos, aber der Server sendet ihn bereits; eine Kopie
  am Proxy ist eine Stelle mehr, die im Gleichschritt bleiben muss.

Woher diese kommen, je Proxy:

- **Caddy:** ein gemeinsames Snippet wie `(security_headers)` mit `header { … }`, eingebunden mit
  `import`. Je nach `defer` sendet Caddy einen solchen Header neben dem des Servers oder an seiner
  Stelle; so oder so behalten Sie nur die HSTS-Zeile.
- **Traefik:** eine `headers`-Middleware mit `contentSecurityPolicy`, `frameDeny`,
  `customFrameOptionsValue`, `contentTypeNosniff`, `browserXssFilter` oder `referrerPolicy`, oft
  am Entry Point für jeden Router angehängt. Geben Sie dem Router von C4visual eine Middleware mit
  nur den `sts*`-Optionen, wie unten.
- **nginx:** ein `include` einer Härtungsdatei (die `snippets/security-headers.conf` vieler
  Anleitungen, `h5bp/security/*.conf` von H5BP) mit `add_header X-Frame-Options`,
  `add_header Content-Security-Policy` und Ähnlichem, oft im Block `http` der `nginx.conf`, den
  jeder `server` erbt. nginx verwirft außerdem die geerbten `add_header`-Zeilen in jedem Block, der
  ein eigenes `add_header` hat: Ergänzen Sie eines in einer `location`, wiederholen Sie dort die
  HSTS-Zeile.
- **IIS:** Antwort-Header, die im IIS-Manager für den ganzen Server gesetzt sind (*HTTP Response
  Headers* am Serverknoten, im deutschen IIS-Manager *HTTP-Antwortheader*), erbt die Site. Entfernen
  Sie sie in der `web.config` der Site mit `<remove name="X-Frame-Options" />` (und ebenso für
  eine CSP), wie es das Beispiel für `X-Powered-By` tut.

Nach der Einrichtung [prüfen Sie die Header](#die-header-prüfen) über den Proxy.

## Caddy

Caddy holt und erneuert ein Zertifikat selbst (oder nutzt Ihres, unten), streamt Anfrage- und
Antwortinhalte und hat standardmäßig keine Größengrenze, braucht also für `/git` und die
gestreamten Antworten nichts Besonderes. Ergänzen Sie keine `encode`-Direktive (sie würde `/git`
komprimieren). `Caddyfile`:

```caddy
c4visual.example.com {
	# With the company's own certificate instead of an automatic one:
	# tls /etc/caddy/tls/c4visual.example.com.crt /etc/caddy/tls/c4visual.example.com.key
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:3000
}
```

## Traefik

Das Beispiel gilt für Traefik 3.6.4 oder neuer. Traefik 3 streamt Anfrage- und Antwortinhalte,
gibt Antworten vom Typ `text/event-stream` weiter, sobald sie eintreffen, und setzt keine
Größengrenze, solange keine `buffering`- oder `compress`-Middleware am Router hängt; ergänzen Sie
keine von beiden. Zwei Einstellungen des Entry Points müssen geändert werden: Traefik liest eine
ganze Anfrage samt Inhalt standardmäßig innerhalb von 60 Sekunden (`readTimeout`), zu kurz für
einen großen Push, und 3.6.4 bis 3.6.6 lehnen standardmäßig einen kodierten Schrägstrich im Pfad
ab, den die URLs der App enthalten (`/api/v1/refs/scenario%2Fsoll-2027/model`). 3.6.7 und neuer
erlauben ihn standardmäßig wieder; die `encodedCharacters`-Zeilen bleiben, damit das Beispiel auch
auf 3.6.4 bis 3.6.6 läuft. Auf einem 3.x-Release vor 3.6.4 entfernen Sie die beiden
`encodedCharacters`-Zeilen: Diese Releases kennen die Einstellung nicht, verweigern mit ihr den
Start und lassen kodierte Schrägstriche standardmäßig durch. Das Beispiel nimmt an, dass Traefik
auf dem Host läuft (`127.0.0.1:3000` ist dort der Port von C4visual) und seine Routen aus einer
Datei liest. Die statische Konfiguration, `/etc/traefik/traefik.yml`:

```yaml
entryPoints:
  web:
    address: ":80"
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
  websecure:
    address: ":443"
    http:
      encodedCharacters:
        allowEncodedSlash: true   # /api/v1/refs/scenario%2Fsoll-2027/...
    transport:
      respondingTimeouts:
        readTimeout: 600s         # a whole request, body included: a large push takes minutes

providers:
  file:
    filename: /etc/traefik/c4visual.yml
```

Die Routen, `/etc/traefik/c4visual.yml`:

```yaml
http:
  routers:
    c4visual:
      rule: Host(`c4visual.example.com`)
      entryPoints: [websecure]
      middlewares: [c4visual-hsts]
      service: c4visual
      tls: {}
  middlewares:
    c4visual-hsts:
      headers:
        # Strict-Transport-Security only: the server sends its other headers itself.
        stsSeconds: 31536000
  services:
    c4visual:
      loadBalancer:
        servers:
          - url: http://127.0.0.1:3000

tls:
  certificates:
    - certFile: /etc/traefik/tls/c4visual.example.com.crt
      keyFile: /etc/traefik/tls/c4visual.example.com.key
```

Mit Let's Encrypt oder dem ACME-Server des Unternehmens statt einer Zertifikatsdatei ersetzen Sie
`tls: {}` durch `tls: { certResolver: <name> }` und entfernen den Block `tls` am Ende. Traefik lädt
die Routendatei von selbst neu; eine Änderung an `traefik.yml` braucht einen Neustart.

## nginx

Der Server kennzeichnet seine gestreamten Antworten mit `X-Accel-Buffering: no`, sodass nginx sie
ungepuffert weitergibt; `/git` erhält eine eigene `location`, in der Pufferung, Komprimierung und
Größengrenze auf Git abgestimmt sind. `proxy_http_version 1.1` lässt nginx einen Push streamen, den
Git in Teilen sendet (mit HTTP/1.0 zum Server puffert nginx einen solchen Inhalt, was auch immer
`proxy_request_buffering` sagt). Eine Datei in `/etc/nginx/conf.d/` (oder eine Site in
`sites-available/`):

```nginx
server {
  listen 80;
  server_name c4visual.example.com;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  server_name c4visual.example.com;
  ssl_certificate     /etc/nginx/tls/c4visual.example.com.crt;
  ssl_certificate_key /etc/nginx/tls/c4visual.example.com.key;
  add_header Strict-Transport-Security "max-age=31536000" always;

  client_max_body_size 64m;    # at least 2 x C4V_UPLOAD_MAX_MB + 1 MB and 1.4 x C4V_PICTURE_MAX_MB + 1 MB

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 180s;   # an AI value stream review takes up to two minutes
  }

  location /git/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 300s;   # a large first clone takes a while
    client_max_body_size 100m; # at least C4V_GIT_MAX_PUSH_MB
    gzip off;
  }
}
```

Prüfen und laden Sie sie mit `nginx -t && systemctl reload nginx`.

## IIS

IIS 10 unter Windows Server leitet mit zwei Erweiterungen von Microsoft weiter: **URL Rewrite** 2.1
und **Application Request Routing (ARR)** 3.0. Installieren Sie beide, dann:

1. **Den Proxy einschalten** (auf Serverebene, in einer Eingabeaufforderung mit
   Administratorrechten). `responseBufferLimit` 0 gibt `/git` und die gestreamten Antworten weiter,
   sobald sie eintreffen; `timeout` erlaubt einen großen Clone oder Push; der Host-Header bleibt
   der, den der Browser gesendet hat. Diese Einstellungen gelten für jede Site dieses IIS-Servers.
   Lassen Sie im IIS-Manager (Serverknoten, *Application Request Routing Cache* → *Server Proxy
   Settings*) die Option **Include TCP port from client IP** ausgeschaltet: `X-Forwarded-For`
   nennt dann nur die Adresse des Clients.

   ```bat
   %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/proxy /enabled:"True" /preserveHostHeader:"True" /responseBufferLimit:"0" /timeout:"00:05:00" /commit:apphost
   ```

2. **Eine Site anlegen**, `c4visual`, mit einem leeren Ordner (zum Beispiel
   `C:\inetpub\c4visual`), einer `https`-Bindung für `c4visual.example.com` mit dem Zertifikat und
   nur **Anonyme Authentifizierung** eingeschaltet: Standard- oder Windows-Authentifizierung an der
   Site würde den Header `Authorization` an sich nehmen, den Git und die API-Tokens brauchen.

3. **Diese `web.config` in den Ordner der Site legen.** Die Regel leitet `{UNENCODED_URL}` weiter
   (Pfad und Query genau wie gesendet) statt des dekodierten Pfads, weil die URLs der App kodierte
   Schrägstriche enthalten (`/api/v1/refs/scenario%2Fsoll-2027/model`); `allowDoubleEscaping` lässt
   solche Pfade und ein `+` durch die Anforderungsfilterung. `maxAllowedContentLength` ist in
   Bytes angegeben: 128 MB decken einen Upload (2 x `C4V_UPLOAD_MAX_MB` + 1 MB) und einen Push
   (`C4V_GIT_MAX_PUSH_MB`) ab. Die Komprimierung ist aus, sodass `/git` und die gestreamten
   Antworten nicht komprimiert werden.

   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <configuration>
     <system.webServer>
       <rewrite>
         <rules>
           <rule name="C4visual" stopProcessing="true">
             <match url=".*" />
             <action type="Rewrite" url="http://127.0.0.1:3000{UNENCODED_URL}" appendQueryString="false" />
           </rule>
         </rules>
       </rewrite>
       <security>
         <requestFiltering allowDoubleEscaping="true">
           <requestLimits maxAllowedContentLength="134217728" />
         </requestFiltering>
       </security>
       <urlCompression doStaticCompression="false" doDynamicCompression="false" />
       <httpProtocol>
         <customHeaders>
           <remove name="X-Powered-By" />
           <add name="Strict-Transport-Security" value="max-age=31536000" />
         </customHeaders>
       </httpProtocol>
     </system.webServer>
   </configuration>
   ```

4. **Prüfen:** `https://c4visual.example.com/api/v1/health` antwortet `{"status":"ok", …}`, und
   das `git clone https://c4visual.example.com/git/c4visual.git` eines Experten fragt nach dem
   API-Token ([Git-Zugriff](git-and-mirror.md#git-zugriff)).

Läuft C4visual in einer Linux-VM, verwenden Sie in der Rewrite-Regel die Adresse der VM statt
`127.0.0.1`, setzen Sie `C4V_BIND_ADDRESS=<Docker-host-internal-LAN-IP>` und erlauben Sie Port 3000
nur vom IIS-Server aus.

## Die Header prüfen

Fragen Sie von einem beliebigen Rechner, der den Proxy erreicht, die Header der App-Hülle ab:

```sh
curl -sI https://c4visual.example.com/
```

Die Antwort sollte jede dieser Zeilen genau einmal enthalten (die CSP ist länger als gezeigt) und
kein `x-frame-options`:

```text
strict-transport-security: max-age=31536000
content-security-policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; ...
x-content-type-options: nosniff
referrer-policy: same-origin
```

Fehlt `strict-transport-security`, setzt der Proxy den Header nicht (nginx: ein `add_header` in
einer `location`, siehe oben); eine zweite `content-security-policy` oder ein `x-frame-options`
stammt aus einem Härtungs-Snippet am Proxy. In PowerShell rufen Sie `curl.exe -sI ...` auf (ein
einfaches `curl` ist in Windows PowerShell 5.1 ein Alias von `Invoke-WebRequest`).

## Die Routen des Wissens-Containers

Nur mit dem optionalen [Wissens-Container](knowledge-container.md). Er fragt den Server unter `/internal/knowledge/` nach Aufträgen, innerhalb des Hosts und nie
über den Proxy. Diese Routen öffnen nur seine Zugangsdaten; am Proxy geschlossen, kann es sonst niemand auch nur versuchen. Ergänzen Sie in dem Beispiel, das Sie
verwenden:

**Caddy**, vor `reverse_proxy`:

```caddy
	respond /internal/* 404
```

**Traefik**, die Regel des Routers in `c4visual.yml`:

```yaml
      rule: Host(`c4visual.example.com`) && !PathPrefix(`/internal/`)
```

**nginx**, neben den anderen `location`-Blöcken:

```nginx
  location /internal/ {
    return 404;
  }
```

**IIS**, als erste Regel in `web.config` (auf einem echten IIS-Server ungetestet, wie das Beispiel):

```xml
           <rule name="Knowledge container" stopProcessing="true">
             <match url="^internal/" />
             <action type="CustomResponse" statusCode="404" statusReason="Not Found" statusDescription="Not Found" />
           </rule>
```

Prüfen Sie es von einem anderen Rechner aus. Die Antwort muss 404 sein, und `docker compose logs c4visual` zeigt keine Anfrage:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://c4visual.example.com/internal/knowledge/jobs/wait
```

**Große Dateien für den Container.** Dateien für Wissensquellen gehen durch den Proxy und den Server zum Container, bis zu 100 MB je Datei. C4visual
speichert eine solche Datei nirgends, ein Proxy aber vielleicht:

- **nginx** weist sie mit der Grenze des Beispiels ab (413), und mit einer höheren Grenze allein sammelt es zuerst die ganze Datei auf der eigenen Festplatte. Setzen Sie
  `client_max_body_size 110m;` für den Server, und ergänzen Sie `proxy_request_buffering off;` in `location /`, wie es in `location /git/` steht.
- **Caddy und Traefik** reichen sie mit den Beispielen oben durch, während sie ankommt.
- **IIS:** Die Grenze des Beispiels von 128 MB reicht. Ob IIS die Datei für einen Moment auf seine Festplatte legt, haben wir nicht geprüft.

Ausprobiert mit einer Datei von 100 MB durch nginx, Caddy und Traefik.

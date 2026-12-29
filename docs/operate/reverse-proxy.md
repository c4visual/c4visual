# Reverse proxy

<p class="lead">The proxy in front of C4visual: what it must do, complete examples for Caddy, Traefik, nginx and IIS, and how to check them.</p>

The proxy terminates TLS and forwards everything to `http://127.0.0.1:3000` (`C4V_HTTP_PORT`). The
server needs no special request headers; it builds its own links (the OIDC redirect URLs, the
links in MCP and git answers, the code on a printed document) from `C4V_PUBLIC_URL`, and `https`
there makes the session cookie `Secure`. What the proxy must do:

- **Headers:** the server sends its own `Content-Security-Policy`, `X-Content-Type-Options` and
  `Referrer-Policy` with every answer: do not override them, and do not add a second CSP or an
  `X-Frame-Options` at the proxy (browsers enforce every policy they get, so a second one can
  break the app). HSTS (`Strict-Transport-Security`) belongs at the proxy, since TLS ends there.
  Details: [Security headers](#security-headers).
- **Body size:** allow request bodies of at least twice `C4V_UPLOAD_MAX_MB` plus 1 MB for uploads
  (41 MB with the default of 20; the examples use 64 MB for headroom), at least 1.4 times
  `C4V_PICTURE_MAX_MB` plus 1 MB for pictures (15 MB with the default of 10), and at least
  `C4V_GIT_MAX_PUSH_MB` (default 100) on `/git`. With the knowledge container also at least
  `C4V_KNOWLEDGE_FILE_MAX_MB` and `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (default 100 each); the examples need a change for that
  ([Large files for the container](#the-knowledge-containers-routes)).
- **`/git`** ([Git access](git-and-mirror.md#git-access)): streamed in both directions, unbuffered
  and uncompressed, with the `Authorization` header passed untouched; a large first clone or push
  takes minutes, so allow 300 seconds between two reads. A proxy that runs its own Basic
  authentication must leave `/git` to C4visual.
- **Streaming answers:** an interview answer comes as `text/event-stream`; the proxy must pass it
  on as it arrives, without buffering or compressing it.
- **Read timeout:** „Create AI review“ and „Draft as proposal“ on a value stream
  ([AI assistant](ai-assistant.md)) are one request each that takes up to two minutes. Allow at
  least 180 seconds between two reads on everything; a proxy's 60-second default answers
  `504` instead. Caddy, the Traefik example and the IIS example need nothing; the nginx example
  sets it.
- **MCP sign-in** ([how it works](install.md#mcp-sign-in)): `/.well-known/oauth-protected-resource`,
  `/.well-known/oauth-authorization-server` and `/oauth/` go to C4visual like everything else. A
  proxy that answers `/.well-known/` itself (beyond its own ACME challenges) must pass these on.
- **Compression:** the server compresses its API answers from 1 KB on (brotli or gzip, when the
  browser accepts it), so a large model (megabytes of JSON) loads quickly without compression at
  the proxy. `/git`, the streamed answers and the web app's files go out uncompressed. A proxy
  that compresses must leave `/git` and `text/event-stream` alone.
- **Client addresses in the log:** behind the proxy, the server's request log shows the proxy's
  address (`remoteAddress`). To see the browser's address there, the proxy sends
  `X-Forwarded-For` (Caddy and Traefik do by default, the nginx example below sets it; check
  that another proxy does) and `C4V_TRUST_PROXY` names the proxy's address or range as the server sees it,
  for example `C4V_TRUST_PROXY=172.18.0.1`. With `compose.yaml` and the proxy on the same host,
  that is the gateway of the compose network `c4visual_default`:
  `docker network inspect c4visual_default --format '{{(index .IPAM.Config 0).Gateway}}'`. The
  header of anyone else is ignored, so a client that reaches port 3000 directly cannot fake its
  address. Two things use it: the log, and the sign-in limit of every password sign-in, the local
  admin's and the local accounts' (10 failed attempts in 10 minutes per client address, an IPv6 client counted by its /64,
  [The local admin](sign-in.md#the-local-admin)). Without
  `C4V_TRUST_PROXY` every browser has the proxy's address, and that limit counts for the whole
  install. Nothing else is allowed or refused by address, and the audit log stores none.
- **Sign-in limit at the proxy (optional):** C4visual limits the local sign-in itself; a limit
  on `/api/v1/auth/login` at the proxy stops a flood before it reaches the server. In nginx,
  for example, with these lines in the `http` block, which count an IPv6 client by its /64, the
  network of one connection, as the server does:

  ```nginx
  map $binary_remote_addr $client_key {
      default                         $binary_remote_addr;
      "~(?s)^(?<client_net>.{8}).{8}$" $client_net;
  }
  limit_req_zone $client_key zone=c4vlogin:1m rate=30r/m;
  ```

  and `limit_req zone=c4vlogin burst=10 nodelay;` in a `location = /api/v1/auth/login`
  that forwards like the rest.
- **One address.** The app's pages send their changes with the browser's `Origin` header, and
  the server takes a change from a login session only when that origin is `C4V_PUBLIC_URL`'s or
  the host the request came to. Other origins, also other names and ports of the same domain,
  get 403 `Origin not allowed`, and the server logs `cross-origin request refused` with the
  origin. If every save fails like that after a proxy change, `C4V_PUBLIC_URL` does not match
  the address people open.

Each example below is complete for `c4visual.example.com`; replace the name and the certificate
paths.

**Tested:** the Caddy, Traefik and nginx examples run as written, each in front of a
`compose.yaml` stack, and pass the checks of [Check the headers](#check-the-headers), the redirect
from http to https, both sign-ins, MCP sign-in, an upload, git clone and push on `/git`, and an
interview answer streamed unbuffered. The IIS example is untested on a real IIS server.


## Security headers

The server sets these headers on every answer (the app shell, its files, the API, `/mcp` and
`/git`), so the proxy passes them on unchanged:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; …` (the company logo gets a stricter one) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |

The proxy adds only `Strict-Transport-Security` (HSTS): the server sees plain HTTP behind the
proxy, so only the proxy knows that the browser came over HTTPS. Each example below sets
`max-age=31536000` (one year), without `includeSubDomains` or `preload`, which would bind every
other name of the company domain to HTTPS too; add them only if your company's HSTS policy says
so.

Leave every other security header out of the proxy. Hardening snippets and guides add them in
bulk, and each of these does harm here:

- **A second `Content-Security-Policy`.** A browser enforces every policy it receives, so a
  response may only do what all of them allow: a generic `default-src 'self'` without
  `style-src 'unsafe-inline'` breaks the dialogs and menus, one without `img-src data:` the
  process view's subprocess breadcrumbs. Replacing the server's policy instead loses
  `frame-ancestors 'none'` and the logo's stricter policy.
- **`X-Frame-Options`.** The server's `frame-ancestors 'none'` already forbids framing, and
  browsers ignore `X-Frame-Options` when a CSP has `frame-ancestors`; a second header only adds a
  second place to keep right.
- **Another `Referrer-Policy`.** `no-referrer` makes the browser send `Origin: null` with a
  same-origin `POST`, which the MCP endpoint refuses (`403`).
- **`X-Content-Type-Options` again.** Harmless, but the server already sends it; a copy at the
  proxy is one more place to keep in step.

Where these come from, per proxy:

- **Caddy:** a shared snippet such as `(security_headers)` with `header { … }`, pulled in with
  `import`. Depending on `defer`, Caddy sends such a header beside the server's or instead of it;
  either way, keep only the HSTS line.
- **Traefik:** a `headers` middleware with `contentSecurityPolicy`, `frameDeny`,
  `customFrameOptionsValue`, `contentTypeNosniff`, `browserXssFilter` or `referrerPolicy`, often
  attached to the entry point for every router. Give C4visual's router a middleware with only the
  `sts*` options, as below.
- **nginx:** an `include` of a hardening file (the `snippets/security-headers.conf` of many
  guides, H5BP's `h5bp/security/*.conf`) with `add_header X-Frame-Options`,
  `add_header Content-Security-Policy` and the like, often in `nginx.conf`'s `http` block, which
  every `server` inherits. nginx also drops the inherited `add_header` lines in any block that has
  an `add_header` of its own: if you add one inside a `location`, repeat the HSTS line there.
- **IIS:** response headers set for the whole server in IIS Manager (*HTTP Response Headers* at
  the server node) are inherited by the site. Remove them in the site's `web.config` with
  `<remove name="X-Frame-Options" />` (and likewise for a CSP), as the example does for
  `X-Powered-By`.

After the setup, [check the headers](#check-the-headers) through the proxy.

## Caddy

Caddy gets and renews a certificate by itself (or uses yours, below), streams request and
response bodies and has no body limit by default, so it needs nothing special for `/git` or the
streamed answers. Do not add an `encode` directive (it would compress `/git`). `Caddyfile`:

```caddy
c4visual.example.com {
	# With the company's own certificate instead of an automatic one:
	# tls /etc/caddy/tls/c4visual.example.com.crt /etc/caddy/tls/c4visual.example.com.key
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:3000
}
```

## Traefik

The example is for Traefik 3.6.4 or later. Traefik 3 streams request and response bodies,
passes `text/event-stream` answers on as they arrive and sets no body limit, as long as no
`buffering` or `compress` middleware sits on the router; add neither. Two entry point settings
need changing: Traefik reads a whole request, body included, within 60 seconds by default
(`readTimeout`), too short for a large push, and 3.6.4 to 3.6.6 refuse an encoded slash in the
path by default, which the app's URLs carry (`/api/v1/refs/scenario%2Fsoll-2027/model`).
3.6.7 and later allow it again by default; the `encodedCharacters` lines stay so the example
also runs on 3.6.4 to 3.6.6. On a 3.x release before 3.6.4, drop the two `encodedCharacters`
lines: those releases do not know the setting and refuse to start with it, and they pass
encoded slashes by default. The example assumes Traefik runs on the host (`127.0.0.1:3000` is
C4visual's port there) and reads its routes from a file. The static configuration,
`/etc/traefik/traefik.yml`:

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

The routes, `/etc/traefik/c4visual.yml`:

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

With Let's Encrypt or the company's ACME server instead of a certificate file, replace `tls: {}`
with `tls: { certResolver: <name> }` and drop the `tls` block at the end. Traefik reloads the
routes file on its own; a change to `traefik.yml` needs a restart.

## nginx

The server marks its streamed answers with `X-Accel-Buffering: no`, so nginx passes them on
unbuffered; `/git` gets its own `location` with buffering, compression and the body limit
switched to fit git. `proxy_http_version 1.1` lets nginx stream a push that git sends in chunks
(with HTTP/1.0 to the server, nginx buffers such a body whatever `proxy_request_buffering` says).
A file in `/etc/nginx/conf.d/` (or a site in `sites-available/`):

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

Check and load it with `nginx -t && systemctl reload nginx`.

## IIS

IIS 10 on Windows Server forwards with two Microsoft add-ons: **URL Rewrite** 2.1 and
**Application Request Routing (ARR)** 3.0. Install both, then:

1. **Enable the proxy** (server level, an elevated prompt). `responseBufferLimit` 0 passes `/git`
   and the streamed answers on as they arrive; `timeout` allows a large clone or push; the host
   header stays the one the browser sent. These settings apply to every site of this IIS server.
   In IIS Manager (the server node, *Application Request Routing Cache* → *Server Proxy
   Settings*), leave **Include TCP port from client IP** off: `X-Forwarded-For` then names the
   client's address alone.

   ```bat
   %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/proxy /enabled:"True" /preserveHostHeader:"True" /responseBufferLimit:"0" /timeout:"00:05:00" /commit:apphost
   ```

2. **Create a site** `c4visual` with an empty folder (for example `C:\inetpub\c4visual`), an
   `https` binding for `c4visual.example.com` with the certificate, and only **Anonymous
   Authentication** enabled: Basic or Windows authentication on the site would take the
   `Authorization` header that git and the API tokens need.

3. **Put this `web.config` into the site's folder.** The rule forwards `{UNENCODED_URL}` (path and
   query exactly as sent) rather than the decoded path, because the app's URLs carry encoded
   slashes (`/api/v1/refs/scenario%2Fsoll-2027/model`); `allowDoubleEscaping` lets such paths
   and a `+` through request filtering. `maxAllowedContentLength` is in bytes: 128 MB covers an
   upload (2 x `C4V_UPLOAD_MAX_MB` + 1 MB) and a push (`C4V_GIT_MAX_PUSH_MB`). Compression is off,
   so `/git` and the streamed answers are not compressed.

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

4. **Check it:** `https://c4visual.example.com/api/v1/health` answers `{"status":"ok", …}`, and an
   Expert's `git clone https://c4visual.example.com/git/c4visual.git` asks for the API token
   ([Git access](git-and-mirror.md#git-access)).

When C4visual runs in a Linux VM, use the VM's address instead of `127.0.0.1` in the rule, set
`C4V_BIND_ADDRESS=<Docker-host-internal-LAN-IP>` and allow port 3000 only from the IIS server.

## Check the headers

From any machine that reaches the proxy, ask for the app shell's headers:

```sh
curl -sI https://c4visual.example.com/
```

The answer should contain each of these lines exactly once (the CSP is longer than shown), and
no `x-frame-options`:

```text
strict-transport-security: max-age=31536000
content-security-policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; ...
x-content-type-options: nosniff
referrer-policy: same-origin
```

A missing `strict-transport-security` means the proxy does not set it (nginx: an `add_header`
in a `location`, see above); a second `content-security-policy` or an `x-frame-options` comes
from a hardening snippet at the proxy. In PowerShell, call `curl.exe -sI ...` (plain `curl` is
an alias of `Invoke-WebRequest` in Windows PowerShell 5.1).

## The knowledge container's routes

Only with the optional [knowledge container](knowledge-container.md). It asks the server for work below `/internal/knowledge/`, inside the host, and
never through the proxy. Those routes open to its credential only; closing them at the proxy keeps everybody else from even trying. Add to the
example you use:

**Caddy**, before `reverse_proxy`:

```caddy
	respond /internal/* 404
```

**Traefik**, the router's rule in `c4visual.yml`:

```yaml
      rule: Host(`c4visual.example.com`) && !PathPrefix(`/internal/`)
```

**nginx**, beside the other `location` blocks:

```nginx
  location /internal/ {
    return 404;
  }
```

**IIS**, as the first rule in `web.config` (untested on a real IIS server, like the example):

```xml
           <rule name="Knowledge container" stopProcessing="true">
             <match url="^internal/" />
             <action type="CustomResponse" statusCode="404" statusReason="Not Found" statusDescription="Not Found" />
           </rule>
```

Check it from another machine. It must answer 404, and `docker compose logs c4visual` shows no request:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://c4visual.example.com/internal/knowledge/jobs/wait
```

**Large files for the container.** Files for knowledge sources go through the proxy and the server to the container, up to 100 MB each. C4visual stores
such a file nowhere, but a proxy may:

- **nginx** refuses it with 413 at the example's limit, and with a higher limit alone it collects the whole file on its own disk first. Set
  `client_max_body_size 110m;` for the server, and add `proxy_request_buffering off;` to `location /`, as `location /git/` has it.
- **Caddy and Traefik** pass it on as it arrives with the examples above.
- **IIS:** the example's limit of 128 MB is enough. We have not checked whether IIS puts the file on its disk for a moment.

Tried with a file of 100 MB through nginx, Caddy and Traefik.

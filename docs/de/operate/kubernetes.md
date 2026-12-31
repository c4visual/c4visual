# Kubernetes

<p class="lead">C4visual auf einem Cluster mit den Referenz-Manifesten: was der Cluster braucht, die Installation, der Betrieb und Aktualisierungen.</p>

Neben `compose.yaml` enthält jedes Release Referenz-Manifeste für Kubernetes: eine
[kustomize](https://kustomize.io/)-Basis in
[`deploy/kubernetes/base`](../../../deploy/kubernetes/base/kustomization.yaml). Sie betreibt
dasselbe Image mit denselben Einstellungen wie die Compose-Installation und ebenfalls genau eine
Instanz. Ihre Installation hält nur ein eigenes Overlay (Namespace, Hostname, das Secret,
Storage Class, Ingress, CA-Bundle, Ressourcen), das die Basis des Release nennt, das sie
betreibt. Ein Helm-Chart gibt es nicht.

| Teil | Was es ist |
|---|---|
| Deployment `c4visual` | Der Server, **genau ein Replica** mit der Strategie `Recreate`: Der alte Pod endet, bevor der neue startet. Läuft als uid und gid 1000 mit schreibgeschütztem Root-Dateisystem, ohne jede Capability, ohne Rechteausweitung und mit dem Seccomp-Profil `RuntimeDefault`; `/tmp` ist ein `emptyDir`, und der Pause-Prozess des Pods ist PID 1 (`shareProcessNamespace`, das `init: true` aus `compose.yaml`), der die Prozesse von git einsammelt. Startup- und Readiness-Probe auf `/api/v1/health`, die Liveness-Probe nur auf den Port: Ein Ausfall der Datenbank nimmt den Pod aus dem Dienst und startet ihn nie neu. Fordert 500m CPU und 512 MiB an, begrenzt auf 2 GiB |
| PersistentVolumeClaim `c4visual-repo` | `ReadWriteOnce`, 5 GiB, eingehängt unter `/data`: Der Server legt das Unternehmens-Repository beim ersten Start in `/data/repo` an |
| Service `c4visual` | Port 3000 (`http`) innerhalb des Clusters |
| StatefulSet `c4visual-postgres` | PostgreSQL 17, das Image aus `compose.yaml` mit demselben Digest, als Benutzer `postgres` des Images (uid 999) unter denselben Einschränkungen, seine Daten im Volume Claim `data` (10 GiB, `ReadWriteOnce`), beendet mit einem schnellen Shutdown. Eine Startup-Probe gibt einem ersten Start oder einer Wiederherstellung nach einem Absturz bis zu 30 Minuten, bevor die Liveness-Probe zählt. Fordert 250m CPU und 256 MiB an, begrenzt auf 1 GiB |
| Service `c4visual-postgres` | Headless: Der Server erreicht die Datenbank als `c4visual-postgres:5432` |
| NetworkPolicy `c4visual-postgres` | Nur der Pod des Servers erreicht PostgreSQL (wo das Netzwerk-Plugin des Clusters Policies durchsetzt) |
| ConfigMap `c4visual-config` | Jede nicht geheime Variable aus `compose.yaml`, leer ([`config.env`](../../../deploy/kubernetes/base/config.env)); leer gilt als nicht gesetzt, wie in `.env` |
| Komponente `knowledge` | **Optional, nicht in der Basis:** der Wissens-Container als Deployment ohne Service, mit einer eigenen NetworkPolicy ([Der Wissens-Container](knowledge-container.md#kubernetes)) |
| Secret `c4visual-secrets` | **Nicht in der Basis.** Sie legen es an; [`secret.example.yaml`](../../../deploy/kubernetes/base/secret.example.yaml) nennt seine Schlüssel: `POSTGRES_PASSWORD`, `C4V_SESSION_SECRET`, Passwort oder Hash des lokalen Admins und die Geheimnisse von OIDC, Spiegel, Mail und KI-Anbieter. Die Komponente `knowledge` braucht außerdem `C4V_KNOWLEDGE_TOKEN` |

Die Basis hat keinen Namespace, keinen Ingress (Installationen unterscheiden sich; ein Beispiel
folgt) und keinen `HorizontalPodAutoscaler`. Jeder Schlüssel der ConfigMap und des Secrets ist
eine Variable aus [Konfiguration](../../reference/configuration.md) und `.env.example`, die sie
erklären; der Server liest beide als Umgebungsvariablen, und das Deployment bildet
`DATABASE_URL` aus `POSTGRES_PASSWORD`.

**Genau eine Instanz.** Vorbereitete Uploads und der Status des Push-Spiegels liegen im
Arbeitsspeicher des Servers, und das Repository-Volume ist `ReadWriteOnce`: Skalieren Sie das
Deployment nie über ein Replica, ergänzen Sie keinen Autoscaler und behalten Sie `Recreate`.
Während einer Aktualisierung oder eines Neustarts ist die App für die Sekunden weg, die der neue
Pod braucht. Hochverfügbarkeit, mehr als ein Replica und ein externes PostgreSQL gehören nicht
zur Referenzinstallation.

**Getestet:** Der CI-Job `kubernetes` rendert die Basis mit kustomize, prüft sie mit kubeconform
gegen die Schemas von Kubernetes 1.37 (streng: ein unbekanntes Feld scheitert) und wendet sie auf
einen [kind](https://kind.sigs.k8s.io/)-Cluster mit einem Knoten (Kubernetes 1.37) an, in einem
Namespace unter dem Pod Security Standard `restricted`, mit dem Image aus demselben Commit und
einem Overlay wie dem unten, mit einem NodePort statt des Ingress. Er wartet, bis
`/api/v1/health` ok meldet, prüft den Benutzer und das schreibgeschützte Root-Dateisystem des
Pods, meldet sich als lokaler Admin an, committet einen Upload, klont das Repository über `/git`
mit einem API-Token, startet den Server neu und klont erneut (`pnpm k8s-smoke` macht dasselbe auf
einem Rechner mit Docker). Nicht abgedeckt: ein Ingress-Controller und das Ingress-Beispiel, eine
andere Storage Class als kinds Local Path, andere Kubernetes-Versionen und -Distributionen,
Sicherung und Wiederherstellung unten, OIDC und der Push-Spiegel auf Kubernetes.

## Was der Cluster braucht

- Kubernetes mit einer Standard-StorageClass, die `ReadWriteOnce`-Volumes bereitstellt (oder
  einer im Overlay genannten), und `kubectl` 1.27 oder neuer, dessen eingebautes kustomize
  (`kubectl apply -k`) die Basis liest. Die Basis nutzt nur die stabilen APIs `v1`, `apps/v1` und
  `networking.k8s.io/v1`.
- Einen Ingress-Controller oder ein Gateway, das TLS terminiert und die Regeln aus
  [Reverse Proxy](reverse-proxy.md) erfüllt: `/git` in beide Richtungen gestreamt,
  `text/event-stream` ungepuffert und unkomprimiert weitergereicht, Anfrageinhalte von 64 MB
  (100 MB auf `/git`), 300 Sekunden zwischen zwei Lesevorgängen, nur HSTS.
- Die Knoten laden `ghcr.io/c4visual/c4visual` und `postgres` (Docker Hub) wie unter
  [Plattformen](install.md#plattformen). Die [Dimensionierung](install.md#dimensionierung) gilt für die beiden Pods.
- **Platz für die Datenbank.** Ihr Volume hat 10 GiB. Das ist wenig, wenn Sie die
  [Wissensquellen](customization.md#wissensquellen) bis an ihre Grenzen füllen, und ein volles Volume hält die Datenbank an. Ein größeres, etwa
  20 GiB, tragen Sie **vor der ersten Installation** im Overlay ein: mit einem Patch wie dem für die Storage Class unten und dem Pfad
  `/spec/volumeClaimTemplates/0/spec/resources/requests/storage`. In einem bestehenden StatefulSet lässt Kubernetes diese Zeile nicht ändern:
  Vergrößern Sie dort den Claim `data-c4visual-postgres-0` selbst, wenn die Storage Class es erlaubt, und lassen Sie das Overlay, wie es ist.

## Auf Kubernetes installieren

1. **Ein Namespace** unter dem Pod Security Standard `restricted`, den beide Pods erfüllen:

   ```sh
   kubectl create namespace c4visual
   kubectl label namespace c4visual pod-security.kubernetes.io/enforce=restricted
   ```

2. **Das Secret.** Schreiben Sie die Werte in eine private Env-Datei, `secrets.env`, außerhalb
   jedes git-Repositorys: `POSTGRES_PASSWORD` (Buchstaben, Ziffern, `-` und `_`),
   `C4V_SESSION_SECRET` (mindestens 32 Zeichen; erzeugen Sie beide wie unter
   [Installieren](install.md#installieren), Schritt 2) und den `C4V_ADMIN_PASSWORD_HASH` des lokalen Admins.
   Den Hash erzeugt das Image, das nach dem Passwort fragt:

   ```sh
   docker run --rm -it ghcr.io/c4visual/c4visual:<version> node hash-password.mjs
   kubectl create secret generic c4visual-secrets --namespace c4visual --from-env-file=secrets.env
   ```

   Ein Secret-Manager (Sealed Secrets, External Secrets, SOPS) kann es stattdessen anlegen, unter
   demselben Namen und mit denselben Schlüsseln. Ein Schlüssel, der im Secret fehlt, bleibt
   ungesetzt.

3. **Ihr Overlay**, in einem eigenen Ordner (einem git-Repository der Installation, ohne das
   Secret). `kustomization.yaml` nennt die Basis des Release, das Sie installieren, über sein Tag
   (ein Release-Tag wird nie verschoben), und pinnt den Digest des Images aus
   [Das Image prüfen](install.md#das-image-prüfen):

   ```yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: c4visual
   resources:
     - https://github.com/c4visual/c4visual//deploy/kubernetes/base?ref=v<version>
     - ingress.yaml
   images:
     - name: ghcr.io/c4visual/c4visual
       digest: sha256:<digest>       # das IMAGE-DIGEST des Release
   configMapGenerator:
     - name: c4visual-config
       behavior: merge               # die ConfigMap der Basis mit diesen Werten
       literals:
         - C4V_PUBLIC_URL=https://c4visual.example.com
         - C4V_ADMIN_USERNAME=admin
     - name: company-ca              # nur mit einer Unternehmens-CA, siehe c4visual-patch.yaml
       files:
         - company-ca.pem
   patches:
     - path: c4visual-patch.yaml
     # Die Storage Class beider Volumes (weglassen für die des Clusters).
     - target:
         kind: PersistentVolumeClaim
         name: c4visual-repo
       patch: |-
         - op: add
           path: /spec/storageClassName
           value: fast-ssd
     - target:
         kind: StatefulSet
         name: c4visual-postgres
       patch: |-
         - op: add
           path: /spec/volumeClaimTemplates/0/spec/storageClassName
           value: fast-ssd
   ```

   Ohne Netzzugang zu GitHub kopieren Sie `deploy/kubernetes/base` aus dem Checkout des
   Release-Tags neben das Overlay und nennen es stattdessen `../base`. Jede weitere Variable kommt
   auf dieselbe Weise in die `literals` (OIDC: [Anmeldung und Rollen](sign-in.md);
   `C4V_TRUST_PROXY`: der Pod-Bereich des Ingress-Controllers). `c4visual-patch.yaml` gibt den
   Node-Verbindungen des Servers (Identity Provider, KI-Anbieter, Mailserver) die
   Unternehmens-CA, die deren Zertifikate signiert hat, und andere Ressourcen; lassen Sie weg, was
   Sie nicht brauchen. Der Push-Spiegel führt git aus, das `NODE_EXTRA_CA_CERTS` nicht liest: Für
   einen Git-Host hinter der Unternehmens-CA kommt zusätzlich
   `C4V_MIRROR_CA_FILE=/etc/c4visual/ca/company-ca.pem` (dieselbe eingehängte Datei) in die
   `literals`:

   ```yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: c4visual
   spec:
     template:
       spec:
         containers:
           - name: c4visual
             env:
               - name: NODE_EXTRA_CA_CERTS
                 value: /etc/c4visual/ca/company-ca.pem
             volumeMounts:
               - name: company-ca
                 mountPath: /etc/c4visual/ca
                 readOnly: true
             resources:
               requests:
                 cpu: "1"
                 memory: 1Gi
               limits:
                 memory: 3Gi
         volumes:
           - name: company-ca
             configMap:
               name: company-ca
   ```

   Eine Datei, die eine Variable im Container nennt, etwa `C4V_BRAND_LOGO_FILE` oder
   `C4V_MIRROR_TOKEN_FILE`, wird genauso eingehängt: aus einer ConfigMap, oder für ein Token aus
   einem eigenen Secret, mit dem Pfad in den `literals`.

4. **Der Ingress**, `ingress.yaml`. Ein Beispiel für [Traefik](reverse-proxy.md#traefik) 3 als Ingress-Controller
   (k3s bringt ihn mit), dessen Entry Point `websecure` die Einstellungen `readTimeout` und
   `encodedCharacters` von dieser Seite trägt, mit einer HSTS-Middleware und dem
   Zertifikat im TLS-Secret `c4visual-tls`. Die Einstellungen des Entry Points gehören nicht zum
   Ingress, sondern zur Installation von Traefik selbst.

   Auf k3s kommt die statische Konfiguration von Traefik aus einer `HelmChartConfig` in
   `kube-system` (vor Traefik 3.6.4 ohne die zweite Zeile, wie dort); mit dem Helm-Chart von
   Traefik anderswo gehören dieselben zwei Zeilen in seine Werte:

   ```yaml
   apiVersion: helm.cattle.io/v1
   kind: HelmChartConfig
   metadata:
     name: traefik
     namespace: kube-system
   spec:
     valuesContent: |-
       additionalArguments:
         - "--entryPoints.websecure.transport.respondingTimeouts.readTimeout=600s"
         - "--entryPoints.websecure.http.encodedCharacters.allowEncodedSlash=true"
   ```

   Der Ingress:

   ```yaml
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   metadata:
     name: c4visual
     annotations:
       traefik.ingress.kubernetes.io/router.entrypoints: websecure
       traefik.ingress.kubernetes.io/router.middlewares: c4visual-hsts@kubernetescrd
   spec:
     ingressClassName: traefik
     tls:
       - hosts:
           - c4visual.example.com
         secretName: c4visual-tls
     rules:
       - host: c4visual.example.com
         http:
           paths:
             - path: /
               pathType: Prefix
               backend:
                 service:
                   name: c4visual
                   port:
                     name: http
   ---
   # Nur Strict-Transport-Security: Die anderen Header sendet der Server selbst.
   apiVersion: traefik.io/v1alpha1
   kind: Middleware
   metadata:
     name: hsts
   spec:
     headers:
       stsSeconds: 31536000
   ```

   Traefik streamt `/git` und die gestreamten Antworten von sich aus; ergänzen Sie keine
   Middleware `buffering` oder `compress`. Ein anderer Controller oder eine Route der Gateway API
   braucht eigene Einstellungen für dieselben Regeln ([Reverse Proxy](reverse-proxy.md)); bei einem
   auf NGINX beruhenden Anfrage- und Antwortpufferung aus auf `/git`, eine Grenze für
   Anfrageinhalte von mindestens 100 MB und Lese- und Sende-Timeouts von 300 Sekunden. Das
   Beispiel gehört nicht zum Smoke-Test.

5. **Anwenden und prüfen:**

   ```sh
   kubectl apply -k .
   kubectl --namespace c4visual rollout status statefulset/c4visual-postgres
   kubectl --namespace c4visual rollout status deployment/c4visual
   kubectl --namespace c4visual port-forward service/c4visual 3000:3000   # in einem zweiten Terminal:
   curl http://127.0.0.1:3000/api/v1/health                                # {"status":"ok", ...}
   ```

   Danach weiter mit [Installieren](install.md#installieren), Schritt 7: die erste Anmeldung unter
   `C4V_PUBLIC_URL`.

## Auf Kubernetes betreiben

- **Logs:** `kubectl --namespace c4visual logs deployment/c4visual` (und
  `statefulset/c4visual-postgres`).
- **Ein geändertes Secret** erreicht den Server bei seinem nächsten Start: `kubectl --namespace
  c4visual rollout restart deployment/c4visual`. Ein geänderter Wert der ConfigMap startet ihn von
  selbst neu (der Name der ConfigMap ändert sich mit ihrem Inhalt).
- **Ein Passwort hashen oder einen Befehl ausführen** im laufenden Server:
  `kubectl --namespace c4visual exec -it deployment/c4visual -- node hash-password.mjs`.
- **[Support-Datei](running.md#support-datei)** für jemanden, der bei einem Fehler hilft, solange der Pod läuft:
  `kubectl --namespace c4visual logs deployment/c4visual | kubectl --namespace c4visual exec -i deployment/c4visual -- node support.mjs --log > support.txt`.
  Das ist ein zweites Programm innerhalb der Speichergrenze des Pods, für einen Moment etwa 100 MB. Ist der Server nahe an seiner Grenze, nehmen Sie stattdessen die Seite in der Administration: Sie braucht keines und weiß mehr.
  Startet der Server nicht, nennt `kubectl --namespace c4visual logs --previous deployment/c4visual` den Grund.
- **Sicherung:** dasselbe zusammengehörige Paar wie unter
  [Sichern und wiederherstellen](backup.md): Mit dem Server auf null skaliert schreibt ein
  einmaliger Pod des C4visual-Images, der `c4visual-repo` schreibgeschützt unter `/data`
  einhängt, das Bundle, und der PostgreSQL-Pod den Dump; danach wieder auf eins skalieren. Der Pod
  unten, `backup-pod.yaml`, erfüllt wie die Basis den Pod Security Standard `restricted`:

  ```yaml
  apiVersion: v1
  kind: Pod
  metadata:
    name: c4visual-backup
    namespace: c4visual
  spec:
    restartPolicy: Never
    securityContext:
      runAsNonRoot: true
      runAsUser: 1000
      runAsGroup: 1000
      seccompProfile:
        type: RuntimeDefault
    containers:
      - name: backup
        image: ghcr.io/c4visual/c4visual:<version>   # das Image des Servers, mit seinem Digest
        command: ["sleep", "3600"]
        securityContext:
          allowPrivilegeEscalation: false
          readOnlyRootFilesystem: true
          capabilities:
            drop: ["ALL"]
        volumeMounts:
          - name: repo
            mountPath: /data
            readOnly: true
    volumes:
      - name: repo
        persistentVolumeClaim:
          claimName: c4visual-repo
          readOnly: true
  ```

  ```sh
  kubectl --namespace c4visual scale deployment/c4visual --replicas 0
  kubectl apply -f backup-pod.yaml
  kubectl --namespace c4visual wait --for=condition=Ready pod/c4visual-backup
  kubectl --namespace c4visual exec c4visual-backup -- git -C /data/repo bundle create - --all > c4visual-repo.bundle
  kubectl --namespace c4visual exec statefulset/c4visual-postgres -- pg_dump -U c4visual -d c4visual -Fc --compress=zstd:1 > c4visual-db.dump
  kubectl --namespace c4visual delete pod c4visual-backup
  kubectl --namespace c4visual scale deployment/c4visual --replicas 1
  ```

  Die Wiederherstellung der Anleitung geht genauso. Beides ist auf Kubernetes ungetestet;
  probieren Sie eine Wiederherstellung einmal aus, bevor Sie sich darauf verlassen.

## Auf Kubernetes aktualisieren

Eine Aktualisierung ist die Basis des neuen Release. Lesen Sie seine Release Notes und erstellen
Sie eine Sicherung wie unter [Aktualisieren](upgrade.md), ändern Sie dann `?ref=v<version>`
(oder Ihre Kopie der Basis) und den Digest des Images im Overlay, vergleichen Sie `config.env` und
`secret.example.yaml` der neuen Basis mit Ihrem Overlay und Secret auf neue Variablen, und wenden
Sie es an. Mit dem [Wissens-Container](knowledge-container.md#kubernetes) ändern Sie im selben Schritt auch `?ref=` seiner Komponente
und den Digest seines Images: Eine andere Version als die des Servers bekommt keine Aufträge.

```sh
kubectl apply -k .
kubectl --namespace c4visual rollout status deployment/c4visual
```

Der alte Pod endet, bevor der neue startet (`Recreate`); der Server migriert die Datenbank beim
Start. Die Release Notes nennen jede Änderung an der Basis in ihrem Changelog-Eintrag. Eine neue
Hauptversion von PostgreSQL ändert das Image des StatefulSets und braucht Dump und
Wiederherstellung wie unter [Aktualisieren](upgrade.md), in ein neues Volume.

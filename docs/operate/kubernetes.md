# Kubernetes

<p class="lead">Run C4visual on a cluster with the reference manifests: what the cluster needs, the install, running it and upgrades.</p>

Beside `compose.yaml`, each release carries Kubernetes reference manifests: a
[kustomize](https://kustomize.io/) base in
[`deploy/kubernetes/base`](../../deploy/kubernetes/base/kustomization.yaml). It runs the same
image with the same settings as the Compose install, and the same single instance. Your install
keeps only an overlay of its own (namespace, hostname, the Secret, storage class, ingress, CA
bundle, resources) that names the base of the release it runs. There is no Helm chart.

| Part | What it is |
|---|---|
| Deployment `c4visual` | The server, **exactly one replica** with the `Recreate` strategy: the old pod stops before the new one starts. Runs as uid and gid 1000 with a read-only root file system, every capability dropped, no privilege escalation and the `RuntimeDefault` seccomp profile; `/tmp` is an `emptyDir`, and the pod's pause process is PID 1 (`shareProcessNamespace`, the `init: true` of `compose.yaml`), which reaps git's processes. Startup and readiness probes on `/api/v1/health`, a liveness probe on the port alone: a database outage takes the pod out of service and never restarts it. Requests 500m CPU and 512 MiB, limited to 2 GiB |
| PersistentVolumeClaim `c4visual-repo` | `ReadWriteOnce`, 5 GiB, mounted at `/data`: the server creates the company repository in `/data/repo` at its first start |
| Service `c4visual` | Port 3000 (`http`) inside the cluster |
| StatefulSet `c4visual-postgres` | PostgreSQL 17, `compose.yaml`'s image by the same digest, as the image's user `postgres` (uid 999) under the same restrictions, its data in the volume claim `data` (10 GiB, `ReadWriteOnce`), stopped with a fast shutdown. A startup probe gives a first start or a crash recovery up to 30 minutes before the liveness probe counts. Requests 250m CPU and 256 MiB, limited to 1 GiB |
| Service `c4visual-postgres` | Headless: the server reaches the database as `c4visual-postgres:5432` |
| NetworkPolicy `c4visual-postgres` | Only the server's pod reaches PostgreSQL (where the cluster's network plugin enforces policies) |
| ConfigMap `c4visual-config` | Every non-secret variable of `compose.yaml`, empty ([`config.env`](../../deploy/kubernetes/base/config.env)); empty counts as unset, as in `.env` |
| Component `knowledge` | **Optional, not in the base:** the knowledge container as a Deployment without a Service, with a NetworkPolicy of its own ([The knowledge container](knowledge-container.md#kubernetes)) |
| Secret `c4visual-secrets` | **Not in the base.** You create it; [`secret.example.yaml`](../../deploy/kubernetes/base/secret.example.yaml) names its keys: `POSTGRES_PASSWORD`, `C4V_SESSION_SECRET`, the local admin's password or hash, and the secrets of OIDC, the mirror, mail and the AI provider. The component `knowledge` needs `C4V_KNOWLEDGE_TOKEN` too |

The base has no namespace, no ingress (installs differ; an example follows) and no
`HorizontalPodAutoscaler`. Every key of the ConfigMap and the Secret is a variable of
[Configuration](../reference/configuration.md) and of `.env.example`, which explain them; the
server reads both as environment variables, and the Deployment builds `DATABASE_URL` from
`POSTGRES_PASSWORD`.

**Exactly one instance.** Staged uploads and the push mirror's status live in the server's memory,
and the repository volume is `ReadWriteOnce`: never scale the Deployment above one replica, add
no autoscaler, and keep `Recreate`. During an upgrade or a restart the app is away for the
seconds the new pod needs. High availability, more than one replica and an external PostgreSQL
are not part of the reference deployment.

**Tested:** CI's job `kubernetes` renders the base with kustomize, validates it with kubeconform
against the schemas of Kubernetes 1.37 (strict: an unknown field fails), and applies it to a
one-node [kind](https://kind.sigs.k8s.io/) cluster (Kubernetes 1.37) in a namespace under the Pod
Security Standard `restricted`, with the image built from the same commit and an overlay like the
one below, a NodePort in place of the ingress. It waits until `/api/v1/health` answers ok, checks
the pod's user and read-only root file system, signs in as the local admin, commits an upload,
clones the repository over `/git` with an API token, restarts the server and clones again (`pnpm
k8s-smoke` runs the same on a machine with Docker). Not covered: an ingress controller and the
ingress example, a storage class other than kind's local path, other Kubernetes versions and
distributions, the backup and restore below, OIDC and the push mirror on Kubernetes.

## What the cluster needs

- Kubernetes with a default StorageClass that provides `ReadWriteOnce` volumes (or name one in
  the overlay), and `kubectl` 1.27 or newer, whose built-in kustomize (`kubectl apply -k`) reads
  the base. The base uses only the stable APIs `v1`, `apps/v1` and `networking.k8s.io/v1`.
- An ingress controller or gateway that terminates TLS and meets the rules of
  [Reverse proxy](reverse-proxy.md): `/git` streamed both ways, `text/event-stream` passed on
  unbuffered and uncompressed, request bodies of 64 MB (100 MB on `/git`), 300 seconds between
  two reads, HSTS only.
- The nodes pull `ghcr.io/c4visual/c4visual` and `postgres` (Docker Hub), as in
  [Platforms](install.md#platforms). The sizing of [Sizing](install.md#sizing) applies to the two pods.
- **Room for the database.** Its volume has 10 GiB. That is little when you fill
  [knowledge sources](customization.md#knowledge-sources) up to their limits, and a full volume stops the database. A larger one, for example 20 GiB,
  goes into the overlay **before the first install**: a patch like the one for the storage class below, with the path
  `/spec/volumeClaimTemplates/0/spec/resources/requests/storage`. Kubernetes does not let you change that line in an existing
  StatefulSet: there, enlarge the claim `data-c4visual-postgres-0` itself, if the storage class allows it, and leave the overlay as it is.

## Install on Kubernetes

1. **A namespace** under the Pod Security Standard `restricted`, which both pods meet:

   ```sh
   kubectl create namespace c4visual
   kubectl label namespace c4visual pod-security.kubernetes.io/enforce=restricted
   ```

2. **The Secret.** Write the values into a private env file, `secrets.env`, outside any git
   repository: `POSTGRES_PASSWORD` (letters, digits, `-` and `_`), `C4V_SESSION_SECRET` (at least
   32 characters; generate both as in [Install](install.md#install), step 2) and the local admin's
   `C4V_ADMIN_PASSWORD_HASH`. The hash comes from the image, which asks for the password:

   ```sh
   docker run --rm -it ghcr.io/c4visual/c4visual:<version> node hash-password.mjs
   kubectl create secret generic c4visual-secrets --namespace c4visual --from-env-file=secrets.env
   ```

   A secret manager (Sealed Secrets, External Secrets, SOPS) may create it instead, under the
   same name and keys. A key the Secret leaves out stays unset.

3. **Your overlay**, in a folder of its own (a git repository of the install, without the
   Secret). `kustomization.yaml` names the base of the release you install, by its tag (a
   release tag is never moved), and pins the image's digest from [Verify the image](install.md#verify-the-image):

   ```yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: c4visual
   resources:
     - https://github.com/c4visual/c4visual//deploy/kubernetes/base?ref=v<version>
     - ingress.yaml
   images:
     - name: ghcr.io/c4visual/c4visual
       digest: sha256:<digest>       # the release's IMAGE-DIGEST
   configMapGenerator:
     - name: c4visual-config
       behavior: merge               # the base's ConfigMap with these values
       literals:
         - C4V_PUBLIC_URL=https://c4visual.example.com
         - C4V_ADMIN_USERNAME=admin
     - name: company-ca              # only with a company CA, see c4visual-patch.yaml
       files:
         - company-ca.pem
   patches:
     - path: c4visual-patch.yaml
     # The storage class of both volumes (leave out for the cluster's default).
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

   Without network access to GitHub, copy `deploy/kubernetes/base` of the release tag's checkout
   beside the overlay and name it as `../base` instead. Every other variable goes into the
   `literals` the same way (OIDC: [Sign-in and roles](sign-in.md); `C4V_TRUST_PROXY`: the
   ingress controller's pod range). `c4visual-patch.yaml` gives the server's Node connections
   (identity provider, AI provider, mail server) the company CA that signed their certificates,
   and other resources; leave out what you do not need. The push mirror runs git, which does not
   read `NODE_EXTRA_CA_CERTS`: for a git host behind the company CA also put
   `C4V_MIRROR_CA_FILE=/etc/c4visual/ca/company-ca.pem` (the same mounted file) into `literals`:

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

   A file a variable names inside the container, such as `C4V_BRAND_LOGO_FILE` or
   `C4V_MIRROR_TOKEN_FILE`, is mounted the same way: from a ConfigMap, or from a Secret of its own
   for a token, with the path in `literals`.

4. **The ingress**, `ingress.yaml`. An example for [Traefik](reverse-proxy.md#traefik) 3 as the ingress
   controller (k3s ships it), whose `websecure` entry point carries the `readTimeout` and
   `encodedCharacters` settings of that page, with an HSTS middleware and the
   certificate in the TLS Secret `c4visual-tls`. The entry point settings are not part of the
   ingress: they belong to Traefik's own installation.

   On k3s, Traefik's static configuration comes from a `HelmChartConfig` in `kube-system` (drop
   the second line before Traefik 3.6.4, as there); with Traefik's Helm chart elsewhere, put the
   same two lines into its values:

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

   The ingress:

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
   # Strict-Transport-Security only: the server sends its other headers itself.
   apiVersion: traefik.io/v1alpha1
   kind: Middleware
   metadata:
     name: hsts
   spec:
     headers:
       stsSeconds: 31536000
   ```

   Traefik streams `/git` and the streamed answers by itself; add no `buffering` or `compress`
   middleware. Another controller or a Gateway API route needs its own settings for the same
   rules ([Reverse proxy](reverse-proxy.md)); with an NGINX-based one, request and response
   buffering off on `/git`, a body limit of at least 100 MB and read and send timeouts of 300
   seconds. The example is not part of the smoke test.

5. **Apply and check:**

   ```sh
   kubectl apply -k .
   kubectl --namespace c4visual rollout status statefulset/c4visual-postgres
   kubectl --namespace c4visual rollout status deployment/c4visual
   kubectl --namespace c4visual port-forward service/c4visual 3000:3000   # in a second terminal:
   curl http://127.0.0.1:3000/api/v1/health                                # {"status":"ok", ...}
   ```

   Then continue with [Install](install.md#install), step 7: the first login at `C4V_PUBLIC_URL`.

## Run it on Kubernetes

- **Logs:** `kubectl --namespace c4visual logs deployment/c4visual` (and `statefulset/c4visual-postgres`).
- **A changed Secret** reaches the server at its next start: `kubectl --namespace c4visual
  rollout restart deployment/c4visual`. A changed ConfigMap value restarts it by itself (the
  ConfigMap's name changes with its content).
- **Hash a password or run a command** in the running server:
  `kubectl --namespace c4visual exec -it deployment/c4visual -- node hash-password.mjs`.
- **[Support file](running.md#support-file)** for whoever helps with a problem, while the pod runs:
  `kubectl --namespace c4visual logs deployment/c4visual | kubectl --namespace c4visual exec -i deployment/c4visual -- node support.mjs --log > support.txt`.
  This is a second program within the memory limit of the pod, about 100 MB for a moment. If the server is close to its limit, use the page in the administration instead: it needs none, and it knows more.
  When the server does not start, `kubectl --namespace c4visual logs --previous deployment/c4visual` has the reason.
- **Backup:** the same matching pair as in [Backup and restore](backup.md): with the server
  scaled to zero, a one-off pod of the C4visual image that mounts `c4visual-repo` read-only at
  `/data` writes the bundle, and the PostgreSQL pod the dump; then scale back to one. The pod
  below, `backup-pod.yaml`, meets the Pod Security Standard `restricted` like the base:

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
        image: ghcr.io/c4visual/c4visual:<version>   # the server's image, with its digest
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

  The guide's restore works the same way. Both are untested on Kubernetes; try a restore once
  before you rely on them.

## Upgrade on Kubernetes

An upgrade is the base of the new release. Read its release notes and take a backup as in
[Upgrade](upgrade.md), then change `?ref=v<version>` (or your copy of the base) and the image's
digest in the overlay, compare the new base's `config.env` and `secret.example.yaml` with your
overlay and Secret for new variables, and apply it. With the [knowledge container](knowledge-container.md#kubernetes), change the
`?ref=` of its component and the digest of its image in the same step: another version than the server's gets no work.

```sh
kubectl apply -k .
kubectl --namespace c4visual rollout status deployment/c4visual
```

The old pod stops before the new one starts (`Recreate`); the server migrates the database at
startup. The release notes name every change to the base in its changelog entry. A new
PostgreSQL major changes the StatefulSet's image and needs the dump and restore of
[Upgrade](upgrade.md), into a new volume.

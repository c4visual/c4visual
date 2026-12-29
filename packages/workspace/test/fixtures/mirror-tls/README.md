# Test TLS material for the push mirror tests

Test-only, never used outside `test/mirror.test.ts` (workspace), `apps/server/test/mirror.test.ts`, `apps/server/test/mail-transport.test.ts` (the certificate of a mail
server) and `apps/knowledge/test/web-connection.test.ts` (as a certificate nobody vouches for):
the https relay (`test/git-http-relay.ts`, `tls` option) serves `server.pem` with `server-key.pem`
on `127.0.0.1`, and the push gets `ca.pem` as `caFile` (`http.sslCAInfo`, ADR-0031). The key
protects nothing; the CA's own key was deleted after signing, so nothing else chains to `ca.pem`.

Valid until 2126. To make new ones (OpenSSL 3):

```sh
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout ca-key.pem \
  -out ca.pem -days 36500 -subj "/CN=C4visual test CA (mirror tests only)" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout server-key.pem \
  -out server.csr -subj "/CN=127.0.0.1"
printf "basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1,DNS:localhost\n" > ext.cnf
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -out server.pem \
  -days 36500 -extfile ext.cnf
rm server.csr ext.cnf ca-key.pem ca.srl
```

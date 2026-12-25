#!/bin/sh
# Certificate for a server in a private network, where no public authority can check the name. Creates a
# small authority once, then a new server certificate at each run. Devices must trust vaultx-ca.crt.
# Usage: sudo infrastructure/scripts/local-cert.sh vault.home.arpa
set -eu
domain="${1:-}"
if ! printf '%s' "$domain" | grep -Eqx '([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?'; then
  echo 'Give the host name in small letters, for example vault.home.arpa. An IP address does not work.' >&2
  exit 1
fi
cd "$(dirname "$0")/.."
umask 077
# Apart from the certificates of nginx, whose container must not see the key of the authority.
ca=local-ca
certs=nginx/certs
mkdir -p "$ca" "$certs"
chmod 755 "$ca" "$certs"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ ! -e "$ca/vaultx-ca.crt" ]; then
  # The authority is valid for this name only: with a stolen key nobody can imitate other websites.
  cat > "$work/ca.cnf" <<CNF
[req]
distinguished_name = name
x509_extensions = authority
prompt = no
[name]
CN = VaultX local authority for $domain
[authority]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
nameConstraints = critical, permitted;DNS:$domain, excluded;IP:0.0.0.0/0.0.0.0, excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0
CNF
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -days 3650 \
    -config "$work/ca.cnf" -keyout "$ca/ca.key" -out "$work/ca.crt" 2> /dev/null
  mv "$work/ca.crt" "$ca/vaultx-ca.crt"
  chmod 644 "$ca/vaultx-ca.crt"
fi

cat > "$work/server.ext" <<EXT
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = DNS:$domain
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
EXT
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -subj "/CN=$domain" \
  -keyout "$work/privkey.pem" -out "$work/server.csr" 2> /dev/null
# Browsers refuse certificates that are valid for much longer than a year.
openssl x509 -req -sha256 -days 397 -in "$work/server.csr" -CA "$ca/vaultx-ca.crt" -CAkey "$ca/ca.key" \
  -set_serial "0x01$(openssl rand -hex 15)" -extfile "$work/server.ext" -out "$work/fullchain.pem" 2> /dev/null
if ! openssl verify -x509_strict -purpose sslserver -verify_hostname "$domain" \
  -CAfile "$ca/vaultx-ca.crt" "$work/fullchain.pem" > /dev/null 2>&1; then
  echo "The authority in infrastructure/$ca belongs to another name or has expired. Move that folder away to" >&2
  echo 'create a new one; every device must then trust the new vaultx-ca.crt. Nothing was changed.' >&2
  exit 1
fi
chmod 644 "$work/fullchain.pem"
mv "$work/privkey.pem" "$certs/privkey.pem"
mv "$work/fullchain.pem" "$certs/fullchain.pem"
echo "Certificate for $domain: $(openssl x509 -in "$certs/fullchain.pem" -noout -enddate)"
echo "Install infrastructure/$ca/vaultx-ca.crt on every device. Never copy ca.key."

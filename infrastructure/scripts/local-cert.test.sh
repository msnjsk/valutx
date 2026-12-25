#!/bin/sh
# Tests local-cert.sh in a temporary folder. Usage: infrastructure/scripts/local-cert.test.sh
set -eu
source="$(cd "$(dirname "$0")" && pwd)/local-cert.sh"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/infrastructure/scripts"
cp "$source" "$root/infrastructure/scripts/"
cd "$root/infrastructure"
run() { sh scripts/local-cert.sh "$@" > /dev/null 2>&1; }
fail() { echo "FAILED: $1" >&2; exit 1; }
trusts() { openssl verify -purpose sslserver -verify_hostname "$1" -CAfile local-ca/vaultx-ca.crt "$2" > /dev/null 2>&1; }

for name in '' 192.168.1.10 vault 'a b.home' '../x.home' 'vault.home.arpa,DNS:example.com'; do
  if run "$name"; then fail "accepted the name '$name'"; fi
done
run vault.home.arpa || fail 'could not create a certificate'
trusts vault.home.arpa nginx/certs/fullchain.pem || fail 'the certificate is not valid'
for key in local-ca/ca.key nginx/certs/privkey.pem; do
  [ "$(stat -c %a "$key")" = 600 ] || fail "$key can be read by others"
done
[ ! -e nginx/certs/ca.key ] || fail 'nginx can see the key of the authority'

# Whoever steals the key of the authority must not be able to imitate another website.
for other in DNS:example.com IP:192.168.1.10; do
  echo "subjectAltName = $other" > other.ext
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj /O=other -keyout other.key -out other.csr 2> /dev/null
  openssl x509 -req -days 1 -in other.csr -CA local-ca/vaultx-ca.crt -CAkey local-ca/ca.key -set_serial 7 \
    -extfile other.ext -out other.pem 2> /dev/null
  result="$(openssl verify -CAfile local-ca/vaultx-ca.crt other.pem 2>&1 || true)"
  case "$result" in
    *'permitted subtree violation'* | *'excluded subtree violation'*) ;;
    *) fail "the authority is valid for $other: $result" ;;
  esac
done

cp local-ca/vaultx-ca.crt ca.before
cp nginx/certs/fullchain.pem leaf.before
if run other.home.arpa; then fail 'accepted a second name'; fi
cmp -s leaf.before nginx/certs/fullchain.pem || fail 'a refused run changed the certificate'
run vault.home.arpa || fail 'could not renew'
cmp -s ca.before local-ca/vaultx-ca.crt || fail 'a renewal replaced the authority'
if cmp -s leaf.before nginx/certs/fullchain.pem; then fail 'nothing was renewed'; fi
trusts vault.home.arpa nginx/certs/fullchain.pem || fail 'the renewed certificate is not valid'
echo 'local-cert.sh: all checks passed'

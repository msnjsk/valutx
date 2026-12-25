# Docker deployment

> Nobody independent has reviewed this build. A production server has accounts but refuses to store vault
> items until the review is done, and no setting changes that. Deploy it to test the installation only.

Needs Docker Engine with Compose 2.24 or later, and Node.js 24 to create `.env`.

## Local evaluation

```sh
node scripts/init-env.mjs
docker compose up -d --build --wait
```

Open <http://127.0.0.1:8080>, not `localhost`: the API accepts only this address. This stack is separate from the development stack
(`docker-compose.dev.yml`) and has its own database.

## Ubuntu server with TLS

For a server in a private network without a public name, use [this guide](LOCAL_SERVER.md).

1. Point the DNS name to the server. Open ports 80 and 443 only.
2. Clone the repository and run `node scripts/init-env.mjs`. Set `VAULTX_DOMAIN` in `.env`.
3. Put `fullchain.pem` and `privkey.pem` into `infrastructure/nginx/certs/`. With Let's Encrypt, get
   them with `certbot certonly --standalone -d <domain>` before nginx starts, and copy them there
   from a deploy hook that ends with `docker compose exec nginx nginx -s reload`. Both files must belong to root,
   and the key needs mode 600: nginx reads them as root, without the right to open files of other users.
4. Set up mail (next section). Nobody can register without it.
5. Add these lines to `.env`, so that every `docker compose` command and the scripts use both files and
   the mail relay:

   ```sh
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
   COMPOSE_PROFILES=mail
   ```

6. Start it:

   ```sh
   docker compose up -d --build --wait
   curl -fsS https://<domain>/api/v1/health/ready
   ```

HSTS covers subdomains for two years. Remove `includeSubDomains` in
`infrastructure/nginx/templates/https.conf.template` if other subdomains still need HTTP.

The overlay also publishes nothing on port 8080.

## Mail

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM` in `.env`. The connection must use
TLS: port 465 directly, any other port with STARTTLS. VaultX refuses to send without it. The API reaches the
mail server through `mail-relay`, a container that passes the encrypted connection on and can reach no
other address.

After your own accounts exist, set `REGISTRATION_ENABLED=false`. With open registration, strangers can fill the
disk: the limits below hold for each account, not for all together, and the event log grows with each account.

The browser extension from this repository may sign in without a setting. For one with another id, set
`EXTENSION_IDS`, separated by commas.

## Administration page

It shows the state of the server, accounts and events, and can change nothing. It gives no access to a vault. Only the
command line gives the role:

```sh
docker compose exec api node dist/admin-cli.js grant you@example.com
docker compose exec api node dist/admin-cli.js list
docker compose exec api node dist/admin-cli.js revoke you@example.com
```

The account also needs two-factor authentication. Better use an account of its own for this, without a vault that matters.

## Limits

- `VAULT_QUOTA_MB` (100): all records of one vault together, without files.
- nginx refuses more than 20 API requests a second (100 at once) and 60 connections of one network; the API then has
  stricter limits. If all users come from one address, for example through a VPN, raise `RATE_LIMIT_PER_MINUTE` and the
  values in `infrastructure/nginx`.
- nginx must be the first server that sees the client. Behind another proxy, every user has the address of that proxy, and
  the limits hit all together.

## Files

Attachments are in the volume `attachments`. `ATTACHMENT_MAX_MB` (50) limits one file and `ATTACHMENT_QUOTA_MB` (1024) each account.
Plan the disk for all accounts together: the administration page shows the free space, but nothing stops at a limit.

## Check against known leaks

Off by default. To offer it, set `BREACH_CHECK_ENABLED=true` in `.env` and add the profile `breach`, for example
`COMPOSE_PROFILES=mail,breach`. Each user still has to turn it on. The API then reaches
`api.pwnedpasswords.com` through `breach-relay`, a container that can reach no other address. What the check
reveals is in the [threat model](../security/THREAT_MODEL.md), T31.

## Secrets to keep

Keep a copy of `AUTH_SECRET` and `TOTP_ENCRYPTION_KEY` from `.env` outside the server, apart from the database
backups. Without `TOTP_ENCRYPTION_KEY`, users with a second factor need their recovery codes after a restore.
Changing `AUTH_SECRET` does no harm to accounts, but makes it possible to notice which addresses are unknown.

## Upgrade

After an update that adds settings, run `node scripts/init-env.mjs` again. It adds missing ones to `.env` and
changes nothing else.

```sh
infrastructure/scripts/backup.sh
git pull
docker compose build --pull --no-cache
docker compose up -d --wait
```

Do the last two also once a month without a new version: they bring the fixes of PostgreSQL, Redis, nginx, Node.js and
Alpine. `node scripts/scan-images.mjs` lists known holes in the system packages of the images (it asks osv.dev). A new
major version of PostgreSQL needs a dump and a restore; the files here stay on version 17.

The `migrate` container applies new migrations before the API starts. If it fails, the API does not
start; read `docker compose logs migrate`. To go back, check out the earlier version and restore the
backup. Migrations have no automatic way back.

## Operation

- Logs: `docker compose logs -f api`. Each container keeps at most five files of 10 MB.
- The password of a database role is set when the volume is created. Changing `.env` later does not
  change it; use `ALTER ROLE` as well.

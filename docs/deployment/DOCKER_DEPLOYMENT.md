# Docker deployment

> This is a foundation build without encryption. Deploy it to test the installation only.

Needs Docker Engine with Compose 2.24 or later, and Node.js 22 to create `.env`.

## Local evaluation

```sh
node scripts/init-env.mjs
docker compose up -d --build --wait
```

Open <http://localhost:8080>. This stack is separate from the development stack
(`docker-compose.dev.yml`) and has its own database.

## Ubuntu server with TLS

1. Point the DNS name to the server. Open ports 80 and 443 only.
2. Clone the repository and run `node scripts/init-env.mjs`. Set `VAULTX_DOMAIN` in `.env`.
3. Put `fullchain.pem` and `privkey.pem` into `infrastructure/nginx/certs/`. With Let's Encrypt, get
   them with `certbot certonly --standalone -d <domain>` before nginx starts, and copy them there
   from a deploy hook that ends with `docker compose exec nginx nginx -s reload`.
4. Add this line to `.env`, so that every `docker compose` command and the scripts use both files:

   ```sh
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
   ```

5. Start it:

   ```sh
   docker compose up -d --build --wait
   curl -fsS https://<domain>/api/v1/health/ready
   ```

HSTS covers subdomains for two years. Remove `includeSubDomains` in
`infrastructure/nginx/templates/https.conf.template` if other subdomains still need HTTP.

The overlay also publishes nothing on port 8080.

## Upgrade

```sh
infrastructure/scripts/backup.sh
git pull
docker compose up -d --build --wait
```

The `migrate` container applies new migrations before the API starts. If it fails, the API does not
start; read `docker compose logs migrate`. To go back, check out the earlier version and restore the
backup. Migrations have no automatic way back.

## Operation

- Logs: `docker compose logs -f api`. Each container keeps at most five files of 10 MB.
- The password of a database role is set when the volume is created. Changing `.env` later does not
  change it; use `ALTER ROLE` as well.

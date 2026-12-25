# Production setup on an Ubuntu server in a private network

> A production server has accounts but refuses to store vault items until the independent review is done, and no
> setting changes that. This prepares the installation; it does not make VaultX ready for real passwords.

For Ubuntu 24.04. The server is reachable in your network only, under a name of your own. Do not forward its ports in the
router. For a server with a public name, use [the general guide](DOCKER_DEPLOYMENT.md); its sections on limits, files
and administration hold here too.

## 1. Tools

```sh
sudo apt update
sudo apt install -y git openssl docker.io docker-buildx docker-compose-v2
sudo git clone https://github.com/msnjsk/valutx.git /opt/vaultx
cd /opt/vaultx
sudo docker compose version # 2.24.4 or later
```

All commands below run in `/opt/vaultx`, with `sudo`: the settings and backups then belong to root.

## 2. Name

The examples use `vault.home.arpa`; `home.arpa` is reserved for private networks. Give the server a fixed address in
the router, and add the name with that address to the DNS of the router. If the router cannot do that, add a line to the
hosts file of each computer (`/etc/hosts`, or `C:\Windows\System32\drivers\etc\hosts`). Phones need the DNS entry.

```text
192.168.1.50 vault.home.arpa
```

An IP address in the browser does not work.

## 3. Settings

```sh
sudo docker run --rm -v "$PWD:/w" -w /w node:24-alpine node scripts/init-env.mjs
sudo nano .env
```

The first command creates `.env` with random secrets. Change these lines, and add the last two at the end:

```text
VAULTX_DOMAIN=vault.home.arpa
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=...
SMTP_PASSWORD=...
MAIL_FROM=vaultx@example.com

COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
COMPOSE_PROFILES=mail
```

Mail is necessary: nobody can register without it. Leave the other lines as they are. `NODE_ENV`, `WEB_ORIGIN` and the
URLs there are for development; the containers get their own.

## 4. Certificate

```sh
sudo infrastructure/scripts/local-cert.sh vault.home.arpa
```

It creates a small certificate authority and a certificate for nginx. The authority is limited to this one name. Copy
`infrastructure/local-ca/vaultx-ca.crt` to every device, never `ca.key`, and trust it there:

- **Windows:** open the file, choose Install Certificate, Local Machine, and the store "Trusted Root Certification
  Authorities".
- **Android:** Settings, search for "CA certificate". **iPhone:** open the file, install the profile, then turn it on
  under General, About, Certificate Trust Settings.
- **Ubuntu:** copy it to `/usr/local/share/ca-certificates/` and run `sudo update-ca-certificates`. Browsers there have their
  own list in their settings.

Never click through a certificate warning: whoever can cause one could also read your master password.

## 5. Start

```sh
sudo docker compose up -d --build --wait
curl --cacert infrastructure/local-ca/vaultx-ca.crt --resolve vault.home.arpa:443:127.0.0.1 \
  https://vault.home.arpa/api/v1/health/ready
```

Then open `https://vault.home.arpa` on a device. The containers start again after a reboot. When all accounts exist, set
`REGISTRATION_ENABLED=false` in `.env` and repeat the first command.

## 6. Backup and renewal

Create `/etc/cron.d/vaultx`:

```text
PATH=/usr/sbin:/usr/bin:/sbin:/bin
15 3 * * * root /opt/vaultx/infrastructure/scripts/backup.sh > /dev/null
30 3 1 * * root cd /opt/vaultx && infrastructure/scripts/local-cert.sh vault.home.arpa > /dev/null && docker compose exec -T nginx nginx -s reload
```

The certificate is valid for 397 days and renewed each month; devices need nothing new for ten years. Backups pile up
in `backups/`: copy them to another machine, encrypted, and delete old ones. Keep a copy of `.env` apart from them. Read
[Backup and restore](BACKUP_RESTORE.md) and try a restore once.

## 7. Server

- Ubuntu installs security updates by itself with `unattended-upgrades`; check that it is on.
- Allow SSH with keys only.
- Docker opens ports 80 and 443 past `ufw`. A rule of `ufw` does not close them.
- Update VaultX and its images each month, as described under [Upgrade](DOCKER_DEPLOYMENT.md#upgrade), with `sudo`. In place
  of `node scripts/init-env.mjs`, use the first command of step 3.

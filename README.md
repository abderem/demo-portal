# Demo Portal: Abder Lab clientless test app

A small lab web app for testing Netskope clientless (Browser Access). It reproduces a portal that links to documents on other hosts, offers a path-based load-balancer alternative, and has file upload and download for threat-protection and DLP tests.

> **Lab only.** The app has a static `test` / `test` login and is not hardened. Run it on an isolated lab network and never expose it to the internet.

## What you get

| App | Mode A, `LINK_MODE=hosts` | Mode B, `LINK_MODE=path` |
| --- | --- | --- |
| Portal | `https://portal.abder.lab` | `https://portal.abder.lab` |
| Docs | `https://docs.abder.lab` | `https://portal.abder.lab/docs/` |
| Archive | `https://arch.abder.lab:7001` | `https://portal.abder.lab/arch/` |

- **Mode A (separate hosts):** the portal links to documents on two other hosts, one of them on port 7001. Links carry a short-lived signed `?token=` so the second host opens without a new login.
- **Mode B (path-based load balancer):** nginx serves everything under `portal.abder.lab` and rewrites the docs and archive apps' absolute links (`sub_filter`) and `Location` headers (`proxy_redirect`). One shared session cookie, no token.

Every app has **Upload**, **Files**, **Test files** and **Request log** pages. The portal also has Home, Profile, Announcements, About and the **Documents** page with the redirect variants.

## Requirements

- One Ubuntu VM (1 vCPU, 1 GB RAM is enough) with Docker Engine and the Compose plugin.
- Internet access on the VM for the first build only (it pulls the `node` and `nginx` images and two npm packages).
- A lab DNS server you control (dnsmasq in the examples).

## Install

1. Clone the repository on the app server VM:

   ```bash
   git clone https://github.com/abderem/demo-portal.git
   cd demo-portal
   ```

2. Add the three names to the lab DNS server, in `/etc/dnsmasq.d/lab.conf`. Replace `<APP_SERVER_IP>` with the VM's address, then restart dnsmasq:

   ```
   address=/portal.abder.lab/<APP_SERVER_IP>
   address=/docs.abder.lab/<APP_SERVER_IP>
   address=/arch.abder.lab/<APP_SERVER_IP>
   ```

   ```bash
   sudo systemctl restart dnsmasq
   ```

3. Start the app:

   ```bash
   docker compose up -d
   ```

4. From a machine on the lab LAN, open `https://portal.abder.lab` and sign in with `test` / `test`.

On first start nginx creates a self-signed certificate for the three hostnames in `./certs`, so the browser shows a certificate warning. To use a lab CA instead, put your own `lab.crt` and `lab.key` (with all three hostnames as SANs) in `./certs` before starting. In the Netskope private app, enable "Trust self-signed certificates" if you keep the generated one.

## Switch mode

The mode is set in `.env`. Edit it and apply; no rebuild is needed:

```bash
sed -i 's/^LINK_MODE=.*/LINK_MODE=path/' .env    # or LINK_MODE=hosts
docker compose up -d
```

The portal's **About** page and the footer of every page show the running mode. In path mode, port 7001 and the `docs` and `arch` hostnames are not served to users.

## Run on two servers

To put the portal on one server and the docs and archive apps on another, clone the repository on both and run:

```bash
sh split.sh portal     # on server 1
```

```bash
sh split.sh backend    # on server 2
```

- Point `portal.abder.lab` at server 1, and `docs.abder.lab` and `arch.abder.lab` at server 2, in dnsmasq.
- Keep `LINK_MODE` (and `SECRET`, if you set one) identical in `.env` on both servers; the hand-off token and the shared cookie are signed with it.
- In Mode B, server 1 proxies `/docs/` and `/arch/` to server 2 over HTTPS, so server 1 itself must resolve the two names through the lab DNS. Port 7001 on server 2 only needs to be reachable from server 1.
- After changing `LINK_MODE`, run `sh split.sh ...` again on both servers. Do not run a plain `docker compose up -d` on a split server: it would start all three apps there.

## Everyday commands

| Command | What it does |
| --- | --- |
| `docker compose up -d` | Start, or apply a change to `.env` |
| `make reset` | Wipe all uploaded files and restart |
| `make logs` | Follow the container logs |
| `make down` | Stop everything |
| `make test` | Run the unit tests (needs Node.js 22 on the host) |

To sign session cookies and tokens with your own key, add `SECRET=<any long random string>` to `.env`.

## Redirect variants

The portal's **Documents** page offers each document through five link types:

| Variant | How it reaches the document | Mode A target | Mode B target |
| --- | --- | --- | --- |
| V1 Direct link | Plain `<a href>` | `https://docs.abder.lab/doc/<id>` | `/docs/doc/<id>` |
| V2 Server redirect, cross-host | `302` from `/open/<id>` | `https://docs.abder.lab/doc/<id>` | `/docs/doc/<id>` |
| V3 Server redirect, same host | `302` from `/open-same/<id>` | `https://portal.abder.lab/doc/<id>` | `/docs/doc/<id>` |
| V4 JavaScript redirect | `window.location` set by script | `https://docs.abder.lab/doc/<id>` | `/docs/doc/<id>` |
| V5 Cross-port | Link to the archive | `https://arch.abder.lab:7001/search?doc=<id>` | `/arch/search?doc=<id>` |

Expected with plain clientless in Mode A: only V3 survives. In Mode B all five should work, because every URL stays on `portal.abder.lab`.

## Upload and download tests

- **Upload** (each app): drag and drop, or pick several files; any type, up to 100 MB each. Files are stored as-is on a Docker volume, outside any web root, and are never opened or executed. A file with the same name is overwritten.
- **Files** (each app): every stored file can be downloaded three ways: a plain `GET` link, a `Content-Disposition: attachment` response, and a JavaScript `fetch` download.
- **Test files** (each app): the EICAR test string as `eicar.txt`, `eicar.com` and inside `eicar.zip`, plus `clean.pdf` and `clean.docx` for false-positive checks. The same three download paths apply.

EICAR is the harmless industry-standard anti-malware test string. No real malware ships with the app, and the string is assembled at runtime, so the repository itself does not trigger antivirus. To test uploads, save a test file from inside the lab first, then upload it through the path under test.

## Request log

Each app's **Request log** page shows its last 50 requests: host, path, client IP, user agent, and any `Via`, `Forwarded` and `X-Forwarded-*` headers. Use it to see what the Netskope publisher sends. nginx appends its peer to `X-Forwarded-For` and passes the other headers through unchanged. The log is kept in memory and is cleared when the container restarts.

## Test scenarios

- [ ] Baseline: from inside the lab LAN, all three apps and all five redirect variants work in both modes.
- [ ] Mode A, clientless: portal works; record which of V1–V5 fail and the exact `Location` or link seen in DevTools.
- [ ] Mode A, clientless with the docs segment published at the redirect target host and port: confirm whether V2 is rewritten.
- [ ] Mode B, clientless: one segment for `portal.abder.lab:443`; all five variants open documents with no public DNS.
- [ ] Port check: confirm whether `7001` appears in any URL in Mode A and Mode B.
- [ ] Netskope Client: Mode A works end to end with no DNS changes.
- [ ] Enterprise Browser (if licensed): Mode A works with internal hostnames.
- [ ] Upload EICAR (`.txt`, `.com`, `.zip`) through clientless: blocked or alerted by threat protection.
- [ ] Download EICAR by plain link, attachment response and JavaScript download: each blocked or alerted.
- [ ] Upload and download the clean PDF and DOCX: allowed, as a false-positive check.
- [ ] Check the request log for the `Via` and `X-Forwarded-*` headers added by the publisher.

## How it is built

```
browser ──TLS──> nginx ──> portal  (Node.js/Express)
                       ├─> docs    (same image, APP=docs)
                       └─> arch    (same image, APP=arch)
```

| Path | Purpose |
| --- | --- |
| `app/server.js` | The whole app: one codebase, run as three containers |
| `app/test.js` | Unit tests for token signing, upload names and login redirects |
| `nginx/hosts.conf` | Mode A: three server blocks, archive on 7001 |
| `nginx/path.conf` | Mode B: one host, `/docs/` and `/arch/` with link rewriting |
| `docker-compose.yml` | Three app containers, nginx and the uploads volume |

The docs and archive apps always emit absolute URLs to their own host, as a typical legacy app does. That is what makes Mode A fail under clientless, and what nginx rewrites in Mode B.

## Limits

- One static user, no CSRF protection, no rate limiting, no database.
- Modes A and B do not run at the same time; switch with `LINK_MODE`.
- Logging out of the portal in Mode A leaves the docs and archive sessions valid until they expire (8 hours), because each host has its own cookie.

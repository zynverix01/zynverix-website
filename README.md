# pos.zynverix.com

Zynverix POS website: plans, free-trial download, live demo (/demo/), customer accounts, license keys and the admin console (/admin.html).
Deployed by Hostinger from this branch (`pos-app`). Node.js 24, entry `server.js`.

Environment variables (set in Hostinger, never committed): `DATA_DIR` (database and license signing key, outside the app folder),
`SITE_URL`, `ZYN_ADMIN_EMAIL`, `ZYN_ADMIN_PASSWORD` (first admin only).

- `pos-src/` is the restaurant app that /download packs, with this server's public key added.
- `demo/` is the in-browser demo, built with `python3 demo/build.py` in the POS source.

# Run your own farm

Your farm on your own machine: a laptop for an evening, or a Raspberry Pi, a mini-PC or an old laptop that keeps it going
day and night. It is one small Node server; everyone plays in a browser. The save never leaves your machine
([PRIVACY.md](../PRIVACY.md)).

- [Start it](#start-it) · [Keep it running 24/7](#keep-it-running-247) · [Play from anywhere](#play-from-anywhere)
- [Host it for everyone](#host-it-for-everyone) · [Coming from version 1](#coming-from-version-1) ·
  [Backups](#backups-and-moving-the-farm) · [Languages](#languages)

## Start it

You need [Node.js 24](https://nodejs.org/).

```sh
git clone https://github.com/KrasimirKralev/harvest-hollow.git
cd harvest-hollow
npm install
npm start
```

The server prints its addresses. Open **http://localhost:3300**, pick a farmer, a name and a colour, and play. Your partner
opens the **home-network address** it prints (for example `http://192.168.x.y:3300`) on their own computer or phone and
picks the other farmer.

A farm has two farmers. For a solo farm:

```sh
HH_SLOTS=1 npm start
```

```powershell
$env:HH_SLOTS=1; npm start     # PowerShell on Windows
```

Set a farm passphrase before you share the farm beyond your home network; it protects "this is me on a new device":

```sh
HH_PASSPHRASE='something-only-you-know' npm start
```

```powershell
$env:HH_PASSPHRASE='something-only-you-know'; npm start     # PowerShell on Windows; it stays set until you close the window
```

## Keep it running 24/7

On Linux with systemd (a Raspberry Pi, a mini-PC, an old laptop):

```sh
mkdir -p ~/.config/systemd/user
cp deploy/harvest-hollow.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now harvest-hollow
loginctl enable-linger "$USER"          # keep it running without a login
```

The unit expects the checkout in `~/harvest-hollow` and Node at `/usr/bin/node`; edit its `WorkingDirectory` and
`ExecStart` lines if yours differ. The save lives in `data/` (or `HH_DATA_DIR`). Put the passphrase in a drop-in
(`systemctl --user edit harvest-hollow` → `[Service]` `Environment=HH_PASSPHRASE=...`), never in a tracked file.

## Play from anywhere

The game is one HTTP + WebSocket port, so any tunnel works. Two free options:

- **Tailscale Funnel**: `sudo tailscale funnel --bg 3300` gives the machine a fixed public `https://` address on your
  tailnet's domain.
- **Cloudflare Tunnel**: `cloudflared tunnel --url http://localhost:3300` (a named tunnel gives a fixed link on your own
  domain).

Set `HH_PASSPHRASE` before you open the farm to the internet.

## Host it for everyone

Set `HH_MODE=multi` and the server becomes a public host with many private farms behind one URL: a one-screen landing page
with **Play**, one-time **invite links** for the second farmer, a **personal farm link** that opens your farm on any device
(its key never reaches the server), a privacy page, an ideas box, and a clean-up of farms nobody has visited for 7 days
(`HH_FARM_TTL_DAYS`).

```sh
HH_MODE=multi HH_DATA_DIR=./data-multi npm start
```

```powershell
$env:HH_MODE='multi'; $env:HH_DATA_DIR='./data-multi'; npm start     # PowerShell on Windows
```

A `Dockerfile` is included, and a Compose file for a box of your own. From the repository root:

```sh
docker compose -f deploy/docker-compose.yml up -d --build      # http://localhost:3000
```

Both run this many-farms host, so the 7 days count there too, until you set `HH_FARM_TTL_DAYS` higher. Ports, updates,
backups and a proxy in front of it are under "Docker Compose" in [`deploy/cloud.md`](../deploy/cloud.md), with the image,
every setting, and the steps for Railway, Fly.io and Render.

## Coming from version 1

`git pull`, `npm install`, start. The first start moves your farm to version 2 and first keeps a copy of it, as it was, in
`backups/pre-rules-v16/` inside the data folder. That copy is never deleted.

> [!IMPORTANT]
> Version 1 cannot open a farm that version 2 has saved: it may start and then damage it. To go back, run version 1 on that
> copy, in a data folder of its own.

## Backups and moving the farm

The farm is a JSON save with an action journal beside it: after a crash or a power cut the server replays the journal on the
last save. It rotates its own backups in `backups/` inside the data folder. To move a farm to another machine, stop the
server, copy the whole data folder, and start the same or a newer version there. Run one server per data folder.

## Languages

English and Bulgarian (Български): pick one on the loading screen, the landing page or in Settings. Each device remembers its
choice, and two farmers can play the same farm in different languages.

# Remote control

![Connect popover with QR code and connect links](../screenshots/Screenshot%202026-07-23%20191736.jpg)

Remote control lets a phone, tablet, or another computer drive the md² instance running on your desktop. The remote browser is a full client: same project, same files, same actions — executed on the desktop machine.

## Connecting

1. On the desktop, press the remote-control button in the menu (it switches to **Disconnect** once running).
2. Open the connect popover next to it. It shows a QR code, an IP-based link, and a hostname link (`http://<hostname>.local:<port>/`), plus **Copy connect link**.
3. Scan the QR code or open the link on the other device.

The desktop serves the md² web build from the same port, so the phone loads the app from your machine — no separate install and no cloud. The page connects back over the same host's WebSocket automatically.

Prefer the IP link. The `.local` hostname does not resolve on every device, Android in particular.

To connect an md² web instance manually instead: **Open project** → source **Remote** → endpoint, project root path, branch.

## What the remote client can do

Everything the desktop can, including running actions and agents, because the desktop process executes them. Card edits, commits, and worktree operations all happen on the desktop machine's files.

## Security

The server binds to the LAN (`0.0.0.0`), not just loopback, otherwise other devices could not reach it. It has no authentication, so only start remote control on a network you trust. Consequences worth knowing:

- Traffic is plain HTTP and WebSocket, **unencrypted**. It is meant for your own network, not a café.
- There is **no access token or other authentication**. Any device that can reach the server can control the desktop app, including its files, Git operations, actions, and agents.
- Static file serving rejects path traversal and does not list directories.
- Stopping remote control closes its active connections and makes the server unavailable.

Because the page is served over plain HTTP, browsers withhold some secure-context APIs (async clipboard, service workers). md² falls back where it can.

## Temporary internet access

Remote control is designed for a trusted local network. If you still need temporary internet access, start remote control, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/), and run this on the desktop machine (replace `20877` if you changed the remote-control port):

```powershell
cloudflared tunnel --url http://localhost:20877
```

Open the temporary `https://*.trycloudflare.com` URL printed by the command. Keep the command running while connected; stop it to close the tunnel. This is a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/).

**Anyone with the public URL can control the desktop app.** The tunnel encrypts traffic in transit, but it does not add authentication to md². Share the URL only with people you trust and close the tunnel as soon as you finish.

See also: [Storage modes](../concepts/storage-modes.md).

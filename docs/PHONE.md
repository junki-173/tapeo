# Phone: Quick Share

tapeo talks to Android phones through **Quick Share**, which is built into every Android phone
(Settings → Google → Devices & sharing → Quick Share; on Samsung it is called Quick Share too).
No app on the phone, no cable, no developer mode.

## What works

- **Phone → PC.** With the switch on (launcher, “Phone via Quick Share”), the PC is visible on the Wi-Fi as a
  Quick Share target. Share on the phone, pick Quick Share, pick the PC. tapeo shows who sends what and the
  same four-digit number the phone shows, and asks. Files go to Downloads (`xdg-user-dir DOWNLOAD`), never
  overwriting anything (`name (1).ext`). Links and text land on the clipboard, a link can be opened directly.
- **PC → phone.** “Send to phone …” in the launcher, “Send to phone with tapeo” in the file manager's right-click
  menu (Dolphin, Nautilus, Nemo), or `tapeo --send <files>`. tapeo looks for phones on the Wi-Fi, wakes them over
  Bluetooth if the PC has it (Android only shows itself after a certain Bluetooth signal), shows the number, sends.

## When it doesn't work, tapeo says why

The card in the launcher shows one line per condition:
visible on the Wi-Fi as … (with the address), no network, firewall (ufw or firewalld) active and probably
blocking (button “Open firewall”, one password prompt: mDNS 5353/udp and TCP port 47622), whether a phone has
looked for tapeo and when (the best sign that the phone sees the PC), Bluetooth available or not, and the last
transfers with their result. The send window explains what to do on the phone if nothing shows up.
Every step is also in `~/.config/tapeo/tapeo.log` (lines starting with “Quick Share”).

## How it was tested

- Unit/loopback test `test/quickshare.js` (in `npm test`): tapeo's sender against tapeo's receiver over
  127.0.0.1 — two files incl. a 1.7 MB one in chunks, same name twice, a link, rejection, no receiver, mDNS
  announce and browse.
- **Against an independent implementation:** [rquickshare](https://github.com/Martichou/rquickshare)'s `rqs_lib`
  (Rust, GPL, so not in this repo) in a small harness, tapeo in its own network namespace (rquickshare ignores
  devices on its own IP). Both directions passed on 08.12.2026: rquickshare found tapeo over mDNS and sent two
  files (3 MB + 10 B, byte-identical), tapeo found rquickshare over mDNS and sent files and a link, a rejection
  came through as “declined”. Also through the real Electron windows (`TAPEO_TEST_PHONE=accept|pick`).
- **Not yet tested:** a real Android phone, a Samsung phone in particular (Samsung's Quick Share may behave
  differently), Bluetooth wake-up, opening the firewall through pkexec on a real system.

## Protocol

Implemented from NearDrop's protocol notes ([PROTOCOL.md](https://github.com/grishka/NearDrop/blob/master/PROTOCOL.md),
public domain) and Google's Nearby protobuf definitions (Apache-2.0): mDNS service `_FC9F5ED42C8A._tcp`, UKEY2 key
exchange (P-256), AES-256-CBC + HMAC-SHA256 secure messages, payload layer. Code: `src/quickshare/`
(`pb.js` protobuf, `secure.js` UKEY2 and encryption, `conn.js` connection and payloads, `receiver.js`,
`sender.js`, `mdns.js`, `ble.js`, `firewall.js`), window and launcher glue in `src/phone.js` and `src/phone/`.
Only Wi-Fi (LAN). Bluetooth and Wi-Fi Direct transfers are not implemented.

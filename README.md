# Pcap Explorer

A desktop viewer that turns a Wireshark capture (`.pcap` / `.pcapng`) into an interactive 3D network map:
devices are 3D objects, links are lines, and every packet flies from its source to its destination.

Stack: Electron, React 19, React Three Fiber (Three.js), Zustand, TypeScript, electron-vite.

## Run it

```bash
cd pcap-explorer
npm run setup     # one time: installs the latest compatible dependencies
npm run dev       # start the app with hot reload
```

`npm run setup` installs the dependencies at their current versions and records them in `package.json`.
After that, `npm install` is enough on a fresh clone.

Then use **File ▸ Open PCAP…** (⌘O), or drag a capture onto the window. Two samples are in `samples/`:

| File | What it shows |
| --- | --- |
| `sample-icmp-ping.pcap` | One PC pinging an Internet host through a router. Every link is green. |
| `demo-network.pcap` | Two PCs, a file server, a switch, a router and four Internet hosts, with DNS NXDOMAIN, a refused TCP connection, a lost ping and an ICMP "port unreachable", so you can see the red links. |

Regenerate the demo with `npm run demo:generate`.

## How to read the 3D view

| Object | Meaning |
| --- | --- |
| Monitor (blue) | PC / client |
| Server rack (purple) | Host that mostly answers on well-known service ports |
| Disc with antennas (orange) | Router / default gateway |
| Flat box with ports (teal) | Switch |
| Cloud (white) | Public Internet host |
| **Green line** | Link whose packets all look healthy |
| **Red line + glow + badge** | Link that carried at least one failed packet; the nodes at both ends pulse red |
| Moving spheres | Packets (white = OK, larger red = failed) |

Click a node to list the packets flowing **from / to / through** it in the bottom table (`Out`, `In`, `Via`).
Click empty space or **Show all packets** to go back. The right sidebar has the rotate / pan / zoom tools,
and the bar above the table controls playback (space bar toggles play/pause).

### Packet details

Click any row in the bottom table (or move with ↑ ↓ PageUp PageDown Home End) to open the **detail panel** on the right:

- a summary (time, length, route through the nodes) and the failure reason, if any
- a Wireshark-style **layer tree** (Frame, Ethernet, IP, TCP/UDP/ICMP, DNS, data) with every field
- a **hex dump** of the captured bytes; click a field or layer to highlight its bytes
- **Play from here** moves the playhead to that packet and plays it

In the 3D view the selected packet's route lights up in yellow and a marker rides along it in sync with playback.
Press `Esc` or ✕ to close the panel. Drag the top edge of the bottom bar to resize it.

The raw bytes are not kept in memory: the main process re-reads them from the capture file when a packet is selected,
so the file must stay where it is while it is open. `npm run inspect -- samples/demo-network.pcap --packet 6` prints
the same breakdown and hex dump in the terminal.

### What counts as a failure

- ICMP destination unreachable, time exceeded, parameter problem, source quench (and the ICMPv6 equivalents)
- TCP reset (`RST`)
- A TCP `SYN` that never gets a `SYN-ACK` or `RST`
- An ICMP echo request that never gets a reply
- A DNS response with an error code (NXDOMAIN, SERVFAIL, REFUSED, ...)

A failed packet marks **every link on its path** red, because a capture cannot tell which hop actually dropped it.

## How the topology is inferred

A capture does not contain the real network layout, so Pcap Explorer infers it:

- **Private addresses** (RFC 1918, link-local, ...) become PCs, or servers when a host mostly sends from well-known service ports.
- **Public addresses** become Internet nodes (the 30 busiest are shown, the rest are folded into one node).
- **Router:** the Ethernet MAC that private-to-public traffic is addressed to (or comes from) is the default gateway.
  Its IP is taken from ARP / any packet that gateway sent from a private address.
- **Switch:** drawn between the hosts and the router whenever two or more local hosts are seen.
- Broadcast / multicast packets travel from the sender to the switch (or router).
- Packets without an IP header (STP, LLDP, ...) appear in the table but are not animated.

## Project layout

```
src/main/        Electron main process: window, native menu, file dialog, IPC
src/main/pcap/   pcap + pcapng reader, protocol decoder, topology / failure analysis, packet dissector
src/preload/     contextBridge API exposed to the UI (window.pcapApi)
src/renderer/    React UI
  src/scene/     React Three Fiber scene: nodes, links, packet flow, camera
  src/components UI panels: sidebar, packet table, loading popup, ...
src/shared/      types shared by all three processes
scripts/         inspect.ts (CLI view of the analysis), make-demo-pcap.ts
```

`npm run inspect -- samples/demo-network.pcap` prints the nodes, links and per-packet paths without opening the app.

## Known limits of this first iteration

- The whole file is read into memory (limit 1.5 GB) and every packet becomes a JS object. Fine for hundreds of thousands
  of packets; for millions, move parsing to a worker and store packets in typed arrays.
- Decoding covers Ethernet (+VLAN), Linux cooked, raw IP, ARP, IPv4/IPv6, ICMP/ICMPv6, TCP, UDP, and light detection of
  DNS, TLS, HTTP and SSH. Use Wireshark for deep protocol analysis.
- The renderer has no Content-Security-Policy yet.

## Layout, spacing and panels

- **Node spacing**: nodes are laid out in a grid per tier (local hosts | switch | router | Internet), busiest first, with alternating depth so labels don't overlap. Use the *Node spacing* slider in the sidebar (1x-4x) or **View > Increase / Decrease Node Spacing** (Cmd+Alt+Up / Down) to spread them further.
- **Clearance**: nodes are kept apart. The layout nudges any node that would sit on another node or on a link that is not its own, and while you drag, a node is pushed away from other nodes and links instead of landing on them. Because of that the spacing slider starts at 1x.
- **Saved layout**: dragged positions and the spacing are saved automatically for each capture file and restored the next time you open it (only if the file is unchanged). *Reset moved nodes* clears them.
- **Export CSV**: *File > Export Packet Table as CSV…* (Cmd+E) or the *Export CSV* button saves exactly the rows the table shows, with your filters and sort order (plus a Direction column when a node is selected). Cells that start with = + - or @ get a leading apostrophe so spreadsheets don't run them as formulas.
- **Moving nodes**: click and drag any node to place it where you want; the camera does not rotate while you drag. Links and packets follow. *Reset moved nodes* in the sidebar puts them back.
- **Packet table filters and sorting**: above the columns, filter by source or destination (text match on IP, port or MAC), by protocol (e.g. TCP) and by status (OK / Failed); *Clear filters* resets them. Click a column title (No., Time, Source, Destination, Protocol, Length, Status) to sort ascending, again for descending, a third time to go back to packet order. *✖ N failed* is a shortcut for the failed-only filter, and *Prev / Next* step through failed packets.
- **Tools sidebar**: **View > Show Tools Sidebar** (Cmd+Shift+B) is a checkbox. You can also hide it with *Hide* in its header; a *Tools* button appears at the top-right of the 3D view to bring it back.
- **Packet table**: drag its top edge up or down. Dragging nearly to the bottom snaps it to a title bar (minimized). Double-click the edge, use the *Maximize* / *Minimize* buttons, or **View > Maximize / Restore Packet Table** (Cmd+Shift+J). Restoring returns to the last height you used.

## App name and About window

The app is called **Pcap Explorer**. While developing, macOS would still show "Electron" in the menu bar and Dock because that name is stored in the Electron binary, so `npm run dev` first runs `scripts/brand-electron.ts`. It renames the development copy of `Electron.app` inside `node_modules` (and re-signs it so it still starts on Apple Silicon). It keeps a backup next to the file and restores it if anything fails. Reinstalling Electron undoes the rename; the next `npm run dev` applies it again. A packaged build takes its name from the packager instead.

The About window lists what the app is built with (TypeScript, Three.js, React-Three-Fiber, Electron).

Right-click menu: right-click selected text for Copy, or any text field for Cut / Copy / Paste. There is now an Edit menu, so Cmd+C, Cmd+V and Cmd+A work. The 3D view has no right-click menu because the right mouse button pans the camera.

## Wi-Fi captures (802.11)

Captures made in monitor mode (link type 127, 802.11 with a Radiotap header) and plain 802.11 captures (link type 105) are supported.

- **What is decoded**: the Radiotap header, the 802.11 MAC header (frame type, flags, the four addresses, sequence number, QoS), management frames (beacons, probes, authentication, association, deauthentication, with the network name), control frames (ACK, RTS / CTS, block ack) and data frames. Unencrypted data is read through its LLC / SNAP header into IPv4, IPv6 and ARP, so DNS, TCP, UDP and the rest show up as in a wired capture.
- **Topology**: access points appear as pink *Access point* nodes (named after their SSID); every station is connected to its access point. When the router and the access point share an address they are one node. Stations that only send frames without an IP address (probes, encrypted data) appear as nodes named after their MAC address.
- **Failures** (red): a refused authentication or association, and a deauthentication or disassociation, except the normal "station is leaving" reasons.
- **Encrypted traffic**: WEP / WPA / WPA2 / WPA3 payloads cannot be read without the key. Those frames show as "Encrypted data" between the station and its access point. To see the IP traffic inside, decrypt the capture in Wireshark first (Preferences > Protocols > IEEE 802.11) and save it, or capture from a network without encryption.
- **Control frames** (acknowledgements and the like) are listed in the table but not drawn, because there are far too many of them to be a useful picture.
- **Limits**: at most 12 access points and 40 stations without an IP address are drawn; busier ones win.

Try it with the made-up capture: `npm run demo:wifi` writes `samples/wifi-radiotap.pcap`.

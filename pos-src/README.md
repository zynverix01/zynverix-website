# Zynverix POS

Restaurant management system with a point of sale inside. It runs on one PC in the restaurant; every other till, tablet and phone opens it over the restaurant WiFi. Bills, kitchen tickets and stock keep working when the internet is down. The internet is only needed for online orders from outside, rider tracking maps, PRA cloud invoices and license renewals.

## Install (restaurant PC)
**Windows (recommended):** download the installer from https://pos.zynverix.com/download and run it. It installs everything (Node.js is included), adds a **Zynverix POS** icon to the desktop and the Start menu, starts by itself when Windows starts, and opens Windows Firewall for port 4000 so tills, tablets and phones on the WiFi can connect. Data is kept in `C:\ProgramData\Zynverix POS` and survives updates and uninstalling. To update, run a newer installer over the old one.

**Other systems / developers:** install Node.js 22.13+, then `npm install --omit=dev` and `npm start` (or double-click `start-zynverix.bat` on Windows).

The first start opens the **setup screen**: restaurant name, item code prefix, owner login and PIN, and the license key from your Zynverix account. Leave the key empty for a **14-day free trial** with every feature on.
Other devices on the same WiFi open `http://<this-PC's-IP>:4000`.

Building the installer (Linux): `sh windows/build.sh` (needs NSIS `makensis`, Python with Pillow and Playwright). Output: `dist/Zynverix-POS-Setup-<version>.exe`.

Data lives in the `data` folder next to the app (one SQLite file). Back it up regularly; copy it to move to a new PC.

Settings you may change with environment variables: `PORT` (default 4000), `DATA_DIR`, `ZYNVERIX_PORTAL` (license server, default https://pos.zynverix.com).

## Logins (roles)
| Role | Opens on | Can do |
|---|---|---|
| Owner (admin) | Dashboard | Everything, including users, salaries, settings, license |
| Manager | Dashboard | Daily running, approvals with a PIN, stock, expenses, cash, reports |
| Cashier | Tables | Dine-in bills, payments, accepts table QR orders |
| Waiter | Tables | Opens tables and sends rounds to the kitchen; no payments |
| Takeaway & delivery counter | Board | Tokens, delivery orders, assigns riders, accepts online orders |
| Rider | My deliveries | Phone app: picked up / delivered, shares GPS location |
| Kitchen | Kitchen screen | Tickets for its own station, no prices |
| Store keeper | Stock & warehouses | Receives, transfers, processes and counts stock |

Restricted actions (cancel, refund, big discount, reprint) ask for a manager PIN on the same screen.

## What is inside
- **Billing:** dine-in tables, takeaway tokens, delivery with address and charges; cash, card, online and split payments; receipts with Urdu names; separate sales tax for card payments.
- **Kitchen:** stations (fryer, grill, drinks…), kitchen screens and printed kitchen tickets, modifiers such as spice level and extras.
- **Online ordering:** a QR code for every table (guests order from their phones and it lands in the cashier's tray), and an online menu link for takeaway and delivery from Facebook, Instagram or Google. Staff accept or reject each order. Turn each on under Settings → Online ordering & QR.
- **Customer tracking:** every online order gets a tracking page (placed → accepted → cooking → ready → on the way → delivered). Counter staff can also send a tracking link on WhatsApp for phone orders.
- **Riders:** rider logins on their phones share location while out; the customer sees the rider on a map and the owner sees all riders on the Live view.
- **Live view (owner):** sales, open tables, kitchen load, online orders waiting, riders and a running feed of what is happening, updated every 5 seconds.
- **Warehouses and pipelines:** under **Stock & warehouses → Warehouses & stages** press **+ Add warehouse**, **+ Add processing step** or **+ Add kitchen store**, as many as you need. Then draw each pipeline (for example Chicken warehouse → Cutting → Marination → Fryer) by dragging stages and joining them. Stock moves along it as transfers, which the receiving stage confirms from any phone (with the quantity that actually arrived). Processing steps record yield (26 kg whole chicken → 21 kg cleaned).
- **Recipes in grams:** each menu item lists the materials it uses and how much (including extras such as a cheese slice). Every sale deducts them from the kitchen store of the station that cooks it. The live stock sheet shows what is left everywhere, low stock and stock in transit.
- **Staff and salaries, expenses, cash closing** with expected vs counted cash.
- **Monthly report:** sales, cost of stock used, salaries, expenses and profit and loss.
- **Activity log** of every sensitive action.
- **PRA e-IMS (Punjab):** every paid bill is sent to PRA and the PRA invoice number and QR code print on the receipt; refunds go as credit notes. Bills queue and retry automatically if PRA cannot be reached, so the counter never waits. See "PRA" below.
- **Licensing:** plans unlock features; the POS checks for renewals every 6 hours and keeps working for 7 days after expiry, then turns read-only until renewed (no data is ever lost).

## PRA e-IMS
Settings → Taxes & PRA:
- **Test mode** gives fake invoice numbers so you can try everything.
- **PRA fiscal device / utility:** PRA's IMS utility installed on this PC (default `http://localhost:8524`). Use the POS ID PRA gave you.
- **PRA cloud API:** sends to PRA's servers with the token PRA issued. Sandbox first, then production. For production, PRA must whitelist the restaurant's internet IP (email eims@pra.punjab.gov.pk with the PNTN, POS ID and IP).
Set the PCT code PRA gave you for restaurant service. Check every value with PRA before going live.

## Online orders from outside the restaurant
Table QR ordering works on the restaurant WiFi with no extra setup. For customers ordering from home and for rider tracking over mobile data, the POS needs a public web address. See **PUBLIC-ACCESS.md**.

## Backups
Copy the `data` folder daily (for example to a USB drive or a cloud folder). To restore, stop the app and put the folder back.

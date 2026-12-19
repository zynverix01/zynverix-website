# Giving the POS a public address (online orders, tracking, riders on mobile data)

The POS runs on the restaurant PC. Phones on the restaurant WiFi reach it directly. Customers at home and riders on mobile data need a public **https** address that reaches that PC. The simplest safe way is a free **Cloudflare Tunnel**: no router changes and no open ports.

## One-time setup (about 15 minutes)
1. Create a free Cloudflare account and add your domain (for example `lahorigrill.pk`), or ask Zynverix to give you a sub-address.
2. In the Cloudflare dashboard: **Zero Trust → Networks → Tunnels → Create a tunnel**, type *Cloudflared*, name it after the restaurant.
3. Choose **Windows**, and run the install command it shows on the restaurant PC (in an Administrator command prompt). It installs `cloudflared` as a Windows service, so it starts with the PC.
4. Add a **public hostname**: for example `order.lahorigrill.pk`, service type **HTTP**, URL `localhost:4000`.
5. In Zynverix POS: **Settings → Online ordering & QR → Public address**, enter `https://order.lahorigrill.pk` and save. Print the table QR sheet again so the codes use the new address.

Now:
- `https://order.lahorigrill.pk/order` is the online menu for takeaway and delivery (put it on Facebook, Instagram and Google).
- Tracking links sent to customers work on mobile data.
- Riders open `https://order.lahorigrill.pk` on their phones and log in with their rider login; location sharing needs https, which the tunnel provides.

## Security notes
- Staff screens still need a login. The public pages only show the menu, accept orders (which staff must accept) and show a customer's own order by its secret link.
- Public pages are rate limited per visitor; a phone number can have at most 3 orders waiting at once.
- Use strong passwords for owner and manager logins, especially once the POS is reachable from outside.
- If you want staff screens reachable only inside the restaurant, add a Cloudflare Access policy for every path except `/order`, `/track/*`, `/api/public/*` and the files they load.

## Without a domain
For a quick trial you can run `cloudflared tunnel --url http://localhost:4000`, which prints a temporary `trycloudflare.com` address. It changes every time it starts, so it is only for testing.

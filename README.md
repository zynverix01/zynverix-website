# Zynverix website

A static site (HTML/CSS/JS) served by Hostinger from this repo. Pushing to `main` publishes it.

## Pages
- /
- /services/
- /services/automation/
- /services/digital-marketing/
- /services/ad-management/
- /services/web-design/
- /services/crm-dashboards/
- /services/agentic-ai/
- /services/ai-call-agents/
- /services/ai-chatbots/
- /industries/
- /how-it-works/
- /about/
- /projects/
- /faq/
- /contact/
- /privacy/
- /terms/

## Files
- `assets/zv.css` – all styles (palette: #06141B, #11212D, #253745, #4A5C6A, #9BA8AB, #CCD0CF)
- `assets/zv.js` – menus, contact form (Formspree), analytics after cookie consent
- `assets/consent.js` – cookie banner; the Tidio chat and analytics load only after "Accept all"
- `assets/config.js` – booking link, email, Formspree endpoint, Google Analytics ID
- `.htaccess` (Hostinger) and `_redirects` (Netlify/Cloudflare) – HTTPS and old-URL redirects

Pages are generated from one template, so header, footer and styles stay consistent. Edit text directly in each `index.html`, or ask Claude to regenerate.

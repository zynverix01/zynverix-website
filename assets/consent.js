/*
 * Cookie consent banner.
 * Nothing optional loads until the visitor chooses:
 *   "Accept all"       loads the Tidio website chat (and Google Analytics, if an ID is set in config.js).
 *   "Essential only"   keeps the chat and analytics off. Only this choice is saved in the browser.
 * The choice is kept for 180 days. Any element with data-cookie-settings reopens the banner,
 * and a "Cookie settings" link is added to the footer automatically.
 */
(function () {
  var KEY = "zv-consent";
  var DAYS = 180;
  var TIDIO = "https://code.tidio.co/9idrukucrgcehx8bammo7icm27mmz50t.js";
  var privacyHref = (document.querySelector('a[href$="privacy/"]') || {}).getAttribute
    ? document.querySelector('a[href$="privacy/"]').getAttribute("href")
    : "/privacy/";

  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "null");
      if (v && (v.choice === "all" || v.choice === "essential") && Date.now() - v.at < DAYS * 864e5) return v.choice;
    } catch (e) {}
    return null;
  }
  function save(choice) {
    try { localStorage.setItem(KEY, JSON.stringify({ choice: choice, at: Date.now() })); } catch (e) {}
  }

  var loaded = false;
  function loadOptional() {
    if (loaded) return;
    loaded = true;
    window.ZV_CONSENT = "all";
    var s = document.createElement("script");
    s.src = TIDIO; s.async = true;
    document.body.appendChild(s);
    document.dispatchEvent(new Event("zv-consent-granted"));
  }

  var css = "#zv-cookie{position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483000;max-width:560px;margin-left:auto;background:#11212D;color:#E9ECEB;border:1px solid rgba(155,168,171,.22);border-radius:22px;box-shadow:0 18px 50px rgba(0,0,0,.35);padding:18px 20px;font:14px/1.55 Inter,system-ui,-apple-system,sans-serif}" +
    "#zv-cookie h2{font-size:15px;font-weight:700;margin:0 0 6px;color:#fff}" +
    "#zv-cookie p{margin:0 0 14px;color:#9BA8AB}" +
    "#zv-cookie a{color:#CCD0CF;text-decoration:underline}" +
    "#zv-cookie .zv-row{display:flex;flex-wrap:wrap;gap:8px}" +
    "#zv-cookie button{font:600 14px Inter,system-ui,sans-serif;border-radius:999px;padding:10px 18px;cursor:pointer;border:1px solid rgba(204,208,207,.32);background:transparent;color:#fff}" +
    "#zv-cookie button.zv-accept{background:#CCD0CF;border-color:#CCD0CF;color:#06141B}" +
    "#zv-cookie button:focus-visible{outline:2px solid #CCD0CF;outline-offset:2px}" +
    ".zv-cookie-link{background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;text-decoration:inherit;opacity:inherit}" +
    "@media (max-width:480px){#zv-cookie{left:12px;right:12px;bottom:12px;padding:16px}#zv-cookie button{flex:1 1 auto}}";

  function show() {
    if (document.getElementById("zv-cookie")) return;
    if (!document.getElementById("zv-cookie-css")) {
      var st = document.createElement("style"); st.id = "zv-cookie-css"; st.textContent = css; document.head.appendChild(st);
    }
    var box = document.createElement("section");
    box.id = "zv-cookie";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Cookie choices");
    box.innerHTML =
      '<h2>We use cookies</h2>' +
      '<p>Essential storage keeps this site working. With your permission, we also load our website chat, which uses its own cookies. ' +
      'Read our <a href="' + privacyHref + '#cookies">Privacy Policy</a>.</p>' +
      '<div class="zv-row"><button type="button" class="zv-accept">Accept all</button>' +
      '<button type="button" class="zv-reject">Essential only</button></div>';
    document.body.appendChild(box);
    box.querySelector(".zv-accept").addEventListener("click", function () { save("all"); box.remove(); loadOptional(); });
    box.querySelector(".zv-reject").addEventListener("click", function () {
      var hadChat = loaded;
      save("essential"); box.remove();
      if (hadChat) location.reload(); // unload the chat that was already running
    });
    box.querySelector(".zv-accept").focus({ preventScroll: true });
  }

  function addFooterLink() {
    var p = document.querySelector('footer a[href$="privacy/"]');
    if (!p || document.querySelector("footer [data-cookie-settings]")) return;
    var b = document.createElement("button");
    b.type = "button"; b.className = "zv-cookie-link"; b.textContent = "Cookie settings";
    b.setAttribute("data-cookie-settings", "");
    var li = p.closest("li");
    if (li) { var nli = document.createElement("li"); nli.appendChild(b); li.parentNode.insertBefore(nli, li.nextSibling); }
    else p.parentNode.insertBefore(b, p.nextSibling);
  }

  function init() {
    addFooterLink();
    document.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("[data-cookie-settings]")) { e.preventDefault(); show(); }
    });
    var choice = read();
    if (choice === "all") loadOptional();
    else if (!choice) show();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

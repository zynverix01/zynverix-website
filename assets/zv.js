/* Zynverix — site behaviour: menus, contact form, analytics after consent */
(function () {
  var cfg = window.ZYNVERIX_CONFIG || {};

  // Services dropdown (desktop)
  document.querySelectorAll(".dd").forEach(function (dd) {
    var btn = dd.querySelector("button");
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = !dd.classList.contains("open");
      dd.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", open);
    });
  });
  document.addEventListener("click", function (e) {
    document.querySelectorAll(".dd.open").forEach(function (dd) {
      if (!dd.contains(e.target)) { dd.classList.remove("open"); dd.querySelector("button").setAttribute("aria-expanded", "false"); }
    });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    document.querySelectorAll(".dd.open").forEach(function (dd) { dd.classList.remove("open"); dd.querySelector("button").focus(); });
  });

  // Mobile menu
  var burger = document.querySelector(".burger"), mob = document.getElementById("mob");
  if (burger && mob) burger.addEventListener("click", function () {
    var open = !mob.classList.contains("open");
    mob.classList.toggle("open", open);
    burger.setAttribute("aria-expanded", open);
    burger.querySelector("use").setAttribute("href", open ? "#i-close" : "#i-menu");
  });

  // Year
  document.querySelectorAll("[data-year]").forEach(function (el) { el.textContent = new Date().getFullYear(); });

  // Contact forms (Formspree)
  var endpoint = (cfg.contactForm && cfg.contactForm.provider) || "https://formspree.io/f/mwlvgqyr";
  document.querySelectorAll("form.cf").forEach(function (form) {
    var msg = form.querySelector("[data-msg]");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      msg.className = ""; msg.textContent = "";
      var bad = Array.prototype.find.call(form.querySelectorAll("[required]"), function (el) { return !el.checkValidity(); });
      if (bad) { msg.className = "err"; msg.textContent = "Please fill in your name, a valid email and a short message."; bad.focus(); return; }
      var d = new FormData(form);
      if ((d.get("bot-field") || "").trim()) { location.href = form.dataset.thanks; return; } // spam trap
      d.delete("bot-field");
      d.set("_subject", "New enquiry from zynverix.com");
      d.set("page", location.pathname);
      var btn = form.querySelector("[type=submit]"); btn.disabled = true;
      fetch(endpoint, { method: "POST", body: d, headers: { Accept: "application/json" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); location.href = form.dataset.thanks; })
        .catch(function () {
          btn.disabled = false; msg.className = "err";
          msg.textContent = "Sorry, that didn't send. Please email us at info@zynverix.com instead.";
        });
    });
  });

  // Google Analytics, only after the visitor accepts cookies
  function ga() {
    var id = (cfg.gaMeasurementId || "").trim();
    if (!/^G-[A-Z0-9]+$/.test(id) || window.gtag) return;
    var s = document.createElement("script"); s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + id; document.head.appendChild(s);
    window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); };
    gtag("js", new Date()); gtag("config", id);
  }
  if (window.ZV_CONSENT === "all") ga(); else document.addEventListener("zv-consent-granted", ga, { once: true });
})();

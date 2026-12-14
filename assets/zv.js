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

  // Reveal cards on scroll, staggered within each grid; light follows the pointer on linked cards
  var rv = document.querySelectorAll(".grid-2 > .card, .grid-3 > .card, .grid-4 > .card, .prob, .step, .deliv li, .faq details");
  if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    document.documentElement.classList.add("js");
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    rv.forEach(function (el) {
      var i = Array.prototype.indexOf.call(el.parentNode.children, el);
      el.style.setProperty("--d", (i % 4) * 0.08 + "s");
      el.classList.add("rv"); io.observe(el);
    });
  }
  document.querySelectorAll("a.card").forEach(function (c) {
    c.addEventListener("pointermove", function (e) {
      var r = c.getBoundingClientRect();
      c.style.setProperty("--mx", (e.clientX - r.left - r.width / 2) * 0.6 + "px");
      c.style.setProperty("--my", (e.clientY - r.top - r.height / 2) * 0.6 + "px");
    });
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
    var gtm = (cfg.gtmId || "").trim();
    if (/^GTM-[A-Z0-9]+$/.test(gtm) && !window.zvGtm) {
      window.zvGtm = true;
      window.dataLayer = window.dataLayer || [];
      window.gtag = window.gtag || function () { dataLayer.push(arguments); };
      gtag("js", new Date());
      dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      var t = document.createElement("script"); t.async = true; t.src = "https://www.googletagmanager.com/gtm.js?id=" + gtm; document.head.appendChild(t);
    }
    var id = (cfg.gaMeasurementId || "").trim();
    if (!/^G-[A-Z0-9]+$/.test(id) || window.gtag) return;
    var s = document.createElement("script"); s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + id; document.head.appendChild(s);
    window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); };
    gtag("js", new Date()); gtag("config", id);
  }
  if (window.ZV_CONSENT === "all") ga(); else document.addEventListener("zv-consent-granted", ga, { once: true });
})();

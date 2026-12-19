// Runs at document_start so the empty-betslip "Booking Code" block never paints.
// MutationObserver callbacks are microtasks: they fire after the DOM change but
// before the browser renders it, so hiding there is flash-free.
(() => {
  // Stash multi-account launcher parameters at document_start before SPA router wipes them
  try {
    const q = new URLSearchParams(window.location.search);
    const inst = q.get("inst") || q.get("run") || q.get("instance");
    if (inst) sessionStorage.setItem("sbfb_instance_id", inst);
    const role = q.get("sync_role") || q.get("role");
    if (role && sessionStorage.getItem("sbfb_sync_role_manual") !== "1") sessionStorage.setItem("sbfb_sync_role", role);
    const mult = q.get("multiplier") || q.get("sync_multiplier");
    if (mult) sessionStorage.setItem("sbfb_sync_multiplier", mult);
    const hub = q.get("sync_hub") || q.get("hub");
    if (hub) sessionStorage.setItem("sbfb_sync_hub", hub);
  } catch (_) {}

  const ATTR = "data-sbfb-booking-hidden";
  const isBooking = (el) => el && el.nodeType === 1 && el.tagName === "INPUT" && /booking\s*code/i.test(el.placeholder || "");

  const hide = (el) => {
    if (!el) return;
    try {
      if (el.getAttribute(ATTR) === "1" && el.style.display === "none" &&
          el.style.getPropertyPriority("display") === "important") return;
      el.setAttribute(ATTR, "1");
      el.style.setProperty("display", "none", "important");
    } catch (e) {}
  };

  const hideBlock = (inp) => {
    const group = inp.parentElement;
    hide(group);
    hide(inp);
    const scope = (group && group.parentElement) || document;
    if (scope.querySelectorAll) {
      for (const el of scope.querySelectorAll("p, span")) {
        if (/booking code/i.test((el.textContent || "").trim())) hide(el);
      }
    }
  };

  const sweep = (root) => {
    if (!root || !root.querySelectorAll) return;
    if (isBooking(root)) hideBlock(root);
    for (const inp of root.querySelectorAll("input")) if (isBooking(inp)) hideBlock(inp);
    for (const b of root.querySelectorAll("[" + ATTR + "]")) hide(b);
  };

  sweep(document);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "childList") {
        for (const n of m.addedNodes) sweep(n);
      } else if (m.target && m.target.getAttribute && m.target.getAttribute(ATTR) === "1") {
        hide(m.target);
      } else if (isBooking(m.target)) {
        hideBlock(m.target);
      }
    }
  }).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["placeholder", "style"]
  });
})();

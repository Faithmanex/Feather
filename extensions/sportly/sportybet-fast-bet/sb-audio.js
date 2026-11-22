/* ============================================================================
 * Sportly SB Fast Bet - Web Audio Synthesizer & Feedback (sb-audio.js)
 * ==========================================================================*/
(() => {
  "use strict";

  if (typeof window !== "undefined" && window !== window.top) return;

  const SB = window.SportlySB = window.SportlySB || {};

  let audioCtx = null, audioUnlocked = false;

  SB.ensureAudioUnlocked = function ensureAudioUnlocked() {
    audioUnlocked = true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!audioCtx && AC) audioCtx = new AC();
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      SB.startKeepAliveOsc();
    } catch (e) {}
  };

  // Near-silent oscillator → the tab stays marked "audible", so Chrome never
  // throttles/freezes it while backgrounded. Starts on the first user gesture.
  let _kaOsc = null;
  SB.startKeepAliveOsc = function startKeepAliveOsc() {
    try {
      if (_kaOsc || !audioCtx) return;
      const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
      g.gain.value = 0.00001;
      osc.frequency.value = 440;
      osc.connect(g).connect(audioCtx.destination);
      osc.start();
      _kaOsc = osc;
    } catch (e) {}
  };

  SB.getAudioContext = function getAudioContext() {
    if (!audioUnlocked) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  };

  SB.playAlertTone = function playAlertTone(type) {
    try {
      const ctx = SB.getAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      const now = ctx.currentTime;
      if (type === "goal") {
        osc.type = "square";
        [0, 0.18, 0.36].forEach((t, i) => osc.frequency.setValueAtTime(700 + i * 260, now + t));
        gain.gain.setValueAtTime(0.0001, now);
        [0, 0.18, 0.36].forEach((t) => {
          gain.gain.setValueAtTime(0.3, now + t);
          gain.gain.exponentialRampToValueAtTime(0.001, now + t + 0.14);
        });
        osc.start(now);
        osc.stop(now + 0.56);
      } else if (type === "lock") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(180, now + 0.25);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      } else {
        osc.type = "sine";
        osc.frequency.setValueAtTime(750, now);
        osc.frequency.setValueAtTime(950, now + 0.08);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.linearRampToValueAtTime(0.2, now + 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.22);
      }
    } catch (e) {}
  };

  SB.triggerHudPulse = function triggerHudPulse(d = 3000) {
    if (!SB.S.hudEl) return;
    SB.S.hudEl.classList.add("pulse-alert");
    clearTimeout(SB.S._pulseT);
    SB.S._pulseT = setTimeout(() => SB.S.hudEl && SB.S.hudEl.classList.remove("pulse-alert"), d);
  };

  SB.flashAlert = function flashAlert(msg, color, options) {
    if (!options || options.log !== false) SB.log("!! " + msg);
    const a = SB.S.hudEl && SB.S.hudEl.querySelector("#sbfb-alert");
    if (!a) return;
    a.textContent = msg;
    a.style.background = color === "red" ? "#7f1d1d" : color === "amber" ? "#78350f" : "#052e16";
    a.style.color = "#fff";
    a.style.display = "block";
    clearTimeout(SB.S._alertT);
    SB.S._alertT = setTimeout(() => { a.style.display = "none"; }, 4000);
  };

  SB.toast = function toast(message, kind = "info") {
    if (typeof document === "undefined") return;
    let stack = document.getElementById("sbfb-toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "sbfb-toast-stack";
      (document.body || document.documentElement).appendChild(stack);
    }
    const item = document.createElement("div");
    item.className = "sbfb-toast sbfb-toast-" + (['info', 'success', 'warning', 'error'].includes(kind) ? kind : 'info');
    item.setAttribute("role", kind === "error" || kind === "warning" ? "alert" : "status");
    item.textContent = String(message);
    stack.appendChild(item);
    while (stack.children.length > 4) stack.firstElementChild.remove();
    setTimeout(() => item.remove(), kind === "warning" || kind === "error" ? 7000 : 4500);
  };
})();

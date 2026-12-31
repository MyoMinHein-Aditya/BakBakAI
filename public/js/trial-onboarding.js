(function () {
  'use strict';

  var MODAL_ID = 'bakbak-trial-onboarding-modal';

  function injectStyles() {
    if (document.getElementById('bakbak-trial-onboarding-css')) return;
    var style = document.createElement('style');
    style.id = 'bakbak-trial-onboarding-css';
    style.textContent =
      '@keyframes bbModalIn{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}' +
      '@keyframes bbConfettiFloat{0%,100%{transform:translateY(0) rotate(0deg)}50%{transform:translateY(-4px) rotate(8deg)}}' +
      '.bb-trial-backdrop{position:fixed;inset:0;background:rgba(17,17,19,0.52);backdrop-filter:blur(3px);z-index:10040;display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.bb-trial-card{background:light-dark(#fff, #131316);border:1px solid light-dark(#e6e6e6, #2e2e34);border-radius:16px;max-width:480px;width:100%;padding:26px;position:relative;box-shadow:0 24px 60px rgba(0,0,0,0.22);animation:bbModalIn .2s ease-out}' +
      '.bb-trial-close{position:absolute;top:14px;right:14px;width:32px;height:32px;border-radius:8px;border:1px solid light-dark(#e6e6e6, #2e2e34);background:light-dark(#fff, #131316);color:light-dark(#111113, #f2f1ed);font-size:18px;line-height:1;cursor:pointer}' +
      '.bb-trial-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:light-dark(#fdf2f4, hsl(349 30% 15%));color:light-dark(#721C2A, #f0929f);border:1px solid light-dark(#f2cfd6, hsl(348 35% 30%))}' +
      '.bb-trial-hero{display:flex;align-items:center;gap:12px;margin-top:12px}' +
      '.bb-trial-badge-num{width:46px;height:46px;border-radius:12px;background:#721C2A;color:#fff;font-size:24px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;animation:bbConfettiFloat 2.6s ease-in-out infinite}' +
      '.bb-trial-list{margin:12px 0 0;padding-left:18px;font-size:13.5px;color:light-dark(#3f3f44, #c9c8c2);line-height:1.6}' +
      '.bb-trial-actions{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap}';
    document.head.appendChild(style);
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getConfig(milestone) {
    if (milestone === 'WELCOME') {
      return {
        pill: '🎉 Free Trial Activated',
        badge: '5',
        title: "Congratulations! You're ready to try BakBak.ai.",
        lead: "You've earned 5 FREE Trial Credits! Test your AI calling agent with 5 individual test calls and experience how BakBak.ai works.",
        bullets: [
          '5 free individual test calls.',
          'No initial payment required.',
          'Explore your dashboard and configure your agent.',
          'Campaign and bulk calling unlock after paid activation.',
        ],
        primaryLabel: 'Start Free Testing',
        primaryAction: 'START_TESTING',
        secondaryLabel: 'Explore Dashboard',
      };
    }
    if (milestone === 'TWO_LEFT') {
      return {
        pill: '🚀 2 Credits Remaining',
        badge: '2',
        title: 'Enjoying BakBak.ai?',
        lead: "You're getting closer to the end of your free trial! Upgrade to unlock campaign & production calling (Start with ₹300 Wallet Top-up).",
        bullets: [
          'Campaign Calling & Scheduling.',
          'Bulk Guest Calling.',
          'Advanced Calling Workflows.',
          'Production Usage.',
        ],
        primaryLabel: 'Explore Paid Features',
        primaryAction: 'OPEN_TOPUP',
        secondaryLabel: 'Continue Testing',
      };
    }
    if (milestone === 'ONE_LEFT') {
      return {
        pill: '⚡ Final Free Call',
        badge: '1',
        title: 'Your Last Free Test Call!',
        lead: "You've used 4 out of your 5 free trial credits. Enjoy your final test call, then add ₹300 to your wallet to get started with paid calling.",
        bullets: [
          '1 free test call remaining.',
          'Minimum ₹300 prepaid wallet top-up for paid calling.',
        ],
        primaryLabel: 'Activate Paid Calling',
        primaryAction: 'OPEN_TOPUP',
        secondaryLabel: 'Use Last Free Credit',
      };
    }
    return {
      pill: '🎉 Trial Complete',
      badge: '0',
      title: 'Your Free Trial is Complete!',
      lead: "You've experienced BakBak.ai using all 5 free test calls. Minimum Wallet Top-up: ₹300 to unlock paid calling features.",
      bullets: [
        'Individual Production Calls.',
        'Campaign Calling & Bulk Calling.',
        'Dashboard, events, results, and billing remain accessible.',
      ],
      primaryLabel: 'Add ₹300 & Continue',
      primaryAction: 'OPEN_TOPUP',
      secondaryLabel: 'Explore Dashboard',
    };
  }

  function acknowledge(milestone, orgId) {
    try {
      window.sessionStorage.setItem('bakbak.trialPopup.' + orgId + '.' + milestone, '1');
    } catch (e) { /* ignore */ }
    return fetch('/api/v1/wallet/trial-milestone', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ milestone: milestone }),
    }).catch(function () { return undefined; });
  }

  function maybeShowFromWallet(wallet, opts) {
    if (!wallet || !wallet.trial) return;
    if (opts && opts.isActiveCall) return;
    if (document.getElementById(MODAL_ID) || document.getElementById('bakbak-topup-modal') || document.getElementById('bakbak-confirm-modal')) {
      return;
    }
    var trial = wallet.trial;
    var milestone = trial.pendingPopup;
    if (!milestone || trial.hasPaidAccess) return;

    var orgId = trial.organizationId || 'default';
    try {
      if (window.sessionStorage.getItem('bakbak.trialPopup.' + orgId + '.' + milestone) === '1') {
        return;
      }
    } catch (e) { /* ignore */ }

    injectStyles();
    var cfg = getConfig(milestone);
    var wrap = document.createElement('div');
    wrap.id = MODAL_ID;
    wrap.className = 'bb-trial-backdrop';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML =
      '<div class="bb-trial-card">' +
      '<button type="button" class="bb-trial-close" id="bb-trial-close" aria-label="Close popup">&times;</button>' +
      '<span class="bb-trial-pill">' + esc(cfg.pill) + '</span>' +
      '<div class="bb-trial-hero">' +
      '<div class="bb-trial-badge-num">' + esc(cfg.badge) + '</div>' +
      '<h2 style="margin:0;font-family:\'Crimson Pro\',Georgia,serif;font-size:25px;line-height:1.2;color:light-dark(#111113, #f2f1ed)">' + esc(cfg.title) + '</h2>' +
      '</div>' +
      '<p style="margin:12px 0 0;font-size:14px;color:light-dark(#4a4a4a, #c9c8c2);line-height:1.5">' + esc(cfg.lead) + '</p>' +
      '<ul class="bb-trial-list">' + cfg.bullets.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('') + '</ul>' +
      '<div class="bb-trial-actions">' +
      '<button type="button" class="btn btn-primary" id="bb-trial-primary">' + esc(cfg.primaryLabel) + '</button>' +
      '<button type="button" class="btn btn-outline-secondary" id="bb-trial-secondary">' + esc(cfg.secondaryLabel) + '</button>' +
      '</div></div>';

    document.body.appendChild(wrap);

    function closeAndAck() {
      wrap.remove();
      void acknowledge(milestone, orgId);
    }

    document.getElementById('bb-trial-close').addEventListener('click', closeAndAck);
    document.getElementById('bb-trial-secondary').addEventListener('click', closeAndAck);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) closeAndAck(); });
    document.getElementById('bb-trial-primary').addEventListener('click', function () {
      closeAndAck();
      if (cfg.primaryAction === 'START_TESTING') {
        window.location.href = '/event?new=1';
      } else if (cfg.primaryAction === 'OPEN_TOPUP' && window.BakbakTopupModal) {
        window.BakbakTopupModal.openModal();
      } else {
        window.location.href = '/billing';
      }
    });
  }

  window.BakbakTrialOnboarding = {
    maybeShowFromWallet: maybeShowFromWallet,
  };
})();

(function () {
  'use strict';

  var DISMISS_KEY = 'bakbak.topupDismissed.v1';
  var MODAL_ID = 'bakbak-topup-modal';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtInr(paise) {
    var val = Math.round(Number(paise || 0));
    var rs = Math.floor(val / 100);
    var rem = String(val % 100).padStart(2, '0');
    return '₹' + rs.toLocaleString('en-IN') + (rem === '00' ? '' : '.' + rem);
  }

  function injectStyles() {
    if (document.getElementById('bakbak-topup-modal-css')) return;
    var style = document.createElement('style');
    style.id = 'bakbak-topup-modal-css';
    style.textContent =
      '.bb-modal-backdrop{position:fixed;inset:0;background:rgba(17,17,19,0.55);backdrop-filter:blur(3px);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto}' +
      '.bb-modal{background:light-dark(#fff, #131316);border:1px solid light-dark(#e6e6e6, #2e2e34);border-radius:16px;max-width:560px;width:100%;padding:28px;position:relative;box-shadow:0 24px 60px rgba(0,0,0,0.2);max-height:92vh;overflow-y:auto}' +
      '.bb-modal-close{position:absolute;top:14px;right:14px;width:36px;height:36px;border-radius:8px;border:1px solid light-dark(#e6e6e6, #2e2e34);background:light-dark(#fff, #131316);color:light-dark(#111113, #f2f1ed);font-size:20px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}' +
      '.bb-modal-close:hover{background:light-dark(#f5f5f5, #232328)}' +
      '.bb-modal-pkgs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:14px}' +
      '.bb-modal-pkg{padding:10px;border:1px solid light-dark(#e6e6e6, #2e2e34);border-radius:8px;background:light-dark(#fff, #131316);cursor:pointer;text-align:left;font-size:13px}' +
      '.bb-modal-pkg.is-active{border-color:#721C2A;background:light-dark(#fdf5f6, hsl(353 30% 15%))}' +
      '.bb-modal-notice{margin-top:14px;padding:12px 14px;border:1px solid light-dark(#e6e6e6, #2e2e34);border-radius:10px;background:light-dark(#fafafa, #1b1b1f);font-size:13px;color:light-dark(#3f3f44, #c9c8c2)}' +
      '@media(max-width:520px){.bb-modal{padding:20px}.bb-modal-pkgs{grid-template-columns:repeat(2,minmax(0,1fr))}}';
    document.head.appendChild(style);
  }

  function closeModal() {
    var el = document.getElementById(MODAL_ID);
    if (el) el.remove();
    try { window.sessionStorage.setItem(DISMISS_KEY, '1'); } catch (e) { /* ignore */ }
  }

  function openModal(opts) {
    injectStyles();
    var existing = document.getElementById(MODAL_ID);
    if (existing) existing.remove();

    var heading = (opts && opts.heading) || 'Unlock Your Calling Experience';
    var lead = (opts && opts.lead) ||
      'Start calling with a minimum wallet top-up of ₹300. Your wallet balance is used for actual call duration. Start with approximately 50 guests and scale as your requirements grow.';
    var selectedGuests = 50;

    var wrap = document.createElement('div');
    wrap.id = MODAL_ID;
    wrap.className = 'bb-modal-backdrop';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'bb-modal-title');
    wrap.innerHTML =
      '<div class="bb-modal">' +
      '<button type="button" class="bb-modal-close" id="bb-modal-close" aria-label="Close top-up modal">&times;</button>' +
      '<div class="crumb">Prepaid Wallet · Pay-as-you-go</div>' +
      '<h2 id="bb-modal-title" class="sub" style="margin-top:8px;font-size:26px;line-height:32px">' + esc(heading) + '</h2>' +
      '<p class="hint" style="margin-top:8px">' + esc(lead) + '</p>' +
      '<div class="bb-modal-pkgs" id="bb-modal-pkgs">' +
      '<button type="button" class="bb-modal-pkg is-active" data-g="50"><strong>50 Guests</strong><br><span>₹300 Starter</span></button>' +
      '<button type="button" class="bb-modal-pkg" data-g="100"><strong>100 Guests</strong><br><span>₹580 Growth</span></button>' +
      '<button type="button" class="bb-modal-pkg" data-g="150"><strong>150 Guests</strong><br><span>₹840 Pro</span></button>' +
      '<button type="button" class="bb-modal-pkg" data-g="200"><strong>200 Guests</strong><br><span>₹1,080 Business</span></button>' +
      '<button type="button" class="bb-modal-pkg" data-g="400"><strong>400 Guests</strong><br><span>₹2,080 Custom</span></button>' +
      '<button type="button" class="bb-modal-pkg" data-g="800"><strong>800 Guests</strong><br><span>₹4,000 Enterprise</span></button>' +
      '</div>' +
      '<div class="bb-modal-notice">' +
      '<strong>Manual Payment Verification:</strong> Wallet activation requires a minimum verified top-up of <strong>₹300</strong>. Submit your payment request below; an administrator will verify your reference and activate paid calling.' +
      '</div>' +
      '<form id="bb-modal-form" style="margin-top:14px">' +
      '<div class="field"><label class="label" for="bb-modal-ref">Payment reference / note (optional)</label>' +
      '<input id="bb-modal-ref" class="input" maxlength="120" placeholder="e.g. UTR / Bank Ref"></div>' +
      '<p class="error" id="bb-modal-err" role="alert" style="margin-top:8px"></p>' +
      '<p class="ok" id="bb-modal-ok" aria-live="polite" style="margin-top:8px"></p>' +
      '<div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">' +
      '<button type="submit" class="btn btn-primary" id="bb-modal-submit">Request ₹300 Top-Up</button>' +
      '<a href="/billing" class="btn">View Billing &amp; Packages</a>' +
      '</div></form></div>';

    document.body.appendChild(wrap);

    function syncLabel() {
      var btn = document.getElementById('bb-modal-submit');
      var prices = { 50: 30000, 100: 58000, 150: 84000, 200: 108000, 400: 208000, 800: 400000 };
      if (btn) btn.textContent = 'Request ' + fmtInr(prices[selectedGuests] || 30000) + ' Top-Up';
    }

    wrap.querySelectorAll('.bb-modal-pkg').forEach(function (b) {
      b.addEventListener('click', function () {
        selectedGuests = Number(b.getAttribute('data-g') || 50);
        wrap.querySelectorAll('.bb-modal-pkg').forEach(function (x) {
          x.classList.toggle('is-active', x === b);
        });
        syncLabel();
      });
    });

    document.getElementById('bb-modal-close').addEventListener('click', closeModal);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) closeModal(); });

    document.getElementById('bb-modal-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var submitBtn = document.getElementById('bb-modal-submit');
      var errEl = document.getElementById('bb-modal-err');
      var okEl = document.getElementById('bb-modal-ok');
      errEl.textContent = '';
      okEl.textContent = '';
      submitBtn.disabled = true;
      fetch('/api/v1/wallet/requests', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestCount: selectedGuests,
          reference: document.getElementById('bb-modal-ref').value.trim() || undefined
        })
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (!r.ok || !j || j.ok === false) throw new Error((j && j.error && j.error.message) || ('HTTP ' + r.status));
          okEl.textContent = 'Top-up request submitted as PENDING. An administrator will verify and credit your wallet.';
          document.getElementById('bb-modal-ref').value = '';
        });
      }).catch(function (err) {
        errEl.textContent = err.message;
      }).finally(function () {
        submitBtn.disabled = false;
      });
    });
  }

  window.BakbakTopupModal = {
    maybeShowWelcome: function (walletData) {
      if (!walletData || walletData.isInternalTeam || walletData.topupVerified) return;
      try {
        if (window.sessionStorage.getItem(DISMISS_KEY) === '1') return;
      } catch (e) { /* ignore */ }
      openModal({
        heading: 'Unlock Your Calling Experience',
        lead: 'Start calling with a minimum wallet top-up of ₹300. Your wallet balance is used for actual call duration. Start with approximately 50 guests and scale as your requirements grow.'
      });
    },
    showContextual: function (customLead) {
      openModal({
        heading: 'Top-Up Required to Start Calling',
        lead: customLead || 'Minimum wallet balance of ₹300 is required to start calling. Top up your wallet to unlock telephony features.'
      });
    },
    close: closeModal
  };
})();

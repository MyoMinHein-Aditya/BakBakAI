(function () {
  'use strict';

  function ensureBootstrapCss() {
    if (document.getElementById('bakbak-bs-css')) return;
    var link = document.createElement('link');
    link.id = 'bakbak-bs-css';
    link.rel = 'stylesheet';
    link.href = 'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css';
    document.head.appendChild(link);

    var override = document.createElement('style');
    override.id = 'bakbak-bs-theme';
    override.textContent =
      ':root{--bs-primary:#721C2A;--bs-primary-rgb:114,28,42;--bs-link-color:#721C2A;--bs-link-hover-color:#581420}' +
      '.btn-primary{--bs-btn-bg:#721C2A;--bs-btn-border-color:#721C2A;--bs-btn-hover-bg:#581420;--bs-btn-hover-border-color:#581420;--bs-btn-active-bg:#4a101a}' +
      '.nav a,.side a,.dash-side a,.auth-top a{text-decoration:none !important}' +
      '.nav a[aria-current="page"]{color:#111113 !important;font-weight:600;background:#f2f2f2;box-shadow:inset 3px 0 0 #721C2A}' +
      '.main{padding:32px 40px !important;box-sizing:border-box;min-width:0}' +
      '.content{max-width:920px;width:100%;box-sizing:border-box}' +
      '@media(max-width:767px){.main{padding:20px 16px !important}}' +
      '.sign-out,#btn-logout{border:1px solid #d6d6d6;background:#fff;color:#111113;border-radius:8px;padding:6px 12px;font-size:13px;font-weight:500;cursor:pointer;transition:background-color 0.15s ease,border-color 0.15s ease}' +
      '.side .sign-out{margin-top:8px !important;width:100%}' +
      '.sign-out:hover,#btn-logout:hover{background:#f7f7f8;border-color:#bdbdbd}' +
      '.badge.text-bg-warning,.badge.text-bg-success,.badge.text-bg-danger,.badge.text-bg-secondary,.badge.text-bg-primary{width:auto !important;height:auto !important;min-width:0 !important;padding:4px 10px !important;white-space:nowrap !important;border:none !important;font-size:11px !important;line-height:1.2 !important;display:inline-flex !important;align-items:center !important}' +
      '.bb-pill{display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;line-height:1.35;white-space:nowrap;border:1px solid transparent}' +
      '.bb-pill-success{background:#ecfdf3;color:#067647;border-color:#abefc6}' +
      '.bb-pill-warning{background:#fffaeb;color:#b54708;border-color:#fedf89}' +
      '.bb-pill-danger{background:#fef3f2;color:#b42318;border-color:#fecdca}' +
      '.bb-pill-neutral{background:#f4f4f5;color:#3f3f46;border-color:#e4e4e7}' +
      '.bb-pill-primary{background:#fdf2f4;color:#721C2A;border-color:#f3cfd6}' +
      '.bb-input,.bb-textarea{width:100%;border:1px solid #d6d6d6;border-radius:8px;background:#fff;color:#111113;font-size:14px;font-family:inherit;transition:border-color 0.15s ease,box-shadow 0.15s ease;outline:none}' +
      '.bb-input{height:40px;padding:0 12px}' +
      '.bb-textarea{min-height:96px;padding:10px 12px;resize:vertical}' +
      '.bb-input:focus,.bb-textarea:focus,.input:focus,.textarea:focus{outline:none !important;border-color:#721C2A !important;box-shadow:0 0 0 3px rgba(114,28,42,0.16) !important}' +
      '.bb-input:disabled,.bb-textarea:disabled{background:#f5f5f5;color:#8c8c8c;cursor:not-allowed}' +
      '.bb-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 16px;border-radius:8px;border:1px solid #d6d6d6;background:#fff;color:#111113;font-size:14px;font-weight:600;font-family:inherit;cursor:pointer;text-decoration:none;transition:background-color 0.15s ease,border-color 0.15s ease,color 0.15s ease}' +
      '.bb-btn:hover:not(:disabled){background:#f7f7f8;border-color:#c4c4c4}' +
      '.bb-btn:focus-visible{outline:none;border-color:#721C2A;box-shadow:0 0 0 3px rgba(114,28,42,0.16)}' +
      '.bb-btn-primary{background:#721C2A;border-color:#721C2A;color:#fff}' +
      '.bb-btn-primary:hover:not(:disabled){background:#581420;border-color:#581420;color:#fff}' +
      '.bb-select-wrap{position:relative;display:block;width:100%}' +
      '.bb-select-native{position:absolute !important;width:1px !important;height:1px !important;padding:0 !important;margin:-1px !important;overflow:hidden !important;clip:rect(0,0,0,0) !important;white-space:nowrap !important;border:0 !important;pointer-events:none !important;opacity:0 !important}' +
      '.bb-select-trigger{width:100%;height:40px;padding:0 12px;border:1px solid #d6d6d6;border-radius:8px;background:#fff;color:#111113;font-size:14px;font-family:inherit;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;text-align:left;transition:border-color 0.15s ease,box-shadow 0.15s ease;outline:none}' +
      '.bb-select-trigger:focus-visible,.bb-select-wrap.is-open .bb-select-trigger{border-color:#721C2A;box-shadow:0 0 0 3px rgba(114,28,42,0.16);outline:none}' +
      '.bb-select-wrap.is-disabled .bb-select-trigger,.bb-select-trigger:disabled{background:#f5f5f5;color:#8c8c8c;border-color:#e2e2e2;cursor:not-allowed}' +
      '.bb-select-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}' +
      '.bb-select-chevron{display:inline-flex;align-items:center;color:#555;flex-shrink:0;transition:transform 0.15s ease}' +
      '.bb-select-wrap.is-open .bb-select-chevron{transform:rotate(180deg);color:#721C2A}' +
      '.bb-select-menu{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:10020;max-height:260px;overflow-y:auto;background:#fff;border:1px solid #d6d6d6;border-radius:8px;box-shadow:0 10px 28px rgba(17,17,19,0.12);padding:4px}' +
      '.bb-select-group-label{padding:6px 10px 4px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#737373;user-select:none}' +
      '.bb-select-option{width:100%;display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:none;border-radius:6px;background:transparent;color:#111113;font-size:13.5px;font-family:inherit;text-align:left;cursor:pointer;outline:none;transition:background-color 0.12s ease,color 0.12s ease}' +
      '.bb-select-option:hover:not(:disabled):not(.is-selected),.bb-select-option.is-active:not(:disabled):not(.is-selected){background:#fdf2f4;color:#721C2A}' +
      '.bb-select-option.is-selected{background:#721C2A !important;color:#fff !important;font-weight:600}' +
      '.bb-select-option:disabled,.bb-select-option.is-disabled{color:#a3a3a3;cursor:not-allowed;opacity:0.65}' +
      '.bb-side-wallet{margin-top:auto;padding:12px;border:1px solid #e6e6e6;border-radius:10px;background:#fafafa;font-size:12.5px;line-height:1.45}' +
      '.bb-side-wallet-row{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px}' +
      '.bb-confirm-backdrop{position:fixed;inset:0;background:rgba(17,17,19,0.5);z-index:10050;display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.bb-confirm-dialog{background:#fff;border:1px solid #e6e6e6;border-radius:12px;max-width:440px;width:100%;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,0.2)}' +
      '.bb-toast-wrap{position:fixed;top:20px;right:20px;z-index:10080;display:flex;flex-direction:column;gap:10px;width:380px;max-width:calc(100vw - 32px);pointer-events:none}' +
      '.bb-toast{pointer-events:auto;display:flex;align-items:flex-start;gap:12px;padding:14px 14px 14px 16px;background:#ffffff;border:1px solid #e5e5e7;border-left-width:4px;border-radius:12px;box-shadow:0 12px 32px rgba(17,17,19,0.12);color:#111113;font-family:inherit;animation:bb-toast-in 0.22s cubic-bezier(0.16,1,0.3,1);transition:opacity 0.18s ease,transform 0.18s ease}' +
      '.bb-toast.is-leaving{opacity:0;transform:translate3d(16px,0,0) scale(0.98);pointer-events:none}' +
      '@keyframes bb-toast-in{from{opacity:0;transform:translate3d(16px,0,0) scale(0.98)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}' +
      '.bb-toast--success{border-left-color:#067647}' +
      '.bb-toast--error{border-left-color:#b42318}' +
      '.bb-toast--warning{border-left-color:#b54708}' +
      '.bb-toast--info{border-left-color:#721C2A}' +
      '.bb-toast-icon{width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px}' +
      '.bb-toast--success .bb-toast-icon{background:#ecfdf3;color:#067647}' +
      '.bb-toast--error .bb-toast-icon{background:#fef3f2;color:#b42318}' +
      '.bb-toast--warning .bb-toast-icon{background:#fffaeb;color:#b54708}' +
      '.bb-toast--info .bb-toast-icon{background:#fdf2f4;color:#721C2A}' +
      '.bb-toast-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}' +
      '.bb-toast-title{font-size:13.5px;line-height:18px;font-weight:600;color:#111113;margin:0}' +
      '.bb-toast-msg{font-size:13px;line-height:18px;color:#4a4a4a;margin:0;word-break:break-word}' +
      '.bb-toast-close{appearance:none;background:transparent;border:none;color:#737373;width:24px;height:24px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;font-size:18px;line-height:1;cursor:pointer;flex-shrink:0;padding:0;margin:-2px -4px 0 0;transition:background-color 0.14s ease,color 0.14s ease}' +
      '.bb-toast-close:hover{background:#f4f4f5;color:#111113}' +
      '.bb-toast-close:focus-visible{outline:none;box-shadow:0 0 0 2px rgba(114,28,42,0.25);color:#111113}' +
      '@media (max-width:640px){.bb-toast-wrap{top:12px;left:12px;right:12px;width:auto;max-width:none}}' +
      '@media (prefers-reduced-motion:reduce){.bb-toast{animation:none;transition:opacity 0.12s ease}.bb-toast.is-leaving{transform:none}}' +
      '.bb-dropzone{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:6px;padding:24px 20px;border:1.5px dashed #c8c8c8;border-radius:12px;background:#fafafa;cursor:pointer;transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease}' +
      '.bb-dropzone:hover,.bb-dropzone--active{border-color:#721C2A;background:#fdf7f8}' +
      '.bb-dropzone:focus-visible{outline:none;border-color:#721C2A;box-shadow:0 0 0 3px rgba(114,28,42,0.14)}' +
      '.bb-dropzone--has-file{border-style:solid;border-color:#d6d6d6;background:#ffffff;padding:14px 16px;align-items:stretch;text-align:left;cursor:default}' +
      '.bb-dropzone--has-file:hover{border-color:#d6d6d6;background:#ffffff}' +
      '.bb-dropzone-icon{width:36px;height:36px;border-radius:10px;background:#f3e8ea;color:#721C2A;display:inline-flex;align-items:center;justify-content:center;margin-bottom:2px}' +
      '.bb-dropzone-title{margin:0;font-size:15px;line-height:20px;font-weight:600;color:#111113}' +
      '.bb-dropzone-desc{margin:0;font-size:13px;line-height:18px;color:#4a4a4a}' +
      '.bb-dropzone-format{margin:0;font-size:12px;line-height:16px;color:#6b6b6b}' +
      '.bb-dropzone-file{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;width:100%}' +
      '.bb-dropzone-file-info{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 auto}' +
      '.bb-dropzone-file-name{font-size:14px;font-weight:600;color:#111113;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.bb-dropzone-file-size{font-size:12.5px;color:#6b6b6b;white-space:nowrap}' +
      '.bb-dropzone-file-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}' +
      '.bb-csv-textarea{width:100%;min-height:92px;height:92px;padding:10px 14px;border:1px solid #d6d6d6;border-radius:8px;font-size:14px;line-height:1.5;color:#111113;background:#ffffff;resize:vertical;transition:border-color .15s ease,box-shadow .15s ease}' +
      '.bb-csv-textarea:focus{outline:none;border-color:#721C2A;box-shadow:0 0 0 3px rgba(114,28,42,0.14)}' +
      '.bb-import-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:14px 0 0;padding:0;list-style:none;border:1px solid #e6e6e6;border-radius:10px;background:#fafafa;overflow:hidden}' +
      '.bb-import-stat{padding:10px 14px;display:flex;flex-direction:column;gap:2px;min-width:0;border-right:1px solid #e6e6e6}' +
      '.bb-import-stat:last-child{border-right:none}' +
      '.bb-import-stat-k{font-size:12px;line-height:16px;color:#6b6b6b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.bb-import-stat-v{font-size:16px;line-height:22px;font-weight:600;color:#111113}' +
      '@media (max-width:767px){.bb-import-summary{grid-template-columns:repeat(2,minmax(0,1fr))}.bb-import-stat{border-bottom:1px solid #e6e6e6}.bb-import-stat:nth-child(2n){border-right:none}.bb-import-stat:nth-last-child(-n+2){border-bottom:none}}';
    document.head.appendChild(override);
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function confirmDialog(message, opts) {
    ensureBootstrapCss();
    return new Promise(function (resolve) {
      var existing = document.getElementById('bakbak-confirm-modal');
      if (existing) existing.remove();
      var title = (opts && opts.title) || 'Please confirm';
      var confirmLabel = (opts && opts.confirmLabel) || 'Confirm';
      var destructive = Boolean(opts && opts.destructive);

      var wrap = document.createElement('div');
      wrap.id = 'bakbak-confirm-modal';
      wrap.className = 'bb-confirm-backdrop';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      wrap.innerHTML =
        '<div class="bb-confirm-dialog">' +
        '<h3 style="margin:0 0 8px;font-size:18px;font-weight:700;color:#111113">' + esc(title) + '</h3>' +
        '<p style="margin:0 0 18px;font-size:14px;color:#4a4a4a;line-height:1.5">' + esc(message) + '</p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px">' +
        '<button type="button" class="btn btn-outline-secondary btn-sm" id="bb-confirm-cancel">Cancel</button>' +
        '<button type="button" class="btn ' + (destructive ? 'btn-danger' : 'btn-primary') + ' btn-sm" id="bb-confirm-ok">' + esc(confirmLabel) + '</button>' +
        '</div></div>';

      document.body.appendChild(wrap);
      function finish(val) {
        wrap.remove();
        resolve(val);
      }
      document.getElementById('bb-confirm-cancel').addEventListener('click', function () { finish(false); });
      document.getElementById('bb-confirm-ok').addEventListener('click', function () { finish(true); });
      wrap.addEventListener('click', function (e) { if (e.target === wrap) finish(false); });
    });
  }

  var TOAST_META = {
    success: {
      title: 'Success',
      icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M13.333 4.333L6 11.667L2.667 8.333" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    },
    error: {
      title: 'Error',
      icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6"/><path d="M8 5.333V8.333M8 10.667H8.007" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
    },
    warning: {
      title: 'Warning',
      icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 2.333L14 13H2L8 2.333Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.333V9M8 11H8.007" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
    },
    info: {
      title: 'Notice',
      icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6"/><path d="M8 7.333V11M8 5.333H8.007" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
    }
  };

  function normalizeToastVariant(variant) {
    if (variant === 'error' || variant === 'danger') return 'error';
    if (variant === 'warning' || variant === 'warn') return 'warning';
    if (variant === 'info') return 'info';
    return 'success';
  }

  function showToast(message, variant, opts) {
    ensureBootstrapCss();
    var options = opts && typeof opts === 'object' ? opts : {};
    var tone = normalizeToastVariant(variant);
    var meta = TOAST_META[tone];
    var title = options.title != null && String(options.title).trim() ? String(options.title).trim() : meta.title;
    var msgText = String(message == null ? '' : message);
    var duration = typeof options.duration === 'number' && options.duration > 0
      ? options.duration
      : (tone === 'error' ? 5000 : 4000);

    var wrap = document.getElementById('bakbak-toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'bakbak-toast-wrap';
      wrap.className = 'bb-toast-wrap';
      document.body.appendChild(wrap);
    }

    var dedupeKey = tone + '\x00' + title + '\x00' + msgText;
    for (var i = 0; i < wrap.children.length; i++) {
      var existing = wrap.children[i];
      if (!existing.classList.contains('is-leaving') && existing._bbToastKey === dedupeKey) {
        if (typeof existing._bbRefreshTimer === 'function') existing._bbRefreshTimer();
        return existing;
      }
    }

    var item = document.createElement('div');
    item.className = 'bb-toast bb-toast--' + tone;
    item.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    item.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite');
    item.setAttribute('aria-atomic', 'true');
    item._bbToastKey = dedupeKey;
    item.innerHTML =
      '<div class="bb-toast-icon" aria-hidden="true">' + meta.icon + '</div>' +
      '<div class="bb-toast-body">' +
      '<div class="bb-toast-title">' + esc(title) + '</div>' +
      '<div class="bb-toast-msg">' + esc(msgText) + '</div>' +
      '</div>' +
      '<button type="button" class="bb-toast-close" aria-label="Dismiss notification">&times;</button>';

    var timerId = null;
    var startedAt = Date.now();
    var remaining = duration;
    var isHovered = false;
    var isLeaving = false;

    function dismiss() {
      if (isLeaving) return;
      isLeaving = true;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      item.classList.add('is-leaving');
      setTimeout(function () {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 200);
    }

    function schedule(ms) {
      if (timerId) clearTimeout(timerId);
      startedAt = Date.now();
      timerId = setTimeout(dismiss, ms);
    }

    item._bbRefreshTimer = function () {
      remaining = duration;
      if (!isHovered && !isLeaving) schedule(remaining);
    };

    item.addEventListener('mouseenter', function () {
      isHovered = true;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
        remaining = Math.max(400, remaining - (Date.now() - startedAt));
      }
    });

    item.addEventListener('mouseleave', function () {
      isHovered = false;
      if (!isLeaving) schedule(remaining);
    });

    var closeBtn = item.querySelector('.bb-toast-close');
    if (closeBtn) closeBtn.addEventListener('click', dismiss);

    wrap.appendChild(item);
    schedule(remaining);
    return item;
  }

  var openSelectClosers = [];

  function closeOtherSelects(exceptWrap) {
    openSelectClosers.forEach(function (entry) {
      if (entry.wrap !== exceptWrap) entry.close();
    });
  }

  function enhanceSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT' || selectEl.multiple) return null;
    if (selectEl._bbSelectInstance) {
      selectEl._bbSelectInstance.rebuild();
      return selectEl._bbSelectInstance;
    }

    ensureBootstrapCss();

    var wrap = document.createElement('div');
    wrap.className = 'bb-select-wrap';
    selectEl.parentNode.insertBefore(wrap, selectEl);
    wrap.appendChild(selectEl);

    selectEl.classList.add('bb-select-native');
    selectEl.tabIndex = -1;
    selectEl.setAttribute('aria-hidden', 'true');

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'bb-select-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    var labelSpan = document.createElement('span');
    labelSpan.className = 'bb-select-label';

    var chevronSpan = document.createElement('span');
    chevronSpan.className = 'bb-select-chevron';
    chevronSpan.setAttribute('aria-hidden', 'true');
    chevronSpan.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M4 6L8 10L12 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';

    trigger.appendChild(labelSpan);
    trigger.appendChild(chevronSpan);

    var menu = document.createElement('div');
    menu.className = 'bb-select-menu';
    menu.setAttribute('role', 'listbox');
    menu.tabIndex = -1;
    menu.hidden = true;

    wrap.appendChild(trigger);
    wrap.appendChild(menu);

    var optionButtons = [];
    var activeIndex = -1;
    var isOpen = false;
    var isSyncing = false;

    function createOptionButton(optEl) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bb-select-option';
      btn.setAttribute('role', 'option');
      btn.dataset.value = optEl.value;
      btn.textContent = optEl.textContent;
      if (optEl.disabled) {
        btn.disabled = true;
        btn.classList.add('is-disabled');
        btn.setAttribute('aria-disabled', 'true');
      }
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (btn.disabled) return;
        selectValue(optEl.value);
      });
      optionButtons.push(btn);
      return btn;
    }

    function rebuildOptions() {
      menu.innerHTML = '';
      optionButtons = [];
      var children = selectEl.children;
      for (var i = 0; i < children.length; i++) {
        var child = children[i];
        if (child.tagName === 'OPTGROUP') {
          var groupEl = document.createElement('div');
          groupEl.className = 'bb-select-group';
          groupEl.setAttribute('role', 'group');
          if (child.label) {
            groupEl.setAttribute('aria-label', child.label);
            var groupLabel = document.createElement('div');
            groupLabel.className = 'bb-select-group-label';
            groupLabel.textContent = child.label;
            groupEl.appendChild(groupLabel);
          }
          var opts = child.children;
          for (var j = 0; j < opts.length; j++) {
            if (opts[j].tagName === 'OPTION') {
              if (child.disabled) opts[j].disabled = true;
              groupEl.appendChild(createOptionButton(opts[j]));
            }
          }
          menu.appendChild(groupEl);
        } else if (child.tagName === 'OPTION') {
          menu.appendChild(createOptionButton(child));
        }
      }
      sync();
    }

    function setActiveIndex(idx) {
      optionButtons.forEach(function (btn, i) {
        btn.classList.toggle('is-active', i === idx);
      });
      activeIndex = idx;
      if (idx >= 0 && optionButtons[idx]) {
        optionButtons[idx].scrollIntoView({ block: 'nearest' });
      }
    }

    function sync() {
      var selectedOpt = selectEl.options[selectEl.selectedIndex] || null;
      labelSpan.textContent = selectedOpt ? selectedOpt.textContent : '';
      var currentVal = selectEl.value;
      var disabled = Boolean(selectEl.disabled);

      wrap.classList.toggle('is-disabled', disabled);
      trigger.disabled = disabled;
      if (disabled && isOpen) close();

      optionButtons.forEach(function (btn) {
        var selected = btn.dataset.value === currentVal;
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      });
    }

    function open() {
      if (isOpen || selectEl.disabled) return;
      closeOtherSelects(wrap);
      isOpen = true;
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      menu.hidden = false;

      var selectedIdx = optionButtons.findIndex(function (b) {
        return !b.disabled && b.classList.contains('is-selected');
      });
      if (selectedIdx < 0) {
        selectedIdx = optionButtons.findIndex(function (b) { return !b.disabled; });
      }
      setActiveIndex(selectedIdx);
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      menu.hidden = true;
      setActiveIndex(-1);
    }

    function selectValue(val) {
      var changed = selectEl.value !== val;
      if (changed) {
        isSyncing = true;
        selectEl.value = val;
        isSyncing = false;
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      sync();
      close();
      trigger.focus();
    }

    function moveActive(step) {
      if (!optionButtons.length) return;
      var len = optionButtons.length;
      var idx = activeIndex;
      for (var tries = 0; tries < len; tries++) {
        idx = (idx + step + len) % len;
        if (!optionButtons[idx].disabled) {
          setActiveIndex(idx);
          return;
        }
      }
    }

    function handleKeydown(e) {
      if (selectEl.disabled) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!isOpen) open();
        else moveActive(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) open();
        else moveActive(-1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!isOpen) {
          open();
        } else if (activeIndex >= 0 && optionButtons[activeIndex] && !optionButtons[activeIndex].disabled) {
          selectValue(optionButtons[activeIndex].dataset.value);
        }
      } else if (e.key === 'Escape') {
        if (isOpen) {
          e.preventDefault();
          close();
          trigger.focus();
        }
      } else if (e.key === 'Tab') {
        close();
      }
    }

    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      if (isOpen) close();
      else open();
    });
    trigger.addEventListener('keydown', handleKeydown);
    menu.addEventListener('keydown', handleKeydown);

    selectEl.addEventListener('focus', function () {
      if (!selectEl.disabled) trigger.focus();
    });
    selectEl.addEventListener('change', function () {
      if (!isSyncing) sync();
    });

    document.addEventListener('mousedown', function (e) {
      if (isOpen && !wrap.contains(e.target)) close();
    });

    // Intercept programmatic .value and .disabled assignments
    try {
      var valDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
      if (valDesc && valDesc.configurable) {
        Object.defineProperty(selectEl, 'value', {
          configurable: true,
          get: function () { return valDesc.get.call(this); },
          set: function (v) {
            valDesc.set.call(this, v);
            if (!isSyncing) sync();
          }
        });
      }
      var disDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'disabled');
      if (disDesc && disDesc.configurable) {
        Object.defineProperty(selectEl, 'disabled', {
          configurable: true,
          get: function () { return disDesc.get.call(this); },
          set: function (v) {
            disDesc.set.call(this, v);
            sync();
          }
        });
      }
    } catch (_) {}

    if (typeof MutationObserver !== 'undefined') {
      var observer = new MutationObserver(function (mutations) {
        var needsRebuild = mutations.some(function (m) { return m.type === 'childList'; });
        if (needsRebuild) rebuildOptions();
        else sync();
      });
      observer.observe(selectEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled']
      });
    }

    openSelectClosers.push({ wrap: wrap, close: close });
    rebuildOptions();

    var instance = {
      wrap: wrap,
      trigger: trigger,
      menu: menu,
      select: selectEl,
      open: open,
      close: close,
      sync: sync,
      rebuild: rebuildOptions
    };
    selectEl._bbSelectInstance = instance;
    return instance;
  }

  function enhanceAllSelects(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var selects = scope.querySelectorAll('select:not([multiple])');
    var instances = [];
    for (var i = 0; i < selects.length; i++) {
      var inst = enhanceSelect(selects[i]);
      if (inst) instances.push(inst);
    }
    return instances;
  }

  function createSelect(opts) {
    var cfg = opts || {};
    var selectEl = document.createElement('select');
    if (cfg.id) selectEl.id = cfg.id;
    if (cfg.name) selectEl.name = cfg.name;
    if (cfg.disabled) selectEl.disabled = true;

    function appendOption(parent, item) {
      var opt = document.createElement('option');
      opt.value = item.value != null ? String(item.value) : '';
      opt.textContent = item.label != null ? String(item.label) : opt.value;
      if (item.disabled) opt.disabled = true;
      if (item.selected) opt.selected = true;
      parent.appendChild(opt);
    }

    var groups = Array.isArray(cfg.groups) ? cfg.groups : null;
    var items = Array.isArray(cfg.options) ? cfg.options : [];

    if (groups) {
      groups.forEach(function (g) {
        var og = document.createElement('optgroup');
        og.label = g.label || '';
        if (g.disabled) og.disabled = true;
        (g.options || []).forEach(function (item) { appendOption(og, item); });
        selectEl.appendChild(og);
      });
    }
    items.forEach(function (item) { appendOption(selectEl, item); });

    if (cfg.value != null) selectEl.value = String(cfg.value);
    if (typeof cfg.onChange === 'function') {
      selectEl.addEventListener('change', cfg.onChange);
    }
    if (cfg.container && cfg.container.appendChild) {
      cfg.container.appendChild(selectEl);
    }
    return enhanceSelect(selectEl);
  }

  function skeletonText(width) {
    var style = width ? ' style="width:' + esc(width) + '"' : '';
    return '<span class="skeleton skeleton-text"' + style + ' aria-hidden="true"></span>';
  }

  function skeletonCards(count) {
    var total = Math.max(1, Number(count) || 3);
    var html = '<div class="skeleton-cards-grid" aria-busy="true" aria-label="Loading">';
    for (var i = 0; i < total; i++) {
      html += '<div class="skeleton-card">' +
        '<span class="skeleton skeleton-text skeleton-text--sm" aria-hidden="true"></span>' +
        '<span class="skeleton skeleton-text skeleton-text--lg" aria-hidden="true"></span>' +
        '<span class="skeleton skeleton-text" style="width:82%" aria-hidden="true"></span>' +
        '</div>';
    }
    return html + '</div>';
  }

  function skeletonRows(count) {
    var total = Math.max(1, Number(count) || 4);
    var html = '<div aria-busy="true" aria-label="Loading">';
    for (var i = 0; i < total; i++) {
      html += '<div class="skeleton-row">' +
        skeletonText('85%') + skeletonText('70%') + skeletonText('60%') + skeletonText('55%') +
        '</div>';
    }
    return html + '</div>';
  }

  function skeletonTableRows(rows, cols) {
    var r = Math.max(1, Number(rows) || 3);
    var c = Math.max(1, Number(cols) || 6);
    var widths = ['78%', '64%', '82%', '56%', '70%', '50%', '68%', '60%'];
    var out = '';
    for (var i = 0; i < r; i++) {
      out += '<tr>';
      for (var j = 0; j < c; j++) {
        out += '<td>' + skeletonText(widths[(i + j) % widths.length]) + '</td>';
      }
      out += '</tr>';
    }
    return out;
  }

  function skeletonSection() {
    return '<section class="card" aria-busy="true" aria-label="Loading">' +
      '<span class="skeleton skeleton-text skeleton-text--lg" style="margin-bottom:16px" aria-hidden="true"></span>' +
      skeletonRows(4) +
      '</section>';
  }

  function initMobileNav(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var sides = scope.querySelectorAll('.side');
    sides.forEach(function (side) {
      if (!side || side.querySelector('.bb-menu-toggle')) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bb-menu-toggle';
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-label', 'Toggle navigation');
      btn.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
        '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>';
      btn.addEventListener('click', function () {
        var open = side.classList.toggle('is-mobile-open');
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      var nav = side.querySelector('.nav');
      if (nav) {
        side.insertBefore(btn, nav);
        nav.querySelectorAll('a').forEach(function (link) {
          link.addEventListener('click', function () {
            side.classList.remove('is-mobile-open');
            btn.setAttribute('aria-expanded', 'false');
          });
        });
      } else {
        side.appendChild(btn);
      }
    });
  }

  function initUserPopover(root) {
    var scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll('.rail-user-wrap').forEach(function (wrap) {
      var btn = wrap.querySelector('.rail-user-btn');
      var pop = wrap.querySelector('.rail-user-popover');
      if (!btn || !pop || btn.dataset.bound === '1') return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = pop.hidden;
        pop.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      pop.addEventListener('click', function (e) { e.stopPropagation(); });
    });
    if (!window.__bbUserPopoverBound) {
      window.__bbUserPopoverBound = true;
      document.addEventListener('click', function () {
        document.querySelectorAll('.rail-user-popover').forEach(function (p) { p.hidden = true; });
        document.querySelectorAll('.rail-user-btn').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
      });
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        document.querySelectorAll('.rail-user-popover').forEach(function (p) { p.hidden = true; });
        document.querySelectorAll('.rail-user-btn').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
      });
    }
  }

  function setUserPopover(user) {
    var u = user || {};
    var name = String(u.name || 'Signed in');
    var email = String(u.email || '—');
    var uid = String(u.id || u.userId || '—');
    var parts = name.trim().split(/\s+/);
    var initials = (parts.length > 1 ? (parts[0][0] + parts[1][0]) : parts[0].slice(0, 2)).toUpperCase() || 'U';
    document.querySelectorAll('.rail-user-btn').forEach(function (b) { b.textContent = initials; });
    document.querySelectorAll('.rail-user-name').forEach(function (el) { el.textContent = name; });
    document.querySelectorAll('.rail-user-email').forEach(function (el) { el.textContent = email; });
    document.querySelectorAll('.rail-user-id').forEach(function (el) { el.textContent = uid; });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initMobileNav(document); initUserPopover(document); });
  } else {
    initMobileNav(document);
    initUserPopover(document);
  }

  ensureBootstrapCss();
  window.BakbakUI = {
    confirm: confirmDialog,
    toast: showToast,
    enhanceSelect: enhanceSelect,
    enhanceAllSelects: enhanceAllSelects,
    upgradeSelect: enhanceSelect,
    createSelect: createSelect,
    initMobileNav: initMobileNav,
    initUserPopover: initUserPopover,
    setUserPopover: setUserPopover,
    skeletonText: skeletonText,
    skeletonCards: skeletonCards,
    skeletonRows: skeletonRows,
    skeletonTableRows: skeletonTableRows,
    skeletonSection: skeletonSection,
  };
})();

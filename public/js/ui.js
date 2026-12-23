/* BakBak.ai UI components: zero-dependency toast notifications & accessible modals.
   Exposes window.BakBakUI = { notify, confirmModal, promptModal }. */
(function (global) {
  'use strict';

  var TOAST_DURATION = 4000;
  var MAX_TOASTS = 5;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var toastContainer = null;
  var toastCounter = 0;
  var modalIdCounter = 0;
  var openModalCount = 0;
  var activeToasts = [];

  var ICON_PATHS = {
    success: 'M20 6L9 17l-5-5',
    error: 'M18 6L6 18M6 6l12 12',
    warning: 'M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z',
    info: 'M12 16v-4M12 8h.01M22 12a10 10 0 11-20 0 10 10 0 0120 0z',
    close: 'M18 6L6 18M6 6l12 12'
  };

  function createIcon(name, size) {
    var s = size || 14;
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(s));
    svg.setAttribute('height', String(s));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', name === 'close' ? '2' : '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    var path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.info);
    svg.appendChild(path);
    return svg;
  }

  function ensureToastContainer() {
    if (toastContainer && document.body && document.body.contains(toastContainer)) {
      return toastContainer;
    }
    var existing = document.querySelector('.bb-toast-container');
    if (existing) {
      toastContainer = existing;
      return toastContainer;
    }
    toastContainer = document.createElement('div');
    toastContainer.className = 'bb-toast-container';
    toastContainer.setAttribute('aria-label', 'Notifications');
    if (document.body) {
      document.body.appendChild(toastContainer);
    } else {
      document.addEventListener('DOMContentLoaded', function () {
        if (!document.body.contains(toastContainer)) {
          document.body.appendChild(toastContainer);
        }
      });
    }
    return toastContainer;
  }

  function showToast(type, message, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var duration = typeof opts.duration === 'number' ? opts.duration : TOAST_DURATION;
    var text = message === null || message === undefined ? '' : String(message);
    var container = ensureToastContainer();
    var id = 'bb-toast-' + (++toastCounter);

    var toast = document.createElement('div');
    toast.id = id;
    toast.className = 'bb-toast bb-toast--' + type;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
    toast.setAttribute('aria-atomic', 'true');

    var iconWrap = document.createElement('span');
    iconWrap.className = 'bb-toast-icon';
    iconWrap.appendChild(createIcon(type, 13));

    var body = document.createElement('div');
    body.className = 'bb-toast-body';
    body.textContent = text;

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bb-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.appendChild(createIcon('close', 14));

    toast.appendChild(iconWrap);
    toast.appendChild(body);
    toast.appendChild(closeBtn);

    var progress = null;
    if (duration > 0) {
      progress = document.createElement('div');
      progress.className = 'bb-toast-progress';
      progress.style.animationDuration = duration + 'ms';
      toast.appendChild(progress);
    }

    var dismissed = false;
    var timerId = null;
    var remaining = duration;
    var startedAt = 0;

    function removeEntry() {
      var idx = activeToasts.indexOf(entry);
      if (idx !== -1) activeToasts.splice(idx, 1);
    }

    function clearTimer() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    }

    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      clearTimer();
      removeEntry();
      toast.classList.remove('is-visible');
      toast.classList.add('is-leaving');
      setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 220);
    }

    function startTimer(ms) {
      if (ms <= 0 || dismissed) return;
      clearTimer();
      remaining = ms;
      startedAt = Date.now();
      timerId = setTimeout(dismiss, ms);
    }

    function pauseTimer() {
      if (timerId === null || dismissed) return;
      var elapsed = Date.now() - startedAt;
      remaining = Math.max(0, remaining - elapsed);
      clearTimer();
    }

    closeBtn.addEventListener('click', dismiss);
    if (duration > 0) {
      toast.addEventListener('mouseenter', pauseTimer);
      toast.addEventListener('mouseleave', function () {
        if (!toast.contains(document.activeElement)) {
          startTimer(remaining);
        }
      });
      toast.addEventListener('focusin', pauseTimer);
      toast.addEventListener('focusout', function () {
        if (!toast.matches(':hover')) {
          startTimer(remaining);
        }
      });
    }

    var entry = { id: id, dismiss: dismiss };
    activeToasts.push(entry);
    while (activeToasts.length > MAX_TOASTS) {
      activeToasts[0].dismiss();
    }

    container.appendChild(toast);
    // Force reflow so slide-in transition runs reliably.
    void toast.offsetWidth;
    toast.classList.add('is-visible');

    if (duration > 0) {
      startTimer(duration);
    }

    return entry;
  }

  var notify = {
    success: function (message, options) { return showToast('success', message, options); },
    error: function (message, options) { return showToast('error', message, options); },
    warning: function (message, options) { return showToast('warning', message, options); },
    info: function (message, options) { return showToast('info', message, options); },
    clear: function () {
      var list = activeToasts.slice();
      for (var i = 0; i < list.length; i++) {
        list[i].dismiss();
      }
    }
  };

  function getFocusableElements(container) {
    var selector = [
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      'a[href]',
      '[tabindex]:not([tabindex="-1"])'
    ].join(',');
    var nodes = container.querySelectorAll(selector);
    var visible = [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].offsetParent !== null) {
        visible.push(nodes[i]);
      }
    }
    return visible;
  }

  function createModalShell(title, closeLabel) {
    var uid = ++modalIdCounter;
    var backdrop = document.createElement('div');
    backdrop.className = 'bb-modal-backdrop';

    var dialog = document.createElement('div');
    dialog.className = 'bb-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    var titleId = 'bb-modal-title-' + uid;
    dialog.setAttribute('aria-labelledby', titleId);

    var head = document.createElement('div');
    head.className = 'bb-modal-head';

    var heading = document.createElement('h2');
    heading.id = titleId;
    heading.className = 'bb-modal-title';
    heading.textContent = title;

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bb-modal-close';
    closeBtn.setAttribute('aria-label', closeLabel || 'Close dialog');
    closeBtn.appendChild(createIcon('close', 16));

    head.appendChild(heading);
    head.appendChild(closeBtn);
    dialog.appendChild(head);
    backdrop.appendChild(dialog);

    return {
      uid: uid,
      backdrop: backdrop,
      dialog: dialog,
      closeBtn: closeBtn
    };
  }

  function mountModal(backdrop, dialog, onCancel, initialFocusEl) {
    var previousActive = document.activeElement;
    var closed = false;

    function lockScroll() {
      openModalCount++;
      if (openModalCount === 1 && document.body) {
        document.body.classList.add('bb-modal-open');
      }
    }

    function unlockScroll() {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0 && document.body) {
        document.body.classList.remove('bb-modal-open');
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }
      if (e.key === 'Tab') {
        var focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !dialog.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialog.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }

    function onBackdropClick(e) {
      if (e.target === backdrop) {
        onCancel();
      }
    }

    document.addEventListener('keydown', onKeyDown, true);
    backdrop.addEventListener('click', onBackdropClick);
    lockScroll();
    document.body.appendChild(backdrop);

    // Force reflow for smooth fade/scale transition.
    void backdrop.offsetWidth;
    backdrop.classList.add('is-visible');

    if (initialFocusEl && typeof initialFocusEl.focus === 'function') {
      initialFocusEl.focus();
    }

    return function unmount() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.removeEventListener('click', onBackdropClick);
      backdrop.classList.remove('is-visible');
      unlockScroll();

      setTimeout(function () {
        if (backdrop.parentNode) {
          backdrop.parentNode.removeChild(backdrop);
        }
        if (previousActive && typeof previousActive.focus === 'function' && document.body.contains(previousActive)) {
          previousActive.focus();
        }
      }, 180);
    };
  }

  function confirmModal(options) {
    var opts = options && typeof options === 'object' ? options : {};
    var title = opts.title || 'Confirm action';
    var message = opts.message || '';
    var confirmText = opts.confirmText || 'Confirm';
    var cancelText = opts.cancelText || 'Cancel';
    var danger = Boolean(opts.danger);

    return new Promise(function (resolve) {
      var settled = false;
      var shell = createModalShell(title, cancelText);

      if (message) {
        var msgId = 'bb-modal-msg-' + shell.uid;
        var msgEl = document.createElement('p');
        msgEl.id = msgId;
        msgEl.className = 'bb-modal-message';
        msgEl.textContent = message;
        shell.dialog.appendChild(msgEl);
        shell.dialog.setAttribute('aria-describedby', msgId);
      }

      var actions = document.createElement('div');
      actions.className = 'bb-modal-actions';

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'bb-btn';
      cancelBtn.textContent = cancelText;

      var confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = danger ? 'bb-btn bb-btn-danger' : 'bb-btn bb-btn-primary';
      confirmBtn.textContent = confirmText;

      actions.appendChild(cancelBtn);
      actions.appendChild(confirmBtn);
      shell.dialog.appendChild(actions);

      var unmount = mountModal(
        shell.backdrop,
        shell.dialog,
        function () { finish(false); },
        danger ? cancelBtn : confirmBtn
      );

      function finish(result) {
        if (settled) return;
        settled = true;
        unmount();
        resolve(result);
      }

      shell.closeBtn.addEventListener('click', function () { finish(false); });
      cancelBtn.addEventListener('click', function () { finish(false); });
      confirmBtn.addEventListener('click', function () { finish(true); });
    });
  }

  function promptModal(options) {
    var opts = options && typeof options === 'object' ? options : {};
    var title = opts.title || 'Enter value';
    var labelText = opts.label || '';
    var placeholder = opts.placeholder || '';
    var defaultValue = opts.defaultValue === null || opts.defaultValue === undefined ? '' : String(opts.defaultValue);
    var confirmText = opts.confirmText || 'Save';
    var cancelText = opts.cancelText || 'Cancel';
    var required = opts.required !== false;
    var requiredMessage = opts.requiredMessage || 'This field is required.';
    var validateFn = typeof opts.validate === 'function' ? opts.validate : null;

    return new Promise(function (resolve) {
      var settled = false;
      var shell = createModalShell(title, cancelText);

      var form = document.createElement('form');
      form.setAttribute('novalidate', '');

      var field = document.createElement('div');
      field.className = 'bb-modal-field';

      var inputId = 'bb-modal-input-' + shell.uid;
      var errorId = 'bb-modal-error-' + shell.uid;

      if (labelText) {
        var label = document.createElement('label');
        label.className = 'bb-modal-label';
        label.setAttribute('for', inputId);
        label.textContent = labelText;
        field.appendChild(label);
      }

      var input = document.createElement('input');
      input.id = inputId;
      input.type = 'text';
      input.className = 'bb-modal-input';
      input.placeholder = placeholder;
      input.value = defaultValue;
      input.setAttribute('aria-describedby', errorId);
      if (!labelText) {
        input.setAttribute('aria-label', title);
      }

      var errorEl = document.createElement('p');
      errorEl.id = errorId;
      errorEl.className = 'bb-modal-error';
      errorEl.setAttribute('role', 'alert');
      errorEl.setAttribute('aria-live', 'polite');

      field.appendChild(input);
      field.appendChild(errorEl);
      form.appendChild(field);

      var actions = document.createElement('div');
      actions.className = 'bb-modal-actions';

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'bb-btn';
      cancelBtn.textContent = cancelText;

      var confirmBtn = document.createElement('button');
      confirmBtn.type = 'submit';
      confirmBtn.className = 'bb-btn bb-btn-primary';
      confirmBtn.textContent = confirmText;

      actions.appendChild(cancelBtn);
      actions.appendChild(confirmBtn);
      form.appendChild(actions);
      shell.dialog.appendChild(form);

      var unmount = mountModal(
        shell.backdrop,
        shell.dialog,
        function () { finish(null); },
        input
      );

      if (defaultValue) {
        input.select();
      }

      function clearError() {
        input.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
        errorEl.textContent = '';
      }

      function showError(msg) {
        input.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        errorEl.textContent = msg;
        input.focus();
      }

      function finish(result) {
        if (settled) return;
        settled = true;
        unmount();
        resolve(result);
      }

      input.addEventListener('input', clearError);
      shell.closeBtn.addEventListener('click', function () { finish(null); });
      cancelBtn.addEventListener('click', function () { finish(null); });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var value = input.value.trim();

        if (required && !value) {
          showError(requiredMessage);
          return;
        }
        if (validateFn) {
          var customError = validateFn(value);
          if (customError) {
            showError(String(customError));
            return;
          }
        }
        finish(value);
      });
    });
  }

  /* ---------- Custom accessible dropdowns ---------- */
  function enhanceSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return;
    if (selectEl.getAttribute('data-bb-enhanced') === '1') {
      // Sync label and options if already enhanced.
      var existingWrap = selectEl.parentNode;
      if (existingWrap && existingWrap.classList && existingWrap.classList.contains('bb-select-wrap')) {
        var existingLabel = existingWrap.querySelector('.bb-select-label');
        var selOpt = selectEl.options[selectEl.selectedIndex];
        if (existingLabel) existingLabel.textContent = selOpt ? selOpt.text : '';
      }
      return;
    }

    selectEl.setAttribute('data-bb-enhanced', '1');
    var wrap = document.createElement('div');
    wrap.className = 'bb-select-wrap';
    if (selectEl.style.width === 'auto') {
      wrap.style.width = 'auto';
    }
    if (selectEl.style.minWidth) {
      wrap.style.minWidth = selectEl.style.minWidth;
    }

    selectEl.parentNode.insertBefore(wrap, selectEl);
    wrap.appendChild(selectEl);
    selectEl.classList.add('bb-select-native');
    selectEl.setAttribute('tabindex', '-1');
    selectEl.setAttribute('aria-hidden', 'true');

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'bb-select-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    var labelSpan = document.createElement('span');
    labelSpan.className = 'bb-select-label';
    trigger.appendChild(labelSpan);

    var chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chev.setAttribute('class', 'bb-select-chevron');
    chev.setAttribute('width', '16');
    chev.setAttribute('height', '16');
    chev.setAttribute('viewBox', '0 0 24 24');
    chev.setAttribute('fill', 'none');
    chev.setAttribute('stroke', 'currentColor');
    chev.setAttribute('stroke-width', '2');
    chev.setAttribute('stroke-linecap', 'round');
    chev.setAttribute('stroke-linejoin', 'round');
    var poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('points', '6 9 12 15 18 9');
    chev.appendChild(poly);
    trigger.appendChild(chev);

    var menu = document.createElement('ul');
    menu.className = 'bb-select-menu';
    menu.setAttribute('role', 'listbox');

    wrap.appendChild(trigger);
    wrap.appendChild(menu);

    function syncLabel() {
      var opt = selectEl.options[selectEl.selectedIndex];
      labelSpan.textContent = opt ? opt.text : '';
    }

    function buildOptions() {
      menu.innerHTML = '';
      for (var i = 0; i < selectEl.options.length; i++) {
        (function (idx) {
          var opt = selectEl.options[idx];
          var li = document.createElement('li');
          li.className = 'bb-select-option';
          li.setAttribute('role', 'option');
          li.setAttribute('data-index', String(idx));
          li.textContent = opt.text;
          if (idx === selectEl.selectedIndex) {
            li.classList.add('is-selected');
            li.setAttribute('aria-selected', 'true');
          } else {
            li.setAttribute('aria-selected', 'false');
          }
          if (opt.disabled) {
            li.classList.add('is-disabled');
          }
          li.addEventListener('click', function () {
            if (opt.disabled) return;
            selectEl.selectedIndex = idx;
            selectEl.value = opt.value;
            syncLabel();
            buildOptions();
            closeMenu();
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
            trigger.focus();
          });
          menu.appendChild(li);
        })(i);
      }
    }

    function openMenu() {
      buildOptions();
      document.querySelectorAll('.bb-select-wrap.is-open').forEach(function (other) {
        if (other !== wrap) {
          other.classList.remove('is-open');
          var t = other.querySelector('.bb-select-trigger');
          if (t) t.setAttribute('aria-expanded', 'false');
        }
      });
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
    }

    function closeMenu() {
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
    }

    trigger.addEventListener('click', function () {
      if (wrap.classList.contains('is-open')) closeMenu();
      else openMenu();
    });

    trigger.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeMenu();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!wrap.classList.contains('is-open')) {
          openMenu();
          return;
        }
        var nextIdx = selectEl.selectedIndex + (e.key === 'ArrowDown' ? 1 : -1);
        if (nextIdx >= 0 && nextIdx < selectEl.options.length && !selectEl.options[nextIdx].disabled) {
          selectEl.selectedIndex = nextIdx;
          selectEl.value = selectEl.options[nextIdx].value;
          syncLabel();
          buildOptions();
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if ((e.key === 'Enter' || e.key === ' ') && !wrap.classList.contains('is-open')) {
        e.preventDefault();
        openMenu();
      }
    });

    document.addEventListener('click', function (e) {
      if (!wrap.contains(e.target)) closeMenu();
    });

    selectEl.addEventListener('change', function () {
      syncLabel();
    });

    syncLabel();
  }

  function enhanceSelects(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var selects = scope.querySelectorAll('select');
    for (var i = 0; i < selects.length; i++) {
      enhanceSelect(selects[i]);
    }
  }

  global.BakBakUI = {
    notify: notify,
    confirmModal: confirmModal,
    promptModal: promptModal,
    enhanceSelects: enhanceSelects
  };
})(window);

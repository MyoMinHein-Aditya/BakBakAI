/* BakBak.ai — 5 Assigned Event Templates: Selection, Dynamic Form, Validation & Preview UI */
(function (global) {
  'use strict';

  var EVENT_TEMPLATES = [
    {
      id: 'birthday_party',
      name: 'Birthday Party',
      description: 'Invite guests to a birthday celebration.',
      icon: 'cake',
      specificFields: [
        { key: 'birthdayPersonName', label: "Birthday Person's Name", type: 'text', required: true, placeholder: 'e.g. Aarav Sharma' },
        { key: 'ageTurning', label: 'Age Turning', type: 'number', required: true, placeholder: 'e.g. 25', min: 1, max: 150 },
        { key: 'birthdayDate', label: 'Birthday Date', type: 'date', required: true, placeholder: '' },
        { key: 'theme', label: 'Theme', type: 'text', required: false, placeholder: 'e.g. Garden Party / Retro' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Smart Casual' },
        { key: 'specialInstructions', label: 'Special Instructions', type: 'textarea', required: false, placeholder: 'e.g. Surprise entry at 7:00 PM sharp', fullWidth: true }
      ]
    },
    {
      id: 'wedding_ceremony',
      name: 'Wedding Ceremony',
      description: 'Manage wedding invitations and guest responses.',
      icon: 'rings',
      specificFields: [
        { key: 'brideName', label: "Bride's Name", type: 'text', required: true, placeholder: 'e.g. Priya Deshmukh' },
        { key: 'groomName', label: "Groom's Name", type: 'text', required: true, placeholder: 'e.g. Rohan Kulkarni' },
        { key: 'familyHostNames', label: 'Family / Host Names', type: 'text', required: true, placeholder: 'e.g. Deshmukh & Kulkarni Families' },
        { key: 'weddingDate', label: 'Wedding Date', type: 'date', required: true, placeholder: '' },
        { key: 'ceremonyTime', label: 'Ceremony Time', type: 'time', required: true, placeholder: '' },
        { key: 'receptionDate', label: 'Reception Date', type: 'date', required: false, placeholder: '' },
        { key: 'receptionVenue', label: 'Reception Venue', type: 'text', required: false, placeholder: 'e.g. Grand Ballroom, Taj Palace' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Traditional Festive' },
        { key: 'additionalFunctions', label: 'Additional Functions', type: 'textarea', required: false, placeholder: 'e.g. Haldi & Mehendi on previous evening', fullWidth: true }
      ]
    },
    {
      id: 'engagement_ceremony',
      name: 'Engagement Ceremony',
      description: 'Invite guests to celebrate an engagement.',
      icon: 'sparkle',
      specificFields: [
        { key: 'brideToBeName', label: 'Bride-to-be Name', type: 'text', required: true, placeholder: 'e.g. Ananya Verma' },
        { key: 'groomToBeName', label: 'Groom-to-be Name', type: 'text', required: true, placeholder: 'e.g. Kabir Malhotra' },
        { key: 'familyHostNames', label: 'Family / Host Names', type: 'text', required: true, placeholder: 'e.g. Verma & Malhotra Families' },
        { key: 'engagementDate', label: 'Engagement Date', type: 'date', required: true, placeholder: '' },
        { key: 'ceremonyTime', label: 'Ceremony Time', type: 'time', required: true, placeholder: '' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Indo-Western / Cocktail' },
        { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', required: false, placeholder: 'e.g. Ring ceremony begins at 7:30 PM', fullWidth: true }
      ]
    },
    {
      id: 'wedding_anniversary',
      name: 'Wedding Anniversary',
      description: 'Celebrate a special anniversary with guests.',
      icon: 'heart',
      specificFields: [
        { key: 'coupleNames', label: "Couple's Names", type: 'text', required: true, placeholder: 'e.g. Rajesh & Sunita Kapoor' },
        { key: 'anniversaryNumber', label: 'Anniversary Number', type: 'number', required: true, placeholder: 'e.g. 25', min: 1, max: 100 },
        { key: 'anniversaryDate', label: 'Anniversary Date', type: 'date', required: true, placeholder: '' },
        { key: 'celebrationType', label: 'Celebration Type', type: 'text', required: false, placeholder: 'e.g. Silver Jubilee Dinner' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Silver & White' },
        { key: 'specialMessage', label: 'Special Message', type: 'textarea', required: false, placeholder: 'e.g. Your blessings mean everything to us.', fullWidth: true }
      ]
    },
    {
      id: 'baby_shower',
      name: 'Baby Shower (Godh Bharai)',
      description: 'Invite family and friends to a baby shower.',
      icon: 'baby',
      specificFields: [
        { key: 'parentsToBeNames', label: 'Parent-to-be Name(s)', type: 'text', required: true, placeholder: 'e.g. Neha & Vikram Joshi' },
        { key: 'babyShowerDate', label: 'Baby Shower Date', type: 'date', required: true, placeholder: '' },
        { key: 'ceremonyTime', label: 'Ceremony Time', type: 'time', required: true, placeholder: '' },
        { key: 'theme', label: 'Theme', type: 'text', required: false, placeholder: 'e.g. Pastel Florals' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Yellow or Mint Traditional' },
        { key: 'giftPreferences', label: 'Gift Preferences', type: 'textarea', required: false, placeholder: 'e.g. Blessings only, no boxed gifts please', fullWidth: true },
        { key: 'specialInstructions', label: 'Special Instructions', type: 'textarea', required: false, placeholder: 'e.g. Godh Bharai rituals begin at 4:30 PM', fullWidth: true }
      ]
    }
  ];

  var ICONS = {
    cake: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/></svg>',
    rings: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="14" r="5"/><circle cx="15" cy="14" r="5"/><path d="M12 6l-2-3h4l-2 3z"/></svg>',
    sparkle: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3z"/><path d="M5 17l.9 2.1L8 20l-2.1.9L5 23l-.9-2.1L2 20l2.1-.9L5 17z"/><path d="M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14z"/></svg>',
    heart: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>',
    baby: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a4 4 0 0 0-4 4v2h8V6a4 4 0 0 0-4-4z"/><rect x="5" y="8" width="14" height="10" rx="4"/><path d="M9 18v3"/><path d="M15 18v3"/></svg>'
  };

  function esc(val) {
    return String(val == null ? '' : val).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getTemplate(eventType) {
    for (var i = 0; i < EVENT_TEMPLATES.length; i++) {
      if (EVENT_TEMPLATES[i].id === eventType) return EVENT_TEMPLATES[i];
    }
    return null;
  }

  function toDateInputValue(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  function toTimeInputValue(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var hrs = String(d.getHours()).padStart(2, '0');
    var mins = String(d.getMinutes()).padStart(2, '0');
    return hrs + ':' + mins;
  }

  function buildIsoDateTime(dateStr, timeStr) {
    if (!dateStr) return null;
    var t = timeStr && timeStr.trim() ? timeStr.trim() : '18:00';
    var d = new Date(dateStr + 'T' + t + ':00');
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
  }

  function mountEventWizard(container, options) {
    var opts = options || {};
    var apiRequest = opts.apiRequest;
    var existingEvent = opts.existingEvent || null;
    var onSaved = opts.onSaved || function () {};
    var onCancel = opts.onCancel || function () {};

    var isEditMode = !!(existingEvent && existingEvent.id);
    var initialType = existingEvent && getTemplate(existingEvent.eventType) ? existingEvent.eventType : null;

    var state = {
      step: initialType ? 'form' : 'select',
      eventType: initialType,
      common: {
        title: (existingEvent && existingEvent.title) || '',
        hostName: (existingEvent && existingEvent.hostName) || '',
        venue: (existingEvent && existingEvent.venue) || '',
        venueAddress: (existingEvent && existingEvent.venueAddress) || '',
        eventDate: existingEvent && existingEvent.startsAt ? toDateInputValue(existingEvent.startsAt) : '',
        startTime: existingEvent && existingEvent.startsAt ? toTimeInputValue(existingEvent.startsAt) : '18:30',
        endTime: existingEvent && existingEvent.endsAt ? toTimeInputValue(existingEvent.endsAt) : '',
        contactNumber: (existingEvent && existingEvent.contactNumber) || '',
        description: (existingEvent && existingEvent.description) || '',
        eventImageUrl: (existingEvent && existingEvent.eventImageUrl) || ''
      },
      specific: Object.assign({}, (existingEvent && existingEvent.eventSpecificData) || {}),
      previewData: null,
      activeChannelTab: 'voice',
      errors: {}
    };

    function renderSelectStep() {
      var cardsHtml = EVENT_TEMPLATES.map(function (tpl) {
        var selectedCls = state.eventType === tpl.id ? ' is-selected' : '';
        return (
          '<article class="tpl-card' + selectedCls + '" data-tpl-card="' + esc(tpl.id) + '">' +
            '<div>' +
              '<div class="tpl-card-head">' +
                '<div class="tpl-icon" aria-hidden="true">' + (ICONS[tpl.icon] || '') + '</div>' +
                '<div>' +
                  '<h3 class="tpl-name">' + esc(tpl.name) + '</h3>' +
                  '<p class="tpl-desc">' + esc(tpl.description) + '</p>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-primary tpl-select-btn" data-select-tpl="' + esc(tpl.id) + '">Select Event</button>' +
          '</article>'
        );
      }).join('');

      container.innerHTML =
        '<section class="card" aria-labelledby="tpl-select-heading">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
            '<div>' +
              '<h2 id="tpl-select-heading" class="sub">Choose an Event Template</h2>' +
              '<p class="hint">Select one of your five event templates to configure event details, dynamic voice prompts, and WhatsApp invitations.</p>' +
            '</div>' +
            '<button type="button" class="btn btn-small" id="tpl-cancel-btn">Back to events</button>' +
          '</div>' +
          '<div class="tpl-grid" role="list">' + cardsHtml + '</div>' +
        '</section>';

      var cancelBtn = container.querySelector('#tpl-cancel-btn');
      if (cancelBtn) cancelBtn.addEventListener('click', onCancel);

      var selectBtns = container.querySelectorAll('[data-select-tpl]');
      for (var i = 0; i < selectBtns.length; i++) {
        selectBtns[i].addEventListener('click', function (e) {
          var chosen = e.currentTarget.getAttribute('data-select-tpl');
          if (state.eventType !== chosen) {
            state.eventType = chosen;
            state.specific = {};
            state.errors = {};
          }
          state.step = 'form';
          render();
        });
      }
    }

    function collectFormValues() {
      var tpl = getTemplate(state.eventType);
      if (!tpl) return;

      function val(id) {
        var el = container.querySelector('#' + id);
        return el ? el.value.trim() : '';
      }

      state.common = {
        title: val('evf-title'),
        hostName: val('evf-hostName'),
        venue: val('evf-venue'),
        venueAddress: val('evf-venueAddress'),
        eventDate: val('evf-eventDate'),
        startTime: val('evf-startTime'),
        endTime: val('evf-endTime'),
        contactNumber: val('evf-contactNumber'),
        description: val('evf-description'),
        eventImageUrl: val('evf-eventImageUrl')
      };

      var nextSpec = {};
      for (var i = 0; i < tpl.specificFields.length; i++) {
        var f = tpl.specificFields[i];
        var raw = val('evf-spec-' + f.key);
        if (raw !== '') {
          nextSpec[f.key] = f.type === 'number' ? Number(raw) : raw;
        }
      }
      state.specific = nextSpec;
    }

    function validateClientForm() {
      var tpl = getTemplate(state.eventType);
      var errs = {};
      if (!state.common.title) errs.title = 'Event Name is required.';
      if (!state.common.hostName) errs.hostName = 'Host Name is required.';
      if (!state.common.venue) errs.venue = 'Venue Name is required.';
      if (!state.common.venueAddress) errs.venueAddress = 'Complete Venue Address is required.';
      if (!state.common.eventDate) errs.eventDate = 'Event Date is required.';
      if (!state.common.startTime) errs.startTime = 'Start Time is required.';
      if (!state.common.contactNumber) {
        errs.contactNumber = 'Contact Number is required.';
      } else if (!/^[+\d\s\-()]{7,25}$/.test(state.common.contactNumber)) {
        errs.contactNumber = 'Enter a valid Contact Number (7-25 digits/characters).';
      }
      if (state.common.endTime && state.common.startTime && state.common.endTime < state.common.startTime) {
        errs.endTime = 'End Time must be after Start Time.';
      }
      if (state.common.eventImageUrl && !/^(https?:\/\/|\/)/.test(state.common.eventImageUrl)) {
        errs.eventImageUrl = 'Event Image URL must start with http://, https://, or /.';
      }

      if (tpl) {
        for (var i = 0; i < tpl.specificFields.length; i++) {
          var f = tpl.specificFields[i];
          var v = state.specific[f.key];
          if (f.required && (v === undefined || v === null || String(v).trim() === '')) {
            errs[f.key] = f.label + ' is required.';
          } else if (v !== undefined && v !== null && f.type === 'number') {
            var num = Number(v);
            if (!isFinite(num) || Math.floor(num) !== num) {
              errs[f.key] = f.label + ' must be a whole number.';
            } else if (f.min !== undefined && num < f.min) {
              errs[f.key] = f.label + ' must be at least ' + f.min + '.';
            } else if (f.max !== undefined && num > f.max) {
              errs[f.key] = f.label + ' must be ' + f.max + ' or less.';
            }
          }
        }
      }

      state.errors = errs;
      return Object.keys(errs).length === 0;
    }

    function fieldErrorHtml(key) {
      return state.errors[key]
        ? '<span class="field-error" role="alert">' + esc(state.errors[key]) + '</span>'
        : '<span class="field-error"></span>';
    }

    function renderFormStep() {
      var tpl = getTemplate(state.eventType);
      if (!tpl) {
        state.step = 'select';
        renderSelectStep();
        return;
      }

      var specHtml = tpl.specificFields.map(function (f) {
        var val = state.specific[f.key] !== undefined && state.specific[f.key] !== null ? String(state.specific[f.key]) : '';
        var invalidCls = state.errors[f.key] ? ' is-invalid' : '';
        var mark = f.required ? '<span class="req-mark" aria-hidden="true">*</span>' : '<span class="opt-mark">(optional)</span>';
        var fullCls = f.fullWidth ? ' ev-field-full' : '';
        var control = f.type === 'textarea'
          ? '<textarea id="evf-spec-' + esc(f.key) + '" class="textarea' + invalidCls + '" style="min-height:92px" placeholder="' + esc(f.placeholder || '') + '">' + esc(val) + '</textarea>'
          : '<input id="evf-spec-' + esc(f.key) + '" class="input' + invalidCls + '" type="' + esc(f.type) + '"' +
            (f.min !== undefined ? ' min="' + f.min + '"' : '') +
            (f.max !== undefined ? ' max="' + f.max + '"' : '') +
            ' value="' + esc(val) + '" placeholder="' + esc(f.placeholder || '') + '">';

        return (
          '<div class="field' + fullCls + '">' +
            '<label class="label" for="evf-spec-' + esc(f.key) + '">' + esc(f.label) + mark + '</label>' +
            control +
            fieldErrorHtml(f.key) +
          '</div>'
        );
      }).join('');

      container.innerHTML =
        '<section class="card" aria-labelledby="evf-heading">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
            '<div>' +
              '<span class="ev-type-pill">' + esc(tpl.name) + '</span>' +
              '<h2 id="evf-heading" class="sub" style="margin-top:8px">' + (isEditMode ? 'Edit Event Details' : 'Event Details') + '</h2>' +
              '<p class="hint">Fields marked with <span class="req-mark">*</span> are required.</p>' +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              (!isEditMode ? '<button type="button" class="btn btn-small" id="evf-change-type">Change event type</button>' : '') +
              '<button type="button" class="btn btn-small" id="evf-cancel">Cancel</button>' +
            '</div>' +
          '</div>' +

          '<form id="evf-form" novalidate>' +
            '<h3 class="ev-form-section-title">Common Event Details</h3>' +
            '<div class="ev-form-grid">' +
              '<div class="field">' +
                '<label class="label" for="evf-title">Event Name<span class="req-mark">*</span></label>' +
                '<input id="evf-title" class="input' + (state.errors.title ? ' is-invalid' : '') + '" type="text" value="' + esc(state.common.title) + '" placeholder="e.g. Aarav\'s 25th Birthday">' +
                fieldErrorHtml('title') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-hostName">Host Name<span class="req-mark">*</span></label>' +
                '<input id="evf-hostName" class="input' + (state.errors.hostName ? ' is-invalid' : '') + '" type="text" value="' + esc(state.common.hostName) + '" placeholder="e.g. Sharma Family">' +
                fieldErrorHtml('hostName') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-venue">Venue Name<span class="req-mark">*</span></label>' +
                '<input id="evf-venue" class="input' + (state.errors.venue ? ' is-invalid' : '') + '" type="text" value="' + esc(state.common.venue) + '" placeholder="e.g. The Grand Orchid">' +
                fieldErrorHtml('venue') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-contactNumber">Contact Number<span class="req-mark">*</span></label>' +
                '<input id="evf-contactNumber" class="input' + (state.errors.contactNumber ? ' is-invalid' : '') + '" type="tel" value="' + esc(state.common.contactNumber) + '" placeholder="e.g. +91 9876543210">' +
                fieldErrorHtml('contactNumber') +
              '</div>' +
              '<div class="field ev-field-full">' +
                '<label class="label" for="evf-venueAddress">Complete Venue Address<span class="req-mark">*</span></label>' +
                '<input id="evf-venueAddress" class="input' + (state.errors.venueAddress ? ' is-invalid' : '') + '" type="text" value="' + esc(state.common.venueAddress) + '" placeholder="Street, Area, City, PIN">' +
                fieldErrorHtml('venueAddress') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-eventDate">Event Date<span class="req-mark">*</span></label>' +
                '<input id="evf-eventDate" class="input' + (state.errors.eventDate ? ' is-invalid' : '') + '" type="date" value="' + esc(state.common.eventDate) + '">' +
                fieldErrorHtml('eventDate') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-startTime">Start Time<span class="req-mark">*</span></label>' +
                '<input id="evf-startTime" class="input' + (state.errors.startTime ? ' is-invalid' : '') + '" type="time" value="' + esc(state.common.startTime) + '">' +
                fieldErrorHtml('startTime') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-endTime">End Time<span class="opt-mark">(optional)</span></label>' +
                '<input id="evf-endTime" class="input' + (state.errors.endTime ? ' is-invalid' : '') + '" type="time" value="' + esc(state.common.endTime) + '">' +
                fieldErrorHtml('endTime') +
              '</div>' +
              '<div class="field">' +
                '<label class="label" for="evf-eventImageUrl">Event Image URL<span class="opt-mark">(optional)</span></label>' +
                '<input id="evf-eventImageUrl" class="input' + (state.errors.eventImageUrl ? ' is-invalid' : '') + '" type="url" value="' + esc(state.common.eventImageUrl) + '" placeholder="https://...">' +
                fieldErrorHtml('eventImageUrl') +
              '</div>' +
              '<div class="field ev-field-full">' +
                '<label class="label" for="evf-description">Event Description<span class="opt-mark">(optional)</span></label>' +
                '<textarea id="evf-description" class="textarea" style="min-height:90px" placeholder="Share any overview or welcome note for guests...">' + esc(state.common.description) + '</textarea>' +
              '</div>' +
            '</div>' +

            '<h3 class="ev-form-section-title">' + esc(tpl.name) + ' Details</h3>' +
            '<div class="ev-form-grid">' + specHtml + '</div>' +

            '<p class="error" id="evf-global-error" role="alert"></p>' +
            '<footer class="foot" style="margin-top:20px">' +
              '<div class="foot-text">Next: preview invitation &amp; save to database</div>' +
              '<div class="actions">' +
                '<button type="submit" class="btn btn-primary" id="evf-preview-btn">Preview Event</button>' +
              '</div>' +
            '</footer>' +
          '</form>' +
        '</section>';

      var changeTypeBtn = container.querySelector('#evf-change-type');
      if (changeTypeBtn) {
        changeTypeBtn.addEventListener('click', function () {
          collectFormValues();
          state.step = 'select';
          render();
        });
      }

      var cancelBtn = container.querySelector('#evf-cancel');
      if (cancelBtn) cancelBtn.addEventListener('click', onCancel);

      var form = container.querySelector('#evf-form');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        collectFormValues();
        if (!validateClientForm()) {
          renderFormStep();
          var firstInvalid = container.querySelector('.is-invalid');
          if (firstInvalid) firstInvalid.focus();
          return;
        }

        var previewBtn = container.querySelector('#evf-preview-btn');
        var globalErr = container.querySelector('#evf-global-error');
        if (previewBtn) {
          previewBtn.disabled = true;
          previewBtn.textContent = 'Generating preview…';
        }
        if (globalErr) globalErr.textContent = '';

        apiRequest('/event-templates/preview', {
          method: 'POST',
          body: JSON.stringify({
            eventType: state.eventType,
            eventName: state.common.title,
            hostName: state.common.hostName,
            venueName: state.common.venue,
            venueAddress: state.common.venueAddress,
            eventDate: state.common.eventDate,
            startTime: state.common.startTime,
            endTime: state.common.endTime || null,
            description: state.common.description || null,
            contactNumber: state.common.contactNumber,
            eventImageUrl: state.common.eventImageUrl || null,
            eventSpecificData: state.specific
          })
        })
          .then(function (res) {
            state.previewData = res.data;
            state.step = 'preview';
            render();
          })
          .catch(function (err) {
            if (previewBtn) {
              previewBtn.disabled = false;
              previewBtn.textContent = 'Preview Event';
            }
            if (err && err.details && err.details.fieldErrors) {
              var mapped = {};
              var fe = err.details.fieldErrors;
              for (var k in fe) {
                if (Object.prototype.hasOwnProperty.call(fe, k) && Array.isArray(fe[k]) && fe[k][0]) {
                  mapped[k] = fe[k][0];
                }
              }
              state.errors = mapped;
              renderFormStep();
            }
            var errEl = container.querySelector('#evf-global-error');
            if (errEl) errEl.textContent = (err && err.message) || 'Validation failed.';
          });
      });
    }

    function renderPreviewStep() {
      var tpl = getTemplate(state.eventType);
      var preview = state.previewData;
      if (!tpl || !preview) {
        state.step = 'form';
        renderFormStep();
        return;
      }

      var specItemsHtml = tpl.specificFields
        .filter(function (f) {
          var v = state.specific[f.key];
          return v !== undefined && v !== null && String(v).trim() !== '';
        })
        .map(function (f) {
          return (
            '<div class="ev-preview-item">' +
              '<span class="ev-preview-label">' + esc(f.label) + '</span>' +
              '<span class="ev-preview-value">' + esc(String(state.specific[f.key])) + '</span>' +
            '</div>'
          );
        })
        .join('');

      var activeContent = '';
      if (state.activeChannelTab === 'voice') {
        activeContent = preview.invitation.voiceInvitation;
      } else if (state.activeChannelTab === 'whatsapp') {
        activeContent = preview.invitation.whatsappInvitation;
      } else {
        activeContent = preview.promptPreview.finalPrompt;
      }

      var imgHtml = state.common.eventImageUrl
        ? '<img class="ev-preview-img" src="' + esc(state.common.eventImageUrl) + '" alt="Event image preview">'
        : '';

      container.innerHTML =
        '<section class="card" aria-labelledby="evp-heading">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
            '<div>' +
              '<span class="ev-type-pill">' + esc(tpl.name) + '</span>' +
              '<h2 id="evp-heading" class="sub" style="margin-top:8px">' + esc(state.common.title) + '</h2>' +
              '<p class="hint">Review all details and invitation previews before saving. No calls or WhatsApp messages will be sent automatically.</p>' +
            '</div>' +
            '<button type="button" class="btn btn-small" id="evp-edit-top">Edit Details</button>' +
          '</div>' +
          imgHtml +
          '<div class="ev-preview-grid">' +
            '<div class="ev-preview-item"><span class="ev-preview-label">Host Name</span><span class="ev-preview-value">' + esc(state.common.hostName) + '</span></div>' +
            '<div class="ev-preview-item"><span class="ev-preview-label">Contact Number</span><span class="ev-preview-value">' + esc(state.common.contactNumber) + '</span></div>' +
            '<div class="ev-preview-item"><span class="ev-preview-label">Date &amp; Time</span><span class="ev-preview-value">' + esc(state.common.eventDate + ' · ' + state.common.startTime + (state.common.endTime ? ' – ' + state.common.endTime : '')) + '</span></div>' +
            '<div class="ev-preview-item"><span class="ev-preview-label">Venue</span><span class="ev-preview-value">' + esc(state.common.venue + ', ' + state.common.venueAddress) + '</span></div>' +
            (state.common.description ? '<div class="ev-preview-item ev-field-full"><span class="ev-preview-label">Description</span><span class="ev-preview-value">' + esc(state.common.description) + '</span></div>' : '') +
          '</div>' +

          '<h3 class="ev-form-section-title">' + esc(tpl.name) + ' Details</h3>' +
          '<div class="ev-preview-grid">' + specItemsHtml + '</div>' +

          '<h3 class="ev-form-section-title">Invitation Preview</h3>' +
          '<div class="ev-channel-tabs" role="tablist" aria-label="Invitation channel previews">' +
            '<button type="button" class="ev-channel-tab' + (state.activeChannelTab === 'voice' ? ' is-active' : '') + '" data-ch-tab="voice">Voice Invitation</button>' +
            '<button type="button" class="ev-channel-tab' + (state.activeChannelTab === 'whatsapp' ? ' is-active' : '') + '" data-ch-tab="whatsapp">WhatsApp Message</button>' +
            '<button type="button" class="ev-channel-tab' + (state.activeChannelTab === 'prompt' ? ' is-active' : '') + '" data-ch-tab="prompt">3-Layer Voice Agent Prompt</button>' +
          '</div>' +
          '<div class="ev-channel-box" id="evp-channel-box">' + esc(activeContent) + '</div>' +

          '<p class="error" id="evp-error" role="alert"></p>' +
          '<footer class="foot" style="margin-top:20px">' +
            '<div class="foot-text">Saving creates/updates the event in PostgreSQL only.</div>' +
            '<div class="actions">' +
              '<button type="button" class="btn" id="evp-edit">Edit Details</button>' +
              '<button type="button" class="btn btn-primary" id="evp-save">Save Event</button>' +
            '</div>' +
          '</footer>' +
        '</section>';

      function goBackToEdit() {
        state.step = 'form';
        render();
      }
      container.querySelector('#evp-edit').addEventListener('click', goBackToEdit);
      container.querySelector('#evp-edit-top').addEventListener('click', goBackToEdit);

      var tabs = container.querySelectorAll('[data-ch-tab]');
      for (var i = 0; i < tabs.length; i++) {
        tabs[i].addEventListener('click', function (e) {
          state.activeChannelTab = e.currentTarget.getAttribute('data-ch-tab');
          renderPreviewStep();
        });
      }

      container.querySelector('#evp-save').addEventListener('click', function () {
        var saveBtn = container.querySelector('#evp-save');
        var errEl = container.querySelector('#evp-error');
        if (errEl) errEl.textContent = '';
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving event…';

        var startsAtIso = buildIsoDateTime(state.common.eventDate, state.common.startTime);
        var endsAtIso = state.common.endTime
          ? buildIsoDateTime(state.common.eventDate, state.common.endTime)
          : null;

        var payload = {
          title: state.common.title,
          eventType: state.eventType,
          hostName: state.common.hostName,
          venue: state.common.venue,
          venueAddress: state.common.venueAddress,
          contactNumber: state.common.contactNumber,
          eventImageUrl: state.common.eventImageUrl || null,
          description: state.common.description || null,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          timezone: 'Asia/Kolkata',
          scriptTemplate: preview.invitation.editableVoiceScript,
          whatsappTemplate: preview.invitation.whatsappInvitation,
          eventSpecificData: preview.validatedSpecificData
        };

        var method = isEditMode ? 'PATCH' : 'POST';
        var path = isEditMode ? '/events/' + encodeURIComponent(existingEvent.id) : '/events';

        apiRequest(path, {
          method: method,
          body: JSON.stringify(payload)
        })
          .then(function (res) {
            if (global.BakBakUI && global.BakBakUI.notify) {
              global.BakBakUI.notify.success(isEditMode ? 'Event updated.' : 'Event saved to database.');
            }
            onSaved(res.data);
          })
          .catch(function (err) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Event';
            if (errEl) errEl.textContent = (err && err.message) || 'Could not save event.';
          });
      });
    }

    function render() {
      if (state.step === 'select') renderSelectStep();
      else if (state.step === 'form') renderFormStep();
      else renderPreviewStep();
    }

    render();
  }

  global.BakBakEventTemplates = {
    EVENT_TEMPLATES: EVENT_TEMPLATES,
    getTemplate: getTemplate,
    mountEventWizard: mountEventWizard
  };
})(window);

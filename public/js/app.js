/**
 * BakBak.ai frontend.
 *
 * Plain ES2017 classes, no framework and no build step.
 * Talks to the backend in /api/v1 (see frontend/README.md).
 *
 * Structure:
 *   EventStateStore     saved progress in localStorage
 *   WorkflowProgress    which of the five steps are done
 *   PageShell           sidebar and five-step bar
 *   ApiError            an error envelope or HTTP failure from the backend
 *   BakbakApiClient     calls /api/v1 and unwraps the { ok, data, meta } envelope
 *   WorkflowPage        base class: sign-in check, loading, rendering, messages
 *   EventOverviewPage   event.html: create an event, then show its summary
 *   GuestImportPage     guests.html: CSV import into the event
 *   VoicePickerPage     voice.html: language and Sarvam voice profiles
 *   InvitationPage      invitation.html: script template and schedule
 *   TestCallPage        test-call.html: listening checks
 *   LaunchPage          launch.html: create a campaign and start it
 *   BakbakFrontendApp   maps each page to its class and starts it
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'bakbak.state.v1';
  const DEFAULT_API_BASE_URL = '/api/v1';
  const DEFAULT_TIMEZONE = 'Asia/Kolkata';
  const DEFAULT_LANGUAGE_CODE = 'hi-IN';
  const VOICE_PROFILE_PROVIDER = 'sarvam';
  const VOICE_LIST_LIMIT = 100;

  const SARVAM_SPEAKER_NAMES = [
    'shubh', 'aayan', 'kabir', 'rahul',
    'kavya', 'simran', 'ishita', 'ritu'
  ];

  const SARVAM_SPEAKER_CATALOG = [
    { voiceId: 'shubh_enhi_ads', displayName: 'Shubh', gender: 'male', style: 'Ads' },
    { voiceId: 'aayan_hi_conversational', displayName: 'Aayan', gender: 'male', style: 'Conversational' },
    { voiceId: 'kabir_hi_conversational', displayName: 'Kabir', gender: 'male', style: 'Conversational' },
    { voiceId: 'rahul_hi_conversational', displayName: 'Rahul', gender: 'male', style: 'Conversational' },
    { voiceId: 'kavya_hi_conversational', displayName: 'Kavya', gender: 'female', style: 'Conversational' },
    { voiceId: 'simran_enhi_customer', displayName: 'Simran', gender: 'female', style: 'Customer' },
    { voiceId: 'ishita_enhi_companion', displayName: 'Ishita', gender: 'female', style: 'Companion' },
    { voiceId: 'ritu_hi_customer', displayName: 'Ritu', gender: 'female', style: 'Customer' }
  ];

  const LANGUAGE_OPTIONS = [
    { code: 'hi-IN', label: 'Hindi' },
    { code: 'en-IN', label: 'English' },
    { code: 'mr-IN', label: 'Marathi' }
  ];

  const RETRY_OPTIONS = [1, 2, 3];
  const RSVP_STATUSES = ['PENDING', 'CONFIRMED', 'DECLINED', 'MAYBE', 'CALLBACK_REQUESTED', 'UNCLEAR'];

  const WORKFLOW_STEPS = [
    { key: 'guests', label: 'Guests', href: '/guests' },
    { key: 'voice', label: 'Voice', href: '/voice' },
    { key: 'invitation', label: 'Invitation', href: '/invitation' },
    { key: 'test', label: 'Test call', href: '/test-call' },
    { key: 'launch', label: 'Launch', href: '/launch' }
  ];

  /* Placeholders the script can use. The backend fills them in before a call. */
  const SCRIPT_TOKEN_NAMES = ['name', 'host', 'event', 'date', 'time', 'venue'];

  const DEFAULT_INVITATION_SCRIPT =
    'नमस्ते {{name}} जी! मैं {{host}} की ओर से बोल रहा हूँ। ' +
    'हम {{event}} में आपको आमंत्रित करना चाहते हैं। ' +
    'यह {{date}} को {{time}} बजे होगा। क्या आप आ पाएँगे?';


  /**
   * Ready-made agents. The host only adds guests, date and time, and venue; the script,
   * language and voice come from here. Scripts use the same placeholders as any other.
   */
  const EVENT_TEMPLATES = [
    {
      id: 'kitty-party',
      title: 'Kitty Party',
      blurb: 'A friendly invite for your kitty group: games, food and good company.',
      voice: 'shubh_enhi_ads',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} ने आपको अपनी किटी पार्टी में आमंत्रित किया है। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगी। खूब बातें, खेल और लज़ीज़ खाना होगा। ' +
        'क्या आप आ पाएँगी? और कितने लोग आएँगे?'
    },
    {
      id: 'griha-pravesh',
      title: 'Housewarming (Griha Pravesh)',
      blurb: 'Invites family and friends to the puja and meal at your new home.',
      voice: 'shubh_enhi_ads',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} के नए घर का गृह प्रवेश है, और वे चाहते हैं कि आप परिवार सहित पूजा और भोजन में शामिल हों। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} पर होगा। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'family-get-together',
      title: 'Family Get-together',
      blurb: 'Brings relatives together for a warm family meet-up.',
      voice: 'shubh_enhi_ads',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} ने पूरे परिवार का एक गेट-टुगेदर रखा है, और सब आपसे मिलने के लिए बहुत उत्सुक हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप आ पाएँगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'college-reunion',
      title: 'College Reunion',
      blurb: 'Gets old college friends back in one room.',
      voice: 'shubh_enhi_ads',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        'कॉलेज के पुराने दोस्त फिर से मिल रहे हैं, और {{host}} आपको कॉलेज रीयूनियन में बुला रहे हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। पुरानी यादें ताज़ा करने का मौक़ा है। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'school-reunion',
      title: 'School Reunion',
      blurb: 'Calls back childhood classmates for a school-days reunion.',
      voice: 'shubh_enhi_ads',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        'स्कूल के दिनों के सारे दोस्त फिर से मिल रहे हैं, और {{host}} आपको स्कूल रीयूनियन में आमंत्रित कर रहे हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। बचपन की यादें साझा करने का अच्छा मौक़ा है। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'birthday_party',
      title: 'Birthday Party',
      blurb: 'Invite guests to a birthday celebration with theme & dress code.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'birthdayPersonName', label: "Birthday Person's Name", type: 'text', required: true, placeholder: 'e.g. Aarav Sharma' },
        { key: 'ageTurning', label: 'Age Turning', type: 'number', required: true, placeholder: 'e.g. 25', min: 1, max: 150 },
        { key: 'theme', label: 'Theme', type: 'text', required: false, placeholder: 'e.g. Garden Party / Retro' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Smart Casual' },
        { key: 'specialInstructions', label: 'Special Instructions', type: 'textarea', required: false, placeholder: 'e.g. Surprise entry at 7:00 PM sharp', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} ने आपको जन्मदिन की पार्टी में आमंत्रित किया है। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगी। ' +
        'क्या आप आ पाएँगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'wedding_ceremony',
      title: 'Wedding Ceremony',
      blurb: 'Manage wedding invitations, ceremonies, and guest responses.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'brideName', label: "Bride's Name", type: 'text', required: true, placeholder: 'e.g. Priya Deshmukh' },
        { key: 'groomName', label: "Groom's Name", type: 'text', required: true, placeholder: 'e.g. Rohan Kulkarni' },
        { key: 'familyHostNames', label: 'Family / Host Names', type: 'text', required: true, placeholder: 'e.g. Deshmukh & Kulkarni Families' },
        { key: 'receptionVenue', label: 'Reception Venue', type: 'text', required: false, placeholder: 'e.g. Grand Ballroom, Taj Palace' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Traditional Festive' },
        { key: 'additionalFunctions', label: 'Additional Functions', type: 'textarea', required: false, placeholder: 'e.g. Haldi & Mehendi on previous evening', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} के परिवार में शुभ विवाह समारोह है, और वे आपको सपरिवार आमंत्रित कर रहे हैं। ' +
        'समारोह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप पधार पाएँगे? और परिवार से कितने सदस्य आएँगे?'
    },
    {
      id: 'engagement_ceremony',
      title: 'Engagement Ceremony',
      blurb: 'Invite guests to celebrate a ring ceremony and engagement.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'brideToBeName', label: 'Bride-to-be Name', type: 'text', required: true, placeholder: 'e.g. Ananya Verma' },
        { key: 'groomToBeName', label: 'Groom-to-be Name', type: 'text', required: true, placeholder: 'e.g. Kabir Malhotra' },
        { key: 'familyHostNames', label: 'Family / Host Names', type: 'text', required: true, placeholder: 'e.g. Verma & Malhotra Families' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Indo-Western / Cocktail' },
        { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', required: false, placeholder: 'e.g. Ring ceremony begins at 7:30 PM', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} ने आपको सगाई समारोह में शामिल होने के लिए आमंत्रित किया है। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'wedding_anniversary',
      title: 'Wedding Anniversary',
      blurb: 'Celebrate a special anniversary milestone with guests.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'coupleNames', label: "Couple's Names", type: 'text', required: true, placeholder: 'e.g. Rajesh & Sunita Kapoor' },
        { key: 'anniversaryNumber', label: 'Anniversary Number', type: 'number', required: true, placeholder: 'e.g. 25', min: 1, max: 100 },
        { key: 'celebrationType', label: 'Celebration Type', type: 'text', required: false, placeholder: 'e.g. Silver Jubilee Dinner' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Silver & White' },
        { key: 'specialMessage', label: 'Special Message', type: 'textarea', required: false, placeholder: 'e.g. Your blessings mean everything to us.', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} अपनी शादी की सालगिरह मना रहे हैं और आपको इस खुशी में शामिल होने का न्योता दे रहे हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'baby_shower',
      title: 'Baby Shower (Godh Bharai)',
      blurb: 'Invite family and friends to a baby shower celebration.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'parentsToBeNames', label: 'Parent-to-be Name(s)', type: 'text', required: true, placeholder: 'e.g. Meera & Arjun Nair' },
        { key: 'theme', label: 'Theme', type: 'text', required: false, placeholder: 'e.g. Pastel Florals' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Yellow or Pastel Traditional' },
        { key: 'specialInstructions', label: 'Special Instructions', type: 'textarea', required: false, placeholder: 'e.g. Blessings only, no boxed gifts', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} ने गोद भराई (बेबी शावर) समारोह रखा है और आपका आशीर्वाद चाहते हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'corporate_event',
      title: 'Corporate Event',
      blurb: 'Invite colleagues, clients, and partners to an official company gathering.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'companyName', label: 'Company / Organization Name', type: 'text', required: true, placeholder: 'e.g. Acme Technologies Pvt. Ltd.' },
        { key: 'eventAgenda', label: 'Agenda / Occasion', type: 'text', required: true, placeholder: 'e.g. Annual Townhall & Awards Night' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Business Formal' },
        { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', required: false, placeholder: 'e.g. Registration desk opens 30 mins early', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} आपको हमारे आगामी कॉर्पोरेट इवेंट में शामिल होने के लिए सादर आमंत्रित कर रहे हैं। ' +
        'यह कार्यक्रम {{date}} को {{time}} बजे, {{venue}} में आयोजित किया जाएगा। ' +
        'क्या आप इस अवसर पर उपस्थित हो पाएँगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'product_launch',
      title: 'Product Launch',
      blurb: 'Announce your upcoming product unveil and confirm VIP & media attendance.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'productName', label: 'Product Name', type: 'text', required: true, placeholder: 'e.g. BakBak Studio 2.0' },
        { key: 'companyName', label: 'Brand / Company Name', type: 'text', required: true, placeholder: 'e.g. BakBak Labs' },
        { key: 'keyHighlight', label: 'Key Highlight', type: 'text', required: false, placeholder: 'e.g. Live AI demo & networking dinner' },
        { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', required: false, placeholder: 'e.g. VIP pass required at main gate', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} अपने नए प्रोडक्ट के लॉन्च इवेंट में आपको विशेष अतिथि के रूप में आमंत्रित कर रहे हैं। ' +
        'यह लॉन्च {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप इस लॉन्च में शामिल हो पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'seminar_conference',
      title: 'Seminar / Conference',
      blurb: 'Invite attendees and speakers to a seminar, summit, or conference.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'topicOrTheme', label: 'Topic / Theme', type: 'text', required: true, placeholder: 'e.g. Future of Voice AI in India' },
        { key: 'speakerNames', label: 'Keynote Speaker(s)', type: 'text', required: false, placeholder: 'e.g. Dr. Mehta, Ananya Sharma' },
        { key: 'organizerName', label: 'Host / Organization', type: 'text', required: true, placeholder: 'e.g. Tech India Forum' },
        { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', required: false, placeholder: 'e.g. Lunch & certificate included', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} की ओर से आयोजित सेमिनार और कॉन्फ्रेंस में आपको शामिल होने का आमंत्रण है। ' +
        'यह सत्र {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप इसमें भाग ले पाएँगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'festival_celebration',
      title: 'Festival Celebration',
      blurb: 'Gather friends, neighbors, and community for festive celebrations.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'festivalName', label: 'Festival / Celebration Name', type: 'text', required: true, placeholder: 'e.g. Diwali Milan / Holi Utsav' },
        { key: 'hostGroup', label: 'Host / Society / Family Name', type: 'text', required: true, placeholder: 'e.g. Green Park Residents Association' },
        { key: 'dressCode', label: 'Dress Code', type: 'text', required: false, placeholder: 'e.g. Traditional / Festive Ethnic' },
        { key: 'specialAttractions', label: 'Special Attractions', type: 'textarea', required: false, placeholder: 'e.g. Cultural music, prasad & festive dinner', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। ' +
        '{{host}} ने त्योहार के पावन अवसर पर एक विशेष उत्सव रखा है और आपको सपरिवार आमंत्रित कर रहे हैं। ' +
        'यह उत्सव {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप शामिल हो पाएँगे? और परिवार से कितने सदस्य आएँगे?'
    },
    {
      id: 'election_campaign',
      title: 'Election Campaign',
      blurb: 'Reach out to voters and supporters for rallies, sabhas, and townhalls.',
      voice: 'shubh_enhi_ads',
      specificFields: [
        { key: 'candidateOrLeaderName', label: 'Candidate / Leader Name', type: 'text', required: true, placeholder: 'e.g. Shri Rajesh Sharma' },
        { key: 'constituencyOrWard', label: 'Constituency / Ward', type: 'text', required: true, placeholder: 'e.g. Ward 14 / South Delhi' },
        { key: 'rallyType', label: 'Program Type', type: 'text', required: false, placeholder: 'e.g. Jansabha / Townhall Meeting' },
        { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', required: false, placeholder: 'e.g. Assembly begins at 5:00 PM sharp', fullWidth: true }
      ],
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बोलने वाला स्वचालित एआई सहायक हूँ। ' +
        '{{host}} आपको आगामी जनसभा और संवाद कार्यक्रम में शामिल होने के लिए सादर आमंत्रित कर रहे हैं। ' +
        'यह कार्यक्रम {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप इस सभा में पधार पाएँगे? और आपके साथ कितने समर्थक आएँगे?'
    }
  ];

  const PREVIEW_SAMPLE_VALUES = {
    name: 'Sunita',
    host: 'Aditya',
    event: 'Family dinner',
    date: '28 दिसंबर',
    time: '7:30 PM',
    venue: 'the house'
  };

  const TEST_CHECK_ITEMS = [
    { title: 'Greeting and voice', description: 'The sample opens in the chosen language and voice.' },
    { title: 'Names and details', description: 'The guest name, event, date and time are read correctly.' },
    { title: 'Introduction', description: 'The call starts by saying it is an assistant speaking on behalf of the host.' },
    { title: 'Script wording', description: 'The wording matches the script you wrote.' }
  ];

  const PLAY_ICON_MARKUP =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>';

  const PAUSE_ICON_MARKUP =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';

  const STOP_ICON_MARKUP =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<rect x="5" y="5" width="14" height="14" rx="2"/></svg>';

  const SIDEBAR_LOGO_MARKUP =
    '<span class="brand-lockup">' +
    '<svg class="brand-mark" viewBox="8 7 30 36" role="img" aria-label="BakBak.ai"><path d="M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="38" r="3.4" fill="#C94A5E"/></svg>' +
    '<svg class="brand-logo" viewBox="0 0 162 64" role="img" aria-label="BakBak.ai"><g transform="translate(-7.6 7) scale(0.95)"><path d="M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39" stroke="#111113" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="38" r="3.6" fill="#721C2A"/></g><text x="30" y="46" font-family="Crimson Pro, Georgia, serif" font-size="42" font-weight="600" fill="#111113" textLength="128" lengthAdjust="spacingAndGlyphs">akBak<tspan font-family="Inter, Arial, sans-serif" font-size="23" font-weight="500" fill="#721C2A" dx="2">.ai</tspan></text></svg>' +
    '</span>';

  const EVENT_ICON_PATHS = {
    'kitty-party':
      '<path d="M5 11h11v4a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5v-4z"/>' +
      '<path d="M16 12h2a2 2 0 0 1 0 4h-2"/>' +
      '<path class="ico-accent" d="M4 20h14"/>' +
      '<path class="ico-steam" d="M8.5 7.5c0-1.2 1-1.5 1-2.5M12.5 7.5c0-1.2 1-1.5 1-2.5"/>',
    'griha-pravesh':
      '<path d="M3 11l9-7 9 7"/>' +
      '<path d="M5 10v10h14V10"/>' +
      '<path class="ico-accent ico-pulse" d="M10 20v-5a2 2 0 0 1 4 0v5"/>',
    'family-get-together':
      '<circle cx="7" cy="9" r="2.2"/>' +
      '<path d="M3.5 19c0-2.2 1.6-3.8 3.5-3.8s3.5 1.6 3.5 3.8"/>' +
      '<circle cx="17" cy="9" r="2.2"/>' +
      '<path d="M13.5 19c0-2.2 1.6-3.8 3.5-3.8s3.5 1.6 3.5 3.8"/>' +
      '<circle class="ico-accent ico-pulse" cx="12" cy="7.5" r="2.4"/>' +
      '<path class="ico-accent" d="M8.5 19c0-2.4 1.6-4.2 3.5-4.2s3.5 1.8 3.5 4.2"/>',
    'college-reunion':
      '<path d="M2 10l10-5 10 5-10 5-10-5z"/>' +
      '<path class="ico-accent" d="M6 12v4.5c0 1.8 2.7 3 6 3s6-1.2 6-3V12"/>' +
      '<path class="ico-swing" d="M20 11v5.5"/>',
    'school-reunion':
      '<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v16H4.5A2.5 2.5 0 0 0 2 21.5v-16z"/>' +
      '<path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v16h7.5a2.5 2.5 0 0 1 2.5 2.5v-16z"/>' +
      '<path class="ico-accent ico-pulse" d="M15.5 3v6l1.5-1.2L18.5 9V3"/>',
    'birthday_party':
      '<path d="M4 13h16v7H4z"/>' +
      '<path d="M4 16c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5"/>' +
      '<path d="M12 9v4"/>' +
      '<path class="ico-flame" d="M12 4.2c1.2 1.3 1.5 2.4.8 3.4a1.2 1.2 0 0 1-1.6 0c-.7-1-.4-2.1.8-3.4z"/>',
    'wedding_ceremony':
      '<circle cx="9.5" cy="14" r="5"/>' +
      '<circle class="ico-accent" cx="14.5" cy="14" r="5"/>' +
      '<path class="ico-spark" d="M12 5.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z"/>',
    'engagement_ceremony':
      '<circle cx="12" cy="14.5" r="5.5"/>' +
      '<path class="ico-accent" d="M9.5 8.5l1.5-3h2l1.5 3-2.5 1.5z"/>' +
      '<path class="ico-spark" d="M5 6.5l1.2.8M19 6.5l-1.2.8M12 2.5v1.5"/>',
    'wedding_anniversary':
      '<path d="M6 4h5l-.6 4.5a2.4 2.4 0 0 1-4.8 0L5 4zM8 11v8M6 19h4"/>' +
      '<path class="ico-accent" d="M14 4h5l-.6 4.5a2.4 2.4 0 0 1-4.8 0L13 4zM16 11v8M14 19h4"/>' +
      '<path class="ico-steam" d="M12 2.5v1.5M9.5 3l.8 1M14.5 3l-.8 1"/>',
    'baby_shower':
      '<circle class="ico-accent" cx="12" cy="9" r="4"/>' +
      '<path d="M12 13v5a2 2 0 0 1-2 2h0a2 2 0 0 1-2-2"/>' +
      '<path class="ico-spark" d="M5 6l.7 1.3L7 8l-1.3.7L5 10l-.7-1.3L3 8l1.3-.7zM19 14l.6 1.1 1.1.6-1.1.6-.6 1.1-.6-1.1-1.1-.6 1.1-.6z"/>',
    'corporate_event':
      '<rect x="3" y="7" width="18" height="13" rx="2"/>' +
      '<path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>' +
      '<path class="ico-accent" d="M3 12h18"/>' +
      '<path class="ico-accent ico-pulse" d="M10.5 12v1.8h3V12"/>',
    'product_launch':
      '<g class="ico-lift">' +
      '<path d="M12 3c3.5 2.5 5 6.5 4.5 11H7.5C7 9.5 8.5 5.5 12 3z"/>' +
      '<circle class="ico-accent" cx="12" cy="9.5" r="1.5"/>' +
      '<path d="M7.5 11.5L4.5 14v2.5l3-1.2M16.5 11.5l3 2.5v2.5l-3-1.2"/>' +
      '</g>' +
      '<path class="ico-flame" d="M10 16.5l2 4 2-4"/>',
    'seminar_conference':
      '<rect class="ico-accent" x="9.5" y="4" width="5" height="8" rx="2.5"/>' +
      '<path d="M6.5 10.5a5.5 5.5 0 0 0 11 0M12 16v4M8.5 20h7"/>' +
      '<path class="ico-wave" d="M4.5 7.5a3.5 3.5 0 0 0 0 5M19.5 7.5a3.5 3.5 0 0 1 0 5"/>',
    'festival_celebration':
      '<path d="M4 14c1.5 3.5 4.5 5 8 5s6.5-1.5 8-5H4z"/>' +
      '<path class="ico-flame" d="M12 5.5c1.6 1.8 2 3.3 1 4.6a1.4 1.4 0 0 1-2 0c-1-1.3-.6-2.8 1-4.6z"/>' +
      '<path class="ico-spark" d="M5.5 7l.7 1.3 1.3.7-1.3.7-.7 1.3-.7-1.3L3.5 9l1.3-.7zM18.5 7l.7 1.3 1.3.7-1.3.7-.7 1.3-.7-1.3-1.3-.7 1.3-.7z"/>',
    'election_campaign':
      '<path d="M4 11v4a1 1 0 0 0 1 1h2l3.5 3.5v-11L7 12H5a1 1 0 0 0-1 1z"/>' +
      '<path class="ico-accent" d="M10.5 8.5L17 5.5v13l-6.5-3"/>' +
      '<path class="ico-wave" d="M19.5 9a4 4 0 0 1 0 6M21.5 7a7 7 0 0 1 0 10"/>',
    'custom':
      '<path d="M12 20h9"/>' +
      '<path class="ico-accent" d="M16.5 4.5a2.1 2.1 0 0 1 3 3L7 20l-4 1 1-4L16.5 4.5z"/>' +
      '<path class="ico-spark" d="M5 4l.7 1.3L7 6l-1.3.7L5 8l-.7-1.3L3 6l1.3-.7z"/>'
  };

  const EVENT_CATEGORIES = {
    'corporate_event': 'business',
    'product_launch': 'business',
    'seminar_conference': 'business',
    'wedding_ceremony': 'wedding',
    'engagement_ceremony': 'wedding',
    'wedding_anniversary': 'wedding',
    'kitty-party': 'family',
    'griha-pravesh': 'family',
    'family-get-together': 'family',
    'birthday_party': 'family',
    'baby_shower': 'family',
    'college-reunion': 'community',
    'school-reunion': 'community',
    'festival_celebration': 'community',
    'election_campaign': 'community'
  };

  const EVENT_CATEGORY_TABS = [
    { id: 'all', label: 'All (16)' },
    { id: 'business', label: 'Business & Launch' },
    { id: 'wedding', label: 'Wedding' },
    { id: 'family', label: 'Family' },
    { id: 'community', label: 'Community' }
  ];

  function eventIconSvgMarkup(id) {
    const inner = EVENT_ICON_PATHS[id] || EVENT_ICON_PATHS.custom;
    return '<svg class="tpl-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }

  function templateIconMarkup(id) {
    return '<span class="tpl-icon" aria-hidden="true">' + eventIconSvgMarkup(id) + '</span>';
  }

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function escapeHtml(rawText) {
    return String(rawText).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function capitalize(text) {
    if (!text) {
      return '';
    }
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function formatDateTime(isoText) {
    if (!isoText) {
      return 'Date not set';
    }
    return new Date(isoText).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: DEFAULT_TIMEZONE
    });
  }

  /** ISO time to the value a datetime-local input expects, in the browser's time zone. */
  function toLocalInputValue(isoText) {
    const date = new Date(isoText);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  function languageLabel(languageCode) {
    const option = LANGUAGE_OPTIONS.find((item) => item.code === languageCode);
    return option ? option.label : languageCode;
  }

  function withCsvHeaderRow(csvText) {
    const firstLine = csvText.split(/\r?\n/)[0].toLowerCase();
    const hasHeaderRow = firstLine.includes('name') && firstLine.includes('phone');
    return hasHeaderRow ? csvText : 'name,phone\n' + csvText;
  }

  /** The backend reports validation problems as { fieldErrors: { field: [message] } }. Shows the first one. */
  function firstFieldMessage(details) {
    const fieldErrors = details && details.fieldErrors;
    if (!fieldErrors || typeof fieldErrors !== 'object') {
      return null;
    }
    const fieldName = Object.keys(fieldErrors).find((key) => Array.isArray(fieldErrors[key]) && fieldErrors[key].length);
    return fieldName ? fieldName + ': ' + fieldErrors[fieldName][0] : null;
  }

  function emptyEventState() {
    return {
      eventId: null,
      eventTitle: null,
      eventStartsAt: null,
      guestCount: 0,
      voiceProfileId: null,
      voiceName: null,
      voiceConfirmed: false,
      script: null,
      scriptSaved: false,
      schedule: null,
      testChecks: null,
      testPassed: false,
      campaignId: null,
      launched: false,
      lastRunMode: null,
      lastRunJobs: 0
    };
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  const EVENTS_STATE_MAP_KEY = 'bakbak.events.v1';

  class EventStateStore {
    constructor(storage, storageKey) {
      this.storage = storage;
      this.storageKey = storageKey;
    }

    readAllByEvent() {
      try {
        return JSON.parse(this.storage.getItem(EVENTS_STATE_MAP_KEY)) || {};
      } catch (error) {
        return {};
      }
    }

    readForEvent(eventId) {
      if (!eventId) return {};
      const map = this.readAllByEvent();
      return map[eventId] || {};
    }

    read() {
      try {
        return JSON.parse(this.storage.getItem(this.storageKey)) || {};
      } catch (error) {
        return {};
      }
    }

    clear() {
      this.storage.removeItem(this.storageKey);
    }

    update(changes) {
      const prev = this.read();
      const switchingEvent = Boolean(changes.eventId && prev.eventId && changes.eventId !== prev.eventId);
      const base = switchingEvent ? Object.assign({}, emptyEventState(), this.readForEvent(changes.eventId)) : prev;
      const mergedState = Object.assign(base, changes);
      this.storage.setItem(this.storageKey, JSON.stringify(mergedState));
      if (mergedState.eventId) {
        const all = this.readAllByEvent();
        all[mergedState.eventId] = mergedState;
        this.storage.setItem(EVENTS_STATE_MAP_KEY, JSON.stringify(all));
      }
      return mergedState;
    }
  }

  class WorkflowProgress {
    constructor(state) {
      this.state = state;
    }

    isStepDone(stepKey) {
      if (!this.state || !this.state.eventId) {
        return false;
      }
      switch (stepKey) {
        case 'guests':
          return Number(this.state.guestCount) > 0;
        case 'voice':
          return Boolean(this.state.voiceConfirmed && this.state.voiceProfileId);
        case 'invitation':
          return Boolean(this.state.scriptSaved);
        case 'test':
          return Boolean(this.state.testPassed);
        case 'launch':
          return Boolean(this.state.launched);
        default:
          return false;
      }
    }

    get completedStepCount() {
      return WORKFLOW_STEPS.filter((step) => this.isStepDone(step.key)).length;
    }

    get nextIncompleteStep() {
      return WORKFLOW_STEPS.find((step) => !this.isStepDone(step.key)) || null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Shell: sidebar and step bar                                         */
  /* ------------------------------------------------------------------ */

  const VIEW_AS_KEY = 'bakbak.viewAs.v1';

  /** The user a super admin is currently looking at, kept for this browser tab only. */
  function readViewAs() {
    try {
      return JSON.parse(window.sessionStorage.getItem(VIEW_AS_KEY) || 'null');
    } catch (error) {
      return null;
    }
  }

  function writeViewAs(user) {
    if (user) {
      window.sessionStorage.setItem(VIEW_AS_KEY, JSON.stringify(user));
    } else {
      window.sessionStorage.removeItem(VIEW_AS_KEY);
    }
  }

  function confirmAction(message, opts) {
    if (window.BakbakUI && typeof window.BakbakUI.confirm === 'function') {
      return window.BakbakUI.confirm(message, opts);
    }
    return Promise.resolve(false);
  }

  class PageShell {
    constructor(progress, currentStepIndex, navKey) {
      this.navKey = navKey;
      this.progress = progress;
      this.currentStepIndex = currentStepIndex;
    }

    /** Draws the shell into #shell and returns the element that holds page content. */
    render() {
      const shellElement = document.getElementById('shell');
      if (!shellElement) {
        return null;
      }
      shellElement.classList.add('shell');
      shellElement.innerHTML =
        this.sidebarMarkup() +
        '<main class="main"><div class="content">' +
        (this.currentStepIndex === null ? '' : this.stepBarMarkup()) +
        '<p class="error" id="page-error" role="alert"></p>' +
        '<p class="ok" id="page-status" aria-live="polite"></p>' +
        '<div id="page-body"></div></div></main>';
      if (window.BakbakUI && typeof window.BakbakUI.initMobileNav === 'function') {
        window.BakbakUI.initMobileNav(shellElement);
      }
      if (window.BakbakUI && typeof window.BakbakUI.initUserPopover === 'function') {
        window.BakbakUI.initUserPopover(shellElement);
      }
      return document.getElementById('page-body');
    }

    sidebarMarkup() {
      return '<aside class="side">' +
        '<a href="/dashboard" aria-label="BakBak.ai dashboard">' + SIDEBAR_LOGO_MARKUP + '</a>' +
        '<nav class="nav" aria-label="Main">' +
        this.navLinkMarkup('dashboard', '/dashboard', 'Dashboard') +
        this.navLinkMarkup('events', '/events', 'Events') +
        this.navLinkMarkup('billing', '/billing', 'Billing') +
        this.navLinkMarkup('results', '/results', 'Results') +
        '</nav>' +
        '<div class="dash-side-bottom">' +
        '<div class="rail-user-wrap">' +
        '<button type="button" class="rail-user-btn" aria-expanded="false" aria-label="Account details" title="Account details">U</button>' +
        '<div class="rail-user-popover" hidden>' +
        '<div class="rail-user-row"><span class="rail-user-k">Name</span><span class="rail-user-v rail-user-name">Signed in</span></div>' +
        '<div class="rail-user-row"><span class="rail-user-k">Email</span><span class="rail-user-v rail-user-email">—</span></div>' +
        '<div class="rail-user-row"><span class="rail-user-k">User ID</span><span class="rail-user-v rail-user-v--mono rail-user-id">—</span></div>' +
        '</div></div>' +
        '<button class="btn btn-small sign-out" id="sign-out" type="button" title="Sign out" aria-label="Sign out" hidden><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg><span>Sign out</span></button>' +
        '</div>' +
        '</aside>';
    }

    navLinkMarkup(key, href, label) {
      const icons = {
        dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
        events: '<rect x="3" y="5" width="18" height="16" rx="2"/><line x1="16" y1="3" x2="16" y2="7"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="3" y1="10" x2="21" y2="10"/>',
        billing: '<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>',
        results: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>'
      };
      const iconSvg = icons[key]
        ? '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[key] + '</svg>'
        : '';
      const current = key === this.navKey ? ' aria-current="page"' : '';
      return '<a href="' + href + '"' + current + '>' + iconSvg + '<span>' + label + '</span></a>';
    }

    stepBarMarkup() {
      const stepItems = WORKFLOW_STEPS
        .map((step, index) => this.stepItemMarkup(step, index))
        .join('');

      return '<section class="card steps-card" aria-label="Setup progress">' +
        '<div class="progress-top">' +
        '<div class="progress-label">Set up your invitation</div>' +
        '<div class="progress-count">Step ' + (this.currentStepIndex + 1) + ' of 5 · ' +
        this.progress.completedStepCount + ' done</div></div>' +
        '<ol class="steps">' + stepItems + '</ol></section>';
    }

    stepItemMarkup(step, index) {
      const isDone = this.progress.isStepDone(step.key);
      const isCurrent = index === this.currentStepIndex && !isDone;
      const isLast = index === WORKFLOW_STEPS.length - 1;
      const hasEvent = Boolean(this.progress.state && this.progress.state.eventId);
      const firstIncomplete = WORKFLOW_STEPS.findIndex((s) => !this.progress.isStepDone(s.key));
      const maxAccessible = firstIncomplete === -1 ? WORKFLOW_STEPS.length - 1 : firstIncomplete;
      const isAccessible = hasEvent && (isDone || isCurrent || index <= maxAccessible);

      let dotClass = 'dot-todo';
      let dotMark = String(index + 1);
      let stateText = 'Not started';
      let stateClass = 'step-state';
      let nameClass = 'step-name step-name-todo';

      if (isDone) {
        dotClass = 'dot-done';
        dotMark = '✓';
        stateText = 'Done';
        nameClass = 'step-name';
      } else if (isCurrent) {
        dotClass = 'dot-current';
        stateText = 'Current step';
        stateClass = 'step-state step-state-current';
        nameClass = 'step-name';
      }

      const ruleMarkup = isLast ? '' : '<span class="rule"></span>';
      const inner = '<div class="step-track"><span class="dot ' + dotClass + '">' + dotMark + '</span>' + ruleMarkup + '</div>' +
        '<div class="' + nameClass + '">' + escapeHtml(step.label) + '</div>' +
        '<div class="' + stateClass + '">' + stateText + '</div>';

      return '<li class="step">' +
        (isAccessible
          ? '<a href="' + escapeHtml(step.href) + '" style="text-decoration:none;color:inherit;display:block;cursor:pointer" title="Go to ' + escapeHtml(step.label) + '">' + inner + '</a>'
          : '<span aria-disabled="true" style="display:block;opacity:0.65;cursor:not-allowed">' + inner + '</span>') +
        '</li>';
    }
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                 */
  /* ------------------------------------------------------------------ */

  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }

  class BakbakApiClient {
    constructor(baseUrl) {
      this.baseUrl = baseUrl;
    }

    /** Sends one request and returns the { ok, data, meta } envelope, or throws ApiError. */
    async request(method, path, body) {
      const requestOptions = { method: method, credentials: 'same-origin', headers: {} };
      const viewAs = readViewAs();
      if (viewAs && !path.startsWith('/admin') && path !== '/auth/me') {
        requestOptions.headers['X-View-As-User'] = viewAs.id;
      }
      if (body !== undefined) {
        requestOptions.headers['Content-Type'] = 'application/json';
        requestOptions.body = JSON.stringify(body);
      }

      let response;
      try {
        response = await fetch(this.baseUrl + path, requestOptions);
      } catch (networkError) {
        throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the BakBak backend. Check that it is running.');
      }

      const envelope = await response.json().catch(() => null);
      if (!response.ok || !envelope || envelope.ok !== true) {
        const errorInfo = (envelope && envelope.error) || {};
        throw new ApiError(
          response.status,
          errorInfo.code || 'REQUEST_FAILED',
          firstFieldMessage(errorInfo.details) || errorInfo.message || 'Request failed with status ' + response.status
        );
      }
      return envelope;
    }

    get(path) {
      return this.request('GET', path);
    }

    post(path, body) {
      return this.request('POST', path, body === undefined ? {} : body);
    }

    patch(path, body) {
      return this.request('PATCH', path, body);
    }

    delete(path) {
      return this.request('DELETE', path);
    }

    /** Returns the signed-in user, or null when the session is missing or expired. */
    async getCurrentUser() {
      try {
        const envelope = await this.get('/auth/me');
        const user = envelope.data;
        let hasViewAs = false;
        try {
          hasViewAs = Boolean(window.sessionStorage && window.sessionStorage.getItem('bakbak.viewAsUser'));
        } catch (e) {
          hasViewAs = false;
        }
        if (user && (user.isSuperAdmin || String(user.role || '').toUpperCase() === 'ADMIN') && !hasViewAs) {
          window.location.replace('/super-admin/dashboard');
          return null;
        }
        return user;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return null;
        }
        throw error;
      }
    }

    async fetchGuestTotal(eventId) {
      const envelope = await this.get('/contacts?eventId=' + encodeURIComponent(eventId) + '&limit=1');
      return envelope.meta ? envelope.meta.total : envelope.data.length;
    }

    async listVoices(languageCode) {
      const envelope = await this.get(
        '/voices?languageCode=' + encodeURIComponent(languageCode) + '&limit=' + VOICE_LIST_LIMIT
      );
      return envelope.data;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Pages                                                               */
  /* ------------------------------------------------------------------ */

  class WorkflowPage {
    /**
     * @param {object} context  shared store and api client
     * @param {number} stepIndex  index into WORKFLOW_STEPS, or null for no step bar
     * @param {boolean} requiresEvent  whether the page needs an event created first
     */
    constructor(context, stepIndex, requiresEvent) {
      this.store = context.store;
      this.api = context.api;
      this.stepIndex = stepIndex;
      this.requiresEvent = requiresEvent;
      this.state = this.store.read();
      this.progress = new WorkflowProgress(this.state);
      this.navKey = 'events';
      this.body = null;
    }

    async init() {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('new') === '1') {
        this.store.clear();
        this.state = emptyEventState();
        this.progress = new WorkflowProgress(this.state);
      }
      this.body = new PageShell(this.progress, this.stepIndex, this.navKey).render();
      if (!this.body) {
        return;
      }
      try {
        const currentUser = await this.api.getCurrentUser();
        if (!currentUser) {
          if (this.body) this.body.innerHTML = this.signInMarkup();
          return;
        }
        this.currentUser = currentUser;
        if (currentUser.isSuperAdmin) {
          if (this.body) this.body.innerHTML = this.signInMarkup();
          return;
        }
        this.enableSignOut();
        window.addEventListener('pageshow', async (event) => {
          if (!event.persisted) return;
          const refreshed = await this.api.getCurrentUser().catch(() => null);
          if (!refreshed) {
            this.currentUser = null;
            if (this.body) this.body.innerHTML = this.signInMarkup();
          }
        });
        await this.decorateSidebar(currentUser);
        if (this.requiresEvent && !this.state.eventId) {
          if (this.body) this.body.innerHTML = this.noEventMarkup();
          return;
        }
        if (this.body) {
          this.body.innerHTML = this.loadingMarkup();
        }
        await this.load();
        if (this.stepIndex !== null) {
          const existingSteps = document.querySelector('.steps-card');
          if (existingSteps) {
            const shell = new PageShell(this.progress, this.stepIndex, this.navKey);
            existingSteps.outerHTML = shell.stepBarMarkup();
          }
        }
        this.render();
      } catch (error) {
        if (this.body && this.body.querySelector('.skeleton')) {
          this.body.innerHTML = '';
        }
        this.showError(error.message);
      }
    }

    /** Populates the user popover and sidebar wallet info without moving #sign-out in the DOM. */
    async decorateSidebar(currentUser) {
      if (window.BakbakUI && typeof window.BakbakUI.setUserPopover === 'function') {
        window.BakbakUI.setUserPopover(currentUser);
      }
      const bottom = document.querySelector('.side .dash-side-bottom');
      try {
        const wallet = (await this.api.get('/wallet')).data;
        const trial = (wallet && wallet.trial) || { remainingCredits: 5, totalCredits: 5 };
        const acctStatus = wallet && wallet.topupVerified
          ? (Number(wallet.balancePaise || 0) < Number(wallet.callPricePaise || 600) ? 'Insufficient Balance' : 'Paid Wallet Active')
          : (trial.remainingCredits > 0 ? 'Trial Active' : 'Trial Exhausted');
        if (bottom && !bottom.querySelector('.bb-side-wallet')) {
          const walletBox = document.createElement('div');
          walletBox.className = 'bb-side-wallet';
          walletBox.style.marginTop = '0';
          walletBox.innerHTML =
            '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#721C2A">' + escapeHtml(acctStatus) + '</div>' +
            '<div class="bb-side-wallet-row"><span style="color:#4a4a4a">Trial Credits</span><strong>' + Number(trial.remainingCredits) + ' / ' + Number(trial.totalCredits) + '</strong></div>' +
            '<div class="bb-side-wallet-row"><span style="color:#4a4a4a">Paid Wallet</span><strong>' + formatRupees(wallet.balancePaise) + '</strong></div>';
          bottom.insertBefore(walletBox, bottom.firstChild);
        }
      } catch (walletError) {
        /* The balance is a convenience; the page still works without it. */
      }
    }

    /** Shows the sidebar sign-out button. Signing out also clears this browser's saved progress. */
    enableSignOut() {
      const signOutButton = document.getElementById('sign-out');
      signOutButton.hidden = false;
      signOutButton.addEventListener('click', () => {
        this.runBusy(signOutButton, async () => {
          await this.api.post('/auth/logout');
          writeViewAs(null);
          this.store.clear();
          window.location.href = '/signin';
        });
      });
    }

    /** Draws the page template and attaches its listeners. */
    render() {
      if (!this.body) {
        return;
      }
      this.body.innerHTML = this.template();
      this.bindEvents();
      if (window.BakbakUI && typeof window.BakbakUI.enhanceAllSelects === 'function') {
        window.BakbakUI.enhanceAllSelects(this.body);
      }
    }

    /** Subclasses fetch the data they need here. */
    async load() {}

    /** Default skeleton placeholder shown while load() resolves. */
    loadingMarkup() {
      if (window.BakbakUI && typeof window.BakbakUI.skeletonSection === 'function') {
        return window.BakbakUI.skeletonSection();
      }
      return '<section class="card" aria-busy="true"><span class="skeleton skeleton-text skeleton-text--lg" style="margin-bottom:16px"></span>' +
        '<div class="skeleton-row"><span class="skeleton skeleton-text"></span><span class="skeleton skeleton-text"></span>' +
        '<span class="skeleton skeleton-text"></span><span class="skeleton skeleton-text"></span></div></section>';
    }

    /** Subclasses return their markup. */
    template() {
      return '';
    }

    /** Subclasses attach their event listeners here. */
    bindEvents() {}

    signInMarkup() {
      const currentPage = window.location.pathname.split('/').pop();
      return '<section class="card" aria-labelledby="sign-in-title">' +
        '<h2 id="sign-in-title" class="sub">Sign in to continue</h2>' +
        '<p class="hint">You will come back to this page after signing in.</p>' +
        '<div style="margin-top:16px"><a class="btn btn-primary" href="/signin?next=' + encodeURIComponent(currentPage) + '">Sign in</a></div>' +
        '</section>';
    }

    noEventMarkup() {
      return '<section class="card" aria-labelledby="no-event-title">' +
        '<h2 id="no-event-title" class="sub">Create your event first</h2>' +
        '<p class="hint">Guests, voice and invitations all belong to one event.</p>' +
        '<div style="margin-top:16px"><a class="btn btn-primary" href="/event?new=1">Go to event</a></div>' +
        '</section>';
    }

    select(selector) {
      return this.body ? this.body.querySelector(selector) : null;
    }

    setText(selector, text) {
      const element = this.select(selector);
      if (element) {
        element.textContent = text;
      }
    }

    showError(message) {
      this.showMessage('#page-error', '#page-status', message);
      if (message && !this._suppressShellToast && window.BakbakUI && typeof window.BakbakUI.toast === 'function') {
        window.BakbakUI.toast(message, 'error');
      }
    }

    showStatus(message) {
      this.showMessage('#page-status', '#page-error', message);
      if (message && !this._suppressShellToast && window.BakbakUI && typeof window.BakbakUI.toast === 'function') {
        window.BakbakUI.toast(message, 'success');
      }
    }

    /** The message lines belong to the shell, so they are looked up outside the page body. */
    showMessage(selector, otherSelector, message) {
      const element = document.querySelector(selector);
      if (!element) {
        return;
      }
      document.querySelector(otherSelector).textContent = '';
      element.textContent = message || '';
      if (message) {
        element.scrollIntoView({ block: 'nearest' });
      }
    }

    saveState(changes) {
      this.state = this.store.update(changes);
      this.progress = new WorkflowProgress(this.state);
      return this.state;
    }

    /** Disables the button while the task runs, and shows any error the task throws. */
    async runBusy(button, task) {
      button.disabled = true;
      try {
        await task();
      } catch (error) {
        this.showError(error.message);
      } finally {
        button.disabled = false;
      }
    }
  }

  class EventOverviewPage extends WorkflowPage {
    constructor(context) {
      super(context, 0, false);
      this.event = null;
      this.guestTotal = 0;
      this.agent = null;
      this.chooseCustom = false;
    }

    async load() {
      if (!this.state.eventId) {
        return;
      }
      const query = encodeURIComponent(this.state.eventId);
      const [envelope, guestTotal, campaignsRes] = await Promise.all([
        this.api.get('/events/' + query),
        this.api.fetchGuestTotal(this.state.eventId),
        this.api.get('/campaigns?eventId=' + query + '&limit=1').catch(() => ({ data: [] })),
      ]);
      this.event = envelope.data;
      this.guestTotal = guestTotal;
      const campaign = (campaignsRes.data && campaignsRes.data[0]) || null;
      const voice = this.event.defaultVoiceProfileId
        ? (await this.api.get('/voices/' + encodeURIComponent(this.event.defaultVoiceProfileId)).catch(() => ({ data: null }))).data
        : null;
      const perEvent = this.store.readForEvent(this.event.id);
      const launched = Boolean(campaign && campaign.status !== 'DRAFT');
      this.saveState(Object.assign(emptyEventState(), perEvent, {
        eventId: this.event.id,
        eventTitle: this.event.title,
        eventStartsAt: this.event.startsAt,
        languageCode: this.event.languageCode || DEFAULT_LANGUAGE_CODE,
        guestCount: guestTotal,
        voiceProfileId: voice ? voice.id : (perEvent.voiceProfileId || null),
        voiceName: voice ? voice.name : (perEvent.voiceName || null),
        voiceConfirmed: Boolean(perEvent.voiceConfirmed || launched),
        script: this.event.scriptTemplate || perEvent.script || null,
        scriptSaved: Boolean(perEvent.scriptSaved || campaign || launched),
        campaignId: campaign ? campaign.id : null,
        launched: launched || Boolean(perEvent.launched),
      }));
    }

    template() {
      if (!this.state.eventId || !this.event) {
        return this.createEventMarkup();
      }
      return this.eventSummaryMarkup();
    }

    templatePickerMarkup() {
      const tabs = EVENT_CATEGORY_TABS.map((tab, idx) =>
        '<button class="tpl-cat' + (idx === 0 ? ' is-active' : '') + '" type="button" data-tpl-filter="' + tab.id + '" aria-pressed="' + (idx === 0 ? 'true' : 'false') + '">' +
        escapeHtml(tab.label) + '</button>'
      ).join('');
      const cards = EVENT_TEMPLATES.map((item) => {
        const cat = EVENT_CATEGORIES[item.id] || 'family';
        const searchKey = (item.title + ' ' + item.blurb).toLowerCase();
        return '<button class="tpl-card" type="button" data-template="' + item.id + '" data-tpl-cat="' + cat + '" data-tpl-text="' + escapeHtml(searchKey) + '">' +
          templateIconMarkup(item.id) +
          '<strong>' + escapeHtml(item.title) + '</strong><span>' + escapeHtml(item.blurb) + '</span></button>';
      }).join('');
      return '<section class="card" aria-labelledby="new-event-title">' +
        '<div class="tpl-head">' +
        '<div><h2 id="new-event-title" class="sub">What are you celebrating?</h2>' +
        '<p class="hint">Pick a ready-made agent. It already knows what to say. You only add your guests, the date and time, and the venue.</p></div>' +
        '<input id="tpl-search" class="input tpl-search" type="search" placeholder="Search event type..." aria-label="Search event type">' +
        '</div>' +
        '<div class="tpl-cats" role="group" aria-label="Event categories">' + tabs + '</div>' +
        '<div class="tpl-grid">' + cards +
        '<button class="tpl-card tpl-custom" type="button" data-template="custom" data-tpl-cat="custom" data-tpl-text="something else custom write your own invitation">' +
        templateIconMarkup('custom') +
        '<strong>Something else</strong>' +
        '<span>Write your own invitation for any other event.</span></button></div>' +
        '<p class="hint tpl-empty" id="tpl-empty" hidden>No matching event types found. Try clearing your search or select All.</p>' +
        '</section>';
    }

    createEventMarkup() {
      if (!this.agent && !this.chooseCustom) {
        return this.templatePickerMarkup();
      }
      const languageOptions = LANGUAGE_OPTIONS
        .map((option) => '<option value="' + option.code + '">' + option.label + '</option>')
        .join('');
      const isTemplate = Boolean(this.agent);
      const title = isTemplate ? this.agent.title : '';

      return '<section class="card" aria-labelledby="new-event-title">' +
        '<div class="crumb">' + (isTemplate ? 'Ready-made agent' : 'Custom event') + '</div>' +
        '<h2 id="new-event-title" class="sub" style="margin-top:8px">' + (isTemplate ? escapeHtml(title) : 'Create an event') + '</h2>' +
        '<p class="hint">' + (isTemplate
          ? 'The invitation is written for you. Set when and where it happens, then add your guests next.'
          : 'Name the event and set when it happens. You can change the script later.') + '</p>' +
        '<form id="event-form" style="margin-top:24px">' +
        (isTemplate
          ? '<input id="event-title" type="hidden" value="' + escapeHtml(title) + '">'
          : '<div class="field"><label class="label" for="event-title">Event name</label>' +
            '<input id="event-title" class="input" required maxlength="200" placeholder="Family dinner"></div>') +
        '<div class="row2" style="margin-top:16px">' +
        '<div class="field"><label class="label" for="event-starts">Date and time</label>' +
        '<input id="event-starts" class="input" type="datetime-local" required></div>' +
        '<div class="field"><label class="label" for="event-venue">Venue</label>' +
        '<input id="event-venue" class="input" maxlength="200" placeholder="The house"' + (isTemplate ? ' required' : '') + '></div></div>' +
        (isTemplate
          ? '<input id="event-language" type="hidden" value="hi-IN">'
          : '<div class="field" style="margin-top:16px; max-width:320px">' +
            '<label class="label" for="event-language">Call language</label>' +
            '<select id="event-language" class="select">' + languageOptions + '</select></div>') +
        this.templateSpecificFieldsMarkup() +
        '<div class="actions" style="margin-top:24px"><button class="btn" id="change-type" type="button">Change event type</button>' +
        '<button class="btn btn-primary" type="submit">Create event</button></div>' +
        '</form></section>';
    }

    eventSummaryMarkup() {
      const voiceLabel = this.state.voiceName ? capitalize(this.state.voiceName) : 'Not chosen';
      const nextStep = this.progress.nextIncompleteStep;
      const nextStepMarkup = nextStep
        ? '<section class="card"><div class="crumb">Next step</div>' +
          '<h2 class="sub" style="margin-top:8px">' + escapeHtml(nextStep.label) + '</h2>' +
          '<p class="hint">Finish this step to unlock the rest.</p>' +
          '<div style="margin-top:16px"><a class="btn btn-primary" href="' + nextStep.href + '">Open ' +
          escapeHtml(nextStep.label) + '</a></div></section>'
        : '';
      return '<section class="card"><div class="crumb">Event</div>' +
        '<h2 class="sub" style="margin-top:8px">' + escapeHtml(this.event.title) + '</h2>' +
        '<p class="hint">' + escapeHtml(formatDateTime(this.event.startsAt)) + (this.event.venue ? ' · ' + escapeHtml(this.event.venue) : '') + '</p>' +
        '<div style="margin-top:16px"><button class="btn" id="new-event" type="button">Create another event</button></div>' +
        '</section>' + this.editEventMarkup() +
        '<ul class="stats">' +
        '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v">' + this.guestTotal + ' on this event</span></li>' +
        '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' + escapeHtml(voiceLabel) + '</span></li>' +
        '</ul>' + nextStepMarkup;
    }

    editEventMarkup() {
      return '<section class="card"><h2 class="sub">Event details</h2>' +
        '<form id="event-edit" class="inline-form">' +
        '<input class="input" id="edit-title" aria-label="Event name" required maxlength="200" value="' + escapeHtml(this.event.title) + '">' +
        '<input class="input" id="edit-venue" aria-label="Venue" maxlength="200" placeholder="Venue" value="' + escapeHtml(this.event.venue || '') + '">' +
        '<input class="input" id="edit-starts" aria-label="Date and time" type="datetime-local" required value="' + toLocalInputValue(this.event.startsAt) + '">' +
        '<button class="btn" type="submit">Save changes</button></form></section>';
    }

    async updateEvent() {
      const envelope = await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), {
        title: this.select('#edit-title').value.trim(),
        venue: this.select('#edit-venue').value.trim() || null,
        startsAt: new Date(this.select('#edit-starts').value).toISOString()
      });
      this.event = envelope.data;
      this.saveState({ eventTitle: this.event.title, eventStartsAt: this.event.startsAt });
      this.render();
      this.showStatus('Event saved.');
    }

    bindEvents() {
      const searchInput = this.select('#tpl-search');
      const filterButtons = this.body.querySelectorAll('[data-tpl-filter]');
      const templateCards = this.body.querySelectorAll('.tpl-card[data-template]');
      const emptyMsg = this.select('#tpl-empty');
      if (templateCards.length && (searchInput || filterButtons.length)) {
        let activeCat = 'all';
        const applyTemplateFilter = () => {
          const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
          let visible = 0;
          templateCards.forEach((card) => {
            const cat = card.getAttribute('data-tpl-cat') || '';
            const text = card.getAttribute('data-tpl-text') || '';
            const catOk = activeCat === 'all' || cat === activeCat;
            const textOk = !query || text.includes(query);
            const show = catOk && textOk;
            card.hidden = !show;
            if (show) visible += 1;
          });
          if (emptyMsg) emptyMsg.hidden = visible > 0;
        };
        if (searchInput) {
          searchInput.addEventListener('input', applyTemplateFilter);
        }
        filterButtons.forEach((btn) => {
          btn.addEventListener('click', () => {
            activeCat = btn.getAttribute('data-tpl-filter') || 'all';
            filterButtons.forEach((b) => {
              const active = b === btn;
              b.classList.toggle('is-active', active);
              b.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            applyTemplateFilter();
          });
        });
      }

      this.body.querySelectorAll('[data-template]').forEach((card) => {
        card.addEventListener('click', () => {
          const id = card.getAttribute('data-template');
          this.agent = EVENT_TEMPLATES.find((item) => item.id === id) || null;
          this.chooseCustom = id === 'custom';
          this.render();
        });
      });
      const changeType = this.select('#change-type');
      if (changeType) {
        changeType.addEventListener('click', () => {
          this.agent = null;
          this.chooseCustom = false;
          this.render();
        });
      }

      const editForm = this.select('#event-edit');
      if (editForm) {
        editForm.addEventListener('submit', (domEvent) => {
          domEvent.preventDefault();
          this.runBusy(editForm.querySelector('button'), () => this.updateEvent());
        });
      }

      const eventForm = this.select('#event-form');
      if (eventForm) {
        eventForm.addEventListener('submit', (domEvent) => {
          domEvent.preventDefault();
          this.runBusy(eventForm.querySelector('button[type="submit"]'), () => this.createEvent());
        });
      }

      const newEventButton = this.select('#new-event');
      if (newEventButton) {
        newEventButton.addEventListener('click', () => {
          this.store.clear();
          window.location.href = '/event?new=1';
        });
      }
    }

    templateSpecificFieldsMarkup() {
      if (!this.agent || !Array.isArray(this.agent.specificFields) || !this.agent.specificFields.length) {
        return '';
      }
      const items = this.agent.specificFields.map((f) => {
        const id = 'tpl-field-' + f.key;
        const req = f.required ? ' required' : '';
        const ph = f.placeholder ? ' placeholder="' + escapeHtml(f.placeholder) + '"' : '';
        const full = f.fullWidth ? ' style="grid-column:1 / -1"' : '';
        let control;
        if (f.type === 'textarea') {
          control = '<textarea id="' + id + '" class="bb-textarea" rows="3"' + req + ph + '></textarea>';
        } else {
          const minAttr = f.min !== undefined ? ' min="' + f.min + '"' : '';
          const maxAttr = f.max !== undefined ? ' max="' + f.max + '"' : '';
          control = '<input id="' + id + '" class="input" type="' + (f.type || 'text') + '"' + req + ph + minAttr + maxAttr + '>';
        }
        return '<div class="field"' + full + '><label class="label" for="' + id + '">' +
          escapeHtml(f.label) + (f.required ? ' *' : '') + '</label>' + control + '</div>';
      }).join('');
      return '<div class="row2" style="margin-top:16px">' + items + '</div>';
    }

    collectTemplateScript() {
      const base = this.agent ? this.agent.script : DEFAULT_INVITATION_SCRIPT;
      if (!this.agent || !Array.isArray(this.agent.specificFields) || !this.agent.specificFields.length) {
        return base;
      }
      const details = [];
      this.agent.specificFields.forEach((f) => {
        const el = this.select('#tpl-field-' + f.key);
        const val = el ? String(el.value || '').trim() : '';
        if (val) {
          details.push(f.label + ': ' + val);
        }
      });
      return details.length ? base + '\n\nEvent details — ' + details.join('; ') : base;
    }

    async createEvent() {
      const startsLocal = this.select('#event-starts').value;
      const languageCode = this.select('#event-language').value;
      const scriptText = this.collectTemplateScript();
      const voiceSpec = this.agent
        ? SARVAM_SPEAKER_CATALOG.find((v) => v.voiceId === this.agent.voice)
        : null;
      const envelope = await this.api.post('/events', {
        title: this.select('#event-title').value.trim(),
        eventType: this.agent ? this.agent.id : undefined,
        agentGender: voiceSpec ? voiceSpec.gender : 'male',
        startsAt: new Date(startsLocal).toISOString(),
        venue: this.select('#event-venue').value.trim() || undefined,
        timezone: DEFAULT_TIMEZONE,
        languageCode: languageCode,
        scriptTemplate: scriptText
      });

      this.resetWorkflowProgress();
      this.saveState(Object.assign(emptyEventState(), {
        eventId: envelope.data.id,
        eventTitle: envelope.data.title,
        eventStartsAt: envelope.data.startsAt,
        languageCode: languageCode,
        script: scriptText,
        scriptSaved: false,
        voiceConfirmed: false
      }));
      if (this.agent) {
        await this.assignTemplateVoice(envelope.data.id, languageCode);
      }
      window.location.href = '/guests';
    }

    /**
     * Gives a ready-made agent its voice so the host does not have to choose one. If this
     * fails the event still exists and the Voice step simply stays open for a manual pick.
     */
    async assignTemplateVoice(eventId, languageCode) {
      try {
        const wanted = this.agent.voice;
        let voices = await this.api.listVoices(languageCode);
        let voice = voices.find((item) => String(item.name).toLowerCase() === wanted || item.speakerId === wanted);
        if (!voice) {
          voice = (await this.api.post('/voices', {
            name: capitalize(wanted),
            provider: VOICE_PROFILE_PROVIDER,
            providerVoiceId: wanted,
            languageCode: languageCode
          })).data;
        }
        await this.api.patch('/events/' + encodeURIComponent(eventId), { defaultVoiceProfileId: voice.id, languageCode: languageCode });
        this.saveState({ voiceProfileId: voice.id, voiceName: voice.name, voiceConfirmed: false });
      } catch (error) {
        this.saveState({ voiceConfirmed: false });
      }
    }

    /** Clears per-event progress so a new event starts from step one. */
    resetWorkflowProgress() {
      this.saveState(emptyEventState());
    }
  }

  class GuestImportPage extends WorkflowPage {
    constructor(context) {
      super(context, 0, true);
      this.guestTotal = 0;
      this.selectedFile = null;
      this.isImporting = false;
      this._suppressShellToast = true;
    }

    formatFileSize(bytes) {
      const size = Number(bytes) || 0;
      if (size < 1024) {
        return size + ' B';
      }
      if (size < 1024 * 1024) {
        return (size / 1024).toFixed(1) + ' KB';
      }
      return (size / (1024 * 1024)).toFixed(1) + ' MB';
    }

    notifyToast(message, variant) {
      if (window.BakbakUI && typeof window.BakbakUI.toast === 'function') {
        window.BakbakUI.toast(message, variant);
      }
    }

    async load() {
      const envelope = await this.api.get('/contacts?eventId=' + encodeURIComponent(this.state.eventId) + '&limit=100');
      this.guests = envelope.data;
      this.guestTotal = envelope.meta ? envelope.meta.total : envelope.data.length;
      this.saveState({ guestCount: this.guestTotal });
    }

    guestTableMarkup() {
      const rows = this.guests.map((guest) =>
        '<tr data-guest-id="' + escapeHtml(guest.id) + '">' +
        '<td><input class="input" data-field="name" aria-label="Guest name" value="' + escapeHtml(guest.name || '') + '"></td>' +
        '<td><input class="input" data-field="phone" aria-label="Phone number" value="' + escapeHtml(guest.phoneE164) + '"></td>' +
        '<td><div class="guest-row-actions">' +
        '<button class="btn btn-small" type="button" data-action="save">Save</button>' +
        '<button class="btn btn-small" type="button" data-action="remove">Remove</button>' +
        '</div></td></tr>'
      ).join('');
      const more = this.guestTotal > this.guests.length
        ? '<p class="hint">Showing the first ' + this.guests.length + ' of ' + this.guestTotal + '.</p>'
        : '';
      return '<section class="card" aria-labelledby="guest-table-title">' +
        '<h2 id="guest-table-title" class="sub">Guests on this event</h2>' +
        '<form id="guest-add" class="inline-form"><input class="input" id="add-name" placeholder="Name" aria-label="New guest name">' +
        '<input class="input" id="add-phone" placeholder="Phone" aria-label="New guest phone" required>' +
        '<button class="btn" type="submit">Add guest</button></form>' +
        (rows ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th></th></tr></thead><tbody id="guest-rows">' + rows + '</tbody></table></div>' : '<p class="hint">No guests yet.</p>') +
        more + '</section>';
    }

    async refreshGuests(message) {
      await this.load();
      this.render();
      this.showStatus(message);
    }

    async addGuest() {
      const name = this.select('#add-name').value.trim();
      await this.api.post('/contacts', {
        eventId: this.state.eventId,
        name: name || undefined,
        phone: this.select('#add-phone').value.trim()
      });
      await this.refreshGuests('Guest added.');
    }

    async changeGuest(button) {
      const row = button.closest('tr');
      const path = '/contacts/' + encodeURIComponent(row.getAttribute('data-guest-id'));
      if (button.getAttribute('data-action') === 'save') {
        const name = row.querySelector('[data-field="name"]').value.trim();
        await this.api.patch(path, { name: name || null, phone: row.querySelector('[data-field="phone"]').value.trim() });
        await this.refreshGuests('Guest saved.');
      } else if (await confirmAction('Remove this guest from the event?', { title: 'Remove Guest', confirmLabel: 'Remove', destructive: true })) {
        await this.api.delete(path);
        await this.refreshGuests('Guest removed.');
      }
    }

    bindGuestTable() {
      this.select('#guest-add').addEventListener('submit', (domEvent) => {
        domEvent.preventDefault();
        this.runBusy(domEvent.target.querySelector('button'), () => this.addGuest());
      });
      const rows = this.select('#guest-rows');
      if (rows) {
        rows.addEventListener('click', (domEvent) => {
          const button = domEvent.target.closest('button');
          if (button) {
            this.runBusy(button, () => this.changeGuest(button));
          }
        });
      }
    }

    dropzoneMarkup() {
      const hiddenInput = '<input id="guest-file" class="visually-hidden" type="file" accept=".csv,text/csv">';
      if (this.selectedFile) {
        return hiddenInput +
          '<div id="guest-dropzone" class="bb-dropzone bb-dropzone--has-file">' +
          '<div class="bb-dropzone-file">' +
          '<div class="bb-dropzone-file-info">' +
          '<span class="bb-dropzone-icon" aria-hidden="true">' +
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>' +
          '</span>' +
          '<div style="min-width:0">' +
          '<div class="bb-dropzone-file-name">' + escapeHtml(this.selectedFile.name) + '</div>' +
          '<div class="bb-dropzone-file-size">' + escapeHtml(this.formatFileSize(this.selectedFile.size)) + '</div>' +
          '</div></div>' +
          '<div class="bb-dropzone-file-actions">' +
          '<button class="btn btn-small" id="guest-file-replace" type="button">Replace</button>' +
          '<button class="btn btn-small" id="guest-file-remove" type="button">Remove</button>' +
          '</div></div></div>';
      }
      return hiddenInput +
        '<div id="guest-dropzone" class="bb-dropzone" role="button" tabindex="0" aria-label="Upload Guest List CSV file">' +
        '<span class="bb-dropzone-icon" aria-hidden="true">' +
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>' +
        '</span>' +
        '<p class="bb-dropzone-title">Upload Guest List</p>' +
        '<p class="bb-dropzone-desc">Drag &amp; drop your .csv file here, or click to browse</p>' +
        '<p class="bb-dropzone-format">CSV with Name and Phone columns</p>' +
        '</div>';
    }

    template() {
      const csvCard = '<section class="card" aria-labelledby="guest-list-title">' +
        '<h2 id="guest-list-title" class="sub">' + (this.guestTotal > 0 ? 'Add more guests (optional CSV)' : 'Add guests via CSV') + '</h2>' +
        '<p class="hint">Upload a CSV with two columns: Name and Phone (country code or 10-digit Indian number). Existing guests are automatically preserved.</p>' +
        '<div id="guest-dropzone-wrap" style="margin-top:16px">' + this.dropzoneMarkup() + '</div>' +
        '<div class="field" style="margin-top:14px"><label class="label" for="guest-paste">Or paste rows</label>' +
        '<textarea id="guest-paste" class="bb-csv-textarea" rows="3" placeholder="Name,Phone&#10;Asha,9876543210"></textarea></div>' +
        '<div class="actions" style="margin-top:14px;align-items:center">' +
        '<button class="btn btn-primary" id="guest-import" type="button">Upload CSV Guests</button>' +
        '<span class="hint" id="guest-import-inline" style="margin:0" aria-live="polite"></span>' +
        '</div>' +
        '<ul class="bb-import-summary" aria-live="polite">' +
        '<li class="bb-import-stat"><span class="bb-import-stat-k">Total Guests on This Event</span><span class="bb-import-stat-v" id="guest-total">' + this.guestTotal + '</span></li>' +
        '<li class="bb-import-stat"><span class="bb-import-stat-k">Imported Now</span><span class="bb-import-stat-v" id="guest-imported">0</span></li>' +
        '<li class="bb-import-stat"><span class="bb-import-stat-k">Duplicates</span><span class="bb-import-stat-v" id="guest-duplicates">0</span></li>' +
        '<li class="bb-import-stat"><span class="bb-import-stat-k">Rows With Errors</span><span class="bb-import-stat-v" id="guest-errors">0</span></li>' +
        '</ul>' +
        '<div class="note" id="guest-error-list" style="margin-top:12px"></div>' +
        '</section>';

      const bodyCards = this.guestTotal > 0
        ? this.guestTableMarkup() + csvCard
        : csvCard + this.guestTableMarkup();

      return bodyCards +
        '<footer class="foot"><div class="foot-text">Guests <strong id="guest-ready-label">' + this.guestTotal + ' on this event</strong></div>' +
        '<div class="actions"><a class="btn" href="/event">Back</a>' +
        '<button class="btn btn-primary" id="guest-next" type="button"' + (this.guestTotal === 0 ? ' disabled' : '') + '>Continue to voice</button></div></footer>';
    }

    updateDropzoneUI() {
      const wrap = this.select('#guest-dropzone-wrap');
      if (!wrap) {
        return;
      }
      wrap.innerHTML = this.dropzoneMarkup();
      this.bindDropzone();
    }

    bindDropzone() {
      const fileInput = this.select('#guest-file');
      const dropzone = this.select('#guest-dropzone');
      if (!fileInput || !dropzone) {
        return;
      }

      fileInput.addEventListener('change', (domEvent) => {
        this.readSelectedFile(domEvent.target.files[0]);
      });

      if (!this.selectedFile) {
        dropzone.addEventListener('click', () => {
          fileInput.click();
        });
        dropzone.addEventListener('keydown', (domEvent) => {
          if (domEvent.key === 'Enter' || domEvent.key === ' ') {
            domEvent.preventDefault();
            fileInput.click();
          }
        });
        ['dragenter', 'dragover'].forEach((eventName) => {
          dropzone.addEventListener(eventName, (domEvent) => {
            domEvent.preventDefault();
            domEvent.stopPropagation();
            dropzone.classList.add('bb-dropzone--active');
          });
        });
        dropzone.addEventListener('dragleave', (domEvent) => {
          domEvent.preventDefault();
          domEvent.stopPropagation();
          if (!dropzone.contains(domEvent.relatedTarget)) {
            dropzone.classList.remove('bb-dropzone--active');
          }
        });
        dropzone.addEventListener('drop', (domEvent) => {
          domEvent.preventDefault();
          domEvent.stopPropagation();
          dropzone.classList.remove('bb-dropzone--active');
          const files = domEvent.dataTransfer && domEvent.dataTransfer.files;
          if (files && files[0]) {
            this.readSelectedFile(files[0]);
          }
        });
      } else {
        const replaceBtn = this.select('#guest-file-replace');
        const removeBtn = this.select('#guest-file-remove');
        if (replaceBtn) {
          replaceBtn.addEventListener('click', (domEvent) => {
            domEvent.stopPropagation();
            fileInput.click();
          });
        }
        if (removeBtn) {
          removeBtn.addEventListener('click', (domEvent) => {
            domEvent.stopPropagation();
            this.clearSelectedFile();
          });
        }
      }
    }

    bindEvents() {
      this.bindGuestTable();
      this.bindDropzone();
      this.select('#guest-import').addEventListener('click', (domEvent) => {
        if (this.isImporting) {
          return;
        }
        this.runBusy(domEvent.currentTarget, () => this.importGuests(domEvent.currentTarget));
      });
      this.select('#guest-next').addEventListener('click', () => {
        window.location.href = '/voice';
      });
    }

    clearSelectedFile() {
      this.selectedFile = null;
      const fileInput = this.select('#guest-file');
      if (fileInput) {
        fileInput.value = '';
      }
      const paste = this.select('#guest-paste');
      if (paste) {
        paste.value = '';
      }
      this.setText('#guest-import-inline', '');
      this.updateDropzoneUI();
    }

    readSelectedFile(file) {
      if (!file) {
        return;
      }
      const fileName = String(file.name || '').toLowerCase();
      const fileType = String(file.type || '').toLowerCase();
      const isCsvLike = fileName.endsWith('.csv') || fileType === 'text/csv' || fileType === 'application/vnd.ms-excel' || fileType === 'text/plain';
      if (!isCsvLike) {
        const msg = 'Please select a .csv file with Name and Phone columns.';
        this.showError(msg);
        this.setText('#guest-import-inline', msg);
        this.notifyToast(msg, 'error');
        return;
      }

      this.selectedFile = file;
      this.setText('#guest-import-inline', '');
      this.updateDropzoneUI();

      const reader = new FileReader();
      reader.onload = () => {
        const paste = this.select('#guest-paste');
        if (paste) {
          paste.value = String(reader.result);
        }
      };
      reader.onerror = () => {
        const msg = 'Could not read the selected CSV file.';
        this.showError(msg);
        this.setText('#guest-import-inline', msg);
        this.notifyToast(msg, 'error');
      };
      reader.readAsText(file);
    }

    async importGuests(button) {
      if (this.isImporting) {
        return;
      }
      const pastedText = this.select('#guest-paste').value.trim();
      if (!pastedText) {
        const msg = 'Choose a CSV file or paste rows first.';
        this.showError(msg);
        this.setText('#guest-import-inline', msg);
        this.notifyToast(msg, 'error');
        return;
      }

      this.isImporting = true;
      this.setText('#guest-import-inline', '');
      if (button) {
        button.textContent = 'Uploading...';
        button.setAttribute('aria-busy', 'true');
      }

      try {
        const envelope = await this.api.post('/contacts/import', {
          eventId: this.state.eventId,
          csvText: withCsvHeaderRow(pastedText)
        });
        const result = envelope.data;

        /* Reloading redraws the page, including the guest table and the totals. */
        this.selectedFile = null;
        await this.load();
        this.render();
        this.setText('#guest-imported', String(result.importedCount));
        this.setText('#guest-duplicates', String(result.duplicateCount));
        this.setText('#guest-errors', String(result.errorCount));
        this.renderImportErrors(result.errors || []);
        const summaryMsg = 'Imported ' + result.importedCount + ' guest' + (result.importedCount === 1 ? '' : 's') +
          (result.duplicateCount ? ' (' + result.duplicateCount + ' duplicate' + (result.duplicateCount === 1 ? '' : 's') + ')' : '') + '.';
        this.setText('#guest-import-inline', summaryMsg);
        this.showStatus(summaryMsg);
        this.notifyToast(summaryMsg, result.errorCount > 0 ? 'warning' : 'success');
      } catch (error) {
        const errMsg = error && error.message ? error.message : 'Could not import guests.';
        this.setText('#guest-import-inline', errMsg);
        this.notifyToast(errMsg, 'error');
        throw error;
      } finally {
        this.isImporting = false;
        const currentBtn = this.select('#guest-import');
        if (currentBtn) {
          currentBtn.textContent = 'Upload CSV Guests';
          currentBtn.removeAttribute('aria-busy');
        }
      }
    }

    renderImportErrors(errors) {
      const errorList = this.select('#guest-error-list');
      const visibleErrors = errors.slice(0, 10).map((error) =>
        'Row ' + escapeHtml(error.row) + ': ' + escapeHtml(error.reason)
      );
      if (errors.length > visibleErrors.length) {
        visibleErrors.push('…and ' + (errors.length - visibleErrors.length) + ' more');
      }
      errorList.innerHTML = visibleErrors.join('<br>');
    }
  }

  class VoicePickerPage extends WorkflowPage {
    constructor(context) {
      super(context, 1, true);
      this.audioPlayer = new Audio();
      this.voices = [];
      this.savedVoices = [];
      this.catalogVoices = [];
      this.compat = null;
      this.selectedProvider = 'sarvam';
      this.selectedModel = 'bulbul:v4-flash';
      this.previewAbortController = null;
      this.currentObjectUrl = null;
      this.previewState = {
        status: 'idle',
        speakerId: null,
        languageCode: null,
        errorSpeakerId: null,
        errorMessage: null
      };
      this.bindAudioEvents();
    }

    bindAudioEvents() {
      this.audioPlayer.addEventListener('playing', () => {
        if (this.previewState.speakerId) {
          this.previewState.status = 'playing';
          this.updatePreviewUI();
        }
      });
      this.audioPlayer.addEventListener('pause', () => {
        if (this.previewState.status === 'playing' && !this.audioPlayer.ended) {
          this.previewState.status = 'idle';
          this.previewState.speakerId = null;
          this.previewState.languageCode = null;
          this.revokeObjectUrl();
          this.updatePreviewUI();
        }
      });
      this.audioPlayer.addEventListener('ended', () => {
        this.stopPreview(true);
      });
      this.audioPlayer.addEventListener('error', () => {
        if (this.previewState.status !== 'idle') {
          const speakerId = this.previewState.speakerId;
          this.stopPreview(true);
          this.previewState.errorSpeakerId = speakerId;
          this.previewState.errorMessage = 'Could not play the audio sample.';
          this.updatePreviewUI();
          this.showError('Could not play the audio sample.');
        }
      });
    }

    revokeObjectUrl() {
      if (this.currentObjectUrl) {
        URL.revokeObjectURL(this.currentObjectUrl);
        this.currentObjectUrl = null;
      }
    }

    stopPreview(keepError) {
      if (this.previewAbortController) {
        this.previewAbortController.abort();
        this.previewAbortController = null;
      }
      this.audioPlayer.pause();
      this.revokeObjectUrl();
      this.previewState.status = 'idle';
      this.previewState.speakerId = null;
      this.previewState.languageCode = null;
      if (!keepError) {
        this.previewState.errorSpeakerId = null;
        this.previewState.errorMessage = null;
      }
      this.updatePreviewUI();
    }

    findVoiceBySpeakerId(speakerId) {
      return this.voices.find((v) => String(v.speakerId).toLowerCase() === String(speakerId || '').toLowerCase()) || null;
    }

    previewLanguageShort(languageCode) {
      return languageCode === 'en-IN' ? 'English' : 'Hindi';
    }

    updatePreviewUI() {
      const state = this.previewState;
      const statusEl = this.select('#voice-preview-status');
      if (statusEl) {
        const langLabel = this.previewLanguageShort(state.languageCode);
        if (state.status === 'loading') {
          statusEl.className = 'bb-voice-status is-active';
          statusEl.textContent = 'Loading ' + langLabel + '…';
        } else if (state.status === 'playing') {
          statusEl.className = 'bb-voice-status is-active';
          statusEl.textContent = 'Playing ' + langLabel;
        } else {
          statusEl.className = 'bb-voice-status';
          statusEl.textContent = 'Hindi · English';
        }
      }

      const buttons = this.body ? this.body.querySelectorAll('.bb-sample-btn') : [];
      for (let i = 0; i < buttons.length; i += 1) {
        const btn = buttons[i];
        const btnSpeaker = btn.getAttribute('data-preview-speaker');
        const btnLang = btn.getAttribute('data-preview-lang');
        const shortLang = this.previewLanguageShort(btnLang);
        const isCurrent = state.speakerId === btnSpeaker && state.languageCode === btnLang;

        btn.classList.remove('is-loading', 'is-playing');
        btn.removeAttribute('aria-busy');
        if (isCurrent && state.status === 'loading') {
          btn.classList.add('is-loading');
          btn.setAttribute('aria-busy', 'true');
          btn.innerHTML = '<span class="bb-spinner" aria-hidden="true"></span><span>Loading ' + shortLang + '…</span>';
        } else if (isCurrent && state.status === 'playing') {
          btn.classList.add('is-playing');
          btn.innerHTML = STOP_ICON_MARKUP + '<span>Playing ' + shortLang + ' · Stop</span>';
        } else {
          btn.innerHTML = PLAY_ICON_MARKUP + '<span>Play ' + shortLang + '</span>';
        }
      }

      const errorBoxes = this.body ? this.body.querySelectorAll('.bb-voice-card-error') : [];
      for (let j = 0; j < errorBoxes.length; j += 1) {
        const box = errorBoxes[j];
        const boxSpeaker = box.getAttribute('data-error-speaker');
        if (state.errorSpeakerId && state.errorSpeakerId === boxSpeaker && state.errorMessage) {
          box.textContent = state.errorMessage;
          box.hidden = false;
        } else {
          box.textContent = '';
          box.hidden = true;
        }
      }
    }

    languageCode() {
      return this.state.languageCode || DEFAULT_LANGUAGE_CODE;
    }

    async load() {
      const [allVoices, compatEnvelope] = await Promise.all([
        this.api.listVoices(this.languageCode()),
        this.api.get(
          '/voices/compatibility?provider=' +
            encodeURIComponent(this.selectedProvider) +
            '&modelId=' +
            encodeURIComponent(this.selectedModel) +
            '&languageCode=' +
            encodeURIComponent(this.languageCode())
        ).catch(() => null),
      ]);
      const compat = compatEnvelope && compatEnvelope.data ? compatEnvelope.data : compatEnvelope;
      this.compat = compat;
      this.savedVoices = allVoices;
      this.catalogVoices = (compat && compat.compatibleVoices ? compat.compatibleVoices : []);
      const savedBySpeaker = new Map(allVoices.map((v) => [String(v.speakerId || '').toLowerCase(), v]));
      const catalogMeta = new Map(SARVAM_SPEAKER_CATALOG.map((c) => [c.voiceId, c]));

      if (this.catalogVoices.length > 0) {
        this.voices = this.catalogVoices.map((entry) => {
          const key = String(entry.voiceId || '').toLowerCase();
          const existing = savedBySpeaker.get(key);
          const meta = catalogMeta.get(key) || {};
          return {
            id: existing ? existing.id : 'catalog:' + entry.voiceId,
            dbId: existing ? existing.id : null,
            name: entry.displayName || meta.displayName || entry.voiceId,
            speakerId: entry.voiceId,
            gender: entry.gender || meta.gender || 'other',
            status: entry.status,
            primaryLanguage: entry.primaryLanguage,
            style: entry.style || meta.style || '',
          };
        });
      } else {
        this.voices = SARVAM_SPEAKER_CATALOG.map((entry) => {
          const existing = savedBySpeaker.get(entry.voiceId);
          return {
            id: existing ? existing.id : 'catalog:' + entry.voiceId,
            dbId: existing ? existing.id : null,
            name: existing ? existing.name : entry.displayName,
            speakerId: entry.voiceId,
            gender: entry.gender,
            status: 'active',
            primaryLanguage: 'hi-IN',
            style: entry.style,
          };
        });
      }
    }

    async reloadVoices() {
      this.stopPreview();
      await this.load();
      this.render();
    }

    renderSpeakerCard(voice) {
      const genderLower = String(voice.gender || '').toLowerCase();
      const genderLabel = genderLower === 'male' ? 'Male' : genderLower === 'female' ? 'Female' : capitalize(voice.gender || 'Speaker');
      const genderPillClass = genderLower === 'male' ? 'bb-pill bb-pill-male' : genderLower === 'female' ? 'bb-pill bb-pill-female' : 'bb-pill';
      const styleMarkup = voice.style
        ? '<span class="bb-pill bb-pill-style">' + escapeHtml(capitalize(voice.style)) + '</span>'
        : '';

      const statusText = this.previewState.status === 'loading' && this.previewState.speakerId === voice.speakerId
        ? 'Loading ' + this.previewLanguageShort(this.previewState.languageCode) + '…'
        : this.previewState.status === 'playing' && this.previewState.speakerId === voice.speakerId
          ? 'Playing ' + this.previewLanguageShort(this.previewState.languageCode)
          : 'Hindi · English';

      return '<div class="bb-voice-card" data-voice-id="' + escapeHtml(voice.id) + '" data-speaker-id="' + escapeHtml(voice.speakerId) + '">' +
        '<div class="bb-voice-card-head">' +
        '<div class="bb-voice-card-title">' +
        '<strong class="bb-voice-card-name">' + escapeHtml(capitalize(voice.name)) + '</strong>' +
        '<div class="bb-voice-card-pills">' +
        '<span class="' + genderPillClass + '">' + escapeHtml(genderLabel) + '</span>' +
        styleMarkup +
        '</div></div>' +
        '<span class="bb-voice-status" id="voice-preview-status" aria-live="polite">' + escapeHtml(statusText) + '</span>' +
        '</div>' +
        '<div class="bb-voice-actions">' +
        '<button type="button" class="bb-sample-btn" data-preview-speaker="' + escapeHtml(voice.speakerId) + '" data-preview-lang="hi-IN">' +
        PLAY_ICON_MARKUP + '<span>Play Hindi</span></button>' +
        '<button type="button" class="bb-sample-btn" data-preview-speaker="' + escapeHtml(voice.speakerId) + '" data-preview-lang="en-IN">' +
        PLAY_ICON_MARKUP + '<span>Play English</span></button>' +
        '</div>' +
        '<div class="bb-voice-card-error" data-error-speaker="' + escapeHtml(voice.speakerId) + '" role="alert" hidden></div>' +
        '</div>';
    }

    template() {
      const hasVoices = this.voices.length > 0;
      const languageOptions = LANGUAGE_OPTIONS
        .map((option) => '<option value="' + option.code + '"' + (option.code === this.languageCode() ? ' selected' : '') + '>' + option.label + '</option>')
        .join('');

      const maleVoices = this.voices.filter((v) => String(v.gender || '').toLowerCase() === 'male');
      const femaleVoices = this.voices.filter((v) => String(v.gender || '').toLowerCase() === 'female');
      const otherVoices = this.voices.filter((v) => {
        const g = String(v.gender || '').toLowerCase();
        return g !== 'male' && g !== 'female';
      });
      const renderGroup = (label, list) =>
        list.length
          ? '<optgroup label="' + label + '">' +
            list.map((v) => '<option value="' + escapeHtml(v.id) + '">' + escapeHtml(capitalize(v.name)) + '</option>').join('') +
            '</optgroup>'
          : '';
      const voiceOptions =
        renderGroup('Male Speakers', maleVoices) +
        renderGroup('Female Speakers', femaleVoices) +
        renderGroup('Speakers', otherVoices);

      const scopedStyles =
        '<style>' +
        '.bb-pill{display:inline-flex;align-items:center;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600;line-height:18px;border:1px solid #e6e6e6;background:#ffffff;color:#111113;}' +
        '.bb-pill-male{background:#f4f5f7;border-color:#d8dce2;color:#111113;}' +
        '.bb-pill-female{background:#fdf2f4;border-color:#e9c7ce;color:#721C2A;}' +
        '.bb-pill-style{background:#ffffff;border-color:#e6e6e6;color:#6b6b6b;font-weight:500;}' +
        '.bb-selected-voice-wrap{margin-top:16px;}' +
        '.bb-voice-card{display:flex;flex-direction:column;gap:14px;padding:18px 20px;border:1px solid #e6e6e6;border-radius:12px;background:#fafafa;color:#111113;}' +
        '.bb-voice-card-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;}' +
        '.bb-voice-card-title{display:flex;align-items:center;flex-wrap:wrap;gap:10px;}' +
        '.bb-voice-card-name{font-size:17px;line-height:22px;font-weight:600;color:#111113;}' +
        '.bb-voice-card-pills{display:flex;flex-wrap:wrap;gap:6px;}' +
        '.bb-voice-status{font-size:13px;font-weight:500;color:#6b6b6b;}' +
        '.bb-voice-status.is-active{color:#721C2A;font-weight:600;}' +
        '.bb-voice-actions{display:flex;flex-wrap:wrap;gap:10px;}' +
        '.bb-sample-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:38px;padding:0 16px;border-radius:8px;border:1px solid #d6d6d6;background:#ffffff;color:#111113;font-size:13.5px;font-weight:500;font-family:inherit;cursor:pointer;transition:border-color .15s,background-color .15s,color .15s;}' +
        '.bb-sample-btn svg{flex-shrink:0;}' +
        '.bb-sample-btn:hover{border-color:#721C2A;color:#721C2A;background:#fdf8f9;}' +
        '.bb-sample-btn.is-loading{border-color:#721C2A;background:#fdf6f7;color:#721C2A;}' +
        '.bb-sample-btn.is-playing{border-color:#721C2A;background:#721C2A;color:#ffffff;}' +
        '.bb-sample-btn.is-playing:hover{background:#5c1622;border-color:#5c1622;color:#ffffff;}' +
        '.bb-voice-card-error{font-size:12.5px;line-height:18px;color:#721C2A;background:#fdf2f4;border:1px solid #e9c7ce;border-radius:8px;padding:8px 12px;}' +
        '.bb-spinner{width:14px;height:14px;border:2px solid rgba(114,28,42,0.25);border-top-color:#721C2A;border-radius:50%;display:inline-block;flex-shrink:0;animation:bb-spin .7s linear infinite;}' +
        '@keyframes bb-spin{to{transform:rotate(360deg);}}' +
        '</style>';

      return scopedStyles +
        '<section class="card" aria-labelledby="language-title">' +
        '<h2 id="language-title" class="sub">Call Language</h2>' +
        '<p class="hint">Select the language your AI assistant will speak during invitation calls.</p>' +
        '<div class="field" style="margin-top:16px; max-width:320px">' +
        '<label class="label" for="language-select">Language</label>' +
        '<select id="language-select" class="select">' + languageOptions + '</select></div></section>' +
        '<section class="card" aria-labelledby="voice-title">' +
        '<h2 id="voice-title" class="sub">Voice Speaker (' + this.voices.length + ' available)</h2>' +
        '<p class="hint">Select a speaker from the dropdown to preview real Hindi or English samples.</p>' +
        '<div class="field" style="margin-top:16px; max-width:420px">' +
        '<label class="label" for="voice-select">Speaker</label>' +
        '<select id="voice-select" class="select"' + (hasVoices ? '' : ' disabled') + '>' + voiceOptions + '</select></div>' +
        '<div class="bb-selected-voice-wrap" id="selected-voice-preview"></div>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Selected: <strong id="voice-summary"></strong></div>' +
        '<div class="actions"><a class="btn" href="/guests">Back</a>' +
        '<button class="btn btn-primary" id="voice-next" type="button"' + (hasVoices ? '' : ' disabled') + '>Continue to invitation</button></div></footer>';
    }

    bindEvents() {
      const voiceSelect = this.select('#voice-select');
      if (this.voices.length > 0) {
        const savedVoice = this.voices.find((voice) =>
          voice.id === this.state.voiceProfileId ||
          (this.state.voiceName && String(voice.speakerId).toLowerCase() === String(this.state.voiceName).toLowerCase())
        );
        voiceSelect.value = savedVoice ? savedVoice.id : this.voices[0].id;
      }
      this.refreshSelection();
      this.updatePreviewUI();

      const modelSelect = this.select('#model-select');
      if (modelSelect) {
        modelSelect.addEventListener('change', (domEvent) => {
          this.selectedModel = domEvent.target.value;
          this.runBusy(domEvent.target, () => this.reloadVoices());
        });
      }
      this.select('#language-select').addEventListener('change', (domEvent) => {
        this.stopPreview();
        this.runBusy(domEvent.target, () => this.changeLanguage(domEvent.target.value));
      });
      voiceSelect.addEventListener('change', () => {
        this.stopPreview();
        this.refreshSelection();
      });

      const stopBtn = this.select('#voice-preview-stop');
      if (stopBtn) {
        stopBtn.addEventListener('click', () => this.stopPreview());
      }

      const addVoicesButton = this.select('#add-voices');
      if (addVoicesButton) {
        addVoicesButton.addEventListener('click', (domEvent) => {
          this.runBusy(domEvent.currentTarget, () => this.addSarvamVoices());
        });
      }

      this.select('#voice-next').addEventListener('click', (domEvent) => {
        this.stopPreview();
        this.runBusy(domEvent.currentTarget, () => this.confirmVoice());
      });
    }

    selectedVoice() {
      const voiceSelect = this.select('#voice-select');
      const selectedId = voiceSelect ? voiceSelect.value : null;
      return this.voices.find((voice) => voice.id === selectedId) || null;
    }

    refreshSelection() {
      const voice = this.selectedVoice();
      const previewContainer = this.select('#selected-voice-preview');
      if (previewContainer) {
        previewContainer.innerHTML = voice ? this.renderSpeakerCard(voice) : '';
        const sampleButtons = previewContainer.querySelectorAll('.bb-sample-btn');
        for (let j = 0; j < sampleButtons.length; j += 1) {
          const btn = sampleButtons[j];
          btn.addEventListener('click', (domEvent) => {
            domEvent.stopPropagation();
            const speakerId = btn.getAttribute('data-preview-speaker');
            const langCode = btn.getAttribute('data-preview-lang');
            this.playSample(speakerId, langCode);
          });
        }
        this.updatePreviewUI();
      }
      this.setText(
        '#voice-summary',
        voice ? capitalize(voice.name) + ' · ' + languageLabel(this.languageCode()) : 'None'
      );
    }

    async playSample(speakerId, languageCode) {
      const voice = this.findVoiceBySpeakerId(speakerId);
      if (!voice) {
        return;
      }

      if (
        this.previewState.status !== 'idle' &&
        this.previewState.speakerId === voice.speakerId &&
        this.previewState.languageCode === languageCode
      ) {
        this.stopPreview();
        return;
      }

      this.stopPreview();
      this.showError('');

      const controller = new AbortController();
      this.previewAbortController = controller;
      this.previewState = {
        status: 'loading',
        speakerId: voice.speakerId,
        languageCode: languageCode,
        errorSpeakerId: null,
        errorMessage: null
      };
      this.updatePreviewUI();

      const baseUrl = this.api && this.api.baseUrl ? this.api.baseUrl : DEFAULT_API_BASE_URL;

      try {
        const response = await fetch(baseUrl + '/voices/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            speakerId: voice.speakerId,
            languageCode: languageCode
          })
        });

        if (!response.ok) {
          let errMsg = 'Could not preview ' + capitalize(voice.name) + ' (' + this.previewLanguageShort(languageCode) + ').';
          try {
            const errBody = await response.json();
            if (errBody && errBody.error && errBody.error.message) {
              errMsg = errBody.error.message;
            } else if (errBody && errBody.message) {
              errMsg = errBody.message;
            }
          } catch (parseError) {
            // keep default error message
          }
          if (this.previewAbortController === controller) {
            this.previewAbortController = null;
            this.previewState = {
              status: 'idle',
              speakerId: null,
              languageCode: null,
              errorSpeakerId: voice.speakerId,
              errorMessage: errMsg
            };
            this.updatePreviewUI();
            this.showError(errMsg);
          }
          return;
        }

        const blob = await response.blob();
        if (controller.signal.aborted || this.previewAbortController !== controller) {
          return;
        }
        if (!blob || blob.size < 44) {
          throw new Error('Received empty audio sample from server.');
        }

        const objectUrl = URL.createObjectURL(blob);
        this.revokeObjectUrl();
        this.currentObjectUrl = objectUrl;
        this.audioPlayer.src = objectUrl;
        this.audioPlayer.load();

        await this.audioPlayer.play();
        if (controller.signal.aborted || this.previewAbortController !== controller) {
          this.revokeObjectUrl();
          return;
        }
        this.previewAbortController = null;
        this.previewState.status = 'playing';
        this.updatePreviewUI();
      } catch (error) {
        if (error && error.name === 'AbortError') {
          return;
        }
        if (this.previewAbortController === controller || this.previewState.speakerId === voice.speakerId) {
          const errMsg = (error && error.message) ? error.message : 'Could not play the sample for ' + capitalize(voice.name) + '.';
          this.stopPreview(true);
          this.previewState.errorSpeakerId = voice.speakerId;
          this.previewState.errorMessage = errMsg;
          this.updatePreviewUI();
          this.showError(errMsg);
        }
      }
    }

    async changeLanguage(languageCode) {
      this.saveState({ languageCode: languageCode, voiceProfileId: null, voiceName: null, voiceConfirmed: false });
      await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), { languageCode: languageCode });
      await this.reloadVoices();
    }

    missingSpeakers() {
      const existingIds = new Set(this.voices.map((voice) => voice.speakerId));
      const compatList = this.compat && this.compat.compatibleVoices ? this.compat.compatibleVoices : [];
      if (compatList.length > 0) {
        return compatList
          .map((v) => v.voiceId)
          .filter((voiceId) => !existingIds.has(voiceId));
      }
      return SARVAM_SPEAKER_NAMES.filter((speakerName) => !existingIds.has(speakerName));
    }

    /** Creates one CUSTOM voice profile per Sarvam speaker that the event does not have yet. */
    async addSarvamVoices() {
      const missingSpeakers = this.missingSpeakers();

      for (let index = 0; index < missingSpeakers.length; index += 1) {
        const speakerName = missingSpeakers[index];
        this.showStatus('Adding voice ' + (index + 1) + ' of ' + missingSpeakers.length + '…');
        await this.api.post('/voices', {
          name: capitalize(speakerName),
          provider: VOICE_PROFILE_PROVIDER,
          providerVoiceId: speakerName,
          languageCode: this.languageCode()
        });
      }

      await this.reloadVoices();
      this.showStatus('Voices are ready.');
    }

    async confirmVoice() {
      const voice = this.selectedVoice();
      if (!voice) {
        this.showError('Select a compatible voice first.');
        return;
      }

      let voiceId = voice.dbId || (String(voice.id).startsWith('catalog:') ? null : voice.id);
      if (!voiceId) {
        const created = await this.api.post('/voices', {
          name: voice.name,
          provider: this.selectedProvider,
          providerVoiceId: voice.speakerId,
          languageCode: this.languageCode(),
        });
        voiceId = created.id;
      }

      await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), {
        defaultVoiceProfileId: voiceId,
        languageCode: this.languageCode(),
        agentGender: voice.gender ? String(voice.gender).toLowerCase() : undefined
      });
      this.saveState({
        voiceProfileId: voiceId,
        voiceName: voice.speakerId,
        languageCode: this.languageCode(),
        voiceConfirmed: true,
      });
      window.location.href = '/invitation';
    }
  }

  class InvitationPage extends WorkflowPage {
    constructor(context) {
      super(context, 2, true);
    }

    async load() {
      if (!this.state.eventId) return;
      try {
        const ev = (await this.api.get('/events/' + encodeURIComponent(this.state.eventId))).data;
        if (ev && ev.scriptTemplate) {
          this.saveState({ script: ev.scriptTemplate });
        }
      } catch (e) { /* keep existing state */ }
    }

    template() {
      const savedSchedule = this.state.schedule || {};
      const scriptText = this.state.script || DEFAULT_INVITATION_SCRIPT;
      const chipMarkup = SCRIPT_TOKEN_NAMES
        .map((tokenName) => '<button class="chip" type="button" data-token="{{' + tokenName + '}}">{{' + tokenName + '}}</button>')
        .join('');
      const selectedRetries = savedSchedule.maxRetries || 2;
      const retryOptions = RETRY_OPTIONS
        .map((count) => '<option value="' + count + '"' + (count === selectedRetries ? ' selected' : '') + '>' +
          count + (count === 1 ? ' retry' : ' retries') + '</option>')
        .join('');

      return '<section class="card" aria-labelledby="script-title">' +
        '<h2 id="script-title" class="sub">Invitation content</h2>' +
        '<p class="hint">Enter your event invitation message. The AI agent uses backend-managed conversation rules and speaks your event details automatically.</p>' +
        '<div class="row2" style="margin-top:24px; grid-template-columns:minmax(0,1fr) 320px">' +
        '<div><label class="label" for="script-input">Invitation message</label>' +
        '<textarea id="script-input" class="textarea" maxlength="4000" style="margin-top:8px">' + escapeHtml(scriptText) + '</textarea>' +
        '<div class="chips" id="field-chips">' + chipMarkup + '</div></div>' +
        '<div class="phone" aria-label="Preview of the call">' +
        '<div class="bubble-tag">Preview · <span id="preview-voice">' + escapeHtml(capitalize(this.state.voiceName || '')) + '</span></div>' +
        '<div class="bubble" id="script-preview"></div>' +
        '<div class="bubble-tag">Sample values. Each guest hears their own name.</div></div></div></section>' +
        '<section class="card" aria-labelledby="schedule-title">' +
        '<h2 id="schedule-title" class="sub">Calling schedule</h2>' +
        '<div class="row2">' +
        '<div class="field"><label class="label" for="schedule-start">Start calling at</label>' +
        '<input id="schedule-start" class="input" type="datetime-local" value="' + escapeHtml(savedSchedule.scheduledStartLocal || '') + '">' +
        '<span class="hint">Leave empty to start as soon as you launch.</span></div>' +
        '<div class="field"><label class="label" for="retry-count">Retries if no answer</label>' +
        '<select id="retry-count" class="select">' + retryOptions + '</select></div></div>' +
        '<p class="note" style="margin-top:24px">Calls start by saying the caller is an assistant speaking on behalf of the host.</p>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Script <strong id="script-state">' + (this.state.scriptSaved ? 'saved' : 'not saved') + '</strong></div>' +
        '<div class="actions"><a class="btn" href="/voice">Back</a>' +
        '<button class="btn btn-primary" id="script-next" type="button">Continue to test call</button></div></footer>';
    }

    bindEvents() {
      this.renderPreview(this.select('#script-input').value);

      this.select('#script-input').addEventListener('input', (domEvent) => {
        this.renderPreview(domEvent.target.value);
        this.setText('#script-state', 'not saved');
      });
      this.select('#field-chips').addEventListener('click', (domEvent) => this.insertToken(domEvent));
      this.select('#script-next').addEventListener('click', (domEvent) => {
        this.runBusy(domEvent.currentTarget, () => this.saveScript());
      });
    }

    insertToken(domEvent) {
      const tokenText = domEvent.target.getAttribute('data-token');
      if (!tokenText) {
        return;
      }
      const scriptInput = this.select('#script-input');
      const caretPosition = scriptInput.selectionStart || scriptInput.value.length;
      scriptInput.value = scriptInput.value.slice(0, caretPosition) + tokenText + scriptInput.value.slice(caretPosition);
      scriptInput.focus();
      this.renderPreview(scriptInput.value);
      this.setText('#script-state', 'not saved');
    }

    previewValues() {
      return Object.assign({}, PREVIEW_SAMPLE_VALUES, {
        event: this.state.eventTitle || PREVIEW_SAMPLE_VALUES.event
      });
    }

    renderPreview(scriptText) {
      const previewElement = this.select('#script-preview');
      if (!previewElement) {
        return;
      }
      const values = this.previewValues();
      previewElement.innerHTML = escapeHtml(scriptText).replace(/\{\{(\w+)\}\}/g, (match, tokenName) => {
        if (values[tokenName] === undefined) {
          return match;
        }
        return '<span style="color:#721C2A;font-weight:600">' + escapeHtml(values[tokenName]) + '</span>';
      });
    }

    async saveScript() {
      const scriptText = this.select('#script-input').value.trim();
      if (!scriptText) {
        this.showError('Write the greeting before you continue.');
        return;
      }

      await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), { scriptTemplate: scriptText });
      this.saveState({
        script: scriptText,
        scriptSaved: true,
        schedule: {
          scheduledStartLocal: this.select('#schedule-start').value,
          maxRetries: Number(this.select('#retry-count').value)
        }
      });
      window.location.href = '/test-call';
    }
  }

  class TestCallPage extends WorkflowPage {
    constructor(context) {
      super(context, 3, true);
      this.guests = [];
      this.wallet = null;
      this.lastTestResult = null;
    }

    async load() {
      const [guestsRes, walletRes] = await Promise.all([
        this.api.get('/contacts?eventId=' + encodeURIComponent(this.state.eventId) + '&limit=100'),
        this.api.get('/wallet').catch(() => ({ data: null }))
      ]);
      this.guests = (guestsRes.data || []).filter((g) => g.isEligible !== false);
      this.wallet = walletRes.data || null;
    }

    template() {
      const checkedStates = this.state.testChecks || TEST_CHECK_ITEMS.map(() => false);
      const checkMarkup = TEST_CHECK_ITEMS
        .map((checkItem, index) => {
          const isChecked = checkedStates[index] ? ' checked' : '';
          return '<li><label class="check-card">' +
            '<input type="checkbox" data-check-index="' + index + '"' + isChecked + '>' +
            '<span><span class="check-title" style="display:block">' + escapeHtml(checkItem.title) + '</span>' +
            '<span class="check-desc" style="display:block">' + escapeHtml(checkItem.description) + '</span></span>' +
            '</label></li>';
        })
        .join('');

      const guestOptions = this.guests.length
        ? this.guests.map((g) =>
            '<option value="' + escapeHtml(g.id) + '">' +
            escapeHtml((g.name || 'Guest') + ' (' + (g.phoneE164 || g.phone || '') + ')') +
            '</option>'
          ).join('')
        : '<option value="">No eligible guests found</option>';

      const trial = this.wallet && this.wallet.trial;
      const isTrial = trial && !trial.hasPaidAccess;
      const trialExhausted = Boolean(isTrial && trial.remainingCredits <= 0);
      const minCost = this.wallet ? formatRupees(this.wallet.minBalancePerCallPaise || this.wallet.callPricePaise || 600) : '₹6–₹12';
      const balanceText = this.wallet ? formatRupees(this.wallet.balancePaise || 0) : '—';
      const trialNotice = isTrial
        ? (trialExhausted
            ? '<div class="alert alert-danger mt-2 mb-2" role="alert">Your 5 free trial credits are exhausted. Activate your paid wallet (minimum ₹300) to continue calling.</div>'
            : '<div class="alert alert-info mt-2 mb-2" role="status"><strong>Trial Account:</strong> ' + Number(trial.remainingCredits) + ' of ' + Number(trial.totalCredits) + ' free test call credits remaining. Only connected &amp; completed calls consume 1 credit.</div>')
        : '';

      const resultMarkup = this.lastTestResult
        ? '<div class="ok" style="display:block;margin-top:16px">' +
          '<strong>Single Test Call Result:</strong> Status <code>' + escapeHtml(this.lastTestResult.status) + '</code> · ' +
          'Provider <code>' + escapeHtml(this.lastTestResult.provider) + '</code>' +
          (this.lastTestResult.providerCallSid ? ' · SID <code>' + escapeHtml(this.lastTestResult.providerCallSid) + '</code>' : '') +
          (this.lastTestResult.durationSeconds != null ? ' · Duration ' + this.lastTestResult.durationSeconds + 's' : '') +
          ' · <a href="/results" style="text-decoration:underline">View call log &amp; transcript</a></div>'
        : '';

      return '<section class="card" aria-labelledby="phone-title">' +
        '<div class="crumb">Isolated Testing Workflow</div>' +
        '<h2 id="phone-title" class="sub" style="margin-top:6px">Single Test Call</h2>' +
        '<p class="hint">Places <strong>one isolated outbound call</strong> to one authorized test guest (no bulk campaign, no automatic retries). Paid wallet: <strong>' + escapeHtml(balanceText) + '</strong> (min ' + escapeHtml(minCost) + ' when on paid plan).</p>' +
        trialNotice +
        '<div class="field" style="margin-top:16px;max-width:420px">' +
        '<label class="label" for="test-guest">Authorized test guest</label>' +
        '<select id="test-guest" class="select">' + guestOptions + '</select></div>' +
        '<label class="check" style="margin-top:14px"><input type="checkbox" id="confirm-single-call">' +
        '<span>I confirm this will place one real paid Single Test Call to the selected guest.</span></label>' +
        '<div class="actions" style="margin-top:14px">' +
        '<button class="btn btn-primary" id="call-me-now" type="button" disabled>Place Single Test Call</button>' +
        '<a class="btn" href="/billing">Check Wallet &amp; Packages</a></div>' +
        resultMarkup + '</section>' +
        '<section class="card" aria-labelledby="webcall-title">' +
        '<div class="crumb">Browser Testing Mode · No Credits Used</div>' +
        '<h2 id="webcall-title" class="sub" style="margin-top:6px">Browser Web Call</h2>' +
        '<p class="hint" style="margin-bottom:14px">Test the exact same AI voice agent, prompt, and Sarvam audio directly in your browser without placing an Exotel call or consuming trial/wallet credits.</p>' +
        '<div class="vp-launch-bar">' +
        '<div><strong style="color:#1c1917;font-size:14px">Guest: ' + escapeHtml((this.guests[0] && this.guests[0].name) || 'Test Guest') + '</strong>' +
        '<div style="font-size:12px;color:#78716c;margin-top:2px">Voice: ' + escapeHtml(capitalize(this.state.voiceName || 'BakBak Agent')) + ' · ' + escapeHtml(languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE)) + '</div></div>' +
        '<div id="vp-start-wrap" style="display:flex;align-items:center;gap:10px">' +
        '<button class="vp-start-btn" id="start-web-call" type="button" style="width:auto;padding:0 22px;height:44px">Start Web Call</button>' +
        '</div></div>' +
        '<details id="web-call-diagnostics-wrap" style="margin-top:12px;display:none">' +
        '<summary class="hint" style="cursor:pointer;font-weight:600">Session &amp; Prompt Diagnostics</summary>' +
        '<pre id="web-call-diagnostics" style="margin-top:8px;padding:10px;background:#f4f4f6;border-radius:8px;font-size:12px;overflow:auto"></pre>' +
        '</details></section>' +
        '<div class="vp-floating" id="vp-floating" role="dialog" aria-label="BakBak.ai Virtual Phone" aria-modal="false">' +
        '<div class="vp-bezel">' +
        '<div class="vp-screen">' +
        '<div class="vp-top-bar">' +
        '<button type="button" class="vp-win-btn" id="vp-minimize-btn" aria-label="Minimize phone" title="Minimize (keeps call active)">&minus;</button>' +
        '<div class="vp-island" aria-hidden="true"></div>' +
        '<button type="button" class="vp-win-btn" id="vp-close-btn" aria-label="Close phone" title="Close">&times;</button>' +
        '</div>' +
        '<div class="vp-header">' +
        '<div class="vp-brand">BakBak.ai — Web Call</div>' +
        '<h3 class="vp-guest" id="vp-guest-name">' + escapeHtml((this.guests[0] && this.guests[0].name) || 'Test Guest') + '</h3>' +
        '<div class="vp-status" role="status" aria-live="polite"><span class="vp-dot" id="vp-status-dot"></span><span id="web-call-status">Ready to Call</span></div>' +
        '<div class="vp-timer" id="vp-timer">00:00</div>' +
        '</div>' +
        '<div class="vp-center">' +
        '<div style="display:flex;flex-direction:column;align-items:center;gap:10px">' +
        '<div class="vp-avatar-wrap">' +
        '<div class="vp-avatar-ring" id="vp-avatar-ring"></div>' +
        '<div class="vp-avatar-circle">' + escapeHtml((this.state.voiceName || 'AI').slice(0, 2).toUpperCase()) + '</div>' +
        '</div>' +
        '<div>' +
        '<div class="vp-agent-name">' + escapeHtml(capitalize(this.state.voiceName || 'BakBak Agent')) + '</div>' +
        '<div class="vp-agent-meta">' + escapeHtml(languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE)) + '</div>' +
        '</div>' +
        '</div>' +
        '<div class="vp-wave-wrap">' +
        '<div class="vp-wave" id="vp-waveform" aria-label="Audio waveform">' +
        Array.from({ length: 16 }, () => '<span class="vp-bar"></span>').join('') +
        '</div>' +
        '<div class="vp-wave-label" id="vp-wave-label">Audio idle</div>' +
        '</div>' +
        '<div class="vp-error" id="web-call-error" role="alert" style="display:none"></div>' +
        '<div class="vp-transcript-card" id="vp-transcript-card" style="display:none">' +
        '<button type="button" class="vp-transcript-toggle" id="vp-transcript-toggle" aria-expanded="false">' +
        '<span id="vp-transcript-preview" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1"></span>' +
        '<span id="vp-transcript-count" style="font-weight:600;color:#78716c;flex-shrink:0">Transcript</span>' +
        '</button>' +
        '<div class="vp-transcript-list" id="web-call-transcript" style="display:none"></div>' +
        '</div>' +
        '<div class="vp-summary" id="vp-summary" style="display:none">' +
        '<div><strong style="color:#1c1917">Session Summary</strong><div id="vp-summary-reason" style="font-size:11px;color:#78716c"></div></div>' +
        '<div style="text-align:right"><strong id="vp-summary-dur" style="color:#1c1917">00:00</strong><div id="vp-summary-turns" style="font-size:11px;color:#78716c">0 turns</div></div>' +
        '</div>' +
        '</div>' +
        '<div style="width:100%">' +
        '<div class="vp-controls" id="vp-active-controls" style="display:none">' +
        '<div class="vp-ctrl-col">' +
        '<button class="vp-ctrl-btn" id="mute-web-call" type="button" aria-pressed="false" aria-label="Mute microphone">' +
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>' +
        '</button><span class="vp-ctrl-label" id="vp-mute-label">Mute</span>' +
        '</div>' +
        '<div class="vp-ctrl-col">' +
        '<button class="vp-end-btn" id="end-web-call" type="button" aria-label="Hang up call">' +
        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="23" y1="1" x2="1" y2="23"/></svg>' +
        '</button><span class="vp-ctrl-label" style="color:#b91c1c;font-weight:600">End</span>' +
        '</div>' +
        '<div class="vp-ctrl-col" id="vp-speaker-col">' +
        '<button class="vp-ctrl-btn" id="speaker-web-call" type="button" aria-pressed="true" aria-label="Mute speaker">' +
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>' +
        '</button><span class="vp-ctrl-label" id="vp-speaker-label">Speaker</span>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div></div></div>' +
        '<button type="button" class="vp-minimized-pill" id="vp-minimized-pill" aria-label="Reopen active Web Call">' +
        '<span class="vp-pill-dot" aria-hidden="true"></span>' +
        '<span id="vp-pill-label">Web Call Active · 00:00</span>' +
        '</button>' +
        '<section class="card" aria-labelledby="checks-title">' +
        '<h2 id="checks-title" class="sub">What the test checks</h2>' +
        '<p class="hint">Tick each check once verified.</p>' +
        '<ul class="checks">' + checkMarkup + '</ul>' +
        '<p class="ok" id="checks-count" aria-live="polite"></p></section>' +
        '<footer class="foot"><div class="foot-text">Voice <strong>' +
        escapeHtml(capitalize(this.state.voiceName || 'not chosen')) + '</strong> · ' +
        escapeHtml(languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE)) + '</div>' +
        '<div class="actions"><a class="btn" href="/invitation">Back</a>' +
        '<button class="btn btn-primary" id="continue-to-launch" type="button" disabled>Continue to launch</button></div></footer>';
    }

    bindEvents() {
      this.tallyChecks();
      this.body.querySelectorAll('[data-check-index]').forEach((checkbox) => {
        checkbox.addEventListener('change', () => this.tallyChecks());
      });

      const confirmSingle = this.select('#confirm-single-call');
      const guestSelect = this.select('#test-guest');
      const callBtn = this.select('#call-me-now');
      const syncCallBtn = () => {
        callBtn.disabled = !(confirmSingle && confirmSingle.checked && guestSelect && guestSelect.value);
      };
      if (confirmSingle) confirmSingle.addEventListener('change', syncCallBtn);
      if (guestSelect) guestSelect.addEventListener('change', syncCallBtn);
      syncCallBtn();

      if (callBtn) {
        callBtn.addEventListener('click', () => {
          const trial = this.wallet && this.wallet.trial;
          const hasTrialCredits = Boolean(trial && Number(trial.remainingCredits) > 0);
          if (
            this.wallet &&
            this.currentUser &&
            !this.currentUser.isInternalTeam &&
            !this.currentUser.topupVerified &&
            !this.currentUser.isSuperAdmin &&
            !hasTrialCredits &&
            window.BakbakTopupModal
          ) {
            window.BakbakTopupModal.showContextual(
              'Minimum wallet balance of ₹300 is required to start calling. Top up your wallet to unlock telephony features.'
            );
            return;
          }
          this.runBusy(callBtn, async () => {
            try {
              const env = await this.api.post('/calls/test', {
                eventId: this.state.eventId,
                guestId: guestSelect.value,
                confirmPaidCall: true
              });
              this.lastTestResult = env.data;
              const walletRes = await this.api.get('/wallet').catch(() => ({ data: null }));
              if (walletRes && walletRes.data) {
                this.wallet = walletRes.data;
              }
              this.render();
              this.bindEvents();
              this.showStatus('Single Test Call dispatched (' + env.data.status + ').');
            } catch (err) {
              if (err && (err.code === 'TOPUP_REQUIRED' || err.code === 'TRIAL_EXHAUSTED') && window.BakbakTopupModal) {
                window.BakbakTopupModal.showContextual(err.message);
                return;
              }
              throw err;
            }
          });
        });
      }

      const startWebBtn = this.select('#start-web-call');
      const muteWebBtn = this.select('#mute-web-call');
      const endWebBtn = this.select('#end-web-call');
      const speakerWebBtn = this.select('#speaker-web-call');
      const speakerCol = this.select('#vp-speaker-col');
      const muteLabel = this.select('#vp-mute-label');
      const speakerLabel = this.select('#vp-speaker-label');
      const startWrap = this.select('#vp-start-wrap');
      const activeControls = this.select('#vp-active-controls');
      const webStatusEl = this.select('#web-call-status');
      const statusDotEl = this.select('#vp-status-dot');
      const timerEl = this.select('#vp-timer');
      const avatarRingEl = this.select('#vp-avatar-ring');
      const waveformEl = this.select('#vp-waveform');
      const waveLabelEl = this.select('#vp-wave-label');
      const guestNameEl = this.select('#vp-guest-name');
      const webErrEl = this.select('#web-call-error');
      const transcriptCard = this.select('#vp-transcript-card');
      const transcriptToggle = this.select('#vp-transcript-toggle');
      const transcriptPreview = this.select('#vp-transcript-preview');
      const transcriptCount = this.select('#vp-transcript-count');
      const webTranscriptEl = this.select('#web-call-transcript');
      const summaryEl = this.select('#vp-summary');
      const summaryReasonEl = this.select('#vp-summary-reason');
      const summaryDurEl = this.select('#vp-summary-dur');
      const summaryTurnsEl = this.select('#vp-summary-turns');
      const webDiagWrap = this.select('#web-call-diagnostics-wrap');
      const webDiagEl = this.select('#web-call-diagnostics');
      const floatingPhone = this.select('#vp-floating');
      const minimizePhoneBtn = this.select('#vp-minimize-btn');
      const closePhoneBtn = this.select('#vp-close-btn');
      const minimizedPill = this.select('#vp-minimized-pill');
      const pillLabel = this.select('#vp-pill-label');
      let webSessionCtrl = null;
      let timerHandle = null;
      let durationSecs = 0;
      let transcriptTurns = 0;
      let transcriptExpanded = false;
      const diagState = {};

      const openFloatingPhone = () => {
        if (floatingPhone) floatingPhone.classList.add('vp-open');
        if (minimizedPill) minimizedPill.classList.remove('vp-pill-visible');
      };
      const minimizeFloatingPhone = () => {
        if (floatingPhone) floatingPhone.classList.remove('vp-open');
        if (minimizedPill && webSessionCtrl) {
          minimizedPill.classList.add('vp-pill-visible');
        }
      };
      if (minimizePhoneBtn) minimizePhoneBtn.addEventListener('click', minimizeFloatingPhone);
      if (closePhoneBtn) closePhoneBtn.addEventListener('click', minimizeFloatingPhone);
      if (minimizedPill) minimizedPill.addEventListener('click', openFloatingPhone);

      const formatSecs = (secs) => {
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      };

      const syncGuestHeading = () => {
        if (!guestNameEl || !guestSelect) return;
        const opt = guestSelect.options[guestSelect.selectedIndex];
        const raw = opt ? opt.textContent || '' : '';
        const clean = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
        guestNameEl.textContent = clean || 'Test Guest';
      };
      if (guestSelect) {
        guestSelect.addEventListener('change', syncGuestHeading);
        syncGuestHeading();
      }

      if (transcriptToggle && webTranscriptEl) {
        transcriptToggle.addEventListener('click', () => {
          transcriptExpanded = !transcriptExpanded;
          transcriptToggle.setAttribute('aria-expanded', String(transcriptExpanded));
          webTranscriptEl.style.display = transcriptExpanded ? 'flex' : 'none';
          if (transcriptPreview) transcriptPreview.style.display = transcriptExpanded ? 'none' : 'inline';
          if (transcriptCount) {
            transcriptCount.textContent = transcriptExpanded ? 'Hide' : 'Transcript (' + transcriptTurns + ')';
          }
        });
      }

      const updatePhaseVisuals = (statusText) => {
        if (webStatusEl) webStatusEl.textContent = statusText;
        const lower = String(statusText || '').toLowerCase();
        let ringCls = 'vp-avatar-ring';
        let dotColor = '#78716c';
        if (lower.includes('agent speaking')) {
          ringCls += ' vp-ring-speaking';
          dotColor = '#721c2a';
        } else if (lower.includes('waiting')) {
          ringCls += ' vp-ring-waiting';
          dotColor = '#15803d';
        } else if (lower.includes('listening') || lower.includes('connected')) {
          ringCls += ' vp-ring-listening';
          dotColor = '#15803d';
        } else if (lower.includes('connecting') || lower.includes('initializing') || lower.includes('requesting')) {
          ringCls += ' vp-ring-connecting';
          dotColor = '#b45309';
        } else if (lower.includes('muted')) {
          dotColor = '#dc2626';
        }
        if (avatarRingEl) avatarRingEl.className = ringCls;
        if (statusDotEl) statusDotEl.style.background = dotColor;
      };

      const resetWaveform = (msg) => {
        if (waveformEl) {
          Array.from(waveformEl.children).forEach((bar) => {
            bar.style.height = '4px';
            bar.style.background = '#d6d3d1';
            bar.style.opacity = '0.55';
          });
        }
        if (waveLabelEl) waveLabelEl.textContent = msg || 'Audio idle';
      };

      if (startWebBtn && window.BakbakWebCall) {
        const setWebButtons = (active) => {
          startWebBtn.disabled = active;
          if (startWrap) startWrap.style.display = active ? 'none' : 'flex';
          if (activeControls) activeControls.style.display = active ? 'flex' : 'none';
          if (muteWebBtn) muteWebBtn.disabled = !active;
          if (endWebBtn) endWebBtn.disabled = !active;
        };
        const appendTranscript = (role, text) => {
          transcriptTurns += 1;
          if (transcriptCard) transcriptCard.style.display = 'block';
          if (transcriptPreview) {
            transcriptPreview.innerHTML = '<strong>' + (role === 'assistant' ? 'AI' : 'You') + ':</strong> ' + escapeHtml(text);
          }
          if (transcriptCount) {
            transcriptCount.textContent = transcriptExpanded ? 'Hide' : 'Transcript (' + transcriptTurns + ')';
          }
          if (!webTranscriptEl) return;
          const line = document.createElement('div');
          line.className = role === 'assistant' ? 'vp-msg-ai' : 'vp-msg-user';
          line.textContent = text;
          webTranscriptEl.appendChild(line);
          webTranscriptEl.scrollTop = webTranscriptEl.scrollHeight;
        };

        startWebBtn.addEventListener('click', async () => {
          openFloatingPhone();
          if (webErrEl) {
            webErrEl.textContent = '';
            webErrEl.style.display = 'none';
          }
          if (summaryEl) summaryEl.style.display = 'none';
          if (transcriptCard) transcriptCard.style.display = 'none';
          if (webTranscriptEl) {
            webTranscriptEl.innerHTML = '';
            webTranscriptEl.style.display = 'none';
          }
          transcriptExpanded = false;
          transcriptTurns = 0;
          durationSecs = 0;
          if (timerEl) timerEl.textContent = '00:00';
          if (pillLabel) pillLabel.textContent = 'Web Call Active · 00:00';
          if (timerHandle) clearInterval(timerHandle);
          timerHandle = setInterval(() => {
            durationSecs += 1;
            const formatted = formatSecs(durationSecs);
            if (timerEl) timerEl.textContent = formatted;
            if (pillLabel) pillLabel.textContent = 'Web Call Active · ' + formatted;
          }, 1000);

          setWebButtons(true);
          updatePhaseVisuals('Connecting');
          try {
            webSessionCtrl = await window.BakbakWebCall.startSession({
              eventId: this.state.eventId,
              guestId: (guestSelect && guestSelect.value) || null,
              onStatus: (s) => updatePhaseVisuals(s),
              onTranscript: (entry) => appendTranscript(entry.role, entry.text),
              onAudioLevel: (lvl) => {
                if (!waveformEl) return;
                const bars = Array.isArray(lvl && lvl.bars) ? lvl.bars : [];
                const src = (lvl && lvl.source) || 'idle';
                const color = src === 'agent' ? '#721c2a' : src === 'guest' ? '#1c1917' : '#d6d3d1';
                Array.from(waveformEl.children).forEach((bar, i) => {
                  const v = Math.max(0, Math.min(1, Number(bars[i] || 0)));
                  bar.style.height = Math.round(4 + v * 28) + 'px';
                  bar.style.background = color;
                  bar.style.opacity = src === 'idle' ? '0.55' : String(0.45 + v * 0.55);
                });
                if (waveLabelEl) {
                  waveLabelEl.textContent = src === 'agent' ? 'Agent speaking' : src === 'guest' ? 'You speaking' : 'Listening';
                  waveLabelEl.style.color = src === 'agent' ? '#721c2a' : src === 'guest' ? '#1c1917' : '#78716c';
                }
              },
              onState: (st) => {
                Object.assign(diagState, st);
                if (webDiagEl) webDiagEl.textContent = JSON.stringify(diagState, null, 2);
              },
              onDiagnostics: (d) => {
                Object.assign(diagState, d);
                if (webDiagWrap) webDiagWrap.style.display = 'block';
                if (webDiagEl) webDiagEl.textContent = JSON.stringify(diagState, null, 2);
              },
              onError: (msg) => {
                if (webErrEl) {
                  webErrEl.textContent = msg;
                  webErrEl.style.display = 'block';
                }
              },
              onEnded: (reason) => {
                if (timerHandle) {
                  clearInterval(timerHandle);
                  timerHandle = null;
                }
                webSessionCtrl = null;
                setWebButtons(false);
                if (minimizedPill) minimizedPill.classList.remove('vp-pill-visible');
                startWebBtn.textContent = 'Start New Web Call';
                if (muteWebBtn) muteWebBtn.setAttribute('aria-pressed', 'false');
                if (muteLabel) muteLabel.textContent = 'Mute';
                updatePhaseVisuals('Call Ended');
                resetWaveform('Audio stopped');
                if (summaryEl) summaryEl.style.display = 'flex';
                if (summaryReasonEl) summaryReasonEl.textContent = 'Ended: ' + reason;
                if (summaryDurEl) summaryDurEl.textContent = formatSecs(durationSecs);
                if (summaryTurnsEl) summaryTurnsEl.textContent = transcriptTurns + (transcriptTurns === 1 ? ' turn' : ' turns');
              }
            });
            if (speakerCol && webSessionCtrl && typeof webSessionCtrl.supportsSpeakerToggle === 'function') {
              speakerCol.style.display = webSessionCtrl.supportsSpeakerToggle() ? 'flex' : 'none';
            }
          } catch (err) {
            if (timerHandle) {
              clearInterval(timerHandle);
              timerHandle = null;
            }
            webSessionCtrl = null;
            setWebButtons(false);
            if (webErrEl) {
              webErrEl.textContent = (err && err.message) || 'Unable to start Web Call.';
              webErrEl.style.display = 'block';
            }
            updatePhaseVisuals('Ready to Call');
            resetWaveform('Audio idle');
          }
        });

        if (muteWebBtn) {
          muteWebBtn.addEventListener('click', () => {
            if (!webSessionCtrl) return;
            const nextMuted = !webSessionCtrl.isMuted();
            webSessionCtrl.setMuted(nextMuted);
            muteWebBtn.setAttribute('aria-pressed', String(nextMuted));
            if (muteLabel) muteLabel.textContent = nextMuted ? 'Muted' : 'Mute';
          });
        }
        if (speakerWebBtn) {
          speakerWebBtn.addEventListener('click', () => {
            if (!webSessionCtrl || !webSessionCtrl.setSpeakerMuted || !webSessionCtrl.isSpeakerMuted) return;
            const nextSpeakerMuted = !webSessionCtrl.isSpeakerMuted();
            webSessionCtrl.setSpeakerMuted(nextSpeakerMuted);
            speakerWebBtn.setAttribute('aria-pressed', String(!nextSpeakerMuted));
            if (speakerLabel) speakerLabel.textContent = nextSpeakerMuted ? 'Speaker Off' : 'Speaker';
          });
        }
        if (endWebBtn) {
          endWebBtn.addEventListener('click', () => {
            if (webSessionCtrl) webSessionCtrl.end();
          });
        }
      }

      this.select('#continue-to-launch').addEventListener('click', () => {
        window.location.href = '/launch';
      });
    }

    tallyChecks() {
      const checkboxes = Array.from(this.body.querySelectorAll('[data-check-index]'));
      const checkStates = checkboxes.map((checkbox) => checkbox.checked);
      const passedCount = checkStates.filter(Boolean).length;
      const allPassed = passedCount === TEST_CHECK_ITEMS.length;

      this.setText('#checks-count', passedCount + ' of ' + TEST_CHECK_ITEMS.length + ' checks ticked');
      this.select('#continue-to-launch').disabled = !allPassed;
      this.saveState({ testChecks: checkStates, testPassed: allPassed });
    }
  }

  class LaunchPage extends WorkflowPage {
    constructor(context) {
      super(context, 4, true);
      this.guestTotal = 0;
      this.wallet = null;
    }

    async load() {
      const [guestTotal, walletRes] = await Promise.all([
        this.api.fetchGuestTotal(this.state.eventId),
        this.api.get('/wallet').catch(() => ({ data: null }))
      ]);
      this.guestTotal = guestTotal;
      this.wallet = walletRes.data || null;
      this.saveState({ guestCount: this.guestTotal });
    }

    readinessRows() {
      return [
        {
          isReady: this.guestTotal > 0,
          title: 'Guest list imported',
          description: this.guestTotal + ' guests on this event.',
          href: '/guests'
        },
        {
          isReady: this.progress.isStepDone('voice'),
          title: 'Voice chosen',
          description: this.state.voiceName
            ? capitalize(this.state.voiceName) + ' · ' + languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE) + '.'
            : 'No voice chosen yet.',
          href: '/voice'
        },
        {
          isReady: this.progress.isStepDone('invitation'),
          title: 'Invitation script saved',
          description: 'The greeting and calling schedule are set.',
          href: '/invitation'
        },
        {
          isReady: this.progress.isStepDone('test'),
          title: 'Test checks ticked',
          description: this.progress.isStepDone('test')
            ? 'All four checks are ticked.'
            : 'Tick all four checks on the test call page.',
          href: '/test-call'
        }
      ];
    }

    allStepsReady() {
      return this.readinessRows().every((row) => row.isReady);
    }

    template() {
      if (this.state.launched) {
        return this.launchedMarkup();
      }

      const readinessMarkup = this.readinessRows()
        .map((row) => {
          const badgeClass = row.isReady ? 'badge badge-pass' : 'badge';
          const badgeMark = row.isReady ? '✓' : '!';
          const linkText = row.isReady ? 'Edit' : 'Fix';
          return '<li class="ready-item"><span class="' + badgeClass + '">' + badgeMark + '</span>' +
            '<div class="ready-text"><div class="ready-title">' + escapeHtml(row.title) + '</div>' +
            '<div class="ready-desc">' + escapeHtml(row.description) + '</div></div>' +
            '<a class="ready-link" href="' + row.href + '">' + linkText + '</a></li>';
        })
        .join('');

      const neededPaise = this.wallet
        ? this.guestTotal * Number(this.wallet.minBalancePerCallPaise || this.wallet.callPricePaise || 600)
        : this.guestTotal * 1200;
      const balancePaise = this.wallet ? Number(this.wallet.balancePaise || 0) : 0;
      const trialInfo = this.wallet && this.wallet.trial ? this.wallet.trial : null;
      const isTrialMode = Boolean(
        trialInfo &&
          !trialInfo.hasPaidAccess &&
          !(this.currentUser && (this.currentUser.isInternalTeam || this.currentUser.topupVerified || this.currentUser.isSuperAdmin))
      );
      const trialAllowance = Number(
        (trialInfo && (trialInfo.totalTrialCalls || trialInfo.campaignAllowance)) || 50
      );
      const trialUsed = Number((trialInfo && (trialInfo.usedTrialCalls ?? trialInfo.campaignUsedGuests)) || 0);
      const trialRemaining = Number(
        trialInfo && (trialInfo.remainingTrialCalls != null || trialInfo.campaignRemainingGuests != null)
          ? (trialInfo.remainingTrialCalls ?? trialInfo.campaignRemainingGuests)
          : Math.max(0, trialAllowance - trialUsed)
      );
      const trialEligible =
        isTrialMode &&
        this.guestTotal > 0 &&
        this.guestTotal <= trialAllowance &&
        this.guestTotal <= trialRemaining;
      const trialExceeded =
        isTrialMode &&
        (trialRemaining <= 0 || this.guestTotal > trialAllowance || this.guestTotal > trialRemaining);
      const walletShort = !isTrialMode && balancePaise < neededPaise;

      const trialBannerMarkup = trialEligible
        ? '<div class="ok" style="display:block;margin-top:12px">' +
          '<strong>Trial Campaign Eligibility</strong><br>' +
          'Trial credits: <strong>' + Number((trialInfo && trialInfo.remainingCredits) ?? 5) + ' / ' + Number((trialInfo && trialInfo.totalCredits) ?? 5) + '</strong> · ' +
          'Calls allowed: <strong>' + trialAllowance + '</strong> · ' +
          'Calls used: <strong>' + trialUsed + '</strong> · ' +
          'Remaining calls: <strong>' + trialRemaining + '</strong> · ' +
          'Current campaign: <strong>' + this.guestTotal + '</strong> · ' +
          'Status: <strong>Eligible to launch</strong></div>'
        : trialExceeded
          ? '<div class="alert alert-warning mt-3" role="alert" style="margin-top:12px">' +
            '<strong>Trial Limit Exceeded</strong><br>' +
            'Remaining trial calls: <strong>' + trialRemaining + ' / ' + trialAllowance + '</strong> · ' +
            'Current eligible guests: <strong>' + this.guestTotal + '</strong> · ' +
            'Minimum wallet top-up required: <strong>₹300</strong>. ' +
            '<a href="/billing" class="btn" style="margin-left:8px;padding:4px 10px;font-size:12px">Top Up on Billing</a></div>'
          : '';

      return '<section class="card" aria-labelledby="summary-title">' +
        '<h2 id="summary-title" class="sub">Campaign Calling Summary</h2>' +
        trialBannerMarkup +
        '<ul class="stats" style="margin-top:24px">' +
        '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v">' + this.guestTotal + '</span></li>' +
        '<li class="stat"><span class="stat-k">Language</span><span class="stat-v">' +
        escapeHtml(languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE)) + '</span></li>' +
        '<li class="stat"><span class="stat-k">' + (trialEligible ? 'Trial Coverage' : 'Wallet / Required') + '</span><span class="stat-v">' +
        escapeHtml(trialEligible ? 'Free Trial (₹0 charged)' : formatRupees(balancePaise) + ' / ' + formatRupees(neededPaise)) + '</span></li></ul>' +
        (walletShort
          ? '<p class="error" style="display:block;margin-top:12px">Insufficient wallet balance for live calling. <a href="/billing" style="text-decoration:underline">Top up on Billing</a> before launching.</p>'
          : '') +
        '</section>' +
        '<section class="card" aria-labelledby="readiness-title">' +
        '<h2 id="readiness-title" class="sub">Ready to launch</h2>' +
        '<p class="hint">All four steps must be complete before you start.</p>' +
        '<ul class="ready">' + readinessMarkup + '</ul>' +
        '<label class="check"><input type="checkbox" id="confirm-launch">' +
        '<span>I checked the voice, the script, wallet balance, and the guest list.</span></label>' +
        '<div class="lock">Campaign Calling dials eligible, non-opted-out guests and deducts actual usage per started minute.</div>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Ready to start · <strong>' + this.guestTotal + ' guests</strong></div>' +
        '<div class="actions"><a class="btn" href="/test-call">Back</a>' +
        '<button class="btn btn-primary" id="start-calling" type="button" disabled>Start campaign</button></div></footer>';
    }

    launchedMarkup() {
      const isLive = this.state.lastRunMode === 'LIVE_PROVIDER';
      const title = isLive ? 'Live campaign started' : 'Demo run started';
      const note = isLive
        ? ' Live outbound calls are being placed.'
        : ' No real calls were placed.';
      return '<section class="card" aria-labelledby="launched-title">' +
        '<h2 id="launched-title" class="sub">' + title + '</h2>' +
        '<p class="hint">Campaign ' + escapeHtml(this.state.campaignId || '') + ' ran in ' +
        escapeHtml(this.state.lastRunMode || 'demo') + ' mode and created ' + Number(this.state.lastRunJobs || 0) +
        ' call jobs.' + note + '</p>' +
        '<div class="actions" style="margin-top:16px"><a class="btn btn-primary" href="/results">See calls and replies</a>' +
        '<a class="btn" href="/event">Back to event</a></div></section>';
    }

    bindEvents() {
      const confirmBox = this.select('#confirm-launch');
      if (!confirmBox) {
        return;
      }
      confirmBox.addEventListener('change', () => this.syncStartButton());
      this.syncStartButton();
      this.select('#start-calling').addEventListener('click', (domEvent) => {
        const trialInfo = this.wallet && this.wallet.trial ? this.wallet.trial : null;
        const isTrialMode = Boolean(
          trialInfo &&
            !trialInfo.hasPaidAccess &&
            !(this.currentUser && (this.currentUser.isInternalTeam || this.currentUser.topupVerified || this.currentUser.isSuperAdmin))
        );
        const trialAllowance = Number(
          (trialInfo && (trialInfo.totalTrialCalls || trialInfo.campaignAllowance)) || 50
        );
        const trialUsed = Number((trialInfo && (trialInfo.usedTrialCalls ?? trialInfo.campaignUsedGuests)) || 0);
        const trialRemaining = Number(
          trialInfo && (trialInfo.remainingTrialCalls != null || trialInfo.campaignRemainingGuests != null)
            ? (trialInfo.remainingTrialCalls ?? trialInfo.campaignRemainingGuests)
            : Math.max(0, trialAllowance - trialUsed)
        );
        const trialEligible =
          isTrialMode &&
          this.guestTotal > 0 &&
          this.guestTotal <= trialAllowance &&
          this.guestTotal <= trialRemaining;

        if (
          !trialEligible &&
          this.currentUser &&
          !this.currentUser.isInternalTeam &&
          !this.currentUser.topupVerified &&
          !this.currentUser.isSuperAdmin &&
          window.BakbakTopupModal
        ) {
          window.BakbakTopupModal.showContextual(
            'Trial allowance has ' + trialRemaining + ' of ' + trialAllowance + ' calls remaining. Complete the ₹300 minimum wallet top-up on Billing to continue.'
          );
          return;
        }
        this.runBusy(domEvent.currentTarget, async () => {
          try {
            await this.startCampaign();
          } catch (err) {
            if (err && err.code === 'TOPUP_REQUIRED' && window.BakbakTopupModal) {
              window.BakbakTopupModal.showContextual(err.message);
              return;
            }
            throw err;
          }
        });
      });
    }

    syncStartButton() {
      const isConfirmed = this.select('#confirm-launch').checked;
      const trialInfo = this.wallet && this.wallet.trial ? this.wallet.trial : null;
      const isTrialMode = Boolean(
        trialInfo &&
          !trialInfo.hasPaidAccess &&
          !(this.currentUser && (this.currentUser.isInternalTeam || this.currentUser.topupVerified || this.currentUser.isSuperAdmin))
      );
      const trialAllowance = Number(
        (trialInfo && (trialInfo.totalTrialCalls || trialInfo.campaignAllowance)) || 50
      );
      const trialUsed = Number((trialInfo && (trialInfo.usedTrialCalls ?? trialInfo.campaignUsedGuests)) || 0);
      const trialRemaining = Number(
        trialInfo && (trialInfo.remainingTrialCalls != null || trialInfo.campaignRemainingGuests != null)
          ? (trialInfo.remainingTrialCalls ?? trialInfo.campaignRemainingGuests)
          : Math.max(0, trialAllowance - trialUsed)
      );
      const trialExceeded =
        isTrialMode &&
        (trialRemaining <= 0 || this.guestTotal > trialAllowance || this.guestTotal > trialRemaining);
      this.select('#start-calling').disabled = !(this.allStepsReady() && isConfirmed && !trialExceeded);
    }

    /** Creates the campaign once, then starts it. A retry reuses the campaign it already created. */
    async startCampaign() {
      const schedule = this.state.schedule || {};
      let campaignId = this.state.campaignId;

      const campaignPayload = {
        voiceProfileId: this.state.voiceProfileId,
        name: (this.state.eventTitle || 'Event') + ' invitations',
        scriptTemplate: this.state.script,
        maxRetries: schedule.maxRetries || 2
      };
      if (schedule.scheduledStartLocal) {
        campaignPayload.scheduledStartAt = new Date(schedule.scheduledStartLocal).toISOString();
      }

      if (campaignId) {
        /* The backend only edits DRAFT or PAUSED campaigns. A scheduled one is started as it is. */
        const path = '/campaigns/' + encodeURIComponent(campaignId);
        const existing = (await this.api.get(path)).data;
        if (existing.status === 'DRAFT' || existing.status === 'PAUSED') {
          await this.api.patch(path, campaignPayload);
        }
      } else {
        campaignPayload.eventId = this.state.eventId;
        const createdEnvelope = await this.api.post('/campaigns', campaignPayload);
        campaignId = createdEnvelope.data.id;
        this.saveState({ campaignId: campaignId });
      }

      const startedEnvelope = await this.api.post('/campaigns/' + encodeURIComponent(campaignId) + '/start', {});
      this.saveState({
        launched: true,
        lastRunMode: startedEnvelope.data.mode,
        lastRunJobs: startedEnvelope.data.jobsCreated
      });
      this.render();
    }
  }

  function guessEventIconKey(title) {
    const t = String(title || '').toLowerCase();
    if (t.includes('wedding') || t.includes('shaadi')) return 'wedding_ceremony';
    if (t.includes('engage') || t.includes('sangeet') || t.includes('haldi')) return 'engagement_ceremony';
    if (t.includes('anniversary')) return 'wedding_anniversary';
    if (t.includes('birthday')) return 'birthday_party';
    if (t.includes('griha') || t.includes('house')) return 'griha-pravesh';
    if (t.includes('baby')) return 'baby_shower';
    if (t.includes('corporate')) return 'corporate_event';
    if (t.includes('launch')) return 'product_launch';
    if (t.includes('seminar') || t.includes('conference')) return 'seminar_conference';
    if (t.includes('festival') || t.includes('diwali') || t.includes('holi')) return 'festival_celebration';
    if (t.includes('election') || t.includes('rally')) return 'election_campaign';
    if (t.includes('college')) return 'college-reunion';
    if (t.includes('school')) return 'school-reunion';
    if (t.includes('kitty')) return 'kitty-party';
    if (t.includes('family')) return 'family-get-together';
    return 'custom';
  }

  function deriveHubStatus(ev, campaign, metrics) {
    const cStatus = campaign && campaign.status ? String(campaign.status).toUpperCase() : '';
    const eStatus = ev && ev.status ? String(ev.status).toUpperCase() : 'DRAFT';
    if (cStatus === 'ACTIVE' || eStatus === 'ACTIVE') return 'CALLING';
    if (cStatus === 'SCHEDULED' || cStatus === 'PAUSED' || eStatus === 'SCHEDULED') return 'SCHEDULED';
    if (cStatus === 'COMPLETED' || eStatus === 'COMPLETED' || (metrics.attempted > 0 && metrics.completed === metrics.totalGuests && metrics.totalGuests > 0)) return 'COMPLETED';
    return 'DRAFT';
  }

  function deriveSetupSteps(store, ev, campaign, metrics) {
    const perEv = store.readForEvent(ev.id) || {};
    const hasGuests = metrics.totalGuests > 0;
    const hasVoice = Boolean(ev.defaultVoiceProfileId || perEv.voiceConfirmed || ev.languageCode);
    const hasInvite = Boolean((ev.scriptTemplate && ev.scriptTemplate.trim()) || perEv.scriptSaved);
    const hasTest = Boolean(metrics.attempted > 0 || perEv.testPassed);
    const hasLaunch = Boolean(campaign && campaign.status && campaign.status !== 'DRAFT');
    return [
      { label: 'Guests', done: hasGuests, href: '/guests' },
      { label: 'Voice', done: hasVoice, href: '/voice' },
      { label: 'Invite', done: hasInvite, href: '/invitation' },
      { label: 'Test', done: hasTest, href: '/test-call' },
      { label: 'Launch', done: hasLaunch, href: '/launch' }
    ];
  }

  function openEventInWizard(store, ev, targetPath) {
    if (!ev) return;
    const perEvent = store.readForEvent(ev.id) || {};
    store.update(Object.assign({}, perEvent, {
      eventId: ev.id,
      eventTitle: ev.title,
      eventStartsAt: ev.startsAt,
      languageCode: ev.languageCode || DEFAULT_LANGUAGE_CODE,
    }));
    const base = targetPath || '/event';
    window.location.href = base + (base.includes('?') ? '&' : '?') + 'eventId=' + encodeURIComponent(ev.id);
  }

  class EventListPage extends WorkflowPage {
    constructor(context) {
      super(context, null, false);
      this.navKey = 'events';
      this.events = [];
      this.eventCards = [];
      this.hubStatus = 'ALL';
      this.hubSearch = '';
    }

    async load() {
      const [eventsRes, campaignsRes] = await Promise.all([
        this.api.get('/events?limit=100'),
        this.api.get('/campaigns?limit=100').catch(() => ({ data: [] })),
      ]);
      this.events = eventsRes.data || [];
      const campaigns = campaignsRes.data || [];
      const campByEvent = new Map();
      campaigns.forEach((c) => {
        if (c && c.eventId && !campByEvent.has(c.eventId)) campByEvent.set(c.eventId, c);
      });

      this.eventCards = await Promise.all(
        this.events.map(async (ev) => {
          const query = 'eventId=' + encodeURIComponent(ev.id) + '&limit=100';
          const [rsvpsRes, callsRes] = await Promise.all([
            this.api.get('/rsvps?' + query).catch(() => ({ data: [] })),
            this.api.get('/calls?' + query).catch(() => ({ data: [] })),
          ]);
          const evRsvps = rsvpsRes.data || [];
          const evCalls = callsRes.data || [];
          const totalGuests = ev._count && typeof ev._count.guests === 'number' ? ev._count.guests : evRsvps.length;
          let attending = 0, declined = 0;
          evRsvps.forEach((r) => {
            if (r.status === 'CONFIRMED') attending += 1;
            else if (r.status === 'DECLINED') declined += 1;
          });
          const waiting = Math.max(0, totalGuests - attending - declined);
          const attempted = evCalls.length;
          const completed = evCalls.filter((c) => c.status === 'COMPLETED').length;
          const metrics = { totalGuests, attending, declined, waiting, attempted, completed };
          const camp = campByEvent.get(ev.id) || null;
          const hubStatus = deriveHubStatus(ev, camp, metrics);
          const setupSteps = deriveSetupSteps(this.store, ev, camp, metrics);
          return {
            id: ev.id,
            title: ev.title,
            startsAt: ev.startsAt,
            venue: ev.venue,
            languageCode: ev.languageCode || DEFAULT_LANGUAGE_CODE,
            scheduledAt: camp && camp.scheduledAt ? camp.scheduledAt : null,
            hubStatus,
            setupSteps,
            metrics,
          };
        })
      );
    }

    cardMarkup(ev) {
      const m = ev.metrics;
      const iconSvg = eventIconSvgMarkup(guessEventIconKey(ev.title));
      const total = m.totalGuests;
      const share = (c) => (total ? ((c / total) * 100).toFixed(1) : '0') + '%';
      const statusLabels = { CALLING: 'Calling', SCHEDULED: 'Scheduled', COMPLETED: 'Completed', DRAFT: 'Draft' };
      const statusLabel = statusLabels[ev.hubStatus] || 'Draft';
      const statusCls = 'hub-status hub-status--' + String(ev.hubStatus || 'DRAFT').toLowerCase();

      let midMarkup = '';
      let ctaLabel = 'View live';
      let ctaAttr = 'data-results-link="' + escapeHtml(ev.id) + '"';

      if (ev.hubStatus === 'DRAFT') {
        const doneCount = ev.setupSteps.filter((s) => s.done).length;
        midMarkup =
          '<div>' +
          '<div class="hub-setup-head"><strong>Setup progress</strong><span>' + doneCount + ' of 5 steps done</span></div>' +
          '<div class="hub-setup-bars">' +
          ev.setupSteps.map((s) =>
            '<div class="hub-setup-seg' + (s.done ? ' is-done' : '') + '"><div class="hub-setup-track"></div><span class="hub-setup-lbl">' + s.label + '</span></div>'
          ).join('') +
          '</div></div>';
        ctaLabel = 'Continue setup';
        ctaAttr = 'data-wizard-open="' + escapeHtml(ev.id) + '"';
      } else if (ev.hubStatus === 'SCHEDULED') {
        midMarkup =
          '<div>' +
          '<div class="hub-rsvp-row"><span class="hub-rsvp-rest">Scheduled launch</span>' +
          '<span>' + escapeHtml(formatDateTime(ev.scheduledAt || ev.startsAt)) + '</span></div>' +
          '<div class="ev-seg-bar"><i class="ev-seg-wait" style="width:100%"></i></div>' +
          '</div>';
        ctaLabel = 'Edit setup';
        ctaAttr = 'data-wizard-open="' + escapeHtml(ev.id) + '" data-wizard-target="/event"';
      } else {
        if (ev.hubStatus === 'COMPLETED') ctaLabel = 'See results';
        midMarkup =
          '<div>' +
          '<div class="hub-rsvp-row"><span class="hub-rsvp-yes">' + m.attending + ' coming</span>' +
          '<span class="hub-rsvp-rest">' + m.declined + ' declined · ' + m.waiting + ' waiting</span></div>' +
          '<div class="ev-seg-bar">' +
          '<i class="ev-seg-yes" style="width:' + share(m.attending) + '"></i>' +
          '<i class="ev-seg-no" style="width:' + share(m.declined) + '"></i>' +
          '<i class="ev-seg-wait" style="width:' + share(m.waiting) + '"></i>' +
          '</div></div>';
      }

      return '<article class="hub-card">' +
        '<div>' +
        '<div class="hub-card-top">' +
        '<div class="hub-card-ico">' + iconSvg + '</div>' +
        '<div class="hub-card-top-right">' +
        '<span class="' + statusCls + '">' + statusLabel + '</span>' +
        '<button type="button" class="hub-menu-btn" data-menu-toggle="' + escapeHtml(ev.id) + '" aria-label="Event actions" aria-expanded="false">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>' +
        '</button>' +
        '<div class="hub-menu" data-menu-box="' + escapeHtml(ev.id) + '" hidden>' +
        '<button type="button" data-results-link="' + escapeHtml(ev.id) + '">View results</button>' +
        '<button type="button" data-wizard-open="' + escapeHtml(ev.id) + '" data-wizard-target="/event">Edit setup</button>' +
        '<button type="button" class="is-danger" data-delete-event="' + escapeHtml(ev.id) + '">Delete</button>' +
        '</div></div></div>' +
        '<h2 class="hub-card-title" style="margin-top:14px">' + escapeHtml(ev.title) + '</h2>' +
        '<p class="hub-card-meta">' + escapeHtml(formatDateTime(ev.startsAt)) + (ev.venue ? '<br>' + escapeHtml(ev.venue) : '') + '</p>' +
        '<div class="hub-card-guests">' + m.totalGuests + (m.totalGuests === 1 ? ' guest' : ' guests') + '</div>' +
        '</div>' +
        midMarkup +
        '<button type="button" class="hub-card-cta" ' + ctaAttr + '>' + ctaLabel + '</button>' +
        '</article>';
    }

    template() {
      const pills = [['ALL', 'All'], ['DRAFT', 'Draft'], ['SCHEDULED', 'Scheduled'], ['CALLING', 'Calling'], ['COMPLETED', 'Completed']];
      const q = (this.hubSearch || '').trim().toLowerCase();
      const filtered = this.eventCards.filter((ev) => {
        const stOk = this.hubStatus === 'ALL' || ev.hubStatus === this.hubStatus;
        const qOk = !q || String(ev.title || '').toLowerCase().includes(q) || String(ev.venue || '').toLowerCase().includes(q);
        return stOk && qOk;
      });

      const header =
        '<div class="hub-head">' +
        '<div><h1 class="hub-title">Your events</h1><p class="hub-sub">Manage celebrations, track live calls, and check RSVPs.</p></div>' +
        '<button type="button" class="btn btn-primary hub-new-btn" id="create-event">+ New event</button>' +
        '</div>';

      if (!this.eventCards.length) {
        return header +
          '<section class="card" style="text-align:center;padding:48px 24px">' +
          '<h2 class="sub">No events yet</h2>' +
          '<p class="hint" style="max-width:420px;margin:8px auto 20px">Create your first event to import guests, choose an AI voice, and launch calls.</p>' +
          '<button type="button" class="btn btn-primary hub-new-btn" id="events-empty-new">+ New event</button>' +
          '</section>';
      }

      const controls =
        '<div class="hub-controls">' +
        '<div class="hub-pills" role="group" aria-label="Filter by status">' +
        pills.map((p) =>
          '<button type="button" class="hub-pill' + (this.hubStatus === p[0] ? ' is-active' : '') + '" data-hub-status="' + p[0] + '">' + p[1] + '</button>'
        ).join('') +
        '</div>' +
        '<input type="search" class="hub-search" id="events-search" placeholder="Search events or venues..." value="' + escapeHtml(this.hubSearch) + '" aria-label="Search events or venues">' +
        '</div>';

      const grid = filtered.length
        ? '<div class="hub-grid">' + filtered.map((ev) => this.cardMarkup(ev)).join('') + '</div>'
        : '<section class="card"><p class="hint">No matching events found. Try clearing your search or status filter.</p></section>';

      return header + controls + grid;
    }

    bindEvents() {
      if (!this.body) return;
      const newBtn = this.select('#create-event') || this.select('#events-empty-new');
      if (newBtn) {
        newBtn.addEventListener('click', () => {
          this.store.clear();
          window.location.href = '/event?new=1';
        });
      }

      const searchEl = this.select('#events-search');
      if (searchEl) {
        searchEl.addEventListener('input', () => {
          this.hubSearch = searchEl.value;
          this.render();
          const next = this.select('#events-search');
          if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
        });
      }

      this.body.onclick = (domEvent) => {
        const menuToggle = domEvent.target.closest('[data-menu-toggle]');
        if (menuToggle) {
          domEvent.stopPropagation();
          const id = menuToggle.getAttribute('data-menu-toggle');
          this.body.querySelectorAll('[data-menu-box]').forEach((box) => {
            box.hidden = box.getAttribute('data-menu-box') === id ? !box.hidden : true;
          });
          return;
        }
        this.body.querySelectorAll('[data-menu-box]').forEach((box) => { box.hidden = true; });

        const statusBtn = domEvent.target.closest('[data-hub-status]');
        if (statusBtn) {
          this.hubStatus = statusBtn.getAttribute('data-hub-status') || 'ALL';
          this.render();
          return;
        }

        const resultsBtn = domEvent.target.closest('[data-results-link]');
        if (resultsBtn) {
          const id = resultsBtn.getAttribute('data-results-link');
          if (id) window.location.href = '/results?eventId=' + encodeURIComponent(id);
          return;
        }

        const wizBtn = domEvent.target.closest('[data-wizard-open]');
        if (wizBtn) {
          const ev = this.eventCards.find((item) => item.id === wizBtn.getAttribute('data-wizard-open'));
          if (ev) {
            const explicitTarget = wizBtn.getAttribute('data-wizard-target');
            const firstTodo = ev.setupSteps.find((s) => !s.done);
            openEventInWizard(this.store, ev, explicitTarget || (firstTodo ? firstTodo.href : '/event'));
          }
          return;
        }

        const delBtn = domEvent.target.closest('[data-delete-event]');
        if (delBtn) {
          const id = delBtn.getAttribute('data-delete-event');
          this.runBusy(delBtn, () => this.deleteEvent(id));
        }
      };
    }

    async openEvent(eventId) {
      const query = encodeURIComponent(eventId);
      const item = (await this.api.get('/events/' + query)).data;
      const guestTotal = await this.api.fetchGuestTotal(eventId);
      const campaigns = (await this.api.get('/campaigns?eventId=' + query + '&limit=1')).data;
      const campaign = campaigns[0] || null;
      const voice = item.defaultVoiceProfileId
        ? (await this.api.get('/voices/' + encodeURIComponent(item.defaultVoiceProfileId))).data
        : null;
      const launched = Boolean(campaign && campaign.status !== 'DRAFT');
      this.saveState(Object.assign(emptyEventState(), {
        eventId: item.id, eventTitle: item.title, eventStartsAt: item.startsAt,
        languageCode: item.languageCode || DEFAULT_LANGUAGE_CODE, guestCount: guestTotal,
        voiceProfileId: voice ? voice.id : null, voiceName: voice ? voice.name : null,
        voiceConfirmed: Boolean(voice), script: item.scriptTemplate,
        scriptSaved: Boolean(campaign), testPassed: launched,
        campaignId: campaign ? campaign.id : null, launched: launched
      }));
      window.location.href = '/event';
    }

    async deleteEvent(eventId) {
      if (!(await confirmAction('Delete this event? It is removed from your list.', { title: 'Delete Event', confirmLabel: 'Delete', destructive: true }))) {
        return;
      }
      await this.api.delete('/events/' + encodeURIComponent(eventId));
      if (this.state.eventId === eventId) {
        this.saveState(emptyEventState());
      }
      await this.load();
      this.render();
      if (window.BakbakUI && typeof window.BakbakUI.toast === 'function') {
        window.BakbakUI.toast('Event deleted.', 'success');
      }
    }
  }

  class DashboardPage extends EventListPage {
    constructor(context) {
      super(context);
      this.navKey = 'dashboard';
      this.summary = {};
      this.wallet = null;
    }

    async load() {
      const [summary, events] = await Promise.all([
        this.api.get('/dashboard/summary'),
        this.api.get('/events?limit=5')
      ]);
      this.summary = summary.data || {};
      this.events = events.data || [];
      try {
        this.wallet = (await this.api.get('/wallet')).data;
      } catch (error) {
        this.wallet = null;
      }
    }

    statMarkup(label, value, hint) {
      return '<li class="stat"><span class="stat-k">' + label + '</span><span class="stat-v dash-num">' + Number(value || 0) + '</span>' +
        (hint ? '<span class="hint" style="margin:0">' + hint + '</span>' : '') + '</li>';
    }

    repliesMarkup() {
      const yes = Number(this.summary.confirmedRsvps || 0);
      const no = Number(this.summary.declinedRsvps || 0);
      const wait = Number(this.summary.pendingRsvps || 0);
      const total = yes + no + wait;
      const share = (count) => (total ? (count / total) * 100 : 0).toFixed(1) + '%';
      return '<section class="card"><h2 class="sub">Replies so far</h2>' +
        (total
          ? '<div class="dash-bar" role="img" aria-label="' + yes + ' coming, ' + no + ' not coming, ' + wait + ' waiting">' +
            '<i class="dash-yes" style="width:' + share(yes) + '"></i><i class="dash-no" style="width:' + share(no) + '"></i><i class="dash-wait" style="width:' + share(wait) + '"></i></div>' +
            '<ul class="dash-legend"><li><i class="dash-yes"></i>Coming ' + yes + '</li><li><i class="dash-no"></i>Not coming ' + no + '</li><li><i class="dash-wait"></i>Waiting ' + wait + '</li></ul>'
          : '<p class="hint">No replies yet. They show up here as your guests answer the call.</p>') +
        '</section>';
    }

    walletMarkup() {
      if (!this.wallet) {
        return '';
      }
      return '<section class="card"><h2 class="sub">Your balance</h2>' +
        '<p class="dash-balance">' + formatRupees(this.wallet.balancePaise) + '</p>' +
        '<p class="hint">' + (this.wallet.minutesRemaining === null ? '' : 'About ' + this.wallet.minutesRemaining + ' minutes of calls left. ') +
        'Calls cost ' + formatRupees(this.wallet.callPricePaise) + ' per minute, GST included.</p></section>';
    }

    eventsMarkup() {
      const rows = this.events.map((item) =>
        '<tr data-event-id="' + escapeHtml(item.id) + '"><td><strong>' + escapeHtml(item.title) + '</strong></td>' +
        '<td>' + escapeHtml(formatDateTime(item.startsAt)) + '</td><td>' + escapeHtml(item.status) + '</td>' +
        '<td><button class="btn btn-small" type="button" data-action="open">Open</button></td></tr>').join('');
      return '<section class="card"><h2 class="sub">Recent events</h2>' +
        (rows
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Starts</th><th>Status</th><th></th></tr></thead><tbody id="event-rows">' + rows + '</tbody></table></div>'
          : '<p class="hint">You have no events yet. Create your first one to start inviting guests.</p>') +
        '<div style="margin-top:16px;display:flex;gap:12px;flex-wrap:wrap"><button class="btn btn-primary" id="create-event" type="button">Create an event</button>' +
        '<a class="btn" href="/events">All events</a></div></section>';
    }

    template() {
      const s = this.summary;
      const viewAs = readViewAs();
      const shown = viewAs ? viewAs.name : (this.currentUser && this.currentUser.name);
      const name = shown ? ', ' + escapeHtml(String(shown).split(' ')[0]) : '';
      return '<section class="card"><h1 class="title" style="font-size:32px;line-height:40px">Welcome back' + name + '</h1>' +
        '<p class="meta">Here is where your invitations stand.</p></section>' +
        '<ul class="stats dash-stats">' +
        this.statMarkup('Events', s.totalEvents) + this.statMarkup('Guests', s.totalGuests) +
        this.statMarkup('Calls made', s.totalCalls, Number(s.completedCalls || 0) + ' answered, ' + Number(s.failedCalls || 0) + ' failed') +
        this.statMarkup('Coming', s.confirmedRsvps) + this.statMarkup('Not coming', s.declinedRsvps) + this.statMarkup('Waiting', s.pendingRsvps) +
        '</ul>' + this.repliesMarkup() + this.walletMarkup() + this.eventsMarkup();
    }
  }

  class ResultsPage extends WorkflowPage {
    constructor(context) {
      super(context, null, false);
      this.navKey = 'results';
      this.allEvents = [];
      this.eventResults = [];
      this.callLog = [];
      this.campaigns = [];
      this.logStatus = 'ALL';
      this.logSearch = '';
      this.detailSearch = '';
      this.detailFilter = 'ALL';
      this.selectedEventId = new URLSearchParams(window.location.search).get('eventId') || null;
      this._popBound = false;
    }

    relativeTime(iso) {
      if (!iso) return '—';
      const ts = new Date(iso).getTime();
      if (!Number.isFinite(ts)) return '—';
      const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
      if (diffSec < 60) return diffSec + 's ago';
      const diffMin = Math.round(diffSec / 60);
      if (diffMin < 60) return diffMin + 'm ago';
      const diffHr = Math.round(diffMin / 60);
      if (diffHr < 24) return diffHr + 'h ago';
      return Math.round(diffHr / 24) + 'd ago';
    }

    async load() {
      const [eventsRes, campaignsRes] = await Promise.all([
        this.api.get('/events?limit=100'),
        this.api.get('/campaigns?limit=100').catch(() => ({ data: [] })),
      ]);
      this.allEvents = eventsRes.data || [];
      this.campaigns = campaignsRes.data || [];
      const campByEvent = new Map();
      this.campaigns.forEach((c) => {
        if (c && c.eventId && !campByEvent.has(c.eventId)) campByEvent.set(c.eventId, c);
      });

      const collectedCalls = [];
      this.eventResults = await Promise.all(
        this.allEvents.map(async (ev) => {
          const query = 'eventId=' + encodeURIComponent(ev.id) + '&limit=100';
          const [guestsRes, rsvpsRes, callsRes] = await Promise.all([
            this.api.get('/contacts?' + query).catch(() => ({ data: [] })),
            this.api.get('/rsvps?' + query).catch(() => ({ data: [] })),
            this.api.get('/calls?' + query).catch(() => ({ data: [] })),
          ]);
          const guests = guestsRes.data || [];
          const evRsvps = rsvpsRes.data || [];
          const evCalls = callsRes.data || [];
          const rsvpByGuestId = new Map();
          evRsvps.forEach((r) => {
            const gid = r.guestId || (r.guest && r.guest.id);
            if (gid) rsvpByGuestId.set(gid, r);
          });
          const callByGuestId = new Map();
          evCalls.forEach((c) => {
            const gid = c.guestId || (c.guest && c.guest.id);
            if (gid && !callByGuestId.has(gid)) callByGuestId.set(gid, c);
          });

          const seenGuestIds = new Set();
          const rows = [];
          guests.forEach((g) => {
            if (!g || !g.id || seenGuestIds.has(g.id)) return;
            seenGuestIds.add(g.id);
            rows.push(this.buildEventGuestRow(g, rsvpByGuestId.get(g.id) || null, callByGuestId.get(g.id) || null));
          });
          evRsvps.forEach((r) => {
            const g = r.guest;
            const gid = r.guestId || (g && g.id);
            if (!gid || seenGuestIds.has(gid)) return;
            seenGuestIds.add(gid);
            rows.push(this.buildEventGuestRow(g || { id: gid, name: 'Guest' }, r, callByGuestId.get(gid) || null));
          });

          const guestById = new Map();
          rows.forEach((r) => guestById.set(r.guestId, r));
          evCalls.forEach((c) => {
            const gid = c.guestId || (c.guest && c.guest.id);
            const matched = gid ? guestById.get(gid) : null;
            const gName = (c.guest && c.guest.name) || (matched && matched.guestName) || 'Guest';
            const gPhone = (c.guest && c.guest.phoneE164) || (matched && matched.phoneE164) || '—';
            const rsvpSt = matched ? matched.rsvpStatus : (c.guest && c.guest.rsvp ? c.guest.rsvp.status : 'PENDING');
            const latest = Array.isArray(c.attempts) && c.attempts.length ? c.attempts[0] : null;
            const dur = c.durationSeconds != null ? Number(c.durationSeconds) : (latest && latest.durationSeconds != null ? Number(latest.durationSeconds) : 0);
            const ts = c.startedAt || c.updatedAt || c.createdAt || (latest && latest.startedAt) || ev.startsAt;
            const snippet = (latest && latest.transcript && latest.transcript.rawText)
              ? latest.transcript.rawText
              : (matched ? matched.callResultDisplay : String(c.status || 'PENDING'));
            collectedCalls.push({
              callId: c.id,
              guestId: gid || '',
              guestName: gName,
              phoneE164: gPhone,
              eventId: ev.id,
              eventTitle: ev.title,
              callStatus: String(c.status || 'PENDING').toUpperCase(),
              rsvpStatus: String(rsvpSt || 'PENDING').toUpperCase(),
              durationSeconds: Number.isFinite(dur) ? dur : 0,
              timestamp: ts,
              tsMs: ts ? (new Date(ts).getTime() || 0) : 0,
              snippet,
            });
          });

          let attempted = 0, completed = 0, failed = 0, totalDuration = 0;
          let attending = 0, declined = 0, waiting = 0, confirmedAttendees = 0;
          rows.forEach((row) => {
            if (row.callStatus !== 'NOT CALLED') attempted += 1;
            if (row.callStatus === 'COMPLETED') completed += 1;
            if (row.callStatus === 'FAILED' || row.callStatus === 'NO_ANSWER') failed += 1;
            totalDuration += row.durationSeconds;
            if (row.rsvpStatus === 'CONFIRMED') {
              attending += 1;
              confirmedAttendees += row.numericAttendees;
            } else if (row.rsvpStatus === 'DECLINED') {
              declined += 1;
            } else {
              waiting += 1;
            }
          });
          const metrics = {
            totalGuests: rows.length,
            attempted,
            completed,
            failed,
            attending,
            declined,
            waiting,
            confirmedAttendees,
            totalDuration,
            completionPct: rows.length > 0 ? Math.round((completed / rows.length) * 100) : 0,
            reachedPct: rows.length > 0 ? Math.round((attempted / rows.length) * 100) : 0,
          };
          const camp = campByEvent.get(ev.id) || null;
          return {
            id: ev.id,
            title: ev.title,
            startsAt: ev.startsAt,
            venue: ev.venue,
            languageCode: ev.languageCode || 'hi-IN',
            hubStatus: deriveHubStatus(ev, camp, metrics),
            setupSteps: deriveSetupSteps(this.store, ev, camp, metrics),
            campaign: camp,
            metrics,
            rows,
          };
        })
      );

      collectedCalls.sort((a, b) => b.tsMs - a.tsMs);
      this.callLog = collectedCalls;
    }

    buildEventGuestRow(guest, rsvp, call) {
      const rsvpStatus = rsvp && rsvp.status ? String(rsvp.status) : 'PENDING';
      let numericAttendees = 0;
      let attendeeCountDisplay = '—';
      if (rsvpStatus === 'CONFIRMED') {
        const count = rsvp && rsvp.headcount != null ? Number(rsvp.headcount) : 0;
        numericAttendees = count > 0 ? count : 0;
        attendeeCountDisplay = count > 0 ? (count + (count === 1 ? ' guest' : ' guests')) : '1 guest';
      } else if (rsvpStatus === 'DECLINED') {
        attendeeCountDisplay = '0 guests';
      }

      const callStatus = call && call.status ? String(call.status) : 'NOT CALLED';
      const latestAttempt = call && Array.isArray(call.attempts) && call.attempts.length ? call.attempts[0] : null;
      const rawDuration = call && call.durationSeconds != null
        ? Number(call.durationSeconds)
        : (latestAttempt && latestAttempt.durationSeconds != null ? Number(latestAttempt.durationSeconds) : 0);
      const durationSeconds = Number.isFinite(rawDuration) ? rawDuration : 0;
      const durationDisplay = durationSeconds > 0 ? durationSeconds + 's' : '—';

      const errorCode = (call && call.lastErrorCode) || (latestAttempt && latestAttempt.errorCode) || '';
      const errorMessage = (call && call.lastErrorMessage) || (latestAttempt && latestAttempt.errorMessage) || '';
      const failureReason = errorMessage
        ? (errorCode && !errorMessage.includes(errorCode) ? errorCode + ': ' + errorMessage : errorMessage)
        : errorCode;

      let callResultDisplay = 'Not called yet';
      if (callStatus === 'FAILED') callResultDisplay = failureReason || 'Call failed';
      else if (callStatus === 'NO_ANSWER') callResultDisplay = 'No answer';
      else if (callStatus === 'BUSY') callResultDisplay = 'Line busy';
      else if (callStatus === 'CANCELLED') callResultDisplay = 'Cancelled';
      else if (callStatus === 'COMPLETED' || callStatus === 'ANSWERED') {
        if (rsvpStatus === 'CONFIRMED') callResultDisplay = 'Answered · Confirmed';
        else if (rsvpStatus === 'DECLINED') callResultDisplay = 'Answered · Declined';
        else if (rsvpStatus === 'MAYBE') callResultDisplay = 'Answered · Maybe';
        else if (rsvpStatus === 'CALLBACK_REQUESTED') callResultDisplay = 'Answered · Callback requested';
        else if (rsvpStatus === 'UNCLEAR') callResultDisplay = 'Answered · Unclear';
        else callResultDisplay = 'Answered · Waiting reply';
      } else if (callStatus !== 'NOT CALLED') {
        callResultDisplay = capitalize(callStatus.toLowerCase());
      }

      return {
        guestId: guest.id,
        guestName: guest.name || guest.phoneE164 || 'Guest',
        phoneE164: guest.phoneE164 || '—',
        group: guest.group || guest.category || '—',
        callId: call ? call.id : null,
        callStatus,
        rsvpStatus,
        durationSeconds,
        durationDisplay,
        callResultDisplay,
        numericAttendees,
        attendeeCountDisplay,
      };
    }

    clearBannerMessages() {
      const errEl = document.getElementById('page-error');
      const statusEl = document.getElementById('page-status');
      if (errEl) errEl.textContent = '';
      if (statusEl) statusEl.textContent = '';
    }

    openDetail(eventId) {
      this.selectedEventId = eventId;
      this.detailSearch = '';
      this.detailFilter = 'ALL';
      this.clearBannerMessages();
      const url = new URL(window.location.href);
      if (eventId) url.searchParams.set('eventId', eventId);
      else url.searchParams.delete('eventId');
      window.history.pushState({ eventId }, '', url.toString());
      this.render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    rsvpPillMarkup(status) {
      if (status === 'CONFIRMED') return '<span class="bb-pill bb-pill-success">Coming</span>';
      if (status === 'DECLINED') return '<span class="bb-pill bb-pill-danger">Declined</span>';
      if (status === 'MAYBE') return '<span class="bb-pill bb-pill-warning">Maybe</span>';
      if (status === 'CALLBACK_REQUESTED') return '<span class="bb-pill bb-pill-primary">Callback</span>';
      return '<span class="bb-pill bb-pill-warning">Waiting</span>';
    }

    callStatusPillMarkup(callStatus, rsvpStatus) {
      if (callStatus === 'FAILED' || callStatus === 'NO_ANSWER' || callStatus === 'BUSY') {
        return '<span class="bb-pill bb-pill-danger">' + escapeHtml(capitalize(callStatus.toLowerCase().replace('_', ' '))) + '</span>';
      }
      if (callStatus === 'COMPLETED' || callStatus === 'ANSWERED') {
        return this.rsvpPillMarkup(rsvpStatus);
      }
      return '<span class="bb-pill bb-pill-neutral">' + escapeHtml(capitalize(callStatus.toLowerCase())) + '</span>';
    }

    filteredCallLog() {
      const q = (this.logSearch || '').trim().toLowerCase();
      const f = this.logStatus || 'ALL';
      return this.callLog.filter((c) => {
        const qOk = !q ||
          c.guestName.toLowerCase().includes(q) ||
          c.phoneE164.toLowerCase().includes(q) ||
          c.eventTitle.toLowerCase().includes(q) ||
          c.snippet.toLowerCase().includes(q);
        const isFail = c.callStatus === 'FAILED' || c.callStatus === 'NO_ANSWER' || c.callStatus === 'BUSY';
        const fOk = f === 'ALL'
          || (f === 'COMING' && c.rsvpStatus === 'CONFIRMED')
          || (f === 'DECLINED' && c.rsvpStatus === 'DECLINED')
          || (f === 'FAILED' && isFail)
          || (f === 'WAITING' && !isFail && c.rsvpStatus !== 'CONFIRMED' && c.rsvpStatus !== 'DECLINED');
        return qOk && fOk;
      });
    }

    exportCsv() {
      const rows = this.filteredCallLog();
      if (!rows.length) {
        if (window.BakbakUI && typeof window.BakbakUI.toast === 'function') {
          window.BakbakUI.toast('No call rows to export.', 'warning');
        }
        return;
      }
      const csvEscape = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const header = ['Date & Time', 'Guest', 'Phone', 'Event', 'Call Status', 'RSVP Status', 'Duration (s)', 'Outcome'];
      const lines = [header.map(csvEscape).join(',')].concat(
        rows.map((r) => [
          formatDateTime(r.timestamp), r.guestName, r.phoneE164, r.eventTitle,
          r.callStatus, r.rsvpStatus, r.durationSeconds, r.snippet
        ].map(csvEscape).join(','))
      );
      const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'bakbak-call-results.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(a.href);
    }

    drawerMarkup() {
      return '<div class="ev-drawer-backdrop" id="ev-drawer-backdrop" hidden>' +
        '<aside class="ev-drawer" role="dialog" aria-modal="true" aria-labelledby="ev-drawer-title">' +
        '<div class="ev-drawer-head">' +
        '<div><h3 id="ev-drawer-title" class="sub" style="margin:0">Transcript &amp; Details</h3><p class="hint" id="ev-drawer-sub" style="margin:4px 0 0"></p></div>' +
        '<button type="button" class="ev-drawer-close" id="ev-drawer-close">Close</button>' +
        '</div>' +
        '<div id="ev-drawer-body"></div>' +
        '</aside></div>';
    }

    templateGlobalResultsMarkup() {
      const totalCalls = this.callLog.length;
      const answered = this.callLog.filter((c) => c.callStatus === 'COMPLETED' || c.callStatus === 'ANSWERED').length;
      const confirmed = this.callLog.filter((c) => c.rsvpStatus === 'CONFIRMED').length;
      const declined = this.callLog.filter((c) => c.rsvpStatus === 'DECLINED').length;
      const maybe = this.callLog.filter((c) => c.rsvpStatus === 'MAYBE' || c.rsvpStatus === 'CALLBACK_REQUESTED').length;
      const failed = this.callLog.filter((c) => c.callStatus === 'FAILED' || c.callStatus === 'NO_ANSWER' || c.callStatus === 'BUSY').length;
      const totalSec = this.callLog.reduce((sum, c) => sum + c.durationSeconds, 0);
      const avgSec = answered > 0 ? Math.round(totalSec / answered) : (totalCalls > 0 ? Math.round(totalSec / totalCalls) : 0);
      const answeredPct = totalCalls > 0 ? Math.round((answered / totalCalls) * 100) : 0;
      const confirmedPct = totalCalls > 0 ? Math.round((confirmed / totalCalls) * 100) : 0;
      const pctOf = (n) => (totalCalls > 0 ? Math.round((n / totalCalls) * 100) : 0);

      const header =
        '<div class="hub-head">' +
        '<div><h1 class="hub-title">Call Results &amp; Analytics</h1><p class="hub-sub">Overall call outcomes, RSVP conversions, and chronological call logs.</p></div>' +
        '<div class="res-head-actions">' +
        '<button type="button" class="btn" id="res-export">Export CSV</button>' +
        '<button type="button" class="btn" id="res-refresh">Refresh</button>' +
        '<button type="button" class="btn btn-primary" id="res-new-event">+ New event</button>' +
        '</div></div>';

      const kpiStrip =
        '<section class="res-kpi-grid" aria-label="Overall call metrics">' +
        '<div class="res-kpi-card"><span class="res-kpi-k">Total Calls Placed</span><span class="res-kpi-v">' + totalCalls + '</span><span class="res-kpi-sub">Across ' + this.allEvents.length + ' events</span></div>' +
        '<div class="res-kpi-card"><span class="res-kpi-k">Confirmed RSVPs</span><span class="res-kpi-v" style="color:#15803D">' + confirmed + '</span><span class="res-kpi-sub">' + confirmedPct + '% coming rate</span></div>' +
        '<div class="res-kpi-card"><span class="res-kpi-k">Average Call Duration</span><span class="res-kpi-v">' + avgSec + 's</span><span class="res-kpi-sub">Total ' + totalSec + 's talked</span></div>' +
        '<div class="res-kpi-card"><span class="res-kpi-k">Answered %</span><span class="res-kpi-v">' + answeredPct + '%</span><span class="res-kpi-sub">' + answered + ' answered · ' + failed + ' missed</span></div>' +
        '</section>';

      const outcomes = [
        { label: 'Confirmed (Coming)', count: confirmed, cls: 'yes' },
        { label: 'Declined', count: declined, cls: 'no' },
        { label: 'Tentative / Maybe', count: maybe, cls: 'maybe' },
        { label: 'Voicemail / Busy / Failed', count: failed, cls: 'fail' },
      ];
      const outcomesCard =
        '<section class="card"><h2 class="sub">Conversation Outcomes</h2>' +
        '<div class="res-outcomes">' +
        outcomes.map((o) =>
          '<div class="res-outcome-row">' +
          '<div class="res-outcome-top"><span>' + o.label + '</span><strong>' + o.count + ' (' + pctOf(o.count) + '%)</strong></div>' +
          '<div class="res-outcome-track"><div class="res-outcome-fill res-outcome-fill--' + o.cls + '" style="width:' + pctOf(o.count) + '%"></div></div>' +
          '</div>'
        ).join('') +
        '</div></section>';

      const recentItems = this.callLog.slice(0, 5);
      const activityCard =
        '<section class="card"><h2 class="sub">Recent Call Activity</h2>' +
        (recentItems.length
          ? '<div class="res-feed">' +
            recentItems.map((c) =>
              '<div class="res-feed-item">' +
              '<div class="res-feed-info"><span class="res-feed-name">' + escapeHtml(c.guestName) + '</span>' +
              '<span class="res-feed-meta">' + escapeHtml(c.eventTitle) + '</span></div>' +
              '<div class="res-feed-right">' + this.callStatusPillMarkup(c.callStatus, c.rsvpStatus) +
              '<span class="res-feed-time">' + escapeHtml(this.relativeTime(c.timestamp)) + '</span></div>' +
              '</div>'
            ).join('') + '</div>'
          : '<p class="hint" style="margin-top:14px">No calls placed yet. Launch a campaign to see live call activity here.</p>') +
        '</section>';

      const filteredLog = this.filteredCallLog();
      const chips = [['ALL', 'All'], ['COMING', 'Coming'], ['DECLINED', 'Declined'], ['WAITING', 'Waiting'], ['FAILED', 'Failed']];
      const logTable = filteredLog.length
        ? '<div class="table-wrap"><table class="table"><thead><tr>' +
          '<th>Date &amp; Time</th><th>Guest</th><th>Event</th><th>Status</th><th>Duration</th><th>Outcome / Transcript Snippet</th><th style="text-align:right">Transcript</th>' +
          '</tr></thead><tbody>' +
          filteredLog.map((c) =>
            '<tr>' +
            '<td style="white-space:nowrap;font-variant-numeric:tabular-nums">' + escapeHtml(formatDateTime(c.timestamp)) + '</td>' +
            '<td><strong>' + escapeHtml(c.guestName) + '</strong><div style="font-size:12px;color:var(--muted)">' + escapeHtml(c.phoneE164) + '</div></td>' +
            '<td><button type="button" class="res-event-tag" data-detail-open="' + escapeHtml(c.eventId) + '">' + escapeHtml(c.eventTitle) + '</button></td>' +
            '<td>' + this.callStatusPillMarkup(c.callStatus, c.rsvpStatus) + '</td>' +
            '<td style="font-variant-numeric:tabular-nums">' + (c.durationSeconds > 0 ? c.durationSeconds + 's' : '—') + '</td>' +
            '<td style="max-width:260px;font-size:13px;color:var(--body)">' + escapeHtml(c.snippet) + '</td>' +
            '<td style="text-align:right"><button type="button" class="btn btn-small" data-call-drawer="' + escapeHtml(c.callId) + '">View Transcript</button></td>' +
            '</tr>'
          ).join('') +
          '</tbody></table></div>'
        : '<p class="hint" style="margin-top:16px">' + (this.callLog.length ? 'No matching calls found.' : 'No calls have been placed yet.') + '</p>';

      const logCard =
        '<section class="card">' +
        '<div class="hub-controls">' +
        '<div><h2 class="sub">Call Log &amp; Transcripts</h2><p class="hint">Newest calls first across all events.</p></div>' +
        '<input type="search" class="hub-search" id="res-log-search" placeholder="Search guest, phone, event..." value="' + escapeHtml(this.logSearch) + '" aria-label="Search call log">' +
        '</div>' +
        '<div class="hub-pills" style="margin-top:14px">' +
        chips.map((ch) => '<button type="button" class="hub-pill' + (this.logStatus === ch[0] ? ' is-active' : '') + '" data-log-status="' + ch[0] + '">' + ch[1] + '</button>').join('') +
        '</div>' +
        logTable +
        '</section>';

      return header + kpiStrip + '<div class="res-mid-grid">' + outcomesCard + activityCard + '</div>' + logCard + this.drawerMarkup();
    }

    templateDetailMarkup(ev) {
      const m = ev.metrics;
      const total = m.totalGuests;
      const share = (c) => (total ? ((c / total) * 100).toFixed(1) : '0') + '%';
      const q = (this.detailSearch || '').trim().toLowerCase();
      const f = this.detailFilter || 'ALL';
      const filteredRows = ev.rows.filter((r) => {
        const qOk = !q || r.guestName.toLowerCase().includes(q) || r.phoneE164.toLowerCase().includes(q);
        const fOk = f === 'ALL'
          || (f === 'COMING' && r.rsvpStatus === 'CONFIRMED')
          || (f === 'DECLINED' && r.rsvpStatus === 'DECLINED')
          || (f === 'WAITING' && r.rsvpStatus !== 'CONFIRMED' && r.rsvpStatus !== 'DECLINED');
        return qOk && fOk;
      });

      const statusLabels = { CALLING: 'Calling', SCHEDULED: 'Scheduled', COMPLETED: 'Completed', DRAFT: 'Draft' };
      const iconSvg = eventIconSvgMarkup(guessEventIconKey(ev.title));
      const banner =
        '<div class="ev-banner">' +
        '<div class="ev-banner-left">' +
        '<div class="ev-banner-ico">' + iconSvg + '</div>' +
        '<div>' +
        '<div class="ev-banner-title-row"><h1 class="ev-banner-title">' + escapeHtml(ev.title) + '</h1>' +
        '<span class="hub-status hub-status--' + String(ev.hubStatus || 'DRAFT').toLowerCase() + '">' + (statusLabels[ev.hubStatus] || 'Draft') + '</span></div>' +
        '<div class="ev-banner-meta">' +
        '<span>' + escapeHtml(formatDateTime(ev.startsAt)) + '</span>' +
        (ev.venue ? '<span>' + escapeHtml(ev.venue) + '</span>' : '') +
        '<span>' + escapeHtml(languageLabel(ev.languageCode)) + '</span>' +
        '</div></div></div>' +
        '<div class="ev-banner-actions">' +
        '<button type="button" class="ev-banner-btn" data-wizard-open="' + escapeHtml(ev.id) + '">Edit setup</button>' +
        '<button type="button" class="ev-banner-btn ev-banner-btn--light" id="detail-refresh">Refresh</button>' +
        '</div></div>';

      const kpiStrip =
        '<section class="ev-kpi-card" aria-label="RSVP summary">' +
        '<div class="ev-kpi-grid">' +
        '<div class="ev-kpi-item"><span class="ev-kpi-k">Total guests</span><span class="ev-kpi-v">' + m.totalGuests + '</span></div>' +
        '<div class="ev-kpi-item"><span class="ev-kpi-k">Confirmed coming</span><span class="ev-kpi-v ev-kpi-v--yes">' + m.attending + '</span></div>' +
        '<div class="ev-kpi-item"><span class="ev-kpi-k">Declined</span><span class="ev-kpi-v ev-kpi-v--no">' + m.declined + '</span></div>' +
        '<div class="ev-kpi-item"><span class="ev-kpi-k">Waiting / Pending</span><span class="ev-kpi-v ev-kpi-v--wait">' + m.waiting + '</span></div>' +
        '</div>' +
        '<div class="ev-seg-bar" style="margin-top:16px">' +
        '<i class="ev-seg-yes" style="width:' + share(m.attending) + '"></i>' +
        '<i class="ev-seg-no" style="width:' + share(m.declined) + '"></i>' +
        '<i class="ev-seg-wait" style="width:' + share(m.waiting) + '"></i>' +
        '</div>' +
        '<div class="ev-kpi-cap"><span>' + m.attempted + ' of ' + m.totalGuests + ' guests reached (' + m.reachedPct + '%)</span>' +
        '<span>Confirmed headcount: ' + m.confirmedAttendees + ' · Call duration: ' + m.totalDuration + 's</span></div>' +
        '</section>';

      const filterChips = [['ALL', 'All'], ['COMING', 'Coming'], ['DECLINED', 'Declined'], ['WAITING', 'Waiting']];
      const tableMarkup = filteredRows.length
        ? '<div class="table-wrap"><table class="table"><thead><tr>' +
          '<th>Guest</th><th>Group</th><th>RSVP Status</th><th>Guest Count</th><th>Notes / Summary</th><th style="text-align:right">Action</th>' +
          '</tr></thead><tbody>' +
          filteredRows.map((row) =>
            '<tr>' +
            '<td><strong>' + escapeHtml(row.guestName) + '</strong><div style="font-size:12px;color:var(--muted)">' + escapeHtml(row.phoneE164) + '</div></td>' +
            '<td>' + escapeHtml(row.group || '—') + '</td>' +
            '<td>' + this.rsvpPillMarkup(row.rsvpStatus) + '</td>' +
            '<td>' + escapeHtml(row.attendeeCountDisplay) + '</td>' +
            '<td>' + escapeHtml(row.callResultDisplay) + '</td>' +
            '<td style="text-align:right"><button type="button" class="btn btn-small" data-guest-detail="' + escapeHtml(row.guestId) + '">Details</button></td>' +
            '</tr>'
          ).join('') +
          '</tbody></table></div>'
        : '<p class="hint" style="margin-top:16px">No guests match the current filter.</p>';

      const guestCard =
        '<section class="card">' +
        '<div class="hub-controls">' +
        '<div><h2 class="sub">Guest list &amp; RSVPs</h2><p class="hint">Click Details on any guest to view call outcome and transcript.</p></div>' +
        '<input type="search" class="hub-search" id="detail-search" placeholder="Search guest or phone..." value="' + escapeHtml(this.detailSearch) + '" aria-label="Search guest or phone">' +
        '</div>' +
        '<div class="hub-pills" style="margin-top:14px">' +
        filterChips.map((c) => '<button type="button" class="hub-pill' + (f === c[0] ? ' is-active' : '') + '" data-detail-filter="' + c[0] + '">' + c[1] + '</button>').join('') +
        '</div>' +
        tableMarkup +
        '</section>';

      return '<button type="button" class="ev-back-btn" id="detail-back">← Back to all results</button>' +
        banner + kpiStrip + guestCard + this.drawerMarkup();
    }

    template() {
      if (this.selectedEventId) {
        const ev = this.eventResults.find((item) => item.id === this.selectedEventId);
        if (ev) return this.templateDetailMarkup(ev);
      }
      return this.templateGlobalResultsMarkup();
    }

    async openCallDrawerById(callId, fallbackTitle, fallbackSub, fallbackStatus) {
      const backdrop = this.select('#ev-drawer-backdrop');
      const title = this.select('#ev-drawer-title');
      const sub = this.select('#ev-drawer-sub');
      const body = this.select('#ev-drawer-body');
      if (!backdrop || !body) return;
      if (title) title.textContent = fallbackTitle || 'Guest';
      if (sub) sub.textContent = fallbackSub || '';
      body.innerHTML = '<div class="skeleton skeleton-text" style="width:70%"></div>';
      backdrop.hidden = false;

      if (!callId) {
        body.innerHTML = '<div class="ev-drawer-attempt"><strong>Status: ' + escapeHtml(fallbackStatus || 'NOT CALLED') + '</strong><p class="hint" style="margin:0">No call transcript recorded yet.</p></div>';
        return;
      }
      try {
        const call = (await this.api.get('/calls/' + encodeURIComponent(callId))).data;
        if (!call) {
          body.innerHTML = '<p class="hint">No call details available.</p>';
          return;
        }
        const rsvpInfo = call.guest && call.guest.rsvp
          ? '<div class="ev-drawer-attempt"><strong>Extracted RSVP: ' + escapeHtml(call.guest.rsvp.status) + '</strong>' +
            (call.guest.rsvp.headcount != null ? '<span>Headcount: ' + Number(call.guest.rsvp.headcount) + '</span>' : '') + '</div>'
          : '';
        const attempts = Array.isArray(call.attempts) ? call.attempts : [];
        const lines = attempts.map((a) =>
          '<div class="ev-drawer-attempt">' +
          '<strong>Attempt ' + Number(a.attemptNo || 1) + ' · ' + escapeHtml(a.status || 'UNKNOWN') + '</strong>' +
          (a.transcript && a.transcript.extractedRsvpStatus ? '<span>Extracted: ' + escapeHtml(a.transcript.extractedRsvpStatus) + '</span>' : '') +
          '<p class="hint" style="margin:0">' + escapeHtml(a.transcript && a.transcript.rawText ? a.transcript.rawText : 'No transcript recorded.') + '</p>' +
          '</div>'
        ).join('');
        body.innerHTML = rsvpInfo + (lines || '<p class="hint">No call attempts recorded yet.</p>');
      } catch (err) {
        body.innerHTML = '<p class="hint">Unable to load call transcript right now.</p>';
      }
    }

    bindEvents() {
      if (!this._popBound) {
        this._popBound = true;
        window.addEventListener('popstate', () => {
          this.selectedEventId = new URLSearchParams(window.location.search).get('eventId') || null;
          this.render();
        });
      }
      if (!this.body) return;

      const resNew = this.select('#res-new-event');
      if (resNew) {
        resNew.addEventListener('click', () => {
          this.store.clear();
          window.location.href = '/event?new=1';
        });
      }
      const resExport = this.select('#res-export');
      if (resExport) resExport.addEventListener('click', () => this.exportCsv());
      const resRefresh = this.select('#res-refresh');
      if (resRefresh) resRefresh.addEventListener('click', () => this.runBusy(resRefresh, () => this.reload('Refreshed.')));

      const logSearch = this.select('#res-log-search');
      if (logSearch) {
        logSearch.addEventListener('input', () => {
          this.logSearch = logSearch.value;
          this.render();
          const next = this.select('#res-log-search');
          if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
        });
      }

      const detailSearch = this.select('#detail-search');
      if (detailSearch) {
        detailSearch.addEventListener('input', () => {
          this.detailSearch = detailSearch.value;
          this.render();
          const next = this.select('#detail-search');
          if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
        });
      }

      const backBtn = this.select('#detail-back');
      if (backBtn) backBtn.addEventListener('click', () => this.openDetail(null));

      const refreshBtn = this.select('#detail-refresh');
      if (refreshBtn) refreshBtn.addEventListener('click', () => this.runBusy(refreshBtn, () => this.reload('Refreshed.')));

      const closeDrawer = () => {
        const bd = this.select('#ev-drawer-backdrop');
        if (bd) bd.hidden = true;
      };
      const drawerClose = this.select('#ev-drawer-close');
      const drawerBackdrop = this.select('#ev-drawer-backdrop');
      if (drawerClose) drawerClose.addEventListener('click', closeDrawer);
      if (drawerBackdrop) {
        drawerBackdrop.addEventListener('click', (e) => { if (e.target === drawerBackdrop) closeDrawer(); });
      }

      this.body.onclick = (domEvent) => {
        const logStatusBtn = domEvent.target.closest('[data-log-status]');
        if (logStatusBtn) {
          this.logStatus = logStatusBtn.getAttribute('data-log-status') || 'ALL';
          this.render();
          return;
        }

        const filterBtn = domEvent.target.closest('[data-detail-filter]');
        if (filterBtn) {
          this.detailFilter = filterBtn.getAttribute('data-detail-filter') || 'ALL';
          this.render();
          return;
        }

        const detailBtn = domEvent.target.closest('[data-detail-open]');
        if (detailBtn) {
          this.openDetail(detailBtn.getAttribute('data-detail-open'));
          return;
        }

        const wizBtn = domEvent.target.closest('[data-wizard-open]');
        if (wizBtn) {
          const ev = this.eventResults.find((item) => item.id === wizBtn.getAttribute('data-wizard-open'));
          if (ev) {
            const firstTodo = ev.setupSteps.find((s) => !s.done);
            openEventInWizard(this.store, ev, firstTodo ? firstTodo.href : '/event');
          }
          return;
        }

        const callDrawerBtn = domEvent.target.closest('[data-call-drawer]');
        if (callDrawerBtn) {
          const cid = callDrawerBtn.getAttribute('data-call-drawer');
          const row = this.callLog.find((c) => c.callId === cid);
          this.openCallDrawerById(cid, row ? row.guestName : 'Guest', row ? (row.phoneE164 + ' · ' + row.eventTitle) : '', row ? row.callStatus : '');
          return;
        }

        const guestBtn = domEvent.target.closest('[data-guest-detail]');
        if (guestBtn) {
          const ev = this.eventResults.find((item) => item.id === this.selectedEventId);
          const gid = guestBtn.getAttribute('data-guest-detail');
          const row = ev && ev.rows ? ev.rows.find((r) => r.guestId === gid) : null;
          if (row) {
            this.openCallDrawerById(row.callId, row.guestName, (row.phoneE164 || '—') + ' · ' + (row.callResultDisplay || 'Not called'), row.callStatus);
          }
        }
      };
    }

    async reload(message) {
      await this.load();
      this.clearBannerMessages();
      this.render();
      if (message && window.BakbakUI && typeof window.BakbakUI.toast === 'function') {
        window.BakbakUI.toast(message, 'success');
      }
    }
  }

  class ExtractionsPage extends WorkflowPage {
    constructor(context) {
      super(context, null, true);
      this.navKey = 'extractions';
    }

    async load() {
      this.rows = (await this.api.get('/extractions')).data;
    }

    comingLabel(item) {
      const answer = (item.coming || '').toLowerCase();
      const labels = { yes: 'Yes, coming', no: 'No, not coming', maybe: 'Maybe', callback: 'Wants a call back' };
      if (labels[answer]) {
        return labels[answer];
      }
      const ended = { NO_ANSWER: 'No answer', BUSY: 'Busy', FAILED: 'Call failed', CANCELLED: 'Cancelled' };
      return ended[item.callStatus] || 'Waiting for the call';
    }

    row(item) {
      const answers = item.extractions.length
        ? item.extractions.map((answer) =>
          '<div><strong>' + escapeHtml(answer.name.replace(/_/g, ' ')) + ':</strong> ' + escapeHtml(answer.value === null ? '-' : answer.value) +
          (answer.confidence === null ? '' : ' <span class="hint">(' + Math.round(answer.confidence * 100) + '%)</span>') + '</div>').join('')
        : '<span class="hint">Not extracted yet</span>';
      const when = new Date(item.callDate).toLocaleString();
      return '<tr><td>' + escapeHtml(item.guestName || 'Guest') + '</td><td>' + escapeHtml(item.guestPhone) + '</td>' +
        '<td>' + escapeHtml(item.eventTitle) + '</td><td>' + escapeHtml(item.callStatus) + '<br><span class="hint">' + escapeHtml(when) + '</span></td>' +
        '<td><strong>' + escapeHtml(this.comingLabel(item)) + '</strong></td>' +
        '<td>' + (item.people === null ? '-' : Number(item.people)) + '</td>' +
        '<td>' + answers + '</td>' +
        '<td>' + (item.transcript ? '<details><summary>Show</summary><p class="hint">' + escapeHtml(item.transcript) + '</p></details>' : '<span class="hint">None</span>') + '</td></tr>';
    }

    template() {
      return '<section class="card"><h2 class="sub">Extractions from Bolna calls</h2>' +
        '<p class="hint">Everything Bolna pulled out of each call. Answers appear a few minutes after a call ends. <button class="btn btn-small" type="button" id="refresh">Refresh</button></p></section>' +
        '<section class="card">' + (this.rows.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th>Event</th><th>Call</th><th>Coming?</th><th>People</th><th>All extractions</th><th>Transcript</th></tr></thead><tbody>' +
            this.rows.map((item) => this.row(item)).join('') + '</tbody></table></div>'
          : '<p class="hint">No Bolna calls yet.</p>') + '</section>';
    }

    bindEvents() {
      this.body.onclick = (domEvent) => {
        const button = domEvent.target.closest('#refresh');
        if (button) {
          this.runBusy(button, async () => {
            await this.load();
            this.render();
          });
        }
      };
    }
  }

  /* ------------------------------------------------------------------ */
  /* App                                                                 */
  /* ------------------------------------------------------------------ */

  /** Paise to a rupee string, for example 600 becomes "Rs 6.00". */
  function formatRupees(paise) {
    return 'Rs ' + (Number(paise) / 100).toFixed(2);
  }

  class AdminPage extends WorkflowPage {
    constructor(context) {
      super(context, null, false);
      this.navKey = 'admin';
      writeViewAs(null);
    }

    async load() {
      if (!this.currentUser.isSuperAdmin) {
        this.overview = null;
        this.paymentRequests = [];
        return;
      }
      const [usersRes, reqsRes] = await Promise.all([
        this.api.get('/admin/users'),
        this.api.get('/admin/payment-requests').catch(() => ({ data: [] }))
      ]);
      this.overview = usersRes.data;
      this.paymentRequests = reqsRes.data || [];
    }

    userRow(user) {
      const low = user.balancePaise < this.overview.callPricePaise;
      const who = escapeHtml(user.name || '(no name)') + '<br><span class="hint">' + escapeHtml(user.email || user.phone || '') + '</span>';
      return '<tr data-user="' + escapeHtml(user.userId) + '"><td>' + who + (user.role === 'ADMIN' ? ' <span class="hint">admin</span>' : '') + '</td>' +
        '<td><strong' + (low ? ' style="color:#b3261e"' : '') + '>' + formatRupees(user.balancePaise) + '</strong>' + (low ? '<br><span class="hint">Out of minutes</span>' : '') + '</td>' +
        '<td>' + user.callsCharged + '</td><td>' + formatRupees(user.totalSpentPaise) + '</td><td>' + formatRupees(user.totalToppedUpPaise) + '</td>' +
        '<td>' + user.eventCount + '</td>' +
        '<td>' + (user.lastCallAt ? escapeHtml(new Date(user.lastCallAt).toLocaleDateString()) : '-') + '</td>' +
        '<td><form class="inline-form wallet-form" data-user="' + escapeHtml(user.userId) + '" style="margin:0;flex-wrap:nowrap">' +
        '<input class="input" name="amount" type="number" step="0.01" placeholder="Rs, use - to remove" aria-label="Amount in rupees" required>' +
        '<button class="btn btn-small btn-primary" type="submit">Apply</button></form></td>' +
        '<td><button class="btn btn-small" type="button" data-open-user="' + escapeHtml(user.userId) + '" data-user-name="' + escapeHtml(user.name || user.email || 'User') + '">Open account</button></td></tr>';
    }

    template() {
      if (!this.overview) {
        return '<section class="card"><h2 class="sub">Super admin only</h2><p class="hint">Your account does not have access to this page.</p></section>';
      }
      const totals = this.overview.totals;
      const reqRows = (this.paymentRequests || []).map((r) => {
        const who = escapeHtml(r.userName || '(no name)') + '<br><span class="hint">' + escapeHtml(r.userEmail || '') + '</span>';
        const actions = r.status === 'PENDING'
          ? '<button class="btn btn-small btn-primary" type="button" data-approve-req="' + escapeHtml(r.id) + '">Approve</button> ' +
            '<button class="btn btn-small" type="button" data-reject-req="' + escapeHtml(r.id) + '">Reject</button>'
          : '<span class="hint">' + escapeHtml(r.status) + '</span>';
        return '<tr><td>' + who + '</td><td>' + escapeHtml(r.tierLabel) + ' (' + r.guestCount + ')</td>' +
          '<td><strong>' + formatRupees(r.amountPaise) + '</strong></td><td>' + escapeHtml(r.reference || '-') + '</td>' +
          '<td>' + escapeHtml(r.status) + '</td><td>' + actions + '</td></tr>';
      }).join('');
      const reqSection = '<section class="card"><h2 class="sub">Payment Requests</h2>' +
        (reqRows
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>User</th><th>Package</th><th>Amount</th><th>Reference</th><th>Status</th><th>Action</th></tr></thead><tbody>' + reqRows + '</tbody></table></div>'
          : '<p class="hint">No payment requests submitted yet.</p>') + '</section>';

      return '<section class="card"><h2 class="sub">Super admin</h2>' +
        '<p class="hint">Everyone using BakBak. Pay as you go: ' + formatRupees(this.overview.callPricePaise) +
        ' per minute of call, GST included, billed when each call ends. Add credit to a user with the amount box; a negative amount removes credit.</p>' +
        '<ul class="stats" style="margin-top:16px">' +
        '<li class="stat"><span class="stat-k">Users</span><span class="stat-v">' + totals.users + '</span></li>' +
        '<li class="stat"><span class="stat-k">Balance held by users</span><span class="stat-v">' + formatRupees(totals.balancePaise) + '</span></li>' +
        '<li class="stat"><span class="stat-k">Calls billed / revenue</span><span class="stat-v">' + totals.callsCharged + ' / ' + formatRupees(totals.spentPaise) + '</span></li></ul></section>' +
        reqSection +
        '<section class="card"><div class="table-wrap"><table class="table"><thead><tr><th>User</th><th>Balance</th><th>Calls</th><th>Spent</th><th>Added</th><th>Events</th><th>Last call</th><th>Add credit</th><th></th></tr></thead><tbody>' +
        this.overview.users.map((user) => this.userRow(user)).join('') + '</tbody></table></div></section>';
    }

    bindEvents() {
      this.body.onclick = (domEvent) => {
        const approveBtn = domEvent.target.closest('[data-approve-req]');
        if (approveBtn) {
          const reqId = approveBtn.getAttribute('data-approve-req');
          this.runBusy(approveBtn, async () => {
            await this.api.post('/admin/payment-requests/' + encodeURIComponent(reqId) + '/approve');
            await this.load();
            this.render();
            this.showStatus('Payment request approved and wallet credited.');
          });
          return;
        }
        const rejectBtn = domEvent.target.closest('[data-reject-req]');
        if (rejectBtn) {
          const reqId = rejectBtn.getAttribute('data-reject-req');
          this.runBusy(rejectBtn, async () => {
            await this.api.post('/admin/payment-requests/' + encodeURIComponent(reqId) + '/reject');
            await this.load();
            this.render();
            this.showStatus('Payment request rejected.');
          });
          return;
        }
        const button = domEvent.target.closest('[data-open-user]');
        if (!button) {
          return;
        }
        writeViewAs({ id: button.getAttribute('data-open-user'), name: button.getAttribute('data-user-name') });
        this.saveState(emptyEventState());
        window.location.href = '/dashboard';
      };
      this.body.onsubmit = (domEvent) => {
        const form = domEvent.target.closest('.wallet-form');
        if (!form) {
          return;
        }
        domEvent.preventDefault();
        const rupees = Number(form.elements.amount.value);
        if (!Number.isFinite(rupees) || rupees === 0) {
          this.showError('Enter an amount in rupees, not zero.');
          return;
        }
        const label = (rupees > 0 ? 'Add ' : 'Remove ') + formatRupees(Math.abs(rupees) * 100) + ' for this user?';
        confirmAction(label, { title: 'Update Wallet', confirmLabel: 'Confirm' }).then((ok) => {
          if (!ok) return;
          this.runBusy(form.querySelector('button'), async () => {
            await this.api.post('/admin/users/' + encodeURIComponent(form.dataset.user) + '/wallet', { amountRupees: rupees });
            await this.load();
            this.render();
            this.showStatus('Wallet updated.');
          });
        });
      };
    }
  }

  class BakbakFrontendApp {
    constructor(pageClassesByName) {
      this.pageClassesByName = pageClassesByName;
      this.context = {
        store: new EventStateStore(window.localStorage, STORAGE_KEY),
        api: new BakbakApiClient(window.BAKBAK_API_BASE || DEFAULT_API_BASE_URL)
      };
    }

    start() {
      const pageName = document.body.getAttribute('data-page');
      const PageClass = this.pageClassesByName[pageName];
      if (PageClass) {
        new PageClass(this.context).init();
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    new BakbakFrontendApp({
      event: EventOverviewPage,
      guests: GuestImportPage,
      voice: VoicePickerPage,
      invitation: InvitationPage,
      'test-call': TestCallPage,
      launch: LaunchPage,
      dashboard: DashboardPage,
      events: EventListPage,
      results: ResultsPage,
      extractions: ExtractionsPage,
      admin: AdminPage
    }).start();
  });
})();

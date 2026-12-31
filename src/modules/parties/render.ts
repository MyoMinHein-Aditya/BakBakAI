/** Builds an occasion page. Same static HTML, stylesheet and theme switch as the landing page. */
import { CALL_LANGUAGES, OCCASIONS, type Occasion } from "./occasions";
import { occasionArt } from "./art";
import { buildDemo, LANGUAGE_GREETINGS } from "./script";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const e = escapeHtml;

export const callLanguageOptions = () =>
  CALL_LANGUAGES.map((code) => {
    const language = LANGUAGE_GREETINGS.find((entry) => entry.code === code)!;
    return { code, name: language.name, native: language.native };
  });

/** Data the landing page needs to draw the occasion cards, featured demos and languages. */
export function buildCatalog() {
  return {
    callLanguages: callLanguageOptions(),
    greetings: LANGUAGE_GREETINGS,
    occasions: OCCASIONS.map((occasion) => ({
      slug: occasion.slug,
      name: occasion.name,
      blurb: occasion.blurb,
      preview: occasion.preview,
      art: occasionArt(occasion.slug, occasion.name),
      demo: occasion.featured ? buildDemo(occasion) : null,
    })),
  };
}

/** The B mark that stands in for the first letter of "BakBak". */
const PATH =
  "M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39";
const MARK = `<svg class="bmark" viewBox="8 7 30 36" aria-hidden="true"><path d="${PATH}" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle class="bmark-dot" cx="12" cy="38" r="3.2"/></svg>`;
const LOGO = `<svg class="logo" viewBox="0 0 162 64" role="img" aria-label="BakBak.ai"><g transform="translate(-7.6 7) scale(0.95)"><path d="${PATH}" stroke="#111113" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="38" r="3.6" fill="#721C2A"/></g><text x="30" y="46" font-family="Crimson Pro, Georgia, serif" font-size="42" font-weight="600" fill="#111113" textLength="128" lengthAdjust="spacingAndGlyphs">akBak<tspan font-family="Inter, Arial, sans-serif" font-size="23" font-weight="500" fill="#721C2A" dx="2">.ai</tspan></text></svg>`;

const number = (index: number) => String(index + 1).padStart(2, "0");

function related(current: Occasion): string {
  const start = OCCASIONS.indexOf(current);
  return [1, 2, 3]
    .map((step) => (start + step) % OCCASIONS.length)
    .map((index) => {
      const occasion = OCCASIONS[index]!;
      return (
        `<a class="occ-card" href="/parties/${occasion.slug}" data-reveal>` +
        `<span class="occ-art">${occasionArt(occasion.slug, occasion.name)}</span>` +
        `<span class="occ-body"><i>${number(index)}</i><strong>${e(occasion.name)}</strong><span>${e(occasion.blurb)}</span><b>Explore demo →</b></span></a>`
      );
    })
    .join("");
}

export function renderOccasionPage(occasion: Occasion): string {
  const demo = JSON.stringify({ demo: buildDemo(occasion), languages: callLanguageOptions() })
    // Keeps the JSON from closing its own script tag.
    .replace(/</g, "\\u003c");
  const [first, second] = occasion.headline;
  const [title, event, when, where] = occasion.card;

  return `<!doctype html>
<html lang="en">
<head>
<script src="/js/theme.js"></script>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(occasion.name)} — AI voice invitations | BakBak.ai</title>
<meta name="description" content="${e(occasion.intro)}">
<link rel="icon" href="/assets/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Crimson+Pro:ital,wght@0,600;0,700;1,600;1,700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/landing.css">
<link rel="stylesheet" href="/css/parties.css">
</head>
<body class="party party-${occasion.slug}">
<a class="skip-link" href="#main">Skip to content</a>
<div class="progress" id="progress" aria-hidden="true"></div>
<div class="cursor" id="cursor" aria-hidden="true"><i class="cursor-dot"></i><span class="cursor-ring"><b class="cursor-label"></b></span></div>

<header class="top" id="top">
    <div class="wrap top-inner">
      <div class="nav-pill">
        <a href="/" aria-label="BakBak.ai home">${LOGO}</a>
        <nav class="top-links" aria-label="Main">
          <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="nav-more" aria-label="Menu"><i></i><i></i></button>
          <div class="nav-more" id="nav-more"><div class="nav-more-inner">
            <a href="/#occasions">Occasions</a>
            <a href="/#how">How it works</a>
            <a href="/#features">Features</a>
            <a href="/#demo">Live demo</a>
            <a href="/#pricing">Pricing</a>
            <a href="/signin">Sign in</a>
            <button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch between light and dark mode" title="Light or dark mode"></button>
          </div></div>
          <a class="btn btn-small" href="/signup">Get Started</a>
        </nav>
      </div>
    </div>
  </header>

<main id="main">
  <section class="hero party-hero">
    <div class="wrap">
      <p class="eyebrow">${e(occasion.name)}</p>
      <h1 class="hero-title">
        <span class="sr-only">${e(first)} ${e(second)}</span>
        <span class="hero-line" data-split="chars" aria-hidden="true">${e(first)}</span>
        <span class="hero-line is-accent" data-split="chars" aria-hidden="true">${e(second)}</span>
      </h1>

      <div class="hero-bottom">
        <div class="hero-copy">
          <p class="hero-sub" data-reveal>${e(occasion.intro)}</p>
          <div class="hero-actions" data-reveal style="--d:.12s">
            <button class="btn" type="button" data-play-demo data-magnetic="0.35" aria-controls="demo" aria-expanded="false">${e(occasion.cta)}</button>
            <a class="btn btn-ghost" href="/signup" data-magnetic="0.35">Create your invitation</a>
          </div>
          <ul class="facts" data-reveal style="--d:.2s" aria-label="Highlights">
            <li>Hindi, English, Marathi</li>
            <li>RSVPs and headcount from every call</li>
            <li>Every call is made on behalf of the host</li>
          </ul>
        </div>

        <div class="stage" aria-hidden="true">
          <div class="invite-card" data-depth="-0.05" data-drag data-cursor="drag">
            <p class="invite-kicker">You're invited</p>
            <p class="invite-title">${e(title)}</p>
            <p class="invite-title-sub">${e(event)}</p>
            <dl class="invite-meta">
              <div><dt>When</dt><dd>${e(when)}</dd></div>
              <div><dt>Where</dt><dd>${e(where)}</dd></div>
            </dl>
            <div class="wave wave-sm" data-bars="12"></div>
          </div>
          <div class="call-card" data-depth="0.04">
            <p class="bubble bubble-ai">Hi ${e(occasion.guest)}, it's BakBak.ai's assistant, calling about the ${e(event.toLowerCase())}. Can you make it?</p>
            <p class="bubble bubble-guest">Yes, I'll be there!</p>
            <p class="bubble bubble-ai bubble-late">Wonderful, you're on the list.</p>
          </div>
          <div class="wave stage-wave" data-depth="0.09" data-bars="18"></div>
          <span class="rsvp rsvp-a" data-depth="-0.12" data-drag data-cursor="drag"><i class="dot dot-yes"></i>${e(occasion.guest)} · Coming</span>
          <span class="rsvp rsvp-b" data-depth="0.14" data-drag data-cursor="drag"><i class="dot dot-wait"></i>Meera · Yet to reply</span>
        </div>
      </div>
    </div>
  </section>

  <section class="section-ink party-demo" id="demo" hidden>
    <div class="wrap">
      <p class="eyebrow eyebrow-light">Voice demo</p>
      <h2 class="big-title big-title-light">Hear how the call goes.</h2>
      <p class="party-lead">A scripted example with made-up names. Nobody's phone rings.</p>
      <div id="voice-demo"></div>
      <p class="party-fine">Want to talk to the assistant yourself? <a href="/test-call">Sign in and start a web call</a> with your own event.</p>
    </div>
  </section>

  <section class="occ-section is-band">
    <div class="wrap">
      <p class="eyebrow">What it handles</p>
      <h2 class="big-title" data-reveal>Made for ${e(occasion.name.toLowerCase())}.</h2>
      <ul class="party-caps">
        ${occasion.capabilities
          .map(
            ([heading, detail], index) =>
              `<li data-reveal style="--d:${index * 0.08}s"><span>${index + 1}</span><h3>${e(heading)}</h3><p>${e(detail)}</p></li>`
          )
          .join("")}
      </ul>
      <p class="party-fine">Calls are set up in Hindi, English or Marathi. <a href="/#languages">Hear greetings in more Indian languages</a>.</p>
    </div>
  </section>

  <section class="occ-section is-band is-soft">
    <div class="wrap">
      <p class="eyebrow">More occasions</p>
      <h2 class="big-title" data-reveal>Pick your next party.</h2>
      <div class="occ-grid">${related(occasion)}</div>
      <p class="party-fine"><a href="/#occasions">See all occasions →</a></p>
    </div>
  </section>

  <section class="final">
    <div class="wrap final-inner">
      <p class="eyebrow">Your next celebration</p>
      <h2 class="final-title" data-scrub>Your guests are waiting. Let BakBak.ai make the calls.</h2>
      <a class="orb" href="/signup" data-magnetic="0.4" data-cursor="go">
        <svg class="orb-ring" viewBox="0 0 200 200" aria-hidden="true">
          <defs><path id="orb-path" d="M100,100 m-80,0 a80,80 0 1,1 160,0 a80,80 0 1,1 -160,0"/></defs>
          <text><textPath href="#orb-path" textLength="498" lengthAdjust="spacing">GET STARTED • GET STARTED • GET STARTED • </textPath></text>
        </svg>
        <span class="orb-label">Get Started</span>
      </a>
      <a class="final-link" href="/signin">Already have an account? Sign in</a>
    </div>
  </section>
</main>

<footer class="foot">
  <div class="wrap">
    <p class="foot-mark" aria-hidden="true" data-trigger>${MARK}<span data-split="chars">akBak.ai</span></p>
    <div class="foot-row">
      <span>BakBak.ai · Voice invitations and RSVPs</span>
      <span>Every call starts by saying it is an assistant speaking on behalf of the host.</span>
    </div>
  </div>
</footer>

<script type="application/json" id="party-data">${demo}</script>
<script type="module" src="/js/parties/page.js"></script>
</body>
</html>`;
}

/* Live demo: a scripted AI call where the visitor picks the guest's reply, plus the voice sample player. */
import { reduce } from './core.js';
import { setLabel } from './interactions.js';
import { burst } from './confetti.js';

const INVITED = 12;

const OPENING = [
  { who: 'ai', text: 'Hi, this is BakBak, an AI assistant calling for Anaya and Rohan. Am I speaking with Priya?' },
  { who: 'guest', text: 'Yes, that\u2019s me.' },
  { who: 'ai', text: 'Lovely. Their engagement dinner is on Saturday, 14 February, at 7 PM at Lotus Garden. Can you join them?' }
];

const REPLIES = {
  yes: { guest: 'Yes, I\u2019ll be there!', ai: 'Wonderful, you\u2019re on the list. See you on Saturday!', outcome: 'yes' },
  no: { guest: 'Sorry, I can\u2019t make it.', ai: 'Thanks for telling us. They\u2019ll miss you. Have a lovely evening.', outcome: 'no' },
  maybe: { guest: 'Let me check first and get back to you.', ai: 'Of course. I\u2019ll check back with you on Thursday.', outcome: 'wait' }
};

function initSample() {
  const figure = document.getElementById('sample');
  const button = document.getElementById('sample-play');
  const audio = document.getElementById('sample-audio');
  if (!figure || !button || !audio) return;

  function setPlaying(isPlaying) {
    figure.classList.toggle('is-playing', isPlaying);
    button.setAttribute('aria-pressed', String(isPlaying));
    button.setAttribute('aria-label', isPlaying ? 'Pause voice sample' : 'Play voice sample');
    button.dataset.cursor = isPlaying ? 'pause' : 'play';
  }

  button.addEventListener('click', () => {
    if (audio.paused) audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    else audio.pause();
  });
  audio.addEventListener('ended', () => setPlaying(false));
  audio.addEventListener('pause', () => setPlaying(false));
}

function initCall() {
  const phone = document.getElementById('phone');
  const transcript = document.getElementById('transcript');
  const choices = document.getElementById('choices');
  const startButton = document.getElementById('demo-start');
  const statusLine = document.getElementById('call-status');
  const tallyYes = document.getElementById('tally-yes');
  const tallyNo = document.getElementById('tally-no');
  const tallyWait = document.getElementById('tally-wait');
  if (!phone || !transcript || !choices || !startButton) return;

  const tally = { yes: 0, no: 0 };
  let busy = false;
  let waitingForReply = false;

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, reduce ? 0 : ms));
  const setStatus = (text) => { statusLine.textContent = text; };

  function addMessage(who, text) {
    const node = document.createElement('p');
    node.className = `msg ${who === 'ai' ? 'msg-ai' : 'msg-guest'}`;
    node.textContent = text;
    transcript.appendChild(node);
    transcript.scrollTop = transcript.scrollHeight;
  }

  function showTyping(who) {
    const dots = document.createElement('div');
    dots.className = 'typing';
    dots.setAttribute('aria-label', `${who === 'ai' ? 'BakBak' : 'Priya'} is typing`);
    dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    transcript.appendChild(dots);
    transcript.scrollTop = transcript.scrollHeight;
    return dots;
  }

  async function speak(message) {
    const dots = showTyping(message.who);
    setStatus(message.who === 'ai' ? 'BakBak is speaking' : 'Priya is speaking');
    phone.classList.toggle('is-speaking', message.who === 'ai');
    await pause(message.who === 'ai' ? 1200 : 800);
    dots.remove();
    addMessage(message.who, message.text);
    phone.classList.remove('is-speaking');
  }

  function renderTally(changed) {
    tallyYes.textContent = tally.yes;
    tallyNo.textContent = tally.no;
    tallyWait.textContent = INVITED - tally.yes - tally.no;
    [tallyYes, tallyNo, tallyWait].forEach((element) => element.classList.remove('is-pop'));
    if (changed) {
      const element = changed === 'yes' ? tallyYes : tallyNo;
      void element.offsetWidth;
      element.classList.add('is-pop');
      tallyWait.classList.add('is-pop');
    }
  }

  function showEmpty() {
    transcript.textContent = '';
    const hint = document.createElement('p');
    hint.className = 'transcript-empty';
    hint.textContent = 'Press start to place the call.';
    transcript.appendChild(hint);
  }

  function resetCall() {
    showEmpty();
    choices.hidden = true;
    tally.yes = 0;
    tally.no = 0;
    renderTally();
    waitingForReply = false;
    setStatus('Ready to call Priya');
  }

  async function startCall() {
    if (busy) return;
    busy = true;
    startButton.disabled = true;
    resetCall();
    transcript.textContent = '';
    setStatus('Calling Priya');
    await pause(500);
    for (const message of OPENING) await speak(message);
    setStatus('Waiting for Priya');
    choices.hidden = false;
    waitingForReply = true;
    const first = choices.querySelector('.choice');
    if (first) first.focus({ preventScroll: true });
    busy = false;
  }

  async function answer(key, source) {
    if (busy || !waitingForReply) return;
    busy = true;
    waitingForReply = false;
    const buttons = choices.querySelectorAll('.choice');
    buttons.forEach((button) => { button.disabled = true; });
    const reply = REPLIES[key];
    await speak({ who: 'guest', text: reply.guest });
    await speak({ who: 'ai', text: reply.ai });
    if (reply.outcome === 'yes') tally.yes += 1;
    if (reply.outcome === 'no') tally.no += 1;
    renderTally(reply.outcome === 'wait' ? null : reply.outcome);
    if (reply.outcome === 'yes' && source) {
      const rect = source.getBoundingClientRect();
      burst(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
    setStatus('Call ended. RSVP saved');
    choices.hidden = true;
    buttons.forEach((button) => { button.disabled = false; });
    startButton.disabled = false;
    setLabel(startButton, 'Replay the call');
    busy = false;
  }

  resetCall();
  startButton.addEventListener('click', startCall);
  choices.addEventListener('click', (event) => {
    const target = event.target.closest('.choice');
    if (target) answer(target.dataset.reply, target);
  });
}

export function initDemo() {
  initSample();
  initCall();
}

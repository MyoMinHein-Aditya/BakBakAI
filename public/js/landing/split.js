/* Text splitting. Chars and words are wrapped in masks so they can rise into place. */

function makeMask(text, index) {
  const mask = document.createElement('span');
  mask.className = 'mask';
  const char = document.createElement('span');
  char.className = 'char';
  char.style.setProperty('--n', index);
  char.textContent = text;
  mask.appendChild(char);
  return mask;
}

/* Splits an element's text into per-letter masks. Callers keep a screen-reader copy elsewhere. */
export function splitChars(element, startIndex = 0) {
  const text = element.textContent.trim();
  element.textContent = '';
  let index = startIndex;
  text.split(' ').forEach((wordText, wordIndex, words) => {
    const word = document.createElement('span');
    word.className = 'word';
    Array.from(wordText).forEach((letter) => word.appendChild(makeMask(letter, index++)));
    element.appendChild(word);
    if (wordIndex < words.length - 1) element.appendChild(document.createTextNode(' '));
  });
  return index;
}

/* Splits into word masks. The words stay real text, so no extra aria is needed. */
export function splitWords(element) {
  const text = element.textContent.trim();
  element.textContent = '';
  const words = text.split(' ');
  words.forEach((wordText, index) => {
    const word = document.createElement('span');
    word.className = 'word';
    word.appendChild(makeMask(wordText, index));
    element.appendChild(word);
    if (index < words.length - 1) element.appendChild(document.createTextNode(' '));
  });
}

/* Splits into plain words for scroll scrubbing. Returns the word elements. */
export function splitScrub(element) {
  const text = element.textContent.trim();
  element.textContent = '';
  return text.split(' ').map((wordText, index, words) => {
    const word = document.createElement('span');
    word.className = 'sw';
    word.textContent = wordText;
    element.appendChild(word);
    if (index < words.length - 1) element.appendChild(document.createTextNode(' '));
    return word;
  });
}

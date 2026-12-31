/**
 * Original fine-line drawings, one per occasion: champagne gold on deep wine inside an arch,
 * like a printed invitation. The colours are fixed so they read the same in light and dark.
 */

const WINE = "#2a0e14";
const GOLD = "#d9bc85";

const sparkle = (x: number, y: number, s: number) =>
  `<path d="M${x} ${y - s}q0 ${s} ${s} ${s}q-${s} 0 -${s} ${s}q0-${s} -${s}-${s}q${s} 0 ${s}-${s}z" fill="${GOLD}" stroke="none"/>`;

const flute = (tilt: number, x: number) =>
  `<g transform="rotate(${tilt} ${x} 232)"><path d="M${x - 17} 96h34q2 46-6 66q-4 12-11 12t-11-12q-8-20-6-66z"/>` +
  `<path d="M${x - 17} 122h34M${x} 174v56M${x - 22} 232h44"/></g>`;

const laurel = (side: 1 | -1) =>
  `<path d="M${200 - side * 12} 236q${-side * 70} -12 ${-side * 66} -96"/>` +
  [[62, 222], [72, 200], [76, 176], [74, 154]]
    .map(([dx, y]) => `<ellipse cx="${200 - side * dx!}" cy="${y}" rx="5" ry="12" transform="rotate(${-side * 40} ${200 - side * dx!} ${y})"/>`)
    .join("");

const ART: Record<string, string> = {
  birthday:
    `<path d="M132 232v-46h136v46M152 186v-36h96v36M172 150v-30h56v30M112 232h176M162 248h76M200 232v16"/>` +
    `<path d="M132 200q17 16 34 0t34 0t34 0t34 0M152 163q12 11 24 0t24 0t24 0t24 0"/>` +
    `<path d="M200 120V94M200 66q11 13 0 22q-11-9 0-22z"/>` +
    sparkle(138, 112, 9) + sparkle(266, 130, 6),
  wedding:
    // A mandap: four pillars, a scalloped canopy and the kalash on top.
    `<path d="M126 240V134M274 240V134M154 240V134M246 240V134M112 240h176M100 252h200"/>` +
    `<path d="M112 134h176M120 134q14-44 80-52q66 8 80 52"/>` +
    `<path d="M126 134q18 30 37 0q18 30 37 0q19 30 37 0q19 30 37 0"/>` +
    `<circle cx="200" cy="68" r="9"/><path d="M200 59V46M192 82h16"/>` +
    `<path d="M200 186q22 22 0 38q-22-16 0-38zM178 236h44"/>`,
  anniversary:
    flute(5, 172) + flute(-5, 228) + sparkle(200, 68, 14) + sparkle(172, 76, 5) + sparkle(231, 84, 6),
  "family-gathering":
    `<circle cx="200" cy="132" r="70"/><path d="M200 252V112M200 174l-36-34M200 156l34-34M200 204l-24-22M174 252h52"/>` +
    [[164, 134], [234, 116], [200, 102], [172, 178], [146, 108], [252, 150], [222, 80], [176, 80]]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="${GOLD}" stroke="none"/>`)
      .join(""),
  "house-party":
    `<path d="M134 112h132q-6 56-66 60q-60-4-66-60zM200 172v62M164 236h72M148 130h104"/>` +
    `<path d="M232 130l30-56M262 74h18"/><circle cx="224" cy="145" r="9"/>` +
    sparkle(146, 80, 11) + sparkle(178, 62, 5) + sparkle(276, 148, 7),
  "baby-shower":
    `<path d="M222 82a78 78 0 1 0 50 122a64 64 0 1 1-50-122z"/>` +
    `<path d="M236 44v82"/>` + sparkle(236, 144, 18) + sparkle(276, 92, 8) + sparkle(130, 82, 6),
  engagement:
    `<circle cx="200" cy="188" r="56"/><circle cx="200" cy="188" r="48"/>` +
    `<path d="M168 98l16-22h32l16 22l-32 36zM168 98h64M184 76l-2 22l18 36l18-36l-2-22M182 98l18-22l18 22"/>` +
    sparkle(142, 86, 10) + sparkle(260, 108, 7),
  festivals:
    `<path d="M128 184q72 14 144 0q-10 46-72 48q-62-2-72-48zM152 244h96"/><path d="M160 202q40 14 80 0"/>` +
    `<path d="M200 98q34 40 0 72q-34-32 0-72zM200 132q14 18 0 32q-14-14 0-32z"/>` +
    `<path d="M200 82V62M234 92l12-16M166 92l-12-16M256 122l20-8M144 122l-20-8M258 154h20M142 154h-20"/>`,
  graduation:
    `<path d="M200 92l92 36l-92 36l-92-36zM152 148v46q48 30 96 0v-46"/>` +
    `<path d="M200 128l66 14v54"/><path d="M260 196h12l6 30h-24z"/>` +
    sparkle(142, 80, 9) + sparkle(264, 82, 6) + sparkle(200, 236, 8),
  corporate:
    `<path d="M170 92h60v36q-2 34-30 36q-28-2-30-36zM170 104h-18q0 28 24 32M230 104h18q0 28-24 32M200 164v34M180 198h40v18h-40zM170 216h60"/>` +
    laurel(1) + laurel(-1) + sparkle(200, 66, 11),
};

export function occasionArt(slug: string, label: string): string {
  const body = ART[slug];
  if (!body) throw new Error(`No illustration for occasion "${slug}"`);
  return (
    `<svg viewBox="0 0 400 300" role="img" aria-label="${label.replace(/&/g, "&amp;")} illustration" xmlns="http://www.w3.org/2000/svg">` +
    `<rect width="400" height="300" fill="${WINE}"/>` +
    `<g fill="none" stroke="${GOLD}" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M76 284V142a124 124 0 0 1 248 0v142" stroke-width="1" opacity=".55"/>` +
    `<path d="M86 284V142a114 114 0 0 1 228 0v142" stroke-width=".6" opacity=".35"/>` +
    `<g stroke-width="1.8">${body}</g></g></svg>`
  );
}

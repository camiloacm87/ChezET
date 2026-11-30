// Arte vectorial (SVG) de las cartas de UNO y de los naipes de Golpeado.
// Expone CardArt.uno(card), CardArt.playing(card) y CardArt.back(kind): cada una
// devuelve el SVG (como texto) que se inserta dentro del elemento de la carta.
(() => {
  const RED = '#c8102e';
  const BLACK = '#14161c';
  const GOLD = '#f4c542';
  const GOLD_DARK = '#9a7410';
  const UNO = { red: '#d62e2b', yellow: '#f2b705', green: '#1f9d55', blue: '#1f5fbf' };
  const FONT_UNO = "'Arial Black','Segoe UI Black','Helvetica Neue',Arial,sans-serif";
  const FONT_CARD = "Georgia,'Times New Roman',serif";

  // Definiciones compartidas (palos, recortes, patrón del dorso): se insertan una sola vez.
  const DEFS = `
    <symbol id="su-hearts" viewBox="0 0 100 100"><path d="M50 92C18 66 4 49 4 31 4 15 17 5 30 5c9 0 16 5 20 13 4-8 11-13 20-13 13 0 26 10 26 26 0 18-14 35-46 61z"/></symbol>
    <symbol id="su-diamonds" viewBox="0 0 100 100"><path d="M50 2C60 20 78 38 92 50 78 62 60 80 50 98 40 80 22 62 8 50 22 38 40 20 50 2z"/></symbol>
    <symbol id="su-spades" viewBox="0 0 100 100"><path d="M50 3C42 24 6 40 6 62c0 14 11 22 22 22 8 0 14-3 18-9-1 11-5 17-13 21h34c-8-4-12-10-13-21 4 6 10 9 18 9 11 0 22-8 22-22C94 40 58 24 50 3z"/></symbol>
    <symbol id="su-clubs" viewBox="0 0 100 100"><circle cx="50" cy="27" r="21"/><circle cx="26" cy="63" r="21"/><circle cx="74" cy="63" r="21"/><path d="M43 58l-6 38h26l-6-38z"/></symbol>
    <clipPath id="uno-clip-big"><ellipse cx="0" cy="0" rx="84" ry="132"/></clipPath>
    <clipPath id="uno-clip-small"><ellipse cx="0" cy="0" rx="46" ry="70"/></clipPath>
    <pattern id="back-lattice" width="22" height="22" patternUnits="userSpaceOnUse">
      <rect width="22" height="22" fill="#2a56ad"/>
      <path d="M0 0L22 22M22 0L0 22" stroke="#fff" stroke-opacity=".38" stroke-width="2"/>
      <circle cx="11" cy="11" r="2.2" fill="#fff" fill-opacity=".5"/>
    </pattern>`;
  let defsReady = false;
  function ensureDefs() {
    if (defsReady || !document.body) return;
    defsReady = true;
    const holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"><defs>${DEFS}</defs></svg>`;
    document.body.appendChild(holder);
  }

  const svg = (inner, extra = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" preserveAspectRatio="xMidYMid meet" ${extra}>${inner}</svg>`;

  const pip = (suit, cx, cy, size, flip) =>
    `<use href="#su-${suit}" x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}"` +
    `${flip ? ` transform="rotate(180 ${cx} ${cy})"` : ''}/>`;

  // ------------------------------------------------------------------ naipes
  const L = 88, M = 125, R = 162, T = 90, B = 260, C = 175;
  const THIRDS = [T, T + (B - T) / 3, T + 2 * (B - T) / 3, B];
  const PIPS = {
    '2': [[M, T], [M, B]],
    '3': [[M, T], [M, C], [M, B]],
    '4': [[L, T], [R, T], [L, B], [R, B]],
    '5': [[L, T], [R, T], [M, C], [L, B], [R, B]],
    '6': [[L, T], [R, T], [L, C], [R, C], [L, B], [R, B]],
    '7': [[L, T], [R, T], [M, (T + C) / 2], [L, C], [R, C], [L, B], [R, B]],
    '8': [[L, T], [R, T], [M, (T + C) / 2], [L, C], [R, C], [M, (C + B) / 2], [L, B], [R, B]],
    '9': [...THIRDS.flatMap(y => [[L, y], [R, y]]), [M, C]],
    '10': [...THIRDS.flatMap(y => [[L, y], [R, y]]),
      [M, (THIRDS[0] + THIRDS[1]) / 2], [M, (THIRDS[2] + THIRDS[3]) / 2]],
  };

  function court(rank, suit, col, red) {
    const robe = red ? '#b3182c' : '#22407a';
    const king = rank === 'K', queen = rank === 'Q';
    const hairBack = queen
      ? '<path d="M101 112Q98 86 125 86Q152 86 149 112Q152 142 141 153L109 153Q98 142 101 112z" fill="#6b3a17"/>'
      : king
        ? '<path d="M103 108Q103 90 125 90Q147 90 147 108L147 124 103 124z" fill="#8c8c8c"/>'
        : '<path d="M104 110Q104 92 125 92Q146 92 146 110Q146 120 140 125L110 125Q104 120 104 110z" fill="#8a5a2b"/>';
    const beard = king
      ? '<path d="M105 116Q106 144 125 147Q144 144 145 116Q137 131 125 131Q113 131 105 116z" fill="#a8a8a8" stroke="#6e6e6e" stroke-width="1"/>'
      : '';
    const headgear = king
      ? `<path d="M102 98V76L113 88 125 70 137 88 148 76V98z" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1.5"/>` +
        `<rect x="102" y="96" width="46" height="8" rx="2" fill="#e0a82e" stroke="${GOLD_DARK}" stroke-width="1.5"/>` +
        `<circle cx="125" cy="100" r="3" fill="${col}"/>`
      : queen
        ? `<path d="M105 97L107 80 116 90 125 75 134 90 143 80 145 97z" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1.5"/>` +
          `<rect x="105" y="95" width="40" height="7" rx="2" fill="#e0a82e" stroke="${GOLD_DARK}" stroke-width="1.5"/>`
        : `<path d="M99 99Q103 78 130 80 154 82 151 99z" fill="${col}"/>` +
          `<path d="M146 91Q172 72 169 52 159 75 139 87z" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1"/>`;
    const prop = king
      ? `<rect x="160" y="98" width="5" height="58" fill="#c9ccd3" stroke="#8a8d94" stroke-width="1"/><rect x="152" y="152" width="21" height="6" rx="2" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1"/>`
      : queen
        ? `<path d="M164 160V175" stroke="#2f7d3a" stroke-width="3"/><circle cx="164" cy="153" r="8" fill="${col}"/><circle cx="164" cy="153" r="3.2" fill="${GOLD}"/>`
        : `<path d="M162 175V100" stroke="#8a5a2b" stroke-width="4"/><path d="M162 98L176 112 162 122z" fill="#c9ccd3" stroke="#8a8d94" stroke-width="1"/>`;
    const half = `
      <path d="M70 175L85 142Q125 126 165 142L180 175z" fill="${robe}"/>
      <path d="M85 142Q125 126 165 142L158 153Q125 139 92 153z" fill="${GOLD}" stroke="${GOLD_DARK}" stroke-width="1"/>
      <path d="M112 134L125 152 138 134z" fill="#fff"/>
      ${hairBack}
      <circle cx="125" cy="116" r="19" fill="#f3cfa8" stroke="#6b4423" stroke-width="1.5"/>
      <circle cx="118" cy="113" r="2" fill="#2b1a0e"/><circle cx="132" cy="113" r="2" fill="#2b1a0e"/>
      <path d="M125 116V121" stroke="#c28a5e" stroke-width="1.4" fill="none"/>
      <path d="M119 126Q125 130 131 126" stroke="#8a2a2a" stroke-width="1.7" fill="none"/>
      ${beard}${headgear}${prop}
      <g fill="${col}">${pip(suit, 76, 82, 22)}</g>`;
    return `
      <rect x="56" y="58" width="138" height="234" rx="6" fill="#fffbea" stroke="${col}" stroke-width="2"/>
      <path d="M56 175H194" stroke="${col}" stroke-opacity=".35" stroke-width="1"/>
      <g>${half}</g>
      <g transform="rotate(180 125 175)">${half}</g>`;
  }

  function playing(card) {
    ensureDefs();
    const suit = card.color;
    const red = suit === 'hearts' || suit === 'diamonds';
    const col = red ? RED : BLACK;
    const rank = card.rank;
    const corner = flip => `<g${flip ? ' transform="rotate(180 125 175)"' : ''} fill="${col}">` +
      `<text x="28" y="54" text-anchor="middle" font-family="${FONT_CARD}" font-weight="700" ` +
      `font-size="${rank === '10' ? 40 : 48}">${rank}</text>${pip(suit, 28, 80, 28)}</g>`;
    let body = '';
    if (rank === 'J' || rank === 'Q' || rank === 'K') body = court(rank, suit, col, red);
    else if (rank === 'A') body = `<g fill="${col}">${pip(suit, M, C, 104)}</g>`;
    else {
      body = `<g fill="${col}">${(PIPS[rank] || []).map(([x, y]) => pip(suit, x, y, 44, y > C + 1)).join('')}</g>`;
    }
    return svg(`<rect width="250" height="350" fill="#fdfcf7"/>${corner(false)}${corner(true)}${body}`);
  }

  // --------------------------------------------------------------------- UNO
  // Iconos en una caja de 100x100, centrados en (50,50).
  const icon = {
    skip: c => `<circle cx="50" cy="50" r="36" fill="none" stroke="${c}" stroke-width="14"/>` +
      `<path d="M25 75L75 25" stroke="${c}" stroke-width="14" stroke-linecap="round"/>`,
    reverse: c => `<g fill="${c}" stroke="${c}" stroke-linejoin="round">` +
      `<path d="M16 36H66" stroke-width="13" stroke-linecap="round" fill="none"/><path d="M62 14L92 36 62 58z" stroke-width="3"/>` +
      `<path d="M84 64H34" stroke-width="13" stroke-linecap="round" fill="none"/><path d="M38 42L8 64 38 86z" stroke-width="3"/></g>`,
    draw2: c => `<g stroke="#fff" stroke-width="4"><rect x="14" y="20" width="44" height="62" rx="7" fill="${c}" transform="rotate(-14 36 51)"/>` +
      `<rect x="40" y="16" width="44" height="62" rx="7" fill="${c}" transform="rotate(12 62 47)"/></g>`,
  };
  const place = (art, cx, cy, s) => `<g transform="translate(${cx - 50 * s} ${cy - 50 * s}) scale(${s})">${art}</g>`;

  const QUAD = clip => `<g transform="translate(0 0)" clip-path="url(#${clip})">` +
    '<rect x="-100" y="-140" width="100" height="140" fill="#d62e2b"/>' +
    '<rect x="0" y="-140" width="100" height="140" fill="#1f5fbf"/>' +
    '<rect x="-100" y="0" width="100" height="140" fill="#f2b705"/>' +
    '<rect x="0" y="0" width="100" height="140" fill="#1f9d55"/></g>';

  const fanCards = (cx, cy, s) => {
    const colors = [UNO.red, UNO.yellow, UNO.green, UNO.blue];
    return `<g transform="translate(${cx} ${cy}) scale(${s})">` + colors.map((c, i) =>
      `<rect x="-17" y="-52" width="34" height="54" rx="5" fill="${c}" stroke="#fff" stroke-width="3.5" ` +
      `transform="rotate(${(i - 1.5) * 24} 0 36)"/>`).join('') + '</g>';
  };

  function unoCorner(card, c) {
    const wild = card.rank === 'wild' || card.rank === 'wild4';
    if (!wild && /^\d$/.test(card.rank)) {
      return `<text x="38" y="66" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
        `font-size="52" fill="#000" fill-opacity=".45" transform="translate(2 3)">${card.rank}</text>` +
        `<text x="38" y="66" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
        `font-size="52" fill="#fff">${card.rank}</text>`;
    }
    if (card.rank === 'wild') {
      return `<g transform="translate(36 54) scale(.3)">${QUAD('uno-clip-big')}</g>`;
    }
    if (card.rank === 'wild4') {
      return `<text x="38" y="64" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
        `font-size="38" fill="#fff" stroke="#000" stroke-opacity=".5" stroke-width="2" paint-order="stroke">+4</text>`;
    }
    if (card.rank === 'draw2') {
      return `<text x="38" y="64" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
        `font-size="38" fill="#fff" stroke="#000" stroke-opacity=".5" stroke-width="2" paint-order="stroke">+2</text>`;
    }
    const white = card.rank === 'skip' ? icon.skip('#fff') : icon.reverse('#fff');
    return place(white, 36, 50, .36);
  }

  function uno(card) {
    ensureDefs();
    const wild = card.rank === 'wild' || card.rank === 'wild4';
    const c = UNO[card.color];
    const base = c || '#15171c';
    let center;
    let oval;
    if (wild && !c) { // comodín sin color elegido: carta negra, óvalo de cuatro colores
      oval = `<g transform="translate(125 175) rotate(30)">${QUAD('uno-clip-big')}</g>`;
      center = card.rank === 'wild4' ? fanCards(125, 192, 1.1) : '';
    } else {
      oval = '<ellipse cx="125" cy="175" rx="84" ry="132" transform="rotate(30 125 175)" fill="#fff"/>';
      const col = c || '#15171c';
      if (/^\d$/.test(card.rank)) {
        center = `<text x="125" y="236" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
          `font-size="170" fill="#000" fill-opacity=".55" transform="translate(6 7)">${card.rank}</text>` +
          `<text x="125" y="236" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
          `font-size="170" fill="${col}">${card.rank}</text>`;
      } else if (card.rank === 'skip' || card.rank === 'reverse' || card.rank === 'draw2') {
        center = place(icon[card.rank](col), 125, 175, 1.55);
      } else if (card.rank === 'wild') { // comodín jugado: muestra el color elegido
        center = `<g transform="translate(125 175) rotate(30)">${QUAD('uno-clip-small')}</g>`;
      } else { // +4 jugado
        center = fanCards(125, 192, 1.0);
      }
    }
    const corner = flip => `<g${flip ? ' transform="rotate(180 125 175)"' : ''}>${unoCorner(card, c)}</g>`;
    return svg(`<rect width="250" height="350" rx="18" fill="${base}"/>${oval}${center}${corner(false)}${corner(true)}`);
  }

  // ------------------------------------------------------------------- dorsos
  function back(kind) {
    ensureDefs();
    if (kind === 'uno') {
      return svg('<rect width="250" height="350" rx="18" fill="#15171c"/>' +
        '<ellipse cx="125" cy="175" rx="92" ry="140" transform="rotate(30 125 175)" fill="#d62e2b"/>' +
        `<text x="125" y="200" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
        'font-size="78" fill="#000" transform="translate(4 5) rotate(-24 125 175)">UNO</text>' +
        `<text x="125" y="200" text-anchor="middle" font-family="${FONT_UNO}" font-weight="900" font-style="italic" ` +
        'font-size="78" fill="#ffd23a" transform="rotate(-24 125 175)">UNO</text>');
    }
    return svg('<rect width="250" height="350" fill="#f8f6ee"/>' +
      '<rect x="14" y="14" width="222" height="322" rx="6" fill="url(#back-lattice)" stroke="#1b3f87" stroke-width="3"/>' +
      '<rect x="22" y="22" width="206" height="306" rx="3" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2"/>' +
      '<circle cx="125" cy="175" r="44" fill="#fff" fill-opacity=".92" stroke="#1b3f87" stroke-width="3"/>' +
      '<g fill="#1b3f87"><use href="#su-spades" x="97" y="147" width="56" height="56"/></g>');
  }

  window.CardArt = { uno, playing, back };
})();

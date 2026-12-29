// Illustrated maps of the bin yards, traced from aerial photos. Not to scale: bins are drawn larger and farther apart
// than they are so they are easy to tap. Each bin is [x, y of its base, radius, wall height, white or steel].
window.Yards = (() => {
  const W = "w", S = "s";
  const tree = (x, y, r = 15) => `<circle cx="${x + 5}" cy="${y + 6}" r="${r}" fill="#00000026"/><circle cx="${x}" cy="${y}" r="${r}" fill="#3f7443"/><circle cx="${x - r * .28}" cy="${y - r * .3}" r="${r * .55}" fill="#5c9458"/>`;
  const row = (x, y0, y1, step) => { let s = ""; for (let y = y0, i = 0; y <= y1; y += step, i++) s += tree(x + (i % 2 ? 3 : -3), y, 13 + i % 3); return s; };
  const furrows = (w, h, gap) => { let s = ""; for (let x = gap / 2; x < w; x += gap) s += `M${x} 0V${h}`; return `<path d="${s}" stroke="#5d8c4a" stroke-width="5" opacity=".55"/>`; };

  const list = [
    { id: "home", name: "Home yard", short: "Home", w: 760, h: 870,
      bins: [[250, 135, 36, 62, W], [455, 215, 40, 74, W], [552, 222, 41, 58, S], [655, 372, 47, 56, S], [661, 484, 47, 56, S], [667, 596, 47, 56, S],
        [214, 345, 40, 70, W], [116, 362, 36, 64, W], [100, 462, 40, 66, W], [100, 562, 40, 66, W], [104, 662, 40, 66, W], [104, 762, 40, 66, W],
        [322, 512, 80, 82, S], [340, 690, 92, 86, S], [400, 826, 37, 48, S]],
      scene: `<rect width="760" height="870" fill="#8fb573"/>
        <path d="M0 160C120 130 300 150 420 130S640 120 640 230C650 300 575 330 572 420L580 640C580 760 540 850 440 870H0Z" fill="#d8c6a3"/>
        <path d="M640 250C690 270 720 262 760 262V300C710 304 670 306 620 300Z" fill="#d8c6a3"/>
        <path d="M200 385C300 350 420 370 460 440C500 540 490 660 470 740C420 790 280 800 200 770C170 640 170 480 200 385Z" fill="#a3c085"/>
        <path d="M30 240C200 200 400 270 510 290C545 420 520 600 520 760" fill="none" stroke="#c8b48e" stroke-width="10" stroke-linecap="round" opacity=".7"/>
        <g><path d="M0 0H150V104H0Z" fill="#00000022" transform="translate(8 10)"/><path d="M0 0H150V52H0Z" fill="#c9d1d8"/><path d="M0 52H150V84H0Z" fill="#aab5be"/><path d="M0 84H150V106H0Z" fill="#7e8b96"/><path d="M50 86H96V106H50Z" fill="#eef1f3"/><path d="M25 0V84M62 0V84M100 0V84M130 0V84" stroke="#97a4ae" stroke-width="2"/></g>
        ${row(735, 30, 235, 34)}${row(738, 330, 850, 36)}`,
    },
    { id: "bergen", name: "Bergen Binsite", short: "Bergen", w: 760, h: 560,
      bins: [[298, 420, 74, 100, S], [462, 420, 74, 100, S]],
      scene: `<rect width="760" height="560" fill="#719f57"/>${furrows(760, 560, 22)}
        <path d="M138 100C150 210 200 300 250 350H510C570 290 600 210 606 100" fill="none" stroke="#d8c6a3" stroke-width="44" stroke-linejoin="round"/>
        <ellipse cx="380" cy="400" rx="225" ry="92" fill="#d8c6a3"/>
        <path d="M718 100V560" stroke="#d8c6a3" stroke-width="26"/>
        <rect y="36" width="760" height="66" fill="#dccdb0"/><path d="M0 58H760M0 80H760" stroke="#c8b48e" stroke-width="5"/>
        <text x="380" y="77" text-anchor="middle" font-size="25" font-weight="700" fill="#4b3f28">37th St N</text>
        <g transform="translate(360 486)"><path d="M6 8H50V42H6Z" fill="#00000026"/><path d="M0 0H42V16H0Z" fill="#c9d1d8"/><path d="M0 16H42V36H0Z" fill="#8a97a2"/></g>`,
    },
  ];
  for (const y of list) y.spots = y.bins.map((b, i) => ({ id: `${y.id}_${i + 1}`, n: i + 1, yard: y, name: `${y.short} ${i + 1}` }));
  const spots = list.flatMap(y => y.spots);

  // info(spot) -> { act, id, label, pct, color, on }; label must already be escaped.
  function draw(yard, info) {
    const defs = `<defs>${[["w", "#e9e7df", "#ffffff", "#c4c1b5"], ["s", "#a9b4be", "#dfe5ea", "#7f8c98"]].map(([k, a, b, c]) => `<linearGradient id="wall-${k}"><stop offset="0" stop-color="${a}"/><stop offset=".35" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`).join("")}</defs>`;
    const one = (b, spot) => {
      const [x, y, r, h, kind] = b, f = r * .34, top = y - h, i = info(spot), edge = kind === W ? "#8d8a7d" : "#5b6874";
      const wall = t => `M${x - r} ${t}V${y}A${r} ${f} 0 0 0 ${x + r} ${y}V${t}A${r} ${f} 0 0 1 ${x - r} ${t}Z`;
      const ribs = [.25, .5, .75].map(k => `M${x - r} ${top + h * k}A${r} ${f} 0 0 0 ${x + r} ${top + h * k}`).join("");
      const peak = top - r * .62, level = y - h * i.pct / 100;
      return `<g role="button" tabindex="0" class="ybin${i.on ? " on" : ""}" data-act="${i.act}" data-id="${i.id}" aria-pressed="${!!i.on}" aria-label="${i.label}">
        <rect x="${x - r - 7}" y="${peak - 4}" width="${2 * r + 14}" height="${y + f - peak + 10}" fill="transparent"/>
        <ellipse cx="${x + r * .3}" cy="${y + f * .45}" rx="${r * 1.12}" ry="${f * 1.15}" fill="#00000030"/>
        <ellipse class="ring" cx="${x}" cy="${y + 2}" rx="${r + 11}" ry="${f + 11}"/>
        <path d="${wall(top)}" fill="url(#wall-${kind})"/>
        ${i.pct > 0 ? `<path d="${wall(level)}" fill="${i.color}"/><ellipse cx="${x}" cy="${level}" rx="${r}" ry="${f}" fill="${i.color}"/>` : ""}
        <path d="${ribs}" fill="none" stroke="${edge}" stroke-width="1.5" opacity=".45"/>
        <path d="${wall(top)}" fill="none" stroke="${edge}" stroke-width="2"/>
        <path d="M${x - r - 3} ${top}L${x - r * .14} ${peak}H${x + r * .14}L${x + r + 3} ${top}A${r + 3} ${f} 0 0 1 ${x - r - 3} ${top}Z" fill="${kind === W ? "#fbfaf6" : "#c3ccd4"}" stroke="${edge}" stroke-width="2" stroke-linejoin="round"/>
        <path d="M${x + r * .1} ${peak + 1}L${x + r + 1} ${top}A${r + 3} ${f} 0 0 1 ${x + r * .35} ${top + f * .95}Z" fill="#00000018"/>
        <circle cx="${x}" cy="${y - h * .36}" r="19" fill="#fff" stroke="#20208a" stroke-width="2.5"/><text x="${x}" y="${y - h * .36 + 8}" text-anchor="middle" font-size="23" font-weight="800" fill="#20208a">${spot.n}</text></g>`;
    };
    // Farthest back first, so nearer bins overlap the ones behind them.
    const order = yard.bins.map((b, i) => [b, yard.spots[i]]).sort((a, b) => a[0][1] - b[0][1]);
    return `<svg class="yard" viewBox="0 0 ${yard.w} ${yard.h}" role="group" aria-label="Map of ${yard.name}">${defs}${yard.scene}${order.map(o => one(...o)).join("")}</svg>`;
  }
  return { list, spots, draw };
})();

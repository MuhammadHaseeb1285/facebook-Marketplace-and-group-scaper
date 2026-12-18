// The town: a small hand-made 3D world on a 2D canvas. Every scraper is a place you can fly to.
const World = (() => {
  const canvas = document.getElementById('world'), pen = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const random = (a, b) => a + Math.random() * (b - a);

  // id: [x, y, name, colour]
  const PLACES = {
    home: [0, 0, 'The Watchtower', '#ffd36b'],
    watch: [-306, 87, 'Car Lot · Marketplace', '#ff6f91'],
    group: [87, -306, 'Town Square · Groups', '#5ab8ff'],
    comments: [312, -172, 'Chatter House · Comments', '#c49bff'],
    single: [310, 90, 'Billboard · Single post', '#ffb648'],
    ground: [90, 310, 'Gatehouse · Login & tools', '#4fe3c1'],
    files: [-172, 312, 'Vault · Settings & files', '#dfe6ff']
  };
  const TALL = {home: 318, watch: 85, group: 85, comments: 105, single: 180, ground: 125, files: 115};  // where each name tag sits
  let focus = 'home', panel = 0, lit = {}, busy = {}, mouse = 0, last = 0, time = 0;
  const cam = {x: 0, y: 0, zoom: .5, cx: 0, cy: 0, yaw: 0};
  let yawCos = 1, yawSin = 0;

  const stars = Array.from({length: 180}, () => [Math.random(), Math.random() * .6, random(.6, 2)]);
  const trees = [];
  while (trees.length < 90) {
    const x = random(-520, 520), y = random(-520, 520);
    const nearRoad = Object.values(PLACES).some(([px, py]) => {
      const t = Math.max(0, Math.min(1, (x * px + y * py) / (px * px + py * py || 1)));
      return Math.hypot(x - px * t, y - py * t) < 42 || Math.hypot(x - px, y - py) < 115;
    });
    if (!nearRoad && Math.hypot(x, y) < 520) trees.push([x, y, random(.7, 1.4)]);
  }
  const folk = Array.from({length: 26}, () => ({a: random(0, 6.28), r: random(18, 80), v: random(-.6, .6), c: ['#ffd1a1', '#8fd3ff', '#ff9fb4', '#b8f29b'][Math.floor(random(0, 4))]}));

  // world -> screen: turn around the tower, then isometric
  function turn(x, y) { return [x * yawCos - y * yawSin, x * yawSin + y * yawCos]; }
  function point(x, y, z = 0) {
    const [rx, ry] = turn(x - cam.x, y - cam.y);
    return [cam.cx + (rx - ry) * .866 * cam.zoom, cam.cy + ((rx + ry) * .5 - z) * cam.zoom];
  }
  function shape(points, fill, stroke) {
    pen.beginPath();
    points.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](x, y));
    pen.closePath();
    if (fill) { pen.fillStyle = fill; pen.fill(); }
    if (stroke) { pen.strokeStyle = stroke; pen.stroke(); }
  }
  const shade = (hex, k) => `rgb(${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * k))})`;

  function box(x, y, z, w, d, h, color, windows) {
    const corners = [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]];
    const normals = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    normals.forEach(([nx, ny], i) => {
      const [rx, ry] = turn(nx, ny);
      if (rx + ry <= 0) return;  // faces away
      const a = corners[i], b = corners[(i + 1) % 4];
      shape([point(...a, z), point(...b, z), point(...b, z + h), point(...a, z + h)], shade(color, rx > ry ? .62 : .42));
      if (!windows) return;
      for (let row = z + 12; row < z + h - 8; row += 18) for (let u = .12; u < .85; u += .24) {
        const at = (t, height) => point(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, height);
        const on = Math.sin(row * 7 + u * 31 + x + i + Math.floor(time / 3 + u * 9) * .7) > -.2;
        shape([at(u, row), at(u + .12, row), at(u + .12, row + 9), at(u, row + 9)], on ? windows : '#0c1430');
      }
    });
    shape(corners.map(c => point(...c, z + h)), shade(color, .85));
  }
  function glow(x, y, z, radius, color, alpha = .7) {
    const [sx, sy] = point(x, y, z), r = radius * cam.zoom;
    const g = pen.createRadialGradient(sx, sy, 0, sx, sy, r);
    g.addColorStop(0, color); g.addColorStop(1, 'transparent');
    pen.globalAlpha = alpha; pen.fillStyle = g; pen.fillRect(sx - r, sy - r, r * 2, r * 2); pen.globalAlpha = 1;
  }
  function ring(x, y, z, radius, color, width = 2) {
    const points = Array.from({length: 40}, (_, i) => point(x + Math.cos(i / 40 * 6.283) * radius, y + Math.sin(i / 40 * 6.283) * radius, z));
    pen.lineWidth = width * cam.zoom; shape(points, null, color);
  }

  const BUILD = {
    home(x, y) {  // the tower, with its turning beam
      const a = time * .6, far = 620;
      const beam = [point(x, y, 250), point(x + Math.cos(a - .13) * far, y + Math.sin(a - .13) * far), point(x + Math.cos(a + .13) * far, y + Math.sin(a + .13) * far)];
      pen.globalAlpha = .17; shape(beam, '#ffe9ad'); pen.globalAlpha = 1;
      box(x, y, 0, 110, 110, 18, '#5b6694');
      box(x, y, 18, 66, 66, 100, '#8792c4', '#ffd36b');
      box(x, y, 118, 48, 48, 110, '#98a3d4', '#ffd36b');
      box(x, y, 228, 76, 76, 8, '#5b6694');
      box(x, y, 236, 42, 42, 34, '#ffd36b');
      box(x, y, 270, 62, 62, 10, '#ff6f91');
      glow(x, y, 252, 110, '#ffd36b', .8);
    },
    watch(x, y) {
      box(x, y, 0, 190, 150, 4, '#343c66');
      box(x - 55, y - 45, 4, 66, 46, 46, '#ff6f91', '#fff1c9');
      for (let i = 0; i < 6; i++) box(x - 20 + (i % 3) * 45, y + 5 + Math.floor(i / 3) * 40, 4, 34, 18, 12, ['#ff6f91', '#5ab8ff', '#ffd36b'][i % 3]);
    },
    group(x, y) {
      ring(x, y, 2, 92, '#5ab8ff', 5); ring(x, y, 2, 60, '#5ab8ff66', 2);
      box(x, y, 0, 26, 26, 14, '#5ab8ff'); box(x, y, 14, 8, 8, 40, '#dfe6ff');
      folk.forEach(f => {
        const a = f.a + time * f.v * .5;
        const px = x + Math.cos(a) * f.r, py = y + Math.sin(a) * f.r, bob = Math.abs(Math.sin(time * 6 + f.a * 5)) * 2;
        box(px, py, bob, 6, 6, 10, f.c);
        box(px, py, bob + 11, 5, 5, 5, '#ffe3c4');
      });
    },
    comments(x, y) {
      box(x, y, 0, 100, 90, 62, '#8a6fd1', '#fff1c9'); box(x, y, 62, 112, 102, 10, '#c49bff');
      for (let i = 0; i < 5; i++) {
        const rise = (time * .28 + i / 5) % 1;
        const [sx, sy] = point(x + Math.sin(i * 2.4) * 45, y + Math.cos(i * 2.4) * 30, 90 + rise * 130), s = cam.zoom * (16 + i * 2);
        pen.globalAlpha = 1 - rise;
        pen.fillStyle = '#fff'; pen.beginPath(); pen.ellipse(sx, sy, s, s * .68, 0, 0, 6.283); pen.fill();
        pen.fillStyle = '#8a6fd1'; [-1, 0, 1].forEach(k => pen.fillRect(sx + k * s * .4 - 1.5, sy - 1.5, 3, 3));
        pen.globalAlpha = 1;
      }
    },
    single(x, y) {
      box(x - 45, y + 45, 0, 8, 8, 80, '#6b76a8'); box(x + 45, y - 45, 0, 8, 8, 80, '#6b76a8');
      const face = [point(x - 62, y + 62, 70), point(x + 62, y - 62, 70), point(x + 62, y - 62, 160), point(x - 62, y + 62, 160)];
      pen.lineWidth = 4 * cam.zoom; shape(face, '#ffb648', '#fff');
      const at = (u, v) => point(x - 62 + 124 * u, y + 62 - 124 * u, 70 + 90 * v);
      shape([at(.08, .2), at(.45, .2), at(.45, .8), at(.08, .8)], '#7a3d12');
      [.7, .52, .34].forEach((v, i) => shape([at(.54, v), at(.92 - i * .08, v), at(.92 - i * .08, v + .08), at(.54, v + .08)], '#fff'));
    },
    ground(x, y) {
      box(x - 46, y, 0, 32, 40, 86, '#2f9c87', '#fff1c9'); box(x + 46, y, 0, 32, 40, 86, '#2f9c87', '#fff1c9');
      box(x, y, 86, 130, 46, 20, '#4fe3c1');
      const lift = 22 + Math.sin(time) * 20;
      for (let i = -2; i <= 2; i++) box(x + i * 11, y, lift, 4, 4, 62 - lift * .6, '#dfe6ff');
    },
    files(x, y) {
      box(x, y, 0, 130, 110, 58, '#8c97c4'); box(x, y, 58, 142, 122, 12, '#dfe6ff'); box(x, y, 70, 60, 50, 18, '#aab4dc');
      const [sx, sy] = point(x, y + 56, 30), r = 17 * cam.zoom;
      pen.strokeStyle = '#ffd36b'; pen.lineWidth = 4 * cam.zoom; pen.beginPath(); pen.arc(sx, sy, r, 0, 6.283); pen.stroke();
      pen.beginPath(); pen.moveTo(sx, sy); pen.lineTo(sx + Math.cos(time) * r, sy + Math.sin(time) * r); pen.stroke();
    }
  };

  function draw(now) {
    const dt = Math.min(.05, (now - last) / 1000 || 0), w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    last = now; time += dt;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = w * dpr; canvas.height = h * dpr; }
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);

    const [fx, fy] = PLACES[focus], wide = w > 860;
    const free = w - (wide ? panel : 0);
    const zoom = focus === 'home' ? Math.min(free / 1050, h / 800) : Math.min(1.55, free / 520);
    const ease = still ? 1 : 1 - Math.pow(.02, dt);
    cam.x += (fx - cam.x) * ease; cam.y += (fy - cam.y) * ease;
    cam.zoom += (zoom - cam.zoom) * ease; cam.cx += (free / 2 - cam.cx) * ease;
    cam.cy += (h * (!wide && panel ? .34 : .52) - cam.cy) * ease;
    cam.yaw += ((still ? 0 : mouse * .35 + Math.sin(time * .08) * .08) - cam.yaw) * ease;
    yawCos = Math.cos(cam.yaw); yawSin = Math.sin(cam.yaw);

    const sky = pen.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#0b1030'); sky.addColorStop(.55, '#2b2f6b'); sky.addColorStop(1, '#0d1234');
    pen.fillStyle = sky; pen.fillRect(0, 0, w, h);
    pen.fillStyle = '#fff';
    stars.forEach(([x, y, s]) => { pen.globalAlpha = .3 + .6 * Math.abs(Math.sin(time * s + x * 40)); pen.fillRect(x * w, y * h, s, s); });
    pen.globalAlpha = 1;
    const moon = pen.createRadialGradient(w * .12, h * .2, 0, w * .12, h * .2, 110);
    moon.addColorStop(0, '#fff6d8'); moon.addColorStop(.22, '#fff6d8'); moon.addColorStop(.25, '#fff6d830'); moon.addColorStop(1, 'transparent');
    pen.fillStyle = moon; pen.fillRect(0, 0, w * .3, h * .45);

    // floating island
    const edge = (r, z) => Array.from({length: 48}, (_, i) => point(Math.cos(i / 48 * 6.283) * r, Math.sin(i / 48 * 6.283) * r, z));
    shape(edge(470, -150), '#0a0e26'); shape(edge(520, -85), '#141a40'); shape(edge(560, -26), '#232c5e'); shape(edge(570, 0), '#2c3b6e');
    shape(edge(540, 0), '#1f3a55');

    pen.lineCap = 'round';
    Object.entries(PLACES).forEach(([id, [px, py, , color]]) => {
      if (id === 'home') return;
      pen.strokeStyle = '#46507e'; pen.lineWidth = 34 * cam.zoom; pen.beginPath(); pen.moveTo(...point(0, 0)); pen.lineTo(...point(px, py)); pen.stroke();
      pen.strokeStyle = busy[id] ? color : '#aab4dc88'; pen.lineWidth = 3 * cam.zoom; pen.setLineDash([12 * cam.zoom, 16 * cam.zoom]);
      pen.lineDashOffset = -time * (busy[id] ? 90 : 12) * cam.zoom;
      pen.beginPath(); pen.moveTo(...point(0, 0)); pen.lineTo(...point(px, py)); pen.stroke(); pen.setLineDash([]);
      glow(px, py, 0, 190, color, busy[id] ? .5 : .22);
    });

    // back to front
    const depth = (x, y) => { const [rx, ry] = turn(x - cam.x, y - cam.y); return rx + ry; };
    const things = trees.map(([x, y, s]) => [depth(x, y), () => {
      box(x, y, 0, 5 * s, 5 * s, 10 * s, '#7a5a44');
      for (let i = 0; i < 3; i++) box(x, y, 10 * s + i * 9 * s, (24 - i * 6) * s, (24 - i * 6) * s, 8 * s, '#3f9d7a');
    }]);
    Object.entries(PLACES).forEach(([id, [x, y]]) => things.push([depth(x, y), () => BUILD[id](x, y)]));
    for (let i = 0; i < 4; i++) {  // cars on the road to the lot
      const u = (time * .09 + i / 4) % 1, [px, py] = PLACES.watch, x = px * u, y = py * u + (i % 2 ? 9 : -9);
      things.push([depth(x, y) + 1, () => { box(x, y, 2, 24, 13, 9, i % 2 ? '#ff6f91' : '#ffd36b'); box(x, y, 11, 12, 12, 6, '#dfe6ff'); glow(x - 16, y, 6, 22, '#fff6d8'); }]);
    }
    things.sort((a, b) => a[0] - b[0]).forEach(t => t[1]());

    Object.entries(PLACES).forEach(([id, [x, y, , color]]) => {
      if (!busy[id]) return;
      for (let i = 0; i < 3; i++) { const u = (time * .7 + i / 3) % 1; pen.globalAlpha = 1 - u; ring(x, y, 4, 60 + u * 110, color, 4); }
      pen.globalAlpha = 1;
      for (let i = 0; i < 4; i++) {  // findings flying back to the tower
        const u = (time * .35 + i / 4) % 1;
        const [sx, sy] = point(x * (1 - u), y * (1 - u), 90 + u * 170 + Math.sin(u * 3.14) * 130);
        pen.save(); pen.translate(sx, sy); pen.rotate(Math.sin(u * 9) * .3);
        pen.fillStyle = '#fff'; pen.fillRect(-11, -8, 22, 16); pen.fillStyle = color; pen.fillRect(-7, -4, 14, 2); pen.fillRect(-7, 1, 9, 2);
        pen.restore();
      }
    });

    // keep the clickable name tags on their buildings
    for (const tag of document.querySelectorAll('#places button')) {
      const [x, y] = PLACES[tag.dataset.go];
      const [sx, sy] = point(x, y, TALL[tag.dataset.go]);
      tag.classList.toggle('ready', lit[tag.dataset.go] === true);
      tag.classList.toggle('lacking', lit[tag.dataset.go] === false);
      tag.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
      const half = (tag.offsetWidth || 160) / 2;
      tag.hidden = false;
      tag.style.visibility = sx < half || sx > (wide ? free : w) - half || sy < 90 || sy > h - 90 ? 'hidden' : 'visible';
    }
    if (!still) requestAnimationFrame(draw);
  }

  document.getElementById('places').innerHTML = Object.entries(PLACES).map(([id, [, , name, color]]) => `<button data-go="${id}" style="--c:${color}">${name}</button>`).join('');
  addEventListener('mousemove', e => mouse = e.clientX / innerWidth - .5);
  requestAnimationFrame(draw);
  const redraw = () => still && requestAnimationFrame(draw);
  addEventListener('resize', redraw);
  return {
    places: PLACES,
    fly(id, panelWidth) { focus = id; panel = panelWidth; redraw(); },
    state(ready, running) { lit = ready; busy = running; redraw(); }
  };
})();

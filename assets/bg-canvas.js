'use strict';

/* Background canvas renderer with audio-inspired and minimalist modes */
(() => {
  const canvas = document.querySelector('#bgFx');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let frameId = 0;
  let elapsed = 0;
  let lastPulseAt = 0;
  const pointer = { x: -9999, y: -9999 };
  const pulseRings = [];

  const particles = Array.from({ length: 42 }, (_item, idx) => ({
    x: Math.random(),
    y: Math.random(),
    vx: (Math.random() - 0.5) * 0.00045,
    vy: (Math.random() - 0.5) * 0.00045,
    radius: 1.6 + (idx % 3) * 1.1
  }));

  function resizeCanvas() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.floor(innerWidth * dpr);
    canvas.height = Math.floor(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnPulse(x, y, maxRadius) {
    pulseRings.push({
      x,
      y,
      radius: 8,
      maxRadius: maxRadius || Math.min(innerWidth, innerHeight) * 0.32,
      alpha: 0.42
    });
    if (pulseRings.length > 14) pulseRings.shift();
  }

  addEventListener('resize', resizeCanvas);
  addEventListener('mousemove', event => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  });
  addEventListener('mouseleave', () => {
    pointer.x = -9999;
    pointer.y = -9999;
  });
  addEventListener('click', event => {
    if ((window.dhPrefs && window.dhPrefs.fundoEstilo) === 'pulsos') {
      spawnPulse(event.clientX, event.clientY, 240);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(frameId);
    else frameId = requestAnimationFrame(drawFrame);
  });

  resizeCanvas();

  function drawFrame() {
    if (document.hidden) return;
    elapsed += 0.014;

    const width = innerWidth;
    const height = innerHeight;
    const prefs = window.dhPrefs || {};
    const mode = prefs.fundoEstilo || 'ondas';
    ctx.clearRect(0, 0, width, height);

    const rgb = typeof window.dhHexToRgb === 'function'
      ? window.dhHexToRgb(prefs.cor || '#3fbf86')
      : '63,191,134';
    const isLight = prefs.tema === 'claro';

    if (mode === 'ondas') {
      for (let layer = 0; layer < 4; layer++) {
        ctx.beginPath();
        const baseY = height * (0.28 + layer * 0.16);
        const amplitude = 24 + layer * 9;

        for (let x = 0; x <= width + 24; x += 24) {
          const dx = x - pointer.x;
          const proximityLift = Math.max(0, 1 - Math.abs(dx) / 220) * 18;
          const y = baseY
            + Math.sin(x * 0.0055 + elapsed * (0.9 + layer * 0.2) + layer) * amplitude
            + Math.cos(x * 0.012 - elapsed * 0.6) * (amplitude * 0.35)
            - proximityLift;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.strokeStyle = `rgba(${rgb},${(isLight ? 0.22 : 0.32) - layer * 0.05})`;
        ctx.lineWidth = layer === 0 ? 2.2 : 1.4;
        ctx.stroke();
      }
    } else if (mode === 'espectro') {
      const barCount = Math.max(24, Math.floor(width / 26));
      const gap = 8;
      const barWidth = Math.max(4, (width - gap * (barCount + 1)) / barCount);
      const centerY = height * 0.56;
      const maxBar = height * 0.22;

      for (let i = 0; i < barCount; i++) {
        const norm = i / barCount;
        const x = gap + i * (barWidth + gap);
        const wave = Math.abs(Math.sin(norm * Math.PI * 3 + elapsed * 1.35))
          * (0.55 + 0.45 * Math.cos(norm * 9 - elapsed * 0.8));
        const pointerBoost = pointer.x >= 0
          ? Math.max(0, 1 - Math.abs(x + barWidth * 0.5 - pointer.x) / 180) * 0.38
          : 0;
        const barH = Math.max(6, (wave + pointerBoost) * maxBar);
        const alpha = (isLight ? 0.18 : 0.26) + wave * 0.14;

        ctx.fillStyle = `rgba(${rgb},${alpha})`;
        ctx.fillRect(x, centerY - barH * 0.5, barWidth, barH);
      }
    } else if (mode === 'pulsos') {
      if (elapsed - lastPulseAt > 1.25) {
        lastPulseAt = elapsed;
        spawnPulse(width * 0.5, height * 0.5, Math.max(width, height) * 0.38);
      }

      for (let i = pulseRings.length - 1; i >= 0; i--) {
        const ring = pulseRings[i];
        ring.radius += 1.35;
        const progress = ring.radius / ring.maxRadius;
        const currentAlpha = Math.max(0, ring.alpha * (1 - progress));

        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb},${isLight ? currentAlpha * 0.75 : currentAlpha})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        if (progress >= 1) pulseRings.splice(i, 1);
      }
    } else if (mode === 'aurora') {
      const blobs = [
        { cx: 0.25 + Math.sin(elapsed * 0.5) * 0.12, cy: 0.28 + Math.cos(elapsed * 0.4) * 0.1, rad: Math.max(width, height) * 0.42, alpha: 0.24 },
        { cx: 0.75 + Math.cos(elapsed * 0.45) * 0.12, cy: 0.65 + Math.sin(elapsed * 0.35) * 0.12, rad: Math.max(width, height) * 0.48, alpha: 0.18 },
        { cx: 0.5 + Math.sin(elapsed * 0.3) * 0.15, cy: 0.45 + Math.cos(elapsed * 0.55) * 0.1, rad: Math.max(width, height) * 0.34, alpha: 0.15 }
      ];

      for (const blob of blobs) {
        const gx = blob.cx * width;
        const gy = blob.cy * height;
        const grad = ctx.createRadialGradient(gx, gy, 10, gx, gy, blob.rad);
        grad.addColorStop(0, `rgba(${rgb},${isLight ? blob.alpha * 0.7 : blob.alpha})`);
        grad.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }
    } else if (mode === 'grade') {
      const step = 46;
      const shiftX = (elapsed * 16) % step;
      const shiftY = (elapsed * 10) % step;
      ctx.strokeStyle = `rgba(${rgb},${isLight ? 0.12 : 0.16})`;
      ctx.lineWidth = 1;

      for (let x = -step + shiftX; x < width + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }

      for (let y = -step + shiftY; y < height + step; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      if (pointer.x >= 0 && pointer.y >= 0) {
        const glow = ctx.createRadialGradient(pointer.x, pointer.y, 5, pointer.x, pointer.y, 170);
        glow.addColorStop(0, `rgba(${rgb},${isLight ? 0.24 : 0.34})`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, height);
      }
    } else if (mode === 'particulas') {
      for (const pt of particles) {
        pt.x += pt.vx;
        pt.y += pt.vy;
        if (pt.x < 0) pt.x = 1;
        if (pt.x > 1) pt.x = 0;
        if (pt.y < 0) pt.y = 1;
        if (pt.y > 1) pt.y = 0;
      }

      for (let i = 0; i < particles.length; i++) {
        const ax = particles[i].x * width;
        const ay = particles[i].y * height;

        for (let j = i + 1; j < particles.length; j++) {
          const bx = particles[j].x * width;
          const by = particles[j].y * height;
          const dist = Math.hypot(ax - bx, ay - by);
          if (dist < 135) {
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = `rgba(${rgb},${(1 - dist / 135) * (isLight ? 0.18 : 0.26)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        const pointerDist = Math.hypot(ax - pointer.x, ay - pointer.y);
        const boost = pointerDist < 160 ? (1 - pointerDist / 160) * 2.2 : 0;
        ctx.beginPath();
        ctx.arc(ax, ay, particles[i].radius + boost, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb},${isLight ? 0.45 : 0.65})`;
        ctx.fill();
      }
    }

    frameId = requestAnimationFrame(drawFrame);
  }

  frameId = requestAnimationFrame(drawFrame);
})();

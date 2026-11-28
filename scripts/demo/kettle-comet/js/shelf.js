// A small turntable: the selected item in front, the others further back and tucked behind it.
// A spring drives the position, so a click mid-turn keeps its momentum.
export const SHELF = { depth: 0.51, overlap: 0.53, strength: 0.2, duration: 0.6, bounce: 0.22 };

export function createShelf(el, items, { start = 0, onSelect } = {}) {
  el.innerHTML = items.map((it) => `<button class="item" tabindex="-1" aria-hidden="true"><span class="bags">${it.html}</span><span class="shadow"></span></button>`).join("");
  const nodes = [...el.children];
  const n = nodes.length, STEP = (Math.PI * 2) / n;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Spring from duration and bounce: stiffness (2π/d)², damping 4π(1 − bounce)/d, mass 1.
  const k = (2 * Math.PI / SHELF.duration) ** 2, c = (4 * Math.PI * (1 - SHELF.bounce)) / SHELF.duration;
  const spring = { x: start, v: 0, target: start };

  function place(p) {
    const w = nodes.map((node) => node.offsetWidth), i0 = Math.floor(p), f = p - i0;
    const wrap = (i) => ((i % n) + n) % n;
    const front = w[wrap(i0)] * (1 - f) + w[wrap(i0 + 1)] * f; // whatever is in front, blended mid-turn
    nodes.forEach((node, i) => {
      const a = (i - p) * STEP, near = (Math.cos(a) + 1) / 2;
      const s = SHELF.depth + (1 - SHELF.depth) * near ** 1.4;
      const x = (Math.sin(a) / Math.sin(STEP)) * (front / 2 + w[i] * s * (0.5 - SHELF.overlap));
      const fade = 1 - (SHELF.strength + (1 - SHELF.strength) * near ** 2);
      node.style.transform = `translateX(calc(-50% + ${x.toFixed(1)}px)) translateY(${(-(1 - near) * 46).toFixed(1)}px) scale(${s.toFixed(4)})`;
      node.style.zIndex = String(Math.round(near * 100) + 100);
      node.style.setProperty("--veil", (0.9 * fade).toFixed(3));
      node.style.filter = fade < 0.005 ? "none" : `saturate(${(1 - 0.3 * fade).toFixed(3)})`;
    });
  }

  let raf = 0, last = 0;
  function tick(now) {
    const dt = Math.min(1 / 30, (now - last) / 1000) / 4;
    last = now;
    for (let j = 0; j < 4; j++) { spring.v += (-k * (spring.x - spring.target) - c * spring.v) * dt; spring.x += spring.v * dt; }
    const moving = Math.abs(spring.v) > 1e-4 || Math.abs(spring.x - spring.target) > 1e-4;
    if (!moving) { spring.x = spring.target; spring.v = 0; }
    place(spring.x);
    raf = moving ? requestAnimationFrame(tick) : 0;
  }

  function select(i) {
    // Turn the short way round.
    let target = i;
    while (target - spring.target > n / 2) target -= n;
    while (spring.target - target > n / 2) target += n;
    spring.target = target;
    if (reduce) { spring.x = target; place(target); return; }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
  }

  nodes.forEach((node, i) => node.addEventListener("click", () => onSelect?.(i)));
  addEventListener("resize", () => place(spring.x));
  // Wait for the bags to load so their widths are known.
  Promise.all([...el.querySelectorAll("img")].map((img) => img.decode().catch(() => {}))).then(() => place(spring.x));
  place(spring.x);
  return { select };
}

// Pricing: three plans on the shelf, a row of sizes with a sliding underline, and a price that rolls when it changes.
import { createShelf } from "./shelf.js";

const BAG_250 = `<span class="bag" style="--src:url(assets/bag-250.webp)"><img src="assets/bag-250.webp" alt="" width="287" height="424"></span>`;
const BAG_1KG = `<span class="bag kg" style="--src:url(assets/bag-1kg.webp)"><img src="assets/bag-1kg.webp" alt="" width="400" height="582"></span>`;
const PLANS = [
  { name: "Solo", label: "One 250g bag", price: 18, bags: BAG_250 },
  { name: "Duo", label: "Two 250g bags", price: 32, bags: BAG_250 + BAG_250 },
  { name: "Office", label: "One 1kg bag", price: 32, bags: BAG_1KG },
];
const START = 1;

const sizes = document.querySelector("[data-sizes]");
const price = document.querySelector("[data-price]");
const subscribe = document.querySelector("[data-subscribe]");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

sizes.innerHTML = PLANS.map((p, i) => `<button role="radio" aria-checked="${i === START}">${p.label}</button>`).join("") + `<span class="bar" aria-hidden="true"></span>`;
const buttons = [...sizes.querySelectorAll("button")];
const bar = sizes.querySelector(".bar");
const shelf = createShelf(document.querySelector("[data-shelf]"), PLANS.map((p) => ({ html: p.bags })), { start: START, onSelect: (i) => select(i) });

function moveBar(b, animate) {
  const to = `translateX(${b.offsetLeft}px) scaleX(${b.offsetWidth})`;
  if (!animate || reduce) { bar.style.transform = to; return; }
  bar.animate([{ transform: bar.style.transform }, { transform: to }], { duration: 520, easing: "cubic-bezier(0.34, 1.3, 0.64, 1)" });
  bar.style.transform = to;
}

function rollPrice(value, dir) {
  if (reduce) { price.textContent = `$${value}`; return; }
  price.getAnimations().forEach((a) => a.cancel());
  const out = price.animate([{ transform: "none", opacity: 1 }, { transform: `translateY(${-14 * dir}px)`, opacity: 0 }], { duration: 140, easing: "ease-in", fill: "forwards" });
  out.onfinish = () => {
    price.textContent = `$${value}`;
    out.cancel();
    price.animate([{ transform: `translateY(${16 * dir}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 520, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" });
  };
}

let current = START;
function select(i) {
  if (i === current) return;
  const dir = Math.sign(i - current);
  current = i;
  buttons.forEach((b, j) => b.setAttribute("aria-checked", j === i));
  shelf.select(i);
  moveBar(buttons[i], true);
  rollPrice(PLANS[i].price, dir);
  subscribe.textContent = `Subscribe to ${PLANS[i].name}`;
}
buttons.forEach((b, i) => b.addEventListener("click", () => select(i)));

price.textContent = `$${PLANS[START].price}`;
subscribe.textContent = `Subscribe to ${PLANS[START].name}`;
requestAnimationFrame(() => moveBar(buttons[START], false));
addEventListener("resize", () => moveBar(buttons[current], false));

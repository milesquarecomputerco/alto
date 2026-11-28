// The hero: one photo per roast, switched by a row of dots in the roast's color.
const ROASTS = [
  { key: "light", label: "Light", name: "Kochere", notes: "Jasmine, peach, black tea", color: "#c9a57f", photo: "assets/roast-light.webp" },
  { key: "medium", label: "Medium", name: "Huila", notes: "Red apple, caramel, cocoa", color: "#8c5d3f", photo: "assets/roast-medium.webp" },
  { key: "dark", label: "Dark", name: "Night Shift", notes: "Dark chocolate, molasses, cedar", color: "#3a2a22", photo: "assets/roast-light.webp" },
];
const START = 1;

const photos = document.querySelector("[data-roast-photos]");
const dots = document.querySelector("[data-roast-dots]");
const caption = document.querySelector("[data-roast-caption]");

photos.innerHTML = ROASTS.map((r, i) => `<img src="${r.photo}" alt="${r.name}, a ${r.label.toLowerCase()} roast, in a kraft Kettle &amp; Comet bag" width="1800" height="1200" data-key="${r.key}" ${i === START ? "data-on" : 'loading="lazy"'}>`).join("");
dots.innerHTML = ROASTS.map((r, i) => `<button role="radio" aria-checked="${i === START}" aria-label="${r.label} roast, ${r.name}" style="--color:${r.color}"></button>`).join("");
const setCaption = (r) => { caption.innerHTML = `${r.name} <span class="muted">· ${r.notes}</span>`; };
setCaption(ROASTS[START]);

const buttons = [...dots.children];
let timer = 0;
function select(i) {
  if (buttons[i].getAttribute("aria-checked") === "true") return;
  buttons.forEach((b, j) => b.setAttribute("aria-checked", j === i));
  const r = ROASTS[i];
  photos.querySelectorAll("img").forEach((img) => img.toggleAttribute("data-on", img.dataset.key === r.key));
  // The caption fades out, changes, and fades back in.
  clearTimeout(timer);
  caption.classList.add("out");
  timer = setTimeout(() => { setCaption(r); caption.classList.remove("out"); }, 160);
}
buttons.forEach((b, i) => b.addEventListener("click", () => select(i)));
// Arrow keys move through the roasts, like any radio group.
dots.addEventListener("keydown", (e) => {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  const i = (buttons.findIndex((b) => b.getAttribute("aria-checked") === "true") + step + buttons.length) % buttons.length;
  select(i);
  buttons[i].focus();
});

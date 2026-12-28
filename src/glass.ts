// Liquid glass for the site's own surfaces, alongside the glass controls of
// components/liquid-glass.
//
// Refraction: a bar that content scrolls under bends what is behind it, as a
// cylinder of glass would. Each surface gets an SVG displacement map the size
// of the surface: a gentle lens across its height and a stronger bevel at its
// edges. Only Chromium renders an SVG filter inside backdrop-filter, so other
// browsers keep the frosted blur from the stylesheet.
//
// Light: cards and controls carry a soft highlight that follows the pointer,
// set through two CSS variables from one listener for the whole page.

const SVG_NS = 'http://www.w3.org/2000/svg';
const chromium = () => {
  const ua = navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } };
  return !!ua.userAgentData?.brands?.some(b => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand));
};

function defs(): SVGDefsElement {
  let svg = document.getElementById('glass-defs') as SVGSVGElement | null;
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'glass-defs';
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    svg.appendChild(document.createElementNS(SVG_NS, 'defs'));
    document.body.appendChild(svg);
  }
  return svg.firstChild as SVGDefsElement;
}

/** The displacement map: red moves the sample sideways, green up and down, 128 is still. */
function mapFor(w: number, h: number, bezel: number, lens: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    // Across the height a soft lens magnifies the middle a little.
    const ly = -((y + 0.5 - h / 2) / (h / 2)) * lens;
    for (let x = 0; x < w; x++) {
      let vx = 0, vy = ly;
      // Near an edge the bevel pulls the sample inward, so lines bend there.
      const top = y, bottom = h - 1 - y, left = x, right = w - 1 - x;
      const edge = Math.min(top, bottom, left, right);
      if (edge < bezel) {
        const t = (1 - edge / bezel) ** 2;
        if (edge === top) vy += t; else if (edge === bottom) vy -= t;
        else if (edge === left) vx += t * 0.6; else vx -= t * 0.6;
      }
      const i = (y * w + x) * 4;
      d[i] = 128 + Math.max(-1, Math.min(1, vx)) * 127;
      d[i + 1] = 128 + Math.max(-1, Math.min(1, vy)) * 127;
      d[i + 2] = 128; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

export interface RefractOptions { bezel?: number; lens?: number; scale?: number; blur?: number; saturate?: number }

/** Gives one element refracting glass. Returns a function that removes it. */
export function refract(el: HTMLElement, id: string, o: RefractOptions = {}): () => void {
  if (!chromium() || window.matchMedia('(prefers-reduced-transparency: reduce)').matches) return () => undefined;
  const { bezel = 14, lens = 0.35, scale = 26, blur = 7, saturate = 1.7 } = o;
  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.id = id;
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
  const image = document.createElementNS(SVG_NS, 'feImage');
  image.setAttribute('result', 'map'); image.setAttribute('preserveAspectRatio', 'none');
  const bend = document.createElementNS(SVG_NS, 'feDisplacementMap');
  bend.setAttribute('in', 'SourceGraphic'); bend.setAttribute('in2', 'map');
  bend.setAttribute('scale', String(scale));
  bend.setAttribute('xChannelSelector', 'R'); bend.setAttribute('yChannelSelector', 'G');
  filter.append(image, bend);
  defs().appendChild(filter);
  let last = '';
  const size = () => {
    const w = Math.max(1, Math.min(2400, Math.round(el.offsetWidth)));
    const h = Math.max(1, Math.round(el.offsetHeight));
    const key = `${w}x${h}`;
    if (key === last) return;
    last = key;
    for (const [n, v] of [['x', '0'], ['y', '0'], ['width', String(w)], ['height', String(h)]]) { filter.setAttribute(n, v); image.setAttribute(n, v); }
    image.setAttribute('href', mapFor(w, h, bezel, lens));
    el.style.backdropFilter = `url(#${id}) blur(${blur}px) saturate(${saturate})`;
    el.classList.add('is-refracting');
  };
  const ro = new ResizeObserver(size);
  ro.observe(el);
  size();
  return () => { ro.disconnect(); filter.remove(); el.style.backdropFilter = ''; el.classList.remove('is-refracting'); };
}

const LIT = '.job-card,.ft-card,.sa-company-head,.chip,.sa-chip,.status-bar,.search-bar,.source-card,.ft-more,.sa-index-item,.side-small,.nav-item,.coverage-chip,.ft-apply,.view-button,.save-button';
let lightOn = false;
/** One pointer listener for the whole page moves each surface's highlight. */
export function startGlassLight() {
  if (lightOn || typeof window === 'undefined') return;
  lightOn = true;
  let frame = 0, ev: PointerEvent | null = null;
  window.addEventListener('pointermove', e => {
    ev = e;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const t = ev && (ev.target as Element | null)?.closest?.(LIT) as HTMLElement | null;
      if (!t || !ev) return;
      const r = t.getBoundingClientRect();
      t.style.setProperty('--mx', `${ev.clientX - r.left}px`);
      t.style.setProperty('--my', `${ev.clientY - r.top}px`);
    });
  }, { passive: true });
}

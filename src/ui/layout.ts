import { layoutFor, type Layout } from '../core/layout';
import { byId } from './dom';

/** What opens an on-screen keyboard. */
const TYPED_IN = 'input:not([type="checkbox"]), textarea:not([readonly])';
/** How long, in milliseconds, a click may take to follow the release. */
const CLICK_DELAY = 100;
/** How long, in milliseconds, an on-screen keyboard may take to close. */
const KEYBOARD_DELAY = 500;
const TABS = ['trim', 'crop', 'output'] as const;
type Tab = (typeof TABS)[number];

const tabOf = (name: Tab) => byId<HTMLButtonElement>(`tab-${name}`);
const panelOf = (name: Tab) => byId(`panel-${name}`);
/** The FFmpeg command is outside the panels, so that exporting doesn't lock it, but shows with the output settings. */
const holds = (name: Tab, element: Element) =>
  panelOf(name).contains(element) || (name === 'output' && byId('command-section').contains(element));

/** Picks the layout for the window. The styles for each are in layout.css and landscape.css. */
export function mountLayout() {
  const choose = mountTabs();
  const moveTrimTools = trimToolsMover();

  const change = (layout: Layout) => {
    const focused = document.activeElement as HTMLElement;
    const short = layout === 'short';
    // The tabs are about to go, so what has the focus passes it on to the controls they showed.
    const left = TABS.find((name) => tabOf(name) === focused);
    const next = left && !short ? firstControl(panelOf(left)) : focused;

    moveTrimTools(short);
    for (const name of TABS) {
      const panel = panelOf(name);
      if (short) {
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', `tab-${name}`);
        if (holds(name, focused)) choose(name);
      } else {
        panel.removeAttribute('role');
        panel.removeAttribute('aria-labelledby');
      }
    }
    document.body.dataset.layout = layout;
    // Elements lose the focus as they move.
    if (next && next !== document.body && next !== document.activeElement) next.focus();
  };

  /** The fingers that are down, and the mouse while its main button is. */
  const pressed = new Set<number>();
  /** When any on-screen keyboard will have closed. */
  let keyboardGone = 0;
  /** The window's width when the layout last suited it. */
  let width = 0;
  const update = () => {
    // Moving what is being pressed would lose the click.
    if (pressed.size > 0) return;
    const layout = layoutFor((query) => matchMedia(query).matches);
    const { clientWidth } = document.documentElement;
    if (layout === document.body.dataset.layout) {
      width = clientWidth;
      return;
    }
    // An on-screen keyboard lowers the window, and rearranging the page would close it again. It never changes the width.
    if (clientWidth === width && document.activeElement?.matches(TYPED_IN)) return;
    // It also leaves the window low for a moment after the focus has gone.
    const wait = keyboardGone - performance.now();
    if (layout === 'short' && wait > 0) setTimeout(update, wait);
    else {
      change(layout);
      // Again, as a scrollbar may have come or gone.
      width = document.documentElement.clientWidth;
    }
  };
  update();
  addEventListener('resize', update);
  // Later, as the focus may be on its way to another field, and a click may still be to come.
  const updateLater = () => setTimeout(update, CLICK_DELAY);
  addEventListener('focusout', ({ target }) => {
    if ((target as Element).matches(TYPED_IN)) keyboardGone = performance.now() + KEYBOARD_DELAY;
    updateLater();
  });
  const release = ({ pointerId }: PointerEvent) => pressed.delete(pointerId) && updateLater();
  addEventListener(
    'pointerdown',
    ({ pointerId, button, target }) => {
      // Native menus may take the release, and choosing from them doesn't need the click.
      if (button === 0 && !(target instanceof Element && target.closest('select'))) pressed.add(pointerId);
    },
    { capture: true },
  );
  for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, release, { capture: true });
  // For releases that went elsewhere.
  addEventListener('pointermove', (event) => event.buttons === 0 && release(event), { capture: true });
  for (const type of ['contextmenu', 'blur']) addEventListener(type, () => (pressed.clear(), updateLater()));

  // Its height varies with its message, and focused controls mustn't end up behind it.
  const bar = byId('export-bar');
  new ResizeObserver(() => document.documentElement.style.setProperty('--export-bar', `${bar.offsetHeight}px`)).observe(bar);
}

/** The first that can be used and wouldn't open an on-screen keyboard. */
const firstControl = (panel: HTMLElement) =>
  [...panel.querySelectorAll<HTMLElement>('button:enabled, select:enabled')].find((control) => control.checkVisibility());

/** Runs the tabs of the short layout. Returns a function that chooses one. */
function mountTabs(): (name: Tab) => void {
  const choose = (chosen: Tab) => {
    byId('panel-tabs').parentElement!.dataset.tab = chosen;
    for (const name of TABS) {
      tabOf(name).setAttribute('aria-selected', String(name === chosen));
      tabOf(name).tabIndex = name === chosen ? 0 : -1;
    }
  };
  /** For the user's own choice. The tabs share a scroller, so another would open part-way down. */
  const turnTo = (name: Tab) => {
    if (tabOf(name).getAttribute('aria-selected') === 'true') return;
    choose(name);
    document.querySelector('.scroller')!.scrollTop = 0;
  };
  TABS.forEach((name, i) => {
    tabOf(name).addEventListener('click', () => turnTo(name));
    tabOf(name).addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const last = TABS.length - 1;
      const to = { ArrowLeft: i === 0 ? last : i - 1, ArrowRight: i === last ? 0 : i + 1, Home: 0, End: last }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      // Arrows would move the playhead as well.
      event.stopPropagation();
      turnTo(TABS[to]!);
      tabOf(TABS[to]!).focus();
    });
  });
  choose('trim');
  return choose;
}

/**
 * Moves the trim controls into their tab, with what goes with the playhead first, or back above the track. They change
 * places in the document, not just on screen, so that Tab goes from top to bottom.
 */
function trimToolsMover(): (intoTab: boolean) => void {
  const tools = byId('trim-tools');
  const inRow = [...tools.children];
  const [speed, fields, parts, zoom] = inRow as [Element, Element, Element, Element];
  const sequence = byId('sequence');
  return (intoTab) => {
    if (intoTab) panelOf('trim').append(parts, fields, zoom, speed, sequence);
    else {
      tools.append(...inRow);
      byId('timeline').append(sequence);
    }
  };
}

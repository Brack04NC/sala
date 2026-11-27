/** Configurazione installazione: modifica questo file nei sorgenti e ricrea la build.
 * Nessun controllo nell'app modifica questi valori. Non inserire segreti: il sito è statico.
 * Per un nuovo cliente usa un diverso storageKey; per aggiornare questo cliente conservalo.
 */
export const restaurantConfig = {
  id: "osteria-del-borgo",
  storageKey: "sala-osteria-demo-v1",
  name: "Osteria del Borgo",
  legalName: "",
  description: "Ospitalità, un tavolo alla volta.",
  address: "",
  phone: "",
  email: "",
  website: "",
  vatNumber: "",
  logo: "", // Es. /cliente/logo.svg, da includere in public/cliente/
  favicon: "/favicon.svg",
  initials: "OB",
  timeZone: "Europe/Rome",
  service: { start: 1080, end: 1500, cutoff: 60, defaultView: 1170 },
  colors: {
    primary: "#225e4f",
    primaryDark: "#173c32",
    accent: "#ddebba",
    background: "#f7f8f4",
    text: "#25392f",
  },
  suite: { name: "Risto", room: "Sala", menu: "Lume", menuUrl: "" },
} as const;

export function applyRestaurantConfig() {
  const root = document.documentElement;
  const colors = restaurantConfig.colors;
  for (const [key, value] of Object.entries({
    green: colors.primary,
    dark: colors.primaryDark,
    lime: colors.accent,
    cream: colors.background,
    ink: colors.text,
  })) {
    root.style.setProperty(`--${key}`, value);
  }
  document.title = `${restaurantConfig.suite.room} · ${restaurantConfig.name} | ${restaurantConfig.suite.name}`;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", colors.primary);
  document
    .querySelector('meta[name="description"]')
    ?.setAttribute(
      "content",
      `${restaurantConfig.suite.room}, parte di ${restaurantConfig.suite.name} · ${restaurantConfig.name}. Gestione di sala e prenotazioni.`,
    );
  document
    .querySelector<HTMLLinkElement>('link[rel="icon"]')
    ?.setAttribute("href", restaurantConfig.favicon);
}

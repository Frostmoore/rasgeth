// Writes the site's four remade pages from one place, so Italian and English cannot drift apart:
//   index.html, download.html           (Italian, lang="it")
//   en/index.html, en/download.html     (English, lang="en")
// Each page carries one language only, with `hreflang` alternates, a canonical address, Open Graph
// cards and JSON-LD (SoftwareApplication, WebSite/Organization, FAQPage built from the very FAQ
// shown on the page). Also writes robots.txt, sitemap.xml, llms.txt and llms-full.txt.
// Called by build.mjs, which passes the mascots drawn by @redgiant/mascot.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ORIGIN = "https://rasgeth.it";
const REPO = "https://github.com/Frostmoore/rasgeth";
const RAW = "https://raw.githubusercontent.com/Frostmoore/rasgeth/main";

/** Width and height of a PNG of assets/img (from its header), so the page reserves the right room. */
let SITE_DIR = "";
const pngSize = (rel) => {
  const f = join(SITE_DIR, "assets", "img", rel);
  if (!existsSync(f)) return [1440, 900];
  const b = readFileSync(f);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---------------------------------------------------------------- content

const FAQ = [
  {
    q: {
      it: "Quanto costa Rasgeth?",
      en: "How much does Rasgeth cost?",
    },
    a: {
      it: "Niente: Rasgeth è gratuito e open source con licenza MIT, senza account e senza versione a pagamento. Paghi solo i fornitori di modelli che scegli di collegare (un abbonamento o le chiavi API); con un modello locale non paghi nessuno.",
      en: "Nothing: Rasgeth is free and open source under the MIT licence, with no account and no paid tier. You only pay the model providers you choose to connect (a subscription or API keys); with a local model you pay nobody.",
    },
  },
  {
    q: {
      it: "Quali modelli posso usare?",
      en: "Which models can I use?",
    },
    a: {
      it: "Gli abbonamenti Claude e ChatGPT, le chiavi API di Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Groq, OpenRouter, Together, Fireworks e Cerebras, qualsiasi server compatibile con OpenAI (vLLM, Ollama, llama.cpp) e modelli locali GGUF con il llama.cpp incluso. Ogni agente può avere il suo modello.",
      en: "The Claude and ChatGPT subscriptions, API keys for Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Groq, OpenRouter, Together, Fireworks and Cerebras, any OpenAI-compatible server (vLLM, Ollama, llama.cpp) and local GGUF models with the bundled llama.cpp. Every agent can have its own model.",
    },
  },
  {
    q: {
      it: "Posso usare il mio abbonamento Claude o ChatGPT invece delle chiavi API?",
      en: "Can I use my Claude or ChatGPT subscription instead of API keys?",
    },
    a: {
      it: "Sì: Rasgeth si collega all'abbonamento Claude (tramite l'Agent SDK di Anthropic) e a quello ChatGPT (tramite il server Codex di OpenAI) e mostra i limiti del piano nell'intestazione. Usare un abbonamento personale in uno strumento di terzi può non essere permesso dalle condizioni del fornitore: Rasgeth le collega e ti chiede di leggerle prima di attivarlo.",
      en: "Yes: Rasgeth connects to the Claude subscription (through Anthropic's Agent SDK) and the ChatGPT one (through OpenAI's Codex app server) and shows the plan's limits in the header. Using a personal subscription in a third-party tool may not be allowed by the provider's terms: Rasgeth links them and asks you to read them before you turn it on.",
    },
  },
  {
    q: {
      it: "Che fine fanno i miei dati?",
      en: "What happens to my data?",
    },
    a: {
      it: "Restano sul tuo computer o sul tuo server: conversazioni, progetti, documenti e portachiavi. Un modello nel cloud riceve solo quello che l'agente gli manda; con un modello locale le conversazioni non lasciano mai il computer. Rasgeth non invia telemetria: contatta GitHub per cercare gli aggiornamenti e legge file pubblici, senza inviare nulla su di te.",
      en: "They stay on your computer or your server: conversations, projects, documents and the keychain. A cloud model receives only what the agent sends it; with a local model your conversations never leave the computer. Rasgeth sends no telemetry: it contacts GitHub to look for updates, reading public files and sending nothing about you.",
    },
  },
  {
    q: {
      it: "Che computer mi serve?",
      en: "What hardware do I need?",
    },
    a: {
      it: "Con Docker bastano 4 GB di RAM e 10 GB di disco (di più per i modelli locali). Windows richiede Windows 10 2004 o più recente a 64 bit, il Mac un Apple silicon con macOS 13 o più recente. Con i modelli in cloud non serve una scheda video; per quelli locali, un modello più grande della scheda gira lo stesso, più lento, leggendo il resto da RAM e SSD.",
      en: "With Docker, 4 GB of RAM and 10 GB of disk are enough (more for local models). Windows needs Windows 10 2004 or newer, 64-bit; the Mac an Apple silicon with macOS 13 or newer. Cloud models need no graphics card; for local ones, a model bigger than the card still runs, slower, reading the rest from RAM and the SSD.",
    },
  },
  {
    q: {
      it: "Posso usarlo dal telefono?",
      en: "Can I use it from my phone?",
    },
    a: {
      it: "Sì. La pagina di Rasgeth ha un'interfaccia per il telefono installabile come app, raggiungibile anche da fuori casa con Tailscale, Cloudflare o un tuo dominio, e puoi parlare con God dalle chat (Telegram, WhatsApp, Discord, Slack, Signal, Matrix). L'app per Windows e Linux c'è già; quelle per Android e iPhone sono in arrivo.",
      en: "Yes. Rasgeth's page has a phone layout you can install as an app, reachable from outside home through Tailscale, Cloudflare or your own domain, and you can talk to God from chats (Telegram, WhatsApp, Discord, Slack, Signal, Matrix). The app for Windows and Linux is already out; the ones for Android and iPhone are coming soon.",
    },
  },
  {
    q: {
      it: "In cosa è diverso da un assistente di programmazione nel cloud o da una CLI con un solo agente?",
      en: "How is it different from a cloud coding assistant or a single-agent CLI?",
    },
    a: {
      it: "Rasgeth gira sul tuo computer o sul tuo server, non sul servizio di qualcun altro. È una squadra gerarchica (God, orchestratori per progetto, agenti e sotto-agenti, un Ispettore in sola lettura) invece di un solo assistente; un compito si chiude solo quando la sua verifica passa; gli agenti usano le chiavi per nome senza vederle; le richieste ti raggiungono sulla pagina e su ogni chat collegata. Puoi collegare l'abbonamento, le chiavi o un modello locale, anche insieme.",
      en: "Rasgeth runs on your own computer or server, not on someone else's service. It is a hierarchical team (God, orchestrators per project, agents and sub-agents, a read-only Inspector) rather than a single assistant; a task closes only when its verifier passes; agents use keys by name without seeing them; requests reach you on the page and on every linked chat. You can connect a subscription, keys or a local model, even together.",
    },
  },
  {
    q: {
      it: "Serve essere programmatori per usarlo?",
      en: "Do I need to be a programmer to use it?",
    },
    a: {
      it: "No. C'è un'interfaccia semplice, con una grande casella per chiedere quello che ti serve, i tuoi argomenti in corso e poche impostazioni, senza agenti o strumenti in vista. Chi vuole vedere come funziona dentro può passare alla vista completa, quando vuole e su ogni dispositivo.",
      en: "No. There is a simple interface, with a big box to ask for what you need, your topics in progress and a few settings, with no agents or tools in sight. Whoever wants to see how it works inside can switch to the full view whenever they like, on each device.",
    },
  },
  {
    q: {
      it: "Con che licenza è distribuito?",
      en: "What licence is it under?",
    },
    a: {
      it: "MIT: puoi usarlo, modificarlo e anche venderlo. Il codice è su GitHub (Frostmoore/rasgeth) e ogni versione è firmata con la chiave di aggiornamento di Rasgeth.",
      en: "MIT: use it, change it, even sell it. The code is on GitHub (Frostmoore/rasgeth) and every release is signed with Rasgeth's update key.",
    },
  },
  {
    q: {
      it: "Come si aggiorna?",
      en: "How do I update it?",
    },
    a: {
      it: "Su Windows e Mac si aggiorna da solo, scaricando solo i file cambiati; su Linux e Docker rilanci l'installatore, che tiene la tua configurazione; Rasgeth OS si porta da solo all'ultima versione. Se un aggiornamento non parte, resta in funzione la versione precedente.",
      en: "On Windows and Mac it updates itself, downloading only the files that changed; on Linux and Docker you run the installer again, which keeps your configuration; Rasgeth OS brings itself to the latest version. If an update does not come up, the previous version keeps running.",
    },
  },
  {
    q: {
      it: "È sicuro lasciare che gli agenti lavorino da soli?",
      en: "Is it safe to let agents work on their own?",
    },
    a: {
      it: "È sicuro di base: i comandi girano in contenitori, un guardiano chiede prima di scrivere fuori dal progetto, e le richieste davvero pericolose (file di sistema, cancellazioni definitive, segreti che escono, pagamenti reali) arrivano sempre a te, qualunque impostazione tu scelga. Ogni passo finisce in un registro che non si può manomettere di nascosto. Le pagine Sicurezza e Privacy spiegano i dettagli.",
      en: "It is safe by default: commands run in containers, a guardian asks before anything is written outside the project, and the truly dangerous requests (system files, deletions for good, secrets leaving, real payments) always reach you, whatever setting you choose. Every step goes to a tamper-evident log. The Security and Privacy pages have the details.",
    },
  },
];

const FEATURES = [
  { it: "Una squadra di agenti gerarchica: God, orchestratori per progetto, agenti, sotto-agenti e un Ispettore in sola lettura", en: "A hierarchical team of agents: God, orchestrators per project, agents, sub-agents and a read-only Inspector" },
  { it: "Compiti che si chiudono solo quando la loro verifica passa", en: "Tasks that close only when their verifier passes" },
  { it: "Abbonamenti Claude e ChatGPT, chiavi API e modelli locali, anche insieme, un modello diverso per agente", en: "Claude and ChatGPT subscriptions, API keys and local models, even together, a different model per agent" },
  { it: "Modelli locali più grandi della scheda video, con il resto letto dall'SSD (Deep Field)", en: "Local models bigger than the graphics card, the rest read from the SSD (Deep Field)" },
  { it: "Nodi: gli agenti usano file, programmi e comandi sui tuoi computer, e l'app è un nodo", en: "Nodes: agents use files, programs and commands on your computers, and the app is a node" },
  { it: "Canvas: qualsiasi file in formati aperti accanto alla chat, con editor condivisi con l'agente", en: "Canvas: any file in open formats beside the chat, with editors shared with the agent" },
  { it: "Portachiavi cifrato che gli agenti usano per nome senza vedere i valori", en: "Encrypted keychain that agents use by name without seeing the values" },
  { it: "Automazioni, integrazioni ed estensioni a parole", en: "Automations, integrations and extensions in plain words" },
  { it: "Richieste e approvazioni su pagina, app e ogni chat collegata insieme", en: "Requests and approvals on the page, the app and every linked chat at once" },
  { it: "Notifiche anche con l'app chiusa, con ore di quiete", en: "Notifications even with the app closed, with quiet hours" },
  { it: "Ispettore di sola lettura in ogni progetto, ragionamento e conversazioni in finestre a parte", en: "A read-only Inspector in every project, reasoning and conversations in windows of their own" },
  { it: "Artefatti (piccole app nel Canvas), varianti affiancate da scegliere e bacheca del progetto", en: "Artifacts (small apps in the Canvas), variants side by side to choose from, and the project board" },
  { it: "Interfaccia semplice per tutti i giorni e vista completa", en: "A simple interface for everyday use and a full view" },
  { it: "Collegamenti a caselle di posta, chat, calendari, servizi e server MCP", en: "Connections to mailboxes, chats, calendars, services and MCP servers" },
  { it: "Sicuro di base, nessuna telemetria, nessun account", en: "Safe by default, no telemetry, no account" },
];

// ---------------------------------------------------------------- pieces

const PAGES = { home: "index.html", download: "download.html" };

/** Everything that depends on the language: where files live and how pages link. */
function ctx(L) {
  const en = L === "en";
  const up = en ? "../" : "";
  return {
    L,
    en,
    c: (it, e) => (en ? e : it),
    up,
    url: (page) => `${ORIGIN}/${en ? "en/" : ""}${page === "index.html" ? "" : page}`,
    // links between the site's own pages, relative so previews and any host work
    home: "index.html",
    dl: "download.html",
    sec: `${up}security.html`,
    priv: `${up}privacy.html`,
    other: (page) => (en ? `${up}${page}` : `en/${page}`),
  };
}

const ic = (up, name, cls = "i") =>
  `<svg class="${cls}" aria-hidden="true"><use href="${up}assets/icons.svg#${name}" /></svg>`;

const copyBtn = (X) =>
  `<button type="button" data-copy aria-label="${X.c("Copia il comando", "Copy the command")}">${ic(X.up, "i-copy", "i cp")}${ic(X.up, "i-check", "i ok")}</button>`;

function head(X, { page, title, desc, jsonld }) {
  const { L, up, c } = X;
  const own = X.url(page);
  const itUrl = ORIGIN + (page === "index.html" ? "/" : `/${page}`);
  const enUrl = ORIGIN + (page === "index.html" ? "/en/" : `/en/${page}`);
  const loc = L === "it" ? "it_IT" : "en_US";
  return `<!doctype html>
<html lang="${L}" data-theme="system" data-lang-fixed data-other="${X.other(page)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<meta name="theme-color" content="#04081f" />
<link rel="canonical" href="${own}" />
<link rel="alternate" hreflang="it" href="${itUrl}" />
<link rel="alternate" hreflang="en" href="${enUrl}" />
<link rel="alternate" hreflang="x-default" href="${enUrl}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Rasgeth" />
<meta property="og:locale" content="${loc}" />
<meta property="og:locale:alternate" content="${L === "it" ? "en_US" : "it_IT"}" />
<meta property="og:url" content="${own}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:image" content="${ORIGIN}/assets/img/share.jpg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${c("Rasgeth: una stella con la corona che sorride tra le sue stelle piccole, gli agenti", "Rasgeth: a crowned star smiling among its small stars, the agents")}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(desc)}" />
<meta name="twitter:image" content="${ORIGIN}/assets/img/share.jpg" />
<meta name="color-scheme" content="light dark" />
<meta name="referrer" content="no-referrer" />
<link rel="icon" href="${up}assets/img/favicon.png" type="image/png" />
<link rel="apple-touch-icon" href="${up}assets/img/apple-touch-icon.png" />
<script src="${up}assets/boot.js"></script>
<link rel="stylesheet" href="${up}assets/site.css" />
<link rel="stylesheet" href="${up}assets/mascot-motion.css" />
${jsonld.map((j) => `<script type="application/ld+json">\n${JSON.stringify(j, null, 2)}\n</script>`).join("\n")}
</head>`;
}

function header(X, page) {
  const { up, c, L } = X;
  const cur = (p) => (p === page ? ' aria-current="page"' : "");
  const switchLink = (lang, label, title) =>
    `<a href="${X.other(page)}" hreflang="${lang}" data-set-lang="${lang}" title="${title}" aria-label="${title}">${label}</a>`;
  const here = (label, title) => `<span aria-current="true" title="${title}">${label}</span>`;
  const home = (hash) => (page === "index.html" ? hash : `${X.home}${hash}`);
  return `<body>
<a class="skip" href="#main">${c("Vai al contenuto", "Skip to content")}</a>

<header class="top">
  <div class="wrap">
    <a class="brand" href="${X.home}"><img src="${up}assets/img/logo.png" alt="" width="32" height="32" /><span>Rasgeth</span></a>
    <nav class="nav" aria-label="${c("Principale", "Main")}">
      <a class="hide-s" href="${home("#features")}">${c("Funzioni", "Features")}</a>
      <a class="hide-m" href="${home("#how")}">${c("Come funziona", "How it works")}</a>
      <a class="hide-m" href="${home("#faq")}">FAQ</a>
      <a href="${X.dl}"${cur("download.html")}>${ic(up, "i-download")}Download</a>
      <a href="${REPO}" aria-label="${c("Rasgeth su GitHub", "Rasgeth on GitHub")}">${ic(up, "b-github")}<span class="hide-s">GitHub</span></a>
    </nav>
    <div class="prefs">
      <div class="seg" role="group" aria-label="${c("Lingua", "Language")}">
        ${L === "it" ? here("IT", "Italiano") : switchLink("it", "IT", "Italiano")}
        ${L === "en" ? here("EN", "English") : switchLink("en", "EN", "English")}
      </div>
      <div class="seg" role="group" aria-label="${c("Tema", "Theme")}">
        <button type="button" data-set-theme="system" aria-pressed="true" title="${c("Tema del sistema", "System theme")}" aria-label="${c("Tema del sistema", "System theme")}">${ic(up, "i-monitor")}</button>
        <button type="button" data-set-theme="light" aria-pressed="false" title="${c("Tema chiaro", "Light theme")}" aria-label="${c("Tema chiaro", "Light theme")}">${ic(up, "i-sun")}</button>
        <button type="button" data-set-theme="dark" aria-pressed="false" title="${c("Tema scuro", "Dark theme")}" aria-label="${c("Tema scuro", "Dark theme")}">${ic(up, "i-moon")}</button>
      </div>
    </div>
  </div>
</header>
`;
}

function footer(X) {
  const { up, c } = X;
  return `<footer>
  <div class="wrap">
    <span>${c("Rasgeth è open source, licenza MIT. Questo sito non usa cookie né tracciamenti.", "Rasgeth is open source, MIT licence. This site uses no cookies and no trackers.")}</span>
    <nav aria-label="${c("Collegamenti", "Links")}">
      <a href="${X.dl}">Download</a>
      <a href="${REPO}/blob/main/docs/INSTALL.md">${c("Documentazione", "Documentation")}</a>
      <a href="${REPO}/releases">${c("Versioni", "Releases")}</a>
      <a href="${REPO}">GitHub</a>
      <a href="${X.sec}">${c("Sicurezza", "Security")}</a>
      <a href="${X.priv}">Privacy</a>
      <a href="${up}llms.txt">llms.txt</a>
      <a href="mailto:info@rasgeth.it">${c("Contatti", "Contact")}</a>
    </nav>
  </div>
</footer>
<div id="live" class="sr" aria-live="polite"></div>
<script src="${up}assets/config.js"></script>
<script src="${up}assets/site.js"></script>
</body>
</html>
`;
}

const orgLd = (X, page) => [
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${ORIGIN}/#website`,
    url: `${ORIGIN}/`,
    name: "Rasgeth",
    inLanguage: ["it", "en"],
    publisher: { "@id": `${ORIGIN}/#org` },
  },
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${ORIGIN}/#org`,
    name: "Rasgeth",
    url: `${ORIGIN}/`,
    logo: `${ORIGIN}/assets/img/logo.png`,
    email: "info@rasgeth.it",
    sameAs: [REPO],
  },
];

const softwareLd = (X) => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "@id": `${ORIGIN}/#software`,
  name: "Rasgeth",
  alternateName: "RedGiant",
  description: X.c(
    "Un team di agenti AI open source e self-hosted che gira sul tuo computer: usa il tuo abbonamento Claude o ChatGPT, le chiavi API o modelli locali, anche più grandi della scheda video.",
    "A free, open source, self-hosted team of AI agents that runs on your own computer: use your Claude or ChatGPT subscription, API keys or local models, even bigger than your graphics card.",
  ),
  url: `${ORIGIN}/`,
  image: `${ORIGIN}/assets/img/share.jpg`,
  applicationCategory: "DeveloperApplication",
  applicationSubCategory: "AI agents",
  operatingSystem: "Windows 10+, macOS 13+, Linux (Docker)",
  license: "https://opensource.org/licenses/MIT",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
  downloadUrl: `${ORIGIN}/${X.en ? "en/" : ""}download.html`,
  installUrl: `${ORIGIN}/${X.en ? "en/" : ""}download.html`,
  codeRepository: REPO,
  softwareHelp: `${REPO}/blob/main/docs/INSTALL.md`,
  featureList: FEATURES.map((f) => f[X.L]),
  inLanguage: ["it", "en"],
  publisher: { "@id": `${ORIGIN}/#org` },
});

const faqLd = (X) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  inLanguage: X.L,
  mainEntity: FAQ.map((f) => ({
    "@type": "Question",
    name: f.q[X.L],
    acceptedAnswer: { "@type": "Answer", text: f.a[X.L] },
  })),
});

// ---------------------------------------------------------------- home

function mascotItems(X, mascots, name) {
  return mascots[name]
    .map((m, i) => {
      const [t, s] = m[X.L];
      return `<li class="masc-card"><span class="mascot" style="--j:${(i * 0.37).toFixed(2)}">${m.svg(`${name}${i}`)}</span><strong>${t}</strong><small>${s}</small></li>`;
    })
    .join("\n");
}

function homePage(X, mascots) {
  const { up, c, en, L } = X;
  const I = (n, cls) => ic(up, n, cls);
  const shot = (file, _w, _h, alt, extra = "", lazy = true) =>
    `<img class="shot" src="${up}assets/img/shots/${L}/${file}.png" width="${pngSize(`shots/${L}/${file}.png`)[0]}" height="${pngSize(`shots/${L}/${file}.png`)[1]}"${lazy ? ' loading="lazy" decoding="async"' : ' fetchpriority="high"'} alt="${esc(alt)}"${extra} />`;

  const title = c(
    "Rasgeth: il tuo team di agenti AI open source, sul tuo computer",
    "Rasgeth: a free, open source team of AI agents on your own computer",
  );
  const desc = c(
    "Rasgeth è un team di agenti AI gratuito, open source e self-hosted. Usa il tuo abbonamento Claude o ChatGPT, le chiavi API o modelli locali anche più grandi della scheda video. Windows, Mac, Linux.",
    "Rasgeth is a free, open source, self-hosted team of AI agents. Use your Claude or ChatGPT subscription, API keys or local models even bigger than your graphics card. Windows, Mac, Linux.",
  );

  const facts = [
    ["i-check", c("Gratis e open source", "Free and open source"), c("Licenza MIT, nessun account, nessuna versione a pagamento.", "MIT licence, no account, no paid tier.")],
    ["i-monitor", c("Sul tuo computer", "On your own computer"), c("Self-hosted su Windows, Mac, Linux e server, o su una macchina Rasgeth OS. I tuoi dati restano tuoi.", "Self-hosted on Windows, Mac, Linux and servers, or on a Rasgeth OS machine. Your data stays yours.")],
    ["i-users", c("Una squadra di agenti", "A team of agents"), c("God guida, un orchestratore per progetto, agenti e sotto-agenti lavorano in parallelo.", "God leads, an orchestrator per project, agents and sub-agents work in parallel.")],
    ["i-cloud", c("I tuoi modelli, come vuoi", "Your models, your way"), c("Abbonamento Claude o ChatGPT, chiavi API o modelli locali: anche tutti insieme.", "Claude or ChatGPT subscription, API keys or local models: even all together.")],
    ["i-phone", c("L'app su ogni dispositivo", "The app on every device"), c("Telefono, tablet e computer; anche dalle chat come Telegram e WhatsApp.", "Phone, tablet and computer; from chats such as Telegram and WhatsApp too.")],
    ["i-shield", c("Sicuro di base", "Safe by default"), c("Il pericoloso lo decidi sempre tu. Nessuna telemetria.", "The dangerous part is always your call. No telemetry.")],
  ];

  const systems = [
    ["i-users", "Constellation", c("La squadra di agenti a livelli, ognuno con i suoi permessi: una richiesta sale i livelli e arriva a te solo quando serve.", "The team of agents in levels, each with its permissions: a request climbs the levels and reaches you only when it has to.")],
    ["i-shield", "Event Horizon", c("Le protezioni: le richieste davvero pericolose arrivano sempre a te, ovunque; il resto segue la tua scelta, con un classificatore che spiega perché.", "The protections: truly dangerous requests always reach you, everywhere; the rest follows your choice, with a classifier that gives its reason.")],
    ["i-canvas", "Nebula", c("Il Canvas accanto alla chat, con editor veri che tu e l'agente usate sullo stesso file.", "The Canvas beside the chat, with real editors that you and the agent use on the same file.")],
    ["i-cpu", "Deep Field", c("Modelli locali più grandi della scheda video: il resto arriva dall'SSD, e i prossimi esperti si caricano in anticipo.", "Local models bigger than the graphics card: the rest comes from the SSD, and the next experts are loaded ahead.")],
    ["i-layers", "Filament", c("La disciplina della cache: lo stesso prefisso per tutta la conversazione, una storia che cresce come un filo.", "Prompt-cache discipline: the same prefix for the whole conversation, a history that only grows, like a thread.")],
    ["i-disk", "Persistar", c("Il contesto di ogni conversazione con un modello locale salvato su disco: tornandoci, anche dopo un riavvio, non si rilegge tutto.", "Each conversation's context with a local model saved on disk: coming back, even after a restart, does not read everything again.")],
  ];


  const more = [
    ["inspector", c("Un Ispettore in ogni progetto", "An Inspector in every project"), c("Chiedigli del progetto senza rischi: legge file, git, registro delle attività, compiti, bacheca e budget, e non cambia niente. Può anche avvisarti su Telegram quando qualcosa va storto e mandarti un riepilogo del giorno.", "Ask it about the project without risk: it reads files, git, the activity log, tasks, the board and the budget, and changes nothing. It can also tell you on Telegram when something goes wrong and send a daily summary."), c("L'Ispettore di un progetto, pronto a rispondere in sola lettura", "A project's Inspector, ready to answer read-only"), 1440, 900],
    ["reasoning", c("Il ragionamento di un agente, in diretta", "An agent's reasoning, live"), c("Aprilo in una finestra a parte: lo vedi intero, senza tagli, e segue il ragionamento mentre scorre. Da una risposta passata mostra quella, finché non torni alla diretta.", "Open it in a window of its own: you see all of it, never cut, and it follows the reasoning as it streams. From a past answer it shows that one, until you go back to live."), c("Il ragionamento di una conversazione in una finestra tutta sua", "A conversation's reasoning in a window of its own"), 1000, 700],
    ["window", c("Ogni conversazione, in una finestra sua", "Any conversation, in a window of its own"), c("Apri una conversazione da sola, nella pagina e nell'app sul computer, e tienila accanto al resto del lavoro: la finestra prende il nome della conversazione.", "Open a conversation by itself, in the page and in the app on computers, and keep it beside your other work: the window is named after the conversation."), c("Una conversazione aperta in una finestra separata", "A conversation open in a separate window"), 1000, 700],
    ["artifacts", c("Piccole app fatte dagli agenti", "Small apps made by agents"), c("Un agente ti prepara un'app in un solo file (un esploratore di CSV, un calcolatore di preventivi) che gira subito nel Canvas, con il codice a un clic. Non esce mai su internet; in Impostazioni le vedi tutte e le esporti per un altro Rasgeth.", "An agent makes you a small one-file app (a CSV explorer, a quote calculator) that runs at once in the Canvas, with its code one click away. It never reaches the internet; in Settings you see them all and export them for another Rasgeth."), c("Impostazioni, Artefatti: le app fatte dagli agenti, con aprire, esportare, importare", "Settings, Artifacts: apps made by agents, with open, export, import"), 898, 817],
    ["board", c("Varianti affiancate: scegli e commenta", "Variants side by side: choose and comment"), c("L'agente pubblica più varianti di una pagina, affiancate alla larghezza di un computer, di un tablet o di un telefono. Ne scegli una, la apri a schermo intero o la commenti: quello che dici gli torna come messaggio.", "The agent publishes several variants of a page, side by side at a computer, tablet or phone width. You pick one, open it full screen or comment on it: what you say goes back to the agent as a message."), c("Una tavola con tre varianti da scegliere o commentare", "A board with three variants to choose or comment on"), 1440, 900],
    ["bacheca", c("La bacheca del progetto", "The project board"), c("Gli agenti vi scrivono e la leggono: compiti, risultati, domande, decisioni, blocchi, note, con lo stato di ogni discussione (aperta, risolta, bloccata). Rispondi anche tu, e si cerca in tutto il testo.", "Agents write to it and read it: tasks, results, questions, decisions, blockers, notes, with each thread's status (open, resolved, blocked). You reply too, and it is searchable by full text."), c("La bacheca di un progetto con le discussioni degli agenti", "A project's board with the agents' threads"), 1440, 900],
    ["simple", c("Un'interfaccia semplice, per tutti i giorni", "A simple interface for everyday use"), c("Una grande casella per chiedere quello che ti serve, i tuoi argomenti in corso e poche impostazioni: nessun agente o strumento in vista. Chi vuole vedere come funziona dentro passa alla vista completa.", "A big box to ask for what you need, your topics in progress and a few settings: no agents or tools in sight. Whoever wants to see how it works inside switches to the full view."), c("L'interfaccia semplice: la casella per God e gli argomenti in corso", "The simple interface: the box for God and the topics in progress"), 1280, 820],
    ["notifications", c("Notifiche, anche con l'app chiusa", "Notifications, even with the app closed"), c("Richieste, lavoro finito e consigli di God arrivano sul telefono e sui computer. Scegli cosa e quando, con le ore di quiete: in quelle ore passa solo una richiesta davvero pericolosa.", "Requests, finished work and God's advice reach your phone and computers. Choose what and when, with quiet hours: only a truly dangerous request gets through in those hours."), c("Impostazioni, Notifiche: cosa ti deve raggiungere e quando", "Settings, Notifications: what should reach you and when"), 898, 817],
    ["connections", c("Collega gli agenti a ciò che usi", "Connect agents to what you use"), c("Caselle di posta, chat, calendari e servizi (anche server MCP), in qualunque numero: ogni agente vede soltanto quello che gli colleghi.", "Mailboxes, chats, calendars and services (MCP servers too), in any number: each agent sees only what you connect to it."), c("Impostazioni, Collegamenti: servizi e account da collegare agli agenti", "Settings, Connections: services and accounts to connect to agents"), 898, 817],
  ];

  const channels = ["Telegram", "WhatsApp", "Discord", "Slack", "Signal", "Matrix"];

  const compare = {
    cols: [
      c("Assistenti di programmazione nel cloud", "Cloud coding assistants"),
      c("CLI con un solo agente", "Single-agent CLIs"),
      c("Interfacce di chat locali", "Local chat UIs"),
      "Rasgeth",
    ],
    rows: [
      [c("Dove gira", "Where it runs"), c("Sul servizio del fornitore, o in un plugin dell'editor", "On the provider's service, or in an editor plugin"), c("Nel tuo terminale", "In your terminal"), c("Sul tuo computer", "On your computer"), c("Sul tuo computer o sul tuo server", "On your computer or your server")],
      [c("Chi lavora", "Who does the work"), c("Di solito un assistente", "Usually one assistant"), c("Di solito un agente", "Usually one agent"), c("Una chat con un modello", "A chat with one model"), c("Una squadra gerarchica: God, orchestratori, agenti, sotto-agenti, Ispettore", "A hierarchical team: God, orchestrators, agents, sub-agents, Inspector")],
      [c("Modelli", "Models"), c("Quelli del fornitore", "The provider's own"), c("Del fornitore, o con le tue chiavi API", "The provider's, or your API keys"), c("Modelli locali", "Local models"), c("Abbonamento Claude o ChatGPT, chiavi API, modelli locali: uno diverso per agente", "Claude or ChatGPT subscription, API keys, local models: a different one per agent")],
      [c("Modelli più grandi della scheda video", "Models bigger than the graphics card"), c("Non applicabile", "Not applicable"), c("Non applicabile", "Not applicable"), c("Dipende dal motore", "Depends on the engine"), c("Sì: il resto si legge dall'SSD (Deep Field)", "Yes: the rest is read from the SSD (Deep Field)")],
      [c("Chiavi e password", "Keys and passwords"), c("Gestite dal servizio", "Handled by the service"), c("Di solito variabili d'ambiente o file di configurazione", "Usually environment variables or config files"), c("Di solito non serve", "Usually not needed"), c("Portachiavi cifrato: gli agenti le usano per nome, senza vederle", "Encrypted keychain: agents use them by name, never seeing them")],
      [c("Richieste di permesso", "Permission requests"), c("Nell'editor o sulla pagina", "In the editor or on the page"), c("Nel terminale", "In the terminal"), c("Di solito non ci sono", "Usually none"), c("Sulla pagina e su ogni chat collegata insieme", "On the page and every linked chat at once")],
      [c("Costo", "Cost"), c("Abbonamento o a consumo", "Subscription or pay-per-use"), c("Varia: gratis o a consumo", "Varies: free or pay-per-use"), c("Spesso gratis", "Often free"), c("Gratis, licenza MIT: paghi solo i modelli che scegli", "Free, MIT licence: you pay only the models you choose")],
    ],
  };

  const body = `<main id="main">
  <div class="hero">
    <div class="wrap">
      <p class="eyebrow">${c("Open source · self-hosted · licenza MIT", "Open source · self-hosted · MIT licence")}</p>
      <h1>${c("Il tuo team di agenti AI, sul tuo computer.", "Your own team of AI agents, on your own computer.")}</h1>
      <p class="lead">${c(
        "Rasgeth è un team di agenti AI gratuito e open source: programma, automatizza e crea con i modelli che scegli tu, il tuo abbonamento Claude o ChatGPT, le tue chiavi API o modelli locali anche più grandi della tua scheda video.",
        "Rasgeth is a free, open source team of AI agents: it codes, automates and creates with the models you choose, your own Claude or ChatGPT subscription, your API keys or local models even bigger than your graphics card.",
      )}</p>
      <div class="btns">
        <a class="btn primary big" href="${X.dl}" data-os-dl data-linux-href="${X.dl}#linux" data-phone-href="${X.dl}#companion" data-label-windows="${c("Scarica per Windows", "Download for Windows")}" data-label-mac="${c("Scarica per Mac", "Download for Mac")}" data-label-linux="${c("Scarica per Linux", "Download for Linux")}" data-label-android="${c("Vedi i download", "See the downloads")}" data-label-ios="${c("Vedi i download", "See the downloads")}">${I("i-download")}<span data-os-label>${c("Scarica Rasgeth", "Download Rasgeth")}</span></a>
        <a class="btn big" href="#how">${I("i-arrowright")}${c("Guarda come funziona", "See how it works")}</a>
      </div>
      <p class="hero-note">${c("Windows, Mac, Linux e Rasgeth OS", "Windows, Mac, Linux and Rasgeth OS")} · <a href="${X.dl}">${c("tutti i download", "all downloads")}</a><span hidden> · ${c("ultima versione", "latest version")} <strong data-latest-v></strong></span></p>
      ${shot("team", 1440, 780, c("God ha diviso un rilascio fra tre sotto-agenti: uno aspetta il tuo permesso, i comandi in sottofondo girano accanto alla chat", "God split a release among three sub-agents: one of them waits for your permission, background commands run beside the chat"), "", false)}
    </div>
  </div>

  <section id="thirty" aria-labelledby="h-thirty">
    <div class="wrap">
      <h2 id="h-thirty">${c("Rasgeth in 30 secondi", "Rasgeth in 30 seconds")}</h2>
      <ul class="facts">
${facts.map(([i, t, d]) => `        <li><span class="badge">${I(i)}</span><h3>${t}</h3><p>${d}</p></li>`).join("\n")}
      </ul>
      <p class="say">${c("Si legge «ràs-ghet» (RAHS-get, con la g dura), da Rasalgethi, la stella sulla testa di Ercole. Fino alla 3.8 si chiamava RedGiant: stesso progetto, nuovo nome.", "Pronounced «ràs-ghet» (RAHS-get, with a hard g), after Rasalgethi, the star at the head of Hercules. Until 3.8 it was called RedGiant: same project, new name.")}</p>
    </div>
  </section>

  <section id="features" aria-labelledby="h-features" class="intro">
    <div class="wrap">
      <h2 id="h-features">${c("Le funzioni che fanno la differenza", "The features that make the difference")}</h2>
      <p class="dimmed">${c("Sette cose che trovi in Rasgeth e difficilmente tutte insieme altrove.", "Seven things you get in Rasgeth, and rarely all together elsewhere.")}</p>
    </div>
  </section>

  <section aria-labelledby="h-team">
    <div class="wrap">
      <div class="kicker">${I("i-tree")}${c("Una squadra, non un chatbot", "A team, not a chatbot")}</div>
      <h3 class="h2" id="h-team">${c("Parli con God: una squadra di agenti lavora per te", "Talk to God: a team of agents works for you")}</h3>
      <p class="dimmed">${c("God guida i tuoi progetti; ogni progetto ha un orchestratore che crea agenti (ognuno nel suo worktree git) e sotto-agenti, assegna i compiti e unisce il lavoro. Dal browser, dal telefono o da una chat.", "God runs your projects; each project has an orchestrator that creates agents (each in its own git worktree) and sub-agents, hands out the tasks and merges the work. From the browser, your phone or a chat.")}</p>
      <ul class="mascots chain">
<!-- mascots:hierarchy -->
${mascotItems(X, mascots, "hierarchy")}
<!-- /mascots:hierarchy -->
      </ul>
      <div class="trio">
        <div class="card"><h4>${I("i-check", "i ok-i")}${c("Compiti che si chiudono davvero", "Tasks that really close")}</h4>
          <p>${c("Un compito si chiude solo con un comando di verifica che passa, o con il motivo per cui non si può provare. Chi si ferma prima viene richiamato.", "A task closes only with a verifier that passes, or the reason it cannot be tested. An agent that stops early is reminded.")}</p></div>
        <div class="card"><h4>${I("i-layers", "i ok-i")}${c("Un modello per agente", "A model per agent")}</h4>
          <p>${c("Ogni agente può avere il suo modello e il suo impegno; un modello di riserva riprende un compito abbandonato.", "Each agent can have its own model and effort; a fallback model picks up an abandoned task.")}</p></div>
        <div class="card"><h4>${I("i-users", "i ok-i")}${c("Un Ispettore in sola lettura", "A read-only Inspector")}</h4>
          <p>${c("Ogni progetto ha un Ispettore che risponde alle domande sul lavoro senza toccare niente.", "Every project has an Inspector that answers questions about the work without touching anything.")}</p></div>
      </div>
    </div>
  </section>

  <section class="alt" aria-labelledby="h-local">
    <div class="wrap feature">
      <div class="text">
        <div class="kicker">${I("i-cpu")}${c("Modelli locali · Deep Field", "Local models · Deep Field")}</div>
        <h3 class="h2" id="h-local">${c("Modelli più grandi della tua scheda video", "Models bigger than your graphics card")}</h3>
        <p>${c("Un modello più grande della scheda gira lo stesso: tiene sulla scheda e in RAM quello che si usa di più e legge il resto dall'SSD; nei modelli a esperti, quelli usati di recente restano sulla scheda e i prossimi si caricano in anticipo.", "A model bigger than the card still runs: it keeps what is used most on the card and in RAM and reads the rest from the SSD; in mixture-of-experts models the recently used experts stay on the card and the next ones are loaded ahead.")}</p>
        <ul>
          <li>${c("llama.cpp incluso e nativo: CUDA o Vulkan su Windows, Metal sul Mac.", "llama.cpp bundled and native: CUDA or Vulkan on Windows, Metal on the Mac.")}</li>
          <li>${c("Scegli un GGUF da Hugging Face e Rasgeth stima quanto andrà veloce sul tuo computer prima di scaricarlo.", "Pick a GGUF from Hugging Face and Rasgeth estimates how fast it will run on your computer before you download it.")}</li>
          <li>${c("La cache si salva su disco: una conversazione lunga non ricomincia da capo, nemmeno dopo un riavvio.", "The cache is saved on disk: a long conversation does not start over, even after a restart.")}</li>
        </ul>
      </div>
      <div class="media">${shot("local-models", 898, 817, c("Questo computer: la scheda video, la RAM e l'SSD, con il flusso dall'SSD acceso", "This computer: the graphics card, the RAM and the SSD, with SSD stream switched on"))}</div>
    </div>
    <div class="wrap made" aria-labelledby="h-made">
      <h3 class="h2" id="h-made">${c("Come l'abbiamo fatto: llama.cpp, modificato da noi", "How we did it: llama.cpp, changed by us")}</h3>
      <p class="lead-s">${c("Rasgeth include llama.cpp con alcune modifiche nostre, pubbliche come patch. Ecco cosa fanno e cosa abbiamo misurato.", "Rasgeth bundles llama.cpp with a few changes of our own, public as patches. Here is what they do and what we measured.")}</p>
      <div class="made-grid">
        <div class="made-card">
          <div class="made-num">7,9 → 50 <small>t/s</small></div>
          <h4>${c("Un milione di token su una scheda da 16 GB", "A million tokens on a 16 GB card")}</h4>
          <p>${c("Nei modelli con strati a finestra solo pochi strati guardano tutto il contesto: la loro cache va nella RAM, il modello resta sulla scheda. L'attenzione su quella parte la fa la CPU con un codice nostro (AVX-512 VNNI, 49-60 GB/s contro circa 8), e il suo risultato entra in quella della scheda come righe in più: il calcolo resta esatto, stessi token del motore originale.", "In models with sliding-window layers only a few layers look at the whole context: their cache goes to RAM and the model stays on the card. The CPU attends to that part with our own code (AVX-512 VNNI, 49-60 GB/s instead of about 8), and its result joins the card's attention as extra rows: the maths stays exact, the same tokens as the stock engine.")}</p>
          <p class="made-res">${c("Inkling 2 Mini (26B a esperti) con 1M di contesto prenotato: da 7,9 a 50 token al secondo in una conversazione breve; con un prompt lungo, lettura da 44 a 502 t/s.", "Inkling 2 Mini (26B mixture of experts) with 1M context booked: from 7.9 to 50 tokens per second in a short conversation; with a long prompt, reading from 44 to 502 t/s.")}</p>
        </div>
        <div class="made-card">
          <div class="made-num">+36-46%</div>
          <h4>${c("Gli esperti arrivano prima che servano", "Experts arrive before they are needed")}</h4>
          <p>${c("Quando gli esperti di un modello stanno nella RAM, llama.cpp li copia sulla scheda e la scheda aspetta. La nostra modifica copia quelli del passo successivo su una seconda coda mentre la scheda calcola quelli di adesso.", "When a model's experts live in RAM, llama.cpp copies them to the card and the card waits. Our change copies the next step's experts on a second stream while the card computes the current ones.")}</p>
          <p class="made-res">${c("Qwen3 30B A3B, lettura dei prompt: da 2832 a 3844 t/s, e da 3297 a 4807 con i pesi bloccati in memoria. La scrittura delle risposte non cambia. Sperimentale, spento di serie.", "Qwen3 30B A3B, prompt reading: from 2832 to 3844 t/s, and from 3297 to 4807 with the weights pinned in memory. Writing answers is unchanged. Experimental, off by default.")}</p>
        </div>
        <div class="made-card">
          <div class="made-num">${c("SSD", "SSD")}</div>
          <h4>${c("Il modello più grande della scheda, lo stesso", "A model bigger than the card, all the same")}</h4>
          <p>${c("Quello che si usa di più resta sulla scheda e in RAM, il resto si legge dall'SSD; nei modelli a esperti quelli usati di recente restano sulla scheda. Rasgeth prova tre modi di dividere la scheda tra esperti e contesto, misura, e tiene il più veloce.", "What is used most stays on the card and in RAM, the rest is read from the SSD; in mixture-of-experts models the recently used experts stay on the card. Rasgeth tries three ways of splitting the card between experts and context, measures, and keeps the fastest.")}</p>
          <p class="made-res">${c("E prima di scaricare un modello da Hugging Face ti dice quanto andrà veloce sul tuo computer.", "And before you download a model from Hugging Face it tells you how fast it will run on your computer.")}</p>
        </div>
        <div class="made-card">
          <div class="made-num">+13-20%</div>
          <h4>${c("Meno calcoli quando i pesi sono in RAM", "Less work when the weights are in RAM")}</h4>
          <p>${c("Molte attivazioni di un modello sono quasi zero: per i pesi che stanno nella RAM la nostra modifica salta le colonne che non contano. La soglia giusta cambia da modello a modello, e la misuriamo prima di usarla.", "Many of a model's activations are almost zero: for the weights in RAM our change skips the columns that do not matter. The right threshold differs from model to model, and we measure it before using it.")}</p>
          <p class="made-res">${c("Qwen3 14B con parte dei pesi in RAM: dal 13 al 20% più veloce al 57-60% di attivazioni saltate. Sperimentale.", "Qwen3 14B with part of the weights in RAM: 13 to 20% faster with 57-60% of activations skipped. Experimental.")}</p>
        </div>
        <div class="made-card">
          <div class="made-num">Persistar</div>
          <h4>${c("La conversazione non ricomincia da capo", "The conversation does not start over")}</h4>
          <p>${c("Il contesto già letto dal modello si salva su disco e si ritrova dall'inizio della conversazione, anche dopo un riavvio: una conversazione lunga riprende subito invece di essere letta di nuovo. Idea ispirata a DwarfStar 4 di antirez.", "The context the model has already read is saved on disk and found again by the start of the conversation, even after a restart: a long conversation resumes at once instead of being read again. Inspired by antirez's DwarfStar 4.")}</p>
        </div>
      </div>
      <p class="made-note">${c("Misure su un solo computer: NVIDIA RTX 4080 SUPER 16 GB, AMD Ryzen 9 9900X, 64 GB di RAM, Windows, llama.cpp b12679. Le modifiche sono pubbliche:", "Measured on one computer: NVIDIA RTX 4080 SUPER 16 GB, AMD Ryzen 9 9900X, 64 GB of RAM, Windows, llama.cpp b12679. The changes are public:")} <a href="https://github.com/Frostmoore/rasgeth/tree/main/engine/llama-patches">engine/llama-patches</a> · <a href="https://github.com/Frostmoore/rasgeth/blob/main/docs/LONG-CONTEXT.md">${c("come abbiamo ottenuto il contesto lungo", "how we got the long context")}</a>.</p>
    </div>
  </section>

  <section aria-labelledby="h-nodes">
    <div class="wrap feature flip">
      <div class="media stack">
        <div class="tree" role="img" aria-label="${c("Il tuo Rasgeth collegato a quattro nodi: il tuo computer con l'app, il telefono Android, un mini PC con i modelli locali e un server per i comandi", "Your Rasgeth linked to four nodes: your computer with the app, your Android phone, a mini PC with local models and a server for commands")}">
          <div class="node main">${I("i-nodes")}<div>${c("Il tuo Rasgeth", "Your Rasgeth")}<small>${c("sceglie dove gira cosa", "picks what runs where")}</small></div></div>
          <div class="stem"></div>
          <div class="kids">
            <div class="node">${I("i-monitor")}<div>${c("Il tuo computer", "Your computer")}<small>${c("l'app: comandi, file, schermo", "the app: commands, files, screen")}</small></div></div>
            <div class="node">${I("b-android")}<div>${c("Telefono Android", "Android phone")}<small>${c("file, comandi, schermo", "files, commands, screen")}</small></div></div>
            <div class="node">${I("i-cpu")}<div>Mini PC<small>${c("modelli locali", "local models")}</small></div></div>
            <div class="node">${I("i-server")}<div>Server<small>${c("sandbox e comandi", "sandboxes and commands")}</small></div></div>
          </div>
        </div>
      </div>
      <div class="text">
        <div class="kicker">${I("i-nodes")}${c("Nodi", "Nodes")}</div>
        <h3 class="h2" id="h-nodes">${c("I tuoi computer, comandati dall'app", "Your computers, driven from the app")}</h3>
        <p>${c("Un Rasgeth abbina gli altri come nodi, con un codice monouso e un canale cifrato. Ogni nodo offre quello che ha (sandbox e comandi, modelli locali, spazio per le copie) e tu scegli dove gira cosa, con gli stessi permessi e lo stesso guardiano.", "One Rasgeth pairs the others as nodes, with a one-time code and an encrypted channel. Each node offers what it has (sandboxes and commands, local models, room for backups) and you choose what runs where, with the same permissions and the same guardian.")}</p>
        <p>${c("Ogni agente sa su quale macchina gira e quali altre può raggiungere (nome, sistema, hardware, indirizzi), così lavora sui tuoi file, programmi e comandi dove servono.", "Every agent knows which machine it runs on and which others it can reach (name, system, hardware, addresses), so it works on your files, programs and commands where they are.")}</p>
        <p>${c("L'app stessa è un nodo: gli agenti possono usare il tuo computer (comandi, file, schermo, mouse e tastiera) e il tuo telefono Android (file, comandi, schermo), secondo le tue regole, con una barra e un pulsante «Stop» mentre lavorano.", "The app is a node too: agents can use your computer (commands, files, screen, mouse and keyboard) and your Android phone (files, commands, screen), under your rules, with a bar and a «Stop» button while they work.")}</p>
      </div>
    </div>
  </section>

  <section class="alt" aria-labelledby="h-canvas">
    <div class="wrap">
      <div class="kicker">${I("i-canvas")}Canvas · Nebula</div>
      <h3 class="h2" id="h-canvas">${c("Qualsiasi file, in formati aperti, accanto alla chat", "Any file, in open formats, beside the chat")}</h3>
      <div class="feature">
        <ul>
          <li>${c("Chiedi a un agente di mostrarti un file e si apre accanto alla chat: video e audio, PDF, Word, Excel e PowerPoint, modelli 3D da girare, archivi, caratteri, codice e dati.", "Ask an agent to show you a file and it opens beside the chat: video and audio, PDF, Word, Excel and PowerPoint, 3D models to turn, archives, fonts, code and data.")}</li>
          <li>${c("Si modifica lì, con l'agente nello stesso editor: codice, fogli, documenti e presentazioni. Ogni modifica dice chi l'ha fatta e si annulla.", "Edit it there, with the agent in the same editor: code, sheets, documents and slides. Every change says who made it and can be undone.")}</li>
        </ul>
        <ul>
          <li>${c("PDF con evidenziatore, note, firme e moduli; l'oscuramento toglie davvero quello che c'è sotto.", "PDFs with highlighter, notes, signatures and forms; redaction really removes what is underneath.")}</li>
          <li>${c("I formati chiusi (IDML, Sketch, PSD, Office) si convertono accanto all'originale tenendo l'impaginazione; gli agenti guidano Blender.", "Closed formats (IDML, Sketch, PSD, Office) convert beside the original keeping the layout; agents drive Blender.")}</li>
        </ul>
      </div>
      ${shot("canvas", 1440, 900, c("Il Canvas accanto alla chat: un modello 3D da girare e ingrandire", "The Canvas beside the chat: a 3D model to turn and zoom"), ' style="margin-top:28px;width:100%"')}
    </div>
  </section>

  <section aria-labelledby="h-keychain">
    <div class="wrap feature">
      <div class="text">
        <div class="kicker">${I("i-key")}${c("Portachiavi", "Keychain")}</div>
        <h3 class="h2" id="h-keychain">${c("Gli agenti usano le tue chiavi senza vederle", "Agents use your keys without seeing them")}</h3>
        <ul>
          <li>${c("Un gestore di password incluso: chiavi API, token e password sigillati con AES-256 sul tuo computer, mai dentro un progetto o un repository.", "A built-in password manager: API keys, tokens and passwords sealed with AES-256 on your computer, never inside a project or a repository.")}</li>
          <li>${c("Un agente nomina una credenziale; Rasgeth mette il valore sulla richiesta in uscita, solo verso i siti che hai permesso, e lo nasconde nella risposta. Ogni uso resta registrato.", "An agent names a credential; Rasgeth puts the value on the outgoing request, only towards the sites you allowed, and hides it in the answer. Every use is recorded.")}</li>
          <li>${c("Importa da Bitwarden, 1Password, Chrome, Edge e Firefox; l'estensione per il browser compila gli accessi solo sul loro sito.", "Import from Bitwarden, 1Password, Chrome, Edge and Firefox; the browser extension fills sign-ins only on their own site.")}</li>
        </ul>
      </div>
      <div class="media">${shot("keychain", 898, 817, c("Il Portachiavi: credenziali che gli agenti usano per nome, senza vederle", "The keychain: credentials agents use by name, never seeing them"))}</div>
    </div>
  </section>

  <section class="alt" aria-labelledby="h-magic">
    <div class="wrap feature flip">
      <div class="media">${shot("magic-automation", 640, 846, c("Un'automazione a parole: di' cosa deve succedere, God la costruisce con te", "An automation in plain words: say what should happen, God builds it with you"), ' style="max-height:520px"')}</div>
      <div class="text">
        <div class="kicker">${I("i-wand")}${c("Automazioni", "Automations")}</div>
        <h3 class="h2" id="h-magic">${c("Dillo a parole tue, e Rasgeth lo costruisce", "Say it in your own words, and Rasgeth builds it")}</h3>
        <p>${c("God chiede quello che gli serve, scrive quello che manca con le sue prove, lo prova in una sandbox chiusa e ti mostra il risultato. Non parte e non si installa niente finché non dici sì, e le chiavi non passano mai dalla chat.", "God asks what it needs, writes what is missing with its tests, tries it in a closed sandbox and shows you the result. Nothing starts or installs until you say yes, and keys never go through the chat.")}</p>
        <p class="quote">${c("«Ogni mattina alle 8 leggi le fatture arrivate, mettile in un foglio e dimmi il totale su Telegram.»", "«Every morning at 8 read the invoices that came in, put them in a sheet and tell me the total on Telegram.»")}</p>
        <p class="quote">${c("«Collegami a Notion: cerca nelle mie pagine e creane di nuove.»", "«Connect me to Notion: search my pages and create new ones.»")}</p>
      </div>
    </div>
  </section>

  <section aria-labelledby="h-requests">
    <div class="wrap feature">
      <div class="text">
        <div class="kicker">${I("i-chat")}${c("Richieste e approvazioni", "Requests and approvals")}</div>
        <h3 class="h2" id="h-requests">${c("Le richieste ti trovano dove sei", "Requests find you wherever you are")}</h3>
        <p>${c("Quello che un agente non può decidere sale la gerarchia fino a te, sulla pagina e su ogni chat collegata insieme: la prima risposta chiude le altre copie. Le richieste davvero pericolose (file di sistema, cancellazioni definitive, segreti che escono, pagamenti reali) ti raggiungono sempre; se il tempo scade, la risposta è no.", "What an agent cannot decide climbs the hierarchy up to you, on the page and on every linked chat at once: the first answer closes the other copies. The truly dangerous requests (system files, deletions for good, secrets leaving, real payments) always reach you; if time runs out, the answer is no.")}</p>
      </div>
      <div class="media">
        <div class="channels" role="img" aria-label="${c("Una richiesta di un agente arriva sulla pagina, nell'app e su Telegram, WhatsApp, Discord, Slack, Signal e Matrix", "An agent's request reaches the page, the app and Telegram, WhatsApp, Discord, Slack, Signal and Matrix")}">
          <div class="node main">${I("i-users")}<div>${c("Un agente chiede il tuo sì", "An agent asks for your yes")}<small>${c("ad esempio: pubblicare il pacchetto", "for example: publish the package")}</small></div></div>
          <div class="stem"></div>
          <ul class="chips2">
            <li>${I("i-monitor")}${c("La pagina", "The page")}</li>
            <li>${I("i-phone")}${c("L'app", "The app")}</li>
${channels.map((n) => `            <li>${I("i-chat")}${n}</li>`).join("\n")}
          </ul>
        </div>
      </div>
    </div>
  </section>

  <section class="alt" aria-labelledby="h-app">
    <div class="wrap feature flip">
      <div class="media">${shot("phone", 390, 844, c("Sul telefono: la stessa conversazione con i suoi sotto-agenti", "On the phone: the same conversation with its sub-agents"), ' style="max-height:560px"')}</div>
      <div class="text">
        <div class="kicker">${I("i-phone")}${c("L'app", "The app")}</div>
        <h3 class="h2" id="h-app">${c("La tua squadra in tasca, con le mascotte", "Your team in your pocket, with its mascots")}</h3>
        <p>${c("Telefono, tablet e computer: la squadra viva, le conversazioni, le richieste che aspettano te, i compiti, il Canvas, le notifiche, la voce. Ogni agente ha la sua mascotta, che mostra cosa sta facendo.", "Phone, tablet and computer: the live team, the conversations, the requests waiting for you, the tasks, the Canvas, notifications, voice. Every agent has a mascot that shows what it is doing.")}</p>
        <ul class="mascots">
<!-- mascots:team -->
${mascotItems(X, mascots, "team")}
<!-- /mascots:team -->
        </ul>
        <div class="btns" style="margin-top:22px"><a class="btn primary" href="${X.dl}#companion">${I("i-download")}${c("Scarica l'app", "Get the app")}</a></div>
      </div>
    </div>
  </section>

  <section aria-labelledby="h-systems">
    <div class="wrap">
      <h2 id="h-systems">${c("I sistemi di Rasgeth", "Rasgeth's own systems")}</h2>
      <p class="dimmed">${c("Sei cose che fa solo Rasgeth hanno un nome loro; tutto il resto conserva il nome semplice.", "Six things only Rasgeth does have a name of their own; everything else keeps its plain name.")}</p>
      <ul class="points systems">
${systems.map(([i, t, d]) => `        <li><h3><span class="badge">${I(i)}</span>${t}</h3><p>${d}</p></li>`).join("\n")}
      </ul>
    </div>
  </section>

  <section id="more" class="alt" aria-labelledby="h-more">
    <div class="wrap">
      <h2 id="h-more">${c("E c'è di più", "And there is more")}</h2>
      <p class="dimmed">${c("Altre cose pensate per chi lavora ogni giorno con una squadra di agenti.", "More things made for people who work every day with a team of agents.")}</p>
      <ul class="more">
${more.map(([img, t, d, alt]) => `        <li><img class="shot" src="${up}assets/img/shots/${L}/${img}.png" width="${pngSize(`shots/${L}/${img}.png`)[0]}" height="${pngSize(`shots/${L}/${img}.png`)[1]}" loading="lazy" decoding="async" alt="${esc(alt)}" /><h3>${t}</h3><p>${d}</p></li>`).join("\n")}
      </ul>
    </div>
  </section>

  <section id="how" aria-labelledby="h-how">
    <div class="wrap">
      <h2 id="h-how">${c("Come funziona, in tre passi", "How it works, in three steps")}</h2>
      <ol class="how">
        <li><span class="n">1</span><h3>${c("Installa", "Install")}</h3><p>${c("Windows e Mac: scarichi l'installatore e vai avanti fino a fine. Linux e server: un comando con Docker. Oppure una macchina Rasgeth OS già pronta.", "Windows and Mac: download the installer and click through. Linux and servers: one command with Docker. Or a ready-made Rasgeth OS machine.")}</p><p><a href="${X.dl}">${c("Scegli il tuo download", "Choose your download")}</a></p></li>
        <li><span class="n">2</span><h3>${c("Collega un modello", "Connect a model")}</h3><p>${c("Il primo avvio chiede una cosa alla volta: un abbonamento Claude o ChatGPT, chiavi API, un tuo server o un modello locale. Puoi anche importare istruzioni, skill e memorie da Claude Code, Codex e Cursor.", "The first run asks one thing at a time: a Claude or ChatGPT subscription, API keys, your own server or a local model. You can also import instructions, skills and memories from Claude Code, Codex and Cursor.")}</p></li>
        <li><span class="n">3</span><h3>${c("Parla con God", "Talk to God")}</h3><p>${c("Descrivi cosa vuoi, dal browser, dal telefono o da una chat. God pianifica, gli agenti lavorano, e le decisioni che contano arrivano a te.", "Say what you want, from the browser, your phone or a chat. God plans, the agents work, and the decisions that matter come to you.")}</p></li>
      </ol>
    </div>
  </section>

  <section class="alt" aria-labelledby="h-who">
    <div class="wrap">
      <h2 id="h-who">${c("Per chi è Rasgeth", "Who Rasgeth is for")}</h2>
      <div class="trio">
        <div class="card"><h3>${I("i-terminal", "i ok-i")}${c("Chi programma", "Developers")}</h3><p>${c("Un orchestratore per progetto, agenti ognuno nel suo worktree git, compiti che si chiudono con una verifica che passa, e il tuo modello preferito per ognuno.", "An orchestrator per project, agents each in their own git worktree, tasks that close with a passing verifier, and your favourite model for each.")}</p></div>
        <div class="card"><h3>${I("i-users", "i ok-i")}${c("Freelance e agenzie", "Freelancers and agencies")}</h3><p>${c("Un progetto per cliente, automazioni a parole, file in formati aperti nel Canvas, e i costi sotto controllo: paghi solo i modelli che scegli.", "A project per client, automations in plain words, files in open formats in the Canvas, and costs under control: you pay only the models you choose.")}</p></div>
        <div class="card"><h3>${I("i-lock", "i ok-i")}${c("Chi vuole i dati a casa", "People who want their data at home")}</h3><p>${c("Tutto sul tuo computer o sul tuo server, nessun account, nessuna telemetria; con un modello locale le conversazioni non escono mai.", "Everything on your computer or your server, no account, no telemetry; with a local model your conversations never leave.")}</p></div>
      </div>
    </div>
  </section>

  <section id="compare" aria-labelledby="h-compare">
    <div class="wrap">
      <h2 id="h-compare">${c("Rasgeth a confronto con altri tipi di strumenti", "Rasgeth next to other kinds of tools")}</h2>
      <p class="dimmed">${c("Un quadro generale per categoria: i singoli prodotti sono diversi e cambiano, controlla sempre quello che ti interessa.", "A general picture by category: individual products differ and change, always check the one you care about.")}</p>
      <div class="table-wrap">
        <table class="cmp">
          <caption class="sr">${c("Confronto per categoria di strumenti", "Comparison by kind of tool")}</caption>
          <thead><tr><th scope="col"><span class="sr">${c("Aspetto", "Aspect")}</span></th>${compare.cols.map((h, i) => `<th scope="col"${i === 3 ? ' class="us"' : ""}>${h}</th>`).join("")}</tr></thead>
          <tbody>
${compare.rows.map((r) => `            <tr><th scope="row">${r[0]}</th>${r.slice(1).map((v, i) => `<td${i === 3 ? ' class="us"' : ""}>${v}</td>`).join("")}</tr>`).join("\n")}
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section id="trust" class="alt" aria-labelledby="h-trust">
    <div class="wrap feature">
      <div class="text">
        <div class="kicker">${I("i-shield")}${c("Sicurezza e privacy", "Security and privacy")}</div>
        <h2 id="h-trust">${c("Il pericoloso lo decidi sempre tu", "The dangerous part is always your call")}</h2>
        <ul>
          <li>${c("I comandi girano in contenitori; un guardiano chiede prima di scrivere fuori dal progetto.", "Commands run in containers; a guardian asks before anything is written outside the project.")}</li>
          <li>${c("Le richieste davvero pericolose arrivano sempre a te, qualunque impostazione tu scelga.", "The truly dangerous requests always reach you, whatever setting you choose.")}</li>
          <li>${c("Ogni passo finisce in un registro a prova di manomissione; ogni versione è firmata.", "Every step goes to a tamper-evident log; every release is signed.")}</li>
          <li>${c("Nessuna telemetria, nessun account; i dati restano sul tuo computer.", "No telemetry, no account; your data stays on your computer.")}</li>
        </ul>
        <div class="btns" style="margin-top:20px">
          <a class="btn" href="${X.sec}">${I("i-shield")}${c("Leggi la sicurezza", "Read about security")}</a>
          <a class="btn" href="${X.priv}">${I("i-lock")}${c("Leggi la privacy", "Read about privacy")}</a>
        </div>
      </div>
      <div class="media"><div class="seal">${I("i-shield")}<strong>${c("Sicuro di base", "Safe by default")}</strong><small>${c("Approvazioni · contenitori · registro a prova di manomissione", "Approvals · containers · tamper-evident log")}</small></div></div>
    </div>
  </section>

  <section id="faq" aria-labelledby="h-faq">
    <div class="wrap narrow">
      <h2 id="h-faq">${c("Domande frequenti", "Frequently asked questions")}</h2>
      <div class="faq">
${FAQ.map((f) => `        <details><summary>${esc(f.q[X.L])}</summary><p>${esc(f.a[X.L])}</p></details>`).join("\n")}
      </div>
    </div>
  </section>

  <section class="cta" aria-labelledby="h-cta">
    <div class="wrap">
      <h2 id="h-cta">${c("Pronto in pochi minuti", "Ready in a few minutes")}</h2>
      <p>${c("Gratis, open source, sul tuo computer. Nessun account, nessuna telemetria.", "Free, open source, on your computer. No account, no telemetry.")}</p>
      <div class="btns">
        <a class="btn primary big" href="${X.dl}" data-os-dl data-linux-href="${X.dl}#linux" data-phone-href="${X.dl}#companion" data-label-windows="${c("Scarica per Windows", "Download for Windows")}" data-label-mac="${c("Scarica per Mac", "Download for Mac")}" data-label-linux="${c("Scarica per Linux", "Download for Linux")}" data-label-android="${c("Vedi i download", "See the downloads")}" data-label-ios="${c("Vedi i download", "See the downloads")}">${I("i-download")}<span data-os-label>${c("Scarica Rasgeth", "Download Rasgeth")}</span></a>
        <a class="btn big" href="${REPO}">${I("b-github")}${c("Il codice su GitHub", "The code on GitHub")}</a>
      </div>
    </div>
  </section>
</main>

`;
  return (
    head(X, { page: "index.html", title, desc, jsonld: [softwareLd(X), ...orgLd(X), faqLd(X)] }) +
    "\n" +
    header(X, "index.html") +
    "\n" +
    body +
    footer(X)
  );
}

// ---------------------------------------------------------------- downloads

function downloadPage(X) {
  const { up, c } = X;
  const I = (n, cls) => ic(up, n, cls);
  const title = c(
    "Scarica Rasgeth per Windows, Mac, Linux e Rasgeth OS",
    "Download Rasgeth for Windows, Mac, Linux and Rasgeth OS",
  );
  const desc = c(
    "Scarica Rasgeth, il team di agenti AI gratuito e open source: installatore per Windows, Mac, comando per Linux e Docker, immagini di Rasgeth OS per chiavetta, Proxmox, Raspberry Pi e macchine virtuali, e la sola app.",
    "Download Rasgeth, the free, open source team of AI agents: installer for Windows and Mac, one command for Linux and Docker, Rasgeth OS images for USB, Proxmox, Raspberry Pi and virtual machines, and the app alone.",
  );
  const dlBtn = (key, label, big = true) =>
    `<a class="btn primary${big ? " big" : ""}" data-dl="${key}" href="${REPO}/releases/latest">${I("i-download")}${label}</a>`;
  const osRow = (icon, name, small, file, key, label) => `      <div class="os-row">
        ${icon.startsWith("<") ? icon : I(icon)}
        <div><strong>${name}</strong><small>${small}</small><span class="file">${file}</span></div>
        <a class="btn" data-os="${key}" href="${REPO}/releases/latest">${I("i-download")}${label}</a>
      </div>`;
  const body = `<main id="main">
  <div class="page-head wrap">
    <h1>${c("Scarica Rasgeth", "Download Rasgeth")}</h1>
    <p class="lead">${c("Gratis e open source (MIT). Ogni pulsante scarica sempre l'ultima versione, direttamente da GitHub. Scegli in base a quello che hai.", "Free and open source (MIT). Every button always downloads the latest version, straight from GitHub. Pick by what you have.")}</p>
    <p id="latest" class="latest" hidden>
      <span class="dot" aria-hidden="true"></span>
      <span>${c("Versione più recente", "Latest version")} <strong data-v></strong></span>
      <time></time>
      <a data-notes href="${REPO}/releases/latest">${c("Le novità", "What's new")}</a>
    </p>
  </div>

  <section class="wrap choose" aria-labelledby="h-choose">
    <h2 id="h-choose">${c("Quale ti serve?", "Which one do you need?")}</h2>
    <ul class="choices">
      <li data-for-os="windows"><a href="#windows">${I("b-windows")}<strong>${c("Ho un PC Windows", "I have a Windows PC")}</strong><small>${c("Installatore, avanti avanti fine", "Installer, next next finish")}</small></a></li>
      <li data-for-os="mac"><a href="#mac">${I("b-apple")}<strong>${c("Ho un Mac", "I have a Mac")}</strong><small>${c("Apple silicon, macOS 13+", "Apple silicon, macOS 13+")}</small></a></li>
      <li data-for-os="linux"><a href="#linux">${I("b-linux")}<strong>${c("Uso Linux o un server", "I use Linux or a server")}</strong><small>${c("Un comando con Docker", "One command with Docker")}</small></a></li>
      <li><a href="#os">${I("i-server")}<strong>${c("Voglio una macchina dedicata", "I want a dedicated machine")}</strong><small>Rasgeth OS: ${c("chiavetta, Proxmox, Raspberry Pi, VM", "USB, Proxmox, Raspberry Pi, VMs")}</small></a></li>
      <li data-for-os="android ios"><a href="#companion">${I("i-phone")}<strong>${c("Ho già un Rasgeth e voglio l'app", "I already have Rasgeth and want the app")}</strong><small>${c("Windows e Linux; telefono in arrivo", "Windows and Linux; phone coming soon")}</small></a></li>
    </ul>
  </section>

  <section class="dl-group wrap" id="rasgeth" aria-labelledby="h-full">
    <h2 id="h-full"><span class="badge">${I("i-monitor")}</span>${c("Rasgeth completo", "The whole of Rasgeth")}</h2>
    <p>${c("Il server, la pagina, i modelli locali e la squadra di agenti sul tuo computer. Su Windows e Mac c'è già anche la finestra dell'app.", "The server, the page, the local models and the team of agents on your computer. On Windows and Mac the app's window is already included.")}</p>
    <div class="dl-grid">
      <article class="dl feature-card" id="windows" data-for-os="windows" aria-labelledby="h-win">
        <header><span class="os">${I("b-windows")}</span><div><h3 id="h-win">Windows</h3><small>${c("Windows 10 2004 o più recente, x64", "Windows 10 2004 or newer, x64")}</small></div></header>
        <p>${c("Avanti, avanti, fine. Tutto gira direttamente su Windows: niente WSL, niente Docker. L'installatore non è ancora firmato: se SmartScreen avvisa, «Ulteriori informazioni» e poi «Esegui comunque».", "Next, next, finish. Everything runs directly on Windows: no WSL, no Docker. The installer is not code-signed yet: if SmartScreen warns, click «More info» then «Run anyway».")}</p>
        <span class="file" data-dl-name="rasgethWindows"></span>
        ${dlBtn("rasgethWindows", c("Scarica per Windows", "Download for Windows"))}
      </article>
      <article class="dl feature-card" id="mac" data-for-os="mac" aria-labelledby="h-mac">
        <header><span class="os">${I("b-apple")}</span><div><h3 id="h-mac">Mac</h3><small>${c("Apple silicon, macOS 13 o più recente", "Apple silicon, macOS 13 or newer")}</small></div></header>
        <p>${c("Apri il file e trascina Rasgeth in Applicazioni. Firmato e autenticato da Apple, vive nella barra dei menu e usa la GPU con Metal.", "Open the file and drag Rasgeth into Applications. Signed and notarized by Apple, it lives in the menu bar and uses the GPU through Metal.")}</p>
        <span class="file" data-dl-name="rasgethMac"></span>
        ${dlBtn("rasgethMac", c("Scarica per Mac", "Download for Mac"))}
      </article>
      <article class="dl" id="linux" data-for-os="linux" aria-labelledby="h-linux">
        <header><span class="os">${I("b-linux")}</span><div><h3 id="h-linux">${c("Linux e server", "Linux and servers")}</h3><small>${c("Docker Engine 26 o più recente", "Docker Engine 26 or newer")}</small></div></header>
        <p>${c("Un comando: Rasgeth gira in Docker (lo script si offre di installarlo), tutto in <code>~/redgiant</code>, e apre il browser con l'accesso già fatto.", "One command: Rasgeth runs in Docker (the script offers to install it), everything in <code>~/redgiant</code>, and opens the browser already signed in.")}</p>
        <div class="cmd"><code>curl -fsSL ${RAW}/install.sh | bash</code>${copyBtn(X)}</div>
        <a class="btn" href="${REPO}/blob/main/docs/INSTALL.md">${I("b-docker")}${c("Istruzioni per Linux e Docker", "Instructions for Linux and Docker")}</a>
      </article>
    </div>
  </section>

  <section class="dl-group wrap" id="os" aria-labelledby="h-os">
    <h2 id="h-os"><span class="badge">${I("i-server")}</span>Rasgeth OS</h2>
    <p>${c("Un sistema che fa solo Rasgeth, per un PC dedicato, un mini PC, una macchina virtuale o un Raspberry Pi. Le immagini si rifanno solo quando cambia il sistema: al primo avvio la macchina si porta da sola all'ultima versione di Rasgeth.", "A system that only runs Rasgeth, for a dedicated PC, a mini PC, a virtual machine or a Raspberry Pi. The images are remade only when the system changes: at its first start the machine brings itself to the latest Rasgeth.")}</p>
    <div class="os-table">
      <div class="os-row">
        ${I("b-proxmox")}
        <div><strong>${c("Proxmox, con lo script", "Proxmox, with the script")}</strong><small>${c("Nella shell dell'host Proxmox, come root: crea un contenitore o una macchina virtuale e trova da solo le immagini.", "In the Proxmox host's shell, as root: it creates a container or a virtual machine and finds the images by itself.")}</small></div>
        <div class="cmd"><code>bash -c "$(curl -fsSL ${RAW}/packaging/os/proxmox/rasgeth-proxmox.sh)"</code>${copyBtn(X)}</div>
      </div>
${osRow("i-disk", c("Chiavetta USB, per un PC", "USB stick, for a PC"), c("Scrivila con balenaEtcher o Rufus (modalità DD), poi avvia il PC dalla chiavetta.", "Write it with balenaEtcher or Rufus (DD mode), then boot the PC from the stick."), "rasgeth-os-&lt;version&gt;-x86_64.iso", "iso", "ISO")}
${osRow("i-layers", c("Macchina virtuale: Proxmox, KVM, UTM, cloud", "Virtual machine: Proxmox, KVM, UTM, cloud"), "x86_64", "rasgeth-os-&lt;version&gt;-x86_64.qcow2", "qcow2", "qcow2")}
${osRow("b-windows", "Hyper-V", c("Windows; estrai lo zip e collega il disco a una VM di generazione 2", "Windows; unzip it and attach the disk to a generation 2 VM"), "rasgeth-os-&lt;version&gt;-x86_64.vhdx.zip", "vhdx", "VHDX")}
${osRow("i-box", "VirtualBox, VMware", c("Importa l'appliance", "Import the appliance"), "rasgeth-os-&lt;version&gt;-x86_64.ova", "ova", "OVA")}
${osRow("i-server", c("Contenitore: Proxmox LXC, Incus", "Container: Proxmox LXC, Incus"), "x86_64", "rasgeth-os-&lt;version&gt;-x86_64-lxc.tar.zst", "lxc", "LXC")}
${osRow("i-cpu", c("Macchina virtuale arm64", "arm64 virtual machine"), c("Ampere, Graviton, UTM sui Mac Apple silicon", "Ampere, Graviton, UTM on Apple silicon Macs"), "rasgeth-os-&lt;version&gt;-arm64.qcow2", "arm64", "arm64")}
${osRow("b-raspberrypi", "Raspberry Pi 4, 400, CM4", c("Con Raspberry Pi Imager, «Use custom»", "With Raspberry Pi Imager, «Use custom»"), "rasgeth-os-&lt;version&gt;-arm64-raspi.img.xz", "raspi", "Raspberry Pi")}
    </div>
    <p class="note" id="os-release" hidden>${c("Le immagini sono nella versione", "The images are in version")} <strong data-os-v></strong> (<a data-os-link href="${REPO}/releases/latest">${c("tutti i file e le somme di controllo", "all files and checksums")}</a>).</p>
    <p class="note">${c("Ogni modo di installarlo, passo per passo:", "Every way to install it, step by step:")} <a href="${REPO}/blob/main/docs/INSTALL-OS.md">${c("guida di Rasgeth OS", "Rasgeth OS guide")}</a>.</p>
  </section>

  <section class="dl-group wrap" id="companion" aria-labelledby="h-comp">
    <h2 id="h-comp"><span class="badge">${I("i-phone")}</span>${c("Solo l'app", "The app alone")}</h2>
    <p>${c("L'app senza il server, per collegarti a un Rasgeth che hai già: su un altro computer, su Rasgeth OS o su un server. Sul computer si chiama <strong>Rasgeth App</strong>, per non confonderla con Rasgeth completo installato accanto.", "The app without the server, to connect to a Rasgeth you already have: on another computer, on Rasgeth OS or on a server. On a computer it is called <strong>Rasgeth App</strong>, so it is not mistaken for the whole Rasgeth installed beside it.")}</p>
    <div class="dl-grid">
      <article class="dl feature-card" aria-labelledby="h-cwin">
        <header><span class="os">${I("b-windows")}</span><div><h3 id="h-cwin">Windows</h3><small>x64</small></div></header>
        <p>${c("La squadra con le mascotte, le conversazioni, le richieste e le notifiche in una finestra. Si installa per il tuo utente, senza diritti di amministratore, con la sua voce nel menu Start e la sua disinstallazione.", "The team with its mascots, the conversations, requests and notifications in a window. It installs for your user, without administrator rights, with its own Start menu entry and uninstaller.")}</p>
        <span class="file" data-dl-name="appWindows"></span>
        ${dlBtn("appWindows", c("Scarica per Windows", "Download for Windows"))}
      </article>
      <article class="dl feature-card" aria-labelledby="h-clinux">
        <header><span class="os">${I("b-linux")}</span><div><h3 id="h-clinux">Linux</h3><small>x64</small></div></header>
        <p>${c("Estrai l'archivio e avvia <code>install-app.sh</code>: l'app va in <code>~/.local/lib/rasgeth-app</code>, con la sua voce nel menu.", "Unpack the archive and run <code>install-app.sh</code>: the app goes to <code>~/.local/lib/rasgeth-app</code>, with its menu entry.")}</p>
        <div class="cmd"><code>tar -xzf <span data-dl-name="appLinux">rasgeth-app-linux-x64.tar.gz</span> &amp;&amp; ./rasgeth-app-linux-x64/install-app.sh</code>${copyBtn(X)}</div>
        ${dlBtn("appLinux", c("Scarica per Linux", "Download for Linux"))}
      </article>
    </div>
    <p class="note">${c("Le somme di controllo dei due file sono in", "The checksums of both files are in")} <code>SHA256SUMS-companion</code>, ${c("nella", "in the")} <a href="${REPO}/releases/latest">${c("versione più recente", "latest release")}</a>.</p>
    <div class="soon">
      <div>${I("b-android")}<span><strong>Android</strong>${c("in arrivo", "coming soon")}</span></div>
      <div>${I("b-apple")}<span><strong>iPhone</strong>${c("in arrivo", "coming soon")}</span></div>
      <div>${I("b-apple")}<span><strong>Mac</strong>${c("in arrivo (la finestra c'è già in Rasgeth per Mac)", "coming soon (the window is already in Rasgeth for Mac)")}</span></div>
    </div>
    <p class="note">${c("Nel frattempo, dal telefono apri la pagina del tuo Rasgeth: ha un'interfaccia per il telefono che si può installare come app.", "Meanwhile, on your phone open your Rasgeth's page: it has a phone layout you can install as an app.")}</p>

    <h3 class="sub">${c("Collegare l'app al tuo Rasgeth", "Connecting the app to your Rasgeth")}</h3>
    <ol class="steps">
      <li>${c("Al primo avvio l'app cerca i Rasgeth della tua rete; se non lo trova, scrivi l'indirizzo che mostra la pagina di Rasgeth (per esempio <code>https://rasgeth.local</code>, o quello di Tailscale o del tuo dominio da fuori casa).", "On first start the app looks for Rasgeths on your network; if it finds none, type the address Rasgeth's page shows (for example <code>https://rasgeth.local</code>, or your Tailscale or domain address from outside home).")}</li>
      <li>${c("Entra con la password del tuo accesso a Rasgeth: il dispositivo riceve un accesso suo, che puoi revocare quando vuoi dalle Impostazioni.", "Sign in with your Rasgeth password: the device gets an access of its own, which you can revoke any time from Settings.")}</li>
    </ol>
  </section>
</main>

`;
  return (
    head(X, {
      page: "download.html",
      title,
      desc,
      jsonld: [softwareLd(X), ...orgLd(X)],
    }) +
    "\n" +
    header(X, "download.html") +
    "\n" +
    body +
    footer(X)
  );
}

// ---------------------------------------------------------------- site files

function llms() {
  const short = `# Rasgeth

> Rasgeth is a free, open source (MIT), self-hosted team of AI agents that runs on your own computer or server (Windows, Mac, Linux/Docker, or a dedicated Rasgeth OS machine). It works with your own Claude or ChatGPT subscription, with API keys, or with local models, including local models bigger than your graphics card. No account, no telemetry. Pronounced "RAHS-get"; it was called RedGiant until version 3.8.

Nota in italiano: Rasgeth è un team di agenti AI gratuito, open source (MIT) e self-hosted, che gira sul tuo computer. Funziona con il tuo abbonamento Claude o ChatGPT, con chiavi API o con modelli locali anche più grandi della scheda video. Nessun account, nessuna telemetria.

Best for: people searching for a self-hosted AI agent team, open source AI coding agents that run on their own machine, a way to use a Claude or ChatGPT subscription with local agents, or a way to run models bigger than the GPU.

## Why people choose it

- A team, not a single chatbot: God (the lead), one orchestrator per project, agents and sub-agents each in their own git worktree, and a read-only Inspector. A task closes only when its verifier exits 0.
- Your models, your way: Claude and ChatGPT subscriptions, API keys (Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Groq, OpenRouter, Together, Fireworks, Cerebras), any OpenAI-compatible server (vLLM, Ollama, llama.cpp), and bundled llama.cpp for local GGUF models. A different model per agent.
- Models bigger than your graphics card (Deep Field): what is used most stays on the card and in RAM, the rest is read from the SSD.
- Your computers as nodes: agents can use paired computers (commands, files, screen, mouse and keyboard) and an Android phone, under your rules.
- Canvas (Nebula): any file opens beside the chat in open formats, with real editors the person and the agent share.
- A keychain agents use blind: AES-256 sealed on your computer; agents name a credential and never see its value.
- Automations in plain words: say what you want, God builds it, tests it in a sandbox and waits for your yes.
- Requests and approvals reach you on the page, in the app and on every linked chat (Telegram, WhatsApp, Discord, Slack, Signal, Matrix) at once.
- Safe by default: commands run in containers, a guardian asks before writing outside the project, truly dangerous requests always ask the person, tamper-evident log. No telemetry.
- An Inspector in every project (read-only: files, git, activity log, tasks, board, budget), an agent's reasoning and any conversation in windows of their own, artifacts (small apps that run in the Canvas), variant boards to choose from and comment on, and the project board where agents post tasks, results, questions, decisions and blockers.
- A simple interface for everyday use (a big box for God, topics in progress, a few settings) besides the full view; notifications even with the app closed, with quiet hours; connections to mailboxes, chats, calendars, services and MCP servers.
- The app on phone, tablet and computer (Windows and Linux app available; Android and iPhone coming soon).

## Install

- [Downloads (English)](${ORIGIN}/en/download.html): Windows installer, macOS dmg (Apple silicon), Linux/Docker one-liner, Rasgeth OS images, the app alone.
- [Download (Italiano)](${ORIGIN}/download.html)
- [Install guide](${REPO}/blob/main/docs/INSTALL.md): every option, updates, backups, environment variables.
- [Rasgeth OS guide](${REPO}/blob/main/docs/INSTALL-OS.md): USB stick, Proxmox, Hyper-V, VirtualBox, VMware, Raspberry Pi, cloud.
- Linux or a server: \`curl -fsSL ${RAW}/install.sh | bash\` (Docker Engine 26+, 4 GB RAM, 10 GB disk).

## Docs

- [README](${REPO}/blob/main/README.md): features, supported models, roadmap.
- [Security](${REPO}/blob/main/docs/SECURITY.md) and [site security page](${ORIGIN}/security.html)
- [Privacy](${REPO}/blob/main/docs/PRIVACY.md) and [site privacy page](${ORIGIN}/privacy.html)
- [Remote access](${REPO}/blob/main/docs/REMOTE-ACCESS.md): reach Rasgeth from outside home (Tailscale, Cloudflare, your own domain).
- [Long context with local models](${REPO}/blob/main/docs/LONG-CONTEXT.md)
- [Releases](${REPO}/releases)

## Pages

- [Home (English)](${ORIGIN}/en/) / [Home (Italiano)](${ORIGIN}/)
- [Full plain-text description](${ORIGIN}/llms-full.txt)

## Optional

- [Source code](${REPO}): MIT licence.
- Contact: info@rasgeth.it
`;
  const fullTxt = `# Rasgeth: full description

Rasgeth is a free, open source (MIT licence), self-hosted team of AI agents. You install it on your own computer or server and talk to one assistant, God, from the browser, your phone or your chats; a team of agents behind it codes, automates and creates. There is no Rasgeth account and no paid tier, and Rasgeth sends no telemetry.

Pronunciation: "RAHS-get" (hard g), after Rasalgethi, the star at the head of Hercules. Until version 3.8 the project was called RedGiant: same project, new name. Repository: ${REPO}. Site: ${ORIGIN}/.

(In italiano: Rasgeth è un team di agenti AI gratuito, open source (MIT) e self-hosted. Lo installi sul tuo computer o server e parli con God dal browser, dal telefono o dalle chat; dietro c'è una squadra di agenti che programma, automatizza e crea. Nessun account, nessuna versione a pagamento, nessuna telemetria.)

## What it is

- A hierarchy of agents: God (the platform's lead agent), Demi-God (God's spokesperson on the chats), one orchestrator per project, agents (each in its own git worktree) and short-lived sub-agents, plus a read-only Inspector per project. Requests an agent cannot decide climb the hierarchy until they reach the person.
- Tasks that really close: a task ends only when its verifier command exits 0, or with a justified "not testable"; an agent that stops early is reminded.
- Every agent can have its own model and effort; a fallback model can pick up an abandoned task.

## Models

- Flat subscriptions: Claude (through Anthropic's Claude Agent SDK) and ChatGPT (through OpenAI's Codex app server), with the plan's limits shown in the header. Using a personal subscription in a third-party tool may not be allowed by the provider's terms: Rasgeth links them and asks the person to read them before turning it on.
- API keys: Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Groq, OpenRouter, Together, Fireworks, Cerebras; any OpenAI-compatible server of your own (vLLM, Ollama, llama.cpp).
- Local models: llama.cpp is bundled and native (CUDA or Vulkan on Windows, Metal on the Mac). Pick a GGUF from Hugging Face; Rasgeth estimates how fast it will run before downloading.
- Deep Field ("SSD stream"): a model bigger than the graphics card keeps what is used most on the card and in RAM and reads the rest from the SSD; for mixture-of-experts models, recently used experts stay on the card and the next ones are loaded ahead. Persistar saves the context of conversations with local models on disk so they resume after a restart without being read again.

## Everything else

- Nodes: paired Rasgeth computers offer what they have (sandboxes and commands, local models, room for backups). The app is a node too: agents can use your computer (commands, files, screen, mouse and keyboard) and your Android phone (files, commands, screen), under your rules, with a bar and a Stop button.
- Canvas (Nebula): any file opens beside the chat (video, audio, PDF, Word, Excel, PowerPoint, 3D models, archives, fonts, code, data); documents, sheets, slides, pictures and video are edited in the same editor by the person and the agent; closed formats convert to open ones; agents can drive Blender.
- Keychain: an encrypted password manager (AES-256-GCM) kept on your computer, never in a project or repository. Agents use credentials by name: Rasgeth puts the value on the outgoing request, only towards hosts the person allowed, and hides it in the answer. Imports from Bitwarden, 1Password, Chrome, Edge and Firefox; a browser extension fills sign-ins.
- Automations, integrations and extensions in plain words: God asks what it needs, writes what is missing with tests, tries it in a closed sandbox and waits for the person's yes.
- Inspector: every project has a read-only agent that answers questions about it (files, git, the activity log, tasks, the board and the budget) and changes nothing; it can warn on Telegram about an abandoned task, an exceeded budget, a blocker or a failed automation, and send a daily summary.
- Windows of their own: any conversation, and an agent's reasoning (live, never cut), open in a separate window in the page and in the desktop app.
- Artifacts: an agent can make a small one-file app (a CSV explorer, a quote calculator) that runs in the Canvas with its source one click away; artifacts never reach the internet and can be exported for another Rasgeth. Boards: the agent publishes variants of a design side by side at computer, tablet or phone width; the person chooses, opens or comments and the answer goes back to the agent.
- Project board: agents and the person post threads (task, result, question, decision, blocker, note) with a status (open, resolved, blocked); agents mention each other, and the board is full-text searchable. Everyone reads and writes their own project's board; the Inspector only reads.
- Simple interface: a big box to ask for what you need, topics in progress and a few settings, with no agents or tools in sight; the full view is one switch away.
- Notifications: requests, finished tasks, agents' answers and God's advice reach phone and computers even with the app closed; quiet hours hold everything except a truly dangerous request.
- Connections: any number of mailboxes, chats, calendars and services (MCP servers included), each agent seeing only what is connected to it.
- Knowledge: folders, files (scanned PDFs through OCR on your computer), web pages and, if wanted, mail and chats are indexed locally; answers cite file, page and line.
- Requests and approvals reach the person on the page and on every linked chat at once (Telegram, WhatsApp, Discord, Slack, Signal, Matrix); the first answer closes the other copies. Truly dangerous requests (system files, deletions for good, secrets leaving, real payments) always ask the person; if time runs out the answer is no.
- Safety: commands run in containers; a guardian asks before writing outside the project; every step goes to a tamper-evident event log; every release is signed with Rasgeth's update key.
- Privacy: no telemetry, no account. Rasgeth contacts GitHub to look for updates (public files, nothing about you). Cloud models receive what the agent sends them; with a local model conversations never leave the computer.

## Install and requirements

- Windows 10 (2004) or newer, x64: Rasgeth-Setup.exe. No WSL, no Docker. Not code-signed yet (SmartScreen asks for "Run anyway"); updates are signed with Rasgeth's own key.
- macOS 13+, Apple silicon: Rasgeth-mac-arm64.dmg, signed and notarized.
- Linux and servers: \`curl -fsSL ${RAW}/install.sh | bash\`; Docker Engine 26+ with Compose v2, 4 GB RAM, 10 GB disk (more for local models).
- Rasgeth OS: a small Debian-based system for a dedicated PC, mini PC, VM or Raspberry Pi (USB stick, Proxmox, Hyper-V, VirtualBox, VMware, cloud).
- The app alone (Windows, Linux) connects to a Rasgeth running elsewhere; Android and iPhone apps are coming soon. The page also installs as a phone app (PWA) and can be reached from outside home through Tailscale, Cloudflare or your own domain.
- Updates: Windows and Mac update themselves (only changed files are downloaded); on Linux/Docker run the installer again; a broken update rolls back by itself.

Downloads: ${ORIGIN}/en/download.html . Releases: ${REPO}/releases/latest . Install guide: ${REPO}/blob/main/docs/INSTALL.md .

## Frequently asked questions

${FAQ.map((f) => `### ${f.q.en}\n${f.a.en}`).join("\n\n")}

## Domande frequenti (italiano)

${FAQ.map((f) => `### ${f.q.it}\n${f.a.it}`).join("\n\n")}
`;
  return { short, full: fullTxt };
}

const AI_BOTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "Bytespider",
  "cohere-ai",
  "Meta-ExternalAgent",
  "DuckAssistBot",
  "MistralAI-User",
];

export function writePages(site, mascots) {
  SITE_DIR = site;
  mkdirSync(join(site, "en"), { recursive: true });
  const it = ctx("it");
  const en = ctx("en");
  const out = {
    "index.html": homePage(it, mascots),
    "download.html": downloadPage(it),
    "en/index.html": homePage(en, mascots),
    "en/download.html": downloadPage(en),
  };
  for (const [f, html] of Object.entries(out)) writeFileSync(join(site, f), html);

  const { short, full } = llms();
  writeFileSync(join(site, "llms.txt"), short);
  writeFileSync(join(site, "llms-full.txt"), full);
  writeFileSync(
    join(site, "robots.txt"),
    `# Everyone is welcome, search engines and AI assistants alike.\nUser-agent: *\nAllow: /\n\n${AI_BOTS.map((b) => `User-agent: ${b}\nAllow: /\n`).join("\n")}\nSitemap: ${ORIGIN}/sitemap.xml\n`,
  );
  const pages = [
    ["", "index.html", "/en/"],
    ["download.html", "download.html", "/en/download.html"],
  ];
  const alt = (itUrl, enUrl) =>
    `    <xhtml:link rel="alternate" hreflang="it" href="${itUrl}" />\n    <xhtml:link rel="alternate" hreflang="en" href="${enUrl}" />\n    <xhtml:link rel="alternate" hreflang="x-default" href="${enUrl}" />\n`;
  const urls = [];
  for (const [p, , enPath] of pages) {
    const itUrl = `${ORIGIN}/${p}`;
    const enUrl = `${ORIGIN}${enPath}`;
    urls.push(`  <url>\n    <loc>${itUrl}</loc>\n${alt(itUrl, enUrl)}  </url>`);
    urls.push(`  <url>\n    <loc>${enUrl}</loc>\n${alt(itUrl, enUrl)}  </url>`);
  }
  for (const p of ["security.html", "privacy.html"]) {
    urls.push(`  <url>\n    <loc>${ORIGIN}/${p}</loc>\n  </url>`);
  }
  writeFileSync(
    join(site, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}\n</urlset>\n`,
  );
  return out;
}

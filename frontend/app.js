"use strict";

/* ==========================================================================
   Comparateur économique 2027 — logique du navigateur.

   Règle de partage : aucun calcul économique ici. Les notes, les euros et les
   pondérations sont calculés par Python et arrivent par l'API (/api/...).
   Ce fichier demande des données, les met en forme, et gère les interactions.

   Plan du fichier :
      1. Outils        — échappement, formats français, appels API, pastilles
      2. Thème         — bascule clair / sombre
      3. Navigation    — barre latérale, adresse de la page (#section?…)
      4. Accueil       — le point du moment, les candidats
      5. Situation     — graphique de la dette
      6. Programmes    — portraits, domaines, propositions, fiche détaillée d'une proposition
      6 bis. Histoire  — le parti et le parcours de chaque candidat
   Deux autres fichiers complètent celui-ci et réutilisent ses outils :
      direct.js  — indicateurs en direct, journal, fraîcheur des données, recherche
      debats.js  — débats, rencontres, écran d'animation
      7. Classement    — curseurs de pondération, palmarès animé
      8. Profil        — assistant en quatre étapes, résultat, lien de partage
      9. Prix          — mouvements sur sept jours, cartes, courbes
      9 bis.           — bande défilante, inflation, prix du quotidien, panier personnel
     10. Méthode       — tableau des thèmes
     11. Glossaire     — mots soulignés, bulle d'explication
     12. Démarrage
   ========================================================================== */

/* ---------------------------------------------------------- 1. outils */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const ONGLETS = ["accueil", "situation", "programmes", "histoire", "classement", "profil", "sondages", "debattre", "matieres", "methode"];
const SEUIL_ECART_SIGNIFICATIF = 0.5;   // en dessous, on refuse de désigner un vainqueur
const ETAPES = 4;

const etat = {
  themes: [], candidats: [], contexte: null, glossaire: [],
  poids: {}, alpha: 0.5, requeteClassement: 0,
  programmes: null, candidatFiche: null, themeProgramme: null, propositionProgramme: null, candidatHistoire: null,
  parcours: null, rubriqueHistoire: null, chiffrage: null,
  options: null, profilsTypes: [], dernierProfil: null, etape: 0,
  periode: "1a", matieresEnCours: false, sondage: null, sondagesRestants: 0,
  ens: null, filtreEns: "Tous", ensSondage: null, ensEssais: 0,
  conso: null, dernierMatieres: null, panier: [], panierPret: false, panierRequete: 0, filtreQuotidien: "Tous", courbeInfla: null,
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const nf = (v, d = 1) => new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: d, maximumFractionDigits: d,
}).format(v);

const signe = (v, d = 1) =>
  (v === null || v === undefined) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + nf(Math.abs(v), d);

const dateDe = (iso) => new Date(iso.length === 10 ? iso + "T12:00:00" : iso);
const fmtDate = (iso) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(dateDe(iso));
const fmtDateCourt = (iso) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(dateDe(iso));
const fmtHeure = (iso) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(dateDe(iso));

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

const erreurHtml = (msg) => `<div class="erreur">${esc(msg)}</div>`;

// Les messages des bibliothèques réseau sont parfois interminables : on garde l'essentiel.
const court = (msg, max = 130) => {
  const t = String(msg ?? "").split(". See ")[0].trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
};

async function api(chemin, options = {}) {
  let reponse;
  try {
    reponse = await fetch(chemin, { headers: { "Content-Type": "application/json" }, ...options });
  } catch {
    throw new Error("Le site ne répond pas pour le moment. Vérifiez votre connexion à Internet, puis rechargez la page.");
  }
  let corps = null;
  try { corps = await reponse.json(); } catch { /* réponse sans contenu */ }
  if (!reponse.ok) {
    let msg = corps && corps.detail;
    if (Array.isArray(msg)) {
      msg = msg.map((d) => `${(d.loc || []).slice(-1)[0] || "requête"} : ${d.msg}`).join(" ; ");
    }
    throw new Error(msg || `Erreur ${reponse.status}`);
  }
  return corps;
}

/* Pastille aux initiales et à la couleur du parti. Le texte passe en sombre sur
   les couleurs claires pour rester lisible. */
function initiales(nom) {
  return nom.split(/[\s-]+/).filter(Boolean).map((m) => m[0]).join("").toUpperCase().slice(0, 3);
}

function texteSur(hex) {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#1B2333" : "#FFFFFF";
}

function pastille(c, taille = "") {
  return `<span class="ini ${taille}" style="background:${esc(c.couleur)};color:${texteSur(c.couleur)}" aria-hidden="true">${esc(initiales(c.nom))}</span>`;
}

const candidat = (id) => etat.candidats.find((c) => c.id === id);

// Portrait en médaillon sur l'affiche de l'accueil (rien si le candidat n'a pas de photo).
function portraitAffiche(c) {
  const prog = etat.programmes && etat.programmes.candidats[c.id];
  return prog && prog.photo ? `<img class="affiche-photo" src="${esc(prog.photo.fichier)}" alt="" loading="lazy">` : "";
}

// Petite photo ronde du candidat ; à défaut de photo, la pastille aux initiales.
function vignette(c) {
  const prog = etat.programmes && etat.programmes.candidats[c.id];
  return prog ? `<img class="ini photo" src="${esc(prog.photo.fichier)}" alt="" loading="lazy">` : pastille(c);
}

/* ---------------------------------------------------------- 2. thème */

function themeEffectif() {
  const force = document.documentElement.dataset.theme;
  if (force === "light" || force === "dark") return force;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function majBoutonsTheme() {
  const sombre = themeEffectif() === "dark";
  $$("[data-bascule-theme]").forEach((b) => {
    b.innerHTML = `<svg class="ico"><use href="#${sombre ? "i-soleil" : "i-lune"}"/></svg><span class="lib">${sombre ? "Mode clair" : "Mode sombre"}</span>`;
    b.setAttribute("aria-label", sombre ? "Passer en mode clair" : "Passer en mode sombre");
  });
}

function brancherTheme() {
  $$("[data-bascule-theme]").forEach((b) => b.addEventListener("click", () => {
    const nouveau = themeEffectif() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nouveau;
    try { localStorage.setItem("theme", nouveau); } catch { /* navigation privée : le choix ne sera pas retenu */ }
    majBoutonsTheme();
  }));
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", majBoutonsTheme);
  majBoutonsTheme();
}

/* ---------------------------------------------------------- 3. navigation */

// L'adresse a la forme #section ou #section?cle=valeur&… (profil partagé, comparaison).
function lireAdresse() {
  const brut = location.hash.slice(1);
  const [nom, requete = ""] = brut.split("?");
  return { nom: ONGLETS.includes(nom) ? nom : "accueil", params: new URLSearchParams(requete) };
}

function ecrireAdresse(nom, params) {
  const requete = params && [...params].length ? "?" + params.toString() : "";
  history.replaceState(null, "", `#${nom}${requete}`);
}

function ouvrir(nom, { params = null, memoriser = true } = {}) {
  if (!ONGLETS.includes(nom)) nom = "accueil";
  $$(".nav button").forEach((b) => {
    if (b.dataset.tab === nom) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  const basculer = () => {
    ONGLETS.forEach((o) => { $("#t-" + o).hidden = o !== nom; });
    window.scrollTo({ top: 0 });
  };
  // Fondu entre deux sections, quand le navigateur le permet et que la personne n'a pas demandé moins d'animations.
  const dejaOuvert = !$("#t-" + nom).hidden;
  const calme = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (document.startViewTransition && !calme && !dejaOuvert) document.startViewTransition(basculer);
  else basculer();
  cacherBulle();
  if (memoriser) ecrireAdresse(nom, params);

  if (nom === "programmes") appliquerParamsProgrammes(params);
  if (nom === "histoire") appliquerParamsHistoire(params);
  if (nom === "profil") initialiserProfil(params);
  if (nom === "matieres") chargerMatieres();
  if (nom === "debattre") ouvrirDebats(params);
  if (nom === "sondages") ouvrirSondages(params);
  document.dispatchEvent(new CustomEvent("onglet", { detail: nom }));   // écouté par engagement.js
}

function brancherNavigation() {
  $(".nav").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) ouvrir(b.dataset.tab);
  });
  $$(".marque").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); ouvrir("accueil"); }));
  $$("[data-tab-lien]").forEach((b) => b.addEventListener("click", () => ouvrir(b.dataset.tabLien)));
  window.addEventListener("hashchange", () => {
    const { nom, params } = lireAdresse();
    ouvrir(nom, { params, memoriser: false });
  });
}

/* ---------------------------------------------------------- 4. accueil */

function rendreAccueil() {
  const c = etat.contexte;
  $("#date-arrete").textContent = `Données au ${fmtDate(c.date_arrete)}`;
  if (c.inflation) $$("[data-inflation]").forEach((el) => { el.textContent = `${c.inflation.valeur} d'inflation en ${c.inflation.mois}`; });
  $("#titre-point").textContent = `Le point au ${fmtDate(c.date_arrete).replace(/ \d{4}$/, "")}`;
  $("#points").innerHTML = c.chiffres.map((f) => `
    <div class="point"><b>${esc(f.valeur)}</b><span>${esc(f.libelle)}. ${esc(f.detail)}.</span></div>`).join("")
    + `<p class="legende">Sources : ${esc(c.sources)}</p>`;

  // Les panneaux : même format pour tous, ordre tiré au sort à chaque visite.
  const ordre = [...etat.candidats];
  for (let i = ordre.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ordre[i], ordre[j]] = [ordre[j], ordre[i]];
  }
  $("#titre-cands").textContent = `Les ${ordre.length} candidats`;
  $("#accueil-cands").innerHTML = ordre.map((x, i) => `
    <button type="button" class="affiche" data-id="${esc(x.id)}" style="--parti:${esc(x.couleur)};--sur-parti:${texteSur(x.couleur)};--rang:${i}">
      <span class="affiche-tete" aria-hidden="true">${esc(initiales(x.nom))}${portraitAffiche(x)}</span>
      <span class="affiche-nom">${esc(x.nom)}</span>
      <span class="affiche-parti">${esc(x.parti)}</span>
      <span class="affiche-bref">${esc((x.en_bref && x.en_bref[0]) || x.ligne)}</span>
    </button>`).join("");
  // Les visages dans le héros, dans le même ordre tiré au sort.
  const visages = $("#hero-visages");
  if (visages) visages.innerHTML = ordre.map((x, i) => {
    const prog = etat.programmes && etat.programmes.candidats[x.id];
    return prog && prog.photo
      ? `<img src="${esc(prog.photo.fichier)}" alt="" style="--parti:${esc(x.couleur)};--rang:${i}">`
      : `<span style="--parti:${esc(x.couleur)};--rang:${i};color:${texteSur(x.couleur)}">${esc(initiales(x.nom))}</span>`;
  }).join("");
  $("#accueil-cands").addEventListener("click", (e) => {
    const b = e.target.closest(".affiche");
    if (b) ouvrir("programmes", { params: new URLSearchParams({ c: b.dataset.id }) });
  });
}

/* ---------------------------------------------------------- 5. situation */

function grapheDette(points) {
  const W = 640, H = 240, m = { g: 46, d: 12, h: 26, b: 30 };
  const bas = 100;
  const haut = Math.ceil((Math.max(...points.map((p) => p.valeur)) + 3) / 5) * 5;
  const iw = W - m.g - m.d, ih = H - m.h - m.b;
  const y = (v) => m.h + ih * (1 - (v - bas) / (haut - bas));
  const largeur = (iw / points.length) * 0.5;

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Dette publique en pourcentage du PIB, de ${points[0].annee} à ${points.at(-1).annee}">`;
  for (let v = bas; v <= haut; v += 5) {
    svg += `<line x1="${m.g}" x2="${W - m.d}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--trait)" stroke-width="1"/>`
         + `<text x="${m.g - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" style="fill:var(--pale);font-family:var(--police)">${v} %</text>`;
  }
  points.forEach((p, i) => {
    const cx = m.g + (iw * (i + 0.5)) / points.length;
    const top = y(p.valeur);
    svg += `<rect x="${cx - largeur / 2}" y="${top}" width="${largeur}" height="${y(bas) - top}" rx="6" style="fill:var(--accent);opacity:${p.prevision ? 0.35 : 1}"/>`
         + `<text x="${cx}" y="${top - 8}" text-anchor="middle" font-size="13" font-weight="600" style="fill:var(--encre);font-family:var(--police)">${nf(p.valeur)} %</text>`
         + `<text x="${cx}" y="${H - 9}" text-anchor="middle" font-size="12" style="fill:var(--doux);font-family:var(--police)">${p.annee}</text>`;
  });
  return svg + "</svg>";
}

function rendreSituation() {
  $("#graphe-dette").innerHTML = grapheDette(etat.contexte.dette_pib);
}

/* ---------------------------------------------------------- 6. programmes */

// Quatre niveaux dans le même onglet :
//   galerie de portraits → domaines du candidat → propositions d'un domaine → détail d'une proposition.
// Chaque domaine a sa couleur ; chaque proposition a son pictogramme.

const programmeDe = (id) => (etat.programmes && etat.programmes.candidats[id]) || null;
const nbPropositions = (prog) => prog.themes.reduce((n, t) => n + t.propositions.length, 0);
const nomDomaine = (id) => (etat.programmes.themes.find((t) => t.id === id) || { nom: id }).nom;
const nombreDe = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;

// Bibliothèque de pictogrammes au trait (grille 24 × 24). Les propositions y
// renvoient par leur champ « icone » dans programmes.json.
const ICONES = {
  argent: '<circle cx="12" cy="12" r="8.5"/><path d="M15 9.2a3.7 3.7 0 1 0 0 5.6M7.5 11h5M7.5 13h5"/>',
  billet: '<rect x="2.5" y="6.5" width="19" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9.5v5M18 9.5v5"/>',
  pourcent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  panier: '<path d="M3 9.5h18l-2 10H5zM8 9.5l3-6M16 9.5l-3-6M9 13.5v3M15 13.5v3"/>',
  impot: '<path d="M6 3.5h9l4 4v13H6z"/><path d="M15 3.5v4h4M9.5 17l5-6"/><circle cx="10" cy="11.5" r="1"/><circle cx="14" cy="16.5" r="1"/>',
  tirelire: '<path d="M5 13a6.5 5.5 0 0 1 11.5-5.5H19v3l1.5 1v3H19c-.6 1.3-1.6 2.3-3 3V20h-3v-2h-3v2H7v-3c-1.3-1-2-2.5-2-4zM9.5 7V5"/><circle cx="15" cy="11" r=".8"/>',
  banque: '<path d="M3.5 9.5L12 4l8.5 5.5M5 9.5h14M6.5 12.5v5M10.2 12.5v5M13.8 12.5v5M17.5 12.5v5M4 20h16"/>',
  hausse: '<path d="M3.5 20.5h17M5 16l4.5-5 3.5 3 6-7"/><path d="M15 7h4v4"/>',
  baisse: '<path d="M3.5 20.5h17M5 7l4.5 5 3.5-3 6 7"/><path d="M15 16h4v-4"/>',
  usine: '<path d="M3.5 20V10l5 3.5V10l5 3.5v-8H18V20M3 20h18"/>',
  mallette: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5v-2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3.5 13h17"/>',
  outil: '<path d="M14.7 6.3a4 4 0 0 1 5-1l-2.7 2.7.7 2.3 2.3.7 2.7-2.7a4 4 0 0 1-5.4 5L9 21.5a2 2 0 0 1-3-3l8.2-8.2a4 4 0 0 1 .5-4z"/>',
  horloge: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  sablier: '<path d="M7 3.5h10M7 20.5h10M8 3.5c0 4.5 4 5.5 4 8.5s-4 4-4 8.5M16 3.5c0 4.5-4 5.5-4 8.5s4 4 4 8.5"/>',
  calendrier: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  dialogue: '<path d="M4 4.5h11A1.5 1.5 0 0 1 16.5 6v6a1.5 1.5 0 0 1-1.5 1.5H9l-4 3.5v-3.5H4A1.5 1.5 0 0 1 2.5 12V6A1.5 1.5 0 0 1 4 4.5z"/><path d="M19.5 8.5H20A1.5 1.5 0 0 1 21.5 10v6a1.5 1.5 0 0 1-1.5 1.5h-.5V21L16 17.5h-5"/>',
  diplome: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14zM6.5 11.8V16c1.5 1.5 3.4 2.2 5.5 2.2s4-.7 5.5-2.2v-4.2M21.5 9.5v5"/>',
  livre: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zm0 0v13"/>',
  ecole: '<path d="M3.5 20.5h17M5 20.5V10l7-5 7 5v10.5M9.5 20.5v-5h5v5M12 5V2.5h3"/>',
  science: '<path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.2 1.2 0 0 0 1 1.5h12a1.2 1.2 0 0 0 1-1.5l-5.5-9.5v-6M7.5 15h9"/>',
  puce: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M9.5 9.5h5v5h-5zM9 3v3.5M15 3v3.5M9 17.5V21M15 17.5V21M3 9h3.5M3 15h3.5M17.5 9H21M17.5 15H21"/>',
  ordinateur: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
  maison: '<path d="M3.5 11.5L12 4.5l8.5 7M5.5 10v9.5h13V10M10 19.5v-5h4v5"/>',
  immeuble: '<rect x="5" y="3.5" width="14" height="17" rx="1"/><path d="M9 7.5h1.5M13.5 7.5H15M9 11h1.5M13.5 11H15M9 14.5h1.5M13.5 14.5H15M10.5 20.5v-3h3v3"/>',
  cle: '<circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8L20 3M16.5 6.5L19 9M14 9l2 2"/>',
  hopital: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M12 7.5v8M8 11.5h8"/>',
  coeur: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10zM12 10.5v4M10 12.5h4"/>',
  pilule: '<path d="M10.6 4.6a4.2 4.2 0 0 1 6 6l-6 6a4.2 4.2 0 0 1-6-6zM7.6 7.6l6 6"/>',
  lit: '<path d="M3 18.5V6M3 14.5h18v4M21 14.5v-3a2 2 0 0 0-2-2h-8v5"/><circle cx="6.5" cy="11.5" r="1.6"/>',
  personne: '<circle cx="12" cy="4.5" r="1.8"/><path d="M6 8.5l6 1.5 6-1.5M12 10v4.5M12 14.5l-3.5 6M12 14.5l3.5 6"/>',
  aine: '<circle cx="10" cy="4.5" r="2"/><path d="M10 7v6.5l-3 7M10 13.5l3 7M10 9l4 2.5M16.5 12v8.5M16.5 12c0-1.2 1-2 2-1.5"/>',
  famille: '<circle cx="7.5" cy="7" r="2.5"/><circle cx="16.5" cy="7" r="2.5"/><circle cx="12" cy="13.5" r="1.8"/><path d="M3 19c.3-3.2 2-5.2 4.5-5.2M21 19c-.3-3.2-2-5.2-4.5-5.2M8.8 20c.3-2 1.5-3.2 3.2-3.2s2.9 1.2 3.2 3.2"/>',
  poussette: '<path d="M4 6.5h3l1.5 7h10.5a6 6 0 0 0-6-6v6M8.5 13.5L7 16"/><circle cx="9" cy="19" r="1.7"/><circle cx="17" cy="19" r="1.7"/>',
  personnes: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3 2.8-5 5.5-5s4.9 2 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14c2.4 0 4 1.6 4.5 4"/>',
  main: '<path d="M3 13.5h3.5l3.5 1.5h3a1.5 1.5 0 0 1 0 3H9.5M13 18l5-2.5a1.5 1.5 0 0 1 2 2L13.5 21H8l-5-1.5"/><path d="M14 10.5s-3.5-2.1-3.5-4.5A2 2 0 0 1 14 4.8 2 2 0 0 1 17.5 6c0 2.4-3.5 4.5-3.5 4.5z"/>',
  femme: '<circle cx="12" cy="9" r="5"/><path d="M12 14v7M9 18h6"/>',
  atome: '<circle cx="12" cy="12" r="1.5"/><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/>',
  eolienne: '<path d="M12 11v10M9 21h6M12 11V3.5M12 11l6.5 3.8M12 11l-6.5 3.8"/><circle cx="12" cy="11" r="1.3"/>',
  soleil: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  eclair: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>',
  goutte: '<path d="M12 3.5s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  feuille: '<path d="M5 19C5 11 10 6 19.5 5 19 14 14.5 19 8 19c-1 0-2-.2-3 0zM5 19c2.5-4.5 5.5-7.5 9.5-9.5"/>',
  arbre: '<path d="M12 21v-5M12 16c-4 0-6.5-2.5-6.5-5.5 0-2.5 1.8-4.2 3.5-4.5C9.5 4 10.8 3 12 3s2.5 1 3 3c1.7.3 3.5 2 3.5 4.5 0 3-2.5 5.5-6.5 5.5z"/>',
  thermometre: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 9v7.5"/>',
  flamme: '<path d="M12 21c-3.6 0-6-2.5-6-6 0-3.5 3-5.5 3.5-9 2 1.5 3 3 3 4.5 1-1 1.5-2 1.5-3.5 2.5 2 4 4.7 4 8 0 3.5-2.4 6-6 6z"/>',
  cycle: '<path d="M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6"/><path d="M17.5 3v3.5H14M6.5 21v-3.5H10"/>',
  voiture: '<path d="M5 17v2.5M19 17v2.5M3.5 17h17v-4.5l-2-5.5h-13l-2 5.5zM3.5 12.5h17"/><circle cx="7.5" cy="14.8" r="1"/><circle cx="16.5" cy="14.8" r="1"/>',
  train: '<rect x="5.5" y="3.5" width="13" height="13" rx="3"/><path d="M5.5 10.5h13M8.5 20.5l2-4M15.5 20.5l-2-4"/><circle cx="9" cy="13.5" r=".9"/><circle cx="15" cy="13.5" r=".9"/>',
  velo: '<circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9l2.5 7H6M13.5 6H16"/>',
  avion: '<path d="M21 12.5L13.5 9V4.5a1.5 1.5 0 0 0-3 0V9L3 12.5v2l7.5-2V18L8 20v1.5l4-1 4 1V20l-2.5-2v-5.5l7.5 2z"/>',
  route: '<path d="M8 3.5L4 20.5M16 3.5l4 17M12 4.5v3M12 10.5v3M12 16.5v3"/>',
  carburant: '<path d="M4.5 20.5V5A1.5 1.5 0 0 1 6 3.5h7A1.5 1.5 0 0 1 14.5 5v15.5M3 20.5h13M7 7.5h5M14.5 10h2a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0 3 0V8l-2.5-2.5"/>',
  pousse: '<path d="M12 21v-9M12 12c0-3.5-2.5-5.5-6-5.5 0 3.5 2.5 5.5 6 5.5zM12 14.5c0-3.5 2.5-5.5 6-5.5 0 3.5-2.5 5.5-6 5.5z"/>',
  epi: '<path d="M12 21V8M12 8c-1.5-1-2-2.5-2-4.5 1.5 0 2 1 2 1s.5-1 2-1c0 2-.5 3.5-2 4.5zM12 12.5c-2 0-3.5-1-4-3 2 0 3.3.6 4 1.5.7-.9 2-1.5 4-1.5-.5 2-2 3-4 3zM12 17c-2 0-3.5-1-4-3 2 0 3.3.6 4 1.5.7-.9 2-1.5 4-1.5-.5 2-2 3-4 3z"/>',
  patte: '<circle cx="7" cy="9" r="1.8"/><circle cx="17" cy="9" r="1.8"/><circle cx="10" cy="5.5" r="1.8"/><circle cx="14" cy="5.5" r="1.8"/><path d="M12 11.5c-3 0-5.5 3.5-5.5 6 0 1.6 1.2 2.5 2.6 2.5 1.3 0 1.8-.7 2.9-.7s1.6.7 2.9.7c1.4 0 2.6-.9 2.6-2.5 0-2.5-2.5-6-5.5-6z"/>',
  poisson: '<path d="M3 12c3-4.5 9-6 14-2l4-3v10l-4-3c-5 4-11 2.5-14-2z"/><circle cx="8" cy="11" r=".8"/>',
  vague: '<path d="M2.5 8c1.6 1.3 3.2 1.3 4.8 0s3.2-1.3 4.8 0 3.2 1.3 4.8 0 3.2-1.3 4.6 0M2.5 13c1.6 1.3 3.2 1.3 4.8 0s3.2-1.3 4.8 0 3.2 1.3 4.8 0 3.2-1.3 4.6 0M2.5 18c1.6 1.3 3.2 1.3 4.8 0s3.2-1.3 4.8 0 3.2 1.3 4.8 0 3.2-1.3 4.6 0"/>',
  bateau: '<path d="M3 16.5l2 4h14l2-4zM5.5 16.5V11h13v5.5M9 11V6.5h6V11M12 3.5v3"/>',
  palmier: '<path d="M3 17.5c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0M12 14.5V7M12 7c-1.5-2-3.5-2.5-5.5-1.5M12 7c1.5-2 3.5-2.5 5.5-1.5M12 7c-.5-1.5 0-3 1-4M5 21h14"/>',
  bouclier: '<path d="M12 3.5l7.5 2.8v5.2c0 4.5-3 7.7-7.5 9-4.5-1.3-7.5-4.5-7.5-9V6.3zM9 12l2.2 2.2 4-4.2"/>',
  defense: '<path d="M12 3.5l7.5 2.8v5.2c0 4.5-3 7.7-7.5 9-4.5-1.3-7.5-4.5-7.5-9V6.3z"/><path d="M12 8.5l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/>',
  etoile: '<path d="M12 3l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.4l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z"/>',
  balance: '<path d="M12 4v16M7 20h10M5 7h14M5 7l-2.5 6a2.8 2.8 0 0 0 5 0zM19 7l-2.5 6a2.8 2.8 0 0 0 5 0z"/>',
  prison: '<rect x="4" y="3.5" width="16" height="17" rx="1.5"/><path d="M8.5 3.5v17M12 3.5v17M15.5 3.5v17"/>',
  cadenas: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5v-3a4 4 0 0 1 8 0v3M12 14.5v2"/>',
  loupe: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
  camera: '<path d="M3.5 7.5h11v9h-11zM14.5 10.5l6-3v9l-6-3"/>',
  drone: '<circle cx="5.5" cy="5.5" r="2.5"/><circle cx="18.5" cy="5.5" r="2.5"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/><path d="M7.5 7.5L10 10M16.5 7.5L14 10M7.5 16.5L10 14M16.5 16.5L14 14"/><rect x="10" y="10" width="4" height="4" rx="1"/>',
  fusee: '<path d="M12 2.5c3 2 4.5 5 4.5 9.5l-2 3.5h-5l-2-3.5c0-4.5 1.5-7.5 4.5-9.5zM9.5 15.5l-3 3v2h3M14.5 15.5l3 3v2h-3M12 18.5v3"/><circle cx="12" cy="9.5" r="1.5"/>',
  passeport: '<rect x="5.5" y="3" width="13" height="18" rx="1.5"/><circle cx="12" cy="10.5" r="3"/><path d="M9 10.5h6M12 7.5c-1 1-1 5 0 6M12 7.5c1 1 1 5 0 6M9.5 16.5h5"/>',
  frontiere: '<path d="M4 20.5V8M20 20.5V8M4 10.5h16M4 15h16M2.5 20.5h19M7.5 10.5L4 15M13 10.5L9 15M18.5 10.5l-4 4.5"/>',
  epingle: '<path d="M12 21s-6.5-5.8-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.3 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.3-3.5-8.5s1-6 3.5-8.5z"/>',
  europe: '<circle cx="12" cy="5" r="1"/><circle cx="15.5" cy="5.9" r="1"/><circle cx="18.1" cy="8.5" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="18.1" cy="15.5" r="1"/><circle cx="15.5" cy="18.1" r="1"/><circle cx="12" cy="19" r="1"/><circle cx="8.5" cy="18.1" r="1"/><circle cx="5.9" cy="15.5" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="5.9" cy="8.5" r="1"/><circle cx="8.5" cy="5.9" r="1"/>',
  drapeau: '<path d="M5 21V4M5 4.5c4-2 7 2 14 0v9c-7 2-10-2-14 0"/>',
  urne: '<rect x="3.5" y="10.5" width="17" height="10" rx="1.5"/><path d="M8.5 13.5h7M7.5 10.5l3-7 6.5 3-2 4"/>',
  mairie: '<path d="M3.5 20.5h17M5 20.5v-9h14v9M3.5 11.5L12 6l8.5 5.5M12 6V2.5h3M10 20.5v-4h4v4"/>',
  institution: '<rect x="4" y="11" width="16" height="9" rx="1.5"/><path d="M9 11V4.5h6V11M9.5 15.5h5"/>',
  journal: '<rect x="3.5" y="4.5" width="15" height="15.5" rx="1.5"/><path d="M18.5 8.5h2v10a1.5 1.5 0 0 1-3 0M7 8.5h8M7 12h8M7 15.5h5"/>',
  megaphone: '<path d="M3.5 10v4h3l8 5V5l-8 5zM6.5 14L8 20h2.5l-1-5.5M18 9a4 4 0 0 1 0 6"/>',
  document: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14.5 3.5V8H19M9 12h7M9 15h7M9 18h4"/>',
  ciseaux: '<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8 8l12 9M8 16L20 7"/>',
  interdit: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  egalite: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 10.5h7M8.5 13.5h7"/>',
  culture: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.4 0 2-1 1.5-2.2-.6-1.4.3-2.8 1.8-2.8H17a3.5 3.5 0 0 0 3.5-3.5c0-4.7-3.8-8.5-8.5-8.5z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="14.5" cy="7.5" r="1"/>',
  sport: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5l3.5 2.5-1.3 4.2H9.8L8.5 10zM12 3.5v4M15.5 10l4.3-1.5M14.2 14.2l2.6 3.6M9.8 14.2l-2.6 3.6M8.5 10L4.2 8.5"/>',
  cible: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
};

// Domaine → pictogramme et couleur. La couleur teinte les tuiles et les pictogrammes.
const DOMAINES = {
  pouvoir_achat: ["argent", "#E67700"],  travail: ["mallette", "#1C7ED6"],      retraites: ["sablier", "#7048E8"],
  finances: ["banque", "#0CA678"],       economie: ["usine", "#4263EB"],        energie_climat: ["feuille", "#2F9E44"],
  agriculture: ["pousse", "#66A80F"],    logement: ["maison", "#F76707"],       sante: ["coeur", "#E03131"],
  education: ["diplome", "#1098AD"],     famille: ["famille", "#D6336C"],       securite: ["bouclier", "#495057"],
  immigration: ["passeport", "#0B7285"], institutions: ["urne", "#AE3EC9"],     europe_monde: ["globe", "#364FC7"],
  societe: ["egalite", "#C2255C"],       outre_mer: ["palmier", "#15AABF"],
};
const couleurDomaine = (id) => (DOMAINES[id] || [null, "#5B6577"])[1];
const svgIcone = (nom, classe = "ico") =>
  `<svg class="${classe}" viewBox="0 0 24 24" aria-hidden="true">${ICONES[nom] || ICONES.cible}</svg>`;
const iconeDomaine = (id) => svgIcone((DOMAINES[id] || ["cible"])[0]);
const iconeProposition = (p, themeId) => svgIcone(ICONES[p.icone] ? p.icone : (DOMAINES[themeId] || ["cible"])[0]);

// Les rubriques de la fiche détaillée d'une proposition, dans l'ordre d'affichage.
const RUBRIQUES = [
  ["probleme", "À quoi elle répond", "loupe"],
  ["pourquoi", "Pourquoi le candidat la propose", "megaphone"],
  ["comment", "Comment la mettre en place", "outil"],
  ["cout", "Combien ça coûte", "argent"],
  ["juridique", "Est-ce juridiquement difficile ?", "balance"],
  ["but", "Le but final", "cible"],
];

// Identité d'un candidat : celle de candidats.json pour les sept principaux,
// sinon celle inscrite dans programmes.json (candidats hors classement).
function identite(id) {
  const c = candidat(id), prog = programmeDe(id) || {};
  return c ? { ...c, statut: prog.statut } : { id, nom: prog.nom, parti: prog.parti, couleur: prog.couleur, remarque: prog.remarque, statut: prog.statut };
}

// Portrait : la photo, ou à défaut un grand médaillon aux initiales.
function portraitImg(c, prog, alt = "") {
  return prog.photo
    ? `<img src="${esc(prog.photo.fichier)}" alt="${esc(alt)}" loading="lazy" width="500" height="625">`
    : `<span class="portrait-ini" style="background:${esc(c.couleur)};color:${texteSur(c.couleur)}" aria-hidden="true">${esc(initiales(c.nom))}</span>`;
}

function carteCandidat(id) {
  const c = identite(id), prog = programmeDe(id);
  const n = nbPropositions(prog);
  return `<button type="button" class="portrait${n ? "" : " sans-prog"}" data-id="${esc(id)}" style="--parti:${esc(c.couleur)}">
      ${portraitImg(c, prog)}
      <span class="portrait-texte"><b>${esc(c.nom)}</b><small>${esc(c.parti)}</small>
        ${c.statut ? `<span class="portrait-statut">${esc(c.statut)}</span>` : ""}
        <span class="portrait-lien">${n ? nombreDe(n, "proposition") : "Programme pas encore publié"}</span></span>
    </button>`;
}

function rendreGalerie() {
  const principaux = etat.candidats.map((c) => c.id).filter(programmeDe);
  const autres = Object.keys(etat.programmes.candidats).filter((id) => !candidat(id))
    .sort((a, b) => nbPropositions(programmeDe(b)) - nbPropositions(programmeDe(a))
      || identite(a).nom.split(" ").pop().localeCompare(identite(b).nom.split(" ").pop(), "fr"));
  $("#galerie").innerHTML = principaux.map(carteCandidat).join("");
  $("#galerie-autres").innerHTML = autres.map(carteCandidat).join("");
  $("#titre-autres").hidden = !autres.length;
  $("#comparaison-comptes").innerHTML = comparaisonComptesHtml();
}

// Niveau 2 : une tuile colorée par domaine.
function domainesHtml(prog) {
  return `<p class="sous-titre">Choisissez un domaine</p>
    <div class="domaines">${prog.themes.map((t) => `
      <button type="button" class="domaine" data-theme="${esc(t.id)}" style="--c:${couleurDomaine(t.id)}">
        <span class="tuile-ico">${iconeDomaine(t.id)}</span>
        <span class="domaine-texte"><b>${esc(nomDomaine(t.id))}</b><small>${nombreDe(t.propositions.length, "proposition")}</small></span>
      </button>`).join("")}</div>`;
}

// Niveau 3 : la liste des propositions du domaine, juste le titre et son pictogramme.
function propositionsHtml(bloc) {
  return `<button type="button" class="btn petit" data-retour="domaines">← Tous les domaines</button>
    <h2 class="domaine-titre" style="--c:${couleurDomaine(bloc.id)}"><span class="tuile-ico">${iconeDomaine(bloc.id)}</span>${esc(nomDomaine(bloc.id))}
      <small>${nombreDe(bloc.propositions.length, "proposition")}</small></h2>
    <p class="consigne">Touchez une proposition pour la comprendre en détail.</p>
    <div class="props" style="--c:${couleurDomaine(bloc.id)}">${bloc.propositions.map((p, i) => `
      <button type="button" class="prop" data-prop="${i}">
        <span class="tuile-ico">${iconeProposition(p, bloc.id)}</span>
        <span class="prop-titre">${esc(p.titre)}</span><span class="prop-fleche" aria-hidden="true">›</span>
      </button>`).join("")}</div>`;
}

// Niveau 4 : la fiche détaillée d'une proposition.
function detailHtml(bloc, i) {
  const p = bloc.propositions[i];
  const n = bloc.propositions.length;
  const rubriques = RUBRIQUES.filter(([cle]) => p[cle]);
  const nav = (j, sens) => (j >= 0 && j < n)
    ? `<button type="button" class="btn petit" data-prop="${j}">${sens === "prec" ? "← Précédente" : "Suivante →"}</button>` : "<span></span>";
  return `<button type="button" class="btn petit" data-retour="propositions">← ${esc(nomDomaine(bloc.id))}</button>
    <article class="detail" style="--c:${couleurDomaine(bloc.id)}">
      <header class="detail-tete">
        <span class="tuile-ico grande">${iconeProposition(p, bloc.id)}</span>
        <div><p class="detail-domaine">${esc(nomDomaine(bloc.id))} · ${i + 1} sur ${n}</p>
          <h2>${esc(p.titre)}</h2></div>
      </header>
      <p class="detail-resume">${esc(p.explication)}</p>
      ${rubriques.map(([cle, libelle, ico]) => `
        <section class="rubrique r-${cle}">
          <h3><span class="rubrique-ico">${svgIcone(ico)}</span>${libelle}</h3>
          <p>${esc(p[cle])}</p>
        </section>`).join("")}
      ${rubriques.length ? `<p class="detail-avert">Coût et obstacles juridiques : analyse indicative établie à partir des documents du candidat et des règles en vigueur, pas un chiffrage officiel.</p>` : ""}
    </article>
    <div class="detail-nav">${nav(i - 1, "prec")}${nav(i + 1, "suiv")}</div>`;
}

function sourcesHtml(prog) {
  const ph = prog.photo;
  const credit = ph
    ? ` Photo : <a href="${esc(ph.source)}" target="_blank" rel="noopener noreferrer">${esc(ph.auteur)}, ${esc(ph.licence)}, via Wikimedia Commons</a>.`
    : " Pas de photo sous licence libre disponible.";
  return `<div class="liens-off">
    ${prog.sources.length ? `<p class="sous-titre">À la source</p>
    <ul>${prog.sources.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
      <span class="lien-titre">${esc(l.titre)}</span><span class="lien-fleche" aria-hidden="true">↗</span></a></li>`).join("")}</ul>` : ""}
    <p class="lien-note">Informations relevées le ${fmtDate(etat.programmes.date_collecte)}.${credit}</p>
  </div>`;
}

function afficherGalerie(memoriser = true) {
  etat.candidatFiche = null;
  etat.themeProgramme = null;
  etat.propositionProgramme = null;
  $("#vue-galerie").hidden = false;
  $("#vue-programme").hidden = true;
  if (memoriser) ecrireAdresse("programmes", null);
}

// Sans domaine : les tuiles des domaines. Avec un domaine : ses propositions.
// Avec un domaine et un numéro : la fiche détaillée de la proposition.
function afficherProgramme(id, themeId = null, propIndex = null, memoriser = true) {
  const prog = programmeDe(id);
  if (!prog) return afficherGalerie(memoriser);
  const c = identite(id);
  const bloc = prog.themes.find((t) => t.id === themeId) || null;
  const i = bloc && Number.isInteger(propIndex) && propIndex >= 0 && propIndex < bloc.propositions.length ? propIndex : null;
  etat.candidatFiche = c.id;
  etat.themeProgramme = bloc ? bloc.id : null;
  etat.propositionProgramme = i;

  const corps = !prog.themes.length
    ? `<div class="sans-programme"><p><strong>Pas encore de programme publié.</strong></p><p>Nous ajouterons ses propositions dès qu'elles seront rendues publiques.</p></div>`
    : !bloc ? domainesHtml(prog) : i === null ? propositionsHtml(bloc) : detailHtml(bloc, i);
  $("#programme").innerHTML = `
    <div class="prog-tete" style="--parti:${esc(c.couleur)}">
      ${portraitImg(c, prog, "Portrait de " + c.nom)}
      <div>
        <p class="fiche-nom">${esc(c.nom)}</p>
        <p class="fiche-parti">${esc(c.parti)}${c.statut ? ` · ${esc(c.statut)}` : ""}</p>
        <p class="prog-compte">${prog.themes.length ? `${nombreDe(nbPropositions(prog), "proposition")} dans ${nombreDe(prog.themes.length, "domaine")}` : "Programme pas encore publié"}</p>
      </div>
      ${c.remarque && !bloc ? `<p class="fiche-remarque">${esc(c.remarque)}</p>` : ""}
    </div>
    <div class="fiche-corps">
      ${!bloc ? comptesHtml(c.id) : ""}
      ${corps}
      ${!bloc && prog.note ? `<p class="prog-note">${esc(prog.note)}</p>` : ""}
      ${i === null ? sourcesHtml(prog) : ""}
    </div>`;
  if (i !== null) appliquerGlossaire($("#programme .detail"));

  $("#vue-galerie").hidden = true;
  $("#vue-programme").hidden = false;
  if (memoriser) {
    const params = new URLSearchParams({ c: c.id });
    if (bloc) params.set("t", bloc.id);
    if (i !== null) params.set("p", String(i + 1));
    ecrireAdresse("programmes", params);
  }
  window.scrollTo({ top: 0 });
}

function brancherProgrammes() {
  rendreGalerie();
  $$("#galerie, #galerie-autres, #comparaison-comptes").forEach((g) => g.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) afficherProgramme(b.dataset.id);
  }));
  $("#retour-galerie").addEventListener("click", () => afficherGalerie());
  $("#programme").addEventListener("click", (e) => {
    const tuile = e.target.closest(".domaine");
    if (tuile) return afficherProgramme(etat.candidatFiche, tuile.dataset.theme);
    const prop = e.target.closest("[data-prop]");
    if (prop) return afficherProgramme(etat.candidatFiche, etat.themeProgramme, Number(prop.dataset.prop));
    const retour = e.target.closest("[data-retour]");
    if (retour) afficherProgramme(etat.candidatFiche, retour.dataset.retour === "propositions" ? etat.themeProgramme : null);
  });
}

// #programmes : galerie. ?c=rn : domaines. ?c=rn&t=retraites : propositions. &p=2 : fiche de la 2e proposition.
function appliquerParamsProgrammes(params) {
  if (!etat.candidats.length || !etat.programmes) return;
  const id = params && params.get("c");
  if (!id || !programmeDe(id)) return afficherGalerie(false);
  const p = params.get("p");
  afficherProgramme(id, params.get("t"), p ? Number(p) - 1 : null, false);
}

/* ---------------------------------------------------------- 6 bis. histoire */

// Les six rubriques du parcours d'un candidat (parcours.json), dans l'ordre de lecture.
const RUBRIQUES_HISTOIRE = [
  ["parti", "Son parti", "drapeau", "#3157D5"],
  ["origines", "D'où il vient", "maison", "#B7791F"],
  ["formation", "Ses études", "diplome", "#7048E8"],
  ["emplois", "Ses métiers", "mallette", "#0CA678"],
  ["politique", "Son parcours politique", "megaphone", "#E8590C"],
  ["actualite", "L'actualité", "journal", "#C2255C"],
];
const parcoursDe = (id) => (etat.parcours && etat.parcours.candidats[id]) || null;
const rubriqueHistoire = (cle) => RUBRIQUES_HISTOIRE.find((r) => r[0] === cle);

// Liens vers les sources officielles : programme et PDF d'abord, puis sites.
const LIBELLE_LIEN = { programme: "Programme", pdf: "PDF", campagne: "Campagne", parti: "Parti" };
function liensHtml(c) {
  const liens = c.liens || [];
  if (!liens.length) return "";
  const ordre = ["programme", "pdf", "campagne", "parti"];
  const tries = [...liens].sort((a, b) => ordre.indexOf(a.type) - ordre.indexOf(b.type));
  return `<div class="liens-off">
    <p class="sous-titre">Sites officiels</p>
    <ul>${tries.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
      <span class="lien-type t-${esc(l.type)}">${LIBELLE_LIEN[l.type] || ""}</span><span class="lien-titre">${esc(l.titre)}</span><span class="lien-fleche" aria-hidden="true">↗</span></a></li>`).join("")}</ul>
  </div>`;
}

// Petit résumé sous chaque tuile, pour donner envie d'ouvrir la rubrique.
function resumeRubrique(cle, p) {
  if (cle === "parti") return p.parti ? p.parti.nom : "Sans parti";
  if (cle === "origines") return p.origines.milieu;
  if (cle === "actualite") return p.actualite.length ? `${nombreDe(p.actualite.length, "fait")} récent${p.actualite.length > 1 ? "s" : ""}` : "Rien de marquant";
  const n = (p[cle] || []).length;
  return n ? nombreDe(n, "étape") : "Peu documenté";
}

const reperesHtml = (liste) => `<ol class="reperes">${liste.map(([date, texte]) => `<li><b>${esc(date)}</b>${esc(texte)}</li>`).join("")}</ol>`;
const dateActu = (a) => a.date_libelle || fmtDate(a.date);

function contenuRubrique(cle, p) {
  if (cle === "parti") {
    if (!p.parti) return `<p class="detail-resume">Ce candidat ne se présente au nom d'aucun parti.</p>`;
    return `<p class="detail-resume"><strong>${esc(p.parti.nom)}</strong></p>
      <p class="position">${esc(p.parti.positionnement)}</p>
      <h3 class="h-reperes">Les grandes dates</h3>${reperesHtml(p.parti.histoire)}`;
  }
  if (cle === "origines") {
    const o = p.origines;
    return `<p class="detail-resume">${esc(o.naissance)}</p>
      <div class="milieu"><span>Milieu social</span><b>${esc(o.milieu)}</b><p>${esc(o.milieu_detail)}</p></div>
      <h3 class="h-reperes">Sa famille</h3><p class="texte-histoire">${esc(o.famille)}</p>`;
  }
  if (cle === "actualite") {
    if (!p.actualite.length) return `<p class="detail-resume">Pas d'actualité marquante relevée récemment.</p>`;
    const actus = [...p.actualite].sort((a, b) => b.date.localeCompare(a.date));
    return `<ul class="actus">${actus.map((a) => `
      <li><time datetime="${esc(a.date)}">${esc(dateActu(a))}</time>
        <p>${esc(a.texte)}</p>
        <a href="${esc(a.source.url)}" target="_blank" rel="noopener noreferrer">${esc(a.source.titre)} ↗</a></li>`).join("")}</ul>
      <p class="detail-avert">Actualité relevée le ${fmtDate(etat.parcours.date_collecte)}. Une enquête ou une mise en cause ne préjuge pas de la culpabilité.</p>`;
  }
  const liste = p[cle] || [];
  const corps = liste.length ? reperesHtml(liste)
    : `<p class="detail-resume">Pas d'information vérifiée publiée à ce jour.</p>`;
  return `${corps}${cle === "politique" && p.presidentielles ? `<p class="presidentielles">${esc(p.presidentielles)}</p>` : ""}`;
}

function carteHistoire(id) {
  const c = identite(id), prog = programmeDe(id) || {};
  return `<button type="button" class="portrait" data-id="${esc(id)}" style="--parti:${esc(c.couleur)}">
      ${portraitImg(c, prog)}
      <span class="portrait-texte"><b>${esc(c.nom)}</b><small>${esc(c.parti)}</small>
        <span class="portrait-lien">${parcoursDe(id) ? "Voir son parcours" : "Parcours à venir"}</span></span>
    </button>`;
}

function rendreGalerieHistoire() {
  const principaux = etat.candidats.map((c) => c.id);
  // Les autres candidatures : dans le même ordre que l'onglet Programmes
  const autres = Object.keys(etat.programmes.candidats).filter((id) => !candidat(id))
    .sort((a, b) => nbPropositions(programmeDe(b)) - nbPropositions(programmeDe(a))
      || identite(a).nom.split(" ").pop().localeCompare(identite(b).nom.split(" ").pop(), "fr"));
  $("#galerie-histoire").innerHTML = principaux.map(carteHistoire).join("");
  $("#galerie-histoire-autres").innerHTML = autres.map(carteHistoire).join("");
  $("#titre-histoire-autres").hidden = !autres.length;
}

function afficherGalerieHistoire(memoriser = true) {
  etat.candidatHistoire = null;
  etat.rubriqueHistoire = null;
  $("#vue-histoire-galerie").hidden = false;
  $("#vue-histoire").hidden = true;
  if (memoriser) ecrireAdresse("histoire", null);
}

// Sans rubrique : les six tuiles. Avec une rubrique : son contenu, et de quoi passer à la suivante.
function afficherHistoire(id, cle = null, memoriser = true) {
  const p = parcoursDe(id);
  if (!p && !candidat(id)) return afficherGalerieHistoire(memoriser);
  const c = identite(id), prog = programmeDe(id) || {};
  const r = p && rubriqueHistoire(cle) ? cle : null;
  etat.candidatHistoire = id;
  etat.rubriqueHistoire = r;

  let corps;
  if (!p) {
    corps = `<div class="sans-programme"><p><strong>Parcours en cours de rédaction.</strong></p><p>Le parti et le parcours de ce candidat seront ajoutés prochainement.</p></div>`;
  } else if (!r) {
    corps = `<p class="sous-titre">Choisissez une rubrique</p>
      <div class="domaines">${RUBRIQUES_HISTOIRE.map(([k, libelle, ico, couleur]) => `
        <button type="button" class="domaine" data-rub="${k}" style="--c:${couleur}">
          <span class="tuile-ico">${svgIcone(ico)}</span>
          <span class="domaine-texte"><b>${libelle}</b><small>${esc(resumeRubrique(k, p))}</small></span>
        </button>`).join("")}</div>
      <p class="voir-prog"><button type="button" class="btn petit" data-voir-programme="${esc(id)}">Voir son programme</button></p>`;
  } else {
    const i = RUBRIQUES_HISTOIRE.findIndex((x) => x[0] === r);
    const [, libelle, ico, couleur] = RUBRIQUES_HISTOIRE[i];
    const nav = (j, sens) => RUBRIQUES_HISTOIRE[j]
      ? `<button type="button" class="btn petit" data-rub="${RUBRIQUES_HISTOIRE[j][0]}">${sens === "prec" ? `← ${RUBRIQUES_HISTOIRE[j][1]}` : `${RUBRIQUES_HISTOIRE[j][1]} →`}</button>` : "<span></span>";
    corps = `<button type="button" class="btn petit" data-rub="">← Tout le parcours</button>
      <article class="detail detail-histoire" style="--c:${couleur}">
        <header class="detail-tete">
          <span class="tuile-ico grande">${svgIcone(ico)}</span>
          <div><p class="detail-domaine">${esc(c.nom)} · ${i + 1} sur ${RUBRIQUES_HISTOIRE.length}</p><h2>${libelle}</h2></div>
        </header>
        ${contenuRubrique(r, p)}
      </article>
      <div class="detail-nav">${nav(i - 1, "prec")}${nav(i + 1, "suiv")}</div>`;
  }

  const sources = p && !r ? `<div class="liens-off">
      <p class="sous-titre">Sources</p>
      <ul>${p.sources.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
        <span class="lien-titre">${esc(l.titre)}</span><span class="lien-fleche" aria-hidden="true">↗</span></a></li>`).join("")}</ul>
      ${prog.photo ? `<p class="lien-note">Photo : <a href="${esc(prog.photo.source)}" target="_blank" rel="noopener noreferrer">${esc(prog.photo.auteur)}, ${esc(prog.photo.licence)}, via Wikimedia Commons</a>.</p>` : ""}
    </div>${liensHtml(c)}` : "";

  $("#histoire").innerHTML = `
    <div class="prog-tete" style="--parti:${esc(c.couleur)}">
      ${portraitImg(c, prog, "Portrait de " + c.nom)}
      <div>
        <p class="fiche-nom">${esc(c.nom)}</p>
        <p class="fiche-parti">${esc(c.parti)}</p>
        ${p ? `<p class="prog-compte">${esc(p.origines.naissance)}</p>` : ""}
      </div>
    </div>
    <div class="fiche-corps">${corps}${sources}</div>`;
  if (r) appliquerGlossaire($("#histoire .detail"));

  $("#vue-histoire-galerie").hidden = true;
  $("#vue-histoire").hidden = false;
  if (memoriser) {
    const params = new URLSearchParams({ c: id });
    if (r) params.set("r", r);
    ecrireAdresse("histoire", params);
  }
  window.scrollTo({ top: 0 });
}

function brancherHistoire() {
  rendreGalerieHistoire();
  $$("#galerie-histoire, #galerie-histoire-autres").forEach((g) => g.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) afficherHistoire(b.dataset.id);
  }));
  $("#retour-galerie-histoire").addEventListener("click", () => afficherGalerieHistoire());
  $("#histoire").addEventListener("click", (e) => {
    const prog = e.target.closest("[data-voir-programme]");
    if (prog) return ouvrir("programmes", { params: new URLSearchParams({ c: prog.dataset.voirProgramme }) });
    const rub = e.target.closest("[data-rub]");
    if (rub) afficherHistoire(etat.candidatHistoire, rub.dataset.rub || null);
  });
}

// #histoire : galerie. ?c=rn : les six rubriques. &r=formation : une rubrique.
function appliquerParamsHistoire(params) {
  if (!etat.candidats.length) return;
  const id = params && params.get("c");
  if (!id || (!parcoursDe(id) && !candidat(id))) return afficherGalerieHistoire(false);
  afficherHistoire(id, params.get("r"), false);
}

/* ---------------------------------------------------------- 7. classement */

const poidsParDefaut = () => Object.fromEntries(etat.themes.map((t) => [t.id, t.poids_defaut]));
const poidsExclusif = (themeId) => Object.fromEntries(etat.themes.map((t) => [t.id, t.id === themeId ? 50 : 0]));

function rendreCurseurs() {
  $("#sliders").innerHTML = etat.themes.map((t) => `
    <div class="ctl">
      <label for="w-${t.id}">${esc(t.nom)}<span id="wl-${t.id}"></span></label>
      <input type="range" id="w-${t.id}" data-theme="${t.id}" min="0" max="50" step="1">
    </div>`).join("");

  $("#sliders").addEventListener("input", (e) => {
    const id = e.target.dataset.theme;
    if (!id) return;
    etat.poids[id] = Number(e.target.value);
    majEtiquettes();
    recalculerClassement();
  });
  $("#alpha").addEventListener("input", (e) => {
    etat.alpha = Number(e.target.value) / 100;
    majEtiquettes();
    recalculerClassement();
  });
  $("#btn-defaut").addEventListener("click", () => appliquerPoids(poidsParDefaut()));
  $("#btn-pa").addEventListener("click", () => appliquerPoids(poidsExclusif("pouvoir_achat")));
  $("#btn-fp").addEventListener("click", () => appliquerPoids(poidsExclusif("finances_publiques")));
}

function appliquerPoids(poids) {
  etat.poids = { ...poids };
  etat.themes.forEach((t) => { $("#w-" + t.id).value = etat.poids[t.id]; });
  majEtiquettes();
  recalculerClassement();
}

function majEtiquettes() {
  const total = Object.values(etat.poids).reduce((a, b) => a + b, 0);
  etat.themes.forEach((t) => {
    $("#wl-" + t.id).textContent = total > 0 ? `${Math.round((etat.poids[t.id] / total) * 100)} %` : "0 %";
  });
  const a = Math.round(etat.alpha * 100);
  $("#alpha-label").textContent = `intérêt ${a} % · faisabilité ${100 - a} %`;
}

const recalculerClassement = debounce(async () => {
  const total = Object.values(etat.poids).reduce((a, b) => a + b, 0);
  if (total <= 0) {
    $("#rank").innerHTML = `<p class="vide">Donnez un poids à au moins un sujet pour obtenir un classement.</p>`;
    return;
  }
  const numero = ++etat.requeteClassement;   // ignore les réponses arrivées dans le désordre
  try {
    const r = await api("/api/classement", {
      method: "POST",
      body: JSON.stringify({ poids: etat.poids, alpha: etat.alpha }),
    });
    if (numero === etat.requeteClassement) rendreClassement(r.classement);
  } catch (e) {
    $("#rank").innerHTML = erreurHtml(e.message);
  }
}, 120);

function rendreClassement(liste) {
  const boite = $("#rank");
  if ($$(".rang", boite).length !== liste.length) {
    boite.innerHTML = liste.map((l) => `
      <div class="rang" data-id="${esc(l.id)}">
        <span class="pos"></span>${pastille(l)}<span class="qui"></span><span class="sc"></span>
        <div class="piste"><i style="width:0;background:${esc(l.couleur)}"></i></div>
      </div>`).join("");
  }
  liste.forEach((l, i) => {
    const ligne = $(`.rang[data-id="${l.id}"]`, boite);
    $(".pos", ligne).textContent = i + 1;
    $(".qui", ligne).innerHTML = `${esc(l.nom)}<small>${esc(l.parti)}</small>`;
    $(".sc", ligne).textContent = nf(l.note);
    boite.appendChild(ligne);   // réordonne sans recréer : les barres s'animent
    requestAnimationFrame(() => { $(".piste i", ligne).style.width = `${(l.note / 20) * 100}%`; });
  });
}

/* ---------------------------------------------------------- 8. profil */

// Correspondance entre les champs du profil et les clés courtes du lien de partage.
const CLES_PARTAGE = {
  age: "age", statut: "statut", csp: "csp", revenu_net: "revenu", debut_carriere: "debut",
  km_an: "km", chauffage: "chauffage", logement: "logement", enfants: "enfants",
  patrimoine: "patrimoine", zone: "zone", taille_entreprise: "taille", etudes: "etudes",
};
// Statuts qui demandent une précision, et le champ correspondant.
const PRECISIONS = { taille_entreprise: ["chef_entreprise"], etudes: ["etudiant", "alternant"] };

async function initialiserProfil(params) {
  if (!etat.options) {
    try {
      const [options, types] = await Promise.all([api("/api/profil/options"), api("/api/profils-types")]);
      etat.options = options;
      etat.profilsTypes = types;
      construireFormulaire(options, types);
    } catch (e) {
      etat.options = null;   // permet de réessayer au prochain passage
      $("#profil-resultat").hidden = false;
      $("#profil-resultat").innerHTML = erreurHtml(e.message);
      return;
    }
  }
  if (params && params.has("age")) {
    remplirDepuisLien(params);
    calculerProfil();
  }
}

function construireFormulaire(options, types) {
  // Le formulaire est construit depuis le serveur : ajouter une valeur dans
  // modeles.py suffit à la faire apparaître ici.
  for (const [champ, valeurs] of Object.entries(options.options)) {
    const select = $("#f-" + champ);
    if (!select) continue;
    select.innerHTML = Object.entries(valeurs)
      .map(([v, libelle]) => `<option value="${esc(v)}">${esc(libelle)}</option>`).join("");
  }
  etat.avis = etat.avis || {};
  rendreAvis();
  $("#avis-sources").innerHTML = `Sujets choisis d'après : ${options.sources_sujets.map((s) =>
    `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.titre)}</a>`).join(" ; ")}.`;
  majPrecisions();
  $("#beta").value = Math.round(options.beta_defaut * 100);
  majBeta();

  $("#presets").innerHTML = types.map((p) => `
    <button type="button" aria-pressed="false" data-id="${esc(p.id)}"><b>${esc(p.nom)}</b><small>${esc(p.description)}</small></button>`).join("");

  $("#presets").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) choisirProfilType(b.dataset.id);
  });
  $("#form-profil").addEventListener("input", (e) => {
    if (e.target.id !== "beta") $$("#presets button").forEach((b) => b.setAttribute("aria-pressed", "false"));
  });
  $("#form-profil").addEventListener("submit", (e) => { e.preventDefault(); suivant(); });
  $("#f-statut").addEventListener("change", majPrecisions);
  $("#f-avis").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-sujet]");
    if (!b) return;
    const sid = b.dataset.sujet;
    const a = etat.avis[sid] || { position: null, importance: "moyen" };
    if (b.dataset.pos !== undefined) a.position = b.dataset.pos || null;
    if (b.dataset.imp) a.importance = b.dataset.imp;
    etat.avis[sid] = a;
    $$("#presets button").forEach((x) => x.setAttribute("aria-pressed", "false"));
    rendreAvis();
  });
  $("#beta").addEventListener("input", majBeta);
  $("#btn-suivant").addEventListener("click", suivant);
  $("#btn-precedent").addEventListener("click", () => afficherEtape(etat.etape - 1));
  afficherEtape(0);
}

function afficherEtape(i) {
  etat.etape = Math.max(0, Math.min(ETAPES - 1, i));
  $$(".etape").forEach((f) => { f.hidden = Number(f.dataset.etape) !== etat.etape; });
  $$("#etapes li").forEach((li, j) => {
    li.className = j < etat.etape ? "faite" : j === etat.etape ? "actuelle" : "";
    if (j === etat.etape) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
  });
  $("#btn-precedent").hidden = etat.etape === 0;
  $("#btn-suivant").textContent = etat.etape === ETAPES - 1 ? "Voir mes matchs ♥" : "Suivant";
  $("#form-err").hidden = true;
}

function erreurEtape() {
  const nombre = (n) => { const v = $("#f-" + n).value.trim(); return v === "" ? null : Number(v); };
  if (etat.etape === 0) {
    const age = nombre("age");
    if (age === null || age < 16 || age > 110) return "Indiquez votre âge, entre 16 et 110 ans.";
  }
  if (etat.etape === 1) {
    const r = nombre("revenu_net");
    if (r === null || r < 0) return "Indiquez votre revenu net mensuel, en euros. Mettez 0 si vous n'en avez pas.";
  }
  return null;
}

function suivant() {
  const err = erreurEtape();
  if (err) {
    $("#form-err").textContent = err;
    $("#form-err").hidden = false;
    return;
  }
  if (etat.etape < ETAPES - 1) {
    afficherEtape(etat.etape + 1);
    $(`.etape[data-etape="${etat.etape}"] input, .etape[data-etape="${etat.etape}"] select`)?.focus();
  } else {
    calculerProfil();
  }
}

// Taille d'entreprise et études : visibles seulement pour les statuts concernés.
function majPrecisions() {
  const statut = $("#f-statut").value;
  $("#champ-taille").hidden = !PRECISIONS.taille_entreprise.includes(statut);
  $("#champ-etudes").hidden = !PRECISIONS.etudes.includes(statut);
}

// Une carte par sujet : les avis possibles, « Pas d'avis », puis l'importance.
function rendreAvis() {
  const o = etat.options;
  if (!o) return;
  const nb = Object.values(etat.avis).filter((a) => a.position).length;
  $("#f-avis").innerHTML = `<p class="avis-compte">${nb ? `${nb} avis donné${nb > 1 ? "s" : ""} sur ${o.sujets.length}` : "Aucun avis donné pour l'instant : sans avis, la partie « pays » utilise la note générale du classement."}</p>`
    + o.sujets.map((s) => {
      const a = etat.avis[s.id] || { position: null, importance: "moyen" };
      return `<fieldset class="avis${a.position ? " repondu" : ""}">
        <legend><span class="tuile-ico">${svgIcone(s.icone)}</span><span><b>${esc(s.nom)}</b><small>${esc(s.rang)}</small></span></legend>
        <p class="avis-q">${esc(s.question)}</p>
        <div class="avis-choix" role="group" aria-label="${esc(s.question)}">
          ${s.options.map((op) => `<button type="button" data-sujet="${esc(s.id)}" data-pos="${esc(op.id)}" aria-pressed="${a.position === op.id}">${esc(op.libelle)}</button>`).join("")}
          <button type="button" class="sans-avis" data-sujet="${esc(s.id)}" data-pos="" aria-pressed="${!a.position}">Pas d'avis</button>
        </div>
        ${a.position ? `<div class="avis-imp" role="group" aria-label="Importance de ce sujet pour vous"><span>Ça compte pour moi :</span>
          ${Object.entries(o.importances).map(([k, v]) => `<button type="button" data-sujet="${esc(s.id)}" data-imp="${k}" aria-pressed="${a.importance === k}">${esc(v.libelle)}</button>`).join("")}</div>` : ""}
      </fieldset>`;
    }).join("");
}

function majBeta() {
  const b = Number($("#beta").value);
  $("#beta-label").textContent = `personnel ${b} % · vos idées ${100 - b} %`;
}

function remplirFormulaire(profil, avis = null) {
  const form = $("#form-profil");
  for (const [champ, valeur] of Object.entries(profil)) {
    const el = form.elements.namedItem(champ);
    if (el && !(el instanceof RadioNodeList) && valeur !== null && valeur !== undefined) el.value = valeur;
  }
  majPrecisions();
  if (avis) etat.avis = avis;   // un profil type garde les avis déjà donnés
  rendreAvis();
}

function choisirProfilType(id) {
  const type = etat.profilsTypes.find((p) => p.id === id);
  if (!type) return;
  const { priorites, ...profil } = type.profil;
  remplirFormulaire(profil);
  $$("#presets button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === id));
  calculerProfil();
}

function remplirDepuisLien(params) {
  const profil = {};
  for (const [champ, cle] of Object.entries(CLES_PARTAGE)) {
    if (params.has(cle)) profil[champ] = params.get(cle);
  }
  const avis = {};
  (params.get("avis") || "").split(",").filter(Boolean).forEach((x) => {
    const [sid, position, importance] = x.split(":");
    if (sid && position) avis[sid] = { position, importance: importance || "moyen" };
  });
  remplirFormulaire(profil, avis);
  if (params.has("beta")) { $("#beta").value = params.get("beta"); majBeta(); }
}

function lireFormulaire() {
  const form = $("#form-profil");
  const val = (n) => form.elements.namedItem(n).value;
  const nombre = (n) => { const v = String(val(n)).trim(); return v === "" ? null : Number(v); };
  return {
    age: nombre("age"),
    statut: val("statut"),
    csp: val("csp"),
    revenu_net: nombre("revenu_net"),
    debut_carriere: nombre("debut_carriere"),
    km_an: nombre("km_an") ?? 0,
    chauffage: val("chauffage"),
    logement: val("logement"),
    enfants: nombre("enfants") ?? 0,
    patrimoine: val("patrimoine"),
    zone: val("zone"),
    taille_entreprise: $("#champ-taille").hidden ? null : val("taille_entreprise"),
    etudes: $("#champ-etudes").hidden ? null : val("etudes"),
    avis: Object.fromEntries(Object.entries(etat.avis || {}).filter(([, a]) => a.position)),
  };
}

function paramsPartage(profil, beta) {
  const p = new URLSearchParams();
  for (const [champ, cle] of Object.entries(CLES_PARTAGE)) {
    if (profil[champ] !== null && profil[champ] !== undefined && profil[champ] !== "") p.set(cle, profil[champ]);
  }
  const avis = Object.entries(profil.avis || {}).map(([sid, a]) => `${sid}:${a.position}:${a.importance}`);
  if (avis.length) p.set("avis", avis.join(","));
  p.set("beta", beta);
  return p;
}

async function calculerProfil() {
  const profil = lireFormulaire();
  if (profil.age === null || profil.revenu_net === null) {
    afficherEtape(profil.age === null ? 0 : 1);
    suivant();   // affiche le message d'erreur de l'étape
    return;
  }
  etat.dernierProfil = profil;
  await envoyerProfil(profil);
}

async function envoyerProfil(profil) {
  const zone = $("#profil-resultat");
  const beta = Number($("#beta").value);
  try {
    const r = await api("/api/profil", { method: "POST", body: JSON.stringify({ profil, beta: beta / 100 }) });
    const params = paramsPartage(profil, beta);
    zone.innerHTML = rendreResultatProfil(r, params);
    zone.hidden = false;
    $("#assistant").hidden = true;
    brancherResultat(params);
    brancherDeck(r);
    ecrireAdresse("profil", params);
    // On amène la pile de profils en haut de l'écran : cartes et boutons ♥ / ✕ visibles d'un coup.
    const pile = $("#titre-matchs");
    window.scrollTo({ top: pile ? pile.getBoundingClientRect().top + window.scrollY - 12 : 0 });
  } catch (e) {
    $("#form-err").textContent = e.message;
    $("#form-err").hidden = false;
  }
}

function brancherResultat(params) {
  $("#btn-modifier").addEventListener("click", () => {
    $("#profil-resultat").hidden = true;
    $("#assistant").hidden = false;
    afficherEtape(0);
    ecrireAdresse("profil", null);
  });
  $("#beta-res").addEventListener("input", (e) => {
    $("#beta").value = e.target.value;
    majBeta();
    $("#beta-res-label").textContent = $("#beta-label").textContent;
    recalculerProfilDiffere();
  });
  $("#btn-partager").addEventListener("click", async () => {
    const lien = `${location.origin}${location.pathname}#profil?${params.toString()}`;
    const bouton = $("#btn-partager");
    try {
      await navigator.clipboard.writeText(lien);
      bouton.textContent = "Lien copié";
      setTimeout(() => { bouton.textContent = "Copier le lien de ce résultat"; }, 2200);
    } catch {
      // Presse-papiers indisponible (navigateur ancien, page non sécurisée) : on affiche le lien.
      const boite = $("#lien-partage");
      boite.hidden = false;
      const champ = $("input", boite);
      champ.value = lien;
      champ.select();
    }
  });
}

const recalculerProfilDiffere = debounce(() => etat.dernierProfil && envoyerProfil(etat.dernierProfil), 180);

function rendreResultatProfil(r, params) {
  const [p1, p2] = r.resultats;
  const serre = r.ecart_premier_second !== null && r.ecart_premier_second < SEUIL_ECART_SIGNIFICATIF;
  const pc = r.profil_calcule;
  const beta = Number(params.get("beta"));

  const idees = r.mode_pays === "idees";
  const libPays = idees ? "vos idées" : "pays";
  const moteurs = p1.detail.filter((l) => l.attendu > 0).slice(0, 2).map((l) => l.mesure.toLowerCase());
  const pourquoi = moteurs.length
    ? `<p>Ce qui pèse le plus en sa faveur dans votre cas : ${esc(moteurs.join(", et "))}.</p>`
    : `<p>Aucune mesure de ce programme ne vous touche directement : il arrive en tête grâce à ${idees ? "sa proximité avec vos idées" : "la note générale du classement"}.</p>`;
  const plusProche = idees ? [...r.resultats].sort((a, b) => b.note_idees - a.note_idees)[0] : null;
  const proximite = plusProche
    ? `<p class="proche">Le plus proche de vos ${r.nb_avis} avis : <strong>${esc(plusProche.nom)}</strong>, ${Math.round(plusProche.note_idees * 5)} % d'accord.</p>`
    : `<p class="legende">Vous n'avez donné aucun avis : la partie « pays » reprend la note générale du classement.</p>`;

  const verdict = serre
    ? `<p class="gros">Pas de vainqueur net</p>
       <p>${esc(p1.nom)} (${nf(p1.note_finale, 2)}) et ${esc(p2.nom)} (${nf(p2.note_finale, 2)}) ne sont séparés que de ${nf(r.ecart_premier_second, 2)} point : trop peu pour les départager. Le détail des mesures ci-dessous est bien plus parlant que le classement lui-même.</p>`
    : `<p class="gros">${esc(p1.nom)} arrive en tête</p>
       <p>${nf(p1.note_finale, 1)} sur 20, devant ${esc(p2.nom)} (${nf(p2.note_finale, 1)}).</p>${pourquoi}`;

  const lignes = r.resultats.map((c, i) => {
    const accords = c.accords && c.accords.length ? `
        <div class="accords">
          <p class="accords-titre">Vos avis et les siens <span>${Math.round(c.note_idees * 5)} % d'accord</span></p>
          ${c.accords.map((a) => `
            <div class="accord">
              <span class="ac-sujet">${esc(a.sujet)}</span>
              <span class="ac-barre" aria-hidden="true"><i style="width:${a.accord}%"></i></span>
              <span class="ac-pct">${a.accord} %</span>
              <span class="ac-detail">Vous : ${esc(a.vous)}<br>${esc(c.nom)} : ${esc(a.candidat)}. <em>${esc(a.pourquoi)}</em></span>
            </div>`).join("")}
        </div>` : "";
    const detail = c.detail.length
      ? c.detail.map((l) => `
          <div class="levier ${l.attendu > 0 ? "plus" : "moins"}">
            <b>${esc(l.mesure)}</b>
            <span class="calc">${signe(l.points, 0)} point${Math.abs(l.points) > 1 ? "s" : ""} × ${Math.round(l.probabilite * 100)} % de chances d'être appliquée = ${signe(l.attendu, 2)}</span>
            <span class="raison">${esc(l.raisons.join(" "))}</span>
            ${l.chiffrage ? `<span class="euros">${esc(l.chiffrage.libelle)}</span>` : ""}
            ${l.note ? `<span class="nt">${esc(l.note)}</span>` : ""}
          </div>`).join("")
      : `<p class="vide">Aucune mesure de ce programme ne touche directement votre situation.</p>`;
    return `
      <details class="res"${i === 0 ? " open" : ""}>
        <summary>
          <span class="pos">${i + 1}</span>${pastille(candidat(c.id) || c, "petit")}
          <span class="qui">${esc(c.nom)}</span>
          <span class="sc">${nf(c.note_finale)}</span>
          <span class="sous">personnel ${nf(c.note_perso)} · ${libPays} ${nf(c.note_priorites)} · impact attendu ${signe(c.impact_attendu, 2)}</span>
        </summary>
        ${detail}${accords}
      </details>`;
  }).join("");

  return `${rendreDeck(r)}
    <details class="approfondir detail-calcul">
    <summary>Le détail du calcul, candidat par candidat</summary>
    <div class="verdict">
      ${verdict}
      ${proximite}
      <p class="legende">Votre revenu représente ${nf(pc.revenu_en_smic, 2)} SMIC net. Prix du gazole utilisé pour les chiffrages : ${nf(pc.prix_carburant_utilise, 2)} €/L (${esc(pc.prix_carburant_source)}).</p>
      <div class="ctl sep">
        <label for="beta-res">Votre intérêt personnel face à vos idées pour le pays<span id="beta-res-label">personnel ${beta} % · ${libPays} ${100 - beta} %</span></label>
        <input type="range" id="beta-res" min="0" max="100" step="5" value="${beta}">
      </div>
      <div class="verdict-actions">
        <button type="button" class="btn" id="btn-modifier">Modifier mes réponses</button>
        <button type="button" class="btn" id="btn-partager">Copier le lien de ce résultat</button>
      </div>
      <div class="lien-partage" id="lien-partage" hidden>Copiez ce lien :<input type="text" readonly aria-label="Lien de ce résultat"></div>
      <p class="legende">Le lien rouvre ce résultat dans l'application, chez vous ou chez quiconque l'a installée. Il contient vos réponses en clair.</p>
    </div>
    <div class="resultats">${lignes}</div>
    </details>`;
}

/* ---------------------------------------------------------- 9. prix */

function brancherMatieres() {
  brancherPanier();
  brancherEnseignes();
  $(".periodes").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-p]");
    if (!b) return;
    etat.periode = b.dataset.p;
    $$(".periodes button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.p === etat.periode));
    chargerMatieres();
  });
  $("#btn-rafraichir").addEventListener("click", async () => {
    const bouton = $("#btn-rafraichir");
    bouton.disabled = true;
    try {
      await api("/api/matieres/rafraichir", { method: "POST" });
      $("#mat-statut").textContent = "Mise à jour lancée…";
      etat.sondagesRestants = 40;
      planifierSondage();
    } catch (e) {
      $("#mat-statut").textContent = e.message;
      bouton.disabled = false;
    }
  });
}

function planifierSondage() {
  clearTimeout(etat.sondage);
  etat.sondage = setTimeout(() => chargerMatieres(true), 4000);
}

async function chargerMatieres(depuisSondage = false) {
  if (etat.matieresEnCours) return;
  etat.matieresEnCours = true;
  if (!depuisSondage && !$("#familles").children.length) {
    $("#familles").innerHTML = `<p class="chargement">Chargement des prix…</p>`;
  }
  try {
    const d = await api(`/api/matieres?periode=${etat.periode}`);
    rendreMatieres(d);
    if (!depuisSondage || !d.en_cours) {   // l'Insee et les enseignes sont collectés en même temps
      chargerConso();
      chargerEnseignes();
    }
    if (d.en_cours && etat.sondagesRestants-- > 0) {
      planifierSondage();                       // collecte en cours : on repasse dans 4 s
    } else if (d.en_cours && !depuisSondage) {
      etat.sondagesRestants = 40;
      planifierSondage();
    } else if (!d.en_cours) {
      $("#btn-rafraichir").disabled = false;
    }
  } catch (e) {
    $("#familles").innerHTML = erreurHtml(e.message);
  } finally {
    etat.matieresEnCours = false;
  }
}

function texteStatut(d) {
  const nbErreurs = Object.keys(d.erreurs || {}).length;
  if (d.en_cours) {
    return d.derniere_maj
      ? "Mise à jour en cours…"
      : "Premier téléchargement en cours : cinq ans d'historique, cela peut prendre une minute.";
  }
  if (!d.derniere_maj) {
    return d.derniere_tentative
      ? "La collecte a échoué. Vérifiez votre connexion internet, puis cliquez sur « Mettre à jour maintenant »."
      : "Aucune donnée collectée pour l'instant.";
  }
  let t = `Dernière mise à jour le ${fmtDate(d.derniere_maj)} à ${fmtHeure(d.derniere_maj)}.`;
  if (nbErreurs) t += ` ${nbErreurs} source${nbErreurs > 1 ? "s" : ""} indisponible${nbErreurs > 1 ? "s" : ""} lors de la dernière tentative.`;
  return t;
}

// Orange quand la variation pèse sur le budget des ménages, vert quand elle le soulage.
const classeVariation = (v, hausseDefavorable) =>
  !v ? "" : (v > 0) === hausseDefavorable ? "hausse" : "baisse";

function variation(libelle, v, hausseDefavorable) {
  if (v === null || v === undefined) return "";
  return `<span class="${classeVariation(v, hausseDefavorable)}">${libelle} ${signe(v, 1)} %</span>`;
}

function rendreMouvements(d) {
  const candidats = [
    ...d.carburants.map((c) => ({ nom: `${c.nom} à la pompe`, v: c.var_7j, defav: true, date: c.date })),
    ...d.series.filter((s) => s.disponible).map((s) => ({ nom: s.nom, v: s.var_7j, defav: s.hausse_defavorable, date: s.date })),
  ].filter((x) => x.v !== null && x.v !== undefined)
   .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
   .slice(0, 3);

  $("#mouvements").hidden = !candidats.length;
  $("#liste-mouvements").innerHTML = candidats.map((x) => `
    <div class="mouvement"><span>${esc(x.nom)}<small>${x.v > 0 ? "En hausse" : "En baisse"} sur les sept jours précédant le ${fmtDateCourt(x.date)}</small></span>
      <b class="${classeVariation(x.v, x.defav)}">${signe(x.v, 1)} %</b></div>`).join("");
}

function rendreMatieres(d) {
  etat.dernierMatieres = d;
  rendreTicker();
  $("#mat-statut").textContent = texteStatut(d);
  rendreMouvements(d);
  const courbes = [];   // index partagé entre le HTML généré et le branchement des curseurs

  // --- à la pompe
  let pompe;
  if (d.carburants.length) {
    pompe = d.carburants.map((c) => {
      const k = courbes.push({ points: c.points, dec: 3, unite: "€/L" }) - 1;
      const graphe = c.jours_historique >= 2
        ? `<div class="courbe" data-k="${k}">${courbeSvg(c.points, true, `Évolution du prix du ${c.nom}`)}</div>
           <p class="lecture-courbe">${c.jours_historique} jours collectés</p>`
        : `<p class="legende">Historique en construction : ${c.jours_historique} jour collecté. Il s'enrichit à chaque collecte quotidienne.</p>`;
      return `
        <div class="carte">
          <h3>${esc(c.nom)}</h3>
          <div class="val">${nf(c.prix, 3)}<span class="unite">€/L</span></div>
          <div class="vars">
            ${variation("7 j", c.var_7j, true)}${variation("30 j", c.var_30j, true)}
            <span>${nf(c.stations, 0)} stations, relevé du ${fmtDateCourt(c.date)}</span>
          </div>
          ${graphe}
        </div>`;
    }).join("");
  } else {
    pompe = d.erreur_carburants
      ? erreurHtml(`Prix à la pompe indisponibles : ${court(d.erreur_carburants)}`)
      : `<p class="chargement">Pas encore de relevé.</p>`;
  }
  $("#pompe").innerHTML = pompe;

  // --- marchés mondiaux, regroupés par famille
  const familles = [];
  d.series.forEach((s) => {
    let f = familles.find((x) => x.nom === s.famille);
    if (!f) familles.push(f = { nom: s.famille, series: [] });
    f.series.push(s);
  });
  $("#familles").innerHTML = familles.map((f) => `
    <h2 class="famille">${esc(f.nom)}</h2>
    <div class="cartes">${f.series.map((s) => carteSerie(s, courbes)).join("")}</div>`).join("");

  // Uniquement les courbes de ces deux zones : les autres (inflation, panier) ont leurs propres données
  $$("#pompe .courbe[data-k], #familles .courbe[data-k]").forEach((el) => brancherCourbe(el, courbes[Number(el.dataset.k)]));
}

function carteSerie(s, courbes) {
  if (!s.disponible) {
    return `
      <div class="carte">
        <h3>${esc(s.nom)}</h3>
        <p class="indispo">Données indisponibles${s.erreur ? ` : ${esc(court(s.erreur))}` : " pour le moment"}.</p>
        <p class="impact">${esc(s.impact)}</p>
      </div>`;
  }
  const k = courbes.push({ points: s.points, dec: s.decimales, unite: s.unite }) - 1;
  return `
    <div class="carte">
      <h3>${esc(s.nom)}</h3>
      <div class="val">${nf(s.dernier, s.decimales)}<span class="unite">${esc(s.unite)}</span></div>
      <div class="vars">
        ${variation("1 j", s.var_1j, s.hausse_defavorable)}
        ${variation("1 mois", s.var_1m, s.hausse_defavorable)}
        ${variation("1 an", s.var_1a, s.hausse_defavorable)}
      </div>
      <div class="courbe" data-k="${k}">${courbeSvg(s.points, s.hausse_defavorable, `Évolution du cours : ${s.nom}`)}</div>
      <p class="lecture-courbe">Au ${fmtDateCourt(s.date)} · plus bas ${nf(s.min_periode, s.decimales)} · plus haut ${nf(s.max_periode, s.decimales)}</p>
      <p class="impact">${esc(s.impact)}</p>
    </div>`;
}

/* Géométrie partagée entre le tracé et le curseur de lecture. */
function geometrie(points) {
  const W = 320, H = 96, m = { g: 2, d: 2, h: 8, b: 8 };
  const valeurs = points.map((p) => p[1]);
  let min = Math.min(...valeurs), max = Math.max(...valeurs);
  if (min === max) { min -= 1; max += 1; }
  const n = points.length;
  const xs = points.map((_, i) => m.g + (W - m.g - m.d) * (n === 1 ? 0.5 : i / (n - 1)));
  const ys = valeurs.map((v) => m.h + (H - m.h - m.b) * (1 - (v - min) / (max - min)));
  return { W, H, bas: H - m.b, xs, ys };
}

function courbeSvg(points, hausseDefavorable, titre, couleurForcee = null) {
  const { W, H, bas, xs, ys } = geometrie(points);
  const trace = xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join("");
  const aire = `${trace}L${xs.at(-1).toFixed(1)},${bas}L${xs[0].toFixed(1)},${bas}Z`;
  const hausse = points.at(-1)[1] >= points[0][1];
  const couleur = couleurForcee || (hausse === hausseDefavorable ? "var(--alerte)" : "var(--ok)");
  return `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titre)}">
      <path d="${aire}" style="fill:${couleur};opacity:.1"/>
      <path d="${trace}" fill="none" style="stroke:${couleur}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${xs.at(-1)}" cy="${ys.at(-1)}" r="3.2" style="fill:${couleur}"/>
      <line class="curseur" x1="0" x2="0" y1="0" y2="${H}" style="stroke:var(--pale)" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>
      <circle class="pt-cur" r="3.5" style="fill:var(--encre)" visibility="hidden"/>
    </svg>`;
}

/* Au survol ou au toucher, la ligne sous la courbe affiche date et valeur. */
// La courbe est rangée sur l'élément : redessiner la même zone ne cumule pas les écouteurs.
function brancherCourbe(el, courbe) {
  if (!el || !courbe || !courbe.points || !courbe.points.length) return;
  const lecture = el.nextElementSibling;
  el._courbe = { ...courbe, ...geometrie(courbe.points), texteDefaut: lecture ? lecture.textContent : "" };
  if (el._branchee) return;
  el._branchee = true;

  const bouger = (e) => {
    const { points, dec, unite, xs, ys } = el._courbe;
    const svg = $("svg", el), ligne = $(".curseur", el), point = $(".pt-cur", el);
    if (!svg || !ligne || !point) return;
    const r = svg.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const i = Math.round(f * (points.length - 1));
    ligne.setAttribute("x1", xs[i]);
    ligne.setAttribute("x2", xs[i]);
    point.setAttribute("cx", xs[i]);
    point.setAttribute("cy", ys[i]);
    ligne.setAttribute("visibility", "visible");
    point.setAttribute("visibility", "visible");
    if (lecture) lecture.textContent = `${fmtDateCourt(points[i][0])} : ${nf(points[i][1], dec)} ${unite}`;
  };
  const cacher = () => {
    const ligne = $(".curseur", el), point = $(".pt-cur", el);
    if (ligne) ligne.setAttribute("visibility", "hidden");
    if (point) point.setAttribute("visibility", "hidden");
    if (lecture) lecture.textContent = el._courbe.texteDefaut;
  };
  el.addEventListener("pointermove", bouger);
  el.addEventListener("pointerdown", bouger);
  el.addEventListener("pointerleave", cacher);
}

/* ---------------------------------------------------------- 9 bis. prix du quotidien, inflation, panier */

// Données Insee (mensuelles) : inflation par grand poste et prix moyens de détail.
// Les montants du panier sont calculés par Python (/api/panier).

const CLE_PANIER = "p2027-panier";
const COULEUR_FAMILLE = { "Alimentation": "#2F9E44", "Énergie": "#E67700", "Logement et services": "#1C7ED6", "Mes produits": "#7048E8" };
const styleFamille = (f) => `--c:${COULEUR_FAMILLE[f] || COULEUR_RAYON[f] || "#5B6577"}`;
const fmtMois = (per) => new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(per + "-15T12:00:00"));
const fmtMoisCourt = (per) => new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric" }).format(new Date(per + "-15T12:00:00"));
const euros = (v, d = 2) => `${nf(v, d)} €`;
const fleche = (v) => (v > 0 ? "▲" : v < 0 ? "▼" : "■");
const produitConso = (id) => etat.conso && etat.conso.produits.find((p) => p.id === id);

async function chargerConso() {
  try {
    etat.conso = await api("/api/conso");
    rendreInflation();
    rendreQuotidien();
    preparerPanier();
    rendreTicker();
  } catch (e) {
    $("#infla-chiffre").innerHTML = erreurHtml(e.message);
  }
}

/* --- bande défilante : prix du quotidien, pompe et grands marchés */
function rendreTicker() {
  const items = [];
  const c = etat.conso, m = etat.dernierMatieres;
  if (c && c.ensemble) {
    items.push({ nom: "Inflation", val: `${nf(c.ensemble.valeur, 1)} %`, v: c.ensemble.valeur - (c.ensemble.precedent ?? c.ensemble.valeur), pts: true, lib: "sur un mois" });
  }
  if (c) {
    c.produits.filter((p) => p.disponible && p.var_1a !== null).forEach((p) =>
      items.push({ nom: p.nom, val: euros(p.prix), v: p.var_1a, lib: "1 an" }));
  }
  if (m) {
    m.carburants.forEach((p) => p.var_30j !== null && items.push({ nom: `${p.nom} pompe`, val: `${nf(p.prix, 3)} €`, v: p.var_30j, lib: "30 j" }));
    m.series.filter((s) => s.disponible && ["brent", "gaz", "ble"].includes(s.id)).forEach((s) =>
      items.push({ nom: s.nom, val: `${nf(s.dernier, s.decimales)}`, v: s.var_1a, lib: "1 an" }));
  }
  remplirTicker($("#ticker-zone"), items);
}

/* Remplit une bande défilante (onglet Les prix, accueil).
   Chaque élément : { nom, val, v (variation), pts (variation en points), dec, lib,
   defav (une hausse est-elle une mauvaise nouvelle ? true par défaut, null = neutre) }. */
function remplirTicker(zone, items) {
  zone.hidden = !items.length;
  if (!items.length) return;
  const html = items.map((x) => {
    const defav = x.defav === undefined ? true : x.defav;
    const mauvais = x.v > 0 ? defav : !defav;
    const cl = !x.v || defav === null ? "" : mauvais ? "hausse" : "baisse";
    const dec = x.dec ?? 1;
    const varTxt = x.v === null || x.v === undefined ? "" : x.v === 0 ? "stable" : x.pts
      ? `${fleche(x.v)} ${signe(x.v, dec)} pt`
      : `${fleche(x.v)} ${signe(x.v, dec)} %`;
    return `<span class="tick"><b>${esc(x.nom)}</b> ${esc(x.val)} <span class="${cl}">${varTxt}</span><small>${esc(x.lib)}</small></span>`;
  }).join("");
  const piste = $(".ticker-piste", zone);
  piste.innerHTML = `<div class="ticker-lot">${html}</div><div class="ticker-lot" aria-hidden="true">${html}</div>`;
  // Vitesse constante quelle que soit la longueur : environ 70 pixels par seconde
  requestAnimationFrame(() => {
    const largeur = piste.firstElementChild.getBoundingClientRect().width;
    piste.style.setProperty("--duree", `${Math.max(30, Math.round(largeur / 70))}s`);
  });
}

/* --- inflation : chiffre clé, courbe sur trois ans, barres par poste */
function rendreInflation() {
  const c = etat.conso;
  const e = c.ensemble;
  if (!e) {
    $("#infla-chiffre").innerHTML = `<span class="chargement">Pas encore de données de l'Insee. Cliquez sur « Mettre à jour maintenant ».</span>`;
    $("#infla-categories").innerHTML = "";
    return;
  }
  const delta = e.precedent === null ? null : e.valeur - e.precedent;
  $("#infla-chiffre").innerHTML = `<b>${nf(e.valeur, 1)}</b><span>%</span>`;
  $("#infla-sous").innerHTML = `Hausse des prix sur un an, en ${fmtMois(e.periode)}.` + (delta === null ? "" : delta === 0
    ? ` Stable par rapport au mois précédent.`
    : ` <span class="${delta > 0 ? "hausse" : "baisse"}">${fleche(delta)} ${signe(delta, 1)} point</span> par rapport au mois précédent.`);

  const pts = e.points;
  etat.courbeInfla = { points: pts.map(([p, v]) => [p + "-15", v]), dec: 1, unite: "%" };
  $("#infla-courbe").innerHTML = courbeSvg(etat.courbeInfla.points, true, "Inflation sur un an, trois dernières années", "var(--accent)");
  $("#infla-lecture").textContent = `De ${fmtMoisCourt(pts[0][0])} à ${fmtMoisCourt(pts.at(-1)[0])}`;
  brancherCourbe($("#infla-courbe"), etat.courbeInfla);

  const postes = c.inflation.filter((i) => i.disponible && i.id !== "ensemble").sort((a, b) => b.valeur - a.valeur);
  const maxAbs = Math.max(1, ...postes.map((p) => Math.abs(p.valeur)));
  $("#infla-categories").innerHTML = postes.map((p) => {
    const l = Math.abs(p.valeur) / maxAbs * 50;
    return `<div class="barre-infla" title="${esc(p.nom)} : ${signe(p.valeur, 1)} % sur un an">
      <span class="bi-nom">${esc(p.nom)}</span>
      <span class="bi-piste"><i class="${p.valeur >= 0 ? "pos" : "neg"}" style="${p.valeur >= 0 ? "left:50%" : `right:50%`};width:${l}%"></i></span>
      <span class="bi-val ${p.valeur > 0 ? "hausse" : p.valeur < 0 ? "baisse" : ""}">${signe(p.valeur, 1)} %</span></div>`;
  }).join("");
  $("#infla-source").textContent = `Source : ${c.source}. Glissement annuel de l'indice des prix, ensemble des ménages, France.`;
}

/* --- cartes des prix du quotidien, filtrables par famille */
function rendreQuotidien() {
  const c = etat.conso;
  const dispo = c.produits.filter((p) => p.disponible);
  const familles = ["Tous", ...new Set(dispo.map((p) => p.famille))];
  if (!familles.includes(etat.filtreQuotidien)) etat.filtreQuotidien = "Tous";
  $("#filtres-quotidien").innerHTML = familles.map((f) =>
    `<button type="button" data-f="${esc(f)}" aria-pressed="${f === etat.filtreQuotidien}">${esc(f)}</button>`).join("");
  const liste = dispo.filter((p) => etat.filtreQuotidien === "Tous" || p.famille === etat.filtreQuotidien);
  if (!liste.length) {
    $("#quotidien").innerHTML = `<p class="chargement">Pas encore de prix collectés.</p>`;
    return;
  }
  const courbes = [];
  $("#quotidien").innerHTML = liste.map((p) => {
    const k = courbes.push({ points: p.points.map(([d, v]) => [d + "-15", v]), dec: 2, unite: "€" }) - 1;
    return `<div class="carte carte-q" style="${styleFamille(p.famille)}">
      <div class="q-tete"><span class="tuile-ico">${svgIcone(p.icone)}</span>
        <div><h3>${esc(p.nom)}</h3><small>${esc(p.unite)}</small></div></div>
      <div class="val">${euros(p.prix)}</div>
      <div class="vars">
        ${variation("1 mois", p.var_1m, true)}${variation("1 an", p.var_1a, true)}${variation("3 ans", p.var_3a, true)}
      </div>
      <div class="courbe" data-k="${k}">${courbeSvg(courbes[k].points, true, `Prix : ${p.nom}, trois ans`)}</div>
      <p class="lecture-courbe">Relevé de ${fmtMois(p.periode)}</p>
    </div>`;
  }).join("");
  $$("#quotidien .courbe").forEach((el) => brancherCourbe(el, courbes[Number(el.dataset.k)]));
}

/* --- le panier : édition, sauvegarde locale, calcul côté serveur */
function lirePanierLocal() {
  try { return JSON.parse(localStorage.getItem(CLE_PANIER) || "null"); } catch { return null; }
}
function ecrirePanierLocal() {
  try { localStorage.setItem(CLE_PANIER, JSON.stringify(etat.panier)); } catch { /* navigation privée : tant pis */ }
}

// Une ligne du panier peut être un produit suivi par l'Insee, un produit relevé en magasin
// (« m:pates », prix moyen des enseignes) ou un produit personnel (« perso », nom et prix saisis).
function infoLigne(l) {
  if (l.id === "perso") {
    return { nom: l.nom, unite: "l'unité", famille: "Mes produits", icone: "panier", prix: l.prix, source: "perso" };
  }
  if (l.id.startsWith("m:")) {
    const p = (etat.conso.magasin || []).find((x) => x.id === l.id);
    return p ? { ...p, source: "magasin" } : null;
  }
  const p = produitConso(l.id);
  return p ? { ...p, prix: p.disponible ? p.prix : null, source: "insee" } : null;
}

function preparerPanier() {
  if (!etat.panierPret) {
    const local = lirePanierLocal();
    etat.panier = Array.isArray(local) ? local.filter((l) => l && l.id && infoLigne(l)) : etat.conso.panier_type.map((l) => ({ ...l }));
    etat.panierPret = true;
  }
  rendrePanier();
  calculerPanier();
}

function sousTitreLigne(p) {
  if (p.prix === null || p.prix === undefined) return "prix indisponible";
  const prix = `${euros(p.prix)} ${esc(p.unite)}`;
  if (p.source === "magasin") return p.base === "france"
    ? `${prix} · médiane de ${p.releves} relevés en France`
    : `${prix} · moyenne de ${nombreDe(p.nb_enseignes, "enseigne")}`;
  if (p.source === "perso") return `${prix} · mon produit`;
  return `${prix} · Insee`;
}

function rendrePanier() {
  const lignes = etat.panier;
  $("#panier-lignes").innerHTML = lignes.length ? lignes.map((l, i) => {
    const p = infoLigne(l);
    return `<li style="${styleFamille(p.famille)}">
      <span class="tuile-ico">${svgIcone(p.icone)}</span>
      <span class="pl-nom">${esc(p.nom)}<small>${sousTitreLigne(p)}</small></span>
      <label class="pl-qte"><span class="sr">Quantité de ${esc(p.nom)} par mois</span>
        <input type="number" min="0" step="any" inputmode="decimal" value="${l.quantite}" data-i="${i}"></label>
      <span class="pl-unite">par mois</span>
      <button type="button" class="pl-suppr" data-suppr="${i}" aria-label="Retirer ${esc(p.nom)}">×</button>
    </li>`;
  }).join("") : `<li class="pl-vide">Votre panier est vide. Ajoutez un produit ou partez du panier type.</li>`;

  // Menu d'ajout : produits Insee, puis produits en magasin rangés par rayon
  const deja = new Set(lignes.map((l) => l.id));
  const insee = etat.conso.produits.filter((p) => p.disponible && !deja.has(p.id));
  const magasin = (etat.conso.magasin || []).filter((p) => !deja.has(p.id));
  const rayons = [...new Set(magasin.map((p) => p.famille))];
  const option = (p) => `<option value="${esc(p.id)}">${esc(p.nom)} (${esc(p.unite)})</option>`;
  $("#panier-choix").innerHTML =
    rayons.map((r) => `<optgroup label="En magasin · ${esc(r)}">${magasin.filter((p) => p.famille === r).map(option).join("")}</optgroup>`).join("")
    + (insee.length ? `<optgroup label="Suivis par l'Insee (inflation sur un an)">${insee.map(option).join("")}</optgroup>` : "");
  $("#panier-ajouter").disabled = !insee.length && !magasin.length;
}

const calculerPanierBientot = debounce(() => calculerPanier(), 350);

async function calculerPanier() {
  ecrirePanierLocal();
  const zone = $("#panier-resultat");
  const lignes = etat.panier.filter((l) => Number(l.quantite) > 0).map((l) => l.id === "perso"
    ? { id: "perso", quantite: Number(l.quantite), nom: l.nom, prix: Number(l.prix) }
    : { id: l.id, quantite: Number(l.quantite) });
  if (!lignes.length) {
    zone.innerHTML = `<p class="chargement">Indiquez au moins une quantité pour voir le coût de votre panier.</p>`;
    return;
  }
  const n = ++etat.panierRequete;
  try {
    const r = await api("/api/panier", { method: "POST", body: JSON.stringify({ lignes }) });
    if (n === etat.panierRequete) rendreResultatPanier(r);
  } catch (e) {
    if (n === etat.panierRequete) zone.innerHTML = erreurHtml(e.message);
  }
}

function inflationPanierHtml(r) {
  if (!r || !r.detail || !r.detail.length) {
    return `<p class="legende">Ajoutez des produits suivis par l'Insee (pain, fruits, viande, carburants…) pour mesurer votre inflation sur un an : les prix en magasin n'ont pas encore un an d'historique.</p>`;
  }
  const perso = r.inflation_perso, off = r.inflation_officielle;
  let verdict = "";
  if (perso !== null && off !== null && off !== undefined) {
    const ecart = perso - off;
    verdict = Math.abs(ecart) < 0.5
      ? "Votre panier suit à peu près l'inflation moyenne."
      : ecart > 0
        ? `Votre panier augmente <strong>plus vite</strong> que la moyenne : vous subissez davantage l'inflation.`
        : `Votre panier augmente <strong>moins vite</strong> que la moyenne.`;
  }
  const maxEcart = Math.max(0.01, ...r.detail.map((d) => Math.abs(d.ecart)));
  return `
    <div class="duel">
      <div class="duel-moi"><small>Mon inflation</small><b class="${perso > 0 ? "hausse" : perso < 0 ? "baisse" : ""}">${perso === null ? "—" : `${signe(perso, 1)} %`}</b></div>
      <div class="duel-off"><small>Inflation moyenne</small><b>${off === null || off === undefined ? "—" : `${nf(off, 1)} %`}</b></div>
    </div>
    <p class="verdict">${verdict}</p>
    <p class="panier-cout">Sur les ${nombreDe(r.detail.length, "produit")} suivis par l'Insee : <strong>${euros(r.cout)}</strong> par mois en ${fmtMois(r.periode)},
      contre ${euros(r.cout_ref)} en ${fmtMois(r.reference)},
      <span class="${r.ecart_mois > 0 ? "hausse" : r.ecart_mois < 0 ? "baisse" : ""}">${signe(r.ecart_mois, 2)} € par mois, soit ${signe(r.ecart_an, 0)} € par an</span>.</p>
    ${r.historique.length > 1 ? `<div class="courbe" id="panier-courbe">${courbeSvg(r.historique.map(([p, v]) => [p + "-15", v]), true, "Coût mensuel de mon panier sur trois ans")}</div>
      <p class="lecture-courbe">Coût mensuel des mêmes produits depuis ${fmtMoisCourt(r.historique[0][0])}</p>` : ""}
    <h4 class="panier-h4">D'où vient l'écart</h4>
    <ul class="contrib">${r.detail.slice(0, 6).map((d) => `
      <li><span>${esc(d.nom)}<small>${d.var === null ? "" : `${signe(d.var, 1)} % sur un an`}</small></span>
        <span class="contrib-barre"><i class="${d.ecart >= 0 ? "pos" : "neg"}" style="width:${Math.abs(d.ecart) / maxEcart * 100}%"></i></span>
        <b class="${d.ecart > 0 ? "hausse" : d.ecart < 0 ? "baisse" : ""}">${signe(d.ecart, 2)} €</b></li>`).join("")}</ul>
    ${r.ecartes.length ? `<p class="legende">Sans prix sur les deux dates, donc non comptés : ${esc(r.ecartes.join(", "))}.</p>` : ""}`;
}

function enseignesPanierHtml(m) {
  if (!m || !m.detail.length || !m.par_enseigne.length) return "";
  const max = Math.max(...m.par_enseigne.map((e) => e.cout));
  return `<h4 class="panier-h4">Vos produits en magasin, selon l'enseigne</h4>
    <ul class="panier-enseignes">${m.par_enseigne.map((e, i) => `
      <li class="${i === 0 ? "moins-cher" : ""}">
        <span>${esc(e.nom)}${i === 0 ? `<small>le moins cher</small>` : ""}</span>
        <span class="contrib-barre"><i class="${i === 0 ? "neg" : "pos"}" style="width:${e.cout / max * 100}%"></i></span>
        <b>${euros(e.cout)}</b>
        ${e.complet ? "" : `<em title="Prix manquant chez cette enseigne : ${esc(e.manquants.join(", "))}">estimé</em>`}
      </li>`).join("")}</ul>
    <p class="legende">Prix médian relevé dans chaque enseigne (Open Prices). « Estimé » : un produit n'y a pas été relevé, son prix moyen est utilisé à la place.</p>`;
}

function rendreResultatPanier(r) {
  const parts = [
    r.insee && r.insee.cout ? `Insee ${euros(r.insee.cout)}` : "",
    r.magasin.cout ? `magasin ${euros(r.magasin.cout)}` : "",
    r.perso.cout ? `mes produits ${euros(r.perso.cout)}` : "",
  ].filter(Boolean);
  $("#panier-resultat").innerHTML = `
    <div class="panier-total"><small>Mon panier par mois</small><b>${euros(r.cout_total)}</b>
      ${parts.length > 1 ? `<span>${parts.join(" · ")}</span>` : ""}</div>
    ${inflationPanierHtml(r.insee)}
    ${enseignesPanierHtml(r.magasin)}`;
  const el = $("#panier-courbe");
  if (el) brancherCourbe(el, { points: r.insee.historique.map(([p, v]) => [p + "-15", v]), dec: 2, unite: "€ par mois" });
}

function brancherPanier() {
  $("#panier-lignes").addEventListener("input", (e) => {
    const champ = e.target.closest("input[data-i]");
    if (!champ) return;
    etat.panier[Number(champ.dataset.i)].quantite = Math.max(0, Number(champ.value) || 0);
    calculerPanierBientot();
  });
  $("#panier-lignes").addEventListener("click", (e) => {
    const b = e.target.closest("[data-suppr]");
    if (!b) return;
    etat.panier.splice(Number(b.dataset.suppr), 1);
    rendrePanier();
    calculerPanier();
  });
  const ajouter = (ligne) => {
    etat.panier.push(ligne);
    rendrePanier();
    calculerPanier();
    const champs = $$("#panier-lignes input");
    if (champs.length) champs.at(-1).focus();
  };
  $("#panier-ajouter").addEventListener("click", () => {
    const id = $("#panier-choix").value;
    if (id) ajouter({ id, quantite: 1 });
  });
  $("#perso-ajouter").addEventListener("click", () => {
    const nom = $("#perso-nom").value.trim();
    const prix = Number(String($("#perso-prix").value).replace(",", "."));
    const err = $("#perso-err");
    if (!nom || !(prix > 0)) {
      err.textContent = "Indiquez un nom et un prix (en euros, pour une unité).";
      err.hidden = false;
      return;
    }
    err.hidden = true;
    $("#perso-nom").value = "";
    $("#perso-prix").value = "";
    ajouter({ id: "perso", nom: nom.slice(0, 80), prix: Math.round(prix * 100) / 100, quantite: 1 });
  });
  $("#panier-type").addEventListener("click", () => {
    etat.panier = etat.conso.panier_type.map((l) => ({ ...l }));
    rendrePanier();
    calculerPanier();
  });
  $("#panier-vider").addEventListener("click", () => {
    etat.panier = [];
    rendrePanier();
    calculerPanier();
  });
  $("#filtres-quotidien").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-f]");
    if (!b) return;
    etat.filtreQuotidien = b.dataset.f;
    rendreQuotidien();
  });
}

/* --- prix en magasin, enseigne par enseigne (Open Prices) */
const UNITE_MESURE = { kg: "le kg", l: "le litre", piece: "la pièce" };
const COULEUR_RAYON = {
  "Volailles": "#E8590C", "Viandes": "#C2255C", "Charcuterie": "#D6336C", "Poissons et fruits de mer": "#1971C2",
  "Crèmerie, œufs et fromages": "#1C7ED6", "Épicerie salée": "#B7791F", "Petit-déjeuner et épicerie sucrée": "#AE3EC9",
  "Surgelés": "#3BC9DB", "Fruits et légumes": "#2F9E44", "Boissons": "#0CA678", "Bébé": "#F59F00",
  "Hygiène et beauté": "#7048E8", "Entretien de la maison": "#5C7CFA", "Animaux": "#868E96",
  "Épicerie": "#B7791F", "Crèmerie et frais": "#1C7ED6",
};

async function chargerEnseignes(depuisSondage = false) {
  clearTimeout(etat.ensSondage);
  try {
    etat.ens = await api("/api/enseignes");
    rendreEnseignes();
    // Première collecte de la journée en cours : on repasse dans 6 s (au plus trois minutes)
    if (etat.ens.en_cours && (etat.ensEssais = depuisSondage ? etat.ensEssais - 1 : 30) > 0) {
      etat.ensSondage = setTimeout(() => chargerEnseignes(true), 6000);
    }
  } catch (e) {
    $("#ens-contenu").innerHTML = erreurHtml(e.message);
  }
}

function rendreEnseignes() {
  const d = etat.ens;
  const zone = $("#ens-contenu");
  if (!d.disponible) {
    zone.innerHTML = d.en_cours
      ? `<p class="chargement">Relevé des prix en magasin en cours (une à deux minutes la première fois)…</p>`
      : d.erreur
        ? erreurHtml(`Prix en magasin indisponibles : ${court(d.erreur)}`)
        : `<p class="chargement">Pas encore de prix relevés. Cliquez sur « Mettre à jour maintenant ».</p>`;
    $("#ens-source").textContent = "";
    return;
  }

  // 1. Qui est le moins cher, en moyenne sur les produits relevés
  const indices = d.indices.filter((i) => i.ecart !== null).sort((a, b) => a.ecart - b.ecart);
  const maxAbs = Math.max(1, ...indices.map((i) => Math.abs(i.ecart)));
  const sansIndice = d.indices.filter((i) => i.ecart === null).map((i) => i.nom);
  const resume = indices.length ? `
    <h3 class="infla-h3">Plus ou moins cher que la moyenne <span>(sur les produits bien relevés)</span></h3>
    <div class="barres-infla">${indices.map((i) => {
      const l = Math.abs(i.ecart) / maxAbs * 50;
      return `<div class="barre-infla" title="${esc(i.nom)} : ${signe(i.ecart, 1)} % en moyenne, sur ${i.produits} produits">
        <span class="bi-nom">${esc(i.nom)} <small class="ens-nb">${i.produits} produits</small></span>
        <span class="bi-piste"><i class="${i.ecart >= 0 ? "pos" : "neg"}" style="${i.ecart >= 0 ? "left:50%" : "right:50%"};width:${l}%"></i></span>
        <span class="bi-val ${i.ecart > 0 ? "hausse" : i.ecart < 0 ? "baisse" : ""}">${signe(i.ecart, 1)} %</span></div>`;
    }).join("")}</div>
    ${sansIndice.length ? `<p class="legende">Pas assez de relevés pour classer : ${esc(sansIndice.join(", "))}.</p>` : ""}` : "";

  // 2. Le tableau produit par produit
  const rayons = ["Tous", ...new Set(d.produits.map((p) => p.famille))];
  if (!rayons.includes(etat.filtreEns)) etat.filtreEns = "Tous";
  const liste = d.produits.filter((p) => p.nb_enseignes && (etat.filtreEns === "Tous" || p.famille === etat.filtreEns));
  const cellule = (p, e) => {
    const v = p.enseignes[e.id];
    if (!v) return `<td class="ens-vide" title="${esc(e.nom)} : aucun relevé récent">—</td>`;
    const min = p.moins_cher === e.id;
    const titre = `${e.nom} : ${v.releves} relevé${v.releves > 1 ? "s" : ""}${v.dernier ? `, le dernier le ${fmtDateCourt(v.dernier)}` : ""}${v.fiable ? "" : ". Peu de relevés : à prendre avec prudence"}`;
    return `<td class="${min ? "ens-min" : ""} ${v.fiable ? "" : "ens-peu"}" title="${esc(titre)}">${euros(v.prix)}${min ? `<span class="sr"> (le moins cher)</span>` : ""}</td>`;
  };
  zone.innerHTML = `${resume}
    <div class="titre-filtres ens-filtres">
      <h3 class="infla-h3">Produit par produit</h3>
      <div class="puces" id="filtres-ens" role="group" aria-label="Filtrer par rayon">${rayons.map((r) =>
        `<button type="button" data-r="${esc(r)}" aria-pressed="${r === etat.filtreEns}">${esc(r)}</button>`).join("")}</div>
    </div>
    <div class="table-defile" tabindex="0" role="region" aria-label="Prix par enseigne">
      <table class="table-ens">
        <thead><tr><th scope="col">Produit</th>${d.enseignes.map((e) => `<th scope="col">${esc(e.nom)}</th>`).join("")}<th scope="col" class="ens-moy">Moyenne</th></tr></thead>
        <tbody>${liste.map((p) => `
          <tr style="--c:${COULEUR_RAYON[p.famille] || "#5B6577"}">
            <th scope="row"><span class="tuile-ico">${svgIcone(p.icone)}</span><span>${esc(p.nom)}<small>${esc(p.unite || UNITE_MESURE[p.mesure] || "")}</small></span></th>
            ${d.enseignes.map((e) => cellule(p, e)).join("")}
            <td class="ens-moy" title="Moyenne de ${p.nb_enseignes} enseigne${p.nb_enseignes > 1 ? "s" : ""}">${euros(p.moyenne)}</td>
          </tr>`).join("")}
        </tbody>
      </table>
    </div>
    <p class="legende ens-cle"><span class="ens-min-ex">En vert</span> : l'enseigne la moins chère pour ce produit. <span class="ens-peu-ex">En gris</span> : moins de trois relevés. Survolez un prix pour voir le nombre de relevés.</p>`;
  $("#ens-source").textContent = `Source : ${d.source}. Relevés en France des ${d.fenetre_jours} derniers jours, hors bio et hors promotions ; prix médian de chaque enseigne. `
    + `Les relevés mélangent marques nationales et marques de distributeur, et viennent surtout des magasins où vivent les contributeurs : c'est un ordre de grandeur, pas un prix officiel.`
    + (d.jour ? ` Mis à jour le ${fmtDate(d.jour)}.` : "");
}

function brancherEnseignes() {
  $("#ens-contenu").addEventListener("click", (e) => {
    const b = e.target.closest("#filtres-ens button[data-r]");
    if (!b) return;
    etat.filtreEns = b.dataset.r;
    rendreEnseignes();
  });
}

/* ---------------------------------------------------------- 10. méthode */

function rendreMethode() {
  $("#table-themes").innerHTML = `
    <thead><tr><th>Sujet</th><th>Poids par défaut</th><th>Pourquoi ce poids</th></tr></thead>
    <tbody>${etat.themes.map((t) => `
      <tr><td>${esc(t.nom)}</td><td>${t.poids_defaut} %</td><td>${esc(t.justification)}</td></tr>`).join("")}
    </tbody>`;
}

/* ---------------------------------------------------------- 11. glossaire */

// Éléments dans lesquels on ne souligne jamais un mot : titres, boutons, liens, champs.
const HORS_GLOSSAIRE = "h1, h2, h3, h4, button, a, summary, label, select, option, input, code, svg, script, style, .gl, .bulle, .legende";

async function chargerGlossaire() {
  try {
    const r = await fetch("glossaire.json");
    if (!r.ok) return;
    const entrees = await r.json();
    etat.glossaire = entrees.map((g) => {
      const formes = [...g.formes].sort((a, b) => b.length - a.length)
        .map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return { ...g, regex: new RegExp(`(?<![\\p{L}\\p{N}])(${formes.join("|")})(?![\\p{L}\\p{N}])`, "iu") };
    });
  } catch { /* sans glossaire, la page fonctionne normalement */ }
}

/* Souligne la première occurrence de chaque terme dans une zone de la page. */
function appliquerGlossaire(racine) {
  if (!racine || !etat.glossaire.length) return;
  etat.glossaire.forEach((g, index) => {
    const marcheur = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.parentElement.closest(HORS_GLOSSAIRE) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    let noeud;
    while ((noeud = marcheur.nextNode())) {
      const m = g.regex.exec(noeud.nodeValue);
      if (!m) continue;
      const avant = noeud.splitText(m.index);
      avant.splitText(m[0].length);
      const bouton = document.createElement("button");
      bouton.type = "button";
      bouton.className = "gl";
      bouton.dataset.terme = index;
      bouton.setAttribute("aria-expanded", "false");
      bouton.textContent = avant.nodeValue;
      avant.replaceWith(bouton);
      break;
    }
  });
}

let bulleSource = null;

function montrerBulle(bouton) {
  const g = etat.glossaire[Number(bouton.dataset.terme)];
  if (!g) return;
  if (bulleSource && bulleSource !== bouton) bulleSource.setAttribute("aria-expanded", "false");
  const bulle = $("#bulle");
  bulle.innerHTML = `<b>${esc(g.terme)}</b>${esc(g.definition)}`;
  bulle.hidden = false;
  bouton.setAttribute("aria-expanded", "true");
  bouton.setAttribute("aria-describedby", "bulle");
  bulleSource = bouton;

  const r = bouton.getBoundingClientRect();
  const largeur = bulle.offsetWidth;
  const gauche = Math.min(Math.max(8, r.left + window.scrollX), window.scrollX + document.documentElement.clientWidth - largeur - 8);
  let haut = r.bottom + window.scrollY + 8;
  if (r.bottom + bulle.offsetHeight + 16 > window.innerHeight) haut = r.top + window.scrollY - bulle.offsetHeight - 8;
  bulle.style.left = `${gauche}px`;
  bulle.style.top = `${haut}px`;
}

function cacherBulle() {
  const bulle = $("#bulle");
  if (bulle) bulle.hidden = true;
  if (bulleSource) {
    bulleSource.setAttribute("aria-expanded", "false");
    bulleSource.removeAttribute("aria-describedby");
  }
  bulleSource = null;
}

function brancherGlossaire() {
  document.addEventListener("mouseover", (e) => { const b = e.target.closest(".gl"); if (b) montrerBulle(b); });
  document.addEventListener("mouseout", (e) => { if (e.target.closest(".gl") && !e.relatedTarget?.closest?.(".gl")) cacherBulle(); });
  document.addEventListener("focusin", (e) => { const b = e.target.closest(".gl"); if (b) montrerBulle(b); });
  document.addEventListener("focusout", (e) => { if (e.target.closest(".gl")) cacherBulle(); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".gl");
    if (b) { bulleSource === b && !$("#bulle").hidden ? cacherBulle() : montrerBulle(b); }
    else cacherBulle();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") cacherBulle(); });
  window.addEventListener("resize", cacherBulle);
}

/* ---------------------------------------------------------- 12. démarrage */

async function demarrer() {
  brancherTheme();
  brancherNavigation();
  brancherMatieres();
  brancherGlossaire();
  brancherDirect();
  brancherDebats();

  try {
    const [contexte, themes, candidats, programmes, parcours, chiffrage] = await Promise.all([
      api("/api/contexte"), api("/api/themes"), api("/api/candidats"), api("/api/programmes"), api("/api/parcours"),
      api("/api/chiffrage").catch(() => null),   // la page Programmes fonctionne sans les comptes
      chargerGlossaire(),
    ]);
    etat.chiffrage = chiffrage;
    etat.programmes = programmes;
    etat.parcours = parcours;
    etat.contexte = contexte;
    etat.themes = themes;
    etat.candidats = candidats;

    rendreAccueil();
    rendreSituation();
    brancherProgrammes();
    brancherHistoire();
    rendreCurseurs();
    appliquerPoids(poidsParDefaut());
    rendreMethode();
    appliquerGlossaire($("#t-situation"));
    appliquerGlossaire($("#t-methode"));
    demarrerDirect();
  } catch (e) {
    const zone = $("#erreur-globale");
    zone.innerHTML = erreurHtml(e.message);
    zone.hidden = false;
  }

  const { nom, params } = lireAdresse();
  ouvrir(nom, { params, memoriser: false });
}

document.addEventListener("DOMContentLoaded", demarrer);

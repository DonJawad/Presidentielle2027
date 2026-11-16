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
      6. Programmes    — galerie de portraits, domaines d'un candidat, propositions d'un domaine
      6 bis. Histoire  — le parti et le parcours de chaque candidat
      7. Classement    — curseurs de pondération, palmarès animé
      8. Profil        — assistant en quatre étapes, résultat, lien de partage
      9. Prix          — mouvements sur sept jours, cartes, courbes
     10. Méthode       — tableau des thèmes
     11. Glossaire     — mots soulignés, bulle d'explication
     12. Démarrage
   ========================================================================== */

/* ---------------------------------------------------------- 1. outils */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const ONGLETS = ["accueil", "situation", "programmes", "histoire", "classement", "profil", "matieres", "methode"];
const PRIORITES_MAX = 3;
const SEUIL_ECART_SIGNIFICATIF = 0.5;   // en dessous, on refuse de désigner un vainqueur
const ETAPES = 4;

const etat = {
  themes: [], candidats: [], contexte: null, glossaire: [],
  poids: {}, alpha: 0.5, requeteClassement: 0,
  programmes: null, candidatFiche: null, themeProgramme: null, candidatHistoire: null,
  options: null, profilsTypes: [], dernierProfil: null, etape: 0,
  periode: "1a", matieresEnCours: false, sondage: null, sondagesRestants: 0,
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
    throw new Error("Impossible de joindre le serveur. Lancez « python3 -m uvicorn backend.main:app --reload » dans le dossier du projet, puis ouvrez http://127.0.0.1:8000 (et non le fichier index.html directement).");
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
  ONGLETS.forEach((o) => { $("#t-" + o).hidden = o !== nom; });
  cacherBulle();
  if (memoriser) ecrireAdresse(nom, params);
  window.scrollTo({ top: 0 });

  if (nom === "programmes") appliquerParamsProgrammes(params);
  if (nom === "histoire") appliquerParamsHistoire(params);
  if (nom === "profil") initialiserProfil(params);
  if (nom === "matieres") chargerMatieres();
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
  $("#titre-point").textContent = `Le point au ${fmtDate(c.date_arrete).replace(/ \d{4}$/, "")}`;
  $("#points").innerHTML = c.chiffres.map((f) => `
    <div class="point"><b>${esc(f.valeur)}</b><span>${esc(f.libelle)}. ${esc(f.detail)}.</span></div>`).join("")
    + `<p class="legende">Sources : ${esc(c.sources)}</p>`;

  $("#accueil-cands").innerHTML = etat.candidats.map((x) => `
    <button type="button" class="cand" data-id="${esc(x.id)}">${vignette(x)}
      <div>${esc(x.nom)}<small>${esc(x.parti)}</small></div></button>`).join("");
  $("#accueil-cands").addEventListener("click", (e) => {
    const b = e.target.closest(".cand");
    if (b) ouvrir("programmes", { params: new URLSearchParams({ c: b.dataset.id }) });
  });

  $(".choix").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-aller]");
    if (!b) return;
    ouvrir(b.dataset.aller);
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

// Trois niveaux dans le même onglet : la galerie de portraits, les domaines du
// candidat choisi (une tuile illustrée par domaine), puis les propositions du
// domaine choisi.

const programmeDe = (id) => (etat.programmes && etat.programmes.candidats[id]) || null;
const nbPropositions = (prog) => prog.themes.reduce((n, t) => n + t.propositions.length, 0);
const nomTheme = (id) => (etat.programmes.themes.find((t) => t.id === id) || { nom: id }).nom;
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;

// Un pictogramme au trait par domaine (grille 24 × 24, même style que la navigation).
const ICONES_DOMAINE = {
  pouvoir_achat: '<circle cx="12" cy="12" r="8.5"/><path d="M15 9.2a3.7 3.7 0 1 0 0 5.6M7.5 11h5M7.5 13h5"/>',
  travail: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5v-2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3.5 13h17"/>',
  retraites: '<path d="M7 3.5h10M7 20.5h10M8 3.5c0 4.5 4 5.5 4 8.5s-4 4-4 8.5M16 3.5c0 4.5-4 5.5-4 8.5s4 4 4 8.5"/>',
  finances: '<path d="M3.5 9.5L12 4l8.5 5.5M5 9.5h14M6.5 12.5v5M10.2 12.5v5M13.8 12.5v5M17.5 12.5v5M4 20h16"/>',
  economie: '<path d="M3.5 20V10l5 3.5V10l5 3.5v-8H18V20M3 20h18"/>',
  energie_climat: '<path d="M5 19C5 11 10 6 19.5 5 19 14 14.5 19 8 19c-1 0-2-.2-3 0zM5 19c2.5-4.5 5.5-7.5 9.5-9.5"/>',
  agriculture: '<path d="M12 21v-9M12 12c0-3.5-2.5-5.5-6-5.5 0 3.5 2.5 5.5 6 5.5zM12 14.5c0-3.5 2.5-5.5 6-5.5 0 3.5-2.5 5.5-6 5.5z"/>',
  logement: '<path d="M3.5 11.5L12 4.5l8.5 7M5.5 10v9.5h13V10M10 19.5v-5h4v5"/>',
  sante: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10zM12 10.5v4M10 12.5h4"/>',
  education: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14zM6.5 11.8V16c1.5 1.5 3.4 2.2 5.5 2.2s4-.7 5.5-2.2v-4.2M21.5 9.5v5"/>',
  famille: '<circle cx="7.5" cy="7" r="2.5"/><circle cx="16.5" cy="7" r="2.5"/><circle cx="12" cy="13.5" r="1.8"/><path d="M3 19c.3-3.2 2-5.2 4.5-5.2M21 19c-.3-3.2-2-5.2-4.5-5.2M8.8 20c.3-2 1.5-3.2 3.2-3.2s2.9 1.2 3.2 3.2"/>',
  securite: '<path d="M12 3.5l7.5 2.8v5.2c0 4.5-3 7.7-7.5 9-4.5-1.3-7.5-4.5-7.5-9V6.3zM9 12l2.2 2.2 4-4.2"/>',
  immigration: '<path d="M12 21s-6.5-5.8-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>',
  institutions: '<rect x="4" y="11" width="16" height="9" rx="1.5"/><path d="M9 11V4.5h6V11M9.5 15.5h5"/>',
  europe_monde: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.3 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.3-3.5-8.5s1-6 3.5-8.5z"/>',
  societe: '<path d="M12 4v16M7 20h10M5 7h14M5 7l-2.5 6a2.8 2.8 0 0 0 5 0zM19 7l-2.5 6a2.8 2.8 0 0 0 5 0z"/>',
  outre_mer: '<path d="M3 17.5c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0 3-1.2 4.5 0M12 14.5V7M12 7c-1.5-2-3.5-2.5-5.5-1.5M12 7c1.5-2 3.5-2.5 5.5-1.5M12 7c-.5-1.5 0-3 1-4M5 21h14"/>',
};
const iconeDomaine = (id) =>
  `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONES_DOMAINE[id] || '<circle cx="12" cy="12" r="8.5"/>'}</svg>`;

function rendreGalerie() {
  $("#galerie").innerHTML = etat.candidats.map((c) => {
    const prog = programmeDe(c.id);
    if (!prog) return "";
    return `<button type="button" class="portrait" data-id="${esc(c.id)}" style="--parti:${esc(c.couleur)}">
      <img src="${esc(prog.photo.fichier)}" alt="" loading="lazy" width="500" height="625">
      <span class="portrait-texte"><b>${esc(c.nom)}</b><small>${esc(c.parti)}</small>
        <span class="portrait-lien">${pluriel(nbPropositions(prog), "proposition")}</span></span>
    </button>`;
  }).join("");
}

// Niveau 2 : une tuile par domaine, avec son pictogramme.
function domainesHtml(prog) {
  return `<p class="sous-titre">Choisissez un domaine</p>
    <div class="domaines">${prog.themes.map((t) => `
      <button type="button" class="domaine" data-theme="${esc(t.id)}">
        <span class="domaine-ico">${iconeDomaine(t.id)}</span>
        <span class="domaine-texte"><b>${esc(nomTheme(t.id))}</b><small>${pluriel(t.propositions.length, "proposition")}</small></span>
      </button>`).join("")}</div>`;
}

// Niveau 3 : les propositions d'un domaine, titre puis explication simple.
function propositionsHtml(bloc) {
  return `<button type="button" class="btn petit" data-retour-domaines>← Tous les domaines</button>
    <h2 class="domaine-titre"><span class="domaine-ico">${iconeDomaine(bloc.id)}</span>${esc(nomTheme(bloc.id))}
      <small>${pluriel(bloc.propositions.length, "proposition")}</small></h2>
    <ul class="props">${bloc.propositions.map((p) => `
      <li><strong>${esc(p.titre)}</strong><p>${esc(p.explication)}</p></li>`).join("")}</ul>`;
}

function sourcesHtml(prog) {
  const ph = prog.photo;
  return `<div class="liens-off">
    <p class="sous-titre">À la source</p>
    <ul>${prog.sources.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
      <span class="lien-titre">${esc(l.titre)}</span><span class="lien-fleche" aria-hidden="true">↗</span></a></li>`).join("")}</ul>
    <p class="lien-note">Propositions relevées le ${fmtDate(etat.programmes.date_collecte)}.
      Photo : <a href="${esc(ph.source)}" target="_blank" rel="noopener noreferrer">${esc(ph.auteur)}, ${esc(ph.licence)}, via Wikimedia Commons</a>.</p>
  </div>`;
}

function afficherGalerie(memoriser = true) {
  etat.candidatFiche = null;
  etat.themeProgramme = null;
  $("#vue-galerie").hidden = false;
  $("#vue-programme").hidden = true;
  if (memoriser) ecrireAdresse("programmes", null);
}

// Sans domaine : les tuiles. Avec un domaine : ses propositions.
function afficherProgramme(id, themeId = null, memoriser = true) {
  const c = candidat(id), prog = programmeDe(id);
  if (!c || !prog) return afficherGalerie(memoriser);
  const bloc = prog.themes.find((t) => t.id === themeId) || null;
  etat.candidatFiche = c.id;
  etat.themeProgramme = bloc ? bloc.id : null;

  $("#programme").innerHTML = `
    <div class="prog-tete" style="--parti:${esc(c.couleur)}">
      <img src="${esc(prog.photo.fichier)}" alt="Portrait de ${esc(c.nom)}" width="500" height="625">
      <div>
        <p class="fiche-nom">${esc(c.nom)}</p>
        <p class="fiche-parti">${esc(c.parti)}</p>
        <p class="prog-compte">${pluriel(nbPropositions(prog), "proposition")} dans ${pluriel(prog.themes.length, "domaine")}</p>
      </div>
      ${c.remarque && !bloc ? `<p class="fiche-remarque">${esc(c.remarque)}</p>` : ""}
    </div>
    <div class="fiche-corps">
      ${bloc ? propositionsHtml(bloc) : domainesHtml(prog)}
      ${!bloc && prog.note ? `<p class="prog-note">${esc(prog.note)}</p>` : ""}
      ${sourcesHtml(prog)}
    </div>`;
  if (bloc) appliquerGlossaire($("#programme .props"));

  $("#vue-galerie").hidden = true;
  $("#vue-programme").hidden = false;
  if (memoriser) {
    const params = new URLSearchParams({ c: c.id });
    if (bloc) params.set("t", bloc.id);
    ecrireAdresse("programmes", params);
  }
  window.scrollTo({ top: 0 });
}

function brancherProgrammes() {
  rendreGalerie();
  $("#galerie").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) afficherProgramme(b.dataset.id);
  });
  $("#retour-galerie").addEventListener("click", () => afficherGalerie());
  $("#programme").addEventListener("click", (e) => {
    const tuile = e.target.closest(".domaine");
    if (tuile) return afficherProgramme(etat.candidatFiche, tuile.dataset.theme);
    if (e.target.closest("[data-retour-domaines]")) afficherProgramme(etat.candidatFiche);
  });
}

// #programmes : galerie. #programmes?c=rn : domaines. #programmes?c=rn&t=retraites : propositions.
function appliquerParamsProgrammes(params) {
  if (!etat.candidats.length || !etat.programmes) return;
  const id = params && params.get("c");
  if (id && programmeDe(id)) afficherProgramme(id, params.get("t"), false);
  else afficherGalerie(false);
}

/* ---------------------------------------------------------- 6 bis. histoire */

// Liens vers les sources officielles : programme et PDF d'abord, puis sites.
const LIBELLE_LIEN = { programme: "Programme", pdf: "PDF", campagne: "Campagne", parti: "Parti" };
function liensHtml(c) {
  const liens = c.liens || [];
  if (!liens.length) return "";
  const ordre = ["programme", "pdf", "campagne", "parti"];
  const tries = [...liens].sort((a, b) => ordre.indexOf(a.type) - ordre.indexOf(b.type));
  const sansProgramme = !liens.some((l) => l.type === "programme" || l.type === "pdf");
  return `<div class="liens-off">
    <p class="sous-titre">À la source</p>
    <ul>${tries.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
      <span class="lien-type t-${esc(l.type)}">${LIBELLE_LIEN[l.type] || ""}</span><span class="lien-titre">${esc(l.titre)}</span><span class="lien-fleche" aria-hidden="true">↗</span></a></li>`).join("")}</ul>
    ${sansProgramme ? `<p class="lien-note">Pas de programme complet publié en ligne repéré à cette date.</p>` : ""}
  </div>`;
}

function brancherHistoire() {
  const zone = $("#selecteur-histoire");
  zone.innerHTML = etat.candidats.map((c) => `
    <button type="button" role="radio" aria-checked="false" data-id="${esc(c.id)}">${pastille(c, "petit")}${esc(c.nom)}</button>`).join("");
  zone.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) choisirHistoire(b.dataset.id);
  });
}

function appliquerParamsHistoire(params) {
  if (!etat.candidats.length) return;
  const id = params && candidat(params.get("c")) ? params.get("c") : etat.candidatHistoire;
  choisirHistoire(id || etat.candidats[0].id, false);
}

function choisirHistoire(id, memoriser = true) {
  const c = candidat(id) || etat.candidats[0];
  etat.candidatHistoire = c.id;
  $$("#selecteur-histoire button").forEach((b) => b.setAttribute("aria-checked", b.dataset.id === c.id));
  const h = c.histoire;
  if (!h) {
    $("#histoire").innerHTML = `<div class="fiche-tete">${pastille(c, "grand")}<p class="fiche-nom">${esc(c.nom)}</p><p class="fiche-parti">${esc(c.parti)}</p></div>
      <p class="vide" style="padding:18px 22px">Pas encore de fiche pour ce candidat. Elle se remplit dans <code>backend/data/candidats.json</code>, champ « histoire ».</p>`;
    return;
  }
  $("#histoire").innerHTML = `
    <div class="fiche-tete">
      ${pastille(c, "grand")}
      <p class="fiche-nom">${esc(c.nom)}</p>
      <p class="fiche-parti">${esc(c.parti)}</p>
      <p class="position">${esc(h.positionnement)}</p>
    </div>
    <div class="histoire-grille">
      <div>
        <h3>Le parti</h3>
        <ul class="faits">${h.parti.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        ${liensHtml(c)}
      </div>
      <div>
        <h3>Le candidat</h3>
        <p class="naissance">${esc(h.naissance)}</p>
        <ol class="reperes">${h.reperes.map(([date, texte]) => `<li><b>${esc(date)}</b>${esc(texte)}</li>`).join("")}</ol>
        <p class="presidentielles">${esc(h.presidentielles)}</p>
        <button type="button" class="btn petit" data-voir-programme="${esc(c.id)}">Voir son programme</button>
      </div>
    </div>`;
  $("#histoire [data-voir-programme]").addEventListener("click", (e) =>
    ouvrir("programmes", { params: new URLSearchParams({ c: e.currentTarget.dataset.voirProgramme }) }));
  appliquerGlossaire($("#histoire"));
  if (memoriser) ecrireAdresse("histoire", new URLSearchParams({ c: c.id }));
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
  patrimoine: "patrimoine", zone: "zone",
};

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
  $("#f-priorites").innerHTML = options.themes.map((t) => `
    <label><input type="checkbox" name="priorites" value="${esc(t.id)}"><span>${esc(t.nom)}</span></label>`).join("");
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
  $("#f-priorites").addEventListener("change", limiterPriorites);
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
  $("#btn-suivant").textContent = etat.etape === ETAPES - 1 ? "Voir mon résultat" : "Suivant";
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

function limiterPriorites() {
  const cases = $$("#f-priorites input");
  const cochees = cases.filter((c) => c.checked).length;
  cases.forEach((c) => { c.disabled = !c.checked && cochees >= PRIORITES_MAX; });
}

function majBeta() {
  const b = Number($("#beta").value);
  $("#beta-label").textContent = `personnel ${b} % · pays ${100 - b} %`;
}

function remplirFormulaire(profil, priorites) {
  const form = $("#form-profil");
  for (const [champ, valeur] of Object.entries(profil)) {
    const el = form.elements.namedItem(champ);
    if (el && !(el instanceof RadioNodeList)) el.value = valeur ?? "";
  }
  $$("#f-priorites input").forEach((c) => { c.disabled = false; c.checked = priorites.includes(c.value); });
  limiterPriorites();
}

function choisirProfilType(id) {
  const type = etat.profilsTypes.find((p) => p.id === id);
  if (!type) return;
  const { priorites = [], ...profil } = type.profil;
  remplirFormulaire(profil, priorites);
  $$("#presets button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === id));
  calculerProfil();
}

function remplirDepuisLien(params) {
  const profil = {};
  for (const [champ, cle] of Object.entries(CLES_PARTAGE)) {
    if (params.has(cle)) profil[champ] = params.get(cle);
  }
  const priorites = (params.get("prio") || "").split(",").filter(Boolean);
  remplirFormulaire(profil, priorites);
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
    priorites: $$("#f-priorites input:checked").map((c) => c.value),
  };
}

function paramsPartage(profil, beta) {
  const p = new URLSearchParams();
  for (const [champ, cle] of Object.entries(CLES_PARTAGE)) {
    if (profil[champ] !== null && profil[champ] !== undefined && profil[champ] !== "") p.set(cle, profil[champ]);
  }
  if (profil.priorites.length) p.set("prio", profil.priorites.join(","));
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
    ecrireAdresse("profil", params);
    window.scrollTo({ top: 0 });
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

  const moteurs = p1.detail.filter((l) => l.attendu > 0).slice(0, 2).map((l) => l.mesure.toLowerCase());
  const pourquoi = moteurs.length
    ? `<p>Ce qui pèse le plus en sa faveur dans votre cas : ${esc(moteurs.join(", et "))}.</p>`
    : `<p>Aucune mesure de ce programme ne vous touche directement : il arrive en tête grâce à vos priorités pour le pays.</p>`;

  const verdict = serre
    ? `<p class="gros">Pas de vainqueur net</p>
       <p>${esc(p1.nom)} (${nf(p1.note_finale, 2)}) et ${esc(p2.nom)} (${nf(p2.note_finale, 2)}) ne sont séparés que de ${nf(r.ecart_premier_second, 2)} point : trop peu pour les départager. Le détail des mesures ci-dessous est bien plus parlant que le classement lui-même.</p>`
    : `<p class="gros">${esc(p1.nom)} arrive en tête</p>
       <p>${nf(p1.note_finale, 1)} sur 20, devant ${esc(p2.nom)} (${nf(p2.note_finale, 1)}).</p>${pourquoi}`;

  const lignes = r.resultats.map((c, i) => {
    const detail = c.detail.length
      ? c.detail.map((l) => `
          <div class="levier ${l.attendu > 0 ? "plus" : "moins"}">
            <b>${esc(l.mesure)}</b>
            <span class="calc">${signe(l.points, 0)} point${Math.abs(l.points) > 1 ? "s" : ""} × ${Math.round(l.probabilite * 100)} % de chances d'être appliquée = ${signe(l.attendu, 2)}</span>
            <span class="ligne">${esc(l.raisons.join(" "))}</span>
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
          <span class="sous">personnel ${nf(c.note_perso)} · pays ${nf(c.note_priorites)} · impact attendu ${signe(c.impact_attendu, 2)}</span>
        </summary>
        ${detail}
      </details>`;
  }).join("");

  return `
    <div class="verdict">
      ${verdict}
      <p class="legende">Votre revenu représente ${nf(pc.revenu_en_smic, 2)} SMIC net. Prix du gazole utilisé pour les chiffrages : ${nf(pc.prix_carburant_utilise, 2)} €/L (${esc(pc.prix_carburant_source)}).</p>
      <div class="ctl sep">
        <label for="beta-res">Votre intérêt personnel face au pays<span id="beta-res-label">personnel ${beta} % · pays ${100 - beta} %</span></label>
        <input type="range" id="beta-res" min="0" max="100" step="5" value="${beta}">
      </div>
      <div class="verdict-actions">
        <button type="button" class="btn" id="btn-modifier">Modifier mes réponses</button>
        <button type="button" class="btn" id="btn-partager">Copier le lien de ce résultat</button>
      </div>
      <div class="lien-partage" id="lien-partage" hidden>Copiez ce lien :<input type="text" readonly aria-label="Lien de ce résultat"></div>
      <p class="legende">Le lien rouvre ce résultat dans l'application, chez vous ou chez quiconque l'a installée. Il contient vos réponses en clair.</p>
    </div>
    <div class="resultats">${lignes}</div>`;
}

/* ---------------------------------------------------------- 9. prix */

function brancherMatieres() {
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

  $$(".courbe").forEach((el) => brancherCourbe(el, courbes[Number(el.dataset.k)]));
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

function courbeSvg(points, hausseDefavorable, titre) {
  const { W, H, bas, xs, ys } = geometrie(points);
  const trace = xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join("");
  const aire = `${trace}L${xs.at(-1).toFixed(1)},${bas}L${xs[0].toFixed(1)},${bas}Z`;
  const hausse = points.at(-1)[1] >= points[0][1];
  const couleur = hausse === hausseDefavorable ? "var(--alerte)" : "var(--ok)";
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
function brancherCourbe(el, courbe) {
  const { points, dec, unite } = courbe;
  const { xs, ys } = geometrie(points);
  const svg = $("svg", el);
  const ligne = $(".curseur", el);
  const point = $(".pt-cur", el);
  const lecture = el.nextElementSibling;
  const texteDefaut = lecture ? lecture.textContent : "";

  const bouger = (e) => {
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
    ligne.setAttribute("visibility", "hidden");
    point.setAttribute("visibility", "hidden");
    if (lecture) lecture.textContent = texteDefaut;
  };
  el.addEventListener("pointermove", bouger);
  el.addEventListener("pointerdown", bouger);
  el.addEventListener("pointerleave", cacher);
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

  try {
    const [contexte, themes, candidats, programmes] = await Promise.all([
      api("/api/contexte"), api("/api/themes"), api("/api/candidats"), api("/api/programmes"), chargerGlossaire(),
    ]);
    etat.programmes = programmes;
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
  } catch (e) {
    const zone = $("#erreur-globale");
    zone.innerHTML = erreurHtml(e.message);
    zone.hidden = false;
  }

  const { nom, params } = lireAdresse();
  ouvrir(nom, { params, memoriser: false });
}

document.addEventListener("DOMContentLoaded", demarrer);

"use strict";

/* ==========================================================================
   Ce qui vit tout seul : indicateurs en direct, journal des changements,
   fraîcheur des données, compte à rebours, recherche.

   Ce fichier s'appuie sur les outils de app.js ($, esc, nf, api, ouvrir…).
   Comme lui, il ne calcule rien d'économique : tout vient de l'API.

   Plan :
     1. Fraîcheur     — /api/etat : déclenche les mises à jour dues, affiche où l'on en est
     2. Indicateurs   — tuiles de l'accueil et de la page Situation
     3. Journal       — « Ce qui a changé »
     4. Recherche     — candidats, mesures, mots du glossaire, débats, sections
     5. Branchement
   ========================================================================== */

const PREMIER_TOUR = "2027-04-11";
const INDICATEURS_ACCUEIL = ["taux10", "inflation", "chomage", "pib"];
const SONDAGE_ETAT_MS = 4000;          // pendant une mise à jour
const VERIFICATION_ETAT_MS = 20 * 60 * 1000;   // page laissée ouverte : on repasse voir

const direct = { versionDonnees: null, sondages: 0, minuterie: null, indicateurs: null };

/* ---------------------------------------------------------- 1. fraîcheur */

function ilYA(iso) {
  const minutes = Math.round((Date.now() - dateDe(iso).getTime()) / 60000);
  if (minutes < 2) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  if (minutes < 24 * 60) return `il y a ${Math.round(minutes / 60)} h`;
  return `le ${fmtDateCourt(iso).replace(/ \d{4}$/, "")}`;
}

function afficherFraicheur(e) {
  const bouton = $("#fraicheur");
  const maj = e.indicateurs.derniere_maj || e.prix.derniere_maj;
  let texte, classe = "";
  if (direct.versionDonnees !== null && e.donnees.numero > direct.versionDonnees) {
    texte = "Programmes mis à jour : recharger";
    classe = "nouveau";
    bouton.dataset.action = "recharger";
  } else if (e.en_cours) {
    texte = "Mise à jour en cours…";
    classe = "en-cours";
  } else if (maj) {
    texte = `Chiffres mis à jour ${ilYA(maj)}`;
  } else {
    texte = "Chiffres pas encore collectés";
    classe = "vide";
  }
  bouton.className = `fraicheur ${classe}`.trim();
  $("span", bouton).textContent = texte;
  const heures = e.heures_maj.map((h) => `${h} h`).join(" et ");
  bouton.title = `Mises à jour automatiques à ${heures}, et à l'ouverture de la page. Cliquer pour mettre à jour maintenant.`;
  const phrase = maj
    ? `Mis à jour ${ilYA(maj)}. Prochaine mise à jour automatique à ${heures.replace(" et ", " ou ")}.`
    : `Mise à jour automatique à ${heures}, et à chaque ouverture de la page.`;
  $("#direct-etat").textContent = phrase;
  $("#direct-etat-complet").textContent = phrase;
}

async function verifierEtat() {
  clearTimeout(direct.minuterie);
  let e;
  try { e = await api("/api/etat"); } catch { return; }
  if (direct.versionDonnees === null) direct.versionDonnees = e.donnees.numero;
  afficherFraicheur(e);
  if (e.en_cours && direct.sondages < 45) {
    direct.sondages += 1;
    direct.enCours = true;
    direct.minuterie = setTimeout(verifierEtat, SONDAGE_ETAT_MS);
    return;
  }
  if (direct.enCours) {            // une mise à jour vient de finir : on relit les chiffres
    direct.enCours = false;
    chargerIndicateurs();
    if (!$("#t-matieres").hidden) chargerMatieres();
  }
  direct.sondages = 0;
  direct.minuterie = setTimeout(verifierEtat, VERIFICATION_ETAT_MS);
}

async function forcerMiseAJour() {
  const bouton = $("#fraicheur");
  if (bouton.dataset.action === "recharger") { location.reload(); return; }
  bouton.className = "fraicheur en-cours";
  $("span", bouton).textContent = "Mise à jour en cours…";
  try { await api("/api/etat/rafraichir", { method: "POST" }); } catch { /* le prochain passage dira où l'on en est */ }
  direct.enCours = true;
  direct.sondages = 0;
  direct.minuterie = setTimeout(verifierEtat, 1500);
}

function afficherCompteARebours() {
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  $("#date-du-jour").textContent = jour.charAt(0).toUpperCase() + jour.slice(1);
  const jours = Math.ceil((dateDe(PREMIER_TOUR).getTime() - Date.now()) / 86400000);
  $("#compte-a-rebours").textContent = jours > 1 ? `Premier tour dans ${jours} jours`
    : jours === 1 ? "Premier tour demain" : jours === 0 ? "Premier tour aujourd'hui" : "Premier tour le 11 avril 2027";
}

/* ---------------------------------------------------------- 2. indicateurs */

// « 2026-10 » → octobre 2026 ; « 2026-Q3 » → 3e trimestre 2026 ; « 2026-11-13 » → 13 nov. 2026
function libellePeriode(p) {
  const trimestre = /^(\d{4})-Q(\d)$/.exec(p);
  if (trimestre) return `${trimestre[2] === "1" ? "1er" : trimestre[2] + "e"} trimestre ${trimestre[1]}`;
  if (/^\d{4}-\d{2}$/.test(p)) {
    return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(dateDe(p + "-15"));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return fmtDateCourt(p);
  return p;
}

function petiteCourbe(points, couleur) {
  if (points.length < 2) return "";
  const { W, H, xs, ys } = geometrie(points);
  const trace = xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join("");
  return `<svg class="tuile-courbe" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${trace}" fill="none" style="stroke:${couleur}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

function tuileIndicateur(i) {
  if (!i.disponible) {
    return `<article class="tuile indispo"><h3>${esc(i.nom)}</h3>
      <p class="tuile-val">—</p><p class="tuile-source">Source injoignable pour l'instant${i.erreur ? " : " + esc(court(i.erreur, 70)) : ""}.</p></article>`;
  }
  const dec = i.decimales ?? 1;
  let mouvement = "";
  let couleur = "var(--pale)";
  if (i.ecart !== null && i.ecart !== 0) {
    const mauvais = (i.ecart > 0) === Boolean(i.hausse_defavorable);
    couleur = mauvais ? "var(--alerte)" : "var(--ok)";
    const ampleur = i.type_ecart === "pourcentage" ? `${signe(i.ecart, 1)} %` : `${signe(i.ecart, Math.abs(i.ecart) < 0.1 ? 2 : Math.max(dec, 1))} pt`;
    mouvement = `<span class="tuile-ecart ${mauvais ? "hausse" : "baisse"}">${ampleur}</span>`;
  } else if (i.ecart === 0) {
    mouvement = `<span class="tuile-ecart">stable</span>`;
  }
  const unite = i.unite === "%" ? " %" : ` ${esc(i.unite)}`;
  return `<article class="tuile">
    <h3>${esc(i.nom)}</h3>
    <p class="tuile-val">${nf(i.valeur, dec)}<span>${unite}</span>${mouvement}</p>
    ${petiteCourbe(i.points, couleur)}
    <p class="tuile-source">${esc(libellePeriode(i.periode))}. ${esc(i.origine)}.</p>
    <details><summary>À quoi ça sert</summary><p>${esc(i.explication)}</p></details>
  </article>`;
}

function rendreIndicateurs(d) {
  direct.indicateurs = d.indicateurs;
  const dispo = d.indicateurs.filter((i) => i.disponible);
  const zoneAccueil = $("#direct"), zoneComplete = $("#direct-complet");
  if (!dispo.length) {
    const attente = d.en_cours
      ? "Première collecte en cours : les chiffres arrivent dans quelques secondes."
      : "Les sources ne répondent pas pour l'instant (pas de connexion ?). Le point ci-dessous reste valable ; la prochaine tentative est automatique.";
    zoneAccueil.innerHTML = `<p class="vide">${attente}</p>`;
    zoneComplete.innerHTML = `<p class="vide">${attente}</p>`;
    return;
  }
  const choisis = INDICATEURS_ACCUEIL.map((id) => dispo.find((i) => i.id === id)).filter(Boolean);
  const accueil = (choisis.length >= 3 ? choisis : dispo).slice(0, 4);
  zoneAccueil.innerHTML = accueil.map(tuileIndicateur).join("");
  zoneComplete.innerHTML = d.indicateurs.map(tuileIndicateur).join("");
}

async function chargerIndicateurs() {
  try { rendreIndicateurs(await api("/api/indicateurs")); }
  catch (e) { $("#direct").innerHTML = erreurHtml(e.message); }
  chargerTickerAccueil();
}

/* ---------------------------------------------------------- bande défilante de l'accueil */

// L'essentiel, dans cet ordre : taux et inflation d'abord, puis les marchés, puis la pompe et le panier.
const TICKER_INDICATEURS = ["inflation", "taux10", "ecart_allemagne", "taux_bce", "chomage", "pib", "dette", "cac40", "eurusd"];
// Noms courts : la bande doit se lire d'un coup d'œil.
const NOMS_COURTS = { inflation: "Inflation", taux10: "Taux à 10 ans", ecart_allemagne: "Écart avec l'Allemagne",
  taux_bce: "Taux BCE", chomage: "Chômage", pib: "Croissance", dette: "Dette publique", cac40: "CAC 40",
  eurusd: "Euro en dollars", brent: "Pétrole Brent", gaz: "Gaz (TTF)" };
const TICKER_CARBURANTS = ["gazole", "e10"];
const TICKER_MATIERES = ["brent", "gaz"];
const TICKER_PRODUITS = ["baguette"];

function sensPeriode(p) {
  if (/^\d{4}-Q\d$/.test(p)) return "sur un trimestre";
  if (/^\d{4}-\d{2}$/.test(p)) return "sur un mois";
  return "dernière séance";
}

async function chargerTickerAccueil() {
  const [matieres, conso] = await Promise.all([
    api("/api/matieres?periode=1m").catch(() => null),
    api("/api/conso").catch(() => null),
  ]);
  const items = [];

  (direct.indicateurs || []).length && TICKER_INDICATEURS.forEach((id) => {
    const i = direct.indicateurs.find((x) => x.id === id && x.disponible);
    if (!i) return;
    const dec = i.decimales ?? 1;
    const unite = i.unite === "points" ? "" : i.unite === "%" ? " %" : ` ${i.unite}`;
    items.push({
      nom: NOMS_COURTS[id] || i.nom, val: `${nf(i.valeur, dec)}${unite}`,
      v: i.ecart, pts: i.type_ecart !== "pourcentage",
      dec: i.ecart !== null && Math.abs(i.ecart) < 0.1 ? 2 : 1,
      defav: i.hausse_defavorable, lib: sensPeriode(i.periode),
    });
  });

  if (matieres) {
    matieres.carburants.filter((c) => TICKER_CARBURANTS.includes(c.id)).forEach((c) =>
      items.push({ nom: `${c.nom} à la pompe`, val: `${nf(c.prix, 3)} €/L`, v: c.var_30j, lib: c.var_30j === null ? "" : "sur 30 jours" }));
    TICKER_MATIERES.forEach((id) => {
      const s = matieres.series.find((x) => x.id === id && x.disponible);
      if (s) items.push({ nom: NOMS_COURTS[id] || s.nom, val: `${nf(s.dernier, s.decimales)} ${s.unite}`, v: s.var_1m, defav: s.hausse_defavorable, lib: "sur un mois" });
    });
  }
  if (conso) {
    TICKER_PRODUITS.forEach((id) => {
      const p = conso.produits.find((x) => x.id === id && x.disponible);
      if (p) items.push({ nom: p.nom, val: `${nf(p.prix, 2)} €`, v: p.var_1a, lib: "sur un an" });
    });
  }
  remplirTicker($("#ticker-accueil"), items);
}

/* ---------------------------------------------------------- 3. journal */

const TYPES_JOURNAL = { programme: "Programme", candidat: "Candidature", contexte: "Économie", outil: "Outil" };

async function chargerJournal() {
  const zone = $("#journal");
  try {
    const j = await api("/api/journal?limite=5");
    zone.innerHTML = j.entrees.map((e) => {
      const c = e.candidat ? candidat(e.candidat) : null;
      const corps = `<span class="journal-date">${esc(fmtDateCourt(e.date).replace(/ \d{4}$/, ""))}</span>
        <span class="journal-type t-${esc(e.type)}">${TYPES_JOURNAL[e.type] || ""}</span>
        <strong>${esc(e.titre)}</strong><span class="journal-detail">${esc(e.detail)}</span>`;
      return c
        ? `<button type="button" class="journal-ligne" data-candidat="${esc(c.id)}" data-date="${esc(e.date)}">${corps}</button>`
        : `<div class="journal-ligne" data-date="${esc(e.date)}">${corps}</div>`;
    }).join("") || `<p class="vide">Aucun changement enregistré.</p>`;
  } catch (e) {
    zone.innerHTML = erreurHtml(e.message);
  }
}

/* ---------------------------------------------------------- 4. recherche */

const sansAccent = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const SECTIONS_RECHERCHE = [
  ["accueil", "Accueil", "accueil"], ["situation", "La situation économique", "situation"],
  ["programmes", "Les programmes des candidats", "programmes"], ["histoire", "Histoire des partis et des candidats", "histoire"],
  ["classement", "Le classement et vos priorités", "classement"], ["profil", "Mon profil : ce qui change pour moi", "profil"],
  ["sondages", "Les sondages : intentions de vote, évolutions, projection", "sondages"], ["debattre", "Débattre et se rencontrer", "debattre"], ["matieres", "Les prix : carburants, énergie, alimentation", "prix"],
  ["methode", "La méthode", "methode"],
];

function indexRecherche() {
  const entrees = SECTIONS_RECHERCHE.map(([id, titre, icone]) =>
    ({ genre: "Section", titre, icone, aller: () => ouvrir(id) }));
  etat.candidats.forEach((c) => {
    const versFiche = () => ouvrir("programmes", { params: new URLSearchParams({ c: c.id }) });
    entrees.push({ genre: "Candidat", titre: c.nom, detail: c.parti, candidat: c, aller: versFiche });
    c.mesures.forEach((m) => entrees.push({ genre: "Mesure", titre: m.titre, detail: c.nom, candidat: c, aller: versFiche }));
  });
  (debatsEtat.sujets || []).forEach((s) => entrees.push({
    genre: "Débat", titre: s.affirmation, icone: "debattre",
    aller: () => ouvrir("debattre", { params: new URLSearchParams({ d: s.id }) }),
  }));
  etat.glossaire.forEach((g) => entrees.push({ genre: "Mot", titre: g.terme, detail: g.definition, mots: g.formes.join(" ") }));
  (direct.indicateurs || []).forEach((i) => entrees.push({
    genre: "Indicateur", titre: i.nom, detail: i.explication, icone: "situation", aller: () => ouvrir("situation"),
  }));
  entrees.forEach((e) => { e.cle = sansAccent(`${e.titre} ${e.detail || ""} ${e.mots || ""}`); e.cleTitre = sansAccent(e.titre); });
  return entrees;
}

function rendreRecherche() {
  const saisie = sansAccent($("#recherche-saisie").value.trim());
  const liste = $("#recherche-resultats");
  const index = indexRecherche();
  let resultats;
  if (!saisie) {
    resultats = index.filter((e) => e.genre === "Section");
  } else {
    const mots = saisie.split(/\s+/);
    resultats = index.filter((e) => mots.every((m) => e.cle.includes(m)))
      .sort((a, b) => (b.cleTitre.includes(mots[0]) - a.cleTitre.includes(mots[0])))
      .slice(0, 30);
  }
  direct.resultats = resultats;
  direct.choisi = 0;
  if (!resultats.length) {
    liste.innerHTML = `<li class="vide">Rien trouvé pour « ${esc($("#recherche-saisie").value)} ». Essayez un mot plus court : retraite, SMIC, TVA, dette.</li>`;
    return;
  }
  liste.innerHTML = resultats.map((e, i) => {
    const marque = e.candidat ? pastille(e.candidat, "petit")
      : `<svg class="ico"><use href="#i-${e.icone || "methode"}"/></svg>`;
    const detail = e.detail ? `<small>${esc(e.genre === "Mot" ? e.detail : court(e.detail, 90))}</small>` : "";
    return `<li role="option" data-i="${i}" aria-selected="${i === 0}" class="${e.aller ? "" : "sans-lien"}">
      ${marque}<span><b>${esc(e.titre)}</b>${detail}</span><em>${e.genre}</em></li>`;
  }).join("");
}

function choisirResultat(i) {
  const e = direct.resultats && direct.resultats[i];
  if (!e || !e.aller) return;
  $("#recherche").close();
  e.aller();
}

function ouvrirRecherche() {
  const fenetre = $("#recherche");
  if (fenetre.open) return;
  $("#recherche-saisie").value = "";
  rendreRecherche();
  fenetre.showModal();
  // Sur téléphone, le clavier ne s'ouvre pas tout seul : la liste sert d'abord de menu.
  if (window.matchMedia("(min-width: 861px)").matches) $("#recherche-saisie").focus();
  else $("#recherche-resultats").focus?.();
}

function brancherRecherche() {
  document.addEventListener("click", (e) => { if (e.target.closest("[data-ouvrir-recherche]")) ouvrirRecherche(); });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ouvrirRecherche(); }
  });
  const fenetre = $("#recherche"), liste = $("#recherche-resultats");
  $("#recherche-saisie").addEventListener("input", rendreRecherche);
  liste.addEventListener("click", (e) => { const li = e.target.closest("li[data-i]"); if (li) choisirResultat(Number(li.dataset.i)); });
  fenetre.addEventListener("keydown", (e) => {
    const n = (direct.resultats || []).length;
    if (!n) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      direct.choisi = (direct.choisi + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
      $$("li[data-i]", liste).forEach((li, i) => {
        li.setAttribute("aria-selected", i === direct.choisi);
        if (i === direct.choisi) li.scrollIntoView({ block: "nearest" });
      });
    } else if (e.key === "Enter") {
      e.preventDefault();
      choisirResultat(direct.choisi);
    }
  });
  // Un clic sur le fond sombre ferme la fenêtre (valable pour toutes les fenêtres de la page).
  $$("dialog").forEach((d) => {
    d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-fermer]")) d.close(); });
  });
}

/* ---------------------------------------------------------- 5. branchement */

// Appelé avant le chargement des données : uniquement des écouteurs.
function brancherDirect() {
  brancherRecherche();
  $("#fraicheur").addEventListener("click", forcerMiseAJour);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-aller]");
    if (b) {
      ouvrir(b.dataset.aller, { params: b.dataset.mode ? new URLSearchParams({ mode: b.dataset.mode }) : null });
      return;
    }
    const ligne = e.target.closest(".journal-ligne[data-candidat]");
    if (ligne) ouvrir("programmes", { params: new URLSearchParams({ c: ligne.dataset.candidat }) });
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) verifierEtat(); });
  afficherCompteARebours();
}

// Appelé une fois les candidats chargés.
function demarrerDirect() {
  chargerJournal();
  chargerIndicateurs();
  chargerDebats().catch(() => { /* la recherche se passera des débats */ });
  verifierEtat();
}

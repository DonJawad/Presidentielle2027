"use strict";

/* ==========================================================================
   Comparateur économique 2027 — logique du navigateur.

   Règle de partage : aucun calcul économique ici. Les notes, les euros et les
   pondérations sont calculés par Python et arrivent par l'API (/api/...).
   Ce fichier demande des données, les met en forme, et gère les interactions.

   Plan du fichier :
     1. Outils      — échappement, formats français, appels API
     2. Onglets     — navigation, ancre dans l'URL
     3. Situation   — chiffres clés + graphique de dette
     4. Programmes  — sélecteur de candidat + fiche détaillée
     5. Classement  — curseurs de pondération + palmarès animé
     6. Profil      — formulaire, profils types, verdict personnalisé
     7. Matières    — cartes de prix, courbes interactives, rafraîchissement
     8. Méthode     — tableau des thèmes
     9. Démarrage
   ========================================================================== */

/* ---------------------------------------------------------- 1. outils */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const ONGLETS = ["situation", "programmes", "classement", "profil", "matieres", "methode"];
const PRIORITES_MAX = 3;
const SEUIL_ECART_SIGNIFICATIF = 0.5;   // en dessous, on refuse de désigner un vainqueur

const etat = {
  themes: [], candidats: [], contexte: null,
  poids: {}, alpha: 0.5, requeteClassement: 0,
  options: null, profilsTypes: [], dernierProfil: null,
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
    throw new Error("Impossible de joindre le serveur. Lancez « uvicorn backend.main:app --reload » dans le dossier du projet, puis ouvrez http://127.0.0.1:8000 (et non le fichier index.html directement).");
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

/* ---------------------------------------------------------- 2. onglets */

function ouvrir(nom, memoriser = true) {
  if (!ONGLETS.includes(nom)) nom = "situation";
  $$(".tabs button").forEach((b) => {
    const actif = b.dataset.tab === nom;
    b.setAttribute("aria-selected", actif);
    b.tabIndex = actif ? 0 : -1;
  });
  ONGLETS.forEach((o) => { $("#t-" + o).hidden = o !== nom; });
  if (memoriser) history.replaceState(null, "", "#" + nom);

  // Si l'on a déjà dépassé le titre, on recale la vue juste sous celui-ci.
  const tete = $(".masthead");
  const basTete = tete.offsetTop + tete.offsetHeight;
  if (window.scrollY > basTete) window.scrollTo({ top: basTete });

  if (nom === "profil") initialiserProfil();
  if (nom === "matieres") chargerMatieres();
}

function brancherOnglets() {
  const liste = $(".tabs-inner");
  liste.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) ouvrir(b.dataset.tab);
  });
  liste.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const boutons = $$(".tabs button");
    const i = boutons.indexOf(document.activeElement);
    if (i < 0) return;
    const j = (i + (e.key === "ArrowRight" ? 1 : -1) + boutons.length) % boutons.length;
    boutons[j].focus();
    ouvrir(boutons[j].dataset.tab);
  });
  window.addEventListener("hashchange", () => ouvrir(location.hash.slice(1), false));
}

/* ---------------------------------------------------------- 3. situation */

function rendreSituation() {
  const c = etat.contexte;
  $("#stamp").textContent = `Données arrêtées au ${fmtDate(c.date_arrete)}`;
  $("#chiffres").innerHTML = c.chiffres.map((f) => `
    <div class="fig"><span class="n">${esc(f.valeur)}</span>
    <span class="l">${esc(f.libelle)}</span><span class="d">${esc(f.detail)}</span></div>`).join("");
  $("#chiffres-source").textContent = "Sources : " + c.sources;
  $("#graphe-dette").innerHTML = grapheDette(c.dette_pib);
}

function grapheDette(points) {
  const W = 640, H = 240, m = { g: 46, d: 12, h: 26, b: 30 };
  const bas = 100;
  const haut = Math.ceil((Math.max(...points.map((p) => p.valeur)) + 3) / 5) * 5;
  const iw = W - m.g - m.d, ih = H - m.h - m.b;
  const y = (v) => m.h + ih * (1 - (v - bas) / (haut - bas));
  const largeur = (iw / points.length) * 0.5;

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Dette publique en pourcentage du PIB, de ${points[0].annee} à ${points.at(-1).annee}">`;
  for (let v = bas; v <= haut; v += 5) {
    svg += `<line x1="${m.g}" x2="${W - m.d}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--rule-soft)" stroke-width="1"/>`
         + `<text x="${m.g - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" style="fill:var(--ink-faint);font-family:var(--sans)">${v} %</text>`;
  }
  points.forEach((p, i) => {
    const cx = m.g + (iw * (i + 0.5)) / points.length;
    const top = y(p.valeur);
    svg += `<rect x="${cx - largeur / 2}" y="${top}" width="${largeur}" height="${y(bas) - top}" style="fill:var(--signal);opacity:${p.prevision ? 0.38 : 1}"/>`
         + `<text x="${cx}" y="${top - 7}" text-anchor="middle" font-size="12.5" font-weight="600" style="fill:var(--ink);font-family:var(--sans)">${nf(p.valeur)} %</text>`
         + `<text x="${cx}" y="${H - 9}" text-anchor="middle" font-size="12" style="fill:var(--ink-soft);font-family:var(--sans)">${p.annee}</text>`;
  });
  return svg + "</svg>";
}

/* ---------------------------------------------------------- 4. programmes */

function rendrePuces() {
  const zone = $("#chips");
  zone.innerHTML = etat.candidats.map((c) => `
    <button type="button" class="chip" role="radio" aria-checked="false" data-id="${esc(c.id)}">
      <span class="swatch" style="background:${esc(c.couleur)}"></span>${esc(c.nom)}
    </button>`).join("");
  zone.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (b) choisirCandidat(b.dataset.id);
  });
}

function choisirCandidat(id) {
  $$(".chip").forEach((b) => b.setAttribute("aria-checked", b.dataset.id === id));
  const c = etat.candidats.find((x) => x.id === id);
  if (!c) return;

  const mesures = c.mesures.map((m) => `
    <div class="msr"><h4>${esc(m.titre)}</h4><p>${esc(m.explication)}</p>
    <p class="you">${esc(m.pour_vous)}</p></div>`).join("");

  const notes = etat.themes.map((t) => {
    const [interet, faisab] = c.scores[t.id];
    return `<div class="srow"><span class="t">${esc(t.nom)}</span>
      <span class="v">${interet} · ${faisab}</span>
      <div class="bars">
        <div class="bar int" title="Intérêt pour les Français"><i style="width:${interet * 5}%"></i></div>
        <div class="bar fai" title="Faisabilité"><i style="width:${faisab * 5}%"></i></div>
      </div></div>`;
  }).join("");

  $("#panel").innerHTML = `
    <div class="panel-top" style="border-top-color:${esc(c.couleur)}">
      <p class="pname">${esc(c.nom)}</p>
      <p class="pparty">${esc(c.parti)}</p>
      ${c.remarque ? `<p class="premarque">${esc(c.remarque)}</p>` : ""}
      <p class="pline">${esc(c.ligne)}</p>
    </div>
    <div class="panel-body">
      ${mesures}
      <p class="blocklabel">Deux lectures</p>
      <div class="reading"><b>Lecture keynésienne</b>${esc(c.lecture_keynes)}</div>
      <div class="reading"><b>Lecture néoclassique</b>${esc(c.lecture_neo)}</div>
      <p class="blocklabel">Ce qui coince</p>
      <p class="reading">${esc(c.friction)}</p>
      <p class="blocklabel">Notes par sujet, sur 20 : intérêt pour les Français (bleu) · faisabilité (orange)</p>
      ${notes}
    </div>`;
}

/* ---------------------------------------------------------- 5. classement */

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
    $("#rank").innerHTML = `<p class="rank-empty">Donnez un poids à au moins un sujet pour obtenir un classement.</p>`;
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
  if ($$(".rk", boite).length !== liste.length) {
    boite.innerHTML = liste.map((l) => `
      <div class="rk" data-id="${esc(l.id)}">
        <span class="pos"></span><span class="who"></span><span class="sc"></span>
        <div class="track"><i style="width:0;background:${esc(l.couleur)}"></i></div>
      </div>`).join("");
  }
  liste.forEach((l, i) => {
    const ligne = $(`.rk[data-id="${l.id}"]`, boite);
    $(".pos", ligne).textContent = i + 1;
    $(".who", ligne).innerHTML = `${esc(l.nom)}<em>${esc(l.parti)}</em>`;
    $(".sc", ligne).textContent = nf(l.note);
    boite.appendChild(ligne);   // réordonne sans recréer : les barres s'animent
    requestAnimationFrame(() => { $(".track i", ligne).style.width = `${(l.note / 20) * 100}%`; });
  });
}

/* ---------------------------------------------------------- 6. profil */

async function initialiserProfil() {
  if (etat.options) return;
  try {
    const [options, types] = await Promise.all([api("/api/profil/options"), api("/api/profils-types")]);
    etat.options = options;
    etat.profilsTypes = types;

    // Le formulaire est construit depuis le serveur : ajouter une CSP dans
    // modeles.py suffit à la faire apparaître ici.
    for (const [champ, valeurs] of Object.entries(options.options)) {
      const select = $("#f-" + champ);
      if (!select) continue;
      select.innerHTML = Object.entries(valeurs)
        .map(([v, libelle]) => `<option value="${esc(v)}">${esc(libelle)}</option>`).join("");
    }
    $("#f-priorites").innerHTML = options.themes.map((t) => `
      <label><input type="checkbox" name="priorites" value="${esc(t.id)}"> <span>${esc(t.nom)}</span></label>`).join("");
    $("#beta").value = Math.round(options.beta_defaut * 100);
    majBeta();

    $("#presets").innerHTML = types.map((p) => `
      <button type="button" class="preset" role="radio" aria-checked="false" data-id="${esc(p.id)}">
        ${esc(p.nom)}<small>${esc(p.description)}</small>
      </button>`).join("");

    brancherProfil();
    choisirProfilType(types[0].id);
  } catch (e) {
    etat.options = null;   // permet de réessayer au prochain passage sur l'onglet
    $("#profil-resultat").innerHTML = erreurHtml(e.message);
  }
}

function brancherProfil() {
  const form = $("#form-profil");
  $("#presets").addEventListener("click", (e) => {
    const b = e.target.closest(".preset");
    if (b) choisirProfilType(b.dataset.id);
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); calculerProfil(); });
  form.addEventListener("input", (e) => {
    if (e.target.id === "beta") return;
    $$(".preset").forEach((b) => b.setAttribute("aria-checked", "false"));
  });
  $("#f-priorites").addEventListener("change", limiterPriorites);
  $("#beta").addEventListener("input", () => {
    majBeta();
    if (etat.dernierProfil) recalculerProfilDiffere();
  });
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

function choisirProfilType(id) {
  const type = etat.profilsTypes.find((p) => p.id === id);
  if (!type) return;
  $$(".preset").forEach((b) => b.setAttribute("aria-checked", b.dataset.id === id));
  const form = $("#form-profil");
  for (const [champ, valeur] of Object.entries(type.profil)) {
    if (champ === "priorites") continue;
    const el = form.elements.namedItem(champ);
    if (el) el.value = valeur ?? "";
  }
  $$("#f-priorites input").forEach((c) => {
    c.disabled = false;
    c.checked = (type.profil.priorites || []).includes(c.value);
  });
  limiterPriorites();
  calculerProfil();
}

function lireFormulaire() {
  const form = $("#form-profil");
  const val = (n) => form.elements.namedItem(n).value;
  const nombre = (n) => { const v = val(n).trim(); return v === "" ? null : Number(v); };

  const manquants = [];
  if (nombre("age") === null) manquants.push("votre âge");
  if (nombre("revenu_net") === null) manquants.push("votre revenu net mensuel");
  if (manquants.length) throw new Error(`Indiquez ${manquants.join(" et ")}.`);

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

async function calculerProfil() {
  const err = $("#form-err");
  err.hidden = true;
  let profil;
  try {
    profil = lireFormulaire();
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    return;
  }
  etat.dernierProfil = profil;
  await envoyerProfil(profil);
}

const recalculerProfilDiffere = debounce(() => envoyerProfil(etat.dernierProfil), 150);

async function envoyerProfil(profil) {
  const zone = $("#profil-resultat");
  try {
    const r = await api("/api/profil", {
      method: "POST",
      body: JSON.stringify({ profil, beta: Number($("#beta").value) / 100 }),
    });
    zone.innerHTML = rendreResultatProfil(r);
  } catch (e) {
    zone.innerHTML = erreurHtml(e.message);
  }
}

function rendreResultatProfil(r) {
  const [p1, p2] = r.resultats;
  const serre = r.ecart_premier_second !== null && r.ecart_premier_second < SEUIL_ECART_SIGNIFICATIF;
  const pc = r.profil_calcule;

  const moteurs = p1.detail.filter((l) => l.attendu > 0).slice(0, 2).map((l) => l.mesure.toLowerCase());
  const pourquoi = moteurs.length
    ? `<p>Ce qui pèse le plus en sa faveur dans votre cas : ${esc(moteurs.join(", et "))}.</p>`
    : `<p>Aucune mesure de ce programme ne vous touche directement : il arrive en tête grâce à vos priorités pour le pays.</p>`;

  const verdict = serre
    ? `<p class="big">Pas de vainqueur net</p>
       <p>${esc(p1.nom)} (${nf(p1.note_finale, 2)}) et ${esc(p2.nom)} (${nf(p2.note_finale, 2)}) ne sont séparés que de ${nf(r.ecart_premier_second, 2)} point : trop peu pour les départager. Le détail des mesures ci-dessous est bien plus parlant que le classement lui-même.</p>`
    : `<p class="big">${esc(p1.nom)} arrive en tête</p>
       <p>${nf(p1.note_finale, 1)} sur 20, devant ${esc(p2.nom)} (${nf(p2.note_finale, 1)}).</p>${pourquoi}`;

  const contexteCalcul = `<p class="caption">Votre revenu représente ${nf(pc.revenu_en_smic, 2)} SMIC net.
    Prix du gazole utilisé pour les chiffrages : ${nf(pc.prix_carburant_utilise, 2)} €/L (${esc(pc.prix_carburant_source)}).</p>`;

  const lignes = r.resultats.map((c, i) => {
    const detail = c.detail.length
      ? c.detail.map((l) => `
          <div class="lev ${l.attendu > 0 ? "plus" : "moins"}">
            <b>${esc(l.mesure)}</b>
            <span class="calc">${signe(l.points, 0)} point${Math.abs(l.points) > 1 ? "s" : ""} × ${Math.round(l.probabilite * 100)} % de chances d'être appliquée = ${signe(l.attendu, 2)}</span>
            <span class="eur">${esc(l.raisons.join(" "))}</span>
            ${l.chiffrage ? `<span class="eur"><strong>${esc(l.chiffrage.libelle)}</strong></span>` : ""}
            ${l.note ? `<span class="nt">${esc(l.note)}</span>` : ""}
          </div>`).join("")
      : `<p class="vide">Aucune mesure de ce programme ne touche directement votre situation.</p>`;
    return `
      <details class="res"${i === 0 ? " open" : ""}>
        <summary>
          <span class="pos">${i + 1}</span>
          <span class="who">${esc(c.nom)}</span>
          <span class="sc">${nf(c.note_finale)}</span>
          <span class="sub">personnel ${nf(c.note_perso)} · pays ${nf(c.note_priorites)} · impact attendu ${signe(c.impact_attendu, 2)}</span>
        </summary>
        ${detail}
      </details>`;
  }).join("");

  return `
    <div class="verdict">${verdict}${contexteCalcul}</div>
    <p class="legend3"><span>Note finale sur 20</span><span>personnel : effet sur votre situation</span><span>pays : vos priorités nationales</span></p>
    <div class="rank">${lignes}</div>`;
}

/* ---------------------------------------------------------- 7. matières premières */

function brancherMatieres() {
  $(".periodes").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-p]");
    if (!b) return;
    etat.periode = b.dataset.p;
    majPeriode();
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
  majPeriode();
}

function majPeriode() {
  $$(".periodes button").forEach((b) => b.setAttribute("aria-checked", b.dataset.p === etat.periode));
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

// Vert ou orange selon que la variation soulage ou pèse sur le budget des ménages.
function variation(libelle, v, hausseDefavorable) {
  if (v === null || v === undefined) return "";
  const classe = v === 0 ? "" : (v > 0) === hausseDefavorable ? "up" : "down";
  return `<span class="${classe}">${libelle} ${signe(v, 1)} %</span>`;
}

function rendreMatieres(d) {
  $("#mat-statut").textContent = texteStatut(d);
  const courbes = [];   // index partagé entre le HTML généré et le branchement des curseurs

  // --- à la pompe
  let pompe;
  if (d.carburants.length) {
    pompe = d.carburants.map((c) => {
      const k = courbes.push({ points: c.points, dec: 3, unite: "€/L" }) - 1;
      const graphe = c.jours_historique >= 2
        ? `<div class="courbe" data-k="${k}">${courbeSvg(c.points, true, `Évolution du prix du ${c.nom}`)}</div>
           <p class="lecture">${c.jours_historique} jours collectés</p>`
        : `<p class="caption">Historique en construction : ${c.jours_historique} jour collecté. Il s'enrichit à chaque collecte quotidienne.</p>`;
      return `
        <div class="card">
          <h3>${esc(c.nom)}</h3>
          <div class="val">${nf(c.prix, 3)}<span class="unit">€/L</span></div>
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
    <h2 class="h2 famille">${esc(f.nom)}</h2>
    <div class="cards">${f.series.map((s) => carteSerie(s, courbes)).join("")}</div>`).join("");

  $$(".courbe").forEach((el) => brancherCourbe(el, courbes[Number(el.dataset.k)]));
}

function carteSerie(s, courbes) {
  if (!s.disponible) {
    return `
      <div class="card">
        <h3>${esc(s.nom)}</h3>
        <p class="indispo">Données indisponibles${s.erreur ? ` : ${esc(court(s.erreur))}` : " pour le moment"}.</p>
        <p class="impact">${esc(s.impact)}</p>
      </div>`;
  }
  const k = courbes.push({ points: s.points, dec: s.decimales, unite: s.unite }) - 1;
  return `
    <div class="card">
      <h3>${esc(s.nom)}</h3>
      <div class="val">${nf(s.dernier, s.decimales)}<span class="unit">${esc(s.unite)}</span></div>
      <div class="vars">
        ${variation("1 j", s.var_1j, s.hausse_defavorable)}
        ${variation("1 mois", s.var_1m, s.hausse_defavorable)}
        ${variation("1 an", s.var_1a, s.hausse_defavorable)}
      </div>
      <div class="courbe" data-k="${k}">${courbeSvg(s.points, s.hausse_defavorable, `Évolution du cours : ${s.nom}`)}</div>
      <p class="lecture">Au ${fmtDateCourt(s.date)} · plus bas ${nf(s.min_periode, s.decimales)} · plus haut ${nf(s.max_periode, s.decimales)}</p>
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
  const couleur = hausse === hausseDefavorable ? "var(--warn)" : "var(--ok)";
  return `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titre)}">
      <path d="${aire}" style="fill:${couleur};opacity:.1"/>
      <path d="${trace}" fill="none" style="stroke:${couleur}" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${xs.at(-1)}" cy="${ys.at(-1)}" r="3" style="fill:${couleur}"/>
      <line class="curseur" x1="0" x2="0" y1="0" y2="${H}" style="stroke:var(--ink-faint)" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>
      <circle class="pt-cur" r="3.5" style="fill:var(--ink)" visibility="hidden"/>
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

/* ---------------------------------------------------------- 8. méthode */

function rendreMethode() {
  $("#table-themes").innerHTML = `
    <thead><tr><th>Sujet</th><th>Poids par défaut</th><th>Pourquoi ce poids</th></tr></thead>
    <tbody>${etat.themes.map((t) => `
      <tr><td>${esc(t.nom)}</td><td>${t.poids_defaut} %</td><td>${esc(t.justification)}</td></tr>`).join("")}
    </tbody>`;
}

/* ---------------------------------------------------------- 9. démarrage */

async function demarrer() {
  brancherOnglets();
  brancherMatieres();
  ouvrir(location.hash.slice(1) || "situation", false);

  try {
    const [contexte, themes, candidats] = await Promise.all([
      api("/api/contexte"), api("/api/themes"), api("/api/candidats"),
    ]);
    etat.contexte = contexte;
    etat.themes = themes;
    etat.candidats = candidats;

    rendreSituation();
    rendrePuces();
    choisirCandidat(candidats[0].id);
    rendreCurseurs();
    appliquerPoids(poidsParDefaut());
    rendreMethode();
  } catch (e) {
    const zone = $("#erreur-globale");
    zone.innerHTML = erreurHtml(e.message);
    zone.hidden = false;
  }
}

document.addEventListener("DOMContentLoaded", demarrer);

"use strict";

/* ==========================================================================
   Onglet « Débattre » : se placer, lire les deux camps, se replacer ;
   proposer ou rejoindre une rencontre ; animer un débat autour d'une table.

   S'appuie sur les outils de app.js ($, esc, api, ouvrir, candidat, pastille…).

   Plan :
     1. Identité      — identifiant anonyme du navigateur, pseudo retenu
     2. Liste         — les affirmations
     3. Un débat      — la ligne, les arguments, le replacement
     4. Rencontres    — liste, inscription, proposition
     5. Animation     — écran plein cadre : placement, parole chronométrée, bilan
     6. Branchement
   ========================================================================== */

const LIBELLES_POSITION = ["Pas d'accord", "Plutôt pas d'accord", "Partagé", "Plutôt d'accord", "D'accord"];
const debatsEtat = { sujets: null, charte: [], vue: "sujets", ouvert: null, modeRencontres: "", modeFormulaire: "en_vrai", anim: null };

/* ---------------------------------------------------------- 1. identité */

// Un identifiant tiré au hasard, gardé dans ce navigateur. Il ne dit rien de la personne.
function participant() {
  let id = null;
  try { id = localStorage.getItem("participant"); } catch { /* navigation privée */ }
  if (!id || id.length < 16) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + String(Date.now())) + "-p";
    try { localStorage.setItem("participant", id); } catch { debatsEtat.identifiantVolatile = id; }
  }
  return debatsEtat.identifiantVolatile || id;
}

const apiDebat = (chemin, options = {}) => api(chemin, {
  ...options, headers: { "Content-Type": "application/json", "X-Participant": participant() },
});
const envoyer = (chemin, corps, methode = "POST") =>
  apiDebat(chemin, { method: methode, body: corps === undefined ? undefined : JSON.stringify(corps) });

function pseudoRetenu() { try { return localStorage.getItem("pseudo") || ""; } catch { return ""; } }
function retenirPseudo(p) { try { localStorage.setItem("pseudo", p); } catch { /* tant pis */ } }

const nomTheme = (id) => (etat.themes.find((t) => t.id === id) || {}).nom || "";
const pluriel = (n, mot, motPluriel = mot + "s") => `${n} ${n > 1 ? motPluriel : mot}`;

/* ---------------------------------------------------------- 2. liste */

async function chargerDebats() {
  const d = await apiDebat("/api/debats");
  debatsEtat.sujets = d.sujets;
  debatsEtat.charte = d.charte;
  return d;
}

function rendreListeDebats() {
  $("#charte").innerHTML = debatsEtat.charte.map((l) => `<li>${esc(l)}</li>`).join("");
  $("#liste-debats").innerHTML = debatsEtat.sujets.map((s) => {
    const p = s.ma_position;
    const etatPerso = !p ? "À vous de vous placer"
      : p.apres ? `Vous : ${LIBELLES_POSITION[p.apres - 1].toLowerCase()}`
      : `Vous : ${LIBELLES_POSITION[p.avant - 1].toLowerCase()}. Reste à vous replacer`;
    return `<button type="button" class="debat-carte ${p ? "place" : ""}" data-debat="${esc(s.id)}">
      <span class="debat-theme">${esc(nomTheme(s.theme))}</span>
      <strong>${esc(s.affirmation)}</strong>
      <span class="debat-pied"><span>${s.participants ? pluriel(s.participants, "participant") : "Personne encore"}${s.arguments ? `, ${pluriel(s.arguments, "argument")}` : ""}</span><em>${etatPerso}</em></span>
    </button>`;
  }).join("");
}

/* ---------------------------------------------------------- 3. un débat */

/* La ligne : cinq arrêts de « pas d'accord » à « d'accord ». Tant que l'on ne
   s'est pas placé, elle est vide : on ne voit pas où sont les autres. */
function ligneHtml(nom, { choisi = null, repartition = null, actif = true, legende = "" } = {}) {
  const max = repartition ? Math.max(1, ...repartition) : 1;
  const arrets = LIBELLES_POSITION.map((lib, i) => {
    const n = repartition ? repartition[i] : 0;
    const points = repartition
      ? `<span class="pile" style="--h:${Math.round((n / max) * 100)}%" aria-hidden="true"></span><span class="compte">${n}</span>` : "";
    return `<button type="button" class="arret ${choisi === i + 1 ? "moi" : ""}" data-ligne="${nom}" data-position="${i + 1}"
      ${actif ? "" : "disabled"} aria-pressed="${choisi === i + 1}">${points}<i aria-hidden="true"></i><span class="arret-lib">${lib}</span></button>`;
  }).join("");
  return `<div class="ligne ${repartition ? "devoilee" : ""}" role="group" aria-label="${esc(legende)}">${arrets}</div>`;
}

function argumentHtml(a) {
  const actions = a.de_moi
    ? `<button type="button" class="lien discret" data-supprimer-argument="${a.id}">Supprimer</button>`
    : `<button type="button" class="reflechir ${a.j_ai_reagi ? "actif" : ""}" data-reflechir="${a.id}" aria-pressed="${a.j_ai_reagi}">M'a fait réfléchir${a.reflechir ? ` <b>${a.reflechir}</b>` : ""}</button>
       <button type="button" class="lien discret" data-signaler-argument="${a.id}">Signaler</button>`;
  return `<li class="argument"><p>${esc(a.texte)}</p>
    <div class="argument-pied"><span>${esc(a.pseudo)}${a.de_moi ? " (vous)" : ""}${a.de_moi && a.reflechir ? ` · a fait réfléchir ${pluriel(a.reflechir, "personne")}` : ""}</span>${actions}</div></li>`;
}

function colonneCamp(s, camp, enPremier) {
  const liste = s.liste_arguments.filter((a) => a.camp === camp);
  const titre = camp === "pour" ? "Ceux qui sont d'accord" : "Ceux qui ne sont pas d'accord";
  return `<section class="camp camp-${camp}">
    <h3>${titre}${enPremier ? `<span>à lire en premier</span>` : ""}</h3>
    <p class="camp-resume">${esc(s[camp])}</p>
    <ul>${liste.map(argumentHtml).join("") || `<li class="vide">Aucun argument écrit pour l'instant.</li>`}</ul>
  </section>`;
}

function bilanHtml(s) {
  const p = s.ma_position;
  const ecart = p.apres - p.avant;
  const moi = ecart === 0 ? "Vous êtes resté sur votre position."
    : `Vous avez bougé ${Math.abs(ecart) === 1 ? "d'un cran" : `de ${Math.abs(ecart)} crans`} vers « ${ecart > 0 ? "d'accord" : "pas d'accord"} ».`;
  const tous = s.replaces > 1
    ? `Sur ${pluriel(s.replaces, "participant")} qui se sont replacés, ${s.ont_bouge} ${s.ont_bouge > 1 ? "ont" : "a"} changé de position.`
    : "Vous êtes le premier à vous être replacé.";
  return `<div class="bilan"><p><strong>${moi}</strong> ${tous}</p>
    <div class="avant-apres">
      <div><h4>Avant d'avoir lu</h4>${ligneHtml("vu", { choisi: p.avant, repartition: s.repartition_avant, actif: false, legende: "Positions de départ" })}</div>
      <div><h4>Après avoir lu</h4>${ligneHtml("vu", { choisi: p.apres, repartition: s.repartition_apres, actif: false, legende: "Positions après lecture" })}</div>
    </div></div>`;
}

function rendreDebat(s) {
  debatsEtat.ouvert = s;
  const p = s.ma_position;
  const porteurs = (s.candidats || []).map(candidat).filter(Boolean);
  let corps;
  if (!p) {
    corps = `
      <p class="consigne">Où vous situez-vous ? Touchez un point de la ligne.</p>
      ${ligneHtml("avant", { legende: "Votre position de départ" })}
      <p class="legende">Les positions des autres et leurs arguments apparaissent une fois que vous êtes placé, pour que personne ne suive le groupe.</p>`;
  } else {
    // Le camp d'en face d'abord : c'est toute l'idée.
    const premier = p.avant >= 4 ? "contre" : p.avant <= 2 ? "pour" : null;
    const ordre = premier === "contre" ? ["contre", "pour"] : ["pour", "contre"];
    corps = `
      <p class="consigne">Vous êtes « ${LIBELLES_POSITION[p.avant - 1].toLowerCase()} », comme ${pluriel(s.repartition_avant[p.avant - 1], "participant")} sur ${s.participants}, vous compris.</p>
      ${ligneHtml("vu", { choisi: p.avant, repartition: s.repartition_avant, actif: false, legende: "Positions de départ" })}

      <h2>Les arguments</h2>
      <div class="camps">${ordre.map((c) => colonneCamp(s, c, c === premier)).join("")}</div>

      <form class="bloc ecrire" id="form-argument" novalidate>
        <h3>Ajouter votre argument</h3>
        <div class="segments" role="group" aria-label="Camp de votre argument">
          <button type="button" data-camp="pour" aria-pressed="${p.avant >= 3}">D'accord</button>
          <button type="button" data-camp="contre" aria-pressed="${p.avant < 3}">Pas d'accord</button>
        </div>
        <textarea name="texte" rows="3" maxlength="400" placeholder="Un fait, un chiffre ou un exemple vécu. Pas de lien, pas d'attaque personnelle." aria-label="Votre argument"></textarea>
        <div class="ecrire-pied">
          <input name="pseudo" maxlength="24" placeholder="Votre pseudo" aria-label="Votre pseudo" value="${esc(pseudoRetenu())}">
          <span class="compteur" id="compteur-argument">0 / 400</span>
          <button type="submit" class="btn principal">Publier</button>
        </div>
        <p class="erreur-form" id="argument-err" role="alert" hidden></p>
      </form>

      <h2>${p.apres ? "Votre replacement" : "Et maintenant, où vous situez-vous ?"}</h2>
      ${p.apres ? bilanHtml(s) : `
        <p>Vous avez lu les deux camps. Replacez-vous, au même endroit ou ailleurs : les deux sont de bonnes réponses.</p>
        ${ligneHtml("apres", { legende: "Votre position après lecture" })}`}
      ${p.apres ? `<details class="approfondir"><summary>Me replacer encore</summary>${ligneHtml("apres", { choisi: p.apres, legende: "Changer votre position après lecture" })}</details>` : ""}`;
  }
  const zone = $("#debat");
  zone.innerHTML = `
    <button type="button" class="lien retour" data-retour-debats>Tous les débats</button>
    <div class="affirmation">
      <span class="debat-theme">${esc(nomTheme(s.theme))}</span>
      <p>${esc(s.affirmation)}</p>
      ${porteurs.length ? `<div class="porteurs"><span>Une mesure proche est portée par</span>${porteurs.map((c) =>
        `<button type="button" class="porteur" data-porteur="${esc(c.id)}">${pastille(c, "petit")}${esc(c.nom)}</button>`).join("")}</div>` : ""}
    </div>
    ${corps}`;
  zone.hidden = false;
  $("#liste-debats").hidden = true;
}

async function ouvrirDebat(id, memoriser = true) {
  try {
    rendreDebat(await apiDebat(`/api/debats/${encodeURIComponent(id)}`));
    if (memoriser) ecrireAdresse("debattre", new URLSearchParams({ d: id }));
    window.scrollTo({ top: 0 });
  } catch (e) {
    $("#debat").innerHTML = erreurHtml(e.message);
    $("#debat").hidden = false;
  }
}

async function fermerDebat() {
  debatsEtat.ouvert = null;
  $("#debat").hidden = true;
  $("#liste-debats").hidden = false;
  ecrireAdresse("debattre", null);
  try { await chargerDebats(); rendreListeDebats(); } catch { /* la liste précédente reste affichée */ }
}

async function clicDebat(e) {
  const s = debatsEtat.ouvert;
  const carte = e.target.closest("[data-debat]");
  if (carte) return ouvrirDebat(carte.dataset.debat);
  if (e.target.closest("[data-retour-debats]")) return fermerDebat();
  const porteur = e.target.closest("[data-porteur]");
  if (porteur) return ouvrir("programmes", { params: new URLSearchParams({ c: porteur.dataset.porteur }) });
  if (!s) return;

  try {
    const arret = e.target.closest(".arret[data-ligne]:not([disabled])");
    if (arret && arret.dataset.ligne !== "vu") {
      return rendreDebat(await envoyer(`/api/debats/${s.id}/position`,
        { position: Number(arret.dataset.position), etape: arret.dataset.ligne }));
    }
    const camp = e.target.closest("#form-argument [data-camp]");
    if (camp) {
      $$("#form-argument [data-camp]").forEach((b) => b.setAttribute("aria-pressed", b === camp));
      return;
    }
    const reflechir = e.target.closest("[data-reflechir]");
    if (reflechir) {
      const r = await envoyer(`/api/arguments/${reflechir.dataset.reflechir}/reflechir`);
      reflechir.classList.toggle("actif", r.j_ai_reagi);
      reflechir.setAttribute("aria-pressed", r.j_ai_reagi);
      reflechir.innerHTML = `M'a fait réfléchir${r.reflechir ? ` <b>${r.reflechir}</b>` : ""}`;
      return;
    }
    const signaler = e.target.closest("[data-signaler-argument]");
    if (signaler) {
      await envoyer(`/api/arguments/${signaler.dataset.signalerArgument}/signaler`);
      signaler.textContent = "Signalé, merci";
      signaler.disabled = true;
      return;
    }
    const supprimer = e.target.closest("[data-supprimer-argument]");
    if (supprimer && confirm("Supprimer votre argument ?")) {
      await apiDebat(`/api/arguments/${supprimer.dataset.supprimerArgument}`, { method: "DELETE" });
      return ouvrirDebat(s.id, false);
    }
  } catch (err) {
    alert(err.message);
  }
}

async function publierArgument(e) {
  const formulaire = e.target.closest("#form-argument");
  if (!formulaire) return;
  e.preventDefault();
  const erreur = $("#argument-err");
  erreur.hidden = true;
  const camp = $('[data-camp][aria-pressed="true"]', formulaire).dataset.camp;
  const pseudo = formulaire.pseudo.value.trim();
  try {
    const s = await envoyer(`/api/debats/${debatsEtat.ouvert.id}/arguments`, { camp, texte: formulaire.texte.value, pseudo });
    retenirPseudo(pseudo);
    rendreDebat(s);
  } catch (err) {
    erreur.textContent = err.message;
    erreur.hidden = false;
  }
}

/* ---------------------------------------------------------- 4. rencontres */

function rencontreHtml(r) {
  const debut = dateDe(r.debut);
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(debut);
  const heure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(debut);
  const ou = r.mode === "en_vrai" ? `En vrai, à ${esc(r.ville)}` : "En ligne";
  let acces = "";
  if (r.lieu) acces = `<p class="acces"><strong>Lieu :</strong> ${esc(r.lieu)}</p>`;
  else if (r.lien) acces = `<p class="acces"><strong>Lien :</strong> <a href="${esc(r.lien)}" target="_blank" rel="noopener noreferrer">${esc(r.lien)}</a></p>`;
  else acces = `<p class="acces discret">${r.mode === "en_vrai" ? "Le lieu précis" : "Le lien de la visio"} s'affiche après inscription.</p>`;
  let action;
  if (r.j_organise) action = `<button type="button" class="btn petit" data-supprimer-rencontre="${r.id}">Annuler la rencontre</button>`;
  else if (r.je_participe) action = `<button type="button" class="btn petit" data-quitter="${r.id}">Me désinscrire</button>`;
  else if (r.complet) action = `<span class="complet">Complet</span>`;
  else action = `<button type="button" class="btn principal petit" data-rejoindre="${r.id}">Participer</button>`;
  return `<article class="rencontre ${r.je_participe || r.j_organise ? "mienne" : ""}">
    <div class="rencontre-date"><b>${esc(jour)}</b><span>${esc(heure)}, ${r.duree_min >= 60 ? `${Math.floor(r.duree_min / 60)} h${r.duree_min % 60 ? " " + (r.duree_min % 60) : ""}` : r.duree_min + " min"}</span></div>
    <div class="rencontre-corps">
      <h3>${esc(r.titre)}</h3>
      <p class="rencontre-ou">${ou}, proposé par ${esc(r.organisateur)}</p>
      ${r.sujet ? `<p class="rencontre-sujet">« ${esc(r.sujet.affirmation)} »</p>` : ""}
      ${r.description ? `<p>${esc(r.description)}</p>` : ""}
      ${acces}
      <p class="rencontre-qui">${r.inscrits} sur ${r.places} : ${r.participants.map(esc).join(", ")}</p>
    </div>
    <div class="rencontre-action">${action}${r.j_organise ? "" : `<button type="button" class="lien discret" data-signaler-rencontre="${r.id}">Signaler</button>`}</div>
  </article>`;
}

async function chargerRencontres() {
  const zone = $("#liste-rencontres");
  try {
    const mode = debatsEtat.modeRencontres;
    const liste = await apiDebat(`/api/rencontres${mode ? `?mode=${mode}` : ""}`);
    zone.innerHTML = liste.map(rencontreHtml).join("") || `<div class="bloc vide-rencontres">
      <p><strong>Aucune rencontre prévue${mode ? (mode === "en_vrai" ? " en vrai" : " en ligne") : ""}.</strong> Soyez le premier : choisissez une affirmation, un café ou un lien de visio, une date.</p>
      <button type="button" class="btn" data-proposer>Proposer une rencontre</button></div>`;
  } catch (e) {
    zone.innerHTML = erreurHtml(e.message);
  }
}

function ouvrirFormulaireRencontre() {
  const f = $("#form-rencontre");
  $("#r-sujet").innerHTML = `<option value="">Sujet libre (précisé dans le titre)</option>`
    + (debatsEtat.sujets || []).map((s) => `<option value="${esc(s.id)}">${esc(s.affirmation)}</option>`).join("");
  if (debatsEtat.ouvert) $("#r-sujet").value = debatsEtat.ouvert.id;
  if (!f.pseudo.value) f.pseudo.value = pseudoRetenu();
  // Par défaut : dans une semaine, à 19 h.
  if (!f.debut.value) {
    const d = new Date(Date.now() + 7 * 86400000);
    d.setHours(19, 0, 0, 0);
    f.debut.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  $("#rencontre-err").hidden = true;
  $("#fenetre-rencontre").showModal();
}

function basculerModeRencontre(mode) {
  debatsEtat.modeFormulaire = mode;
  $$("#rencontre-mode button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode));
  $$("#form-rencontre [data-si]").forEach((c) => { c.hidden = c.dataset.si !== mode; });
}

async function publierRencontre(e) {
  e.preventDefault();
  const f = e.target, erreur = $("#rencontre-err");
  erreur.hidden = true;
  const corps = {
    titre: f.titre.value, pseudo: f.pseudo.value.trim(), mode: debatsEtat.modeFormulaire, sujet: f.sujet.value || null,
    debut: f.debut.value, places: Number(f.places.value) || 8, description: f.description.value,
    ville: f.ville.value, lieu: f.lieu.value, lien: f.lien.value.trim(),
  };
  if (!corps.debut) { erreur.textContent = "Choisissez une date et une heure."; erreur.hidden = false; return; }
  try {
    await envoyer("/api/rencontres", corps);
    retenirPseudo(corps.pseudo);
    $("#fenetre-rencontre").close();
    f.reset();
    basculerModeRencontre("en_vrai");
    chargerRencontres();
  } catch (err) {
    erreur.textContent = err.message;
    erreur.hidden = false;
  }
}

async function clicRencontres(e) {
  if (e.target.closest("[data-proposer], #btn-proposer")) return ouvrirFormulaireRencontre();
  const filtre = e.target.closest("#filtre-rencontres button");
  if (filtre) {
    debatsEtat.modeRencontres = filtre.dataset.mode;
    $$("#filtre-rencontres button").forEach((b) => b.setAttribute("aria-pressed", b === filtre));
    return chargerRencontres();
  }
  try {
    const rejoindre = e.target.closest("[data-rejoindre]");
    if (rejoindre) {
      const pseudo = (prompt("Votre pseudo pour cette rencontre :", pseudoRetenu()) || "").trim();
      if (!pseudo) return;
      await envoyer(`/api/rencontres/${rejoindre.dataset.rejoindre}/inscription`, { pseudo });
      retenirPseudo(pseudo);
      return chargerRencontres();
    }
    const quitter = e.target.closest("[data-quitter]");
    if (quitter) {
      await apiDebat(`/api/rencontres/${quitter.dataset.quitter}/inscription`, { method: "DELETE" });
      return chargerRencontres();
    }
    const supprimer = e.target.closest("[data-supprimer-rencontre]");
    if (supprimer && confirm("Annuler cette rencontre ? Les inscrits ne seront pas prévenus.")) {
      await apiDebat(`/api/rencontres/${supprimer.dataset.supprimerRencontre}`, { method: "DELETE" });
      return chargerRencontres();
    }
    const signaler = e.target.closest("[data-signaler-rencontre]");
    if (signaler) {
      await envoyer(`/api/rencontres/${signaler.dataset.signalerRencontre}/signaler`);
      signaler.textContent = "Signalé, merci";
      signaler.disabled = true;
    }
  } catch (err) {
    alert(err.message);
  }
}

/* ---------------------------------------------------------- 5. animation */

/* Tout se passe dans le navigateur : rien n'est envoyé. L'écran se projette ou
   se pose au milieu de la table. Espace : lancer ou mettre en pause. */
const PHASES = ["Placement", "Parole", "Replacement", "Bilan"];

function lancerAnimation() {
  const libre = $("#anim-libre").value.trim();
  const choisi = (debatsEtat.sujets || []).find((s) => s.id === $("#anim-sujet").value);
  const affirmation = libre || (choisi && choisi.affirmation);
  if (!affirmation) { alert("Choisissez une affirmation ou écrivez la vôtre."); return; }
  const duree = Number($("#anim-duree").value);
  debatsEtat.anim = {
    affirmation, duree, tours: Number($("#anim-tours").value), phase: 0, tour: 0,
    avant: [0, 0, 0, 0, 0], apres: [0, 0, 0, 0, 0], reste: duree, tourne: false, horloge: null,
  };
  $("#scene").hidden = false;
  document.body.classList.add("scene-ouverte");
  rendreScene();
}

function fermerAnimation() {
  const a = debatsEtat.anim;
  if (a) clearInterval(a.horloge);
  debatsEtat.anim = null;
  $("#scene").hidden = true;
  document.body.classList.remove("scene-ouverte");
}

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function compteursHtml(valeurs, cle) {
  return `<div class="compteurs">${LIBELLES_POSITION.map((lib, i) => `
    <div class="compteur-pos"><span>${lib}</span>
      <div><button type="button" data-moins="${cle}:${i}" aria-label="Retirer une personne, ${lib}">−</button>
      <b>${valeurs[i]}</b>
      <button type="button" data-plus="${cle}:${i}" aria-label="Ajouter une personne, ${lib}">+</button></div></div>`).join("")}</div>`;
}

function barresBilan(valeurs, titre) {
  const max = Math.max(1, ...valeurs);
  return `<div class="bilan-col"><h3>${titre}</h3>${LIBELLES_POSITION.map((lib, i) => `
    <div class="bilan-ligne"><span>${lib}</span><i style="--l:${(valeurs[i] / max) * 100}%"></i><b>${valeurs[i]}</b></div>`).join("")}</div>`;
}

function rendreScene() {
  const a = debatsEtat.anim;
  if (!a) return;
  const somme = (t) => t.reduce((x, y) => x + y, 0);
  const moyenne = (t) => somme(t) ? t.reduce((x, n, i) => x + n * (i + 1), 0) / somme(t) : 0;
  let corps = "", suivant = "Étape suivante";
  if (a.phase === 0) {
    corps = `<p class="scene-consigne">Chacun annonce sa position, sans se justifier. Notez-les ici.</p>${compteursHtml(a.avant, "avant")}
      <p class="scene-total">${pluriel(somme(a.avant), "personne")} autour de la table</p>`;
    suivant = "Passer à la parole";
  } else if (a.phase === 1) {
    const camp = a.tour % 2 === 0 ? "d'accord" : "pas d'accord";
    corps = `<p class="scene-consigne">Tour ${a.tour + 1} sur ${a.tours}. La parole est à quelqu'un qui est <strong>${camp}</strong>. Les autres écoutent.</p>
      <div class="chrono ${a.reste <= 10 ? "fin" : ""} ${a.reste === 0 ? "termine" : ""}" role="timer" aria-live="off">${mmss(a.reste)}</div>
      <div class="scene-boutons">
        <button type="button" class="btn principal" data-chrono>${a.tourne ? "Pause" : a.reste === a.duree ? "Lancer le temps" : a.reste === 0 ? "Temps écoulé" : "Reprendre"}</button>
        <button type="button" class="btn" data-tour>${a.tour + 1 < a.tours ? "Tour suivant" : "Fin des tours"}</button>
      </div>`;
    suivant = "Passer au replacement";
  } else if (a.phase === 2) {
    corps = `<p class="scene-consigne">Chacun se replace. Rester au même endroit est une réponse comme une autre.</p>${compteursHtml(a.apres, "apres")}
      <p class="scene-total">${somme(a.apres)} sur ${somme(a.avant)} replacés</p>`;
    suivant = "Voir le bilan";
  } else {
    const glissement = moyenne(a.apres) - moyenne(a.avant);
    const lecture = !somme(a.apres) ? "Aucun replacement noté."
      : Math.abs(glissement) < 0.1 ? "Le groupe n'a presque pas bougé dans l'ensemble. Cela n'empêche pas des déplacements individuels."
      : `Dans l'ensemble, le groupe a glissé vers « ${glissement > 0 ? "d'accord" : "pas d'accord"} ».`;
    corps = `<div class="bilan-scene">${barresBilan(a.avant, "Avant")}${barresBilan(a.apres, "Après")}</div>
      <p class="scene-consigne">${lecture} Personne n'a gagné : demandez plutôt à ceux qui ont bougé ce qui les a fait bouger.</p>`;
    suivant = "Terminer";
  }
  $("#scene").innerHTML = `
    <header class="scene-tete">
      <ol class="scene-phases">${PHASES.map((p, i) => `<li class="${i === a.phase ? "actuelle" : i < a.phase ? "faite" : ""}">${p}</li>`).join("")}</ol>
      <button type="button" class="btn petit" data-fermer-scene>Quitter</button>
    </header>
    <p class="scene-affirmation">${esc(a.affirmation)}</p>
    <div class="scene-corps">${corps}</div>
    <footer class="scene-pied">
      ${a.phase > 0 ? `<button type="button" class="btn" data-phase="-1">Étape précédente</button>` : "<span></span>"}
      <button type="button" class="btn principal" data-phase="1">${suivant}</button>
    </footer>`;
}

function basculerChrono() {
  const a = debatsEtat.anim;
  if (!a || a.phase !== 1 || a.reste === 0) return;
  a.tourne = !a.tourne;
  clearInterval(a.horloge);
  if (a.tourne) {
    a.horloge = setInterval(() => {
      a.reste -= 1;
      if (a.reste <= 0) { a.reste = 0; a.tourne = false; clearInterval(a.horloge); }
      rendreScene();
    }, 1000);
  }
  rendreScene();
}

function clicScene(e) {
  const a = debatsEtat.anim;
  if (!a) return;
  if (e.target.closest("[data-fermer-scene]")) return fermerAnimation();
  const plus = e.target.closest("[data-plus], [data-moins]");
  if (plus) {
    const [cle, i] = (plus.dataset.plus || plus.dataset.moins).split(":");
    a[cle][i] = Math.max(0, Math.min(99, a[cle][i] + (plus.dataset.plus ? 1 : -1)));
    return rendreScene();
  }
  if (e.target.closest("[data-chrono]")) return basculerChrono();
  const arreter = () => { clearInterval(a.horloge); a.tourne = false; a.reste = a.duree; };
  if (e.target.closest("[data-tour]")) {
    arreter();
    if (a.tour + 1 < a.tours) a.tour += 1; else a.phase = 2;
    return rendreScene();
  }
  const phase = e.target.closest("[data-phase]");
  if (phase) {
    arreter();
    const pas = Number(phase.dataset.phase);
    if (a.phase === 3 && pas === 1) return fermerAnimation();
    a.phase = Math.max(0, Math.min(3, a.phase + pas));
    // Par défaut, le replacement reprend les positions de départ : on ne corrige que ceux qui bougent.
    if (a.phase === 2 && pas === 1 && !a.apres.some(Boolean)) a.apres = [...a.avant];
    rendreScene();
  }
}

/* ---------------------------------------------------------- 6. branchement */

function changerVueDebats(vue) {
  debatsEtat.vue = vue;
  $$("#debat-vues button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.vue === vue));
  ["tele", "sujets", "rencontres", "animer"].forEach((v) => { $("#vue-" + v).hidden = v !== vue; });
  if (vue === "rencontres") chargerRencontres();
  if (vue === "tele") rendreVueTele();
}

async function ouvrirDebats(params) {
  $("#debat-local").hidden = !["localhost", "127.0.0.1", "::1", "[::1]"].includes(location.hostname);
  try {
    await chargerDebats();
    rendreListeDebats();
    $("#anim-sujet").innerHTML = debatsEtat.sujets.map((s) => `<option value="${esc(s.id)}">${esc(s.affirmation)}</option>`).join("");
  } catch (e) {
    $("#liste-debats").innerHTML = erreurHtml(e.message);
    return;
  }
  const vue = params && params.get("vue");
  const d = params && params.get("d");
  changerVueDebats(["tele", "rencontres", "animer"].includes(vue) ? vue : "sujets");
  if (vue === "tele") appliquerParamsTele(params);
  if (d && debatsEtat.sujets.some((s) => s.id === d)) ouvrirDebat(d, false);
  else { $("#debat").hidden = true; $("#liste-debats").hidden = false; }
}

function brancherDebats() {
  $("#debat-vues").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-vue]");
    if (!b) return;
    changerVueDebats(b.dataset.vue);
    ecrireAdresse("debattre", b.dataset.vue === "sujets" ? null : new URLSearchParams({ vue: b.dataset.vue }));
  });
  $("#vue-sujets").addEventListener("click", clicDebat);
  $("#vue-sujets").addEventListener("submit", publierArgument);
  $("#vue-sujets").addEventListener("input", (e) => {
    if (e.target.matches("#form-argument textarea")) $("#compteur-argument").textContent = `${e.target.value.length} / 400`;
  });
  $("#vue-rencontres").addEventListener("click", clicRencontres);
  $("#rencontre-mode").addEventListener("click", (e) => { const b = e.target.closest("button[data-mode]"); if (b) basculerModeRencontre(b.dataset.mode); });
  $("#form-rencontre").addEventListener("submit", publierRencontre);
  $("#btn-animer").addEventListener("click", lancerAnimation);
  $("#scene").addEventListener("click", clicScene);
  document.addEventListener("keydown", (e) => {
    if (!debatsEtat.anim) return;
    if (e.key === "Escape") fermerAnimation();
    if (e.key === " " && debatsEtat.anim.phase === 1 && !e.target.closest("button")) { e.preventDefault(); basculerChrono(); }
  });
}

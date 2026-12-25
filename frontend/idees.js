/* ==========================================================================
   « Pour moi », première étape : swiper des idées, à l'aveugle.
   Dix sujets, une idée par carte. ♥ ou ★ retient l'idée et passe au sujet
   suivant ; ✕ montre une autre réponse au même sujet. L'ordre des réponses est
   tiré au sort, pour ne favoriser aucun camp. Les noms des candidats
   n'apparaissent qu'à la fin.

   Le calcul est fait par Python (/api/profil/idees). Les idées likées
   remplissent etat.avis : elles servent aussi au calcul avec la situation.
   ========================================================================== */

const idees = { liste: [], i: 0, o: 0, historique: [], occupe: false, partage: null };

const melanger = (t) => {
  const r = [...t];
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
};

// Les trois écrans de l'onglet : "idees" (swipe), "situation" (formulaire), "resultat".
function vueProfil(nom) {
  $("#vue-idees").hidden = nom !== "idees";
  $("#vue-situation").hidden = nom !== "situation";
  $("#profil-resultat").hidden = nom !== "resultat";
}

function demarrerIdees() {
  Object.assign(idees, {
    liste: etat.options.sujets.map((s) => ({ ...s, options: melanger(s.options) })),
    i: 0, o: 0, historique: [], occupe: false,
  });
  etat.avis = {};
  vueProfil("idees");
  rendreIdee();
}

function rendreIdee() {
  const total = idees.liste.length, s = idees.liste[idees.i];
  const pile = $("#pile-idees");
  $("#idees-points").innerHTML = idees.liste.map((x, k) =>
    `<i class="${k === idees.i ? "ici" : k < idees.i ? (etat.avis[x.id] ? "oui" : "non") : ""}"></i>`).join("");
  $("#btn-idee-retour").disabled = !idees.historique.length;
  $("#idees-actions").hidden = !s;
  $("#btn-idee-sauter").hidden = !s;
  if (!s) {
    $("#idees-compteur").textContent = "";
    if (Object.keys(etat.avis).length) return calculerIdees();
    pile.innerHTML = `<div class="pile-fin"><p class="pf-titre">Aucun ♥</p><p>Il en faut au moins un.</p>
      <button type="button" class="btn principal" data-recommencer>Recommencer</button></div>`;
    return;
  }
  const op = s.options[idees.o];
  $("#idees-compteur").textContent = `Sujet ${idees.i + 1} sur ${total}, idée ${idees.o + 1} sur ${s.options.length}`;
  pile.innerHTML = `
    <div class="idee-dessous" aria-hidden="true"></div>
    <article class="profil-carte active idee-carte" style="--ton:${idees.i % 5}" data-ton="${idees.i % 5}">
      <span class="pc-tampon pc-like" aria-hidden="true">POUR</span>
      <span class="pc-tampon pc-nope" aria-hidden="true">BOF</span>
      <div class="idee-tete"><span class="idee-ico" aria-hidden="true">${svgIcone(s.icone)}</span><p>${esc(s.nom)}</p></div>
      <p class="idee-texte" aria-live="polite">${esc(op.court || op.libelle)}</p>
    </article>`;
}

// choix : "non" (idée suivante), "oui", "top" (priorité) ou "sauter" (sujet suivant).
function choisirIdee(choix) {
  const s = idees.liste[idees.i];
  if (!s || idees.occupe) return;
  idees.occupe = true;
  idees.historique.push({ i: idees.i, o: idees.o, avis: { ...etat.avis } });
  const carte = $("#pile-idees .idee-carte");
  carte.style.transition = "";
  carte.style.transform = "";
  carte.classList.add(choix === "oui" || choix === "top" ? "part-droite" : "part-gauche");
  if (navigator.vibrate) navigator.vibrate(choix === "top" ? [12, 40, 12] : 10);
  if (choix === "oui" || choix === "top") {
    etat.avis[s.id] = { position: s.options[idees.o].id, importance: choix === "top" ? "beaucoup" : "moyen" };
  }
  const derniere = idees.o + 1 >= s.options.length;
  if (choix === "non" && !derniere) idees.o += 1;
  else { idees.i += 1; idees.o = 0; }
  setTimeout(() => { idees.occupe = false; rendreIdee(); }, 230);
}

function annulerIdee() {
  if (!idees.historique.length || idees.occupe) return;
  const h = idees.historique.pop();
  idees.i = h.i; idees.o = h.o; etat.avis = h.avis;
  rendreIdee();
}

async function calculerIdees() {
  const zone = $("#profil-resultat");
  try {
    const r = await api("/api/profil/idees", { method: "POST", body: JSON.stringify({ avis: etat.avis }) });
    idees.partage = new URLSearchParams({ avis: avisEnTexte(etat.avis) });
    zone.innerHTML = rendreResultatIdees(r);
    vueProfil("resultat");
    brancherDeck(r);
    brancherSuiteProfil(idees.partage);
    ecrireAdresse("profil", idees.partage);
    remonterAuxMatchs();
  } catch (e) {
    $("#pile-idees").innerHTML = `<div class="pile-fin"><p>${esc(e.message)}</p>
      <button type="button" class="btn" data-recommencer>Recommencer</button></div>`;
  }
}

function rendreResultatIdees(r) {
  const visage = (id) => {
    const c = identite(id);
    return `<button type="button" class="porteur" data-programme="${esc(id)}" style="--parti:${esc(c.couleur)}">
      <span>${portraitImg(c, programmeDe(id) || {})}</span>${esc(c.nom.split(" ").slice(1).join(" "))}</button>`;
  };
  return `${rendreDeck(r)}
    ${suiteProfilHtml(true)}
    <section class="bloc porteurs" aria-labelledby="titre-porteurs">
      <h2 class="bloc-titre" id="titre-porteurs">Qui porte vos idées ?</h2>
      <ul>${r.porteurs.map((p) => `
        <li><p>${p.importance === "beaucoup" ? "★ " : ""}${esc(p.idee)}<small>${esc(p.sujet)}</small></p>
          <div>${p.candidats.length ? p.candidats.map(visage).join("") : `<em>Aucun des candidats comparés</em>`}</div></li>`).join("")}</ul>
    </section>
    <details class="approfondir">
      <summary>Le détail par candidat</summary>
      <div class="resultats">${r.resultats.map((c, k) => `
        <details class="res"><summary>
          <span class="pos">${k + 1}</span>${pastille(candidat(c.id) || c, "petit")}
          <span class="qui">${esc(c.nom)}</span><span class="sc">${compatibilite(c)} %</span></summary>
          ${accordsHtml(c)}
        </details>`).join("")}</div>
    </details>`;
}

// La suite après les matchs : ajouter sa situation (ou la modifier), rejouer, partager.
function suiteProfilHtml(sansSituation) {
  return `<div class="suite-profil">
    <button type="button" class="btn principal grand" id="btn-situation">${sansSituation ? "Et pour mon porte-monnaie ?" : "Modifier ma situation"}</button>
    <button type="button" class="btn" id="btn-rejouer">Reswiper les idées</button>
    <button type="button" class="btn" id="btn-partager">Copier le lien</button>
    <div class="lien-partage" id="lien-partage" hidden>Copiez ce lien :<input type="text" readonly aria-label="Lien de ce résultat"></div>
    <p class="legende">Le lien contient vos réponses.</p>
  </div>`;
}

function brancherSuiteProfil(params) {
  $("#btn-situation").addEventListener("click", () => {
    vueProfil("situation");
    afficherEtape(0);
    window.scrollTo({ top: 0 });
  });
  $("#btn-rejouer").addEventListener("click", () => {
    ecrireAdresse("profil", null);
    demarrerIdees();
    window.scrollTo({ top: 0 });
  });
  $("#btn-partager").addEventListener("click", () => copierLien(params));
}

function brancherIdees() {
  $("#btn-idee-non").addEventListener("click", () => choisirIdee("non"));
  $("#btn-idee-oui").addEventListener("click", () => choisirIdee("oui"));
  $("#btn-idee-top").addEventListener("click", () => choisirIdee("top"));
  $("#btn-idee-sauter").addEventListener("click", () => choisirIdee("sauter"));
  $("#btn-idee-retour").addEventListener("click", annulerIdee);
  $("#btn-passer-idees").addEventListener("click", () => { vueProfil("situation"); afficherEtape(0); });
  $("#btn-vers-idees").addEventListener("click", demarrerIdees);
  const pile = $("#pile-idees");
  pile.addEventListener("click", (e) => { if (e.target.closest("[data-recommencer]")) demarrerIdees(); });
  pile.addEventListener("keydown", (e) => {
    const c = { ArrowRight: "oui", ArrowLeft: "non", ArrowUp: "top" }[e.key];
    if (c) { e.preventDefault(); choisirIdee(c); }
  });
  brancherGlisser(pile, (droite) => choisirIdee(droite ? "oui" : "non"));
  $("#profil-resultat").addEventListener("click", (e) => {
    const b = e.target.closest(".porteur");
    if (b) ouvrir("programmes", { params: new URLSearchParams({ c: b.dataset.programme }) });
  });
}

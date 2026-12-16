/* ==========================================================================
   « Pour moi » façon appli de rencontre : les résultats du profil deviennent
   une pile de profils de candidats, du plus compatible au moins compatible.
   On swipe à droite (ou ♥) pour liker, à gauche (ou ✕) pour passer.

   Le premier like sert de mesure : s'il tombe sur le premier profil proposé,
   le calcul avait vu juste ; sinon, il s'est trompé d'autant de rangs.
   Seuls l'ordre proposé et le candidat liké sont envoyés au serveur.
   ========================================================================== */

const deck = { r: null, ordre: [], i: 0, session: null, aime: null, historique: [], precision: null };

const SEUIL_SWIPE = 110;      // pixels de glissement pour valider un swipe
const MIN_SERIES_STATS = 20;  // en dessous, on ne montre pas la précision mesurée

function compatibilite(c) { return Math.max(0, Math.min(100, Math.round(c.note_finale * 5))); }

// Ce que le candidat ferait pour la personne, et ses accords ou désaccords nets.
function carteMatch(c, i, total) {
  const id = identite(c.id), prog = programmeDe(c.id) || {};
  const pour = c.detail.filter((l) => l.attendu > 0).slice(0, 2).map((l) => l.mesure);
  const contre = c.detail.filter((l) => l.attendu < 0).slice(0, 1).map((l) => l.mesure);
  const accords = (c.accords || []).filter((a) => a.accord >= 75).slice(0, 4);
  const desaccords = (c.accords || []).filter((a) => a.accord <= 25).slice(0, 3);
  const pct = compatibilite(c);
  return `
    <article class="profil-carte" data-id="${esc(c.id)}" data-rang="${i}" style="--parti:${esc(id.couleur)};z-index:${total - i}"
             aria-label="${esc(id.nom)}, ${pct} % compatible" ${i ? 'aria-hidden="true"' : ""}>
      <div class="pc-photo">${portraitImg(id, prog)}
        <span class="pc-tampon pc-like" aria-hidden="true">LIKE</span>
        <span class="pc-tampon pc-nope" aria-hidden="true">NOPE</span>
        ${i === 0 ? `<span class="pc-badge">Meilleur match</span>` : `<span class="pc-badge discret">Match n° ${i + 1}</span>`}
        <div class="pc-ident">
          <h3>${esc(id.nom)}</h3>
          <p>${esc(id.parti || "")}</p>
        </div>
      </div>
      <div class="pc-corps">
        <p class="pc-compat"><b>${pct}&nbsp;%</b> compatible
          <span class="pc-jauge" aria-hidden="true"><i style="width:${pct}%"></i></span></p>
        ${pour.length ? `<p class="pc-bio"><span>Ce qu'il y a pour vous</span>${esc(pour.join(" · "))}</p>`
                      : `<p class="pc-bio"><span>Pour vous</span>Aucune mesure ne vous touche directement.</p>`}
        ${contre.length ? `<p class="pc-bio pc-moins"><span>Moins bien pour vous</span>${esc(contre[0])}</p>` : ""}
        ${accords.length || desaccords.length ? `<ul class="pc-tags">
          ${accords.map((a) => `<li class="oui">♥ ${esc(a.sujet)}</li>`).join("")}
          ${desaccords.map((a) => `<li class="non">✕ ${esc(a.sujet)}</li>`).join("")}
        </ul>` : ""}
      </div>
    </article>`;
}

function rendreDeck(r) {
  const total = r.resultats.length;
  return `
    <section class="rencontre-zone" aria-labelledby="titre-matchs">
      <div class="rencontre-tete">
        <h2 id="titre-matchs">Vos matchs</h2>
        <p>${total} profils, du plus compatible au moins compatible. <b>♥</b> si le profil vous plaît, <b>✕</b> pour voir le suivant. Votre choix nous dit si le calcul a vu juste.</p>
      </div>
      <div class="pile-profils" id="pile" tabindex="0" aria-label="Profils des candidats. Flèche droite pour liker, flèche gauche pour passer.">
        ${r.resultats.map((c, i) => carteMatch(c, i, total)).join("")}
        <div class="pile-fin" id="pile-fin" hidden></div>
      </div>
      <div class="pile-actions" id="pile-actions">
        <button type="button" class="rond nope" id="btn-nope" aria-label="Passer ce profil">✕</button>
        <button type="button" class="rond retour-swipe" id="btn-annuler" aria-label="Revenir au profil précédent" disabled>↺</button>
        <button type="button" class="rond like" id="btn-like" aria-label="Liker ce profil">♥</button>
      </div>
      <p class="pile-compteur" id="pile-compteur" aria-live="polite"></p>
    </section>
    <div class="match-ecran" id="match-ecran" hidden role="dialog" aria-modal="true" aria-labelledby="match-titre"></div>`;
}

function brancherDeck(r) {
  Object.assign(deck, {
    r, ordre: r.resultats.map((c) => c.id), i: 0, aime: null, historique: [], precision: null,
    session: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + String(Math.random()).slice(2, 10)),
  });
  $("#btn-like").addEventListener("click", () => swiper(true));
  $("#btn-nope").addEventListener("click", () => swiper(false));
  $("#btn-annuler").addEventListener("click", annulerSwipe);
  $("#pile").addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); swiper(true); }
    if (e.key === "ArrowLeft") { e.preventDefault(); swiper(false); }
  });
  brancherGlisser();
  majPile();
}

const carteActive = () => $(`.profil-carte[data-rang="${deck.i}"]`);

function majPile() {
  $$(".profil-carte").forEach((c) => {
    const rang = Number(c.dataset.rang), devant = rang === deck.i;
    c.classList.toggle("active", devant);
    c.classList.toggle("dessous", rang === deck.i + 1);
    if (devant) c.removeAttribute("aria-hidden"); else c.setAttribute("aria-hidden", "true");
  });
  const reste = deck.ordre.length - deck.i;
  $("#pile-compteur").textContent = reste > 0 ? `Profil ${deck.i + 1} sur ${deck.ordre.length}` : "";
  $("#btn-annuler").disabled = !deck.historique.length || deck.aime !== null;
  $("#pile-actions").hidden = reste <= 0;
}

function swiper(aime) {
  const carte = carteActive();
  if (!carte) return;
  carte.style.transition = "";
  carte.style.transform = "";
  carte.classList.add(aime ? "part-droite" : "part-gauche");
  const id = carte.dataset.id;
  deck.historique.push(deck.i);
  deck.i += 1;
  majPile();
  setTimeout(() => {
    if (aime && deck.aime === null) { deck.aime = id; envoyerMatch(id); montrerMatch(id); }
    else if (aime) montrerMatch(id, true);
    if (deck.i >= deck.ordre.length) finDePile();
  }, 260);
}

function annulerSwipe() {
  if (!deck.historique.length || deck.aime !== null) return;
  deck.i = deck.historique.pop();
  const carte = carteActive();
  carte.classList.remove("part-droite", "part-gauche");
  $("#pile-fin").hidden = true;
  majPile();
}

// Glisser au doigt ou à la souris, avec les tampons LIKE / NOPE qui apparaissent.
function brancherGlisser() {
  const pile = $("#pile");
  let depart = null, carte = null, dx = 0;
  pile.addEventListener("pointerdown", (e) => {
    carte = e.target.closest(".profil-carte.active");
    if (!carte || e.button > 0) return;
    depart = { x: e.clientX, y: e.clientY };
    dx = 0;
    carte.setPointerCapture(e.pointerId);
    carte.style.transition = "none";
  });
  pile.addEventListener("pointermove", (e) => {
    if (!depart || !carte) return;
    dx = e.clientX - depart.x;
    const dy = (e.clientY - depart.y) * 0.25;
    carte.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    carte.style.setProperty("--like", Math.max(0, Math.min(1, dx / SEUIL_SWIPE)));
    carte.style.setProperty("--nope", Math.max(0, Math.min(1, -dx / SEUIL_SWIPE)));
  });
  const lacher = () => {
    if (!depart || !carte) return;
    const c = carte;
    depart = null; carte = null;
    c.style.setProperty("--like", 0);
    c.style.setProperty("--nope", 0);
    if (Math.abs(dx) >= SEUIL_SWIPE) { swiper(dx > 0); return; }
    c.style.transition = "";
    c.style.transform = "";
  };
  pile.addEventListener("pointerup", lacher);
  pile.addEventListener("pointercancel", lacher);
}

// Une même série peut être renvoyée (revoir les profils puis liker) : le serveur garde le dernier verdict.
async function envoyerMatch(aime) {
  const ident = typeof participant === "function" ? participant() : "";
  try {
    deck.precision = await api("/api/profil/match", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Participant": ident },
      body: JSON.stringify({ session: deck.session, ordre: deck.ordre, aime }),
    });
  } catch { deck.precision = null; /* la mesure est un bonus : on n'embête pas la personne */ }
  const zone = $("#match-stats");
  if (zone) zone.innerHTML = texteStats(deck.precision);
}

function texteStats(p) {
  if (!p || p.series < MIN_SERIES_STATS) return "";   // trop peu de séries : le pourcentage ne voudrait rien dire
  return `Sur ${p.series} série${p.series > 1 ? "s" : ""} de swipes, <b>${p.premier_choix_pct} %</b> des visiteurs ont liké leur meilleur match${p.aucun_pct ? `, ${p.aucun_pct} % n'ont liké personne` : ""}.`;
}

function montrerMatch(id, encore = false) {
  const c = identite(id), prog = programmeDe(id) || {};
  const rang = deck.ordre.indexOf(id) + 1;
  const premier = identite(deck.ordre[0]);
  const verdict = encore
    ? `Vous avez aussi liké ${esc(c.nom)}. Seul votre premier like compte pour mesurer le calcul.`
    : rang === 1
      ? `Le calcul avait vu juste : c'était votre meilleur match.`
      : `Le calcul vous voyait plutôt avec ${esc(premier.nom)} : il s'est trompé de ${rang - 1} rang${rang > 2 ? "s" : ""}. Merci, c'est exactement ce qui nous permet de l'améliorer.`;
  const ecran = $("#match-ecran");
  ecran.innerHTML = `
    <div class="match-boite">
      <p class="match-onomatopee" id="match-titre">C'est un match&nbsp;!</p>
      <div class="match-duo">
        <span class="match-vous">Vous</span>
        <span class="match-coeur" aria-hidden="true">♥</span>
        <span class="match-photo" style="--parti:${esc(c.couleur)}">${portraitImg(c, prog)}</span>
      </div>
      <p class="match-nom">Vous et <b>${esc(c.nom)}</b></p>
      <p class="match-verdict">${verdict}</p>
      <p class="match-stats" id="match-stats">${texteStats(deck.precision)}</p>
      <div class="match-actions">
        <button type="button" class="btn principal" data-programme="${esc(id)}">Lire son programme</button>
        ${deck.i < deck.ordre.length ? `<button type="button" class="btn" data-continuer>Voir les autres profils</button>` : ""}
        <button type="button" class="btn" data-fermer>Fermer</button>
      </div>
    </div>`;
  ecran.hidden = false;
  $("[data-programme]", ecran).focus();
  ecran.onclick = (e) => {
    const b = e.target.closest("button");
    if (e.target === ecran || (b && (b.hasAttribute("data-continuer") || b.hasAttribute("data-fermer")))) {
      ecran.hidden = true;
      $("#pile").focus();
    }
    if (b && b.dataset.programme) {
      ecran.hidden = true;
      ouvrir("programmes", { params: new URLSearchParams({ c: b.dataset.programme }) });
    }
  };
  ecran.onkeydown = (e) => { if (e.key === "Escape") { ecran.hidden = true; $("#pile").focus(); } };
}

function finDePile() {
  const fin = $("#pile-fin");
  if (deck.aime === null) envoyerMatch(null);
  fin.innerHTML = deck.aime === null
    ? `<p class="pf-titre">Personne ne vous a plu&nbsp;?</p>
       <p>C'est noté : le calcul n'a pas trouvé votre profil idéal. Vos avis ne recouvrent peut-être pas les sujets qui comptent pour vous.</p>
       <p class="match-stats" id="match-stats">${texteStats(deck.precision)}</p>
       <button type="button" class="btn" id="btn-revoir">Revoir les profils</button>`
    : `<p class="pf-titre">Vous avez vu tous les profils</p>
       <p>Votre match : <b>${esc(identite(deck.aime).nom)}</b>.</p>
       <button type="button" class="btn" id="btn-revoir">Revoir les profils</button>`;
  fin.hidden = false;
  $("#btn-revoir").addEventListener("click", () => {
    deck.i = 0;
    deck.historique = [];
    $$(".profil-carte").forEach((c) => c.classList.remove("part-droite", "part-gauche"));
    fin.hidden = true;
    majPile();
  });
}

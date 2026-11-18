/* ==========================================================================
   Débats télévisés : dates, et moments forts en fil vertical plein écran
   (on fait défiler un moment après l'autre, comme une appli de vidéos courtes).

   Données : frontend/debats_tele.json. Une vidéo n'est affichée que si un extrait
   officiel (chaîne ou candidat, sur YouTube) est renseigné, et seulement quand on
   clique dessus : rien n'est chargé chez YouTube sans action de la personne.
   ========================================================================== */

const tele = { donnees: null, fil: null, actif: 0 };

const CHAINE_COULEUR = { TF1: "#0A3D91", LCI: "#E4002B", "France 2": "#E2001A", BFMTV: "#0055A4" };

async function chargerTele() {
  if (tele.donnees) return tele.donnees;
  const r = await fetch("debats_tele.json");
  if (!r.ok) throw new Error("Les débats télévisés sont indisponibles pour l'instant.");
  tele.donnees = await r.json();
  return tele.donnees;
}

const debatTele = (id) => tele.donnees.debats.find((d) => d.id === id);

function infoCandidat(id) {
  const c = (typeof candidat === "function" && etat.candidats && candidat(id)) || null;
  const prog = etat.programmes && etat.programmes.candidats[id];
  return {
    id,
    nom: (c && c.nom) || (prog && prog.nom) || id,
    couleur: (c && c.couleur) || (prog && prog.couleur) || "#5B6577",
    photo: prog && prog.photo ? prog.photo.fichier : null,
  };
}

function visageTele(id, classe = "") {
  const c = infoCandidat(id);
  return c.photo
    ? `<img class="tv-visage ${classe}" src="${esc(c.photo)}" alt="${esc(c.nom)}" title="${esc(c.nom)}" style="--parti:${esc(c.couleur)}" loading="lazy">`
    : `<span class="tv-visage ${classe}" title="${esc(c.nom)}" style="--parti:${esc(c.couleur)};background:${esc(c.couleur)};color:${texteSur(c.couleur)}">${esc(initiales(c.nom))}</span>`;
}

const pucesChaines = (d) => d.chaines.map((c) => `<span class="tv-chaine" style="--ch:${CHAINE_COULEUR[c] || "#333"}">${esc(c)}</span>`).join("");

function ilYA(iso) {
  const j = Math.round((Date.now() - dateDe(iso).getTime()) / 86400000);
  if (j < 0) return j === -1 ? "demain" : `dans ${-j} jours`;
  return j === 0 ? "aujourd'hui" : j === 1 ? "hier" : `il y a ${j} jours`;
}

/* ------------------------------------------------------ liste (onglet Débattre, vue « À la télé ») */

function carteDebatTele(d) {
  const n = d.moments.length;
  return `
    <button type="button" class="tv-carte" data-fil="${esc(d.id)}" style="--tv:${esc(d.couleur)}" ${n ? "" : "data-vide"}>
      <span class="tv-carte-tete">${pucesChaines(d)}<time datetime="${esc(d.date)}">${esc(fmtDate(d.date))}${d.heure ? " · " + esc(d.heure) : ""}</time></span>
      <strong>${esc(d.titre)}</strong>
      <span class="tv-carte-sous">${esc(d.sous_titre)}</span>
      <span class="tv-visages">${d.participants.map((id) => visageTele(id)).join("")}</span>
      <span class="tv-carte-pied">${n ? `<em>▶ ${n} moments forts à faire défiler</em>` : "<em class='discret'>Moments forts pas encore résumés</em>"}<small>${esc(ilYA(d.date))}</small></span>
    </button>`;
}

async function rendreVueTele() {
  const zone = $("#vue-tele");
  try {
    const t = await chargerTele();
    const passes = [...t.debats].sort((a, b) => b.date.localeCompare(a.date));
    zone.innerHTML = `
      <div class="tv-liste">${passes.map(carteDebatTele).join("")}</div>
      <div class="bloc tv-agenda">
        <h2 class="bloc-titre">Les prochains débats</h2>
        ${t.prochains.length
          ? `<ul class="faits">${t.prochains.map((p) => `<li><strong>${esc(fmtDate(p.date))}</strong> : ${esc(p.titre)} (${esc(p.chaines.join(", "))})</li>`).join("")}</ul>`
          : `<p class="vide">Aucun autre débat n'est annoncé pour l'instant. Cette liste est complétée dès qu'une chaîne fixe une date.</p>`}
      </div>
      <p class="legende">Les moments forts sont résumés à partir de la presse, avec la source de chacun. Aucune vidéo de chaîne n'est hébergée ici : quand un extrait officiel existe sur YouTube, il est intégré, sinon le lien mène au replay.</p>`;
  } catch (e) {
    zone.innerHTML = erreurHtml(e.message);
  }
}

/* ------------------------------------------------------ bandeau d'accueil */

async function rendreUneTele() {
  const zone = $("#tele-accueil");
  if (!zone) return;
  try {
    const t = await chargerTele();
    const d = [...t.debats].filter((x) => x.moments.length).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!d) return;
    zone.innerHTML = `
      <button type="button" class="tv-une" data-fil="${esc(d.id)}" style="--tv:${esc(d.couleur)}">
        <span class="tv-une-direct">Dernier débat télé · ${esc(ilYA(d.date))}</span>
        <span class="tv-une-titre">${pucesChaines(d)} <b>${esc(d.titre)}</b></span>
        <span class="tv-visages">${d.participants.map((id) => visageTele(id)).join("")}</span>
        <span class="tv-une-cta">▶ Revoir les ${d.moments.length} moments forts</span>
      </button>`;
    zone.hidden = false;
  } catch { /* le bandeau est facultatif */ }
}

/* ------------------------------------------------------ fil vertical */

// Reconnaît une vidéo à partir de son adresse : YouTube (vidéo ou Short), TikTok, X / Twitter.
// Ancien format accepté : {"youtube": "IDENTIFIANT"}.
function analyserVideo(v) {
  if (!v) return null;
  const debut = Number(v.debut) || 0;
  if (v.youtube) return { plateforme: "youtube", id: v.youtube, debut };
  let u;
  try { u = new URL(v.url); } catch { return null; }
  const hote = u.hostname.replace(/^(www\.|m\.|mobile\.)/, "");
  if (hote === "youtu.be") return { plateforme: "youtube", id: u.pathname.slice(1), debut: debut || Number(u.searchParams.get("t")) || 0 };
  if (hote === "youtube.com") {
    const short = /^\/(shorts|live)\/([\w-]+)/.exec(u.pathname);
    const id = short ? short[2] : u.searchParams.get("v");
    return id ? { plateforme: "youtube", id, debut: debut || parseInt(u.searchParams.get("t"), 10) || 0, vertical: Boolean(short) } : null;
  }
  if (hote === "tiktok.com") {
    const m = /\/video\/(\d+)/.exec(u.pathname);
    return m ? { plateforme: "tiktok", id: m[1], vertical: true } : null;
  }
  if (hote === "x.com" || hote === "twitter.com") {
    const m = /\/status\/(\d+)/.exec(u.pathname);
    return m ? { plateforme: "x", id: m[1], url: `https://twitter.com/i/status/${m[1]}` } : null;
  }
  return null;
}

const NOM_PLATEFORME = { youtube: "YouTube", tiktok: "TikTok", x: "X" };

function videoHtml(m) {
  const v = analyserVideo(m.video);
  if (!v) return "";
  const auteur = m.video.auteur ? ` · publié par ${esc(m.video.auteur)}` : "";
  const vignette = v.plateforme === "youtube"
    ? `<img src="https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg" alt="" loading="lazy">` : "";
  return `<button type="button" class="tv-video tv-${v.plateforme}${v.vertical ? " vertical" : ""}" data-video='${esc(JSON.stringify(v))}'>
    ${vignette}<span><b>▶</b>Lire l'extrait<small>${NOM_PLATEFORME[v.plateforme]}${auteur}</small></span></button>`;
}

// La vidéo n'est chargée qu'au clic : aucun contact avec la plateforme avant.
function lecteurVideo(v) {
  if (v.plateforme === "youtube") {
    return `<div class="tv-video-cadre${v.vertical ? " vertical" : ""}"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&playsinline=1&rel=0&start=${Number(v.debut) || 0}" title="Extrait du débat" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
  }
  if (v.plateforme === "tiktok") {
    return `<div class="tv-video-cadre vertical"><iframe src="https://www.tiktok.com/player/v1/${encodeURIComponent(v.id)}?autoplay=1&rel=0&description=1&music_info=0" title="Extrait du débat (TikTok)" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe></div>`;
  }
  // X : le script officiel transforme le lien en publication intégrée.
  chargerScriptX();
  return `<div class="tv-video-x"><blockquote class="twitter-tweet" data-theme="dark" data-dnt="true" data-conversation="none"><a href="${esc(v.url)}">Voir la publication sur X</a></blockquote></div>`;
}

// Décharge les lecteurs ouverts (ce qui coupe le son) et remet le bouton « Lire l'extrait ».
function arreterVideos(racine) {
  $$(".tv-video-cadre, .tv-video-x", racine).forEach((el) => {
    el.replaceWith(document.createRange().createContextualFragment(el.dataset.bouton || ""));
  });
}

function chargerScriptX() {
  if (window.twttr && window.twttr.widgets) { setTimeout(() => window.twttr.widgets.load($("#fil-tele")), 0); return; }
  if ($("#script-x")) return;
  const s = document.createElement("script");
  s.id = "script-x";
  s.src = "https://platform.twitter.com/widgets.js";
  s.async = true;
  document.head.append(s);
}

function diapoMoment(d, m, i) {
  const src = d.sources[m.source] || d.sources[0];
  const auteur = m.auteur ? infoCandidat(m.auteur) : null;
  const couleurs = m.candidats.map((id) => infoCandidat(id).couleur);
  return `
    <section class="tv-diapo" data-i="${i + 1}" style="--c1:${esc(couleurs[0])};--c2:${esc(couleurs[1] || couleurs[0])}">
      <div class="tv-diapo-corps">
        <p class="tv-theme">${esc(m.theme)} <span>${i + 1} / ${d.moments.length}</span></p>
        <div class="tv-face-a-face">${m.candidats.map((id) => visageTele(id, "grand")).join("")}</div>
        <h2 class="tv-titre">${esc(m.titre)}</h2>
        ${m.citation ? `<blockquote class="tv-citation">« ${esc(m.citation)} »${auteur ? `<cite>${esc(auteur.nom)}</cite>` : ""}</blockquote>` : ""}
        ${videoHtml(m)}
        <p class="tv-texte">${esc(m.texte)}</p>
        <a class="tv-source" href="${esc(src.url)}" target="_blank" rel="noopener">Source : ${esc(src.titre)}</a>
      </div>
      <div class="tv-rail" aria-label="Candidats de ce moment">
        ${m.candidats.map((id) => `<button type="button" class="tv-rail-btn" data-programme="${esc(id)}" aria-label="Programme de ${esc(infoCandidat(id).nom)}">${visageTele(id)}<small>Programme</small></button>`).join("")}
        <button type="button" class="tv-rail-btn" data-partager="${i + 1}" aria-label="Copier le lien de ce moment"><span class="tv-rond">↗</span><small>Partager</small></button>
      </div>
    </section>`;
}

function ouvrirFil(id, depart = 0) {
  const d = debatTele(id);
  if (!d || !d.moments.length) return;
  const fil = $("#fil-tele");
  tele.fil = d;
  const absents = (etat.candidats || []).map((c) => c.id).filter((x) => !d.participants.includes(x));
  fil.innerHTML = `
    <div class="tv-haut">
      <button type="button" class="tv-fermer" data-fermer-fil aria-label="Fermer">✕</button>
      <div class="tv-progression">${d.moments.map(() => "<i></i>").join("")}</div>
    </div>
    <div class="tv-defile" tabindex="-1">
      <section class="tv-diapo tv-intro" data-i="0" style="--c1:${esc(d.couleur)};--c2:#6B2FC4">
        <div class="tv-diapo-corps">
          <p class="tv-theme"><span class="tv-chaines">${pucesChaines(d)}</span><span>${esc(fmtDate(d.date))}</span></p>
          <h2 class="tv-titre tv-titre-intro">${esc(d.titre)}</h2>
          <p class="tv-texte">${esc(d.sous_titre)}. ${esc(d.format || "")}</p>
          <div class="tv-face-a-face">${d.participants.map((x) => visageTele(x, "grand")).join("")}</div>
          <ul class="tv-fiche">
            ${d.lieu ? `<li><b>Où</b>${esc(d.lieu)}</li>` : ""}
            ${d.animateurs ? `<li><b>Animé par</b>${esc(d.animateurs)}</li>` : ""}
            ${d.duree ? `<li><b>Durée</b>${esc(d.duree)}</li>` : ""}
            ${absents.length ? `<li><b>Absents</b>${absents.map((x) => esc(infoCandidat(x).nom)).join(", ")}</li>` : ""}
          </ul>
          <p class="tv-glisser">Faites défiler <span aria-hidden="true">↓</span></p>
        </div>
      </section>
      ${d.moments.map((m, i) => diapoMoment(d, m, i)).join("")}
      <section class="tv-diapo tv-fin" data-i="${d.moments.length + 1}" style="--c1:#1B2BB0;--c2:#A2338F">
        <div class="tv-diapo-corps">
          <h2 class="tv-titre">Vous avez tout vu.</h2>
          <p class="tv-texte">Et vous, de quel côté êtes-vous ? Placez-vous sur une affirmation, lisez le camp d'en face, voyez si vous bougez.</p>
          <div class="tv-fin-actions">
            <button type="button" class="btn principal grand" data-fin="debattre">Débattre à mon tour</button>
            <button type="button" class="btn" data-fin="profil">Ce qui change pour moi</button>
            ${d.replay ? `<a class="btn" href="${esc(d.replay.url)}" target="_blank" rel="noopener">${esc(d.replay.libelle)}</a>` : ""}
          </div>
          <details class="tv-sources"><summary>Toutes les sources</summary><ul>${d.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.titre)}</a></li>`).join("")}</ul></details>
        </div>
      </section>
    </div>`;
  fil.hidden = false;
  document.body.classList.add("scene-ouverte");
  const defile = $(".tv-defile", fil);
  defile.focus();

  // Suivre le moment affiché pour la barre de progression.
  const diapos = $$(".tv-diapo", fil);
  const barres = $$(".tv-progression i", fil);
  tele.observateur?.disconnect();
  tele.observateur = new IntersectionObserver((entrees) => {
    entrees.forEach((e) => {
      if (e.intersectionRatio < 0.6) { arreterVideos(e.target); return; }   // on a fait défiler : la vidéo s'arrête
      tele.actif = Number(e.target.dataset.i);
      barres.forEach((b, k) => b.classList.toggle("vu", k < tele.actif));
      e.target.classList.add("visible");
    });
  }, { root: defile, threshold: 0.6 });
  diapos.forEach((s) => tele.observateur.observe(s));
  if (depart) diapos[depart]?.scrollIntoView({ block: "start" });
  ecrireAdresse("debattre", new URLSearchParams({ vue: "tele", fil: id, ...(depart ? { m: depart } : {}) }));
}

function fermerFil() {
  const fil = $("#fil-tele");
  if (fil.hidden) return;
  tele.observateur?.disconnect();
  fil.hidden = true;
  fil.innerHTML = "";   // arrête une vidéo en cours
  document.body.classList.remove("scene-ouverte");
  ecrireAdresse("debattre", new URLSearchParams({ vue: "tele" }));
}

function aller(sens) {
  const diapos = $$("#fil-tele .tv-diapo");
  const cible = diapos[Math.max(0, Math.min(diapos.length - 1, tele.actif + sens))];
  cible?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function clicFil(e) {
  if (e.target.closest("[data-fermer-fil]")) return fermerFil();
  const video = e.target.closest(".tv-video");
  if (video) {
    arreterVideos($("#fil-tele"));   // une seule vidéo à la fois
    const bouton = video.outerHTML;
    const tmp = document.createElement("div");
    tmp.innerHTML = lecteurVideo(JSON.parse(video.dataset.video));
    tmp.firstElementChild.dataset.bouton = bouton;
    video.replaceWith(tmp.firstElementChild);
    return;
  }
  const prog = e.target.closest("[data-programme]");
  if (prog) { fermerFil(); ouvrir("programmes", { params: new URLSearchParams({ c: prog.dataset.programme }) }); return; }
  const fin = e.target.closest("[data-fin]");
  if (fin) { fermerFil(); ouvrir(fin.dataset.fin); return; }
  const part = e.target.closest("[data-partager]");
  if (part) {
    const url = `${location.origin}${location.pathname}#debattre?vue=tele&fil=${tele.fil.id}&m=${part.dataset.partager}`;
    try { await navigator.clipboard.writeText(url); $("small", part).textContent = "Copié"; }
    catch { $("small", part).textContent = "Copie impossible"; }
    setTimeout(() => { $("small", part).textContent = "Partager"; }, 1800);
  }
}

function brancherTele() {
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-fil]");
    if (b && !b.hasAttribute("data-vide")) ouvrirFil(b.dataset.fil);
  });
  $("#fil-tele").addEventListener("click", clicFil);
  document.addEventListener("keydown", (e) => {
    if ($("#fil-tele").hidden) return;
    if (e.key === "Escape") fermerFil();
    else if (["ArrowDown", "PageDown", "j"].includes(e.key)) { e.preventDefault(); aller(1); }
    else if (["ArrowUp", "PageUp", "k"].includes(e.key)) { e.preventDefault(); aller(-1); }
  });
}

// Appelé par ouvrirDebats() quand l'adresse demande la vue télé (lien partagé).
async function appliquerParamsTele(params) {
  await rendreVueTele();
  const id = params && params.get("fil");
  if (id && debatTele(id)) ouvrirFil(id, Number(params.get("m")) || 0);
}

document.addEventListener("DOMContentLoaded", () => {
  brancherTele();
  // Le premier changement d'onglet a lieu une fois candidats et photos chargés.
  document.addEventListener("onglet", () => rendreUneTele(), { once: true });
});

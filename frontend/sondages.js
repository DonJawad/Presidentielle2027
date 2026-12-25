"use strict";
/* Onglet Sondages : un sous-onglet par institut, trois périodes, et une projection.

   Tous les calculs (hypothèse principale, évolutions, tendance, projection)
   sont faits par Python (/api/sondages/…) ; ce fichier ne fait qu'afficher.
   Adresse : #sondages?i=ifop&p=6m */

const SOND = { instituts: null, inst: "ifop", periode: "6m", requete: 0 };
const LIB_PERIODE = { "1m": "1 mois", "6m": "6 mois", "12m": "12 mois" };
const pct = (v, d = 1) => `${nf(v, d)} %`;
const pts = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf(Math.abs(v), 1)} pt${Math.abs(v) >= 2 ? "s" : ""}`;
const nomCourt = (nom) => nom.split(" ").slice(1).join(" ") || nom;

async function ouvrirSondages(params) {
  if (params && params.get("i")) SOND.inst = params.get("i");
  if (params && ["1m", "6m", "12m"].includes(params.get("p"))) SOND.periode = params.get("p");
  if (!SOND.instituts) {
    try {
      SOND.instituts = (await api("/api/sondages")).instituts;
    } catch (e) {
      $("#sond-contenu").innerHTML = erreurHtml(e.message);
      return;
    }
  }
  if (!SOND.instituts.some((i) => i.id === SOND.inst)) SOND.inst = SOND.instituts[0].id;
  rendreOngletsInstituts();
  chargerSondages(false);
}

function rendreOngletsInstituts() {
  $("#sond-instituts").innerHTML = SOND.instituts.map((i) => `
    <button type="button" role="tab" data-inst="${esc(i.id)}" aria-selected="${i.id === SOND.inst}" style="--inst:${esc(i.couleur)}">
      <span class="inst-logo" role="img" aria-label="Logo ${esc(i.nom)}" style="background-image:url('${esc(i.logo.fichier)}')"></span>
      <span class="inst-texte"><b>${esc(i.nom)}</b><small>${i.nb_sondages} sondages${i.dernier ? ` · dernier le ${fmtDateCourt(i.dernier)}` : ""}</small></span>
    </button>`).join("");
  $$("#sond-periodes button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.p === SOND.periode));
}

async function chargerSondages(memoriser = true) {
  const n = ++SOND.requete;
  const zone = $("#sond-contenu");
  zone.setAttribute("aria-busy", "true");
  try {
    const d = await api(`/api/sondages/${encodeURIComponent(SOND.inst)}?periode=${SOND.periode}`);
    if (n !== SOND.requete) return;
    zone.innerHTML = d.disponible ? rendreSondages(d) : `<p class="chargement">Pas encore de sondage relevé pour cet institut.</p>`;
    brancherCourbeSondages(d);
    if (memoriser) ecrireAdresse("sondages", new URLSearchParams({ i: SOND.inst, p: SOND.periode }));
  } catch (e) {
    if (n === SOND.requete) zone.innerHTML = erreurHtml(e.message);
  } finally {
    zone.removeAttribute("aria-busy");
  }
}

/* En dessous de cet écart, un duel est dans la marge d'erreur (environ ± 2,5 points par candidat). */
const ECART_DUEL_NET = 5;

function evolutionHtml(v, autreListe) {
  if (autreListe) return `<span class="evo stable" title="Absent de la liste de candidats comparée">–</span>`;
  if (v === null || v === undefined) return `<span class="evo nouveau">nouveau</span>`;
  if (Math.abs(v) < 0.05) return `<span class="evo stable">stable</span>`;
  return `<span class="evo ${v > 0 ? "monte" : "descend"}">${v > 0 ? "▲" : "▼"} ${pts(v)}</span>`;
}

function rendreSondages(d) {
  const per = LIB_PERIODE[d.periode];
  const max = Math.max(...d.classement.map((c) => c.valeur));
  const ref = d.reference
    ? `Évolutions comparées au sondage ${esc(d.institut.nom)} du ${fmtDate(d.reference.date)}, le plus proche du début de la période parmi ceux qui la couvrent.${d.reference.absents.length ? ` La liste testée alors était différente (sans ${esc(d.reference.absents.map(nomCourt).join(", "))}) : une partie des écarts vient de là.` : ""}`
    : `Pas de sondage ${esc(d.institut.nom)} plus ancien que ${per} : évolutions indisponibles.`;

  const classement = d.classement.map((c, i) => `
    <li style="--c:${esc(c.couleur)}">
      <span class="rg">${i + 1}</span>
      <span class="cand-nom"${c.fourchette[1] > c.fourchette[0] ? ` title="De ${nf(c.fourchette[0], 1)} à ${nf(c.fourchette[1], 1)} % selon la liste de candidats testée"` : ""}><i class="pastille-c" aria-hidden="true"></i>${esc(c.nom)}</span>
      <span class="barre-sond"><i style="width:${(c.valeur / max) * 100}%"></i></span>
      <b class="val-sond">${pct(c.valeur)}</b>
      ${evolutionHtml(c.evolution, c.autre_liste)}
    </li>`).join("");

  const evol = (liste, sens) => liste.length ? liste.map((c) => `
      <li style="--c:${esc(c.couleur)}"><span class="ev-chiffre ${sens}">${pts(c.evolution)}</span>
        <span><b>${esc(c.nom)}</b><small>${pct(c.valeur)} aujourd'hui</small></span></li>`).join("")
    : `<li class="vide">Aucune ${sens === "monte" ? "hausse" : "baisse"} sur la période.</li>`;

  const pr = d.projection;
  const premier = pr.premier_tour.slice(0, 8);
  const maxP = Math.max(...premier.map((p) => Math.max(p.valeur, p.actuel)));
  const duel = pr.second_tour;
  const duelHtml = duel ? `
      <div class="duel-sond">
        <div class="duel-barre">${duel.resultats.map((r) => `<i style="width:${r.valeur}%;--c:${esc(r.couleur)}"></i>`).join("")}</div>
        <div class="duel-noms">${duel.resultats.map((r) => `<span><b>${esc(r.nom)}</b> ${pct(r.valeur)}</span>`).join("")}</div>
      </div>
      <p class="elu">${duel.resultats[0].valeur - duel.resultats[1].valeur < ECART_DUEL_NET
    ? "Trop serré pour départager : l'écart est dans la marge d'erreur."
    : `En tête si la tendance se poursuivait : <strong>${esc(duel.resultats[0].nom)}</strong>`}</p>
      <p class="legende">Second tour : tendance de ${nombreDe(duel.nb_sondages, "sondage")} ${esc(duel.origine === d.institut.nom ? d.institut.nom : "de tous les instituts")} sur ce duel ;
        dernier : ${esc(duel.dernier.institut)}, ${fmtDate(duel.dernier.date)}${duel.dernier.url ? ` (<a href="${esc(duel.dernier.url)}" target="_blank" rel="noopener noreferrer">source ↗</a>)` : ""}.</p>`
    : `<p class="legende">Le duel ${esc(pr.qualifies.join(" – "))} n'a pas encore été testé au second tour : pas de projection possible.</p>`;

  return `
    <div class="sond-tete">
      <p>Dernier sondage ${esc(d.institut.nom)} : <strong>${fmtDate(d.dernier.date)}</strong>${d.dernier.echantillon ? `, ${nf(d.dernier.echantillon, 0)} personnes interrogées` : ""}${d.dernier.hypotheses > 1 ? `, ${d.dernier.hypotheses} listes de candidats testées (la plus complète est affichée)` : ""}.
        ${d.dernier.url ? `<a href="${esc(d.dernier.url)}" target="_blank" rel="noopener noreferrer">Voir la publication ↗</a>` : ""}</p>
      <p class="legende">${ref}</p>
    </div>

    <div class="sond-grille">
      <section class="bloc" aria-labelledby="t-classement-sond">
        <h2 class="bloc-titre" id="t-classement-sond">Intentions de vote au premier tour</h2>
        <ol class="classement-sond">${classement}</ol>
      </section>
      <section class="bloc" aria-labelledby="t-evol-sond">
        <h2 class="bloc-titre" id="t-evol-sond">Les plus fortes évolutions sur ${per}</h2>
        <h3 class="sond-h3">En hausse</h3><ul class="evols">${evol(d.hausses, "monte")}</ul>
        <h3 class="sond-h3">En baisse</h3><ul class="evols">${evol(d.baisses, "descend")}</ul>
      </section>
    </div>

    <section class="bloc" aria-labelledby="t-courbe-sond">
      <h2 class="bloc-titre" id="t-courbe-sond">Évolution sur ${per}</h2>
      <p class="legende">${nombreDe(d.nb_sondages_periode, "sondage")} ${esc(d.institut.nom)} sur la période. Survolez la courbe pour lire les valeurs.</p>
      <div id="sond-courbe">${courbesSondagesSvg(d)}</div>
      <p class="lecture-courbe" id="sond-lecture"></p>
    </section>

    <section class="bloc projection" aria-labelledby="t-proj">
      <h2 class="bloc-titre" id="t-proj">Si la tendance des ${per} se poursuivait jusqu'au ${fmtDate(pr.date_premier_tour)}</h2>
      <p class="panier-intro">La tendance de chaque candidat sur la période est prolongée jusqu'au premier tour, puis celle du duel des deux premiers jusqu'au second tour.
        Ce n'est pas une prévision : les campagnes changent, et les sondages ne sont pas des votes.</p>
      <div class="proj-grille">
        <div>
          <h3 class="sond-h3">Premier tour projeté</h3>
          <ul class="proj-liste">${premier.map((p, i) => `
            <li style="--c:${esc(p.couleur)}" class="${i < 2 ? "qualifie" : ""}">
              <span class="cand-nom"><i class="pastille-c" aria-hidden="true"></i>${esc(p.nom)}</span>
              <span class="proj-barres" aria-hidden="true"><i class="actuel" style="width:${(p.actuel / maxP) * 100}%"></i><i class="projete" style="width:${(p.valeur / maxP) * 100}%"></i></span>
              <b>${pct(p.valeur)}</b><small>aujourd'hui ${pct(p.actuel)}</small>
            </li>`).join("")}</ul>
          <p class="legende">Barre pâle : aujourd'hui. Barre pleine : projection. Les deux premiers sont qualifiés pour le second tour.</p>
        </div>
        <div>
          <h3 class="sond-h3">Second tour projeté, le ${fmtDate(pr.date_second_tour)}</h3>
          ${duelHtml}
        </div>
      </div>
      <details class="approfondir">
        <summary>Comment est faite cette projection ?</summary>
        <p>Pour chaque candidat, on trace la droite qui résume le mieux ses scores dans les sondages ${esc(d.institut.nom)} de la période, puis on la prolonge jusqu'au jour du vote. Deux garde-fous évitent les emballements : il faut au moins trois sondages étalés sur 45 jours, sinon on garde le dernier score ; et d'ici l'élection, la tendance déplace un candidat d'au plus la moitié de ce qu'elle l'a déjà déplacé pendant la période, et jamais de plus de 5 points. Les scores sont ensuite remis à la même somme qu'aujourd'hui.</p>
        <p>Un sondage teste souvent plusieurs listes de candidats. On retient la plus complète, sans faire de moyenne : le score d'un candidat dépend de ceux qu'il a en face de lui.</p>
      </details>
    </section>

    <p class="legende">Source : recensement des sondages publiés, <a href="${esc(d.page)}" target="_blank" rel="noopener noreferrer">Wikipédia ↗</a>${d.releve ? `, relevé le ${fmtDate(d.releve.slice(0, 10))}` : ""} ; chaque sondage renvoie à la publication de l'institut.
      Logo : <a href="${esc(d.institut.logo.source)}" target="_blank" rel="noopener noreferrer">Wikimedia Commons, ${esc(d.institut.logo.licence)}</a>.</p>`;
}

/* Courbes : une ligne par candidat (les six premiers), libellés en bout de ligne. */
function geometrieSondages(d) {
  const W = 760, H = 300, m = { g: 36, d: 120, h: 14, b: 26 };
  const toutes = d.courbes.flatMap((c) => c.points);
  const jours = toutes.map(([t]) => Date.parse(t));
  const t0 = Math.min(...jours), t1 = Math.max(...jours);
  const vmax = Math.ceil(Math.max(...toutes.map(([, v]) => v)) / 5) * 5;
  const x = (t) => m.g + (W - m.g - m.d) * (t1 === t0 ? 0.5 : (Date.parse(t) - t0) / (t1 - t0));
  const y = (v) => m.h + (H - m.h - m.b) * (1 - v / vmax);
  return { W, H, m, x, y, vmax, t0, t1 };
}

function courbesSondagesSvg(d) {
  if (!d.courbes.length || !d.courbes.some((c) => c.points.length > 1)) {
    return `<p class="chargement">Un seul sondage sur la période : pas de courbe.</p>`;
  }
  const g = geometrieSondages(d);
  const grille = [];
  for (let v = 0; v <= g.vmax; v += g.vmax > 20 ? 10 : 5) {
    grille.push(`<line x1="${g.m.g}" x2="${g.W - g.m.d}" y1="${g.y(v)}" y2="${g.y(v)}" class="grille"/><text x="${g.m.g - 6}" y="${g.y(v) + 4}" text-anchor="end" class="axe">${v}</text>`);
  }
  const dates = [...new Set(d.courbes.flatMap((c) => c.points.map(([t]) => t)))].sort();
  const reperes = [dates[0], dates[Math.floor(dates.length / 2)], dates.at(-1)].filter((v, i, a) => a.indexOf(v) === i);
  const axeX = reperes.map((t) => `<text x="${g.x(t)}" y="${g.H - 6}" text-anchor="middle" class="axe">${esc(fmtMoisCourt(t.slice(0, 7)))}</text>`).join("");
  // Libellés en bout de ligne, écartés pour ne pas se chevaucher
  const fins = d.courbes.filter((c) => c.points.length).map((c) => ({ c, y: g.y(c.points.at(-1)[1]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < fins.length; i++) if (fins[i].y - fins[i - 1].y < 14) fins[i].y = fins[i - 1].y + 14;
  const lignes = d.courbes.map((c) => {
    const p = c.points.map(([t, v]) => `${g.x(t).toFixed(1)},${g.y(v).toFixed(1)}`);
    return `<g style="--c:${esc(c.couleur)}"><polyline class="ligne-sond" points="${p.join(" ")}" vector-effect="non-scaling-stroke"/>
      ${c.points.map(([t, v]) => `<circle cx="${g.x(t).toFixed(1)}" cy="${g.y(v).toFixed(1)}" r="3" class="pt-sond"/>`).join("")}</g>`;
  }).join("");
  const libelles = fins.map(({ c, y }) => `<text x="${g.W - g.m.d + 8}" y="${y + 4}" class="lib-fin" style="--c:${esc(c.couleur)}">${esc(nomCourt(c.nom))} ${nf(c.points.at(-1)[1], 1)}</text>`).join("");
  return `<svg viewBox="0 0 ${g.W} ${g.H}" class="courbe-sond" role="img" aria-label="Intentions de vote ${esc(d.institut.nom)} sur la période">
    ${grille.join("")}${axeX}${lignes}${libelles}
    <line class="curseur-sond" x1="0" x2="0" y1="${g.m.h}" y2="${g.H - g.m.b}" visibility="hidden"/>
  </svg>
  <ul class="legende-sond">${d.courbes.map((c) => `<li><i style="--c:${esc(c.couleur)}"></i>${esc(c.nom)}</li>`).join("")}</ul>`;
}

/* Survol : la date la plus proche et le score de chaque candidat ce jour-là. */
function brancherCourbeSondages(d) {
  const svg = $("#sond-courbe svg");
  if (!svg) return;
  const g = geometrieSondages(d);
  const dates = [...new Set(d.courbes.flatMap((c) => c.points.map(([t]) => t)))].sort();
  const lecture = $("#sond-lecture");
  const ligne = $(".curseur-sond", svg);
  const bouger = (e) => {
    const r = svg.getBoundingClientRect();
    const xv = (e.clientX - r.left) / r.width * g.W;
    const t = dates.reduce((a, b) => (Math.abs(g.x(b) - xv) < Math.abs(g.x(a) - xv) ? b : a));
    ligne.setAttribute("x1", g.x(t));
    ligne.setAttribute("x2", g.x(t));
    ligne.setAttribute("visibility", "visible");
    const vals = d.courbes.map((c) => [c.nom, (c.points.find(([x]) => x === t) || [])[1]]).filter(([, v]) => v !== undefined);
    lecture.textContent = `${fmtDate(t)} : ${vals.map(([n, v]) => `${nomCourt(n)} ${nf(v, 1)} %`).join(" · ")}`;
  };
  svg.addEventListener("pointermove", bouger);
  svg.addEventListener("pointerdown", bouger);
  svg.addEventListener("pointerleave", () => { ligne.setAttribute("visibility", "hidden"); lecture.textContent = ""; });
}

function brancherSondages() {
  $("#sond-instituts").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-inst]");
    if (!b || b.dataset.inst === SOND.inst) return;
    SOND.inst = b.dataset.inst;
    rendreOngletsInstituts();
    chargerSondages();
  });
  $("#sond-periodes").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-p]");
    if (!b || b.dataset.p === SOND.periode) return;
    SOND.periode = b.dataset.p;
    rendreOngletsInstituts();
    chargerSondages();
  });
}
brancherSondages();

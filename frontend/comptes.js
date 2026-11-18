"use strict";
/* Les comptes des programmes : recettes et dépenses approximatives (fourchette basse,
   centrale, haute), solde, et projection du déficit et de la dette jusqu'en 2032.
   Calculs faits par Python (/api/chiffrage) ; ce fichier affiche seulement. */

const TYPES_COMPTES = [
  ["depense", "Dépenses nouvelles", "cout"],
  ["baisse_impots", "Baisses d'impôts", "cout"],
  ["recette", "Recettes nouvelles", "gain"],
  ["economie", "Économies", "gain"],
];
const SCENARIOS_COMPTES = [
  ["prudent", "Prudent", "recettes et économies basses, dépenses hautes"],
  ["central", "Central", "valeurs centrales"],
  ["favorable", "Favorable", "recettes et économies hautes, dépenses basses"],
];
const md = (v, d = 0) => `${nf(v, d)} Md€`;
const mdSigne = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf(Math.abs(v), Math.abs(v) < 10 ? 1 : 0)} Md€`;
const pctPib = (v, d = 1) => `${nf(v, d)} %`;

/* --- Sur la fiche d'un candidat */
function comptesHtml(id) {
  const ch = etat.chiffrage && etat.chiffrage.candidats[id];
  if (!ch) return "";
  const c = identite(id);
  const max = Math.max(...TYPES_COMPTES.map(([t]) => ch.totaux[t].haut), 1);
  const lignes = TYPES_COMPTES.map(([t, libelle, sens]) => {
    const v = ch.totaux[t];
    const x = (n) => (n / max) * 100;
    return `<div class="compte-ligne ${sens}">
      <span class="cl-nom">${libelle}</span>
      <span class="cl-piste" title="${libelle} : de ${md(v.bas)} à ${md(v.haut)}, ${md(v.moyen)} en valeur centrale">
        <i class="cl-bande" style="left:${x(v.bas)}%;width:${Math.max(0.8, x(v.haut) - x(v.bas))}%"></i>
        <i class="cl-centre" style="left:${x(v.moyen)}%"></i>
      </span>
      <span class="cl-val"><b>${md(v.moyen)}</b><small>${nf(v.bas, 0)} à ${nf(v.haut, 0)}</small></span>
    </div>`;
  }).join("");
  const soldes = SCENARIOS_COMPTES.map(([s, nom, aide]) => {
    const sc = ch.scenarios[s];
    return `<div class="solde ${sc.solde_md >= 0 ? "positif" : "negatif"}${s === "central" ? " central" : ""}">
      <small>${nom}</small><b>${mdSigne(sc.solde_md)}</b><span>${sc.solde_pct >= 0 ? "+" : "−"}${nf(Math.abs(sc.solde_pct), 1)} pt de PIB par an</span>
      <em>${aide}</em></div>`;
  }).join("");
  const ref = etat.chiffrage.reference;
  const fin = ref.annees.length - 1;
  const cen = ch.scenarios.central;
  const postes = ch.postes.map((p) => `
    <tr><td>${esc(p.libelle)}${p.note ? `<small>${esc(p.note)}</small>` : ""}</td>
      <td>${esc(TYPES_COMPTES.find(([t]) => t === p.type)[1])}</td>
      <td>${nf(p.bas, 1)}</td><td><b>${nf(p.moyen, 1)}</b></td><td>${nf(p.haut, 1)}</td></tr>`).join("");

  return `<section class="comptes" style="--c:${esc(c.couleur)}" aria-labelledby="t-comptes">
    <h2 class="bloc-titre" id="t-comptes">Les comptes du programme</h2>
    <p class="comptes-resume">${esc(ch.resume)}</p>
    <div class="comptes-grille">
      <div>
        <p class="sous-titre">Par an, une fois les mesures appliquées (vers 2030)</p>
        ${lignes}
        <p class="legende">Barre : fourchette basse à haute. Trait : valeur centrale.</p>
      </div>
      <div>
        <p class="sous-titre">Ce que le programme rapporte (+) ou coûte (−) aux comptes publics</p>
        <div class="soldes">${soldes}</div>
      </div>
    </div>
    <p class="sous-titre">Déficit et dette publics jusqu'en ${ref.annees[fin]}</p>
    <div class="projections">
      <figure class="proj-graphe" data-mesure="deficit" data-id="${esc(id)}">
        <figcaption>Déficit public <span>en % du PIB</span></figcaption>
        ${grapheComptesSvg(ch, ref, "deficit")}
        <p class="lecture-courbe">En ${ref.annees[fin]} : ${pctPib(cen.deficit[fin])} en scénario central (${pctPib(ch.scenarios.favorable.deficit[fin])} à ${pctPib(ch.scenarios.prudent.deficit[fin])}), contre ${pctPib(ref.deficit[fin])} sans le programme.</p>
      </figure>
      <figure class="proj-graphe" data-mesure="dette" data-id="${esc(id)}">
        <figcaption>Dette publique <span>en % du PIB</span></figcaption>
        ${grapheComptesSvg(ch, ref, "dette")}
        <p class="lecture-courbe">En ${ref.annees[fin]} : ${pctPib(cen.dette[fin], 0)} en scénario central (${pctPib(ch.scenarios.favorable.dette[fin], 0)} à ${pctPib(ch.scenarios.prudent.dette[fin], 0)}), contre ${pctPib(ref.dette[fin], 0)} sans le programme.</p>
      </figure>
    </div>
    <ul class="legende-sond comptes-cle">
      <li><i class="cle-ref"></i>Sans le programme (budget 2027 puis déficit à ${nf(ref.deficit_ensuite, 1)} %)</li>
      <li><i class="cle-centre"></i>Scénario central</li>
      <li><i class="cle-bande"></i>Entre favorable et prudent</li>
    </ul>
    <details class="approfondir">
      <summary>Le détail poste par poste, et la méthode</summary>
      <div class="table-defile"><table class="table-comptes">
        <thead><tr><th>Mesure</th><th>Nature</th><th>Bas</th><th>Central</th><th>Haut</th></tr></thead>
        <tbody>${postes}</tbody>
      </table></div>
      <p>Montants en milliards d'euros par an, une fois les mesures pleinement appliquées. La fourchette va en général de l'estimation indépendante la plus prudente au montant annoncé par le candidat.</p>
      <p>Projection : le solde du programme s'applique progressivement (40 % en 2028, 70 % en 2029, en entier à partir de 2030) sur une trajectoire sans le programme (budget 2027, puis déficit de ${nf(ref.deficit_ensuite, 1)} % du PIB). La croissance nominale est fixée à ${nf(ref.croissance_nominale, 1)} % par an, et la dette supplémentaire coûte ${nf(ref.taux_interet_marginal, 1)} % d'intérêts. Ce calcul ne tient pas compte des effets des mesures sur la croissance, que chaque candidat juge favorables à son programme.</p>
      <p>Ce n'est pas un chiffrage officiel : aucun organisme indépendant n'a encore chiffré les programmes complets (l'Institut Montaigne prévoit de le faire au premier trimestre 2027).</p>
      <p class="sous-titre">Sources</p>
      <ul class="sources-comptes">${ch.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.titre)} ↗</a></li>`).join("")}
        ${ref.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.titre)} ↗</a></li>`).join("")}</ul>
    </details>
  </section>`;
}

/* Graphe : référence en pointillé, bande prudent–favorable, scénario central en trait plein. */
function geometrieComptes(ref, series, mesure) {
  const W = 360, H = 200, m = { g: 34, d: 12, h: 12, b: 24 };
  const toutes = series.flat();
  let min = Math.min(...toutes), max = Math.max(...toutes);
  if (mesure === "deficit") { min = Math.min(0, min); max = Math.max(6, max); }
  const pas = mesure === "deficit" ? 2 : 10;
  min = Math.floor(min / pas) * pas;
  max = Math.ceil(max / pas) * pas;
  const n = ref.annees.length;
  const x = (i) => m.g + (W - m.g - m.d) * i / (n - 1);
  const y = (v) => m.h + (H - m.h - m.b) * (1 - (v - min) / (max - min));
  return { W, H, m, x, y, min, max, pas };
}

function grapheComptesSvg(ch, ref, mesure) {
  const p = ch.scenarios.prudent[mesure], f = ch.scenarios.favorable[mesure], c = ch.scenarios.central[mesure], r = ref[mesure];
  const g = geometrieComptes(ref, [p, f, c, r], mesure);
  const ligne = (vals) => vals.map((v, i) => `${g.x(i).toFixed(1)},${g.y(v).toFixed(1)}`).join(" ");
  const bande = `${ligne(p)} ${f.map((v, i) => `${g.x(i).toFixed(1)},${g.y(v).toFixed(1)}`).reverse().join(" ")}`;
  const grille = [];
  for (let v = g.min; v <= g.max + 1e-9; v += g.pas) {
    grille.push(`<line x1="${g.m.g}" x2="${g.W - g.m.d}" y1="${g.y(v)}" y2="${g.y(v)}" class="grille"/><text x="${g.m.g - 5}" y="${g.y(v) + 4}" text-anchor="end" class="axe">${v}</text>`);
  }
  const seuil = mesure === "deficit" && g.min <= 3 && g.max >= 3
    ? `<line x1="${g.m.g}" x2="${g.W - g.m.d}" y1="${g.y(3)}" y2="${g.y(3)}" class="seuil"/><text x="${g.W - g.m.d}" y="${g.y(3) - 4}" text-anchor="end" class="axe">règle européenne : 3 %</text>` : "";
  const annees = ref.annees.map((a, i) => (i % 2 === 0 || i === ref.annees.length - 1)
    ? `<text x="${g.x(i)}" y="${g.H - 6}" text-anchor="middle" class="axe">${a}</text>` : "").join("");
  return `<svg viewBox="0 0 ${g.W} ${g.H}" class="graphe-comptes" role="img" aria-label="${mesure === "deficit" ? "Déficit" : "Dette"} public en % du PIB jusqu'en ${ref.annees.at(-1)}">
    ${grille.join("")}${seuil}${annees}
    <polygon points="${bande}" class="bande"/>
    <polyline points="${ligne(r)}" class="ref"/>
    <polyline points="${ligne(c)}" class="centre"/>
    ${c.map((v, i) => `<circle cx="${g.x(i)}" cy="${g.y(v)}" r="2.6" class="pt-centre"><title>${ref.annees[i]} : ${pctPib(v)} (sans le programme : ${pctPib(r[i])})</title></circle>`).join("")}
  </svg>`;
}

/* --- Sur la galerie : les sept programmes côte à côte */
function comparaisonComptesHtml() {
  const ch = etat.chiffrage;
  if (!ch) return "";
  const ids = etat.candidats.map((c) => c.id).filter((id) => ch.candidats[id]);
  const fin = ch.reference.annees.length - 1;
  const soldes = ids.flatMap((id) => SCENARIOS_COMPTES.map(([s]) => ch.candidats[id].scenarios[s].solde_md));
  const borne = Math.max(...soldes.map(Math.abs), 1);
  const x = (v) => 50 + (v / borne) * 50;
  const lignes = ids.map((id) => {
    const c = identite(id), sc = ch.candidats[id].scenarios;
    const a = x(Math.min(sc.prudent.solde_md, sc.favorable.solde_md)), b = x(Math.max(sc.prudent.solde_md, sc.favorable.solde_md));
    return `<li style="--c:${esc(c.couleur)}">
      <button type="button" class="cmp-nom" data-id="${esc(id)}">${esc(c.nom)}</button>
      <span class="cmp-piste" title="Solde : de ${mdSigne(sc.prudent.solde_md)} (prudent) à ${mdSigne(sc.favorable.solde_md)} (favorable)">
        <i class="cmp-bande" style="left:${a}%;width:${Math.max(0.8, b - a)}%"></i>
        <i class="cmp-centre" style="left:${x(sc.central.solde_md)}%"></i>
      </span>
      <b class="${sc.central.solde_md >= 0 ? "positif" : "negatif"}">${mdSigne(sc.central.solde_md)}</b>
      <span class="cmp-dette">${pctPib(sc.central.dette[fin], 0)}</span>
    </li>`;
  }).join("");
  return `<section class="bloc comparaison-comptes" aria-labelledby="t-cmp-comptes">
    <h2 class="bloc-titre" id="t-cmp-comptes">Les comptes des programmes, côte à côte</h2>
    <p class="panier-intro">Ce que chaque programme rapporterait (à droite du trait) ou coûterait (à gauche) aux comptes publics chaque année, une fois appliqué, et la dette qui en résulterait en ${ch.reference.annees[fin]}. Approximation, pas un chiffrage officiel.</p>
    <ol class="cmp-liste">
      <li class="cmp-tete"><span>Candidat</span><span class="cmp-axe"><em>coûte</em><em>rapporte</em></span><span>Solde central</span><span>Dette ${ch.reference.annees[fin]}</span></li>
      ${lignes}
    </ol>
    <p class="legende">Barre : du scénario prudent au scénario favorable. Trait : scénario central. Sans aucun programme, la dette atteindrait ${pctPib(ch.reference.dette[fin], 0)} du PIB en ${ch.reference.annees[fin]}. Cliquez sur un nom pour voir le détail.</p>
  </section>`;
}

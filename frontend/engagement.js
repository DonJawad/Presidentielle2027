/* ==========================================================================
   Engagement : ce qui donne envie de rester et de revenir, sans manipuler.

   Chaque bloc s'appuie sur un résultat de recherche connu :
     1. Compte à rebours du héros      urgence réelle (pas fabriquée), première impression en 50 ms (Lindgaard 2006)
     2. Questions « Testez-vous »      fossé de curiosité (Loewenstein 1994), récompense variable
     3. Exploration du site            effet Zeigarnik, effet de progression dotée (Nunes et Drèze 2006)
     4. « Et maintenant ? »            pas d'impasse en bas de page : plus de pages vues par visite
     5. Nouveautés depuis la visite    nouveauté, raison de revenir
     6. Apparition au défilement       divulgation progressive, mouvement qui guide l'œil
     7. Chiffres qui s'animent         rétroaction perçue en moins de 400 ms (seuil de Doherty)
     8. Barre de lecture               effet de gradient de but (Kivetz 2006)

   Tout est désactivé ou figé quand la personne demande moins d'animations.
   Rien n'est envoyé : la mémoire des visites reste dans ce navigateur.
   ========================================================================== */

(() => {
  const q = (sel, el = document) => el.querySelector(sel);
  const qq = (sel, el = document) => [...el.querySelectorAll(sel)];
  const calme = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const lire = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
  const ecrire = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch { /* navigation privée */ } };

  const RUBRIQUES = {
    situation:  ["La situation",    "Dette, inflation, taux : le décor du vote en 30 secondes."],
    programmes: ["Les programmes",  "Toutes les propositions, rangées par thème, expliquées simplement."],
    histoire:   ["Portraits",       "D'où viennent les candidats : études, métiers, parcours."],
    classement: ["Le classement",   "Bougez les curseurs : le classement change selon vos priorités."],
    profil:     ["Pour moi",        "Votre match politique, façon appli de rencontre : swipez les candidats."],
    sondages:   ["Les sondages",    "Qui monte, qui baisse, et où mène la tendance."],
    debattre:   ["Débats",          "Placez-vous, lisez le camp d'en face, voyez si vous bougez."],
    matieres:   ["Les prix",        "Votre inflation à vous, et votre panier selon l'enseigne."],
    methode:    ["Méthode",         "Comment les notes sont calculées, et ce qu'elles ne disent pas."],
  };
  // Suites logiques d'une rubrique à l'autre ; celles pas encore vues passent devant.
  const SUITES = {
    situation: ["programmes", "matieres", "profil"],
    programmes: ["profil", "classement", "histoire"],
    histoire: ["programmes", "sondages", "profil"],
    classement: ["profil", "programmes", "methode"],
    profil: ["debattre", "classement", "programmes"],
    sondages: ["histoire", "profil", "programmes"],
    debattre: ["profil", "sondages", "programmes"],
    matieres: ["situation", "profil", "programmes"],
    methode: ["classement", "profil", "situation"],
  };
  const TOUTES = ["accueil", ...Object.keys(RUBRIQUES)];

  const CLE_VUES = "p2027-rubriques-vues";
  const vues = new Set(lire(CLE_VUES, ["accueil"]));
  vues.add("accueil");   // progression dotée : on ne part jamais de zéro

  /* ------------------------------------------------------ 1. compte à rebours */

  function joursAvantVote() {
    const cible = typeof PREMIER_TOUR !== "undefined" ? PREMIER_TOUR : "2027-04-11";
    return Math.ceil((new Date(cible + "T08:00:00").getTime() - Date.now()) / 86400000);
  }

  function rendreCompteARebours() {
    const el = q("#hero-jours");
    if (!el) return;
    const j = joursAvantVote();
    if (j < 0) { el.closest(".hero-carte").hidden = true; return; }
    el.textContent = String(j);
    if (j <= 1) el.nextElementSibling.textContent = j === 1 ? "jour avant le premier tour" : "C'est aujourd'hui";
  }

  // Le bouton principal reste à portée de main une fois le héros sorti de l'écran (sauf sur le profil lui-même).
  function brancherCtaFlottant() {
    const cta = q("#cta-flottant"), hero = q(".hero");
    if (!cta || !hero) return;
    let heroVisible = true;
    const maj = () => {
      const surProfil = !q("#t-profil").hidden;
      const surAccueil = !q("#t-accueil").hidden;
      cta.hidden = surProfil || (surAccueil && heroVisible) || scrollY < 300;
    };
    new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; maj(); }).observe(hero);
    addEventListener("scroll", maj, { passive: true });
    document.addEventListener("onglet", () => requestAnimationFrame(maj));
  }

  /* ------------------------------------------------------ 2. testez-vous */

  // Uniquement des faits déjà présents sur le site, avec la rubrique où les retrouver.
  const QUESTIONS = [
    { q: "En octobre, la France a emprunté plus cher que…", choix: ["l'Allemagne", "l'Italie", "personne en zone euro"], bon: 1,
      exp: "La France a payé environ 40 points de base de plus que l'Italie, pourtant plus endettée et moins bien notée.", aller: "situation" },
    { q: "Quel est aujourd'hui le premier poste du budget de l'État ?", choix: ["L'Éducation nationale", "La Défense", "Les intérêts de la dette"], bon: 2,
      exp: "Les intérêts sont passés devant l'Éducation nationale. Ils ont augmenté de 18 % en un an au premier semestre.", aller: "situation" },
    { q: "En novembre, de combien le prix du gazole avait-il augmenté sur un an ?", choix: ["8 %", "28 %", "44 %"], bon: 1,
      exp: "28 %, après 47 % en octobre. L'énergie dans son ensemble a pris 18,6 %.", aller: "matieres" },
    { q: "La dépense publique française représente environ quelle part du PIB ?", choix: ["45 %", "51 %", "57 %"], bon: 2,
      exp: "Autour de 57 % : la plus élevée de l'OCDE, avec des impôts parmi les plus lourds, autour de 44 %.", aller: "situation" },
    { q: "En première lecture, combien de députés ont voté pour les recettes du budget 2027 ?", choix: ["Aucun", "Environ 120", "Une courte majorité"], bon: 0,
      exp: "Aucun : 458 voix contre, 0 pour. Le budget a finalement été adopté le 18 décembre, sans vote, avec le 49.3.", aller: "situation" },
    { q: "Avant octobre 2026, quand le taux à dix ans de la France avait-il dépassé 5 % pour la dernière fois ?", choix: ["En 2002", "En 2011", "En 2023"], bon: 0,
      exp: "En 2002. Il a franchi 5 % le 21 octobre, contre environ 4 % cet été.", aller: "situation" },
  ];
  const CLE_QUIZ = "p2027-quiz";
  const quiz = { i: lire(CLE_QUIZ, { i: 0 }).i % QUESTIONS.length, bons: 0, faits: 0 };

  function rendreQuiz() {
    const zone = q("#quiz");
    if (!zone) return;
    const x = QUESTIONS[quiz.i];
    zone.innerHTML = `
      <p class="engage-etiquette">Testez-vous <span>${quiz.faits ? `${quiz.bons} sur ${quiz.faits}` : `${QUESTIONS.length} questions`}</span></p>
      <p class="quiz-q">${x.q}</p>
      <div class="quiz-choix">${x.choix.map((c, i) => `<button type="button" data-i="${i}">${c}</button>`).join("")}</div>
      <div class="quiz-reponse" aria-live="polite"></div>`;
  }

  function repondreQuiz(i) {
    const zone = q("#quiz");
    const x = QUESTIONS[quiz.i];
    if (zone.dataset.repondu === String(quiz.i)) return;
    zone.dataset.repondu = String(quiz.i);
    quiz.faits++;
    if (i === x.bon) quiz.bons++;
    qq(".quiz-choix button", zone).forEach((b) => {
      const n = Number(b.dataset.i);
      b.disabled = true;
      if (n === x.bon) b.classList.add("bon");
      else if (n === i) b.classList.add("faux");
    });
    q(".engage-etiquette span", zone).textContent = `${quiz.bons} sur ${quiz.faits}`;
    q(".quiz-reponse", zone).innerHTML = `
      <p><strong>${i === x.bon ? "Exact." : "Pas tout à fait."}</strong> ${x.exp}</p>
      <div class="quiz-actions">
        <button type="button" class="btn petit principal" data-suivante>Question suivante</button>
        <button type="button" class="lien" data-aller-quiz="${x.aller}">En savoir plus : ${RUBRIQUES[x.aller][0]}</button>
      </div>`;
    ecrire(CLE_QUIZ, { i: (quiz.i + 1) % QUESTIONS.length });   // la prochaine visite commence à la question suivante
  }

  function brancherQuiz() {
    const zone = q("#quiz");
    if (!zone) return;
    zone.addEventListener("click", (e) => {
      const choix = e.target.closest(".quiz-choix button");
      if (choix) return repondreQuiz(Number(choix.dataset.i));
      if (e.target.closest("[data-suivante]")) {
        quiz.i = (quiz.i + 1) % QUESTIONS.length;
        delete zone.dataset.repondu;
        rendreQuiz();
        q(".quiz-choix button", zone)?.focus();
        return;
      }
      const aller = e.target.closest("[data-aller-quiz]");
      if (aller) ouvrir(aller.dataset.allerQuiz);
    });
    rendreQuiz();
  }

  /* ------------------------------------------------------ 3. exploration */

  function rendreExploration() {
    const zone = q("#exploration");
    if (!zone) return;
    const faites = TOUTES.filter((r) => vues.has(r)).length;
    const restantes = Object.keys(RUBRIQUES).filter((r) => !vues.has(r));
    const pct = Math.round((faites / TOUTES.length) * 100);
    zone.innerHTML = restantes.length ? `
      <p class="engage-etiquette">Votre visite <span>${faites} sur ${TOUTES.length}</span></p>
      <p class="explo-titre">${faites <= 2 ? "Vous venez d'arriver. Par où continuer ?" : `Plus que ${restantes.length} rubrique${restantes.length > 1 ? "s" : ""} à découvrir.`}</p>
      <div class="explo-piste" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Rubriques visitées"><i style="width:${pct}%"></i></div>
      <div class="explo-puces">${restantes.map((r) => `<button type="button" data-rubrique="${r}">${RUBRIQUES[r][0]}</button>`).join("")}</div>`
      : `
      <p class="engage-etiquette">Votre visite <span>tout vu</span></p>
      <p class="explo-titre">Vous avez fait le tour.</p>
      <div class="explo-piste complet"><i style="width:100%"></i></div>
      <p class="explo-texte">Les indicateurs se mettent à jour deux fois par jour, les programmes au fil de la campagne : la rubrique « Ce qui a changé » vous dira quoi relire.</p>`;
  }

  function marquerVue(nom) {
    if (!TOUTES.includes(nom) || vues.has(nom)) return;
    vues.add(nom);
    ecrire(CLE_VUES, [...vues]);
    rendreExploration();
    qq(".suite").forEach(rendreSuite);
  }

  /* ------------------------------------------------------ 4. et maintenant ? */

  function rendreSuite(nav) {
    const nom = nav.dataset.depuis;
    const pas = (SUITES[nom] || []).filter((r) => r !== nom);
    const tri = [...pas.filter((r) => !vues.has(r)), ...pas.filter((r) => vues.has(r))].slice(0, 2);
    nav.innerHTML = `<h2 class="suite-titre">Et maintenant ?</h2><div class="suite-cartes">${tri.map((r) => `
      <button type="button" data-rubrique="${r}">
        ${vues.has(r) ? "" : `<em>Pas encore vu</em>`}
        <strong>${RUBRIQUES[r][0]}</strong><span>${RUBRIQUES[r][1]}</span>
      </button>`).join("")}</div>`;
  }

  function poserSuites() {
    Object.keys(RUBRIQUES).forEach((nom) => {
      const section = q("#t-" + nom);
      if (!section || q(".suite", section)) return;
      const nav = document.createElement("nav");
      nav.className = "suite";
      nav.dataset.depuis = nom;
      nav.setAttribute("aria-label", "Rubriques suivantes");
      section.append(nav);
      rendreSuite(nav);
    });
  }

  /* ------------------------------------------------------ 5. nouveautés */

  // La date de référence est figée pour toute la session : recharger la page ne fait pas disparaître les pastilles.
  function dateReference() {
    let ref = null;
    try { ref = sessionStorage.getItem("p2027-ref-visite"); } catch { /* rien */ }
    if (ref === null) {
      ref = lire("p2027-derniere-visite", "");
      try { sessionStorage.setItem("p2027-ref-visite", ref); } catch { /* rien */ }
    }
    ecrire("p2027-derniere-visite", new Date().toISOString().slice(0, 10));
    return ref;
  }
  const REF_VISITE = dateReference();

  function marquerNouveautes(zone) {
    if (!REF_VISITE) return;   // première visite : tout serait « nouveau », donc rien ne l'est
    const lignes = qq(".journal-ligne[data-date]", zone).filter((l) => l.dataset.date > REF_VISITE && !q(".nouveau-badge", l));
    lignes.forEach((l) => q("strong", l)?.insertAdjacentHTML("afterbegin", `<span class="nouveau-badge">Nouveau</span> `));
    const titre = q("#titre-journal");
    if (titre && lignes.length && !q(".nouveau-compte", titre)) {
      titre.insertAdjacentHTML("beforeend", ` <span class="nouveau-compte">${lignes.length} depuis votre dernière visite</span>`);
    }
  }

  /* ------------------------------------------------------ 6 et 7. apparition, chiffres */

  const A_REVELER = ".bloc, .tuile, .choix > button, .portrait, .debat-carte, .carte, .duo > div, .engage > *, .suite-cartes > button, .rencontre, details.approfondir";
  const A_COMPTER = ".tuile-val, .infla-chiffre b, .panier-total b";
  const NOMBRE = /^(-|−|\+)?(\d{1,3}(?:[\s  ]\d{3})*|\d+)(,\d+)?$/;
  const dejaVus = new WeakSet();

  const observateur = calme ? null : new IntersectionObserver((entrees) => {
    entrees.forEach((e) => {
      if (!e.isIntersecting) return;
      observateur.unobserve(e.target);
      if (e.target.classList.contains("reveler")) e.target.classList.add("vu");
      else compter(e.target);
    });
  }, { rootMargin: "0px 0px -6% 0px", threshold: 0.08 });

  function compter(el) {
    const texte = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (!texte) return;
    const brut = texte.textContent.trim();
    const m = NOMBRE.exec(brut);
    if (!m) return;
    const dec = m[3] ? m[3].length - 1 : 0;
    const signe = m[1] || "";
    const cible = Number(m[2].replace(/[\s  ]/g, "") + (m[3] ? "." + m[3].slice(1) : ""));
    if (!isFinite(cible) || cible === 0) return;
    const fmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    const debut = performance.now(), duree = 900;
    const pas = (t) => {
      const k = Math.min(1, (t - debut) / duree);
      const v = cible * (1 - Math.pow(1 - k, 3));
      texte.textContent = k < 1 ? signe + fmt.format(v) : brut;
      if (k < 1) requestAnimationFrame(pas);
    };
    requestAnimationFrame(pas);
  }

  function preparer(racine) {
    if (calme || !racine.querySelectorAll) return;
    const cibles = racine.matches?.(A_REVELER) ? [racine, ...racine.querySelectorAll(A_REVELER)] : [...racine.querySelectorAll(A_REVELER)];
    cibles.forEach((el) => {
      if (dejaVus.has(el) || el.closest(".scene, dialog")) return;
      dejaVus.add(el);
      const rang = el.parentElement ? [...el.parentElement.children].indexOf(el) % 6 : 0;
      el.style.setProperty("--retard", `${rang * 55}ms`);
      el.classList.add("reveler");
      observateur.observe(el);
    });
    const nombres = racine.matches?.(A_COMPTER) ? [racine, ...racine.querySelectorAll(A_COMPTER)] : [...racine.querySelectorAll(A_COMPTER)];
    nombres.forEach((el) => { if (!dejaVus.has(el)) { dejaVus.add(el); observateur.observe(el); } });
  }

  /* ------------------------------------------------------ 8. barre de lecture */

  function brancherBarreLecture() {
    const barre = document.createElement("div");
    barre.className = "progression-lecture";
    barre.setAttribute("aria-hidden", "true");
    document.body.append(barre);
    let attente = false;
    const maj = () => {
      attente = false;
      const max = document.documentElement.scrollHeight - innerHeight;
      // Seulement sur les pages assez longues pour qu'on s'y perde.
      const utile = max > innerHeight * 0.8;
      barre.style.transform = `scaleX(${utile ? Math.min(1, scrollY / max) : 0})`;
    };
    addEventListener("scroll", () => { if (!attente) { attente = true; requestAnimationFrame(maj); } }, { passive: true });
    addEventListener("resize", maj);
    document.addEventListener("onglet", () => requestAnimationFrame(maj));
  }

  /* ------------------------------------------------------ démarrage */

  function demarrer() {
    rendreCompteARebours();
    brancherCtaFlottant();
    brancherQuiz();
    rendreExploration();
    poserSuites();
    brancherBarreLecture();

    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-rubrique]");
      if (b) ouvrir(b.dataset.rubrique);
    });
    document.addEventListener("onglet", (e) => marquerVue(e.detail));
    marquerVue((location.hash.slice(1).split("?")[0]) || "accueil");

    // Une fois apparu, l'élément redevient normal : son effet de survol (translateY) reprend la main.
    document.addEventListener("animationend", (e) => {
      if (e.animationName === "apparaitre-doux") e.target.classList.remove("reveler", "vu");
    });

    const main = q("main");
    preparer(main);
    marquerNouveautes(document);
    new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((n) => { if (n.nodeType === 1) preparer(n); });
        if (m.target.id === "journal" || m.target.closest?.("#journal")) marquerNouveautes(q("#journal"));
      }
    }).observe(main, { childList: true, subtree: true });
  }

  document.addEventListener("DOMContentLoaded", demarrer);
})();

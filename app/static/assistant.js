/* assistant.js — QCM Multi-Critères (Cache Global), Impact Macro & Robot Actu IA */
$(function () {
  const Q = window.Quant;
  if (!Q) return;
  const { esc, fmt } = Q;

  const ETAPES = [
    { id: 'capital', titre: '1. Capital & Enveloppe' },
    { id: 'strategie', titre: '2. Horizon & Stratégie' },
    { id: 'univers', titre: '3. Univers & Secteurs' },
    { id: 'macro', titre: '4. Macro & Devises' },
    { id: 'risque', titre: '5. Tolérance au Risque' },
    { id: 'execution', titre: '6. Exécution & Timing' }
  ];

  const SECTEURS_LISTE = [
    ['Technology', 'Technologie'],
    ['Healthcare', 'Santé'],
    ['Financial Services', 'Finance'],
    ['Consumer Cyclical', 'Conso. cyclique'],
    ['Consumer Defensive', 'Conso. défensive'],
    ['Industrials', 'Industrie'],
    ['Energy', 'Énergie'],
    ['Basic Materials', 'Matériaux'],
    ['Utilities', 'Services publics'],
    ['Real Estate', 'Immobilier'],
    ['Communication Services', 'Communication']
  ];

  let etape = 0;
  let resultatActuel = null;

  const etatQcm = {
    capital_total: 10000,
    budget_op: 1500,
    devise_compte: 'EUR',
    enveloppe: 'indifferent',
    fractions_actions: false,
    horizon: 'long',
    style: 'equilibre',
    portee: 'global',
    zones: ['Toutes'],
    cap_taille: 'toutes',
    secteurs_inclus: ['Tous'],
    secteurs_exclus: [],
    macro_mode: 'auto',
    macro_taux: 'stable',
    macro_regime: 'expansion',
    macro_matieres: 'neutre',
    devise_pref: 'toutes',
    niveau_risque: 'equilibre',
    risque_capital_pct: 1.5,
    stop_max_pct: 15,
    mode_ordre: 'limite_repli',
    eviter_resultats: true
  };

  const dlg = document.createElement('dialog');
  dlg.id = 'asst-dlg';
  document.body.appendChild(dlg);
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  function injecterBoutonOuverture() {
    if ($('#btn-ouvrir-assistant').length) return;
    const btn = $('<button type="button" id="btn-ouvrir-assistant" class="bouton">🧭 Assistant d\'allocation (QCM)</button>');
    const barre = $('.presets').first();
    if (barre.length) {
      barre.append(btn);
    } else {
      const bas = $('.rail-bas').first();
      const outils = $('<div class="rail-outils"></div>').append(btn);
      if (bas.length) bas.before(outils); else $('.tableau').before(btn);
    }
    btn.on('click', () => {
      etape = 0;
      resultatActuel = null;
      rendreQcm();
      if (!dlg.open) dlg.showModal();
    });
  }

  function lireMacroSession() {
    try {
      const brut = JSON.parse(sessionStorage.getItem('tq_macro_cache_v1') || 'null');
      return (brut && Array.isArray(brut.items)) ? brut.items : [];
    } catch (e) {
      return [];
    }
  }

  function renderEtape() {
    switch (etape) {
      case 0:
        return `
          <div class="asst-grid">
            <label class="prm-champ"><span>Capital total du portefeuille</span>
              <input type="number" id="q-capital" min="100" step="100" value="${etatQcm.capital_total}">
            </label>
            <label class="prm-champ"><span>Montant dédié à cette opération</span>
              <input type="number" id="q-budget" min="50" step="50" value="${etatQcm.budget_op}">
            </label>
            <label class="prm-champ"><span>Devise de votre compte</span>
              <select id="q-devise">
                ${['EUR', 'USD', 'CHF', 'GBP', 'CAD'].map(d => `<option value="${d}" ${etatQcm.devise_compte === d ? 'selected' : ''}>${d}</option>`).join('')}
              </select>
            </label>
            <label class="prm-champ"><span>Enveloppe fiscale</span>
              <select id="q-enveloppe">
                <option value="indifferent" ${etatQcm.enveloppe === 'indifferent' ? 'selected' : ''}>Indifférent / Global</option>
                <option value="pea" ${etatQcm.enveloppe === 'pea' ? 'selected' : ''}>PEA (Actions européennes uniquement)</option>
                <option value="cto" ${etatQcm.enveloppe === 'cto' ? 'selected' : ''}>Compte-Titres Ordinaire (CTO)</option>
              </select>
            </label>
          </div>
          <label class="prm-case" style="margin-top:10px;">
            <input type="checkbox" id="q-fractions" ${etatQcm.fractions_actions ? 'checked' : ''}>
            <span>Mon courtier autorise l'achat de fractions d'actions (sinon les titres plus chers que votre budget sont écartés)</span>
          </label>`;

      case 1:
        return `
          <div class="asst-grid">
            <label class="prm-champ"><span>Horizon d'investissement</span>
              <select id="q-horizon">
                <option value="court" ${etatQcm.horizon === 'court' ? 'selected' : ''}>Court terme (1 à 6 mois — priorité Score CT & momentum)</option>
                <option value="moyen" ${etatQcm.horizon === 'moyen' ? 'selected' : ''}>Moyen terme (6 à 24 mois — équilibre LT / CT)</option>
                <option value="long" ${etatQcm.horizon === 'long' ? 'selected' : ''}>Long terme (2 à 5+ ans — priorité Score LT & qualité)</option>
              </select>
            </label>
            <label class="prm-champ"><span>Style de gestion recherché</span>
              <select id="q-style">
                <option value="equilibre" ${etatQcm.style === 'equilibre' ? 'selected' : ''}>Équilibré (qualité + valorisation + tendance)</option>
                <option value="qualite" ${etatQcm.style === 'qualite' ? 'selected' : ''}>Qualité / Compounder (ROIC élevé, bilan sain)</option>
                <option value="value" ${etatQcm.style === 'value' ? 'selected' : ''}>Value / Décote (marge de sécurité DCF, PER bas)</option>
                <option value="croissance" ${etatQcm.style === 'croissance' ? 'selected' : ''}>Croissance (forte expansion du CA et momentum)</option>
                <option value="dividende" ${etatQcm.style === 'dividende' ? 'selected' : ''}>Rendement / Dividende pérenne (couvert par FCF)</option>
              </select>
            </label>
          </div>`;

      case 2:
        return `
          <div class="asst-grid">
            <label class="prm-champ"><span>Périmètre de recherche</span>
              <select id="q-portee">
                <option value="global" ${etatQcm.portee === 'global' ? 'selected' : ''}>Monde entier (tous les indices en cache)</option>
                <option value="indice_actuel" ${etatQcm.portee === 'indice_actuel' ? 'selected' : ''}>Uniquement l'indice ouvert à l'écran</option>
              </select>
            </label>
            <label class="prm-champ"><span>Zone géographique</span>
              <select id="q-zone">
                ${['Toutes', 'Europe', 'Amérique du Nord', 'Asie-Pacifique'].map(z =>
                  `<option value="${z}" ${(etatQcm.zones[0] || 'Toutes') === z ? 'selected' : ''}>${z}</option>`
                ).join('')}
              </select>
            </label>
            <label class="prm-champ"><span>Taille d'entreprise</span>
              <select id="q-cap">
                <option value="toutes" ${etatQcm.cap_taille === 'toutes' ? 'selected' : ''}>Toutes capitalisations</option>
                <option value="mega" ${etatQcm.cap_taille === 'mega' ? 'selected' : ''}>Mega Caps (&gt; 100 Md$)</option>
                <option value="large" ${etatQcm.cap_taille === 'large' ? 'selected' : ''}>Large Caps (10 à 100 Md$)</option>
                <option value="mid" ${etatQcm.cap_taille === 'mid' ? 'selected' : ''}>Mid Caps (2 à 10 Md$)</option>
                <option value="small" ${etatQcm.cap_taille === 'small' ? 'selected' : ''}>Small Caps (&lt; 2 Md$)</option>
              </select>
            </label>
          </div>
          <fieldset class="prm-cols" style="margin-top:10px;">
            <legend>Secteurs à exclure (optionnel)</legend>
            ${SECTEURS_LISTE.map(([code, lbl]) => `
              <label class="prm-case">
                <input type="checkbox" class="q-sec-exclu" value="${code}" ${etatQcm.secteurs_exclus.includes(code) ? 'checked' : ''}>
                <span>${esc(lbl)}</span>
              </label>
            `).join('')}
          </fieldset>`;

      case 3:
        return `
          <div class="asst-grid">
            <label class="prm-champ"><span>Analyse macroéconomique</span>
              <select id="q-macro-mode">
                <option value="auto" ${etatQcm.macro_mode === 'auto' ? 'selected' : ''}>Pilote Automatique (données live taux, pétrole, indices)</option>
                <option value="manuel" ${etatQcm.macro_mode === 'manuel' ? 'selected' : ''}>Mes propres convictions macro</option>
              </select>
            </label>
            <label class="prm-champ"><span>Exposition aux devises étrangères</span>
              <select id="q-devise-pref">
                <option value="toutes" ${etatQcm.devise_pref === 'toutes' ? 'selected' : ''}>Accepter toutes les devises (avec conversion FX)</option>
                <option value="devises_fortes" ${etatQcm.devise_pref === 'devises_fortes' ? 'selected' : ''}>Devises majeures uniquement (EUR, USD, CHF, GBP, JPY…)</option>
                <option value="locale_uniquement" ${etatQcm.devise_pref === 'locale_uniquement' ? 'selected' : ''}>Uniquement la devise de mon compte (${esc(etatQcm.devise_compte)})</option>
              </select>
            </label>
          </div>
          <div id="q-macro-manuel-bloc" class="asst-grid" style="margin-top:10px; ${etatQcm.macro_mode === 'manuel' ? '' : 'opacity:0.55;'}">
            <label class="prm-champ"><span>Trajectoire des taux</span>
              <select id="q-macro-taux" ${etatQcm.macro_mode === 'manuel' ? '' : 'disabled'}>
                <option value="stable" ${etatQcm.macro_taux === 'stable' ? 'selected' : ''}>Taux stables</option>
                <option value="hausse" ${etatQcm.macro_taux === 'hausse' ? 'selected' : ''}>Taux élevés / en hausse</option>
                <option value="baisse" ${etatQcm.macro_taux === 'baisse' ? 'selected' : ''}>Baisse des taux</option>
              </select>
            </label>
            <label class="prm-champ"><span>Régime économique</span>
              <select id="q-macro-regime" ${etatQcm.macro_mode === 'manuel' ? '' : 'disabled'}>
                <option value="expansion" ${etatQcm.macro_regime === 'expansion' ? 'selected' : ''}>Expansion (Risk-On)</option>
                <option value="ralentissement" ${etatQcm.macro_regime === 'ralentissement' ? 'selected' : ''}>Ralentissement / Défensif</option>
                <option value="stagflation" ${etatQcm.macro_regime === 'stagflation' ? 'selected' : ''}>Stagflation (Inflation persistante)</option>
              </select>
            </label>
            <label class="prm-champ"><span>Matières premières</span>
              <select id="q-macro-matieres" ${etatQcm.macro_mode === 'manuel' ? '' : 'disabled'}>
                <option value="neutre" ${etatQcm.macro_matieres === 'neutre' ? 'selected' : ''}>Neutre</option>
                <option value="energie_hausse" ${etatQcm.macro_matieres === 'energie_hausse' ? 'selected' : ''}>Pétrole / Énergie haussier</option>
                <option value="metaux_hausse" ${etatQcm.macro_matieres === 'metaux_hausse' ? 'selected' : ''}>Métaux industriels (Cuivre) haussiers</option>
                <option value="or_refuge" ${etatQcm.macro_matieres === 'or_refuge' ? 'selected' : ''}>Valeurs refuges (Or)</option>
              </select>
            </label>
          </div>`;

      case 4:
        return `
          <div class="asst-grid">
            <label class="prm-champ"><span>Exigence sur la solidité du bilan</span>
              <select id="q-risque">
                <option value="prudent" ${etatQcm.niveau_risque === 'prudent' ? 'selected' : ''}>Prudent (Altman sain, faible dette, volatilité contenue)</option>
                <option value="equilibre" ${etatQcm.niveau_risque === 'equilibre' ? 'selected' : ''}>Équilibré (garde-fous standards)</option>
                <option value="offensif" ${etatQcm.niveau_risque === 'offensif' ? 'selected' : ''}>Offensif (accepte une volatilité plus forte)</option>
              </select>
            </label>
            <label class="prm-champ"><span>Risque max par opération (% du capital total)</span>
              <input type="number" id="q-risque-cap" min="0.25" max="10" step="0.25" value="${etatQcm.risque_capital_pct}">
            </label>
            <label class="prm-champ"><span>Stop-Loss maximum toléré sur la ligne (%)</span>
              <input type="number" id="q-stop-max" min="4" max="35" step="1" value="${etatQcm.stop_max_pct}">
            </label>
          </div>`;

      case 5:
        return `
          <div class="asst-grid">
            <label class="prm-champ"><span>Mode d'entrée souhaité</span>
              <select id="q-ordre">
                <option value="limite_repli" ${etatQcm.mode_ordre === 'limite_repli' ? 'selected' : ''}>Ordre limite intelligent (optimise le prix selon RSI & MM200)</option>
                <option value="marche" ${etatQcm.mode_ordre === 'marche' ? 'selected' : ''}>Exécution immédiate au cours actuel</option>
              </select>
            </label>
          </div>
          <label class="prm-case" style="margin-top:10px;">
            <input type="checkbox" id="q-eviter-res" ${etatQcm.eviter_resultats ? 'checked' : ''}>
            <span>Écarter les sociétés publiant leurs résultats trimestriels dans moins de 10 jours</span>
          </label>
          <p class="prm-note" style="margin-top:10px;">
            Le moteur va analyser ${etatQcm.portee === 'global' ? 'l\'ensemble des indices en cache' : 'l\'indice ouvert à l\'écran'}, appliquer vos contraintes macro et bilancielles, puis dimensionner la taille exacte de position.
          </p>`;

      default:
        return '';
    }
  }

  function sauvegarderEtapeCourante() {
    if (etape === 0) {
      etatQcm.capital_total = Math.max(100, parseFloat($('#q-capital').val()) || 10000);
      etatQcm.budget_op = Math.max(50, parseFloat($('#q-budget').val()) || 1500);
      etatQcm.devise_compte = $('#q-devise').val() || 'EUR';
      etatQcm.enveloppe = $('#q-enveloppe').val() || 'indifferent';
      etatQcm.fractions_actions = $('#q-fractions').is(':checked');
    } else if (etape === 1) {
      etatQcm.horizon = $('#q-horizon').val() || 'long';
      etatQcm.style = $('#q-style').val() || 'equilibre';
    } else if (etape === 2) {
      etatQcm.portee = $('#q-portee').val() || 'global';
      etatQcm.zones = [$('#q-zone').val() || 'Toutes'];
      etatQcm.cap_taille = $('#q-cap').val() || 'toutes';
      etatQcm.secteurs_exclus = $('.q-sec-exclu:checked').map((_, el) => el.value).get();
    } else if (etape === 3) {
      etatQcm.macro_mode = $('#q-macro-mode').val() || 'auto';
      etatQcm.devise_pref = $('#q-devise-pref').val() || 'toutes';
      etatQcm.macro_taux = $('#q-macro-taux').val() || 'stable';
      etatQcm.macro_regime = $('#q-macro-regime').val() || 'expansion';
      etatQcm.macro_matieres = $('#q-macro-matieres').val() || 'neutre';
    } else if (etape === 4) {
      etatQcm.niveau_risque = $('#q-risque').val() || 'equilibre';
      etatQcm.risque_capital_pct = parseFloat($('#q-risque-cap').val()) || 1.5;
      etatQcm.stop_max_pct = parseFloat($('#q-stop-max').val()) || 15;
    } else if (etape === 5) {
      etatQcm.mode_ordre = $('#q-ordre').val() || 'limite_repli';
      etatQcm.eviter_resultats = $('#q-eviter-res').is(':checked');
    }
  }

  function rendreQcm() {
    const pct = Math.round(((etape + 1) / ETAPES.length) * 100);
    dlg.innerHTML = `
      <div class="prm-in asst-in">
        <form method="dialog" class="cmp-fermer"><button aria-label="Fermer">×</button></form>
        <h2>Assistant d'Allocation &amp; d'Exécution</h2>
        <div class="asst-steps">
          ${ETAPES.map((st, idx) => `<span class="asst-step ${idx === etape ? 'actif' : (idx < etape ? 'fait' : '')}">${esc(st.titre)}</span>`).join('')}
        </div>
        <div class="asst-progress"><div style="width:${pct}%;"></div></div>
        <div class="prm-corps">${renderEtape()}</div>
        <div class="prm-pied">
          <span id="asst-status" role="status"></span>
          <div style="display:flex; gap:8px; margin-left:auto;">
            ${etape > 0 ? '<button type="button" class="lien-bouton" id="asst-prev">← Précédent</button>' : ''}
            ${etape < ETAPES.length - 1
              ? '<button type="button" class="bouton" id="asst-next">Suivant →</button>'
              : '<button type="button" class="bouton" id="asst-run">Lancer l\'analyse quantitative</button>'}
          </div>
        </div>
      </div>`;

    $('#q-macro-mode').on('change', function () {
      sauvegarderEtapeCourante();
      rendreQcm();
    });
    $('#asst-prev').on('click', () => { sauvegarderEtapeCourante(); etape -= 1; rendreQcm(); });
    $('#asst-next').on('click', () => { sauvegarderEtapeCourante(); etape += 1; rendreQcm(); });
    $('#asst-run').on('click', lancerAnalyse);
  }

  async function lancerAnalyse() {
    sauvegarderEtapeCourante();
    const btn = $('#asst-run').prop('disabled', true).text('Analyse en cours…');
    const libelleUnivers = etatQcm.portee === 'global' ? 'cache mondial' : 'indice ouvert';
    $('#asst-status').text(`1/3 Sélection mathématique (${libelleUnivers}) · 2/3 Impact macro · 3/3 Robot actualités IA…`);

    try {
      const lignesEnvoyees = etatQcm.portee === 'indice_actuel' ? Object.values(Q.donnees || {}) : [];
      const resp = await fetch('/api/assistant/analyser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qcm: etatQcm,
          portee: etatQcm.portee,
          macro_items: lireMacroSession(),
          lignes: lignesEnvoyees
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.erreur || `Erreur HTTP ${resp.status}`);
      resultatActuel = data;
      rendreResultats(data);
    } catch (err) {
      $('#asst-status').html(`<span style="color:var(--rouge);">${esc(err.message)}</span>`);
      btn.prop('disabled', false).text('Relancer l\'analyse');
    }
  }

  function rendreBlocRobotActu(actu) {
    if (!actu || actu.statut === 'en_attente' || actu.statut === 'indisponible') {
      return '<span class="discret">Robot Actu IA : non exécuté</span>';
    }
    const sc = actu.score;
    const cls = sc === null || sc === undefined ? '' : (sc >= 60 ? 'pos' : (sc <= 40 ? 'neg' : ''));
    const badgeScore = sc !== null && sc !== undefined ? ` <strong class="${cls}">(${sc}/100)</strong>` : '';
    const articles = Array.isArray(actu.articles) ? actu.articles : [];

    const liensHtml = articles.length
      ? `<ul style="margin:6px 0 0 16px; padding:0; font-size:0.82rem;">`
        + articles.map(a => {
          const scArt = a.score !== null && a.score !== undefined ? ` (${a.score}/100)` : '';
          return `<li style="margin-bottom:3px;"><a href="${esc(a.url || '#')}" target="_blank" rel="noopener noreferrer">${esc(a.titre)}</a> <span class="discret">— ${esc(a.source)}${esc(scArt)}</span></li>`;
        }).join('')
        + `</ul>`
      : '';

    return `
      <div style="width:100%; padding:8px 10px; border-left:3px solid var(--marine); background:var(--papier); border-radius:4px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <span><strong>Robot Actu IA :</strong> ${esc(actu.verdict || 'Neutre')}${badgeScore}</span>
          <small class="discret">${actu.nb_articles || 0} article(s) analysé(s)</small>
        </div>
        ${actu.synthese ? `<div class="discret" style="font-size:0.83rem; margin-top:4px;">${esc(actu.synthese)}</div>` : ''}
        ${liensHtml}
      </div>`;
  }

  function rendreResultats(data) {
    const podium = data.podium || [];
    const stats = data.stats || {};
    const macro = data.macro || {};

    if (!podium.length) {
      const rejets = stats.rejets || {};
      const detailRejets = Object.entries(rejets)
        .sort((a, b) => b[1] - a[1])
        .map(([motif, nb]) => `<li><code>${esc(motif)}</code> : ${nb} titre(s)</li>`)
        .join('');
      dlg.innerHTML = `
        <div class="prm-in asst-in">
          <form method="dialog" class="cmp-fermer"><button aria-label="Fermer">×</button></form>
          <h2>Aucun titre ne correspond à l'ensemble de vos critères</h2>
          <p class="prm-note">Sur ${stats.univers_total || 0} titres analysés, vos filtres ont écarté tous les candidats :</p>
          ${detailRejets ? `<ul style="font-size:0.88rem; margin:8px 0 12px 18px;">${detailRejets}</ul>` : ''}
          <div class="prm-pied">
            <button type="button" class="bouton" id="asst-back-qcm">Modifier mes critères</button>
          </div>
        </div>`;
      $('#asst-back-qcm').on('click', () => { etape = 0; rendreQcm(); });
      return;
    }

    const cartesHtml = podium.map((item, idx) => {
      const ex = item.execution;
      const rangBadge = idx === 0 ? '★ Recommandation n°1' : `Alternative n°${idx + 1}`;
      const devC = esc(item.devise_compte);
      const devT = esc(item.devise);
      const sMath = item.score_math !== undefined ? item.score_math : item.score_perso;
      const sMacro = Number(item.score_macro || 0);
      const sActu = Number(item.score_actu || 0);

      return `
        <article class="asst-card ${idx === 0 ? 'top1' : ''}" data-idx="${idx}">
          <div class="asst-card-head">
            <div>
              <span class="asst-rank">${rangBadge}</span>
              ${item.eligible_pea ? '<span class="asst-pea">PEA</span>' : ''}
              <h3>${esc(item.ticker)} — ${esc(item.nom)}</h3>
              <small class="discret">${esc(item.secteur_fr)} · ${(item.indices || []).join(', ')} · Profil : ${esc(item.profil_lt_ct)}</small>
            </div>
            <div class="asst-scores-box">
              <div class="asst-score-main"><span>Score Final</span><strong>${fmt(item.score_perso, 0)}/100</strong></div>
              <small>Math ${fmt(sMath, 0)} · Macro ${sMacro >= 0 ? '+' : ''}${fmt(sMacro, 0)} · Actu ${sActu >= 0 ? '+' : ''}${fmt(sActu, 0)}</small>
            </div>
          </div>

          <div class="asst-ticket">
            <div><span>Quantité à acheter</span><strong class="asst-qte">${ex.quantite} actions</strong></div>
            <div><span>Prix limite conseillé</span><strong>${fmt(ex.prix_entree, 2)} ${devT}</strong><small>${esc(ex.type_ordre)}</small></div>
            <div><span>Stop-Loss (-${fmt(ex.stop_pct, 1)} %)</span><strong class="neg">${fmt(ex.prix_stop, 2)} ${devT}</strong><small>Perte max : <span class="asst-perte">${fmt(ex.perte_max_compte, 0)}</span> ${devC}</small></div>
            <div><span>Objectif (+${fmt(ex.potentiel_pct, 1)} %)</span><strong class="pos">${fmt(ex.prix_cible, 2)} ${devT}</strong><small>R/R : ${fmt(ex.rr_ratio, 2)}x</small></div>
          </div>

          <div class="asst-slider-row">
            <label>Ajuster le montant engagé : <strong class="asst-montant-lbl">${fmt(ex.montant_engage_compte, 0)} ${devC}</strong>
              <small class="discret">(${fmt(ex.poids_portefeuille_pct, 1)} % du capital · Reliquat cash : <span class="asst-reliquat">${fmt(ex.reliquat_compte, 0)}</span> ${devC})</small>
            </label>
            <input type="range" class="asst-budget-slider" data-idx="${idx}" min="50" max="${Math.max(100, etatQcm.budget_op)}" step="25" value="${Math.round(ex.montant_engage_compte)}">
          </div>

          <div class="asst-details">
            <div>
              <strong>Sélection Math &amp; Impact Macro :</strong>
              <ul>${(item.raisons || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul>
            </div>
            <div>
              <strong>Timing &amp; Vigilances :</strong>
              <ul>
                <li>${esc(ex.timing_tech)}</li>
                ${(ex.agenda || []).map(a => `<li>${esc(a)}</li>`).join('')}
                ${(item.vigilances || []).map(v => `<li>${esc(v)}</li>`).join('')}
              </ul>
            </div>
          </div>

          <div class="asst-card-foot" style="flex-direction:column; align-items:stretch; gap:8px;">
            ${rendreBlocRobotActu(item.actu)}
            <div style="display:flex; justify-content:flex-end;">
              <button type="button" class="lien-bouton asst-voir-tableau" data-ticker="${esc(item.ticker)}" data-indice="${esc(item.indice || '')}">Inspecter dans le tableau →</button>
            </div>
          </div>
        </article>`;
    }).join('');

    dlg.innerHTML = `
      <div class="prm-in asst-in">
        <form method="dialog" class="cmp-fermer"><button aria-label="Fermer">×</button></form>
        <h2>Plan d'Allocation Recommandé (Top ${podium.length})</h2>
        <p class="prm-note">
          <strong>Pipeline :</strong> Top 3 mathématique → ajustement macro (<em>${esc(macro.resume || '')}</em>) → scan Robot Actu IA ·
          <strong>${stats.eligibles || 0}</strong> titres éligibles sur <strong>${stats.univers_total || 0}</strong>.
        </p>
        <div class="asst-podium">${cartesHtml}</div>
        <div class="prm-pied">
          <small class="discret">Simulation quantitative paramétrée selon vos critères — ne constitue pas un conseil en investissement.</small>
          <button type="button" class="lien-bouton" id="asst-back-qcm" style="margin-left:auto;">← Modifier le QCM</button>
        </div>
      </div>`;

    $('#asst-back-qcm').on('click', () => { etape = 0; rendreQcm(); });

    $('.asst-budget-slider').on('input', function () {
      const idx = parseInt(this.dataset.idx, 10);
      const item = podium[idx];
      if (!item) return;
      const ex = item.execution;
      const card = $(this).closest('.asst-card');
      const montantCompte = parseFloat(this.value) || 0;
      const margeFx = item.devise !== item.devise_compte ? 0.9975 : 1.0;
      const montantLocal = montantCompte * margeFx * (ex.taux_fx || 1.0);
      const qte = ex.fractions
        ? Math.round((montantLocal / ex.prix_entree) * 1000) / 1000
        : Math.floor(montantLocal / ex.prix_entree);
      const engageLocal = qte * ex.prix_entree;
      const engageCompte = ex.taux_fx > 0 ? engageLocal / ex.taux_fx : engageLocal;
      const perteMax = engageCompte * (ex.stop_pct / 100.0);
      const reliquat = Math.max(0, etatQcm.budget_op - engageCompte);

      card.find('.asst-qte').text(`${qte} actions`);
      card.find('.asst-montant-lbl').text(`${fmt(engageCompte, 0)} ${item.devise_compte}`);
      card.find('.asst-perte').text(fmt(perteMax, 0));
      card.find('.asst-reliquat').text(fmt(reliquat, 0));
    });

    $('.asst-voir-tableau').on('click', function () {
      const tk = (this.dataset.ticker || '').toUpperCase();
      const idx = this.dataset.indice || '';
      dlg.close();
      if (Q.donnees && Q.donnees[tk] && typeof Q.focaliserTicker === 'function') {
        Q.focaliserTicker(tk);
        document.querySelector('.tableau')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (idx) {
        window.location.href = `/run?indice=${encodeURIComponent(idx)}&focus=${encodeURIComponent(tk)}`;
      }
    });
  }

  injecterBoutonOuverture();
});
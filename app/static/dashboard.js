/* dashboard.js - Tableau de bord complet */
window.Quant = window.Quant || {};

function extraireDateMaj(row) {
  if (!row) return null;
  if (row.last_updated) {
    const parsed = new Date(row.last_updated);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (typeof row.maj === 'string') {
    const m = row.maj.trim().match(/^(?:(\d{2})\/(\d{2})(?:\/(\d{4}))?\s+)?(\d{2}):(\d{2})\s*UTC$/i);
    if (m) {
      const now = new Date();
      const annee = m[3] ? parseInt(m[3], 10) : now.getUTCFullYear();
      const mois = m[2] ? parseInt(m[2], 10) - 1 : now.getUTCMonth();
      const jour = m[1] ? parseInt(m[1], 10) : now.getUTCDate();
      const d = new Date(Date.UTC(annee, mois, jour, parseInt(m[4], 10), parseInt(m[5], 10)));
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return null;
}

function formaterDateLocale(row) {
  const d = extraireDateMaj(row);
  if (!d) return (row && row.maj) ? row.maj : '—';
  const dateStr = d.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
  const heureStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${dateStr} ${heureStr}`;
}

function tooltipDateLocale(row) {
  const d = extraireDateMaj(row);
  if (!d) return '';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'heure locale';
  return `${d.toLocaleString([], {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })} (${tz})`;
}

$(function () {
  const CFG = window.CFG;
  if (window.Reglages && CFG && CFG.indice) {
    window.Reglages.set('dernier_indice', CFG.indice);
  }

  const urlParams = new URLSearchParams(window.location.search);
  let focusTicker = (urlParams.get('focus') || '').trim().toUpperCase();
  let focusAutoOuvert = false;

  const LISTES_DEFAUT = ['À renforcer', 'Long terme', 'Surveillance'];
  let watchlists = { lists: [...LISTES_DEFAUT], items: {} };
  try {
    const cacheWl = JSON.parse(localStorage.getItem('quant_watchlists') || 'null');
    if (cacheWl && Array.isArray(cacheWl.lists) && cacheWl.items) {
      watchlists = cacheWl;
    }
  } catch (e) {}

  const donnees = {};
  const lignes = {};
  const devisesVues = new Set();
  let total = 0, termine = false;

  const ND = '<span class="nd">–</span>';
  const vide = v => v === null || v === undefined || Number.isNaN(v);
  const fmt = (v, d = 1, suf = '') => vide(v) ? ND : Number(v).toFixed(d).replace('.', ',') + suf;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SECTEURS_FR = {
    'Technology': 'Technologie', 'Healthcare': 'Santé', 'Financial Services': 'Finance',
    'Consumer Cyclical': 'Conso. cyclique', 'Consumer Defensive': 'Conso. défensive', 'Industrials': 'Industrie',
    'Energy': 'Énergie', 'Basic Materials': 'Matériaux', 'Utilities': 'Services publics',
    'Real Estate': 'Immobilier', 'Communication Services': 'Communication'
  };
  const classeSigne = v => vide(v) ? '' : (v > 0 ? 'pos' : (v < 0 ? 'neg' : ''));

  Object.assign(window.Quant, { donnees, esc, fmt, vide, SECTEURS_FR });

  function listesDuTicker(tk) {
    return Array.isArray(watchlists.items[tk]) ? watchlists.items[tk] : [];
  }

  function sauverWatchlistsLocal() {
    try { localStorage.setItem('quant_watchlists', JSON.stringify(watchlists)); } catch (e) {}
  }

  function synchroniserSelectWatchlists() {
    const sel = $('#f-fav');
    if (!sel.length) return;
    const valActuelle = sel.val();
    let html = '<option value="">Toutes</option><option value="__ANY__">Dans une liste (★)</option>';
    watchlists.lists.forEach(nom => {
      html += `<option value="${esc(nom)}">${esc(nom)}</option>`;
    });
    sel.html(html);
    if (valActuelle && sel.find(`option[value="${valActuelle.replace(/"/g, '\\"')}"]`).length) {
      sel.val(valActuelle);
    }
  }

  function rafraichirEtoiles() {
    $('.etoile').each(function () {
      const tk = this.dataset.ticker;
      const lst = listesDuTicker(tk);
      const actif = lst.length > 0;
      $(this).toggleClass('actif', actif);
      this.title = actif ? `Listes : ${lst.join(', ')}` : 'Ajouter à une liste de suivi';
      this.textContent = lst.length > 1 ? `★${lst.length}` : '★';
    });
  }

  synchroniserSelectWatchlists();

  fetch('/api/user/watchlists')
    .then(r => r.ok ? r.json() : null)
    .then(d => {
      if (d && Array.isArray(d.lists) && d.items) {
        watchlists = { lists: d.lists, items: d.items };
        sauverWatchlistsLocal();
        synchroniserSelectWatchlists();
        const savedFav = window.Reglages ? (window.Reglages.lire('filtres_tableau') || {}).fav : '';
        const selFav = $('#f-fav');
        if (savedFav && selFav.length && selFav.find(`option[value="${savedFav.replace(/"/g, '\\"')}"]`).length) {
          selFav.val(savedFav);
        }
        rafraichirEtoiles();
        if (typeof table !== 'undefined' && table.draw) {
          table.draw(false);
        }
      }
    }).catch(() => {});

  function aideTerme(cle, ticker) {
    if (!cle || !(window.GLOSSAIRE_FINANCIER && window.GLOSSAIRE_FINANCIER[cle])) return '';
    const g = window.GLOSSAIRE_FINANCIER[cle];
    const tkAttr = ticker ? ` data-ticker="${esc(ticker)}"` : '';
    return `<button type="button" class="aide-terme" data-terme="${esc(cle)}"${tkAttr} title="Voir l'explication : ${esc(g.titre)}" aria-label="Explication ${esc(g.titre)}">?</button>`;
  }

  function colNum(champ, titre, aide, d, suf, classeFn) {
    return {
      data: champ, defaultContent: '', className: 'num',
      title: `<span title="${esc(aide)}">${titre}</span>`,
      render: (v, type, r) => {
        if (type === 'export') return vide(v) ? '' : v;
        if (type !== 'display') return vide(v) ? -1e12 : v;
        return vide(v) ? ND : `<span class="${classeFn ? classeFn(v, r) : ''}">${fmt(v, d, suf)}</span>`;
      }
    };
  }

  const dl = (label, valeur, aide, cleGlossaire, ticker) =>
    `<div><dt title="${esc(aide || '')}">${label}${aideTerme(cleGlossaire, ticker)}</dt><dd>${valeur}</dd></div>`;

  const COLONNES = [
    { data: null, orderable: false, className: 't-g', title: '', width: '58px',
      render: (d, type, r) => {
        const lst = listesDuTicker(r.ticker);
        const actif = lst.length > 0;
        if (type !== 'display') return actif ? 1 : 0;
        const labelEtoile = lst.length > 1 ? `★${lst.length}` : '★';
        const tipEtoile = actif ? `Listes : ${lst.join(', ')}` : 'Ajouter à une liste de suivi';
        return `<i class="etoile ${actif ? 'actif' : ''}" data-ticker="${esc(r.ticker)}" role="button" tabindex="0" aria-label="Gérer les listes de suivi" title="${esc(tipEtoile)}">${labelEtoile}</i>`
          + `<button type="button" class="cmp ${(window.Quant && window.Quant.cmpSel || []).includes(r.ticker) ? 'actif' : ''}" data-ticker="${esc(r.ticker)}" title="Ajouter au comparateur" aria-label="Comparer ${esc(r.ticker)}">⇄</button>`;
      } },
    { data: 'ticker', className: 't-g col-titre', title: 'Titre',
      render: (v, type, r) => {
        if (type === 'filter') return `${v} ${r.nom}`;
        if (type !== 'display') return v;
        let badgeCal = '';
        const cal = r && r.calendrier;
        if (cal) {
          const auj = new Date();
          auj.setHours(0, 0, 0, 0);
          const diffJ = iso => {
            if (!iso) return null;
            const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
            if (Number.isNaN(d.getTime())) return null;
            return Math.round((d - auj) / 86400000);
          };
          const jRes = diffJ(cal.resultat_date);
          const jDiv = diffJ(cal.div_date);
          if (jRes !== null && jRes >= 0 && jRes <= 14) {
            const lbl = jRes === 0 ? 'Res. auj.' : `Res. J-${jRes}`;
            badgeCal = `<span class="badge-cal badge-cal-res" title="Publication des résultats prévue le ${esc(cal.resultat_date)}">${lbl}</span>`;
          } else if (jDiv !== null && jDiv >= 0 && jDiv <= 14) {
            const lbl = jDiv === 0 ? 'Div. auj.' : `Div. J-${jDiv}`;
            badgeCal = `<span class="badge-cal badge-cal-div" title="Détachement du dividende le ${esc(cal.div_date)}${cal.div_estime ? ' (estimé)' : ''}">${lbl}</span>`;
          }
        }
        return `<div class="titre"><strong>${esc(v)}${badgeCal}</strong><span title="${esc(r.nom)}">${esc(r.nom)}</span></div>`;
      } },
    { data: 'secteur', className: 't-g', title: 'Secteur',
      render: (v, type) => {
        const nomFr = SECTEURS_FR[v] || v || '–';
        if (type === 'display') return esc(nomFr);
        if (type === 'filter') return `${v} ${nomFr}`;
        return v || '';
      } },
    { data: 'prix', defaultContent: '', className: 'num', title: 'Cours',
      render: (v, type, r) => {
        if (type === 'export') return vide(v) ? '' : v;
        if (type === 'display') return `${fmt(v, 2)} <small>${esc(r.devise)}</small>`;
        return vide(v) ? -1e12 : v;
      } },
    { data: 'score', defaultContent: '', className: 'num',
      title: '<span title="Rang percentile (0-100) du score composite parmi les titres analysés de ce marché. 90 = parmi les 10 % meilleurs.">Score</span>',
      render: (v, type) => {
        if (type === 'export') return vide(v) ? '' : v;
        if (type !== 'display') return vide(v) ? -1 : v;
        if (vide(v)) return termine ? ND : '<span class="nd">…</span>';
        return `<span class="score ${v >= 75 ? 'haut' : (v <= 30 ? 'bas' : 'moy')}">${v}</span>`;
      } },

    { data: 'score_lt', defaultContent: '', className: 'num',
      title: '<span title="Score Long Terme (0-100, horizon 2 à 5 ans) : qualité (ROIC-WACC, Piotroski), valorisation DCF/5 ans, croissance 3 ans et solidité du bilan.">Score LT</span>',
      render: (v, type) => {
        if (type === 'export') return vide(v) ? '' : v;
        if (type !== 'display') return vide(v) ? -1 : v;
        if (vide(v)) return termine ? ND : '<span class="nd">…</span>';
        return `<span class="score ${v >= 75 ? 'haut' : (v <= 30 ? 'bas' : 'moy')}">${v}</span>`;
      } },
    { data: 'score_ct', defaultContent: '', className: 'num',
      title: '<span title="Score Court Terme (0-100, horizon 1 à 6 mois) : momentum 12-1, MM200, RSI non linéaire et couple rendement/volatilité.">Score CT</span>',
      render: (v, type) => {
        if (type === 'export') return vide(v) ? '' : v;
        if (type !== 'display') return vide(v) ? -1 : v;
        if (vide(v)) return termine ? ND : '<span class="nd">…</span>';
        return `<span class="score ${v >= 75 ? 'haut' : (v <= 30 ? 'bas' : 'moy')}">${v}</span>`;
      } },

    { data: null, orderable: false, className: 'num',
      title: '<span title="Profil du titre. De gauche à droite : Valorisation, Qualité, Croissance, Risque (haut = plus sûr), Momentum. Chaque barre est un percentile.">Profil</span>',
      render: (d, type, r) => {
        if (type !== 'display') return '';
        const noms = ['Valorisation', 'Qualité', 'Croissance', 'Risque (haut = sûr)', 'Momentum'];
        return '<span class="profil">' + ['valo', 'qual', 'crois', 'risq', 'mom'].map((k, i) => {
          const v = r[k];
          return vide(v) ? `<i class="vide" style="height:3px" title="${noms[i]} : n/d"></i>`
            : `<i style="height:${Math.max(3, Math.round(v * 0.22))}px" title="${noms[i]} : ${v}/100"></i>`;
        }).join('') + '</span>';
      } },
    { data: 'signal', defaultContent: '', className: 't-g',
      title: '<span title="Signal relatif à l\'indice : meilleurs scores + garde-fous (risque, détresse, marge de sécurité). Ce n\'est pas un conseil en investissement.">Signal</span>',
      render: (v, type) => {
        if (type !== 'display') return v || '';
        if (!v) return '<span class="nd">…</span>';
        const c = v.startsWith('ACHAT') ? 'pos' : (v === 'VENTE' ? 'neg' : (v === 'INSUFFISANT' ? 'nd' : ''));
        return `<span class="signal ${c}">${esc(v)}</span>`;
      } },
    colNum('marge_secu', 'Marge séc.', 'Marge de sécurité = (valeur estimée − cours) / valeur estimée.', 1, ' %', v => v > 15 ? 'pos' : (v < 0 ? 'neg' : '')),
    { data: 'valo_base', defaultContent: '', className: 'num',
      title: '<span title="Valeur par action, scénario central.">Valeur estimée</span>',
      render: (v, type, r) => {
        if (type === 'export') return vide(v) ? '' : v;
        if (type !== 'display') return vide(v) ? -1e12 : v;
        if (vide(v)) return ND;
        const fourchette = (!vide(r.valo_bear) && !vide(r.valo_bull)) ? `<br><small>${fmt(r.valo_bear, 0)} – ${fmt(r.valo_bull, 0)}</small>` : '';
        return `${fmt(v, 2)}${fourchette}`;
      } },
    colNum('spread', 'ROIC − WACC', 'Création de valeur : rentabilité du capital investi moins coût du capital.', 1, ' pts', classeSigne),
    colNum('fcf_yield', 'FCF yield', 'Free cash-flow / capitalisation boursière.', 1, ' %', classeSigne),
    colNum('per', 'PER', 'Cours / bénéfice par action (12 derniers mois).', 1, '', null),
    colNum('cagr_ca', 'Croiss. CA 3 ans', 'Croissance annuelle moyenne du chiffre d\'affaires sur 3 ans.', 1, ' %', classeSigne),
    colNum('vol', 'Volatilité', 'Volatilité annualisée sur 1 an.', 0, ' %', null),
    colNum('mom_12_1', 'Momentum 12-1', 'Performance sur 12 mois en excluant le dernier mois.', 0, ' %', classeSigne),
    {
      data: null,
      defaultContent: '',
      className: 'num',
      title: 'Mise à jour',
      render: function (_data, type, row) {
        if (type === 'sort' || type === 'type') {
          const d = extraireDateMaj(row);
          return d ? d.getTime() : 0;
        }
        const aff = formaterDateLocale(row);
        if (type === 'export') return aff;
        const tip = tooltipDateLocale(row);
        return tip ? `<span title="${esc(tip)}">${esc(aff)}</span>` : esc(aff);
      }
    }
  ];

  const COLONNES_LIBELLES = [
    'Actions', 'Titre', 'Secteur', 'Cours', 'Score', 'Score LT', 'Score CT', 'Profil', 'Signal',
    'Marge séc.', 'Valeur estimée', 'ROIC − WACC', 'FCF yield', 'PER',
    'Croiss. CA 3 ans', 'Volatilité', 'Momentum 12-1', 'Mise à jour'
  ];

  const COLS_EXPORT = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16];

  const table = $('#tbl').DataTable({
    data: [], columns: COLONNES, pageLength: 100, order: [[4, 'desc']], autoWidth: false, deferRender: true, dom: 'Bfrtip',
    buttons: [
      { extend: 'csv', text: 'Exporter en CSV', exportOptions: { orthogonal: 'export', columns: COLS_EXPORT } },
      { extend: 'excel', text: 'Exporter en Excel', exportOptions: { orthogonal: 'export', columns: COLS_EXPORT } },
      {
        text: 'Colonnes',
        className: 'btn-colonnes',
        action: function (_e, _dt, node) {
          basculerMenuColonnes(node[0]);
        }
      }
    ],
    language: { search: 'Rechercher :', lengthMenu: '_MENU_ lignes', info: '_TOTAL_ titres affichés', infoEmpty: 'Aucun titre',
      infoFiltered: '(sur _MAX_)', emptyTable: 'Chargement depuis le cache…',
      zeroRecords: 'Aucun titre ne correspond aux filtres actifs.', paginate: { previous: 'Précédent', next: 'Suivant' } }
  });

  window.Quant.table = table;

  /* ---------- Ajustement fluide des largeurs & sélecteur manuel de colonnes ---------- */
  function appliquerColonnesAdaptatives() {
    table.columns.adjust();
  }

  function fermerMenuColonnes() {
    $('#tq-cols-popover').remove();
  }

  function basculerMenuColonnes(boutonEl) {
    if ($('#tq-cols-popover').length) {
      fermerMenuColonnes();
      return;
    }
    const itemsHtml = COLONNES_LIBELLES.map((nom, idx) => {
      if (idx === 0 || idx === 1) return '';
      const visible = table.column(idx).visible();
      return `<label><input type="checkbox" class="tq-col-chk" data-col="${idx}" ${visible ? 'checked' : ''}><span>${esc(nom)}</span></label>`;
    }).join('');

    const pop = $(`
      <div id="tq-cols-popover" class="cols-popover" role="dialog" aria-label="Affichage des colonnes">
        <div class="cols-popover-tete">
          <strong>Colonnes visibles</strong>
          <button type="button" class="cols-popover-auto" title="Réafficher toutes les colonnes">Tout</button>
        </div>
        <div class="cols-popover-liste">${itemsHtml}</div>
      </div>
    `);
    $('body').append(pop);

    if (boutonEl) {
      const rect = boutonEl.getBoundingClientRect();
      let left = rect.left;
      const top = rect.bottom + 6;
      if (left + 235 > window.innerWidth - 12) left = Math.max(12, window.innerWidth - 247);
      pop.css({ left: `${left}px`, top: `${top}px` });
    }

    pop.on('click', e => e.stopPropagation());
    pop.find('.tq-col-chk').on('change', function () {
      const idx = parseInt(this.dataset.col, 10);
      table.column(idx).visible(this.checked, false);
      table.columns.adjust().draw(false);
    });
    pop.find('.cols-popover-auto').on('click', function () {
      COLONNES_LIBELLES.forEach((_, idx) => table.column(idx).visible(true, false));
      table.columns.adjust().draw(false);
      fermerMenuColonnes();
    });
  }

  const conteneurTableau = document.querySelector('.tableau');
  if (conteneurTableau && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => appliquerColonnesAdaptatives());
    ro.observe(conteneurTableau);
  }
  window.addEventListener('resize', appliquerColonnesAdaptatives);
  appliquerColonnesAdaptatives();

  /* ---------- Bannière d'isolation d'un titre (Ctrl+K) ---------- */
  function majBanniereFocus() {
    let banner = $('#focus-banner');
    if (!focusTicker) {
      banner.remove();
      return;
    }
    if (!banner.length) {
      banner = $(`<div id="focus-banner" style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; background:var(--marine-pale); border:1px solid var(--marine); border-radius:6px; padding:10px 14px; margin-bottom:12px;"></div>`);
      $('.tableau').before(banner);
    }
    const infoTitre = donnees[focusTicker] ? ` — ${esc(donnees[focusTicker].nom)}` : '';
    banner.html(`
      <span>
        <i class="fa-solid fa-crosshairs" style="color:var(--marine); margin-right:6px;"></i>
        Titre isolé : <strong>${esc(focusTicker)}</strong>${infoTitre}
        <span class="discret" style="font-size:0.85rem; margin-left:6px;">(scores calculés sur l'ensemble de ${esc(CFG.indice)})</span>
      </span>
      <button type="button" id="btn-clear-focus" class="lien-bouton">Afficher tout l'indice</button>
    `);
  }

  function tenterOuvrirFocus() {
    if (!focusTicker || focusAutoOuvert) return;
    const r = donnees[focusTicker];
    const rowObj = lignes[focusTicker];
    if (!r || !rowObj) return;
    const tr = rowObj.node();
    if (!tr) return;
    if (!rowObj.child.isShown()) {
      rowObj.child(detailHtml(r), 'detail-ligne').show();
      $(tr).addClass('ouvert');
    }
    focusAutoOuvert = true;
    majBanniereFocus();
  }

  function focaliserTicker(tk) {
    focusTicker = (tk || '').trim().toUpperCase();
    focusAutoOuvert = false;
    try {
      const u = new URL(window.location.href);
      if (focusTicker) u.searchParams.set('focus', focusTicker);
      else u.searchParams.delete('focus');
      window.history.replaceState(null, '', u.toString());
    } catch (e) {}
    majBanniereFocus();
    table.draw();
    majResume();
    tenterOuvrirFocus();
  }

  $(document).on('click', '#btn-clear-focus', function () {
    focaliserTicker('');
  });

  majBanniereFocus();

  /* ---------- Filtres DataTables ---------- */
  const nombre = id => {
    const el = $(id);
    if (!el.length) return null;
    const v = parseFloat(el.val());
    return Number.isNaN(v) ? null : v;
  };

  $.fn.dataTable.ext.search.push(function (settings, data, idx) {
    if (settings.nTable.id !== 'tbl') return true;
    const r = table.row(idx).data();
    if (!r) return true;

    if (focusTicker) {
      return (r.ticker || '').toUpperCase() === focusTicker;
    }

    const cont = $('#f-continent').val();
    if (cont && r.continent !== cont) return false;

    const dev = $('#f-devise').val();
    if (dev && r.devise !== dev) return false;

    const sect = $('#f-secteur').val(), sig = $('#f-signal').val();
    if (sect && r.secteur !== sect) return false;
    if (sig && !(r.signal || '').startsWith(sig)) return false;

    const favFiltre = $('#f-fav').val();
    if (favFiltre) {
      const lst = listesDuTicker(r.ticker);
      if (favFiltre === '__ANY__' || favFiltre === 'oui') {
        if (!lst.length) return false;
      } else if (!lst.includes(favFiltre)) {
        return false;
      }
    }

    if ($('#f-altman').val() === 'sain' && r.altman_zone === 'détresse') return false;
    const pio = r.piotroski_n ? r.piotroski / r.piotroski_n * 9 : null;
    const regles = [
      [nombre('#f-cap-min'), r.cap_usd_md, 'min'],
      [nombre('#f-cap-max'), r.cap_usd_md, 'max'],
      [nombre('#f-score'), r.score, 'min'],
      [nombre('#f-per'), r.per, 'max'],
      [nombre('#f-roic'), r.roic, 'min'],
      [nombre('#f-marge'), r.marge_secu, 'min'],
      [nombre('#f-pio'), pio, 'min'],
      [nombre('#f-div'), r.div_yield, 'min']
    ];
    for (const [seuil, v, sens] of regles) {
      if (seuil === null) continue;
      if (vide(v)) return false;
      if (sens === 'min' ? v < seuil : v > seuil) return false;
    }
    return true;
  });

  const MAP_FILTRES = {
    continent: '#f-continent', devise: '#f-devise', cap_min: '#f-cap-min', cap_max: '#f-cap-max',
    secteur: '#f-secteur', signal: '#f-signal', fav: '#f-fav', altman: '#f-altman',
    score: '#f-score', per: '#f-per', roic: '#f-roic', marge: '#f-marge', pio: '#f-pio', div: '#f-div'
  };

  function sauverFiltres() {
    if (!window.Reglages) return;
    const etat = {};
    Object.entries(MAP_FILTRES).forEach(([cle, sel]) => {
      if ($(sel).length) etat[cle] = String($(sel).val() || '');
    });
    window.Reglages.set('filtres_tableau', etat);
  }

  function restaurerFiltres() {
    if (!window.Reglages) return;
    const f = window.Reglages.lire('filtres_tableau') || {};
    Object.entries(MAP_FILTRES).forEach(([cle, sel]) => {
      if ($(sel).length && f[cle] !== undefined && f[cle] !== null) $(sel).val(f[cle]);
    });
    table.draw();
  }

  restaurerFiltres();
  if (window.Reglages) {
    window.Reglages.onChange(chemin => { if (chemin === '*') restaurerFiltres(); });
  }

  $('.filtres input, .filtres select').on('input change', () => {
    if (focusTicker) {
      focusTicker = '';
      majBanniereFocus();
    }
    $('.presets button').attr('aria-pressed', 'false');
    sauverFiltres();
    table.draw();
    majResume();
  });

  const PRESETS = {
    decote: { '#f-marge': 15, '#f-per': 15, '#f-score': 60 },
    qualite: { '#f-roic': 12, '#f-pio': 6, '#f-score': 60 },
    dividende: { '#f-div': 3.5, '#f-pio': 5, '#f-altman': 'sain' },
    solidite: { '#f-pio': 7, '#f-altman': 'sain', '#f-score': 50 },
    reset: {}
  };
  $('.presets button').on('click', function () {
    if (focusTicker) {
      focusTicker = '';
      majBanniereFocus();
    }
    $('.filtres input').val(''); $('.filtres select').val('');
    Object.entries(PRESETS[this.dataset.preset] || {}).forEach(([sel, v]) => $(sel).val(v));
    $('.presets button').attr('aria-pressed', 'false');
    if (this.dataset.preset !== 'reset') $(this).attr('aria-pressed', 'true');
    sauverFiltres();
    table.draw();
    majResume();
  });

  /* ---------- Menu multi-listes sur l'étoile (Watchlists) ---------- */
  function fermerMenuWatchlist() {
    $('#tq-wl-popover').remove();
  }

  function envoyerActionWatchlist(payload) {
    return fetch('/api/user/watchlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d && Array.isArray(d.lists) && d.items) {
          watchlists = { lists: d.lists, items: d.items };
          sauverWatchlistsLocal();
          synchroniserSelectWatchlists();
          rafraichirEtoiles();
          if ($('#f-fav').val()) table.draw(false);
          if (typeof chargerCalendrierSuivis === 'function') chargerCalendrierSuivis();
        }
      })
      .catch(err => console.error('Erreur sauvegarde watchlist:', err));
  }

  function basculerListeTicker(tk, listName) {
    const actuelles = listesDuTicker(tk);
    if (actuelles.includes(listName)) {
      watchlists.items[tk] = actuelles.filter(x => x !== listName);
      if (!watchlists.items[tk].length) delete watchlists.items[tk];
    } else {
      watchlists.items[tk] = [...actuelles, listName];
    }
    sauverWatchlistsLocal();
    rafraichirEtoiles();
    if ($('#f-fav').val()) table.draw(false);
    envoyerActionWatchlist({ action: 'toggle', list_name: listName, ticker: tk });
  }

  function ouvrirMenuWatchlist(el) {
    const tk = el.dataset.ticker;
    const dejaOuvert = $('#tq-wl-popover');
    if (dejaOuvert.length && dejaOuvert.data('ticker') === tk) {
      fermerMenuWatchlist();
      return;
    }
    fermerMenuWatchlist();

    const actives = listesDuTicker(tk);
    const itemsHtml = watchlists.lists.map(nom => {
      const coche = actives.includes(nom) ? 'checked' : '';
      const nbDansListe = Object.values(watchlists.items).filter(arr => Array.isArray(arr) && arr.includes(nom)).length;
      return `
        <label style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:6px 8px; border-radius:4px; cursor:pointer; font-size:0.86rem; color:var(--encre);">
          <span style="display:flex; align-items:center; gap:8px;">
            <input type="checkbox" class="tq-wl-chk" data-list="${esc(nom)}" ${coche} style="accent-color:var(--marine); cursor:pointer;">
            <span>${esc(nom)}</span>
          </span>
          <small class="discret">${nbDansListe}</small>
        </label>
      `;
    }).join('');

    const pop = $(`
      <div id="tq-wl-popover" data-ticker="${esc(tk)}" role="dialog" aria-label="Listes de suivi pour ${esc(tk)}"
           style="position:fixed; z-index:9998; width:250px; background:var(--surface); color:var(--encre); border:1px solid var(--trait); border-radius:6px; box-shadow:0 10px 28px rgba(0,0,0,0.35); padding:10px;">
        <div style="display:flex; align-items:center; justify-content:space-between; padding-bottom:6px; margin-bottom:6px; border-bottom:1px solid var(--trait);">
          <strong style="font-size:0.85rem;">Listes · ${esc(tk)}</strong>
          <button type="button" id="tq-wl-close" style="background:none; border:none; color:var(--muted); cursor:pointer; font-size:1rem; line-height:1;" aria-label="Fermer">×</button>
        </div>
        <div class="tq-wl-items" style="display:flex; flex-direction:column; gap:2px; max-height:190px; overflow-y:auto;">
          ${itemsHtml}
        </div>
        <form id="tq-wl-new-form" style="display:flex; gap:6px; margin-top:8px; padding-top:8px; border-top:1px solid var(--trait);">
          <input type="text" id="tq-wl-new-input" placeholder="Nouvelle liste…" maxlength="40"
                 style="flex:1; min-width:0; font:inherit; font-size:0.82rem; padding:4px 7px; border:1px solid var(--trait); border-radius:4px; background:var(--papier); color:var(--encre);">
          <button type="submit" class="lien-bouton" style="padding:4px 9px; font-size:0.82rem;">+</button>
        </form>
      </div>
    `);

    $('body').append(pop);

    const rect = el.getBoundingClientRect();
    const popW = 250;
    const popH = pop.outerHeight() || 230;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + popW > window.innerWidth - 12) left = Math.max(12, window.innerWidth - popW - 12);
    if (top + popH > window.innerHeight - 12) top = Math.max(12, rect.top - popH - 6);
    pop.css({ left: `${left}px`, top: `${top}px` });

    pop.on('click', e => e.stopPropagation());
    pop.find('#tq-wl-close').on('click', fermerMenuWatchlist);
    pop.find('.tq-wl-chk').on('change', function () {
      basculerListeTicker(tk, this.dataset.list);
    });
    pop.find('#tq-wl-new-form').on('submit', function (e) {
      e.preventDefault();
      const nouvelle = ($('#tq-wl-new-input').val() || '').trim();
      if (!nouvelle) return;
      if (!watchlists.lists.includes(nouvelle)) watchlists.lists.push(nouvelle);
      const actuelles = listesDuTicker(tk);
      if (!actuelles.includes(nouvelle)) watchlists.items[tk] = [...actuelles, nouvelle];
      sauverWatchlistsLocal();
      synchroniserSelectWatchlists();
      rafraichirEtoiles();
      envoyerActionWatchlist({ action: 'create_list', list_name: nouvelle, ticker: tk });
      fermerMenuWatchlist();
    });
  }

  $('#tbl tbody').on('click', '.etoile', function (e) {
    e.stopPropagation();
    ouvrirMenuWatchlist(this);
  });
  $('#tbl tbody').on('keydown', '.etoile', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      ouvrirMenuWatchlist(this);
    }
  });
  $(document).on('click', function (e) {
    if (!$(e.target).closest('#tq-wl-popover, .etoile').length) {
      fermerMenuWatchlist();
    }
  });
  $(document).on('keydown', function (e) {
    if (e.key === 'Escape') fermerMenuWatchlist();
  });

  /* ---------- Détail dépliable d'une action ---------- */
  function detailHtml(r) {
    const tk = r.ticker;
    const alertes = [].concat(r.alertes || [], r.alertes_score || []);
    const fourch = (!vide(r.valo_bear) && !vide(r.valo_bull)) ? ` <small>(${fmt(r.valo_bear, 2)} – ${fmt(r.valo_bull, 2)})</small>` : '';
    const pot = vide(r.pot_graham) ? ND : `<span class="${classeSigne(r.pot_graham)}">${fmt(r.pot_graham, 0, ' %')}</span>`;
    const zone = r.altman_zone ? ` <small>(${esc(r.altman_zone)})</small>` : '';
    const pio = r.piotroski_n ? `${r.piotroski}/${r.piotroski_n}` : ND;
    const beta = vide(r.beta) ? ND : `${fmt(r.beta, 2)} <small>${r.beta_local ? 'indice local' : 'Yahoo'}</small>`;
    const gImp = (!vide(r.g_implicite) && !vide(r.g_retenue))
      ? `<span class="${r.g_implicite > r.g_retenue + 5 ? 'neg' : ''}">${fmt(r.g_implicite, 1, ' %')}</span> <small>vs ${fmt(r.g_retenue, 1, ' %')} retenue</small>` : ND;

    const profilLtCt = r.profil_lt_ct || '—';
    const clsProfilLtCt = profilLtCt === 'Leader aligné' ? 'pos'
      : (profilLtCt === 'À éviter' ? 'neg'
        : (profilLtCt === 'Qualité en attente' ? 'amb' : ''));

    const fmtHistMult = (actuel, med, minV, maxV, ecart, d = 1, suf = '') => {
      if (vide(med)) return ND;
      const actTxt = vide(actuel) ? '–' : fmt(actuel, d, suf);
      const medTxt = fmt(med, d, suf);
      const ecartTxt = vide(ecart)
        ? ''
        : ` <span class="${ecart < -5 ? 'pos' : (ecart > 5 ? 'neg' : '')}">(${ecart > 0 ? '+' : ''}${fmt(ecart, 0, ' %')})</span>`;
      const bornesTxt = (!vide(minV) && !vide(maxV)) ? `<br><small>min ${fmt(minV, d)} – max ${fmt(maxV, d)}</small>` : '';
      return `${actTxt} <small>vs ${medTxt}</small>${ecartTxt}${bornesTxt}`;
    };

    const canal5a = (!vide(r.pos_cours_5a) && !vide(r.min_cours_5a) && !vide(r.max_cours_5a))
      ? `${fmt(r.pos_cours_5a, 0, ' %')} <small>(${fmt(r.min_cours_5a, 2)} – ${fmt(r.max_cours_5a, 2)})</small>`
      : ND;

    const divHist5a = !vide(r.div_med_5a)
      ? `${fmt(r.div_yield, 2, ' %')} <small>vs ${fmt(r.div_med_5a, 2, ' %')}</small>`
        + (!vide(r.div_ecart_5a) ? ` <span class="${r.div_ecart_5a > 0.2 ? 'pos' : (r.div_ecart_5a < -0.2 ? 'neg' : '')}">(${r.div_ecart_5a > 0 ? '+' : ''}${fmt(r.div_ecart_5a, 1, ' pt')})</span>` : '')
      : ND;

    const cal = r.calendrier || {};
    const resDateTxt = cal.resultat_date
      ? `${esc(cal.resultat_date)}${cal.resultat_estime ? ' <small>(estimé)</small>' : ''}`
      : ND;
    const divDateTxt = cal.div_date
      ? `${esc(cal.div_date)}${cal.div_estime ? ' <small>(estimé)</small>' : ''}`
      : ND;
    const titreHist = r.hist_annees ? `Historique (${fmt(r.hist_annees, 1)} ans) &amp; Agenda` : 'Historique 5 ans &amp; Agenda';

    return `<div class="detail">
      <div class="detail-grille">
        <section><h4>Valorisation</h4><dl>
          ${dl('Valeur estimée' + (r.methode_valo ? ' (' + esc(r.methode_valo) + ')' : ''), vide(r.valo_base) ? ND : fmt(r.valo_base, 2) + fourch, 'Scénario central', 'valo_base', tk)}
          ${dl('Marge de sécurité', fmt(r.marge_secu, 1, ' %'), 'Décote par rapport à la valeur estimée', 'marge_secu', tk)}
          ${dl('Croissance que le cours suppose', gImp, 'DCF inversé', 'g_implicite', tk)}
          ${dl('Poids de la valeur terminale', fmt(r.part_vt, 0, ' %'), '', 'part_vt', tk)}
          ${dl('Nombre de Graham (potentiel)', pot, '', 'graham', tk)}
          ${dl('PER', fmt(r.per, 1), '', 'per', tk)}${dl('EV / EBITDA', fmt(r.ev_ebitda, 1), '', 'ev_ebitda', tk)}
          ${dl('Rendement des bénéfices', fmt(r.earn_yield, 1, ' %'), '', 'earn_yield', tk)}${dl('FCF yield', fmt(r.fcf_yield, 1, ' %'), '', 'fcf_yield', tk)}
          ${dl('Rendement du dividende', fmt(r.div_yield, 2, ' %'), '', 'div_yield', tk)}
        </dl></section>
        <section><h4>Rentabilité</h4><dl>
          ${dl('ROIC', fmt(r.roic, 1, ' %'), '', 'roic', tk)}
          ${dl('WACC', fmt(r.wacc, 1, ' %'), '', 'wacc', tk)}${dl('Coût des fonds propres', fmt(r.ke, 1, ' %'), '', 'ke', tk)}
          ${dl('ROIC − WACC', `<span class="${classeSigne(r.spread)}">${fmt(r.spread, 1, ' pts')}</span>`, '', 'spread', tk)}
          ${dl('Marge opérationnelle', fmt(r.marge_op, 1, ' %'), '', 'marge_op', tk)}${dl('ROE', fmt(r.roe, 1, ' %'), '', 'roe', tk)}${dl('ROA', fmt(r.roa, 1, ' %'), '', 'roa', tk)}
        </dl></section>
        <section><h4>Solidité et croissance</h4><dl>
          ${dl('Dette nette / EBITDA', fmt(r.nd_ebitda, 1, ' x'), '', 'nd_ebitda', tk)}
          ${dl('Dette / fonds propres', fmt(r.de, 0, ' %'), '', 'de', tk)}
          ${dl('Altman Z', vide(r.altman) ? ND : fmt(r.altman, 2) + zone, '', 'altman', tk)}
          ${dl('Piotroski', pio, '', 'piotroski', tk)}
          ${dl('Croissance CA (3 ans)', fmt(r.cagr_ca, 1, ' %'), '', 'cagr_ca', tk)}${dl('Croissance FCF (3 ans)', fmt(r.cagr_fcf, 1, ' %'), '', 'cagr_fcf', tk)}
        </dl></section>
        <section><h4>Risque et tendance</h4><dl>
          ${dl('Volatilité (1 an)', fmt(r.vol, 1, ' %'), '', 'vol', tk)}${dl('Baisse maximale (1 an)', fmt(r.mdd, 1, ' %'), '', 'mdd', tk)}
          ${dl('Rendement (1 an)', fmt(r.rdt_1a, 1, ' %'))}${dl('Sharpe / Sortino', `${fmt(r.sharpe, 2)} / ${fmt(r.sortino, 2)}`, '', 'sharpe', tk)}
          ${dl('Bêta', beta, '', 'beta', tk)}
          ${dl('Momentum 12-1', fmt(r.mom_12_1, 1, ' %'), '', 'mom_12_1', tk)}
          ${dl('Écart à la MM200', fmt(r.dist_ma200, 1, ' %'), '', 'dist_ma200', tk)}${dl('Écart au plus haut 52 sem.', fmt(r.dist_52w, 1, ' %'), '', 'dist_52w', tk)}
          ${dl('RSI (14)', fmt(r.rsi, 0), '', 'rsi', tk)}
        </dl></section>
        <section><h4>Notation</h4><dl>
          ${dl('Score composite', vide(r.score) ? ND : `${r.score}/100`, '', 'score', tk)}
          ${dl('Score Long Terme (2–5 ans)', vide(r.score_lt) ? ND : `${r.score_lt}/100`, '', 'score_lt', tk)}
          ${dl('Score Court Terme (1–6 mois)', vide(r.score_ct) ? ND : `${r.score_ct}/100`, '', 'score_ct', tk)}
          ${dl('Lecture croisée LT / CT', `<span class="${clsProfilLtCt}">${esc(profilLtCt)}</span>`, '', 'profil_lt_ct', tk)}
          ${dl('Signal relatif', esc(r.signal || '—'), '', 'signal', tk)}
          ${dl('Valorisation / Qualité', `${fmt(r.valo, 0)} / ${fmt(r.qual, 0)}`, '', 'profil', tk)}${dl('Croissance / Risque', `${fmt(r.crois, 0)} / ${fmt(r.risq, 0)}`, '', 'profil', tk)}
          ${dl('Momentum', fmt(r.mom, 0), '', 'profil', tk)}${dl('Données disponibles', fmt(r.couverture, 0, ' %'))}
          ${r.macro ? dl('Contexte macro', esc(r.macro)) : ''}
        </dl></section>
        <section><h4>${titreHist}</h4><dl>
          ${dl('Canal de cours (5 ans)', canal5a, 'Position entre plus bas et plus haut 5 ans', 'pos_cours_5a', tk)}
          ${dl('PER vs médiane 5 ans', fmtHistMult(r.per, r.per_med_5a, r.per_min_5a, r.per_max_5a, r.per_ecart_5a, 1), 'PER actuel comparé à sa médiane 5 ans', 'hist_per_5a', tk)}
          ${dl('P/B vs médiane 5 ans', fmtHistMult(r.pb_actuel, r.pb_med_5a, r.pb_min_5a, r.pb_max_5a, r.pb_ecart_5a, 2, 'x'), 'Price-to-Book comparé à sa médiane 5 ans', 'hist_pb_5a', tk)}
          ${dl('P/S vs médiane 5 ans', fmtHistMult(r.ps_actuel, r.ps_med_5a, r.ps_min_5a, r.ps_max_5a, r.ps_ecart_5a, 2, 'x'), 'Price-to-Sales comparé à sa médiane 5 ans', 'hist_ps_5a', tk)}
          ${dl('Dividende vs médiane 5 ans', divHist5a, 'Rendement actuel comparé à sa médiane 5 ans', 'hist_div_5a', tk)}
          ${dl('Prochains résultats', resDateTxt, 'Date confirmée ou estimée de publication des comptes', 'prochains_resultats', tk)}
          ${dl('Prochain dividende', divDateTxt, 'Date de détachement du prochain dividende', 'prochain_dividende', tk)}
        </dl></section>
      </div>
      ${alertes.length ? '<ul class="alertes">' + alertes.map(a => `<li>${esc(a)}</li>`).join('') + '</ul>' : ''}
      <p class="texte">${esc(r.resume)}</p>
      <div class="actions">
        <button type="button" class="lien-bouton" data-action="graph" data-ticker="${esc(r.ticker)}">Afficher le graphique</button>
        <button type="button" class="lien-bouton" data-action="actus" data-ticker="${esc(r.ticker)}">Voir les actualités</button>
        <a href="${esc(r.url)}" target="_blank" rel="noopener">Profil Yahoo Finance</a>
      </div>
      <div class="actus"></div>
      <div class="zone-graph">
        <div class="graph-periodes" style="display:none;" data-ticker="${esc(r.ticker)}">
          <button type="button" class="periode-btn" data-periode="1mo">1M</button>
          <button type="button" class="periode-btn" data-periode="3mo">3M</button>
          <button type="button" class="periode-btn" data-periode="6mo">6M</button>
          <button type="button" class="periode-btn actif" data-periode="1y">1A</button>
          <button type="button" class="periode-btn" data-periode="5y">5A</button>
          <button type="button" class="periode-btn" data-periode="max">Max</button>
        </div>
        <div class="graph-loading" style="display:none; padding:18px 0; color:var(--muted); font-size:.88rem;">Chargement du graphique...</div>
        <div class="graph-frame"></div>
      </div>
    </div>`;
  }

  $('#tbl tbody').on('click', 'tr', function (e) {
    if ($(e.target).closest('.etoile, a, button').length) return;
    const row = table.row(this);
    const r = row.data();
    if (!r) return;
    if (row.child.isShown()) { row.child.hide(); $(this).removeClass('ouvert'); }
    else { row.child(detailHtml(r), 'detail-ligne').show(); $(this).addClass('ouvert'); }
  });

  function chargerGraphiqueIframe(container, tk, periode) {
    const frame = container.find('.graph-frame');
    const loading = container.find('.graph-loading');
    loading.text('Chargement du graphique...').show();
    frame.empty();

    const theme = window.Theme ? window.Theme.get() : 'dark';
    const iframe = document.createElement('iframe');
    iframe.title = `Graphique ${esc(tk)} (${periode})`;
    iframe.loading = 'lazy';
    iframe.src = `/graph/${encodeURIComponent(tk)}?periode=${encodeURIComponent(periode)}#${theme}`;

    iframe.addEventListener('load', function () { loading.hide(); });
    iframe.addEventListener('error', function () {
      loading.html('<span style="color:var(--rouge);">Impossible de charger le graphique pour cette période.</span>');
    });

    frame.append(iframe);
  }

  $('#tbl tbody').on('click', '.periode-btn', function (e) {
    e.stopPropagation();
    const btn = $(this);
    const container = btn.closest('.zone-graph');
    const tk = btn.closest('.graph-periodes').data('ticker');
    const periode = btn.data('periode');
    btn.siblings('.periode-btn').removeClass('actif');
    btn.addClass('actif');
    chargerGraphiqueIframe(container, tk, periode);
  });

  $('#tbl tbody').on('click', 'button[data-action]', function () {
    const tk = this.dataset.ticker, zone = $(this).closest('.detail');
    if (this.dataset.action === 'graph') {
      const container = zone.find('.zone-graph');
      container.find('.graph-periodes').show();
      container.find('.periode-btn').removeClass('actif');
      container.find('.periode-btn[data-periode="1y"]').addClass('actif');
      chargerGraphiqueIframe(container, tk, '1y');
    } else {
      const cible = zone.find('.actus').html('<span class="discret">Analyse sémantique des actualités en cours…</span>');
      fetch(`/api/detail/${encodeURIComponent(tk)}`, { cache: 'no-store' })
        .then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then(d => {
          const articles = Array.isArray(d.articles) ? d.articles : [];
          const scoreVal = !vide(d.score) ? Number(d.score) : null;
          const clsScore = scoreVal === null ? '' : (scoreVal >= 60 ? 'pos' : (scoreVal <= 40 ? 'neg' : ''));
          const noteHtml = scoreVal !== null
            ? ` <span class="${clsScore}" style="font-weight:600;">(${scoreVal}/100)</span>`
            : '';
          const verdictTxt = d.verdict || d.etiquette || 'Neutre';
          const syntheseHtml = d.synthese
            ? `<div class="discret" style="margin-top:4px; font-size:0.88rem;">${esc(d.synthese)}</div>`
            : '';

          if (!articles.length) {
            cible.html(
              `<div style="padding:8px 10px; border-left:3px solid var(--trait);">`
              + `Sentiment : <strong>${esc(verdictTxt)}</strong>${noteHtml}`
              + `${syntheseHtml || '<div class="discret" style="margin-top:4px;">Aucun article récent trouvé.</div>'}`
              + `</div>`
            );
            return;
          }

          const listeHtml = articles.map(art => {
            const scArt = !vide(art.score) ? Number(art.score) : null;
            const clsArt = scArt === null ? '' : (scArt >= 60 ? 'pos' : (scArt <= 40 ? 'neg' : ''));
            const metaParts = [
              art.source || art.domaine ? esc(art.source || art.domaine) : '',
              art.date ? esc(art.date) : '',
              scArt !== null ? `<span class="${clsArt}">${scArt}/100</span>` : ''
            ].filter(Boolean).join(' · ');

            const hit = Array.isArray(art.hits) && art.hits.length ? art.hits[0] : null;
            const extraitHtml = (hit && hit.extrait)
              ? `<div class="discret" style="font-size:0.83rem; margin-top:2px;">« ${esc(hit.extrait)} »</div>`
              : '';

            return `<li style="padding:6px 0; border-bottom:1px solid var(--trait);">`
              + `<div class="discret" style="font-size:0.8rem;">${metaParts}</div>`
              + `<a href="${esc(art.url || '#')}" target="_blank" rel="noopener noreferrer" style="font-weight:600;">${esc(art.titre || 'Article')}</a>`
              + extraitHtml
              + `</li>`;
          }).join('');

          cible.html(
            `<div style="padding:8px 10px; margin-bottom:8px; border-left:3px solid var(--marine); background:var(--surface);">`
            + `Sentiment des derniers titres : <strong>${esc(verdictTxt)}</strong>${noteHtml}`
            + syntheseHtml
            + `</div>`
            + `<ul style="list-style:none; padding:0; margin:0;">${listeHtml}</ul>`
          );
        })
        .catch(err => {
          console.error('Erreur chargement actualités :', err);
          cible.text('Actualités indisponibles.');
        });
    }
    }
  );

  function majResume() {
    const L = Object.values(donnees);
    if (!L.length) return;
    const cand = L.filter(r => (r.signal || '').startsWith('ACHAT')).length;
    const marges = L.map(r => r.marge_secu).filter(v => !vide(v)).sort((a, b) => a - b);
    const med = marges.length ? marges[Math.floor(marges.length / 2)] : null;
    const visibles = table.rows({ filter: 'applied' }).count();
    const noteFiltre = visibles < L.length ? ` <strong>(${visibles} visibles avec vos filtres actuels)</strong>` : '';
    $('#resume').html(`<strong>${L.length}</strong> titres en cache${total ? ' sur ' + total : ''}, dont <strong>${cand}</strong> candidats à l'achat. `
      + `Marge de sécurité médiane : <strong>${fmt(med, 1, ' %')}</strong>.${noteFiltre}`);
  }

  let minuterie = null;
  const redessiner = () => {
    if (minuterie) return;
    minuterie = setTimeout(() => {
      minuterie = null;
      if (document.activeElement && $(document.activeElement).closest('.dataTables_filter').length) return;
      table.draw(false);
      majResume();
      tenterOuvrirFocus();
    }, 100);
  };

  const reglages = window.Reglages ? encodeURIComponent(JSON.stringify(window.Reglages.serveur())) : '';
  const url = `/stream?indice=${encodeURIComponent(CFG.indice)}&secteur=${encodeURIComponent(CFG.secteur)}&r=${reglages}`;
  const src = new EventSource(url);

  src.addEventListener('init', e => {
    try {
      const info = JSON.parse(e.data);
      total = info.total;
      $('#etat').text(`Chargement depuis le cache (${info.en_cache || 0} / ${total} titres)…`);
    } catch (err) {}
  });

  src.addEventListener('statut', e => {
    try {
      const msg = JSON.parse(e.data).msg;
      if (msg) $('#etat').text(msg);
    } catch (err) {}
  });

  src.onmessage = e => {
    try {
      const r = JSON.parse(e.data);
      if (!r || !r.ticker) return;
      donnees[r.ticker] = r;
      if (r.devise && !devisesVues.has(r.devise) && $('#f-devise').length) {
        devisesVues.add(r.devise);
        $('#f-devise').append(`<option value="${esc(r.devise)}">${esc(r.devise)}</option>`);
      }
      if (lignes[r.ticker]) {
        lignes[r.ticker].data(r);
      } else {
        lignes[r.ticker] = table.row.add(r);
      }
      if (focusTicker && r.ticker.toUpperCase() === focusTicker) {
        table.draw(false);
        tenterOuvrirFocus();
      } else {
        redessiner();
      }
    } catch (err) {}
  };

  src.addEventListener('progress', e => {
    try {
      const p = JSON.parse(e.data);
      const recus = p.recus !== undefined ? p.recus : Object.keys(donnees).length;
      $('#barre').attr('value', total ? recus / total : 0);
      $('#etat').text(`${recus} / ${total} titres chargés depuis le cache`);
    } catch (err) {}
  });

  src.addEventListener('scores', e => {
    try {
      const sc = JSON.parse(e.data);
      Object.keys(sc).forEach(tk => {
        if (donnees[tk]) {
          Object.assign(donnees[tk], sc[tk]);
          lignes[tk].data(donnees[tk]);
        }
      });
      if (focusTicker && donnees[focusTicker] && lignes[focusTicker]?.child.isShown()) {
        lignes[focusTicker].child(detailHtml(donnees[focusTicker]), 'detail-ligne').show();
      }
      redessiner();
    } catch (err) {}
  });

  src.addEventListener('close', () => {
    termine = true;
    src.close();
    $('#barre').attr('value', 1);
    const nbRecus = Object.keys(donnees).length;
    if (nbRecus === 0) {
      $('#etat').html('<span style="color:var(--rouge);">Aucune donnée en cache pour cet indice. Lancez un chargement depuis l\'interface Admin.</span>');
      $('#topbar-status').text('Cache vide');
    } else {
      $('#etat').text(`Données chargées depuis le cache (${nbRecus} / ${total} titres).`);
      $('#topbar-status').text('En direct · Cache');
    }
    table.draw(false);
    majResume();
    tenterOuvrirFocus();
  });

  src.onerror = () => {
    if (termine) return;
    src.close();
    $('#etat').text('Connexion interrompue : rechargez la page.');
    $('#topbar-status').text('Hors ligne');
  };

  // ---------- Colonne latérale droite : Contexte de marché (cache sessionStorage 5 min) ----------
  const macroRail = document.querySelector('.macro-rail');
  const macroListes = {
    macro: document.getElementById('macro-list-macro'),
    energie: document.getElementById('macro-list-energie'),
    materiaux: document.getElementById('macro-list-materiaux'),
    agriculture: document.getElementById('macro-list-agriculture'),
    secteurs: document.getElementById('macro-list-secteurs'),
  };
  const btnMajMacro = document.getElementById('btn-maj-macro');
  const inputFiltreMacro = document.getElementById('macro-filter');
  const MACRO_SESSION_KEY = 'tq_macro_cache_v1';
  const MACRO_TTL_MS = 5 * 60 * 1000;

  function normaliserTexteMacro(txt) {
    return String(txt || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function formaterNombreFr(val, dec) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
    return Number(val).toLocaleString('fr-FR', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });
  }

  function formaterVarMacro(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) {
      return { texte: '—', classe: '' };
    }
    const v = Number(val);
    const signe = v > 0 ? '+' : '';
    return {
      texte: `${signe}${formaterNombreFr(v, 1)} %`,
      classe: v > 0 ? 'pos' : (v < 0 ? 'neg' : ''),
    };
  }

  function genererSparklineSvg(spark, estPositif) {
    if (!Array.isArray(spark) || spark.length < 2) {
      return '';
    }
    const min = Math.min(...spark);
    const max = Math.max(...spark);
    const span = max - min || 1;
    const w = 210;
    const h = 36;
    const pad = 3;
    const pts = spark.map((v, i) => {
      const x = (i / (spark.length - 1)) * w;
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const couleur = estPositif ? 'var(--vert)' : 'var(--rouge)';
    return `<svg class="macro-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">`
      + `<polyline fill="none" stroke="${couleur}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>`
      + `</svg>`;
  }

  function appliquerFiltreMacro() {
    if (!inputFiltreMacro) return;
    const terme = normaliserTexteMacro(inputFiltreMacro.value.trim());
    document.querySelectorAll('.macro-groupe').forEach(section => {
      if (section.classList.contains('cal-suivis-bloc')) return;
      let visibles = 0;
      section.querySelectorAll('.macro-row').forEach(li => {
        const cible = li.dataset.recherche || '';
        const ok = !terme || cible.includes(terme);
        li.style.display = ok ? '' : 'none';
        if (ok) visibles += 1;
      });
      section.style.display = visibles > 0 || !terme ? '' : 'none';
    });
  }

  function basculerDetailMacro(itemEl) {
    if (!itemEl || !macroRail) return;
    const detail = itemEl.nextElementSibling;
    if (!detail || !detail.classList.contains('macro-detail')) return;
    const etaitOuvert = itemEl.classList.contains('ouvert');

    macroRail.querySelectorAll('.macro-item.ouvert').forEach(autre => {
      if (autre !== itemEl) {
        autre.classList.remove('ouvert');
        autre.setAttribute('aria-expanded', 'false');
        const autreDetail = autre.nextElementSibling;
        if (autreDetail && autreDetail.classList.contains('macro-detail')) {
          autreDetail.style.display = 'none';
        }
      }
    });

    if (etaitOuvert) {
      itemEl.classList.remove('ouvert');
      itemEl.setAttribute('aria-expanded', 'false');
      detail.style.display = 'none';
    } else {
      itemEl.classList.add('ouvert');
      itemEl.setAttribute('aria-expanded', 'true');
      detail.style.display = 'flex';
    }
  }

  function rendreContexteMacro(items) {
    Object.values(macroListes).forEach(ul => {
      if (ul) ul.innerHTML = '';
    });

    items.forEach(item => {
      const ul = macroListes[item.groupe];
      if (!ul) return;

      const dec = Number.isInteger(item.dec) ? item.dec : 1;
      const unite = item.unite || '';
      const prixValide = item.prix !== null && item.prix !== undefined && Number.isFinite(Number(item.prix));
      const prixTxt = prixValide ? `${formaterNombreFr(item.prix, dec)}${unite}` : '—';

      const v1j = formaterVarMacro(item.var_1j);
      const v1m = formaterVarMacro(item.var_1m);
      const v1a = formaterVarMacro(item.var_1a);

      const minOk = item.min_52s !== null && item.min_52s !== undefined && Number.isFinite(Number(item.min_52s));
      const maxOk = item.max_52s !== null && item.max_52s !== undefined && Number.isFinite(Number(item.max_52s));
      let posPct = 50;
      if (prixValide && minOk && maxOk && Number(item.max_52s) > Number(item.min_52s)) {
        posPct = ((Number(item.prix) - Number(item.min_52s)) / (Number(item.max_52s) - Number(item.min_52s))) * 100;
        posPct = Math.max(0, Math.min(100, posPct));
      }
      const minTxt = minOk ? `${formaterNombreFr(item.min_52s, dec)}${unite}` : '—';
      const maxTxt = maxOk ? `${formaterNombreFr(item.max_52s, dec)}${unite}` : '—';

      const estPos = item.var_1m !== null && item.var_1m !== undefined ? Number(item.var_1m) >= 0 : true;
      const svgHtml = genererSparklineSvg(item.spark, estPos);
      const btnSecteurHtml = item.secteur
        ? `<button type="button" class="macro-filtrer-secteur" data-secteur="${esc(item.secteur)}">Filtrer le tableau (${esc(SECTEURS_FR[item.secteur] || item.secteur)})</button>`
        : '';

      const li = document.createElement('li');
      li.className = 'macro-row';
      li.dataset.recherche = normaliserTexteMacro(`${item.nom || ''} ${item.ticker || ''} ${item.description || ''}`);
      li.innerHTML = `<div class="macro-item" role="button" tabindex="0" aria-expanded="false" title="Cliquer pour afficher l'analyse de ${esc(item.nom || item.ticker)}">`
        + `<span class="macro-item-nom"><span class="macro-chevron" aria-hidden="true">▸</span><span>${esc(item.nom || item.ticker)}</span></span>`
        + `<span class="macro-item-val"><span class="macro-prix">${esc(prixTxt)}</span>`
        + `<span class="macro-var ${v1m.classe}">${esc(v1m.texte)}</span></span>`
        + `</div>`
        + `<div class="macro-detail" style="display: none;">`
        + `<div class="macro-detail-tete"><span>${esc(item.ticker || '')}</span><span>Tendance 30 séances</span></div>`
        + svgHtml
        + `<div class="macro-metriques">`
        + `<div><span>1J</span><strong class="${v1j.classe}">${esc(v1j.texte)}</strong></div>`
        + `<div><span>1M</span><strong class="${v1m.classe}">${esc(v1m.texte)}</strong></div>`
        + `<div><span>1A</span><strong class="${v1a.classe}">${esc(v1a.texte)}</strong></div>`
        + `</div>`
        + `<div class="macro-range">`
        + `<div class="macro-range-bornes"><span>Min 52s : ${esc(minTxt)}</span><span>Max 52s : ${esc(maxTxt)}</span></div>`
        + `<div class="macro-range-barre"><span class="macro-range-curseur" style="left: ${posPct.toFixed(1)}%;"></span></div>`
        + `</div>`
        + `<p class="macro-texte"><strong>Rôle :</strong> ${esc(item.description || '')}</p>`
        + `<p class="macro-texte"><strong>Impact actions :</strong> ${esc(item.impact || '')}</p>`
        + btnSecteurHtml
        + `</div>`;
      ul.appendChild(li);
    });

    appliquerFiltreMacro();
  }

  async function chargerContexteMacro(force = false) {
    if (!macroListes.macro) return;

    if (!force) {
      try {
        const brut = sessionStorage.getItem(MACRO_SESSION_KEY);
        if (brut) {
          const cache = JSON.parse(brut);
          if (cache && Array.isArray(cache.items) && cache.items.length > 0 && (Date.now() - Number(cache.ts || 0)) < MACRO_TTL_MS) {
            rendreContexteMacro(cache.items);
            return;
          }
        }
      } catch (e) {}
    }

    if (btnMajMacro) btnMajMacro.disabled = true;
    try {
      const endpoint = force ? '/api/macro?force=1' : '/api/macro';
      const resp = await fetch(endpoint, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const items = Array.isArray(data && data.items) ? data.items : [];

      if (items.length > 0) {
        try {
          sessionStorage.setItem(MACRO_SESSION_KEY, JSON.stringify({ ts: Date.now(), items }));
        } catch (e) {}
      }

      rendreContexteMacro(items);
    } catch (err) {
      Object.values(macroListes).forEach(ul => {
        if (ul && !ul.children.length) {
          ul.innerHTML = '<li class="macro-vide">Cours indisponibles</li>';
        }
      });
    } finally {
      if (btnMajMacro) btnMajMacro.disabled = false;
    }
  }

  if (macroRail) {
    macroRail.addEventListener('click', e => {
      const btnSecteur = e.target.closest('.macro-filtrer-secteur');
      if (btnSecteur) {
        const sect = btnSecteur.dataset.secteur || '';
        const sel = $('#f-secteur');
        if (sel.length && sect) {
          sel.val(sect).trigger('change');
          document.querySelector('.tableau')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      if (e.target.closest('.macro-detail')) return;
      const itemEl = e.target.closest('.macro-item');
      if (itemEl) basculerDetailMacro(itemEl);
    });

    macroRail.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const itemEl = e.target.closest('.macro-item');
      if (itemEl) {
        e.preventDefault();
        basculerDetailMacro(itemEl);
      }
    });
  }

  if (btnMajMacro) {
    btnMajMacro.addEventListener('click', () => chargerContexteMacro(true));
  }
  if (inputFiltreMacro) {
    inputFiltreMacro.addEventListener('input', appliquerFiltreMacro);
  }
  chargerContexteMacro(false);

  // ---------- Calendrier des publications & dividendes sur les titres suivis ----------
  const calListeEl = document.getElementById('cal-suivis-list');
  const calFiltreSelect = document.getElementById('cal-liste-filtre');
  let evenementsCalendrier = [];

  function rendreCalendrierSuivis() {
    if (!calListeEl) return;
    const listeChoisie = calFiltreSelect ? calFiltreSelect.value : '';
    const filtres = evenementsCalendrier.filter(ev => {
      if (!listeChoisie) return true;
      return Array.isArray(ev.listes) && ev.listes.includes(listeChoisie);
    });

    if (!filtres.length) {
      calListeEl.innerHTML = '<li class="macro-vide">Aucune échéance à venir sur vos titres suivis.</li>';
      return;
    }

    calListeEl.innerHTML = filtres.slice(0, 14).map(ev => {
      const badgeTxt = ev.jours <= 0 ? (ev.jours === 0 ? "Aujourd'hui" : 'Hier') : `Dans ${ev.jours} j`;
      const urgentCls = ev.jours >= 0 && ev.jours <= 7 ? 'urgent' : '';
      const typeCls = ev.type === 'dividende' ? 'div' : 'res';
      const estTag = ev.estime ? ' <span class="cal-estime">(estimé)</span>' : '';
      const listesTxt = (ev.listes || []).join(', ');
      const detailPropre = String(ev.detail || '')
        .replace(/rend[.,]\s*0[.,]0\s*%/i, '')
        .replace(/\s*·\s*$/, '')
        .trim();

      return `<li class="cal-item" role="button" tabindex="0" data-ticker="${esc(ev.ticker)}" data-indice="${esc(ev.indice || '')}" title="${esc(ev.nom)} (${esc(ev.ticker)}) · Listes : ${esc(listesTxt)}">`
        + `<div class="cal-item-haut">`
        + `<span class="cal-type ${typeCls}">${esc(ev.libelle)}${estTag}</span>`
        + `<span class="cal-j ${urgentCls}">${esc(badgeTxt)}</span>`
        + `</div>`
        + `<div class="cal-item-titre">`
        + `<span class="cal-nom">${esc(ev.nom || ev.ticker)}</span>`
        + `<span class="cal-ticker">${esc(ev.ticker)}</span>`
        + `</div>`
        + `<div class="cal-item-bas">`
        + `<span class="cal-date">${esc(ev.date_fr)}</span>`
        + `<span class="cal-detail-txt">${esc(detailPropre)}</span>`
        + `</div>`
        + `</li>`;
    }).join('');
  }

  async function chargerCalendrierSuivis() {
    if (!calListeEl) return;
    try {
      const resp = await fetch('/api/watchlists/calendrier', { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      evenementsCalendrier = Array.isArray(data && data.evenements) ? data.evenements : [];

      if (calFiltreSelect && Array.isArray(data.lists)) {
        const valPrec = calFiltreSelect.value;
        calFiltreSelect.innerHTML = '<option value="">Toutes listes</option>'
          + data.lists.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
        if (valPrec) calFiltreSelect.value = valPrec;
      }
      rendreCalendrierSuivis();
    } catch (e) {
      calListeEl.innerHTML = '<li class="macro-vide">Calendrier indisponible</li>';
    }
  }

  function ouvrirDepuisCalendrier(item) {
    if (!item) return;
    const tk = (item.dataset.ticker || '').toUpperCase();
    const idx = item.dataset.indice || '';
    if (donnees[tk]) {
      focaliserTicker(tk);
      document.querySelector('.tableau')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (idx) {
      window.location.href = `/run?indice=${encodeURIComponent(idx)}&focus=${encodeURIComponent(tk)}`;
    }
  }

  if (calFiltreSelect) {
    calFiltreSelect.addEventListener('change', rendreCalendrierSuivis);
  }
  if (calListeEl) {
    calListeEl.addEventListener('click', e => {
      ouvrirDepuisCalendrier(e.target.closest('.cal-item'));
    });
    calListeEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        const item = e.target.closest('.cal-item');
        if (item) {
          e.preventDefault();
          ouvrirDepuisCalendrier(item);
        }
      }
    });
  }
  chargerCalendrierSuivis();

  // ---------- Glossaire pédagogique : cartes contextuelles & modale Guide ----------
  // ---------- Glossaire pédagogique : cartes contextuelles & modale Guide ----------
  function evaluerIndicateurPourTitre(cle, r) {
    if (!r) return null;
    const n = (v, d = 2, suf = '') => Number(v).toFixed(d).replace('.', ',') + suf;

    switch (cle) {
      case 'altman': {
        if (vide(r.altman)) return { niveau: 'neu', badge: 'Non applicable', texte: 'Non calculé pour les banques, assurances ou foncières (structure de bilan spécifique).' };
        const v = Number(r.altman);
        if (v > 2.99) return { niveau: 'pos', badge: 'Zone saine', texte: `Valeur actuelle : ${n(v, 2)} — Bien au-dessus du seuil de 2,99 : le bilan est solide et le risque de défaillance financière est très faible.` };
        if (v >= 1.81) return { niveau: 'amb', badge: 'Zone grise', texte: `Valeur actuelle : ${n(v, 2)} — Situé entre 1,81 et 2,99 : situation intermédiaire appelant une vigilance sur la dette et les marges.` };
        return { niveau: 'neg', badge: 'Zone de détresse', texte: `Valeur actuelle : ${n(v, 2)} — Inférieur au seuil critique de 1,81 : tension élevée sur la solvabilité et le fonds de roulement.` };
      }
      case 'piotroski': {
        if (vide(r.piotroski) || !r.piotroski_n) return null;
        const p = Number(r.piotroski), pn = Number(r.piotroski_n);
        if (p >= 7) return { niveau: 'pos', badge: 'Fondamentaux solides', texte: `Score actuel : ${p}/${pn} — Situé entre 7 et 9 : nette amélioration de la rentabilité, du désendettement et de l'efficacité opérationnelle.` };
        if (p >= 4) return { niveau: 'neu', badge: 'Intermédiaire', texte: `Score actuel : ${p}/${pn} — Situé entre 4 et 6 : fondamentaux globalement stables sans signal extrême.` };
        return { niveau: 'neg', badge: 'Dégradation', texte: `Score actuel : ${p}/${pn} — Inférieur ou égal à 3 : plusieurs critères de profitabilité ou de bilan se dégradent.` };
      }
      case 'roic': {
        if (vide(r.roic)) return null;
        const v = Number(r.roic);
        const w = !vide(r.wacc) ? ` (vs WACC de ${n(r.wacc, 1, ' %')})` : '';
        if (v >= 15) return { niveau: 'pos', badge: 'Très rentable', texte: `ROIC actuel : ${n(v, 1, ' %')}${w} — Supérieur à 15 % : excellente efficacité du capital investi, signe d'un avantage compétitif.` };
        if (v >= 8) return { niveau: 'neu', badge: 'Satisfaisant', texte: `ROIC actuel : ${n(v, 1, ' %')}${w} — Compris entre 8 % et 15 % : rentabilité opérationnelle correcte.` };
        return { niveau: 'neg', badge: 'Faible', texte: `ROIC actuel : ${n(v, 1, ' %')}${w} — Inférieur à 8 % : rentabilité limitée au regard des capitaux immobilisés.` };
      }
      case 'spread': {
        if (vide(r.spread)) return null;
        const v = Number(r.spread);
        if (v >= 3) return { niveau: 'pos', badge: 'Création de valeur', texte: `ROIC − WACC : +${n(v, 1, ' pts')} — Supérieur à +3 pts : l'entreprise génère nettement plus que le coût de son capital.` };
        if (v >= 0) return { niveau: 'neu', badge: 'Équilibre', texte: `ROIC − WACC : +${n(v, 1, ' pts')} — Entre 0 et +3 pts : la rentabilité couvre tout juste le coût du capital.` };
        return { niveau: 'neg', badge: 'Destruction de valeur', texte: `ROIC − WACC : ${n(v, 1, ' pts')} — Négatif : la rentabilité opérationnelle est inférieure au rendement exigé par les apporteurs de capitaux.` };
      }
      case 'marge_secu': {
        if (vide(r.marge_secu)) return null;
        const v = Number(r.marge_secu);
        if (v >= 20) return { niveau: 'pos', badge: 'Décote confortable', texte: `Marge de sécurité : +${n(v, 1, ' %')} — Supérieure à 20 % : le cours offre une décote significative sous la valeur intrinsèque estimée.` };
        if (v >= 0) return { niveau: 'neu', badge: 'Proche équilibre', texte: `Marge de sécurité : +${n(v, 1, ' %')} — Comprise entre 0 % et 20 % : le titre cote légèrement sous son estimation centrale.` };
        return { niveau: 'neg', badge: 'Prime / Surcote', texte: `Marge de sécurité : ${n(v, 1, ' %')} — Négative : le cours actuel dépasse la valeur intrinsèque estimée par le modèle.` };
      }
      case 'valo_base': {
        if (vide(r.valo_base) || vide(r.prix)) return null;
        const ecart = ((Number(r.valo_base) / Number(r.prix)) - 1) * 100;
        const niv = ecart >= 15 ? 'pos' : (ecart < -5 ? 'neg' : 'neu');
        return { niveau: niv, badge: ecart >= 0 ? 'Sous-évalué' : 'Surévalué', texte: `Valeur estimée : ${n(r.valo_base, 2)} ${r.devise || ''} face à un cours de ${n(r.prix, 2)} ${r.devise || ''} (${ecart >= 0 ? '+' : ''}${n(ecart, 1, ' %')}).` };
      }
      case 'g_implicite': {
        if (vide(r.g_implicite) || vide(r.g_retenue)) return null;
        const diff = Number(r.g_implicite) - Number(r.g_retenue);
        if (diff > 5) return { niveau: 'neg', badge: 'Attentes exigeantes', texte: `Croissance implicite de ${n(r.g_implicite, 1, ' %')} contre ${n(r.g_retenue, 1, ' %')} retenue (+${n(diff, 1, ' pts')}) : le cours intègre un scénario optimiste.` };
        if (diff < -2) return { niveau: 'pos', badge: 'Attentes prudentes', texte: `Croissance implicite de ${n(r.g_implicite, 1, ' %')} contre ${n(r.g_retenue, 1, ' %')} retenue : le marché anticipe moins que la trajectoire fondamentale.` };
        return { niveau: 'neu', badge: 'Cohérent', texte: `Croissance implicite de ${n(r.g_implicite, 1, ' %')}, en ligne avec les ${n(r.g_retenue, 1, ' %')} retenus dans le modèle.` };
      }
      case 'part_vt': {
        if (vide(r.part_vt)) return null;
        const v = Number(r.part_vt);
        if (v < 65) return { niveau: 'pos', badge: 'Bonne visibilité', texte: `Poids de la valeur terminale : ${n(v, 0, ' %')} — Inférieur à 65 % : l'essentiel de la valorisation repose sur les flux des 10 prochaines années.` };
        if (v <= 75) return { niveau: 'neu', badge: 'Sensibilité modérée', texte: `Poids de la valeur terminale : ${n(v, 0, ' %')} — Compris entre 65 % et 75 % : équilibre standard entre flux proches et long terme.` };
        return { niveau: 'amb', badge: 'Forte sensibilité', texte: `Poids de la valeur terminale : ${n(v, 0, ' %')} — Supérieur à 75 % : la valorisation dépend fortement du taux d'actualisation et de la croissance perpétuelle.` };
      }
      case 'graham': {
        if (vide(r.graham) || vide(r.pot_graham)) return null;
        const p = Number(r.pot_graham);
        return {
          niveau: p > 0 ? 'pos' : 'neu',
          badge: p > 0 ? 'Sous le plafond Graham' : 'Au-dessus du repère',
          texte: `Repère de Graham à ${n(r.graham, 2)} ${r.devise || ''} (${p >= 0 ? '+' : ''}${n(p, 0, ' %')} par rapport au cours actuel).`
        };
      }
      case 'per': {
        if (vide(r.per)) return null;
        const v = Number(r.per);
        const hist = !vide(r.per_med_5a) ? ` Sa médiane sur 5 ans est de ${n(r.per_med_5a, 1)}x.` : '';
        if (v < 12) return { niveau: 'pos', badge: 'Multiple modéré', texte: `PER actuel : ${n(v, 1)}x — Inférieur à 12x : valorisation contenue (ou secteur cyclique).${hist}` };
        if (v <= 24) return { niveau: 'neu', badge: 'Zone standard', texte: `PER actuel : ${n(v, 1)}x — Compris entre 12x et 24x : multiple cohérent avec la moyenne des marchés.${hist}` };
        return { niveau: 'amb', badge: 'Multiple élevé', texte: `PER actuel : ${n(v, 1)}x — Supérieur à 24x : le marché paie une prime de croissance ou de qualité.${hist}` };
      }
      case 'ev_ebitda': {
        if (vide(r.ev_ebitda)) return null;
        const v = Number(r.ev_ebitda);
        if (v < 8) return { niveau: 'pos', badge: 'Valorisation contenue', texte: `EV/EBITDA : ${n(v, 1)}x — Inférieur à 8x : multiple d'entreprise attractif.` };
        if (v <= 14) return { niveau: 'neu', badge: 'Standard', texte: `EV/EBITDA : ${n(v, 1)}x — Compris entre 8x et 14x : niveau médian.` };
        return { niveau: 'amb', badge: 'Prime de valorisation', texte: `EV/EBITDA : ${n(v, 1)}x — Supérieur à 14x : valorisation exigeante.` };
      }
      case 'fcf_yield': {
        if (vide(r.fcf_yield)) return null;
        const v = Number(r.fcf_yield);
        if (v >= 5) return { niveau: 'pos', badge: 'Forte génération de cash', texte: `FCF Yield : ${n(v, 1, ' %')} — Supérieur à 5 % : excellente capacité à financer dividendes, rachats d'actions ou désendettement.` };
        if (v >= 2) return { niveau: 'neu', badge: 'Correct', texte: `FCF Yield : ${n(v, 1, ' %')} — Compris entre 2 % et 5 % : génération de trésorerie libre satisfaisante.` };
        return { niveau: 'neg', badge: 'Faible / Négatif', texte: `FCF Yield : ${n(v, 1, ' %')} — Inférieur à 2 % : faible conversion en cash libre à court terme.` };
      }
      case 'div_yield': {
        if (vide(r.div_yield)) return null;
        const v = Number(r.div_yield);
        const couv = (!vide(r.fcf_yield) && v > 0) ? (r.fcf_yield >= v ? ' Bien couvert par le FCF yield.' : ' Attention : supérieur au FCF yield actuel.') : '';
        if (v >= 2 && v <= 6.5) return { niveau: 'pos', badge: 'Rendement attractif', texte: `Dividende actuel : ${n(v, 2, ' %')} — Compris entre 2 % et 6,5 %.${couv}` };
        if (v > 6.5) return { niveau: 'amb', badge: 'Rendement élevé', texte: `Dividende actuel : ${n(v, 2, ' %')} — Supérieur à 6,5 % : vérifier la pérennité du taux de distribution.${couv}` };
        return { niveau: 'neu', badge: 'Faible ou nul', texte: `Dividende actuel : ${n(v, 2, ' %')} — L'entreprise privilégie le réinvestissement ou les rachats d'actions.` };
      }
      case 'marge_op': {
        if (vide(r.marge_op)) return null;
        const v = Number(r.marge_op);
        if (v >= 18) return { niveau: 'pos', badge: 'Marge élevée', texte: `Marge opérationnelle : ${n(v, 1, ' %')} — Supérieure à 18 % : bon pouvoir de fixation des prix.` };
        if (v >= 8) return { niveau: 'neu', badge: 'Marge standard', texte: `Marge opérationnelle : ${n(v, 1, ' %')} — Comprise entre 8 % et 18 %.` };
        return { niveau: 'neg', badge: 'Marge étroite', texte: `Marge opérationnelle : ${n(v, 1, ' %')} — Inférieure à 8 % : sensibilité accrue aux variations de coûts.` };
      }
      case 'nd_ebitda': {
        if (vide(r.nd_ebitda)) return null;
        const v = Number(r.nd_ebitda);
        if (v < 0) return { niveau: 'pos', badge: 'Trésorerie nette positive', texte: `Dette nette / EBITDA : ${n(v, 1, 'x')} — Négatif : la trésorerie dépasse la dette financière totale.` };
        if (v <= 2.5) return { niveau: 'pos', badge: 'Endettement maîtrisé', texte: `Dette nette / EBITDA : ${n(v, 1, 'x')} — Inférieur à 2,5x : moins de 2,5 années d'EBITDA suffisent à rembourser la dette nette.` };
        if (v <= 3.5) return { niveau: 'amb', badge: 'Levier modéré', texte: `Dette nette / EBITDA : ${n(v, 1, 'x')} — Entre 2,5x et 3,5x : endettement à surveiller si les taux restent élevés.` };
        return { niveau: 'neg', badge: 'Levier élevé', texte: `Dette nette / EBITDA : ${n(v, 1, 'x')} — Supérieur à 3,5x : endettement lourd réduisant la flexibilité financière.` };
      }
      case 'de': {
        if (vide(r.de)) return null;
        const v = Number(r.de);
        if (v < 60) return { niveau: 'pos', badge: 'Bilan conservateur', texte: `Dette / Fonds propres : ${n(v, 0, ' %')} — Inférieur à 60 % : faible recours à l'endettement.` };
        if (v <= 150) return { niveau: 'neu', badge: 'Modéré', texte: `Dette / Fonds propres : ${n(v, 0, ' %')} — Compris entre 60 % et 150 %.` };
        return { niveau: 'neg', badge: 'Fort levier', texte: `Dette / Fonds propres : ${n(v, 0, ' %')} — Supérieur à 150 % : la dette dépasse largement les capitaux propres.` };
      }
      case 'cagr_ca':
      case 'cagr_fcf': {
        const val = cle === 'cagr_ca' ? r.cagr_ca : r.cagr_fcf;
        if (vide(val)) return null;
        const v = Number(val);
        const nom = cle === 'cagr_ca' ? 'du chiffre d\'affaires' : 'du Free Cash-Flow';
        if (v >= 8) return { niveau: 'pos', badge: 'Croissance soutenue', texte: `TCAC 3 ans ${nom} : +${n(v, 1, ' %')}/an — Supérieur à 8 % : dynamique d'expansion solide.` };
        if (v >= 0) return { niveau: 'neu', badge: 'Croissance modérée', texte: `TCAC 3 ans ${nom} : +${n(v, 1, ' %')}/an — Progression positive mais modérée.` };
        return { niveau: 'neg', badge: 'Contraction', texte: `TCAC 3 ans ${nom} : ${n(v, 1, ' %')}/an — Négatif sur les trois derniers exercices.` };
      }
      case 'vol': {
        if (vide(r.vol)) return null;
        const v = Number(r.vol);
        if (v < 22) return { niveau: 'pos', badge: 'Faible volatilité', texte: `Volatilité 1 an : ${n(v, 1, ' %')} — Inférieure à 22 % : évolution du cours relativement régulière.` };
        if (v <= 36) return { niveau: 'neu', badge: 'Volatilité modérée', texte: `Volatilité 1 an : ${n(v, 1, ' %')} — Comprise entre 22 % et 36 % : amplitude normale pour une action.` };
        return { niveau: 'amb', badge: 'Forte volatilité', texte: `Volatilité 1 an : ${n(v, 1, ' %')} — Supérieure à 36 % : fortes oscillations quotidiennes.` };
      }
      case 'mdd': {
        if (vide(r.mdd)) return null;
        const v = Number(r.mdd);
        if (v > -15) return { niveau: 'pos', badge: 'Repli contenu', texte: `Max Drawdown 1 an : ${n(v, 1, ' %')} — Baisse maximale limitée à moins de 15 % sur 12 mois.` };
        if (v >= -30) return { niveau: 'neu', badge: 'Correction modérée', texte: `Max Drawdown 1 an : ${n(v, 1, ' %')} — Recul intermédiaire entre -15 % et -30 %.` };
        return { niveau: 'neg', badge: 'Baisse marquée', texte: `Max Drawdown 1 an : ${n(v, 1, ' %')} — Chute de plus de 30 % depuis le sommet annuel.` };
      }
      case 'sharpe': {
        if (vide(r.sharpe)) return null;
        const v = Number(r.sharpe);
        const sort = !vide(r.sortino) ? ` (Sortino : ${n(r.sortino, 2)})` : '';
        if (v >= 1.0) return { niveau: 'pos', badge: 'Bon couple rendement/risque', texte: `Ratio de Sharpe : ${n(v, 2)}${sort} — Supérieur à 1,0 : la performance rémunère bien la volatilité prise.` };
        if (v >= 0) return { niveau: 'neu', badge: 'Modéré', texte: `Ratio de Sharpe : ${n(v, 2)}${sort} — Compris entre 0 et 1,0.` };
        return { niveau: 'neg', badge: 'Sous-performance au risque', texte: `Ratio de Sharpe : ${n(v, 2)}${sort} — Négatif : performance inférieure au placement sans risque.` };
      }
      case 'beta': {
        if (vide(r.beta)) return null;
        const v = Number(r.beta);
        if (v < 0.8) return { niveau: 'pos', badge: 'Profil défensif', texte: `Bêta : ${n(v, 2)} — Inférieur à 0,80 : amortit généralement les baisses de son indice.` };
        if (v <= 1.25) return { niveau: 'neu', badge: 'Proche du marché', texte: `Bêta : ${n(v, 2)} — Compris entre 0,80 et 1,25 : sensibilité alignée sur l'indice.` };
        return { niveau: 'amb', badge: 'Profil offensif', texte: `Bêta : ${n(v, 2)} — Supérieur à 1,25 : amplifie les mouvements haussiers comme baissiers.` };
      }
      case 'mom_12_1': {
        if (vide(r.mom_12_1)) return null;
        const v = Number(r.mom_12_1);
        if (v >= 10) return { niveau: 'pos', badge: 'Dynamique porteuse', texte: `Momentum 12-1 : +${n(v, 1, ' %')} — Supérieur à +10 % : tendance haussière confirmée sur l'année écoulée.` };
        if (v >= -10) return { niveau: 'neu', badge: 'Neutre', texte: `Momentum 12-1 : ${v >= 0 ? '+' : ''}${n(v, 1, ' %')} — Compris entre -10 % et +10 %.` };
        return { niveau: 'neg', badge: 'Momentum négatif', texte: `Momentum 12-1 : ${n(v, 1, ' %')} — Inférieur à -10 % : pression vendeuse persistante.` };
      }
      case 'dist_ma200': {
        if (vide(r.dist_ma200)) return null;
        const v = Number(r.dist_ma200);
        if (v > 25) return { niveau: 'amb', badge: 'Extension haussière', texte: `Écart à la MM200 : +${n(v, 1, ' %')} — Tendance fortement haussière mais éloignée de sa moyenne (> +25 %).` };
        if (v >= 0) return { niveau: 'pos', badge: 'Tendance de fond haussière', texte: `Écart à la MM200 : +${n(v, 1, ' %')} — Le cours évolue au-dessus de sa moyenne mobile 200 jours.` };
        return { niveau: 'neg', badge: 'Sous la MM200', texte: `Écart à la MM200 : ${n(v, 1, ' %')} — Le cours reste sous sa tendance longue de 200 séances.` };
      }
      case 'dist_52w': {
        if (vide(r.dist_52w)) return null;
        const v = Number(r.dist_52w);
        if (v >= -5) return { niveau: 'pos', badge: 'Proche des sommets', texte: `Écart au plus haut 52 sem. : ${n(v, 1, ' %')} — À moins de 5 % de son sommet annuel (peu de résistance vendeuse).` };
        if (v >= -20) return { niveau: 'neu', badge: 'Consolidation', texte: `Écart au plus haut 52 sem. : ${n(v, 1, ' %')} — Retrait modéré entre -5 % et -20 %.` };
        return { niveau: 'neg', badge: 'Net retrait', texte: `Écart au plus haut 52 sem. : ${n(v, 1, ' %')} — Recul de plus de 20 % par rapport au pic annuel.` };
      }
      case 'rsi': {
        if (vide(r.rsi)) return null;
        const v = Number(r.rsi);
        if (v > 70) return { niveau: 'amb', badge: 'Zone de surachat', texte: `RSI (14) : ${n(v, 0)} — Supérieur à 70 : tension acheteuse forte à court terme, risque de consolidation.` };
        if (v >= 50) return { niveau: 'pos', badge: 'Dynamique saine', texte: `RSI (14) : ${n(v, 0)} — Compris entre 50 et 70 : flux acheteurs porteurs sans surchauffe excessive.` };
        if (v >= 30) return { niveau: 'neu', badge: 'Zone faible', texte: `RSI (14) : ${n(v, 0)} — Compris entre 30 et 50 : dynamique hésitante ou baissière.` };
        return { niveau: 'amb', badge: 'Zone de survente', texte: `RSI (14) : ${n(v, 0)} — Inférieur à 30 : excès vendeur à court terme (attendre une stabilisation avant d'entrer).` };
      }
      case 'score':
      case 'score_lt':
      case 'score_ct': {
        const val = r[cle];
        if (vide(val)) return null;
        const v = Number(val);
        const nomScore = cle === 'score_lt' ? 'Score Long Terme' : (cle === 'score_ct' ? 'Score Court Terme' : 'Score composite');
        const niv = v >= 75 ? 'pos' : (v <= 30 ? 'neg' : 'neu');
        const badge = v >= 75 ? 'Top quartile (≥ 75)' : (v <= 30 ? 'Bas de classement (≤ 30)' : 'Milieu de tableau');
        const croisement = (!vide(r.score_lt) && !vide(r.score_ct)) ? ` Profil croisé : ${r.profil_lt_ct} (${r.score_lt} LT / ${r.score_ct} CT).` : '';
        return { niveau: niv, badge, texte: `${nomScore} : ${v}/100 — Classe le titre devant ${v} % des valeurs de l'indice sur cet horizon.${croisement}` };
      }
      case 'profil_lt_ct': {
        if (!r.profil_lt_ct || vide(r.score_lt) || vide(r.score_ct)) return null;
        const p = r.profil_lt_ct;
        const niv = p === 'Leader aligné' ? 'pos' : (p === 'À éviter' ? 'neg' : (p === 'Qualité en attente' ? 'amb' : 'neu'));
        return { niveau: niv, badge: p, texte: `Score Long Terme : ${r.score_lt}/100 · Score Court Terme : ${r.score_ct}/100 — Configuration « ${p} ».` };
      }
      case 'signal': {
        if (!r.signal) return null;
        const s = r.signal;
        const niv = s.startsWith('ACHAT') ? 'pos' : (s === 'VENTE' ? 'neg' : 'neu');
        return { niveau: niv, badge: s, texte: `Signal actuel : ${s} (score global ${vide(r.score) ? '–' : r.score + '/100'}, couverture ${fmt(r.couverture, 0, ' %')}).` };
      }
      default:
        return null;
    }
  }

  function fermerGlossairePopover() {
    $('#tq-glossaire-popover').remove();
  }

  function ouvrirGlossairePopover(btnEl, cle, ticker) {
    const dict = window.GLOSSAIRE_FINANCIER || {};
    const entree = dict[cle];
    if (!entree) return;

    const tkNorm = (ticker || '').trim();
    const dejaOuvert = $('#tq-glossaire-popover');
    if (dejaOuvert.length && dejaOuvert.data('cle') === cle && (dejaOuvert.data('ticker') || '') === tkNorm) {
      fermerGlossairePopover();
      return;
    }
    fermerGlossairePopover();

    const row = tkNorm ? donnees[tkNorm] : null;
    const diag = row ? evaluerIndicateurPourTitre(cle, row) : null;
    const diagHtml = diag
      ? `<div class="glossaire-diag diag-${esc(diag.niveau)}">
          <div class="glossaire-diag-tete">
            <span class="glossaire-diag-ticker">${esc(row.nom || tkNorm)} (${esc(tkNorm)})</span>
            <span class="glossaire-diag-badge">${esc(diag.badge)}</span>
          </div>
          <p class="glossaire-diag-txt">${esc(diag.texte)}</p>
        </div>`
      : '';

    const wikiHtml = entree.wiki
      ? `<a class="glossaire-wiki" href="${esc(entree.wiki)}" target="_blank" rel="noopener noreferrer">Voir sur Wikipédia ↗</a>`
      : '';

    const pop = $(`
      <div id="tq-glossaire-popover" class="glossaire-popover" data-cat="${esc(entree.categorie)}" role="dialog" aria-label="${esc(entree.titre)}">
        <div class="glossaire-popover-tete">
          <div>
            <span class="glossaire-cat">${esc(entree.categorie)}</span>
            <strong class="glossaire-popover-titre">${esc(entree.titre)}</strong>
          </div>
          <button type="button" class="glossaire-popover-fermer" aria-label="Fermer">×</button>
        </div>
        ${diagHtml}
        <p class="glossaire-popover-def">${esc(entree.definition)}</p>
        <p class="glossaire-popover-lect"><strong>Lecture :</strong> ${esc(entree.lecture)}</p>
        ${wikiHtml}
      </div>
    `).data('cle', cle).data('ticker', tkNorm);

    $('body').append(pop);
    const rect = btnEl.getBoundingClientRect();
    const popW = pop.outerWidth() || 330;
    const popH = pop.outerHeight() || 190;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + popW > window.innerWidth - 12) left = Math.max(12, window.innerWidth - popW - 12);
    if (top + popH > window.innerHeight - 12) top = Math.max(12, rect.top - popH - 6);
    pop.css({ left: `${left}px`, top: `${top}px` });

    pop.on('click', e => e.stopPropagation());
    pop.find('.glossaire-popover-fermer').on('click', fermerGlossairePopover);
  }

  $(document).on('click', '.aide-terme', function (e) {
    e.preventDefault();
    e.stopPropagation();
    ouvrirGlossairePopover(this, this.dataset.terme, this.dataset.ticker || '');
  });

  $(document).on('click', function (e) {
    if (!$(e.target).closest('#tq-glossaire-popover, .aide-terme').length) {
      fermerGlossairePopover();
    }
    if (!$(e.target).closest('#tq-cols-popover, .btn-colonnes').length) {
      fermerMenuColonnes();
    }
  });

  $(document).on('keydown', function (e) {
    if (e.key === 'Escape') {
      fermerGlossairePopover();
      fermerMenuColonnes();
    }
  });

  function assurerModaleGuide() {
    let dlg = document.getElementById('guide-dlg');
    if (dlg) return dlg;

    dlg = document.createElement('dialog');
    dlg.id = 'guide-dlg';
    dlg.innerHTML = `
      <div class="guide-in">
        <div class="guide-tete">
          <h2>Guide des indicateurs financiers</h2>
          <button type="button" class="guide-fermer" aria-label="Fermer">×</button>
        </div>
        <div class="guide-outils">
          <input type="search" id="guide-search" placeholder="Rechercher un indicateur (ex. Altman, ROIC, Graham, RSI…)" aria-label="Rechercher dans le guide">
          <div class="guide-cats" id="guide-cats"></div>
        </div>
        <div class="guide-liste" id="guide-liste"></div>
      </div>
    `;
    document.body.appendChild(dlg);

    const dict = window.GLOSSAIRE_FINANCIER || {};
    const entrees = Object.entries(dict);
    const categories = ['Toutes', ...Array.from(new Set(entrees.map(([, v]) => v.categorie)))];
    let catActive = 'Toutes';

    const catsEl = dlg.querySelector('#guide-cats');
    const listeEl = dlg.querySelector('#guide-liste');
    const searchEl = dlg.querySelector('#guide-search');

    function rendreGuide() {
      const terme = normaliserTexteMacro(searchEl.value.trim());
      const filtrees = entrees.filter(([, item]) => {
        if (catActive !== 'Toutes' && item.categorie !== catActive) return false;
        if (!terme) return true;
        return normaliserTexteMacro(`${item.titre} ${item.categorie} ${item.definition} ${item.lecture}`).includes(terme);
      });
      if (!filtrees.length) {
        listeEl.innerHTML = '<p class="discret">Aucun indicateur ne correspond à votre recherche.</p>';
        return;
      }
      listeEl.innerHTML = filtrees.map(([, item]) => `
        <article class="guide-carte" data-cat="${esc(item.categorie)}">
          <div class="guide-carte-tete">
            <h3>${esc(item.titre)}</h3>
            <span class="glossaire-cat">${esc(item.categorie)}</span>
          </div>
          <p>${esc(item.definition)}</p>
          <p class="guide-lect"><strong>Lecture :</strong> ${esc(item.lecture)}</p>
          ${item.wiki ? `<a class="glossaire-wiki" href="${esc(item.wiki)}" target="_blank" rel="noopener noreferrer">Voir sur Wikipédia ↗</a>` : ''}
        </article>
      `).join('');
    }

    catsEl.innerHTML = categories.map(cat =>
      `<button type="button" class="guide-cat-btn ${cat === 'Toutes' ? 'actif' : ''}" data-cat="${esc(cat)}">${esc(cat)}</button>`
    ).join('');

    catsEl.addEventListener('click', e => {
      const btn = e.target.closest('.guide-cat-btn');
      if (!btn) return;
      catActive = btn.dataset.cat || 'Toutes';
      catsEl.querySelectorAll('.guide-cat-btn').forEach(b => b.classList.toggle('actif', b === btn));
      rendreGuide();
    });
    searchEl.addEventListener('input', rendreGuide);
    dlg.querySelector('.guide-fermer').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', e => {
      if (e.target === dlg) dlg.close();
    });

    rendreGuide();
    return dlg;
  }

  const btnGuide = document.getElementById('btn-guide');
  if (btnGuide) {
    btnGuide.addEventListener('click', () => {
      const dlg = assurerModaleGuide();
      if (typeof dlg.showModal === 'function') dlg.showModal();
      const inp = dlg.querySelector('#guide-search');
      if (inp) inp.focus();
    });
  }

  // ---------- Horaires d'ouverture & fermeture en direct selon l'indice ----------
  const PLACES_BOURSIERES = {
    'SP 500':        { place: 'NYSE / NASDAQ',   tz: 'America/New_York',    ouv: [9, 30],  ferm: [16, 0] },
    'NASDAQ 100':    { place: 'NASDAQ',          tz: 'America/New_York',    ouv: [9, 30],  ferm: [16, 0] },
    'Dow Jones':     { place: 'NYSE',            tz: 'America/New_York',    ouv: [9, 30],  ferm: [16, 0] },
    'TSX 60':        { place: 'TSX Toronto',     tz: 'America/Toronto',     ouv: [9, 30],  ferm: [16, 0] },
    'CAC 40':        { place: 'Euronext Paris',  tz: 'Europe/Paris',        ouv: [9, 0],   ferm: [17, 30] },
    'DAX 40':        { place: 'Xetra Francfort', tz: 'Europe/Berlin',       ouv: [9, 0],   ferm: [17, 30] },
    'Euro Stoxx 50': { place: 'Zone Euro',       tz: 'Europe/Paris',        ouv: [9, 0],   ferm: [17, 30] },
    'FTSE 100':      { place: 'LSE Londres',     tz: 'Europe/London',       ouv: [8, 0],   ferm: [16, 30] },
    'Ibex 35':       { place: 'BME Madrid',      tz: 'Europe/Madrid',       ouv: [9, 0],   ferm: [17, 30] },
    'FTSE MIB':      { place: 'Borsa Italiana',  tz: 'Europe/Rome',         ouv: [9, 0],   ferm: [17, 30] },
    'AEX Pays-Bas':  { place: 'Euronext AMS',    tz: 'Europe/Amsterdam',    ouv: [9, 0],   ferm: [17, 30] },
    'BEL 20':        { place: 'Euronext BRU',    tz: 'Europe/Brussels',     ouv: [9, 0],   ferm: [17, 30] },
    'SMI Suisse':    { place: 'SIX Zurich',      tz: 'Europe/Zurich',       ouv: [9, 0],   ferm: [17, 30] },
    'OMXS30':        { place: 'Nasdaq Stockholm',tz: 'Europe/Stockholm',    ouv: [9, 0],   ferm: [17, 30] },
    'Nikkei 225':    { place: 'TSE Tokyo',       tz: 'Asia/Tokyo',          ouv: [9, 0],   ferm: [15, 30], pause: [[11, 30], [12, 30]] },
    'Hang Seng':     { place: 'HKEX Hong Kong',  tz: 'Asia/Hong_Kong',      ouv: [9, 30],  ferm: [16, 0],  pause: [[12, 0],  [13, 0]] },
    'CSI 300':       { place: 'SSE / SZSE',      tz: 'Asia/Shanghai',       ouv: [9, 30],  ferm: [15, 0],  pause: [[11, 30], [13, 0]] },
    'ASX 200':       { place: 'ASX Sydney',      tz: 'Australia/Sydney',    ouv: [10, 0],  ferm: [16, 0] },
    'Nifty 50':      { place: 'NSE Mumbai',      tz: 'Asia/Kolkata',        ouv: [9, 15],  ferm: [15, 30] },
    'Bovespa':       { place: 'B3 São Paulo',    tz: 'America/Sao_Paulo',   ouv: [10, 0],  ferm: [17, 0] }
  };

  function partiesDansFuseau(dateObj, tz) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric', month: 'numeric', day: 'numeric',
      weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric',
      hour12: false
    }).formatToParts(dateObj);
    const val = t => parts.find(p => p.type === t)?.value || '';
    const h = parseInt(val('hour'), 10);
    return {
      y: parseInt(val('year'), 10),
      m: parseInt(val('month'), 10),
      d: parseInt(val('day'), 10),
      wd: val('weekday'),
      h: h === 24 ? 0 : h,
      min: parseInt(val('minute'), 10),
      s: parseInt(val('second'), 10)
    };
  }

  function dateExacteFuseau(y, m, d, hh, mm, tz) {
    const cibleUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
    let estim = cibleUtc;
    for (let i = 0; i < 2; i++) {
      const p = partiesDansFuseau(new Date(estim), tz);
      const vuUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
      estim += (cibleUtc - vuUtc);
    }
    return new Date(estim);
  }

  function formaterDuree(ms) {
    const totalMin = Math.max(1, Math.ceil(ms / 60000));
    const j = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (j > 0) return `${j} j ${h} h`;
    if (h > 0) return `${h} h ${String(m).padStart(2, '0')}`;
    return `${m} min`;
  }

  function evaluerSessionPlace(cfgPlace, maintenant) {
    const p = partiesDansFuseau(maintenant, cfgPlace.tz);
    const estWeekEnd = p.wd === 'Sat' || p.wd === 'Sun';
    const minJour = p.h * 60 + p.min;
    const minOuv = cfgPlace.ouv[0] * 60 + cfgPlace.ouv[1];
    const minFerm = cfgPlace.ferm[0] * 60 + cfgPlace.ferm[1];

    const dtOuvAuj = dateExacteFuseau(p.y, p.m, p.d, cfgPlace.ouv[0], cfgPlace.ouv[1], cfgPlace.tz);
    const dtFermAuj = dateExacteFuseau(p.y, p.m, p.d, cfgPlace.ferm[0], cfgPlace.ferm[1], cfgPlace.tz);
    const fmtHeureLoc = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const plageLocale = `${fmtHeureLoc(dtOuvAuj)} – ${fmtHeureLoc(dtFermAuj)}`;
    const plagePlace = `${String(cfgPlace.ouv[0]).padStart(2, '0')}:${String(cfgPlace.ouv[1]).padStart(2, '0')} – ${String(cfgPlace.ferm[0]).padStart(2, '0')}:${String(cfgPlace.ferm[1]).padStart(2, '0')}`;

    if (!estWeekEnd && cfgPlace.pause) {
      const minP1 = cfgPlace.pause[0][0] * 60 + cfgPlace.pause[0][1];
      const minP2 = cfgPlace.pause[1][0] * 60 + cfgPlace.pause[1][1];
      if (minJour >= minP1 && minJour < minP2) {
        const dtReprise = dateExacteFuseau(p.y, p.m, p.d, cfgPlace.pause[1][0], cfgPlace.pause[1][1], cfgPlace.tz);
        return {
          etat: 'pause',
          statut: 'Pause',
          detail: `${plageLocale} · Reprend dans ${formaterDuree(dtReprise - maintenant)}`,
          tooltip: `${cfgPlace.place} (${plagePlace} heure locale) · Séance interrompue pour la pause déjeuner.`
        };
      }
    }

    if (!estWeekEnd && minJour >= minOuv && minJour < minFerm) {
      return {
        etat: 'ouvert',
        statut: 'Ouvert',
        detail: `${plageLocale} · Ferme dans ${formaterDuree(dtFermAuj - maintenant)}`,
        tooltip: `${cfgPlace.place} (${plagePlace} heure locale) · Cotation en cours.`
      };
    }

    let decalageJours = 0;
    if (!estWeekEnd && minJour < minOuv) {
      decalageJours = 0;
    } else if (p.wd === 'Fri') {
      decalageJours = 3;
    } else if (p.wd === 'Sat') {
      decalageJours = 2;
    } else {
      decalageJours = 1;
    }
    const dtProchaineOuv = dateExacteFuseau(p.y, p.m, p.d + decalageJours, cfgPlace.ouv[0], cfgPlace.ouv[1], cfgPlace.tz);
    return {
      etat: 'ferme',
      statut: 'Fermé',
      detail: `${plageLocale} · Ouvre dans ${formaterDuree(dtProchaineOuv - maintenant)}`,
      tooltip: `${cfgPlace.place} (${plagePlace} heure locale) · Prochaine ouverture : ${dtProchaineOuv.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.`
    };
  }

  function majHorairesBourse() {
    const badge = document.getElementById('market-hours-badge');
    if (!badge || !CFG || !CFG.indice) return;

    const maintenant = new Date();
    const nomIndice = CFG.indice;

    if (nomIndice === 'Tous les marchés') {
      const zones = [
        { nom: 'Asie', ref: PLACES_BOURSIERES['Nikkei 225'] },
        { nom: 'Europe', ref: PLACES_BOURSIERES['CAC 40'] },
        { nom: 'US', ref: PLACES_BOURSIERES['SP 500'] }
      ];
      const etats = zones.map(z => ({ nom: z.nom, res: evaluerSessionPlace(z.ref, maintenant) }));
      const ouvertes = etats.filter(z => z.res.etat === 'ouvert').map(z => z.nom);
      const classe = ouvertes.length > 0 ? 'ouvert' : 'ferme';
      const resume = ouvertes.length > 0
        ? `Sessions actives : ${ouvertes.join(', ')}`
        : 'Toutes les grandes places sont fermées';

      badge.className = `market-hours-badge ${classe}`;
      badge.title = etats.map(z => `${z.nom} : ${z.res.statut} (${z.res.detail})`).join(' | ');
      badge.innerHTML = `<span class="mh-dot" aria-hidden="true"></span>`
        + `<span class="mh-place">Marchés mondiaux</span>`
        + `<span class="mh-sep">·</span>`
        + `<span class="mh-detail">${esc(resume)}</span>`;
      return;
    }

    const cfgPlace = PLACES_BOURSIERES[nomIndice];
    if (!cfgPlace) {
      badge.style.display = 'none';
      return;
    }

    const info = evaluerSessionPlace(cfgPlace, maintenant);
    badge.className = `market-hours-badge ${info.etat}`;
    badge.title = info.tooltip;
    badge.innerHTML = `<span class="mh-dot" aria-hidden="true"></span>`
      + `<span class="mh-place">${esc(cfgPlace.place)}</span>`
      + `<span class="mh-etat">${esc(info.statut)}</span>`
      + `<span class="mh-sep">·</span>`
      + `<span class="mh-detail">${esc(info.detail)}</span>`;
  }

  majHorairesBourse();
  setInterval(majHorairesBourse, 30000);

  Object.assign(window.Quant, { src, majResume, focaliserTicker, chargerContexteMacro, chargerCalendrierSuivis, assurerModaleGuide });
});
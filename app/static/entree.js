/* entree.js — petits ajouts d'interface (à charger EN DERNIER dans dashboard.html, après assistant.js)
   1. calcule la vraie hauteur de la barre du haut (--topbar-h) : corrige les colonnes latérales coupées au zoom
   2. bouton « Contexte » pour replier/déplier la colonne de droite et laisser plus de place au tableau
   3. retire la classe d'entrée « welcome-arrive » une fois les animations terminées */
(function () {
  var racine = document.documentElement;

  // 1. hauteur réelle de la barre du haut
  var barre = document.querySelector('.topbar');
  function mesurer() {
    if (!barre) return;
    racine.style.setProperty('--topbar-h', Math.ceil(barre.getBoundingClientRect().height) + 'px');
  }
  mesurer();
  if (barre && 'ResizeObserver' in window) new ResizeObserver(mesurer).observe(barre);
  window.addEventListener('resize', mesurer);
  window.addEventListener('load', mesurer);

  // 2. repli du panneau « Contexte de marché »
  var CLE = 'quant_macro_masque';
  var actions = document.querySelector('.topbar-actions');
  if (actions && document.querySelector('.macro-rail')) {
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'btn-macro-toggle'; b.className = 'theme-btn';
    b.title = 'Afficher / masquer le contexte de marché';
    b.innerHTML = '<i class="fa-solid fa-table-columns"></i><span>Contexte</span>';
    actions.insertBefore(b, actions.firstChild);
    var appliquer = function (masque) {
      document.body.classList.toggle('macro-masque', masque);
      b.classList.toggle('actif', !masque);
      try { localStorage.setItem(CLE, masque ? '1' : '0'); } catch (e) {}
      setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 60);
    };
    var initial = false;
    try { initial = localStorage.getItem(CLE) === '1'; } catch (e) {}
    appliquer(initial);
    b.addEventListener('click', function () { appliquer(!document.body.classList.contains('macro-masque')); });
  }

  // 3. nettoyage : l'entrée en glissé dure ~2,5 s au total
  if (racine.classList.contains('welcome-arrive')) {
    setTimeout(function () { racine.classList.remove('welcome-arrive'); }, 3200);
  }
})();

/* glossaire.js - Dictionnaire pédagogique des indicateurs financiers du Terminal Quantitatif */
window.GLOSSAIRE_FINANCIER = {
  score: {
    titre: 'Score composite',
    categorie: 'Notation',
    definition: 'Rang percentile global (de 0 à 100) combinant valorisation, qualité, croissance, risque et momentum par rapport aux autres actions du même indice.',
    lecture: '≥ 75 = parmi les 25 % meilleurs dossiers de l\'indice ; 40 à 74 = profil médian ; ≤ 30 = profil fragile ou surévalué.',
    wiki: null
  },

  score_lt: {
    titre: 'Score Long Terme (2–5 ans)',
    categorie: 'Notation',
    definition: 'Rang percentile (0 à 100) évaluant la valeur intrinsèque et la résilience sur un cycle complet : qualité économique (ROIC − WACC, Piotroski, marge opérationnelle), valorisation (marge de sécurité DCF, FCF yield, médianes 5 ans), croissance durable sur 3 ans et solidité du bilan (Altman Z, dette nette/EBITDA). Les fluctuations techniques court terme sont neutralisées.',
    lecture: '≥ 75 = fondamentaux et valorisation dans le top quartile de l\'indice ; 40 à 74 = dossier équilibré ; ≤ 30 = valorisation tendue ou fondamentaux fragiles.',
    wiki: null
  },
  score_ct: {
    titre: 'Score Court Terme (1–6 mois)',
    categorie: 'Notation',
    definition: 'Rang percentile (0 à 100) mesurant la dynamique de flux et le timing technique : momentum 12-1, position par rapport aux moyennes mobiles 200 et 50 jours, proximité du plus haut 52 semaines, RSI (14j) traité de façon non linéaire (pénalisant la surchauffe > 75 et la chute libre < 30), et qualité du couple rendement/volatilité (Sortino, Sharpe).',
    lecture: '≥ 75 = tendance acheteuse saine et flux porteurs ; 40 à 74 = dynamique neutre ; ≤ 30 = pression vendeuse ou surchauffe technique à court terme.',
    wiki: null
  },
  profil_lt_ct: {
    titre: 'Lecture croisée Long Terme / Court Terme',
    categorie: 'Notation',
    definition: 'Croise le score fondamental Long Terme et le score tactique Court Terme afin de distinguer la qualité intrinsèque du timing de marché.',
    lecture: 'Leader aligné (LT ≥ 75 & CT ≥ 75) = qualité + tendance ; Qualité en attente (LT ≥ 75 & CT ≤ 35) = bon dossier mais tendance baissière ; Trade tactique (LT ≤ 40 & CT ≥ 75) = dynamique courte malgré une valorisation élevée ; À éviter (LT ≤ 40 & CT ≤ 40).',
    wiki: null
  },
  
  profil: {
    titre: 'Profil 5 piliers',
    categorie: 'Notation',
    definition: 'Histogramme miniature résumant le rang percentile du titre sur 5 dimensions : Valorisation, Qualité, Croissance, Risque (barre haute = plus sûr) et Momentum.',
    lecture: 'Un profil équilibré et élevé (5 barres hautes) signale une société sans angle mort majeur. Une barre très basse indique un point de vigilance.',
    wiki: null
  },
  signal: {
    titre: 'Signal relatif',
    categorie: 'Notation',
    definition: 'Synthèse automatisée croisant le score composite relatif à l\'indice et des garde-fous fondamentaux (marge de sécurité, solidité bilan, risque). Ce n\'est pas un conseil financier.',
    lecture: 'ACHAT FORT / ACHAT = score élevé sans alerte critique ; CONSERVER = profil neutre ; VENTE = valorisation tendue ou fondamentaux dégradés.',
    wiki: null
  },
  valo_base: {
    titre: 'Valeur intrinsèque estimée',
    categorie: 'Valorisation',
    definition: 'Estimation de la juste valeur par action (scénario central) issue d\'une actualisation des flux de trésorerie futurs (DCF) ou d\'un modèle P/B justifié pour les financières.',
    lecture: 'À comparer directement au cours de bourse : plus la valeur estimée dépasse le cours actuel (avec une fourchette Bear–Bull resserrée), plus le potentiel est favorable.',
    wiki: 'https://fr.wikipedia.org/wiki/Actualisation_des_flux_de_tr%C3%A9sorerie'
  },
  marge_secu: {
    titre: 'Marge de sécurité',
    categorie: 'Valorisation',
    definition: 'Décote ou prime entre la valeur intrinsèque estimée et le cours actuel, calculée par (Valeur estimée − Cours) / Valeur estimée.',
    lecture: '> 20 % = décote confortable absorbant d\'éventuelles erreurs d\'hypothèse ; 0 à 20 % = valorisation proche de l\'équilibre ; < 0 % = titre coté au-dessus de son estimation.',
    wiki: 'https://fr.wikipedia.org/wiki/Marge_de_s%C3%A9curit%C3%A9_(finance)'
  },
  g_implicite: {
    titre: 'Croissance implicite (DCF inversé)',
    categorie: 'Valorisation',
    definition: 'Taux de croissance annuelle des flux de trésorerie que le marché intègre implicitement dans le cours de bourse actuel.',
    lecture: 'Si la croissance implicite dépasse nettement la croissance historique retenue dans le modèle (+5 pts ou plus), le marché anticipe un scénario très optimiste.',
    wiki: 'https://fr.wikipedia.org/wiki/Actualisation_des_flux_de_tr%C3%A9sorerie'
  },
  part_vt: {
    titre: 'Poids de la valeur terminale',
    categorie: 'Valorisation',
    definition: 'Proportion de la valeur intrinsèque totale provenant des flux estimés au-delà de l\'horizon explicite de 10 ans.',
    lecture: '< 65 % = valorisation ancrée sur des flux proches et visibles ; > 80 % = forte sensibilité aux hypothèses de taux long et de croissance perpétuelle.',
    wiki: 'https://fr.wikipedia.org/wiki/Valeur_terminale'
  },
  graham: {
    titre: 'Nombre de Graham',
    categorie: 'Valorisation',
    definition: 'Plafond théorique de valorisation prudente inspiré de Benjamin Graham : √(22,5 × Bénéfice par action × Valeur comptable par action), exprimé ici en potentiel.',
    lecture: 'Potentiel > 0 % = cours inférieur au repère défensif de Graham (PER ≤ 15 et P/B ≤ 1,5) ; utile surtout pour les sociétés matures rentables.',
    wiki: 'https://en.wikipedia.org/wiki/Graham_number'
  },
  per: {
    titre: 'PER (Price-to-Earnings Ratio)',
    categorie: 'Valorisation',
    definition: 'Multiple mesurant combien d\'années de bénéfices nets (12 derniers mois) les investisseurs paient pour acquérir l\'action.',
    lecture: '< 12 = multiple modéré ou cyclique ; 12 à 22 = zone habituelle ; > 30 = attentes de croissance élevées (ou bénéfices temporairement comprimés).',
    wiki: 'https://fr.wikipedia.org/wiki/Ratio_cours/b%C3%A9n%C3%A9fice'
  },
  ev_ebitda: {
    titre: 'EV / EBITDA',
    categorie: 'Valorisation',
    definition: 'Rapport entre la valeur d\'entreprise (capitalisation + dette nette) et l\'excédent brut d\'exploitation avant amortissements et impôts.',
    lecture: 'Permet de comparer des entreprises à endettement différent. < 8x = valorisation contenue ; 8x à 14x = standard ; > 16x = prime de croissance ou de qualité.',
    wiki: 'https://fr.wikipedia.org/wiki/Valeur_d%27entreprise'
  },
  earn_yield: {
    titre: 'Rendement des bénéfices (Earnings Yield)',
    categorie: 'Valorisation',
    definition: 'Inverse du multiple opérationnel ou du PER (bénéfice rapporté au prix ou à la valeur d\'entreprise), exprimé en pourcentage.',
    lecture: 'À comparer au taux sans risque : un rendement supérieur au taux souverain 10 ans + prime de risque offre une meilleure rémunération relative.',
    wiki: 'https://en.wikipedia.org/wiki/Earnings_yield'
  },
  fcf_yield: {
    titre: 'FCF Yield (Rendement en trésorerie libre)',
    categorie: 'Valorisation',
    definition: 'Flux de trésorerie disponible (Free Cash-Flow) généré sur 12 mois divisé par la capitalisation boursière.',
    lecture: '> 5 % = forte capacité d\'autofinancement (dividendes, rachats, désendettement) ; 2 à 5 % = correct ; < 0 % = consommation nette de trésorerie.',
    wiki: 'https://fr.wikipedia.org/wiki/Flux_de_tr%C3%A9sorerie_disponible'
  },
  div_yield: {
    titre: 'Rendement du dividende',
    categorie: 'Valorisation',
    definition: 'Dividende annuel versé par action rapporté au cours actuel de l\'action.',
    lecture: '2 à 5 % couvert par un FCF yield supérieur = rendement pérenne. Un rendement très élevé (> 8 %) peut signaler une baisse récente du cours ou un risque de coupe.',
    wiki: 'https://fr.wikipedia.org/wiki/Rendement_d%27une_action'
  },
  roic: {
    titre: 'ROIC (Rentabilité du capital investi)',
    categorie: 'Rentabilité',
    definition: 'Mesure l\'efficacité avec laquelle l\'entreprise génère du profit opérationnel après impôt à partir de l\'ensemble des capitaux engagés (fonds propres + dette nette).',
    lecture: '> 15 % = avantage compétitif durable (moat) ; 8 à 15 % = rentabilité satisfaisante ; < 6 % = rentabilité faible face au coût du capital.',
    wiki: 'https://fr.wikipedia.org/wiki/Rentabilit%C3%A9_des_capitaux_investis'
  },
  wacc: {
    titre: 'WACC (Coût moyen pondéré du capital)',
    categorie: 'Rentabilité',
    definition: 'Taux de rentabilité minimum exigé par l\'ensemble des apporteurs de capitaux (actionnaires et créanciers) compte tenu du risque de l\'entreprise.',
    lecture: 'Sert de taux d\'actualisation dans le modèle DCF : généralement compris entre 7 % et 11 % selon le bêta, le taux sans risque et le levier.',
    wiki: 'https://fr.wikipedia.org/wiki/Co%C3%BBt_moyen_pond%C3%A9r%C3%A9_du_capital'
  },
  ke: {
    titre: 'Coût des fonds propres (Ke)',
    categorie: 'Rentabilité',
    definition: 'Rendement annuel exigé par les actionnaires selon le modèle MEDAF (taux sans risque + bêta × prime de risque marché).',
    lecture: 'Plus le titre est volatil ou cyclique (bêta élevé), plus le coût des fonds propres augmente, réduisant la valeur présente des flux futurs.',
    wiki: 'https://fr.wikipedia.org/wiki/Mod%C3%A8le_d%27%C3%A9valuation_des_actifs_financiers'
  },
  spread: {
    titre: 'ROIC − WACC (Création de valeur)',
    categorie: 'Rentabilité',
    definition: 'Écart en points de pourcentage entre la rentabilité du capital investi (ROIC) et son coût moyen pondéré (WACC).',
    lecture: '> +3 pts = l\'entreprise crée activement de la valeur à chaque euro réinvesti ; ≈ 0 = neutre ; < 0 = destruction de valeur économique.',
    wiki: 'https://fr.wikipedia.org/wiki/Valeur_%C3%A9conomique_ajout%C3%A9e'
  },
  marge_op: {
    titre: 'Marge opérationnelle (EBIT)',
    categorie: 'Rentabilité',
    definition: 'Part du chiffre d\'affaires conservée en résultat d\'exploitation avant charges financières et impôts.',
    lecture: '> 15–20 % = fort pouvoir de fixation des prix ; à comparer impérativement aux concurrents du même secteur.',
    wiki: 'https://fr.wikipedia.org/wiki/Marge_op%C3%A9rationnelle'
  },
  roe: {
    titre: 'ROE (Rentabilité des fonds propres)',
    categorie: 'Rentabilité',
    definition: 'Résultat net divisé par les capitaux propres comptables des actionnaires.',
    lecture: '> 15 % = très bonne rémunération des capitaux propres. Vérifier toutefois qu\'un ROE élevé n\'est pas artificiellement gonflé par une dette excessive.',
    wiki: 'https://fr.wikipedia.org/wiki/Rentabilit%C3%A9_des_capitaux_propres'
  },
  roa: {
    titre: 'ROA (Rentabilité des actifs)',
    categorie: 'Rentabilité',
    definition: 'Résultat net divisé par le total des actifs du bilan, indépendamment de la structure de financement.',
    lecture: '> 7 % pour une entreprise non financière indique une bonne efficacité opérationnelle des actifs.',
    wiki: 'https://fr.wikipedia.org/wiki/Rentabilit%C3%A9_des_actifs'
  },
  altman: {
    titre: 'Score Z d\'Altman (Risque de faillite)',
    categorie: 'Solidité',
    definition: 'Score composite combinant fonds de roulement, réserves, rentabilité opérationnelle, capitalisation/dette et rotation des actifs pour détecter le risque de défaillance financière.',
    lecture: '> 2,99 = zone saine ; 1,81 à 2,99 = zone grise (vigilance) ; < 1,81 = risque de détresse financière (non pertinent pour les banques/assurances).',
    wiki: 'https://fr.wikipedia.org/wiki/Score_Z_d%27Altman'
  },
  piotroski: {
    titre: 'Score F de Piotroski (sur 9)',
    categorie: 'Solidité',
    definition: 'Grille de 9 critères binaires évaluant l\'amélioration annuelle de la profitabilité, du désendettement/liquidité et de l\'efficacité opérationnelle.',
    lecture: '7 à 9 = fondamentaux en nette amélioration ; 4 à 6 = situation stable ; 0 à 3 = dégradation financière marquée.',
    wiki: 'https://en.wikipedia.org/wiki/Piotroski_F-score'
  },
  nd_ebitda: {
    titre: 'Dette nette / EBITDA',
    categorie: 'Solidité',
    definition: 'Nombre d\'années d\'excédent brut d\'exploitation nécessaires pour rembourser l\'endettement financier net (dette totale moins trésorerie).',
    lecture: '< 0x = trésorerie nette positive ; 0 à 2,5x = endettement maîtrisé ; > 3,5x = levier élevé augmentant la sensibilité aux taux.',
    wiki: 'https://fr.wikipedia.org/wiki/Endettement_net'
  },
  de: {
    titre: 'Dette / Fonds propres',
    categorie: 'Solidité',
    definition: 'Ratio comparant la dette financière totale aux capitaux propres comptables de l\'entreprise.',
    lecture: '< 60 % = bilan conservateur ; > 150 % = fort recours à l\'effet de levier financier.',
    wiki: 'https://fr.wikipedia.org/wiki/Ratio_d%27endettement'
  },
  cagr_ca: {
    titre: 'Croissance CA (3 ans)',
    categorie: 'Solidité',
    definition: 'Taux de croissance annuel composé (TCAC) du chiffre d\'affaires sur les trois derniers exercices disponibles.',
    lecture: '> 8–10 % = expansion soutenue des ventes ; < 0 % = contraction de l\'activité nécessitant une analyse des causes.',
    wiki: 'https://fr.wikipedia.org/wiki/Taux_de_croissance_annuel_compos%C3%A9'
  },
  cagr_fcf: {
    titre: 'Croissance FCF (3 ans)',
    categorie: 'Solidité',
    definition: 'Taux de croissance annuel composé du flux de trésorerie libre sur les trois derniers exercices.',
    lecture: 'Une croissance du FCF supérieure ou égale à celle du chiffre d\'affaires confirme une amélioration réelle de la génération de cash.',
    wiki: 'https://fr.wikipedia.org/wiki/Taux_de_croissance_annuel_compos%C3%A9'
  },
  vol: {
    titre: 'Volatilité annualisée (1 an)',
    categorie: 'Risque & Tendance',
    definition: 'Amplitude statistique (écart-type annualisé) des variations quotidiennes du cours sur les 12 derniers mois.',
    lecture: '< 20 % = titre relativement stable ; 20 à 35 % = volatilité modérée ; > 40 % = fortes oscillations quotidiennes.',
    wiki: 'https://fr.wikipedia.org/wiki/Volatilit%C3%A9_(finance)'
  },
  mdd: {
    titre: 'Baisse maximale (Max Drawdown 1 an)',
    categorie: 'Risque & Tendance',
    definition: 'Pire recul enregistré entre un sommet et un creux ultérieur sur les 12 derniers mois.',
    lecture: 'Mesure la perte temporaire subie au pire moment sur un an : permet d\'évaluer la tolérance au risque requise.',
    wiki: 'https://fr.wikipedia.org/wiki/Perte_maximale'
  },
  sharpe: {
    titre: 'Ratio de Sharpe',
    categorie: 'Risque & Tendance',
    definition: 'Rendement excédentaire obtenu au-dessus du taux sans risque rapporté à la volatilité totale du titre sur 1 an.',
    lecture: '> 1,0 = bon couple rendement/risque ; > 2,0 = excellent ; < 0 = performance inférieure au placement sans risque.',
    wiki: 'https://fr.wikipedia.org/wiki/Ratio_de_Sharpe'
  },
  sortino: {
    titre: 'Ratio de Sortino',
    categorie: 'Risque & Tendance',
    definition: 'Variante du ratio de Sharpe qui ne pénalise que la volatilité baissière (écart-type des rendements négatifs).',
    lecture: '> 1,5 = rendement attractif au regard du risque de baisse réel subi par l\'investisseur.',
    wiki: 'https://fr.wikipedia.org/wiki/Ratio_de_Sortino'
  },
  beta: {
    titre: 'Bêta',
    categorie: 'Risque & Tendance',
    definition: 'Sensibilité historique des variations du titre par rapport aux mouvements de son indice de référence local.',
    lecture: '≈ 1,0 = suit le marché ; < 0,8 = comportement défensif ; > 1,3 = titre offensif amplifiant les hausses et les baisses.',
    wiki: 'https://fr.wikipedia.org/wiki/B%C3%AAta_(finance)'
  },
  mom_12_1: {
    titre: 'Momentum 12-1',
    categorie: 'Risque & Tendance',
    definition: 'Performance boursière cumulée sur les 12 derniers mois en excluant le dernier mois (afin d\'éviter les effets de retournement à très court terme).',
    lecture: '> +10 % = dynamique haussière établie ; < -10 % = tendance baissière persistante.',
    wiki: 'https://fr.wikipedia.org/wiki/Momentum_(finance)'
  },
  dist_ma200: {
    titre: 'Écart à la MM200',
    categorie: 'Risque & Tendance',
    definition: 'Pourcentage d\'écart entre le cours actuel et la moyenne mobile des 200 dernières séances.',
    lecture: '> 0 % = tendance de fond haussière ; > +25 % = possible surachat technique ; < 0 % = cours sous sa tendance longue.',
    wiki: 'https://fr.wikipedia.org/wiki/Moyenne_mobile'
  },
  dist_52w: {
    titre: 'Écart au plus haut 52 semaines',
    categorie: 'Risque & Tendance',
    definition: 'Distance en pourcentage entre le cours actuel et son plus haut niveau atteint au cours des 12 derniers mois.',
    lecture: 'Proche de 0 % = titre au sommet annuel ; -20 % à -40 % = consolidation marquée ou entrée en marché baissier.',
    wiki: null
  },
  rsi: {
    titre: 'RSI (14 jours)',
    categorie: 'Risque & Tendance',
    definition: 'Oscillateur technique (0 à 100) comparant l\'ampleur des séances haussières et baissières sur les 14 derniers jours.',
    lecture: '> 70 = zone de surachat à court terme ; 30 à 70 = zone neutre ; < 30 = zone de survente potentielle.',
    wiki: 'https://fr.wikipedia.org/wiki/Relative_Strength_Index'
  },
  pos_cours_5a: {
    titre: 'Canal de cours (5 ans)',
    categorie: 'Historique 5 ans',
    definition: 'Position relative du cours actuel entre le plus bas (0 %) et le plus haut (100 %) enregistrés sur les 5 dernières années.',
    lecture: 'Proche de 0 % = titre au plancher quinquennal ; proche de 100 % = titre sur ses sommets de 5 ans.',
    wiki: 'https://fr.wikipedia.org/wiki/Analyse_technique'
  },
  hist_per_5a: {
    titre: 'PER vs médiane 5 ans',
    categorie: 'Historique 5 ans',
    definition: 'Compare le PER actuel à la valeur médiane du PER de la même entreprise sur les 5 dernières années.',
    lecture: 'Un écart négatif (ex. −25 %) signifie que le marché paie les bénéfices moins cher que la norme historique de cette société.',
    wiki: 'https://fr.wikipedia.org/wiki/Ratio_cours/b%C3%A9n%C3%A9fice'
  },
  hist_pb_5a: {
    titre: 'P/B (Cours / Actif net) vs médiane 5 ans',
    categorie: 'Historique 5 ans',
    definition: 'Rapport entre la capitalisation boursière et les fonds propres comptables (Price-to-Book), comparé à sa propre médiane sur 5 ans.',
    lecture: 'Particulièrement pertinent pour les banques, assurances et valeurs patrimoniales : un P/B inférieur à sa médiane historique signale une décote relative.',
    wiki: 'https://fr.wikipedia.org/wiki/Price_to_book_ratio'
  },
  hist_ps_5a: {
    titre: 'P/S (Cours / Chiffre d\'affaires) vs médiane 5 ans',
    categorie: 'Historique 5 ans',
    definition: 'Rapport entre la capitalisation boursière et le chiffre d\'affaires annuel (Price-to-Sales), comparé à sa médiane sur 5 ans.',
    lecture: 'Utile pour évaluer les sociétés cycliques ou en croissance dont les bénéfices nets sont temporairement volatils.',
    wiki: 'https://en.wikipedia.org/wiki/Price%E2%80%93sales_ratio'
  },
  hist_div_5a: {
    titre: 'Dividende vs médiane 5 ans',
    categorie: 'Historique 5 ans',
    definition: 'Compare le rendement du dividende actuel au rendement médian offert par l\'action au cours des 5 dernières années.',
    lecture: 'Un rendement supérieur à sa médiane quinquennale (+0,5 pt ou plus) indique souvent un point d\'entrée attractif si le taux de distribution reste sain.',
    wiki: 'https://fr.wikipedia.org/wiki/Rendement_d%27une_action'
  },
  calendrier_suivis: {
    titre: 'Calendrier des suivis',
    categorie: 'Agenda',
    definition: 'Agrège automatiquement les prochaines publications de résultats et dates de détachement de dividende des actions enregistrées dans vos listes de suivi (★).',
    lecture: 'Le badge J-x indique le nombre de jours restants. La mention (est.) signale une date projetée à partir de la fréquence historique des versements lorsque la date officielle n\'est pas encore publiée.',
    wiki: null
  },
  prochains_resultats: {
    titre: 'Publication des résultats',
    categorie: 'Agenda',
    definition: 'Date prévue de publication des comptes trimestriels, semestriels ou annuels et des perspectives de la direction.',
    lecture: 'Échéance clé génératrice de volatilité : le cours réagit surtout aux révisions d\'objectifs annuels et à l\'écart par rapport aux attentes du marché.',
    wiki: 'https://fr.wikipedia.org/wiki/Communication_financi%C3%A8re'
  },
  prochain_dividende: {
    titre: 'Date de détachement (Ex-dividende)',
    categorie: 'Agenda',
    definition: 'Premier jour de cotation où l\'achat de l\'action ne donne plus droit au prochain dividende.',
    lecture: 'Il faut détenir le titre à la clôture de la veille du détachement pour toucher le dividende. À l\'ouverture le jour J, le cours s\'ajuste mécaniquement à la baisse d\'un montant proche du dividende.',
    wiki: 'https://fr.wikipedia.org/wiki/Date_de_d%C3%A9tachement'
  }
};
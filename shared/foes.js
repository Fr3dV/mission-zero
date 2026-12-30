// Adversaires des missions du Bureau des Bruits perdus (lot C) : rôles, vagues, équité, répliques. Module pur, sans DOM ni three.
//
// Univers : la bande du Maestro et de la Diva vole les bruits de la ville et les enferme dans des bocaux lumineux portés
// sur le dos. Personne n'est blessé : un adversaire battu s'assied, s'endort et rend son bruit.
//
// Précisions apportées au contrat (critique.md, A6 et B11 ; décision « première mission au niveau 1 ») :
//  - Grand Métronome : `beats` temps d'attaque (3 s), PUIS `open` secondes d'ouverture, face au joueur, incliné, sans tourner.
//    `tempo` = durée d'un temps selon l'étape du combat (il accélère à chaque appel de renforts).
//    `cap` = aplomb qu'il peut perdre par ouverture ; au-delà, il claque son volet et l'attaque suivante commence plus tôt.
//  - Métronome : `vent` = durée pendant laquelle son volet de façade s'ouvre après chaque tir (point faible visible de face).
//  - scene.ease : premier combat du jeu. Un seul attaquant à la fois, annonces plus longues, tirs plus espacés.
//  - scene.tough : aplomb des voleurs multiplié ; peu nombreux, ils tiennent le temps d'apprendre à viser. Touché, chacun
//    disparaît dans un nuage et ressort d'une caisse en criant : deux fois une Sourdine, une fois une Pantoufle (foes.js, vanish) : le premier combat dure 25 à 30 s.
//  - scene.from[i] : entrée de la vague i. 'crate' : il jaillit d'une caisse ; 'back' : il surgit en criant dans le dos du joueur.
//  - scene.cast 'diva' : le patron porte la perruque, le boa et le rouge à lèvres de la Diva, dit ses répliques et suit SA partition.
//  - `at` compte les adversaires debout ET ceux qui attendent leur tour, pas les vagues suivantes.
//  - Aucune touche ne dépasse 22 points d'aplomb sur 100 : il en faut au moins 5 d'affilée pour être sonné.
export const ROLES = {
  sourdine: { name: 'Sourdine', aplomb: 54, speed: 3.4, shot: { speed: 17, dmg: 14, every: [1.5, 2.4], warn: 0.65 }, range: [6, 14] },
  pantoufle: { name: 'Pantoufle', aplomb: 40, speed: 5.2, bump: { dmg: 18, reach: 1.1, warn: 0.6, cool: 2.2 } },
  cornet: { name: 'Cornet', aplomb: 18, speed: 6, fly: [2.6, 4.2], shot: { speed: 14, dmg: 8, every: [2.6, 3.4], warn: 0.75 }, range: [7, 16] },
  metronome: { name: 'Métronome', aplomb: 220, speed: 1.8, front: 0.25, shot: { speed: 13, dmg: 18, every: [2.4, 3], warn: 0.8 }, vent: 1.7, range: [6, 18] },
  grand: { name: 'Grand Métronome', aplomb: 1500, speed: 1.5, scale: 2.8, front: 0.15, wave: { speed: 7, max: 24, h: 0.45, dmg: 22, beats: 4, beat: 0.75, tempo: [1, 0.92, 0.84] }, open: 2.6, cap: 175, stages: [0.66, 0.33] },
};
export const LIVE = { low: 4, medium: 6, high: 8 }; // simultanés ; le reste attend son tour, le total ne change pas
export const FAIR = { shooters: 2, offscreenGrace: 1.2, firstMiss: true, lastStand: 0.4, stuck: 3, minWarn: 0.55 };

// w = vagues ; at : 'start' ou nombre d'adversaires restants qui déclenche la vague ; cp = point de passage [x, z]
export const SCENES = {
  bbp_la: {
    0: { cp: [197, 22], covers: 6, ease: true, from: ['', 'crate', 'back'], tough: 1.5, w: [{ at: 'start', sourdine: 2 }, { at: 0, sourdine: 1 }, { at: 0, pantoufle: 1 }] },
    2: { cp: [260, 112], covers: 8, from: ['', 'crate'], w: [{ at: 'start', sourdine: 2, pantoufle: 1 }, { at: 1, sourdine: 2, pantoufle: 1, cornet: 2 }, { at: 1, metronome: 1 }] },
  },
  bbp_tour: {
    0: { cp: [-1902, 706], covers: 7, w: [{ at: 'start', sourdine: 3, pantoufle: 2 }, { at: 1, sourdine: 2, cornet: 3 }] },
    2: { cp: [-1948, 766], covers: 10, w: [{ at: 'start', sourdine: 3, pantoufle: 2 }, { at: 0, grand: 1 }], help: { pantoufle: 2, cornet: 2 } },
  },
  tls_bbp_voix: {
    0: { cp: [-58, -17], covers: 6, ease: true, from: ['', 'crate', 'back'], tough: 1.5, w: [{ at: 'start', sourdine: 2 }, { at: 0, sourdine: 1 }, { at: 0, pantoufle: 1 }] },
    2: { cp: [84, -24], covers: 6, from: ['', 'crate'], w: [{ at: 'start', sourdine: 2, pantoufle: 1 }, { at: 1, sourdine: 1, pantoufle: 2 }, { at: 1, metronome: 1, cornet: 2 }] },
  },
  tls_bbp_diva: {
    0: { cp: [-528, 138], covers: 7, w: [{ at: 'start', sourdine: 3, pantoufle: 2, cornet: 1 }, { at: 1, metronome: 1, sourdine: 2 }] },
    2: { cp: [-670, 155], covers: 9, cast: 'diva', w: [{ at: 'start', sourdine: 3, cornet: 2 }, { at: 0, grand: 1 }], help: { pantoufle: 2, cornet: 2 } },
  },
};

// Répliques affichées en bulle : 32 caractères au plus, sans nom réel ni gros mot.
export const LINES = {
  warn: ['Chuuut !', 'Bouchon en vue !', 'Un peu de silence !', 'Ouvrez grand les oreilles !', 'Coucou, bonne nuit !'],
  down: ['Cinq minutes… juste cinq…', 'Oh, un mouton. Deux mou…', 'Qui a éteint la lumière ?', 'Bonne nuit, chef…', 'Maman, encore une histoire…'],
  net: ['Je suis pas un poisson !', 'Hé, ça chatouille !', 'Qui a lancé le hamac ?', 'J’ai un pied coincé !', 'Remettez-moi à l’eau !'],
  blind: ['C’est rose. Tout est rose.', 'Mon beau masque !', 'Qui a repeint la ville ?', 'Je vois la vie en flou !', 'Pas dans les yeux !'],
  giveup: ['Je rends tout, promis !', 'Pouce ! Pouce !', 'J’aime la musique, en vrai !', 'Prenez le bocal, pas moi !', 'C’était l’idée du chef !'],
  last: ['Les gars ? Vous dormez ?', 'Bon. Je suis tout seul.', 'On fait match nul ?', 'Quelqu’un ? Allô ?', 'Je crois qu’on a perdu…'],
  taunt: ['Raté !', 'Même pas mal !', 'Plus fort, j’entends rien !', 'Pantoufles de course !', 'On chuchote, ici !'],
  crate: ['Surprise !', 'Coucou, c’est moi !', 'On n’est plus chez soi !', 'J’ai compté jusqu’à cent !', 'Fermez la caisse, j’ai froid !'],
  back: ['PAR ICI, COUCOU !', 'DERRIÈRE VOUS !', 'BATAILLE DE POLOCHONS !', 'À L’ABORDAGE… EN CHAUSSONS !', 'BOUH !'],
  // le patron, moment par moment : entrée, tempo, volet ouvert, renforts, dernier tiers, dodo
  bossIn: ['Silence dans la salle !', 'Le concert va commencer…', 'J’ai avalé votre ville !', 'Qui ose jouer faux ici ?', 'Applaudissez… sans bruit !'],
  bossBeat: ['EN MESURE !', 'ET UN, ET DEUX !', 'PLUS VITE LE TEMPO !', 'Suivez la baguette !', 'On saute, on saute !'],
  bossOpen: ['Ma pause… une minute…', 'Pfff… pfff… un verre d’eau…', 'Je ne regarde pas mon volet !', 'Un courant d’air ? Où ça ?', 'Pas la batterie ! Pas la…'],
  bossCall: ['À MOI, LES CHAUSSONS !', 'LES CHŒURS, EN PISTE !', 'Au secours, l’orchestre !', 'Debout, là-dedans !', 'Et maintenant, le grand jeu !'],
  bossLast: ['Dernier mouvement… allegro !', 'Mes ressorts ! Mes ressorts !', 'Je vais dérailler…', 'Tic… tic… où est le tac ?', 'Je tiens ! Je tiens encore !'],
  bossDown: ['Un… deux… trois… dodo.', 'Remontez-moi… demain…', 'Tac… tic… zzz…', 'Berceuse en do… dodo…', 'La salle est… si… calme…'],
  // la même partition, chantée par le robot de la Diva (Toulouse)
  divaIn: ['Boudu, mon entrée !', 'Boudiou, quel public !', 'Un projecteur, vite !', 'Je chante, vous tremblez !', 'Té, voilà mes admirateurs !'],
  divaBeat: ['LA-LA-LAAA !', 'Mon contre-ut, peuchère !', 'On danse, mes mignons !', 'Vocalise numéro deux !', 'Plus haut, plus fort, té !'],
  divaOpen: ['Ma voix… une tisane, vite !', 'Fermez la porte, mes cordes !', 'Un entracte, boudu…', 'Ne regardez pas, je respire !', 'J’ai avalé un moustique…'],
  divaCall: ['MES CHORISTES, À MOI !', 'Boudu, on m’abîme le boa !', 'Et mes fleurs ? Et mes gars ?', 'Le chœur, on se réveille !', 'Appelez mon habilleuse !'],
  divaLast: ['Ma perruque ! Elle glisse !', 'Je finirai la note, té !', 'Encore un rappel… un petit…', 'Mon rouge à lèvres coule !', 'Vous me ferez pleurer, té !'],
  divaDown: ['Rideau… zzz…', 'Pas de rappel… dodo…', 'Boudu… que j’ai… sommeil…', 'Réveillez-moi… au printemps', 'La Diva… se repose…'],
};

// Le chef de la bande appelle à la fin de chaque mission, vexé comme un pou (radio, une dizaine de secondes).
export const VILLAIN = {
  bbp_la: { who: 'Le Maestro', lines: ['Mon la ! Vous m’avez volé le la que j’avais volé !', 'Profitez-en. Bientôt, je prendrai la tour Eiffel !'] },
  bbp_tour: { who: 'Le Maestro', lines: ['Mon Grand Métronome… en pantoufles ! Quelle honte !', 'Je reviendrai. Sur la pointe des pieds. Chut !'] },
  tls_bbp_voix: { who: 'La Diva', lines: ['Boudu ! Ces voix, elles étaient bien mieux chez moi !', 'Venez donc dans ma loge, mes mignons. On rira moins !'] },
  tls_bbp_diva: { who: 'La Diva', lines: ['Mon beau robot ! Et mon boa ! Vous êtes des monstres !', 'Je pars en tournée… me venger. Gardez mes fleurs !'] },
};

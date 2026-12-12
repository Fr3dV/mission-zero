// Répliques des passants (contrat v7, chantier V5) — propriété du lot « shared-contenu ».
// Chargé par le navigateur (lot traffic, voices.js) : JS pur, aucun import.
// Règles d'écriture (vérifiées par shared/lines.test.js) : LINE_MAX caractères au plus AVANT substitution ;
// au plus une variable par réplique, {voiture} (nom d'affichage du catalogue) ou {pseudo} ; registre familier
// propre, sans juron ni moquerie ; les « worried » sont bienveillantes, jamais ironiques ; aucune réplique en
// double ; typographie française (l'espace avant « ! » et « ? » est rendue insécable ci-dessous).
export const LINE_MAX = 28;

const fr = (list) => list.map((s) => s.replace(/ ([!?])/g, ' $1'));

export const LINES = {
  // un passant vient d'esquiver la voiture du joueur (fâché)
  dodge: fr([
    'Hé ! Y a des gens ici !',
    'Chauffard !',
    "Le trottoir, c'est à nous !",
    'Mes orteils vous saluent !',
    'Ça roule pas, ici !',
    'Ma baguette a eu peur !',
    'Et le permis, il est où ?',
  ]),
  // frôlement d'une voiture (surpris)
  near: fr([
    "Ouh là, c'était juste !",
    'À un cheveu !',
    'Ça passe... ça passe !',
    "J'ai senti le vent !",
    'Pas un millimètre de trop !',
    "J'ose pas regarder !",
  ]),
  // longue dérive (ravi)
  drift: fr([
    'Oh la belle glissade !',
    "Ça, c'est du travers !",
    'Les pneus chantent !',
    'Encore ! Encore !',
    'Il danse, ce bolide !',
    'Ça sent le pneu chaud !',
  ]),
  // gros combo encaissé : applaudissements (ravi)
  bank: fr([
    "Bravo l'artiste !",
    'Quel spectacle !',
    'Chapeau bas !',
    'On en redemande !',
    'Dix sur dix !',
    "Ça, c'est du pilotage !",
  ]),
  // saut de voiture (surpris)
  air: fr([
    'Ça vole, une voiture ?',
    'Elle a décollé !',
    "Attention à l'atterrissage !",
    'Y a un tremplin ici ?',
    'Regardez, elle plane !',
    'Sans les ailes, bravo !',
  ]),
  // mobilier fauché (fâché)
  prop: fr([
    "Hé ! C'est pas un bowling !",
    'Qui va ranger tout ça ?',
    'Et voilà, tout par terre !',
    'Doucement avec le décor !',
    'La ville vous dit merci...',
    'Ça se répare pas tout seul !',
  ]),
  // table de terrasse fauchée (fâché)
  prop_terrasse: fr([
    'Mon café ! Il était chaud !',
    'Ma table ! Mon croissant !',
    "L'addition est pour vous !",
    'Garçon ! Une autre table !',
    "J'avais pas fini mon sirop !",
    'La terrasse est fermée, là !',
  ]),
  // lampadaire ou feu fauché (fâché)
  prop_lamp: fr([
    'Il éclairait bien, lui !',
    'Et la lumière, alors ?',
    "Ce poteau n'a rien fait !",
    'Il était rouge, ce feu !',
    'Qui a éteint la rue ?',
    "Super, on n'y voit plus !",
  ]),
  // voiture empruntée (fâché)
  jack: fr([
    'Hé ! Ma {voiture} !',
    'Rendez-moi ma {voiture} !',
    'Ma {voiture} ! Reviens !',
    'Pas ma {voiture}, enfin !',
    "Elle s'appelle Reviens !",
    'Vous me la ramenez, hein ?',
    'Faites au moins le plein !',
  ]),
  // poursuite en cours (surpris)
  wanted: fr([
    'Les képis sont de sortie !',
    "Ça chauffe pour quelqu'un !",
    'Oh, une course-poursuite !',
    "Du gyrophare dans l'air !",
    'Ils sont après vous, non ?',
    'Filez, ils arrivent !',
  ]),
  // képis semés (ravi)
  escape: fr([
    'Semés ! Bien joué !',
    'Les képis cherchent encore !',
    'Ni vu ni connu !',
    'Disparu comme par magie !',
    "On n'a rien vu, promis !",
    'Joli tour de passe-passe !',
  ]),
  // contrôle (amusé)
  bust: fr([
    'Tiens, contrôle surprise !',
    'Les papiers du véhicule !',
    'Ça devait bien arriver !',
    "Souriez, c'est le PV !",
    'Fin de la récré !',
    'On vous avait prévenu !',
  ]),
  // klaxon tout près (fâché)
  horn: fr([
    'Ça va, on a entendu !',
    'Mes oreilles !',
    'Pas la peine de klaxonner !',
    'Il est joli, votre klaxon...',
    'Chut ! Le bébé dort !',
    "On n'est pas sourds !",
  ]),
  // passage au pas en voiture chère (ravi)
  luxury: fr([
    'La vache, une {voiture} !',
    'Oh ! Une {voiture} !',
    'Jolie, la {voiture} !',
    'Une {voiture} ! En vrai !',
    'Je peux faire une photo ?',
    "Un jour, j'aurai la même !",
    'Ça brille, dites donc !',
  ]),
  // voiture très cabossée (surpris)
  wreck: fr([
    'Elle a vécu, votre voiture !',
    'Ça roule encore, ça ?',
    "Le garage, c'est par là !",
    'Il manque pas un morceau ?',
    'Aïe, la carrosserie !',
    'Elle fume, votre auto !',
  ]),
  // joueur à pied, immobile, tout près, de jour (aimable)
  hello_day: fr([
    'Bonjour !',
    'Belle journée, hein ?',
    'Salut ! Ça roule ?',
    'Vous cherchez votre chemin ?',
    "Il fait bon, aujourd'hui !",
    'Bonne balade !',
  ]),
  // la même chose, de nuit (aimable)
  hello_night: fr([
    'Bonsoir !',
    'Belle nuit pour flâner !',
    'Vous avez vu les lumières ?',
    'La ville est belle, la nuit.',
    'Encore debout, vous aussi ?',
    'Bonne soirée !',
  ]),
  // joueur portant au moins une étoile de Légende (surpris)
  legend: fr([
    "Mais c'est {pseudo} !",
    '{pseudo} ! En personne !',
    "Regardez, c'est {pseudo} !",
    'Un autographe, {pseudo} ?',
    'La Légende est en ville !',
    "{pseudo} ! J'y crois pas !",
  ]),
  // la pluie commence (surpris)
  rain: fr([
    'Ah, voilà la pluie !',
    'Et mon parapluie, alors ?',
    'Ça mouille, ce truc !',
    'Zut, mon brushing !',
    'Tous aux abris !',
    'Il pleut ! Vite, un porche !',
  ]),
  // le joueur plane au-dessus d'eux (surpris)
  glide: fr([
    "Y a quelqu'un qui vole !",
    'Oh ! Là-haut, regardez !',
    'Il vole pour de vrai !',
    'Attention aux pigeons !',
    'Je veux la même aile !',
    'Bon vol, là-haut !',
    'Il descend par les airs !',
  ]),
  // envol de pigeons (surpris)
  birds: fr([
    'Oh, les pigeons !',
    "Ils s'envolent tous !",
    'Ils étaient bien, là !',
    'Ça fait du vent, ces ailes !',
    'Quel envol !',
    'Gare aux plumes !',
  ]),
  // un piéton vient d'être renversé à côté : SEULES répliques permises alors (inquiet, bienveillant)
  worried: fr([
    'Ça va, monsieur ?',
    'Rien de cassé ?',
    'Vous pouvez vous relever ?',
    'Doucement, prenez mon bras.',
    'Tout va bien ? Respirez.',
    'Ne bougez pas, on vous aide.',
    'Ça va aller, madame ?',
    'Asseyez-vous un instant.',
  ]),
  // retour dans une rue où le joueur vient de semer le désordre (fâché)
  pagaille: fr([
    'Ah non, pas encore vous !',
    'Revoilà la tornade !',
    'On vient juste de ranger !',
    "La rue s'en souvient !",
    'Venu finir le travail ?',
    'Rangez tout, il revient !',
    'Doucement, cette fois !',
  ]),
};

export const LINE_KEYS = Object.keys(LINES);

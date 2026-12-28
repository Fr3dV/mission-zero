// Dialogues parlés de la rue — les textes que les passants DISENT à voix haute (voix françaises de l'appareil).
// Chargé par le navigateur et par les tests : JS pur, aucun import, aucun effet de bord, aucun hasard caché.
//
// VOICES : 12 personnages vocaux { id, gender 'f'|'m', age, group, trait, pitch, rate } — pitch et rate sont les
//          valeurs conseillées de SpeechSynthesisUtterance (1 = normal).
// CLIPS  : une phrase dite d'un trait { id, voice, text, mood, scene, city?, when? }.
// TALKS  : { id, scene, city?, when?, gag?, after?, staff?, cast: { a: voix, … }, turns: [{ role, clip, wait? }] }.
//   scene  trottoir, terrasse, arret, marche ; telephone (un seul côté : `wait` = silence pendant que l'autre parle) ;
//          ou une réaction : passe, court, plane, pompiers, ecoute, bouscule, pluie, nuit ; cri = appel de marchand.
//   when   conditions TOUTES requises parmi 'jour', 'nuit', 'pluie', 'sec' ; absent = à toute heure, par tout temps.
//   also   autre scène où la conversation convient telle quelle (un sketch d'arrêt qui se comprend sur n'importe quel trottoir).
//   gag    gag à épisodes (pigeon Gérard, canapé de Lucien…) ; after = conversation à avoir entendue avant celle-ci.
//   staff  rôle tenu par le serveur ou le marchand.
//   wait   secondes de silence AVANT la phrase (sinon TURN_GAP).
//
// Règles d'écriture (vérifiées par voices-script.test.js) : phrases courtes et parlées, TEXT_MAX caractères et TURN_MAX
// secondes au plus ; nombres et sigles en toutes lettres ; pas de mot que les voix de synthèse lisent mal ; contenu
// familial, sans juron, moquerie, politique, religion ni marque ; humeurs limitées aux quatre que connaissent déjà
// les bulles et le babil.
// Notation des blocs : rôle, humeur (+ content, ! fâché, ? surpris, ~ inquiet), silence facultatif, texte.

export const TEXT_MAX = 56;
export const TURN_MAX = 4;
export const TURN_GAP = 0.25;
const PHONE_GAP = 1.5;

export const VOICES = [
  { id: 'lea', gender: 'f', age: 23, group: 'jeune', trait: 'étudiante vive et rêveuse', pitch: 1.2, rate: 1.08 },
  { id: 'sami', gender: 'm', age: 22, group: 'jeune', trait: 'livreur décontracté, jamais pressé', pitch: 1.1, rate: 1.06 },
  { id: 'claire', gender: 'f', age: 39, group: 'adulte', trait: 'organisée, sauf pour son parapluie', pitch: 1.06, rate: 1.06 },
  { id: 'marc', gender: 'm', age: 42, group: 'adulte', trait: 'papa plein de bonne volonté, pâtissier redoutable', pitch: 0.96, rate: 1 },
  { id: 'nadia', gender: 'f', age: 47, group: 'adulte', trait: 'marchande et serveuse, chaleureuse, du répondant', pitch: 0.96, rate: 1.02 },
  { id: 'bruno', gender: 'm', age: 51, group: 'adulte', trait: 'marchand et serveur, grosse voix, grand cœur', pitch: 0.8, rate: 1.03 },
  { id: 'colette', gender: 'f', age: 58, group: 'adulte', trait: 'touriste enchantée de tout', pitch: 1.12, rate: 0.98 },
  { id: 'firmin', gender: 'm', age: 60, group: 'adulte', trait: 'touriste perdu et sûr de lui', pitch: 0.9, rate: 0.96 },
  { id: 'odette', gender: 'f', age: 76, group: 'aine', trait: 'malicieuse, débute en patins à roulettes', pitch: 1.02, rate: 0.92 },
  { id: 'gaston', gender: 'm', age: 74, group: 'aine', trait: 'grognon tendre, mari d\'Odette', pitch: 0.72, rate: 0.92 },
  { id: 'zoe', gender: 'f', age: 11, group: 'enfant', trait: 'logique implacable', pitch: 1.5, rate: 1.04 },
  { id: 'tom', gender: 'm', age: 10, group: 'enfant', trait: 'négociateur, toujours des miettes sur le nez', pitch: 1.4, rate: 1.04 },
];
export const VOICE_BY_ID = Object.fromEntries(VOICES.map((v) => [v.id, v]));

const MOOD_OF = { '+': 'happy', '!': 'angry', '?': 'surprised', '~': 'worried' };
const nb = (s) => s.replace(/ ([!?:;])/g, '\u00a0$1');   // espace insécable devant la ponctuation double

export const CLIPS = [];
export const TALKS = [];

function talk(id, scene, opt, block) {
  const { a, b, c, ...rest } = opt, cast = { a };
  if (b) cast.b = b;
  if (c) cast.c = c;
  const turns = block.trim().split('\n').map((raw, i) => {
    const m = /^([abc])([+!?~])(\d+(?:\.\d+)?)? (.+)$/.exec(raw.trim());
    if (!m || !cast[m[1]]) throw new Error(`voices-script : ligne illisible dans ${id} : ${raw}`);
    const clip = { id: `${id}-${i + 1}`, voice: cast[m[1]], text: nb(m[4]), mood: MOOD_OF[m[2]], scene };
    if (rest.city) clip.city = rest.city;
    if (rest.when) clip.when = rest.when;
    CLIPS.push(clip);
    const turn = { role: m[1], clip: clip.id };
    if (m[3]) turn.wait = +m[3]; else if (scene === 'telephone' && i) turn.wait = PHONE_GAP;
    return turn;
  });
  TALKS.push({ id, scene, ...rest, cast, turns });
}

// Répliques isolées : « voix, humeur, @condition ou @ville facultatifs, texte ». Identifiant : scène-voix(-n).
const CITY_TAGS = ['paris', 'toulouse'];
function solos(scene, block) {
  const n = {};
  for (const raw of block.trim().split('\n')) {
    const m = /^([a-z]+)([+!?~]) ((?:@[a-z]+ )*)(.+)$/.exec(raw.trim());
    if (!m || !VOICE_BY_ID[m[1]]) throw new Error(`voices-script : ligne illisible dans ${scene} : ${raw}`);
    const k = n[m[1]] = (n[m[1]] || 0) + 1;
    const clip = { id: `${scene}-${m[1]}${k > 1 ? `-${k}` : ''}`, voice: m[1], text: nb(m[4]), mood: MOOD_OF[m[2]], scene };
    const tags = m[3].split(' ').filter(Boolean).map((t) => t.slice(1));
    const city = tags.find((t) => CITY_TAGS.includes(t)), when = tags.filter((t) => t !== city);
    if (city) clip.city = city;
    if (when.length) clip.when = when;
    CLIPS.push(clip);
  }
}

// ================================================================ trottoir, partout

// ---- Gérard, le pigeon
talk('gerard-perdu', 'trottoir', { gag: 'gerard', a: 'odette', b: 'marc' }, `
a~ Vous n'auriez pas vu Gérard ?
b~ C'est votre mari ?
a+ Non. C'est mon pigeon.
b? Et il ressemble à quoi ?
a+ À un pigeon. Mais élégant.`);
talk('gerard-chapeau', 'trottoir', { gag: 'gerard', a: 'tom', b: 'claire' }, `
a? Maman, le pigeon porte un chapeau !
b+ Mais non, mon chéri.
a+ Il te regarde.
b? Ah. Il a vraiment un chapeau.
a+ Tu vois ? Dis-lui bonjour !`);
talk('gerard-croissant', 'trottoir', { gag: 'gerard', a: 'gaston', b: 'sami' }, `
a! Un pigeon a mangé mon croissant !
b? En entier ?
a! Avec de la confiture, monsieur !
b+ Alors c'est Gérard. Il a du goût.`);

// ---- le parapluie jaune de Claire
talk('parapluie-perdu', 'trottoir', { gag: 'parapluie', a: 'claire', b: 'marc' }, `
a~ J'ai perdu mon parapluie jaune.
b+ Tu l'as perdu où ?
a! Si je savais où, il serait pas perdu !
b+ Là-bas, du jaune ! Ah non. C'est une banane.`);
talk('parapluie-soleil', 'trottoir', { gag: 'parapluie', after: 'parapluie-perdu', a: 'sami', b: 'lea' }, `
a+ J'ai trouvé un parapluie jaune.
b+ La chance ! Il marche ?
a+ Très bien. Sauf quand il pleut.
b? Comment ça ?
a~ Il s'ouvre seulement au soleil.`);
talk('parapluie-retrouve', 'trottoir', { gag: 'parapluie', after: 'parapluie-soleil', a: 'bruno', b: 'claire' }, `
a+ Sami m'a donné un parapluie jaune.
b? Jaune ? Avec un nom dessus ?
a+ Oui. Il s'appelle Claire.
b+ Enchantée. C'est moi.`);

// ---- le canapé de Lucien
talk('canape-escalier', 'trottoir', { gag: 'canape', a: 'bruno', b: 'marc' }, `
a+ Alors, ce canapé, il est monté ?
b~ Oui et non.
a? Pourquoi, oui et non ?
b~ Il est coincé au deuxième étage.
a+ Et Lucien ?
b~ Il est derrière le canapé.`);
talk('canape-lampe', 'trottoir', { gag: 'canape', after: 'canape-escalier', a: 'nadia', b: 'lea' }, `
a? Lucien est toujours dans l'escalier ?
b+ Oui, sur son canapé. Il a mis une lampe.
a+ C'est joli ?
b+ Très. Il reçoit les voisins le jeudi.`);
talk('canape-arrive', 'trottoir', { gag: 'canape', after: 'canape-lampe', a: 'sami', b: 'bruno' }, `
a+ Ça y est ! Le canapé de Lucien est passé !
b+ Bravo ! Il est content ?
a~ Pas trop. C'était pas son immeuble.`);

// ---- Biscuit, le chat
talk('biscuit-arbre', 'trottoir', { gag: 'biscuit', a: 'zoe', b: 'marc' }, `
a~ Papa ! Biscuit est encore dans l'arbre !
b+ C'est un chat. Il sait descendre.
a+ Il sait surtout miauler.
b+ Bon. Je vais grimper.
a+ Comme hier ? J'appelle les pompiers tout de suite.`);
talk('biscuit-bonnet', 'trottoir', { gag: 'biscuit', a: 'gaston', b: 'claire' }, `
a+ Ce matin, mon bonnet ronronnait.
b? Un bonnet qui ronronne ?
a+ C'était Biscuit.
b+ Et vous l'avez rendu ?
a+ Oui, mais j'ai froid aux oreilles.`);

// ---- le bout de la baguette
talk('baguette-miettes', 'trottoir', { gag: 'baguette', a: 'marc', b: 'tom' }, `
a? Qui a mangé le bout de la baguette ?
b+ C'est pas moi.
a+ Tu as des miettes sur le nez.
b~ C'est Gérard qui les a posées là.`);
talk('baguette-feu-rouge', 'trottoir', { gag: 'baguette', a: 'odette', b: 'gaston' }, `
a! Il manque les deux bouts de la baguette !
b+ La route était longue.
a! La boulangerie est en bas de l'immeuble !
b+ Il y avait un feu rouge.`);

// ---- Odette et ses patins
talk('patins-freiner', 'trottoir', { gag: 'patins', a: 'zoe', b: 'odette' }, `
a? Madame, c'est vrai que vous faites du patin ?
b+ Oui, depuis ce matin.
a+ Et vous savez freiner ?
b+ Freiner, c'est la leçon de jeudi.`);
talk('patins-tourner', 'trottoir', { gag: 'patins', after: 'patins-freiner', a: 'sami', b: 'gaston' }, `
a? C'était votre femme, la dame en patins ?
b+ Oui. Elle va chercher le pain.
a? La boulangerie, c'est de l'autre côté !
b+ Elle apprend à tourner demain.`);

// ---- le gâteau de Marc
talk('gateau-porte', 'trottoir', { gag: 'gateau', a: 'marc', b: 'claire' }, `
a+ J'ai fait un gâteau.
b+ C'est gentil ! Il est où ?
a~ Il tient la porte du garage.`);
talk('gateau-mur', 'trottoir', { gag: 'gateau', after: 'gateau-porte', a: 'bruno', b: 'claire' }, `
a+ Votre mari m'a offert un gâteau.
b~ Vous l'avez mangé ?
a+ Non. J'ai fini mon mur avec.
b+ Il va être très fier.`);

// ---- Firmin et Colette, perdus
talk('carte-lac', 'trottoir', { gag: 'touristes', a: 'firmin', b: 'colette' }, `
a+ D'après la carte, on est dans un lac.
b+ Tu la tiens à l'envers.
a? Ah oui. Alors on est dans un autre lac.`);
talk('photo-pouce', 'trottoir', { gag: 'touristes', a: 'colette', b: 'sami' }, `
a+ Jeune homme, vous nous prenez en photo ?
b+ Bien sûr ! Souriez !
a+ Elle est réussie ?
b~ Très. On voit bien mon pouce.`);
talk('quatrieme-fois', 'trottoir', { gag: 'touristes', a: 'firmin', b: 'colette' }, `
a+ Cette rue me dit quelque chose.
b+ Normal. On passe pour la quatrième fois.
a+ On va finir par connaître des gens !
b+ Le boulanger m'a déjà fait la bise.`);
talk('statue-qui-attend', 'trottoir', { gag: 'touristes', a: 'firmin', b: 'colette' }, `
a+ Elle est belle, cette statue.
b~ Chut ! C'est un monsieur qui attend.
a+ Il attend très bien.`);
talk('valise-au-cas-ou', 'trottoir', { gag: 'touristes', a: 'colette', b: 'bruno' }, `
a~ Ma valise est trop lourde !
b? Vous avez mis quoi, dedans ?
a+ Une autre valise. Au cas où.`);

// ---- amoureux
talk('amour-sandwich', 'trottoir', { a: 'lea', b: 'sami' }, `
a+ Tu penses à quoi ?
b+ À toi.
a+ Et à part moi ?
b~ À un sandwich. Mais avec toi.`);
talk('amour-mardi', 'trottoir', { a: 'lea', b: 'sami' }, `
a+ Tu sais quel jour on est ?
b~ Un jour très, très important ?
a+ Le jour où tu fais la vaisselle.
b+ Ah ! J'ai eu peur d'avoir oublié ton anniversaire.
a? Mon anniversaire ? C'était hier !`);
talk('amour-chaussettes', 'trottoir', { a: 'bruno', b: 'nadia' }, `
a+ Vingt ans que je t'aime !
b+ Et vingt ans que tes chaussettes traînent.
a+ C'est pour que tu penses à moi.
b+ Eh bien, ça marche.`);

// ---- livreur
talk('livreur-numero', 'trottoir', { a: 'sami', b: 'claire' }, `
a+ Un colis pour la dame du troisième !
b~ C'est moi. Mais l'ascenseur est en panne.
a~ Je sais. J'en viens.
b? Vous êtes déjà monté ?
a~ Deux fois. J'avais oublié le colis.`);
talk('livreur-soupe', 'trottoir', { a: 'sami', b: 'gaston' }, `
a+ Votre pizza, monsieur !
b? J'ai commandé une soupe.
a~ Ah. Elle a beaucoup séché.`);
talk('livreur-mur', 'trottoir', { a: 'sami', b: 'lea' }, `
a+ Mon téléphone dit de tourner à gauche.
b? À gauche, c'est un mur.
a+ Oui, mais on gagne deux minutes.`);

// ---- enfants
talk('enfant-dent', 'trottoir', { a: 'tom', b: 'odette' }, `
a+ Madame, j'ai perdu une dent !
b+ Moi aussi, mon grand.
a? Et la petite souris est passée ?
b+ Oui. À mon âge, elle laisse un dentier.`);
talk('enfant-ecole', 'trottoir', { a: 'marc', b: 'zoe' }, `
a+ C'était bien, l'école ?
b+ Oui, très bien.
a+ Demain, tu y retournes.
b! Encore ? Mais j'y suis déjà allée !`);
talk('enfant-glace', 'trottoir', { when: ['jour'], a: 'tom', b: 'marc' }, `
a+ Papa, si je suis sage, j'ai une glace ?
b+ Oui. Une boule.
a+ Et si je suis très sage ?
b+ Deux boules.
a+ Et si je chante pas, on dit trois ?`);
talk('enfant-ombre', 'trottoir', { when: ['jour', 'sec'], a: 'tom', b: 'zoe' }, `
a? Mon ombre est géante !
b+ C'est parce qu'elle finit sa soupe, elle.`);
talk('enfant-lacets', 'trottoir', { a: 'zoe', b: 'marc' }, `
a+ Papa, tes lacets !
b+ Merci, ma puce. Voilà, c'est attaché.
a+ Oui. Le gauche avec le droit.
b~ Donne-moi la main, tu veux ?`);
talk('chien-vaisselle', 'trottoir', { a: 'zoe', b: 'nadia' }, `
a+ Il sait faire quoi, votre chien ?
b+ Il s'assoit, il donne la patte.
a+ Et la vaisselle ?
b+ Il essuie. Avec la langue.`);
talk('chien-promene', 'trottoir', { a: 'nadia', b: 'marc' }, `
a+ Vous avez promené le chien ?
b~ Non. C'est lui qui m'a promené.
a+ Et vous êtes allés où ?
b~ Il me dit jamais rien.`);

// ---- musiciens
talk('musicien-chanson', 'trottoir', { a: 'odette', b: 'sami' }, `
a+ Vous êtes musicien, jeune homme ?
b+ Oui, madame. Guitariste.
a+ Vous connaissez beaucoup de chansons ?
b+ Bientôt une.`);
talk('musicien-triangle', 'trottoir', { a: 'lea', b: 'gaston' }, `
a? Vous jouez dans un orchestre ?
b+ Oui. Du triangle.
a+ C'est difficile ?
b+ Le plus dur, c'est d'attendre.`);
talk('musicien-trompette', 'trottoir', { a: 'claire', b: 'bruno' }, `
a+ Votre voisin joue toujours de la trompette ?
b+ Non, je lui ai offert un livre.
a+ Et il lit ?
b~ À voix haute.`);

// ---- la vie de quartier
talk('coiffure', 'trottoir', { a: 'claire', b: 'nadia' }, `
a+ Tu remarques rien ?
b~ Si, si ! Tes chaussures ?
a! Mais non !
b~ Ton sac ? Ton manteau ?
a! J'ai coupé un mètre de cheveux !`);
talk('sport-regarder', 'trottoir', { a: 'bruno', b: 'marc' }, `
a+ Je me suis mis au sport.
b+ Bravo ! Tu cours ?
a+ Non, je regarde les gens courir.
b+ Et tu tiens le coup ?
a~ Je suis épuisé.`);
talk('ascenseur', 'trottoir', { a: 'gaston', b: 'claire' }, `
a+ L'ascenseur est réparé !
b+ Enfin ! Il monte bien ?
a+ Très bien.
b+ Et il descend ?
a~ Personne n'est revenu le dire.`);
talk('porte-ouverte', 'trottoir', { a: 'marc', b: 'nadia' }, `
a~ J'ai oublié mes clés dans l'appartement.
b~ Et la porte est fermée ?
a~ Non. Grande ouverte.
b? Eh bien, entrez !
a+ Ah oui. C'est pratique, une porte.`);
talk('chocolat-fini', 'trottoir', { a: 'nadia', b: 'bruno' }, `
a+ J'ai arrêté le chocolat.
b? Toi ? Depuis quand ?
a+ Depuis que la boîte est vide.`);
talk('deja-vues', 'trottoir', { a: 'lea', b: 'claire' }, `
a? On s'est pas déjà vues ?
b+ Si. Il y a deux minutes.
a+ Je le savais ! J'oublie jamais un visage.`);
talk('gaston-reflechit', 'trottoir', { a: 'odette', b: 'gaston' }, `
a+ Tu ronflais sur le banc, Gaston.
b! Je dormais pas. Je réfléchissais.
a+ Et à quoi ?
b+ À une sieste.`);
talk('plante-soupe', 'trottoir', { a: 'marc', b: 'lea' }, `
a~ Ma plante a traversé le plafond.
b? Vous l'arrosez avec quoi ?
a+ Avec la soupe de ma grand-mère.
b? Et votre grand-mère, elle va bien ?
a+ Cent deux ans. Elle fait du judo.`);
talk('liste-courses', 'trottoir', { a: 'odette', b: 'gaston' }, `
a+ Tu as la liste des courses ?
b+ Je l'ai rangée en lieu sûr.
a+ Et c'est où, ce lieu sûr ?
b~ C'était écrit sur la liste.`);
talk('quelle-heure', 'trottoir', { a: 'sami', b: 'gaston' }, `
a+ Pardon, monsieur, vous avez l'heure ?
b+ Oui.
a~ Et... vous pouvez me la dire ?
b+ Non. Mais elle avance bien.`);
talk('secret', 'trottoir', { a: 'nadia', b: 'colette' }, `
a+ Je peux garder un secret, moi.
b+ Moi aussi ! Allez, racontez.
a+ Ah non. Je le garde.`);
talk('banc-peinture', 'trottoir', { a: 'firmin', b: 'zoe' }, `
a+ Il est confortable, ce banc.
b~ Monsieur, la peinture est fraîche.
a? Ah. Elle est de quelle couleur ?
b+ Regardez votre pantalon.`);
talk('courses-tom', 'trottoir', { a: 'claire', b: 'marc', c: 'tom' }, `
a+ Bon. On a le pain, le lait, les pommes.
b+ On oublie rien ?
c~ Si. Moi, au rayon des biscuits.
a? Mais tu es là !
c+ Je suis revenu tout seul. Avec les biscuits.`);
talk('trois-directions', 'trottoir', { gag: 'touristes', a: 'firmin', b: 'gaston', c: 'odette' }, `
a+ Pardon, la gare, s'il vous plaît ?
b+ Tout droit, puis à gauche.
c! Mais non, à droite, puis tout droit !
b! Quarante ans que je dis à gauche !
c+ Quarante ans qu'on rate le train.`);

// ---- la nuit
talk('nuit-etoile', 'trottoir', { when: ['nuit', 'sec'], a: 'lea', b: 'sami' }, `
a+ Oh ! Une étoile filante !
b~ C'est un lampadaire.
a+ J'ai fait un vœu quand même.
b+ Moi aussi. Il clignote. Ça marche !`);
talk('nuit-baille', 'trottoir', { when: ['nuit'], a: 'tom', b: 'marc' }, `
a+ J'ai pas sommeil du tout.
b+ Tu viens de bâiller.
a+ C'était un très grand sourire.`);
talk('nuit-vaisselle', 'trottoir', { when: ['nuit'], a: 'odette', b: 'gaston' }, `
a+ J'aime bien la nuit.
b! On y voit rien !
a+ Justement. On voit pas la vaisselle.`);
talk('nuit-lion', 'trottoir', { when: ['nuit'], a: 'claire', b: 'marc' }, `
a~ Tu as entendu ce bruit ?
b~ Oui. C'est mon ventre.
a? On aurait dit un lion !
b~ Un lion qui a sauté le dîner.`);
talk('nuit-lune', 'trottoir', { when: ['nuit', 'sec'], a: 'zoe', b: 'nadia' }, `
a? Pourquoi la lune nous suit ?
b+ Elle rentre par la même rue.
a? Elle a ses clés ?
b+ Non, elle passe par la fenêtre.`);
talk('nuit-danse', 'trottoir', { when: ['nuit'], a: 'bruno', b: 'nadia' }, `
a+ On danse ?
b? Ici ? Il y a pas de musique !
a+ Écoute. Le lampadaire grésille.
b+ Oh ! C'est notre chanson.`);
talk('nuit-cle', 'trottoir', { when: ['nuit'], a: 'sami', b: 'bruno' }, `
a~ J'ai perdu ma clé dans le noir.
b+ On va la trouver. Elle est comment ?
a~ Noire.`);
talk('nuit-boulanger', 'trottoir', { when: ['nuit'], a: 'colette', b: 'firmin' }, `
a+ Ça sent le pain chaud !
b+ Suis ton nez, on est sauvés.
a+ Et l'hôtel ?
b+ L'hôtel, ça sent rien.`);

// ---- la pluie
talk('pluie-trou', 'trottoir', { when: ['pluie'], a: 'sami', b: 'claire' }, `
a+ Je vous prête mon parapluie ?
b+ Et vous ?
a+ Oh, moi, je suis déjà trempé.
b? Mais il y a un trou dedans !
a~ Voilà. C'est pour ça.`);
talk('pluie-salades', 'trottoir', { when: ['pluie'], a: 'gaston', b: 'odette' }, `
a! Il pleut encore !
b+ C'est bon pour les salades.
a! On a pas de salades !
b+ Tu vois ? Il fallait pleuvoir avant.`);
talk('pluie-flaque', 'trottoir', { when: ['pluie'], a: 'marc', b: 'zoe' }, `
a! Zoé, saute pas dans la flaque !
b+ J'ai sauté juste à côté.
a~ Oui. Et c'est moi qui suis mouillé.
b+ On recommence ?`);
talk('pluie-gerard', 'trottoir', { gag: 'gerard', when: ['pluie'], a: 'tom', b: 'odette' }, `
a? Ils aiment la pluie, les canards ?
b+ Ils adorent.
a+ Et Gérard ?
b+ Oh, lui, il prend le bus.`);
talk('pluie-maillot', 'trottoir', { gag: 'touristes', when: ['pluie'], a: 'colette', b: 'firmin' }, `
a+ J'ai bien fait de prendre mes bottes.
b+ Et moi, mon maillot de bain.
a? Tu veux nager ?
b+ Encore dix minutes, et on nage.`);
talk('pluie-nuages', 'trottoir', { when: ['pluie'], a: 'nadia', b: 'marc' }, `
a! La météo annonçait du soleil !
b+ Il y en a. Au-dessus des nuages.
a+ Vous êtes toujours aussi content ?
b~ Non. J'ai un poisson dans la chaussure.`);
talk('pluie-douche', 'trottoir', { when: ['pluie'], a: 'claire', b: 'tom' }, `
a! Tom, tu vas être trempé !
b+ Parfait. Pas de douche ce soir !
a+ Il manque le savon.
b+ J'en ai mis ce matin.`);
talk('pluie-porche', 'trottoir', { when: ['pluie'], a: 'bruno', b: 'colette' }, `
a+ Abritez-vous, madame, ça va passer.
b+ Vous êtes là depuis longtemps ?
a~ Depuis mardi.`);

// ================================================================ téléphone (un seul côté de l'appel)

talk('tel-canape', 'telephone', { gag: 'canape', a: 'bruno' }, `
a+ Allô, Lucien ? Tu pousses, et moi, je tire.
a!1.6 Non, pousse de l'autre côté !
a?1.8 Comment ça, tu es au cinéma ?
a~1.8 Mais alors, qui pousse ?`);
talk('tel-mamie', 'telephone', { a: 'lea' }, `
a+ Allô, Mamie ? Oui, je mange bien.
a+ Oui, des légumes.
a~ Ah bon ? Les frites, ça compte pas ?
a?2 Comment ça, tu es derrière moi ?`);
talk('tel-retard', 'telephone', { a: 'marc' }, `
a+ Oui, je suis déjà au bureau !
a~ Le bruit ? C'est la machine à café.
a~ Un klaxon ? Oui, elle est très moderne.
a+1.8 D'accord. Je vous apporte un café.`);
talk('tel-chat', 'telephone', { a: 'nadia' }, `
a+ Coucou, mon cœur ! Tu as bien mangé ?
a+ Tu as fait une bonne sieste ?
a+ Oh, ça ronronne !
a+ Merci, minou. Maintenant, passe-moi Bruno.`);
talk('tel-serrurier', 'telephone', { when: ['sec'], a: 'gaston' }, `
a~ Allô, le serrurier ? Je suis enfermé dehors.
a+ Oui, dehors. C'est grand, il y a des arbres.
a+ Il y a même un banc.
a+1.5 Finalement, prenez votre temps.`);
talk('tel-patins', 'telephone', { gag: 'patins', a: 'odette' }, `
a+ Allô, ma chérie ? J'ai acheté des patins !
a+ Mais non, c'est pas dangereux.
a+ Comment je freine ?
a+0.8 Avec la boulangerie.`);
talk('tel-vache', 'telephone', { a: 'tom' }, `
a+ Allô, Zoé ? T'as fait le problème de maths ?
a~ Moi, j'ai trouvé douze.
a? Quoi ? La réponse, c'est une vache ?
a~1.8 Ah. J'avais compté les pattes.`);
talk('tel-restaurant', 'telephone', { a: 'claire' }, `
a+ Bonjour ! Une table pour quatre, ce soir ?
a? Complet ? Mais vous êtes ma sœur !
a~ Bon. Et si on apporte le dessert ?
a+1.8 Voilà ! Tu vois, il restait de la place.`);
talk('tel-taxi', 'telephone', { gag: 'touristes', a: 'firmin' }, `
a+ Allô, le taxi ? On est devant un arbre.
a+ Un grand. Avec des feuilles.
a~ Son nom ? Il me l'a pas dit.
a?1.8 Ah, vous aussi, vous êtes perdu ?`);
talk('tel-anniversaire', 'telephone', { a: 'sami' }, `
a+ Joyeux anniversaire, maman !
a~ C'était hier ?
a+1 Alors, joyeux lendemain !
a~ Ton cadeau ? Il est en retard, comme moi.`);
talk('tel-linge-rose', 'telephone', { a: 'claire' }, `
a+ Oui, je suis très calme, aujourd'hui.
a+ Je respire. Je souris.
a?2 Comment ça, tout le linge est rose ?
a~ Je respire. Je respire très fort.`);
talk('tel-repondeur', 'telephone', { a: 'gaston' }, `
a+ Bonjour ! C'est un message pour Gaston.
a+0.8 Ici Gaston. Pense à acheter du pain.
a+0.8 Et rappelle-moi, surtout !
a+1 Voilà. Comme ça, je vais pas oublier.`);
talk('tel-perdu', 'telephone', { a: 'sami' }, `
a~ Allô ? J'ai perdu mon téléphone.
a~ Il est petit, il est noir.
a? Avec quoi je vous appelle ?
a+2 Ah. Merci, vous êtes très fort.`);
talk('tel-recette', 'telephone', { gag: 'gateau', a: 'marc' }, `
a+ Allô, maman ? C'est pour ta recette.
a~ Une pincée de sel, c'est combien de pelles ?
a? Ah, sans pelle ?
a~ Non, non, tout va bien. On mangera des pommes.`);
talk('tel-gerard', 'telephone', { gag: 'gerard', after: 'gerard-perdu', a: 'odette' }, `
a+ Allô ? Je cherche Gérard, mon pigeon.
a? Il est sur votre balcon ?
a+ Oh, passez-le-moi !
a+2 Gérard ? Rentre, il y a du gâteau.`);
talk('tel-oreille', 'telephone', { a: 'colette' }, `
a+ Allô ? Tu me vois ? Moi, je vois ton oreille.
a+ Recule un peu le téléphone.
a? Et maintenant, je vois le plafond.
a+ Allez, je t'envoie une carte postale.`);
talk('tel-rien', 'telephone', { a: 'zoe' }, `
a+ Allô, Papi ? C'est Zoé ! Je t'appelle pour rien.
a+ Et toi, tu fais quoi ?
a+ Rien non plus ?
a+0.8 Super ! On le fait ensemble !`);
talk('tel-biscuit', 'telephone', { gag: 'biscuit', a: 'claire' }, `
a~ Allô, les pompiers ? C'est pour un chat.
a+ Oui, Biscuit. Vous le connaissez ?
a? Il est chez vous ? Dans le camion ?
a+1.8 Gardez-le un peu, il adore la sirène.`);
talk('tel-nuit-tot', 'telephone', { when: ['nuit'], a: 'lea' }, `
a+ Mais non, je rentre pas tard !
a+ Il est quelle heure ?
a~1.8 Ah. Alors, je rentre tôt.
a+0.8 Très tôt. Avec les croissants.`);
talk('tel-pluie-parapluie', 'telephone', { when: ['pluie'], a: 'marc' }, `
a+ Oui, chérie, j'ai un parapluie.
a+ Il est bien au sec.
a~ Où ? Sur la table de la cuisine.`);

// ================================================================ terrasse, partout

talk('terrasse-doucement', 'terrasse', { staff: 'a', a: 'bruno', b: 'colette' }, `
a+ Et pour madame ?
b+ Un café. Pas trop fort.
a+ Très bien. Je le poserai doucement.`);
talk('terrasse-plat-du-jour', 'terrasse', { staff: 'b', when: ['jour'], a: 'gaston', b: 'nadia' }, `
a! J'attends depuis une heure !
b+ Vous avez commandé quoi ?
a! Le plat du jour !
b+ Alors ça va. Le jour est pas fini.`);
talk('terrasse-addition', 'terrasse', { a: 'sami', b: 'lea' }, `
a+ On partage l'addition ?
b+ D'accord. Tu prends le côté droit.
a? À droite, c'est les prix !
b+ Et moi, je garde les desserts.`);
talk('terrasse-glaces', 'terrasse', { staff: 'b', a: 'zoe', b: 'nadia' }, `
a+ Vous avez quoi, comme glaces ?
b+ Vanille, fraise, citron, pistache, cassis !
a+ Vanille, s'il vous plaît.
b+ Comme hier ! Tu le savais, alors ?
a+ Oui, mais vous chantez bien la liste.`);
talk('terrasse-spectacle', 'terrasse', { a: 'odette', b: 'gaston' }, `
a+ On est bien, à regarder les gens.
b! Celui-là marche trop vite.
a+ Oh, celle-là a un beau manteau.
b? Et là, on nous regarde !
a+ Souris, Gaston. C'est notre tour.`);
talk('terrasse-en-retard', 'terrasse', { a: 'lea', b: 'sami' }, `
a! Tu as une heure de retard !
b~ J'ai couru !
a? Tu habites juste au-dessus !
b~ J'ai couru après ma deuxième chaussure.`);
talk('terrasse-voleur', 'terrasse', { gag: 'gerard', staff: 'b', a: 'colette', b: 'bruno' }, `
a? Mon croissant a disparu !
b+ Petit, gris, avec un chapeau ?
a? Mon croissant ?
b+ Non. Le voleur.`);
talk('terrasse-dames', 'terrasse', { a: 'gaston', b: 'marc' }, `
a+ Échec et mat !
b? Mais on joue aux dames.
a+ C'est pour ça que je gagne.`);
talk('terrasse-raymond', 'terrasse', { gag: 'touristes', a: 'firmin', b: 'colette' }, `
a+ Le Raymond, c'est de la viande ?
b+ C'est le nom du patron.
a~ Alors, je vais prendre la salade.`);
talk('terrasse-bancale', 'terrasse', { staff: 'b', a: 'claire', b: 'bruno' }, `
a~ La table est bancale.
b+ Tenez, je glisse un petit papier dessous.
a+ Merci, c'est parfait !
b+ Gardez-le. C'est l'addition.`);
talk('terrasse-lunettes', 'terrasse', { staff: 'b', a: 'gaston', b: 'nadia' }, `
a~ J'ai oublié mes lunettes, je lis rien.
b+ Elles sont sur votre nez.
a! Alors, c'est la carte qui est floue.`);
talk('terrasse-raisonnable', 'terrasse', { staff: 'a', a: 'nadia', b: 'claire' }, `
a+ Un petit dessert ?
b~ Non merci, je suis raisonnable.
a+ Il reste de la mousse au chocolat.
b+ Alors deux. Deux, c'est raisonnable.`);
talk('terrasse-chien', 'terrasse', { staff: 'a', a: 'bruno', b: 'marc' }, `
a+ Et de l'eau, pour le chien ?
b+ Oui, merci.
a+ Plate ou à bulles ?
b+ À bulles. C'est son anniversaire.`);
talk('terrasse-livre', 'terrasse', { a: 'lea', b: 'claire' }, `
a+ Il est bien, ton livre ?
b+ Génial ! Quelle fin !
a+ Et ça raconte quoi ?
b~ Je sais pas. J'ai commencé par la fin.`);
talk('terrasse-roman', 'terrasse', { staff: 'b', a: 'sami', b: 'nadia' }, `
a+ J'écris un roman.
b+ Ça parle de quoi ?
a+ D'un homme qui boit un café.
b+ Et à la fin, il le paie ?
a~ C'est tout le suspense.`);
talk('terrasse-soleil', 'terrasse', { when: ['jour', 'sec'], a: 'lea', b: 'sami' }, `
a+ Pousse-toi un peu, tu me fais de l'ombre.
b+ Comme ça ?
a+ Encore un peu.
b? Mais là, je suis à la table d'à côté !
a+ Parfait. Demande-leur du sucre.`);
talk('terrasse-lucien', 'terrasse', { gag: 'canape', after: 'canape-escalier', staff: 'b', a: 'sami', b: 'bruno' }, `
a+ Un café à emporter, pour Lucien.
b? Il est encore coincé, celui-là ?
a+ Oui. Et il voudrait une table.
b+ Quelle taille ?
a~ La taille de l'escalier.`);
talk('terrasse-bougie', 'terrasse', { staff: 'a', when: ['nuit'], a: 'bruno', b: 'colette' }, `
a+ Une petite bougie, madame ?
b+ Oh, comme c'est romantique !
a~ C'est surtout que l'ampoule est grillée.`);
talk('terrasse-insomnie', 'terrasse', { when: ['nuit'], a: 'claire', b: 'gaston' }, `
a? Un café, à cette heure-ci ?
b+ Oui. Sinon, je dors.
a+ C'est le but, la nuit.
b+ Je préfère regarder les gens bâiller.`);
talk('terrasse-soupe', 'terrasse', { staff: 'b', when: ['pluie'], a: 'gaston', b: 'bruno' }, `
a? Ma soupe se remplit toute seule !
b+ Quand il pleut, c'est à volonté.`);

// ================================================================ arrêt, partout

talk('arret-barbe', 'arret', { a: 'odette', b: 'sami' }, `
a+ Vous attendez depuis longtemps ?
b~ En arrivant, j'étais un enfant.
a+ Vous avez bien grandi.`);
talk('arret-gerard', 'arret', { gag: 'gerard', a: 'claire', b: 'gaston' }, `
a? Il attend le bus, ce pigeon ?
b+ C'est Gérard. Il descend à la gare.
a? Il pourrait voler !
b+ Avec sa valise ?`);
talk('arret-en-face', 'arret', { gag: 'touristes', a: 'firmin', b: 'nadia' }, `
a+ Pour le centre, c'est cet arrêt ?
b+ Non, c'est celui d'en face.
a? Et celui-ci, il va où ?
b+ En face.`);
talk('arret-midi', 'arret', { also: 'trottoir', a: 'marc', b: 'lea' }, `
a! Il devait passer à midi !
b+ Oui, mais il a pas dit quel jour.`);
talk('arret-pas-partis', 'arret', { also: 'trottoir', a: 'zoe', b: 'marc' }, `
a~ On arrive quand ?
b+ On est pas encore partis.
a+1 Et maintenant ?
b~ Toujours pas.
a~ C'est long, de pas partir.`);
talk('arret-fromage', 'arret', { also: 'trottoir', a: 'bruno', b: 'sami' }, `
a~ J'ai couru derrière le bus !
b+ Et vous l'avez eu ?
a+ Oui ! Mais c'était un camion de fromages.
b+ Il en reste ?`);
talk('arret-place', 'arret', { a: 'odette', b: 'tom' }, `
a+ Tu me laisses ta place ? Quel amour !
b+ C'est normal, madame.
a+ Tes parents peuvent être fiers.
b~ Attention. J'ai renversé mon jus dessus.`);
talk('arret-tickets', 'arret', { also: 'trottoir', gag: 'touristes', a: 'colette', b: 'firmin' }, `
a+ Tu as les tickets ?
b+ Bien sûr, dans ma poche.
a+ Laquelle ?
b~ Celle de mon autre pantalon.`);
talk('arret-a-pied', 'arret', { a: 'gaston', b: 'lea' }, `
a+ Si on part à pied, le bus arrive.
b+ Alors, on fait semblant de partir !
a~ Il est malin. Il a compris.`);
talk('arret-casque', 'arret', { also: 'trottoir', a: 'claire', b: 'lea' }, `
a+ C'est joli, ce que vous écoutez ?
b? Pardon ?
a+ La musique ! Dans vos oreilles !
b+ Oh, y a rien. C'est pour être tranquille.`);
talk('arret-canape', 'arret', { also: 'trottoir', gag: 'canape', a: 'claire', b: 'bruno' }, `
a+ Lucien a pris le bus avec son canapé.
b? Et le chauffeur a rien dit ?
a+ Si. Il a demandé un coussin.`);
talk('arret-premier-bus', 'arret', { also: 'trottoir', when: ['nuit'], a: 'sami', b: 'nadia' }, `
a~ C'était le dernier bus ?
b+ Non. C'était le premier.
a? Il est si tard que ça ?
b+ Non, mon grand. Il est si tôt.`);
talk('arret-serres', 'arret', { gag: 'gerard', when: ['pluie'], a: 'marc', b: 'colette', c: 'claire' }, `
a+ Serrez-vous, on tient à dix sous l'abri !
b~ On est déjà onze.
c+ Douze. Il y a Gérard.`);

// ================================================================ marché, partout

talk('marche-gouter', 'marche', { staff: 'a', a: 'nadia', b: 'gaston' }, `
a+ Goûtez mon melon, monsieur !
b+ Très bon. Et les fraises ?
a+ Allez, goûtez !
b+ Et le raisin ?
a+ Vous achetez, ou vous déjeunez ?`);
talk('marche-oeufs', 'marche', { staff: 'a', a: 'bruno', b: 'tom' }, `
a+ Et pour toi, bonhomme ?
b+ Six œufs. Maman a dit : sans les casser.
a+ Alors, marche bien doucement.
b~ Vous pouvez m'en mettre sept ?`);
talk('marche-fromage', 'marche', { staff: 'b', a: 'colette', b: 'bruno' }, `
a~ Il sent très fort, votre fromage !
b+ Et encore, là, il dort.`);
talk('marche-poisson', 'marche', { staff: 'b', a: 'claire', b: 'bruno' }, `
a+ Il est frais, votre poisson ?
b+ Très frais ! Il m'a dit bonjour ce matin.
a? Et depuis ?
b~ Depuis, il boude.`);
talk('marche-tomates', 'marche', { staff: 'b', a: 'odette', b: 'nadia' }, `
a+ C'est combien, les tomates ?
b+ Trois euros le kilo.
a+ Et si je vous fais un sourire ?
b+ Alors, deux euros.
a+ Et si mon mari chante ?
b+ Là, ça remonte à quatre.`);
talk('marche-salades', 'marche', { staff: 'a', a: 'bruno', b: 'nadia' }, `
a+ Elles sont belles, mes salades !
b+ Les miennes sont belles et intelligentes !
a! Les miennes savent compter !
b+ Ah oui ? Et il t'en reste combien ?
a~ Attends. Je leur demande.`);
talk('marche-carotte', 'marche', { staff: 'b', a: 'zoe', b: 'nadia' }, `
a? Pourquoi cette carotte a deux jambes ?
b+ Parce qu'elle est venue à pied.`);
talk('marche-bouquet', 'marche', { gag: 'gateau', staff: 'b', a: 'marc', b: 'nadia' }, `
a+ Un bouquet pour ma femme, s'il vous plaît.
b+ C'est son anniversaire ?
a~ Non. J'ai fait un gâteau.
b+ Ah. Alors, le grand bouquet.`);
talk('marche-persil', 'marche', { a: 'claire', b: 'marc' }, `
a! On avait dit : juste du persil !
b+ J'ai pris du persil.
a? Et ces trois cagettes ?
b+ C'est pour aller avec le persil.`);
talk('marche-baguette', 'marche', { also: 'terrasse', gag: 'baguette', staff: 'b', a: 'gaston', b: 'nadia' }, `
a! Il manque un bout à cette baguette !
b+ Monsieur, vous êtes en train de le manger.
a+ Ah oui. Il est très bon.`);
talk('marche-ver', 'marche', { staff: 'b', a: 'tom', b: 'bruno' }, `
a? Y a un ver dans votre pomme !
b+ C'est pas un ver, c'est un locataire.
a? Et il paie son loyer ?
b+ Oui. En compote.`);
talk('marche-champignons', 'marche', { staff: 'b', a: 'firmin', b: 'nadia' }, `
a+ Ils viennent d'où, ces champignons ?
b+ De la forêt, monsieur.
a+ C'est loin ?
b~ Je sais pas. J'ai mis trois jours à ressortir.`);
talk('marche-olives', 'marche', { staff: 'b', a: 'lea', b: 'bruno' }, `
a+ Je voudrais deux olives.
b? Deux cents grammes ?
a+ Non, non. Deux. On est deux.`);
talk('marche-rose', 'marche', { staff: 'b', a: 'sami', b: 'nadia' }, `
a+ Une rose, s'il vous plaît.
b+ C'est pour une amoureuse ?
a~ C'est pour ma voisine. J'apprends la batterie.
b+ Alors, prenez-en douze.`);
talk('marche-pluie', 'marche', { staff: 'a', when: ['pluie'], a: 'bruno', b: 'claire' }, `
a+ Salades déjà lavées, madame !
b? C'est vous qui les lavez ?
a+ Non, c'est le nuage. Il travaille bien.`);

// ================================================================ PARIS

talk('paris-studio', 'trottoir', { city: 'paris', gag: 'studio', a: 'lea', b: 'marc' }, `
a+ J'ai trouvé un studio à Paris !
b+ Bravo ! Il est grand ?
a+ Je touche les quatre murs.
b? En même temps ?
a+ Oui. C'est pratique pour le ménage.`);
talk('paris-douche', 'trottoir', { city: 'paris', gag: 'studio', after: 'paris-studio', a: 'sami', b: 'lea' }, `
a+ Chez moi, la cuisine est dans la douche.
b? Et ça va ?
a+ Très bien. Les pâtes cuisent toutes seules.`);
talk('paris-tour-derriere', 'trottoir', { city: 'paris', gag: 'touristes', a: 'firmin', b: 'colette' }, `
a? Elle est où, la tour Eiffel ?
b+ Derrière toi.
a? Et là ?
b+ Toujours derrière. Arrête de tourner.`);
talk('paris-tour-marches', 'trottoir', { city: 'paris', gag: 'touristes', a: 'colette', b: 'firmin' }, `
a+ Alors, la tour Eiffel, à pied ?
b~ Il y a beaucoup de marches.
a+ Tu en as monté combien ?
b~ J'ai vu la première. Ça m'a suffi.`);
talk('paris-tour-clignote', 'trottoir', { city: 'paris', when: ['nuit'], a: 'zoe', b: 'marc' }, `
a+ Papa, la tour Eiffel clignote !
b+ Elle fait ça tous les soirs.
a? Elle va tourner à gauche ?`);
talk('paris-montmartre', 'trottoir', { city: 'paris', a: 'gaston', b: 'odette' }, `
a~ C'est haut, Montmartre.
b+ Courage ! Il reste trois marches.
a! Tu dis ça depuis cent marches !
b+ Trois grandes.`);
talk('paris-seine', 'trottoir', { city: 'paris', a: 'tom', b: 'gaston' }, `
a? On pêche quoi, dans la Seine ?
b+ Hier, j'ai pêché une chaussure.
a+ Et aujourd'hui ?
b+ L'autre ! J'ai la paire.`);
talk('paris-peniche', 'trottoir', { city: 'paris', a: 'claire', b: 'bruno' }, `
a? Vous vivez sur une péniche ?
b+ Oui, sur la Seine. C'est très calme.
a+ Et c'est quoi, l'adresse ?
b~ Ça dépend du courant.`);
talk('paris-portrait', 'trottoir', { city: 'paris', gag: 'touristes', a: 'colette', b: 'firmin' }, `
a+ Alors, ton portrait, place du Tertre ?
b~ Très joli. Mais c'est un cheval.
a+ Je trouve qu'il te ressemble.
b? Le cheval ?
a+ Oui. Il a l'air perdu.`);
talk('paris-joconde', 'trottoir', { city: 'paris', gag: 'touristes', a: 'colette', b: 'firmin' }, `
a+ Alors, la Joconde ?
b+ Magnifique. Un très beau crâne.
a? Un crâne ?
b~ Celui du monsieur devant moi.`);
talk('paris-statues', 'trottoir', { city: 'paris', a: 'claire', b: 'tom' }, `
a+ Tu as aimé le musée ?
b~ Les statues ont perdu leurs bras.
a+ Elles ont deux mille ans, tu sais.
b! Elles ont eu le temps de les chercher !`);
talk('paris-accordeon', 'trottoir', { city: 'paris', a: 'odette', b: 'bruno' }, `
a? Vous jouez de l'accordéon ?
b+ Disons que je l'ouvre et que je le ferme.
a+ Et la musique ?
b+ Elle sort quand elle veut.`);
talk('paris-velo', 'trottoir', { city: 'paris', a: 'marc', b: 'claire' }, `
a+ Paris à vélo, c'est dix minutes !
b+ Et pour attacher le vélo ?
a~ Une heure et demie.`);
talk('paris-pont', 'trottoir', { city: 'paris', a: 'sami', b: 'lea' }, `
a+ Ferme les yeux. On est où ?
b+ Au bord de la Seine ! Il y a du vent.
a~ Non. On est devant une laverie.
b+ Chut. Laisse-moi au bord de la Seine.`);
talk('paris-dernier-metro', 'trottoir', { city: 'paris', when: ['nuit'], a: 'sami', b: 'lea' }, `
a~ On a raté le dernier métro !
b+ On rentre à pied. C'est romantique !
a~ J'habite en haut de Montmartre.
b~ Ah. C'est romantique, mais ça monte.`);
talk('paris-pluie', 'trottoir', { city: 'paris', when: ['pluie'], a: 'lea', b: 'gaston' }, `
a+ Paris sous la pluie, c'est magique !
b! J'ai de l'eau dans les deux chaussures.
a+ Vous voyez ? Sans robinet ! Magique !`);
talk('paris-tel-envers', 'telephone', { city: 'paris', a: 'marc' }, `
a~ Allô ? J'ai pris le métro à l'envers.
a~ Oui. Encore.
a? Où je suis ? Au départ.
a+ Au moins, ici, je connais.`);
talk('paris-tel-tour', 'telephone', { city: 'paris', gag: 'touristes', a: 'colette' }, `
a+ Allô, maman ? On est à Paris !
a+ Oui, j'ai vu la tour Eiffel !
a+ Une photo ? J'ai essayé.
a~ Elle rentre pas dans le téléphone.`);
talk('paris-tel-armoire', 'telephone', { city: 'paris', gag: 'studio', a: 'lea' }, `
a+ Bonjour ! C'est pour le studio à louer.
a? La fenêtre donne sur une armoire ?
a~ Je vois.
a+1 Et l'armoire, elle est libre ?`);
talk('paris-tout-de-suite', 'terrasse', { city: 'paris', staff: 'b', a: 'firmin', b: 'bruno' }, `
a+ Un café, s'il vous plaît !
b+ J'arrive tout de suite !
a? C'est long, tout de suite ?
b+ À Paris ? Un quart d'heure.`);
talk('paris-grand-salon', 'terrasse', { city: 'paris', gag: 'studio', staff: 'a', a: 'nadia', b: 'claire' }, `
a+ J'ai une place, là, entre les deux tables.
b? Là ? Il y a dix centimètres !
a+ À Paris, on appelle ça un salon.`);
talk('paris-dernier-croissant', 'terrasse', { city: 'paris', gag: 'gerard', staff: 'b', a: 'colette', b: 'nadia' }, `
a+ Un croissant, s'il vous plaît !
b~ Désolée, le dernier vient de partir.
a? Avec qui ?
b+ Avec un pigeon. Un habitué.`);
talk('paris-tarte', 'terrasse', { city: 'paris', a: 'lea', b: 'sami' }, `
a+ Regarde ces toits gris. C'est beau.
b+ Très beau.
a! Tu regardes ma tarte.
b+ Elle aussi, elle est belle.`);
talk('paris-escalier-roulant', 'arret', { also: 'trottoir', city: 'paris', a: 'sami', b: 'marc' }, `
a+ Il marche, l'escalier roulant du métro ?
b+ Oui, mais il faut l'aider.
a? L'aider comment ?
b~ Avec les jambes.`);
talk('paris-metro-plein', 'arret', { also: 'trottoir', city: 'paris', a: 'gaston', b: 'claire' }, `
a+ J'ai pris le métro, ce matin. Plein !
b+ Vous étiez assis ?
a+ Oui. Sur un monsieur.
b? Et il a rien dit ?
a+ Si. Il descendait à la prochaine.`);
talk('paris-chatelet', 'arret', { also: 'trottoir', city: 'paris', a: 'lea', b: 'sami' }, `
a? T'étais où ? Je t'attends depuis midi !
b~ Dans les couloirs du métro.
a? Trois heures ?
b+ J'ai suivi un monsieur qui avait l'air sûr de lui.
a+ Et alors ?
b~ Lui aussi, il suivait quelqu'un.`);
talk('paris-lampe', 'marche', { city: 'paris', staff: 'b', a: 'colette', b: 'bruno' }, `
a? Elle est ancienne, cette lampe ?
b+ Très ! Elle a connu les rois de France !
a? Mais elle est électrique !
b+ Ils étaient en avance.`);
talk('paris-patience', 'marche', { city: 'paris', staff: 'b', a: 'claire', b: 'gaston' }, `
a+ Vous avez un livre sur la patience ?
b+ Oui. Asseyez-vous, je le cherche.
a+ Ce sera long ?
b+ Vous voyez, vous en avez besoin.`);

// ================================================================ TOULOUSE

talk('toulouse-chocolatine', 'marche', { also: 'terrasse', city: 'toulouse', gag: 'chocolatine', staff: 'b', a: 'firmin', b: 'nadia' }, `
a+ Un pain au chocolat, s'il vous plaît.
b? Un quoi ?
a~ Un pain... au chocolat ?
b+ Respirez. Répétez : chocolatine.
a+ Chocolatine !
b+ Bienvenue à Toulouse, monsieur.`);
talk('toulouse-les-pauvres', 'trottoir', { city: 'toulouse', gag: 'chocolatine', a: 'tom', b: 'marc' }, `
a? À Paris, comment on dit chocolatine ?
b+ On dit pain au chocolat.
a~ Oh, les pauvres.`);
talk('toulouse-six-jours', 'trottoir', { city: 'toulouse', gag: 'touristes', a: 'colette', b: 'sami' }, `
a+ Pardon, la tour Eiffel, c'est loin ?
b? Ici, c'est Toulouse, madame !
a+ Oui, mais c'est loin ?
b+ À pied ? Six jours.
a+ Parfait ! J'ai mes bonnes chaussures.`);
talk('toulouse-on-approche', 'trottoir', { city: 'toulouse', gag: 'touristes', after: 'toulouse-six-jours', a: 'firmin', b: 'colette' }, `
a? Tu vois la tour Eiffel ?
b~ Non. Mais tout est rose.
a+ C'est qu'on approche.`);
talk('toulouse-rose', 'trottoir', { city: 'toulouse', a: 'zoe', b: 'odette' }, `
a? Pourquoi la ville est rose ?
b+ C'est la brique, ma belle.
a+ Et le soir, elle est rouge !
b+ C'est qu'on lui fait des compliments.`);
talk('toulouse-autan-chapeau', 'trottoir', { city: 'toulouse', gag: 'autan', when: ['sec'], a: 'gaston', b: 'nadia' }, `
a! Boudu, ce vent d'autan !
b~ Il a emporté mon chapeau.
a? Un chapeau bleu ?
b+ Oui ! Vous l'avez vu ?
a+ Il est passé avec ma casquette.`);
talk('toulouse-autan-cousine', 'trottoir', { city: 'toulouse', gag: 'autan', when: ['sec'], a: 'sami', b: 'lea' }, `
a+ Avec le vent d'autan, je pédale même pas !
b+ Et pour le retour ?
a~ Pour le retour, j'attends qu'il tourne.
b? Et ça prend longtemps ?
a~ Trois, six, ou neuf jours.`);
talk('toulouse-haricots', 'trottoir', { city: 'toulouse', gag: 'cassoulet', a: 'odette', b: 'gaston' }, `
a+ Le vrai cassoulet, c'est celui de ma mère.
b! Ah non ! C'est celui de la mienne !
a+ On va pas se fâcher pour des haricots.
b+ Non. Pour la saucisse, oui.`);
talk('toulouse-rugby', 'trottoir', { city: 'toulouse', gag: 'rugby', a: 'bruno', b: 'sami' }, `
a+ Dimanche, au rugby, on a presque gagné.
b+ Quel score ?
a~ Trente à trois.
b? Presque ?
a+ On a gagné aux chansons.`);
talk('toulouse-ovale', 'trottoir', { city: 'toulouse', gag: 'rugby', a: 'zoe', b: 'bruno' }, `
a? Pourquoi il est ovale, le ballon de rugby ?
b+ Parce que mon oncle s'est assis dessus.
a+ Et il l'a dit à l'arbitre ?
b+ Oui. L'arbitre a dit : jouez !`);
talk('toulouse-canal', 'trottoir', { city: 'toulouse', a: 'marc', b: 'claire' }, `
a+ On suit le canal du Midi, à vélo ?
b+ Jusqu'où ?
a+ Jusqu'à la mer !
b+ Chéri, tu t'arrêtes à chaque boulangerie.
a+ Alors, jusqu'à la boulangerie !`);
talk('toulouse-peniche', 'trottoir', { city: 'toulouse', a: 'tom', b: 'gaston' }, `
a~ Elles avancent pas, les péniches du canal.
b+ Elles sont de Toulouse. Elles profitent.`);
talk('toulouse-garonne', 'trottoir', { city: 'toulouse', a: 'odette', b: 'bruno' }, `
a+ Elle est belle, la Garonne.
b? Elle est marron, Odette.
a+ Oui. Marron glacé.`);
talk('toulouse-pegue', 'trottoir', { city: 'toulouse', a: 'nadia', b: 'tom' }, `
a+ Toi, tu as mangé de la barbe à papa.
b? Comment vous savez ?
a+ Tu colles de partout. Ici, on dit : tu pègues !
b+ Je pègue ! Je pègue ! Je peux grimper au mur ?`);
talk('toulouse-capitole', 'trottoir', { city: 'toulouse', a: 'lea', b: 'sami' }, `
a+ On se retrouve place du Capitole ?
b+ À quel endroit ?
a+ Au milieu !
b~ Au milieu, on est déjà quatre cents.`);
talk('toulouse-rocade', 'trottoir', { city: 'toulouse', a: 'claire', b: 'marc' }, `
a+ Tu as pris la rocade ?
b~ Oui. Hier matin.
a? Et tu arrives quand ?
b~ Là. Je viens de sortir.`);
talk('toulouse-fusee', 'trottoir', { city: 'toulouse', a: 'zoe', b: 'marc' }, `
a+ Papa, je construis une fusée !
b+ À Toulouse, c'est le bon endroit.
a+ Il me faut un carton et de la colle.
b+ Et qui va la piloter ?
a+ Papi. Il est toujours dans la lune.`);
talk('toulouse-espante', 'trottoir', { city: 'toulouse', a: 'gaston', b: 'lea' }, `
a+ Je suis espanté, mademoiselle !
b~ Oh ! Vous voulez vous asseoir ?
a+ Mais non ! Espanté, ça veut dire épaté.
b+ Alors, moi aussi, je suis espantée !
a+ Boudu, elle apprend vite !`);
talk('toulouse-roumegue', 'trottoir', { city: 'toulouse', a: 'odette', b: 'sami' }, `
a+ Mon mari roumègue depuis ce matin.
b? Il fait quoi ?
a+ Il râle. Mais ici, ça chante.`);
talk('toulouse-pont-neuf', 'trottoir', { city: 'toulouse', a: 'colette', b: 'bruno' }, `
a+ Il est neuf, votre Pont-Neuf ?
b+ C'est le plus vieux de la ville.
a? Et les autres ponts ?
b+ Eux, ils sont neufs. Faut suivre !`);
talk('toulouse-lampadaires', 'trottoir', { city: 'toulouse', when: ['nuit'], a: 'lea', b: 'sami' }, `
a+ Même la nuit, Toulouse est rose.
b~ C'est les lampadaires.
a! Laisse-moi être romantique !
b+ Pardon. C'est les lampadaires amoureux.`);
talk('toulouse-pluie', 'trottoir', { city: 'toulouse', when: ['pluie'], a: 'bruno', b: 'odette' }, `
a+ À Toulouse, il pleut jamais.
b? Et ça, c'est quoi ?
a+ C'est la Garonne qui se promène.`);
talk('toulouse-tel-cousin', 'telephone', { city: 'toulouse', gag: 'canape', a: 'bruno' }, `
a+ Allô, cousin ? Viens nous voir à Toulouse !
a+ Oui, il y a du soleil. Et du cassoulet !
a+ Un canapé pour dormir ? Bien sûr !
a~0.8 Par contre, il est dans l'escalier.`);
talk('toulouse-tel-mamie', 'telephone', { city: 'toulouse', gag: 'cassoulet', a: 'sami' }, `
a+ Allô, Mamie ? Oui, je viens dimanche.
a+ Un petit cassoulet, d'accord.
a? Pour douze ? Mais on est deux !
a+1.8 Bon. J'amène le quartier.`);
talk('toulouse-tel-reste', 'telephone', { city: 'toulouse', a: 'colette' }, `
a+ Allô ? Oui, on est encore à Toulouse !
a~ Rentrer ? On a essayé.
a+ Mais sur le chemin de la gare, il y a une terrasse.
a+1.8 Demain ? Oui. Sauf s'il fait beau.`);
talk('toulouse-cassoulet', 'terrasse', { city: 'toulouse', gag: 'cassoulet', staff: 'b', a: 'claire', b: 'bruno' }, `
a? Il est énorme, ce cassoulet !
b+ C'est pour une personne.
a? Et comment je me lève, après ?
b+ On vous lève pas. La sieste est comprise.`);
talk('toulouse-accent', 'terrasse', { city: 'toulouse', staff: 'b', a: 'colette', b: 'bruno' }, `
a+ J'adore votre accent !
b? Quel accent ? C'est vous qui en avez un !
a? Moi ?
b+ Mais oui. On vous aime quand même.`);
talk('toulouse-revisions', 'terrasse', { city: 'toulouse', a: 'lea', b: 'sami' }, `
a? Tu révises, là ?
b+ Oui. Je révise la terrasse.
a+ Et tu as eu combien ?
b+ Deux cafés sur deux.`);
talk('toulouse-les-restes', 'terrasse', { city: 'toulouse', gag: 'cassoulet', staff: 'a', a: 'nadia', b: 'gaston' }, `
a+ Alors, ce cassoulet ?
b+ Excellent. Je me suis resservi trois fois.
a+ Un dessert ?
b~ Oh non. Je dois faire attention.`);
talk('toulouse-metro', 'arret', { also: 'trottoir', city: 'toulouse', gag: 'touristes', a: 'firmin', b: 'lea' }, `
a? Il y a personne au volant du métro !
b+ C'est normal, il est automatique.
a~ Et s'il se perd ?
b+ Il se perd jamais. Il a des rails, lui.`);
talk('toulouse-minute', 'arret', { city: 'toulouse', gag: 'chocolatine', a: 'nadia', b: 'gaston' }, `
a+ Le tram arrive dans une minute.
b? Une vraie, ou une minute de Toulouse ?
a+ De Toulouse.
b+ J'ai le temps de manger une chocolatine.`);
talk('toulouse-violettes', 'marche', { city: 'toulouse', staff: 'b', a: 'colette', b: 'nadia' }, `
a+ Elles sentent bon, ces violettes !
b+ C'est des bonbons, madame. Ça se mange.
a~ Ah. Hier, je les ai mises dans un vase.`);
talk('toulouse-poche', 'marche', { city: 'toulouse', staff: 'b', a: 'firmin', b: 'nadia' }, `
a+ Vous auriez un sac, madame ?
b+ Une poche ? Bien sûr !
a~ Non, un sac. J'ai trois kilos de prunes.
b+ Ici, un sac, c'est une poche.
a? Et une poche ?
b+ C'est là où vous mettez les mains.`);
talk('toulouse-ail', 'marche', { city: 'toulouse', staff: 'b', a: 'gaston', b: 'bruno' }, `
a? Même l'ail est rose, ici ?
b+ Eh oui. Il est coquet.
a+ Il est coquet, mais il sent pas la rose.`);

// ================================================================ réactions au joueur : petites scènes

talk('pompiers-camion', 'pompiers', { a: 'tom', b: 'marc' }, `
a+ Papa ! Un camion de pompiers !
b+ Tu veux être pompier, plus tard ?
a+ Non. Je veux être le camion.`);
talk('pompiers-papa', 'pompiers', { gag: 'biscuit', a: 'zoe', b: 'claire' }, `
a+ Maman, les pompiers ! C'est pour l'arbre !
b~ Biscuit est encore coincé ?
a+ Non. Maintenant, c'est papa.`);
talk('pompiers-coiffe', 'pompiers', { a: 'odette', b: 'gaston' }, `
a+ Les pompiers ! Recoiffe-toi, Gaston !
b? Mais ils viennent pas pour nous !
a~ C'est bien dommage.`);
talk('pompiers-four', 'pompiers', { gag: 'gateau', a: 'claire', b: 'bruno' }, `
a~ Les pompiers ? Oh non. Marc fait un gâteau.
b+ Il est brûlé ?
a+ Non. Il est coincé sur la tête de Marc.`);
talk('plane-gerard', 'plane', { gag: 'gerard', a: 'gaston', b: 'odette' }, `
a? C'est Gérard, là-haut ?
b+ Mais non. Il a pas de chapeau.`);
talk('plane-chambre', 'plane', { a: 'zoe', b: 'marc' }, `
a+ Moi aussi, je veux voler !
b+ Range d'abord ta chambre.
a? Quel rapport ?
b+ Il faut une piste de décollage.`);
talk('plane-perdu', 'plane', { gag: 'touristes', a: 'firmin', b: 'colette' }, `
a+ Tu vois ? Là-haut, pas besoin de carte !
b+ Ça se perd aussi. Mais en hauteur.`);
talk('court-soldes', 'court', { a: 'gaston', b: 'odette' }, `
a? Pourquoi ça court comme ça ?
b+ Il y a peut-être des gâteaux gratuits !
a+ Alors, cours, Odette ! Cours !`);
talk('court-sport', 'court', { a: 'marc', b: 'bruno' }, `
a+ Tu vois, ça, c'est du sport.
b+ Je sais, j'en fais. Je regarde.`);
talk('ecoute-parle-de-moi', 'ecoute', { a: 'lea', b: 'sami' }, `
a~ Je crois qu'on nous écoute.
b+ Alors, dis du bien de moi.
a+1 Je cherche.`);
talk('ecoute-plus-fort', 'ecoute', { a: 'odette', b: 'gaston' }, `
a~ Chut, Gaston ! On a du public.
b+ Enfin ! Je recommence depuis le début.`);
talk('passe-connait', 'passe', { a: 'colette', b: 'firmin' }, `
a+ On salue ?
b? Tu connais ?
a+ Non. Mais on connaît personne d'autre !`);

// ================================================================ réactions au joueur : une seule phrase

solos('passe', `
lea+ Salut ! J'aime bien ton style !
odette+ Bonjour ! Vous avez bonne mine.
gaston+ Ah ! Enfin quelqu'un qui dit bonjour !
bruno+ @jour Belle journée pour traîner, hein ?
firmin~ Pardon, vous savez où on est ?
colette+ Vous êtes du quartier ? Nous, on sait pas.
zoe+ Bonjour ! J'ai un chat ! Il est dans l'arbre.
tom? T'as pas vu un pigeon avec un chapeau ?
nadia+ Eh bien ! Toujours en balade ?
sami+ Salut ! Tu livres quoi, toi ?
marc+ Bonjour ! Vous voulez du gâteau ? Non ?
claire~ Vous n'auriez pas vu un parapluie jaune ?
sami+ Si tu montes, dis bonjour à Lucien !
odette~ Pardon ! Je freine pas encore très bien !
firmin? @paris La tour Eiffel, c'est par là ? Ou par là ?
gaston+ @paris Quelqu'un qui flâne, à Paris ? Bravo !
nadia+ @toulouse Té, bonjour ! T'as goûté la chocolatine ?
bruno+ @toulouse Doucement ! Ici, on marche au soleil !
bruno+ @nuit Bonsoir ! Vous dormez jamais, vous ?`);
solos('court', `
bruno+ Où est-ce qu'on court comme ça ?
gaston! Doucement ! Le trottoir va pas s'envoler !
odette+ Allez ! Allez ! On y croit !
lea~ Le bus est déjà parti !
tom+ On fait la course ?
firmin? Il faut courir ? Colette, cours !
marc~ Rien que de regarder, je transpire.
nadia+ Ça creuse, de courir ! Mangez une pomme !
sami+ Tu cours plus vite que ma dernière pizza !
claire~ Attention à vos lacets !
colette? Quelqu'un a crié : gâteau ?
zoe+ Attends ! T'as perdu ton ombre !`);
solos('plane', `
tom? Y a quelqu'un dans le ciel !
gaston? De mon temps, on prenait l'escalier !
odette+ Bonjour, là-haut ! Il fait bon ?
bruno+ Vous me ramenez un nuage ?
firmin+ Hé ! Vous voyez la tour Eiffel, de là-haut ?
claire~ C'est bien prudent, ça ?
lea+ Oh, je veux faire pareil !
sami+ Livraison par les airs ! Trop fort !
colette? Vous voyez notre hôtel ?
zoe+ Gérard a un nouveau copain !
nadia~ Attention aux cheminées !
marc~ Rien que d'en bas, j'ai le vertige.`);
solos('pompiers', `
tom+ Les pompiers ! Les pompiers !
zoe+ Tu mets la sirène ? S'il te plaît !
odette+ Ah, les pompiers ! Je remets mes lunettes !
bruno+ Laissez passer ! Place aux pompiers !
claire~ Vite, poussez-vous, ils sont pressés !
gaston+ Ah ! Ça, c'est un beau camion !
nadia+ Courage, les pompiers !
marc~ Si c'est pour mon gâteau, c'est trop tard !
sami+ Ça, c'est une grosse livraison !
lea+ Bravo, les pompiers !
colette+ Firmin, prends une photo ! Vite !
firmin~ Trop tard. J'ai photographié mon pouce.`);
solos('ecoute', `
lea+ On vous dérange pas, au moins ?
gaston+ Approchez, vous entendrez mieux !
odette+ Restez ! Le meilleur arrive.
bruno+ Vous voulez une chaise ?
claire? C'est privé. Enfin, presque.
sami? T'as tout compris ? Moi, non.
nadia+ Vous prenez des notes ?
marc~ Pour le gâteau, vous répétez rien, hein ?
tom+ C'est mal, d'écouter ! Je le fais tout le temps.
zoe+ Tu veux jouer avec nous ?
firmin+ Vous tombez bien. On est perdus.
colette+ Souriez ! On parle de vous.`);
solos('bouscule', `
gaston! Hé ! Mon pied était là !
odette+ Oh ! On danse ?
sami+ Y a pas de mal ! J'avais deux épaules.
claire! Pardon ! Enfin, c'est à vous de le dire !
firmin+ Enchanté ! Moi, c'est Firmin.
nadia+ Eh, doucement, mon lapin !
marc~ J'avais six œufs. J'ai une omelette.
lea? Oups ! On se connaît ?
bruno+ Il est pourtant large, ce trottoir !
colette~ Mon chapeau ! Ah non. Il est là.
tom+ Touché ! C'est toi le chat !
zoe? Hé ! Tu regardes où tu vas ?`);
solos('pluie', `
gaston! Et voilà. Je venais de laver la voiture.
odette+ Enfin ! Mes géraniums avaient soif.
zoe+ Une flaque ! Elle est à moi !
tom+ J'ai attrapé une goutte ! Une entière !
claire! Et mon parapluie jaune, il est où ?
marc~ Oh non ! J'avais étendu le linge !
lea+ Tant pis pour ma coiffure. Je danse !
bruno+ Rentrez les chaises ! Et les clients !
nadia+ C'est que de l'eau ! On va pas fondre !
sami~ La livraison va être un peu humide.
firmin+ Colette, ouvre la carte ! On s'abrite dessous !
colette~ On avait dit : des vacances au soleil.
bruno? @toulouse La pluie ? À Toulouse ? Vite, une photo !
gaston+ @paris Paris sous la pluie. On s'y fait.`);
solos('nuit', `
odette+ Bonsoir ! Moi, je commence ma journée.
gaston~ Normalement, à cette heure-ci, je dors.
lea+ @sec Regarde la lune ! On dirait un croissant.
sami+ Une dernière livraison, et au lit !
claire~ Chut ! La rue dort.
marc~ J'ai sorti le chien. Il dort debout.
tom+ J'ai même pas peur du noir ! Enfin, un peu.
zoe+ @sec Je compte les étoiles. J'en suis à deux.
bruno+ Bonsoir ! On va bientôt fermer la rue !
nadia+ Bonne nuit ! Rêvez de chocolat !
firmin~ On a perdu l'hôtel. Il était là, ce matin.
colette+ La nuit, on se perd aussi. Mais c'est joli.
zoe+ @paris @sec La tour Eiffel a mis ses paillettes !
nadia+ @toulouse @sec La brique est encore chaude, touchez !`);
solos('cri', `
bruno+ Approchez ! Elles sont belles, mes tomates !
nadia+ Allez ! Qui veut sa salade ?
bruno+ Deux melons, et je vous chante une chanson !
nadia+ Un bouquet, et tout est pardonné !
bruno~ Trois melons, et j'arrête de chanter !
nadia+ Goûtez ! Ça coûte rien, et ça fait du bien !
bruno+ Fromage bien élevé ! Il dit bonjour tout seul !
nadia+ Mes pêches ont meilleure mine que moi !
bruno+ @paris Le radis de Paris ! Petit, mais bavard !
nadia+ @toulouse Allez, les violettes ! La ville rose en bonbon !`);

// ================================================================ fonctions pures

export const CLIP_BY_ID = Object.fromEntries(CLIPS.map((c) => [c.id, c]));
export const TALK_BY_ID = Object.fromEntries(TALKS.map((t) => [t.id, t]));
const inTalk = new Set(TALKS.flatMap((t) => t.turns.map((u) => u.clip)));
/** Répliques isolées (celles qui n'appartiennent à aucune conversation). */
export const SOLOS = CLIPS.filter((c) => !inTalk.has(c.id));

/** Conditions du moment, pour `ctx.now` : whenTags({ hour, rain }) -> ['jour' | 'nuit', 'pluie' | 'sec']. */
export function whenTags({ hour, rain } = {}) {
  const day = typeof hour !== 'number' || (hour >= 6.5 && hour <= 20.5);   // mêmes bornes que voices.js
  return [day ? 'jour' : 'nuit', rain ? 'pluie' : 'sec'];
}

/** Durée estimée d'une phrase (s), sans mesure : environ 15 caractères par seconde au débit 1, plus les respirations. */
export function clipSeconds(clip) {
  const s = clip.text, v = VOICE_BY_ID[clip.voice], stops = (s.match(/[.!?,:…]+(?=\s)/g) || []).length;
  return (0.2 + s.length / 15 + stops * 0.14) / ((v && v.rate) || 1);
}
/** Durée estimée d'une conversation, silences compris (s). */
export function talkSeconds(t) {
  return t.turns.reduce((n, u, i) => n + clipSeconds(CLIP_BY_ID[u.clip]) + (i ? u.wait ?? TURN_GAP : 0), 0);
}
/** Conversation prête à jouer : [{ role, clip (objet), voice, wait }]. */
export function talkTurns(t) {
  return t.turns.map((u, i) => { const c = CLIP_BY_ID[u.clip]; return { role: u.role, clip: c, voice: c.voice, wait: i ? u.wait ?? TURN_GAP : 0 }; });
}

/** Mémoire de ce qui a été dit, du plus ancien au plus récent (sérialisable). */
export const createMemory = () => ({ talks: [], clips: [] });
/** Note une conversation ou une réplique COMMENCÉE ; la rend. */
export function remember(memory, item) {
  const list = item.turns ? memory.talks : memory.clips, i = list.indexOf(item.id);
  if (i >= 0) list.splice(i, 1);
  list.push(item.id);
  return item;
}

const fits = (o, ctx) => (!o.city || o.city === ctx.city) && (!o.when || (!!ctx.now && o.when.every((w) => ctx.now.includes(w))));
const sceneOk = (o, scenes) => !scenes || (Array.isArray(scenes) ? scenes.includes(o.scene) || (!!o.also && scenes.includes(o.also)) : o.scene === scenes || (!!o.also && o.also === scenes));
export const groupOf = (age) => (age < 18 ? 'enfant' : age < 30 ? 'jeune' : age <= 60 ? 'adulte' : 'aine');

// Tirage pondéré : ce qui est propre à la ville, à l'heure ou au temps qu'il fait passe plus souvent.
function draw(list, rand) {
  const w = (o) => (o.city ? 2 : 1) * (o.when ? 2 : 1);
  let r = rand() * list.reduce((n, o) => n + w(o), 0);
  for (const o of list) if ((r -= w(o)) < 0) return o;
  return list[list.length - 1] || null;
}
// Jamais entendu d'abord ; quand tout l'a été, on repart des plus anciens (jamais de la moitié la plus récente).
function freshest(list, said) {
  const fresh = list.filter((o) => !said.includes(o.id));
  if (fresh.length) return fresh;
  const old = [...list].sort((p, q) => said.indexOf(p.id) - said.indexOf(q.id));
  return old.slice(0, Math.max(1, Math.ceil(old.length / 2)));
}

/** Conversations possibles. ctx : { city, now: whenTags(…), scene: nom ou liste, max: nombre de personnes présentes, accept?: filtre }. */
export function talksFor(ctx) {
  return TALKS.filter((t) => sceneOk(t, ctx.scene) && fits(t, ctx) && (!ctx.max || Object.keys(t.cast).length <= ctx.max) && (!ctx.accept || ctx.accept(t)));
}
/**
 * Choisit la prochaine conversation, ou null. Ne modifie pas la mémoire : appeler remember() quand elle commence.
 * Aucune redite tant qu'il reste de l'inédit ; les épisodes d'un gag sortent dans l'ordre (`after`) et jamais deux fois
 * de suite ; on évite aussi de reprendre les mêmes voix que la conversation précédente.
 */
export function pickTalk(ctx, memory, rand = Math.random) {
  const pool = talksFor(ctx).filter((t) => !t.after || memory.talks.includes(t.after));
  if (!pool.length) return null;
  let list = freshest(pool, memory.talks);
  const last = memory.talks.slice(-3).map((id) => TALK_BY_ID[id]).filter(Boolean), prev = last[last.length - 1];
  const keep = (f) => { const l = list.filter(f); if (l.length) list = l; };
  if (prev) keep((t) => t.id !== prev.id);
  keep((t) => !t.gag || !last.some((p) => p.gag === t.gag));
  if (prev) { const v = Object.values(prev.cast); keep((t) => !Object.values(t.cast).some((x) => v.includes(x))); }
  return draw(list, rand);
}
/**
 * Choisit une réplique isolée de `scene`, ou null. ctx : { city, now, gender, age } ; le genre et l'âge de qui parle sont
 * respectés s'ils sont donnés, avec repli sur le genre seul, jamais sur l'autre genre.
 */
export function pickClip(scene, ctx, memory, rand = Math.random) {
  let list = SOLOS.filter((c) => c.scene === scene && fits(c, ctx) && (!ctx.gender || VOICE_BY_ID[c.voice].gender === ctx.gender));
  if (!list.length) return null;
  if (typeof ctx.age === 'number') { const g = groupOf(ctx.age), l = list.filter((c) => VOICE_BY_ID[c.voice].group === g); if (l.length) list = l; }
  return draw(freshest(list, memory.clips), rand);
}

/** Personnage vocal STABLE d'un passant quelconque (répliques de lines.js) : même { gender, age, seed }, même voix. */
export function voiceFor({ gender, age, seed = 0 } = {}) {
  let list = VOICES.filter((v) => !gender || v.gender === gender);
  if (!list.length) list = VOICES;
  if (typeof age === 'number') { const g = groupOf(age), l = list.filter((v) => v.group === g), near = l.filter((v) => Math.abs(v.age - age) <= 22); if (near.length) list = near; else if (l.length) list = l; }
  else list = list.filter((v) => v.group !== 'enfant');
  return list[Math.abs(Math.trunc(seed) || 0) % list.length].id;
}

/**
 * Texte tel qu'il faut le donner à la voix : variables {voiture} et {pseudo} remplacées (null si l'une manque), espaces
 * ordinaires, sigles épelés, pseudo rendu prononçable. Le texte affiché dans la bulle reste l'original.
 */
export function speakable(text, vars) {
  let miss = false;
  let s = String(text).replace(/\{(\w+)\}/g, (m, k) => {
    const v = vars && vars[k];
    if (v == null || v === '') { miss = true; return ''; }
    return k === 'pseudo' ? String(v).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/(\p{L})(?=\p{N})|(\p{N})(?=\p{L})/gu, '$& ').trim() || 'champion' : String(v);
  });
  if (miss) return null;
  s = s.replace(/\bPV\b/g, 'pévé').replace(/\bGT\b/g, 'gé té').replace(/\.\.\./g, '…').replace(/[«»"]/g, '');
  return s.replace(/[\s\u00a0\u202f]+/g, ' ').trim();
}

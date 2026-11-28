import { prisma } from "@/lib/prisma";
import { after } from "next/server";
import { notifyBureauNewsPublished, resolveSystemAuthorId } from "@/lib/socialAnnounce";
import { pruneOldPublishedNews } from "@/lib/contentPruning";

/**
 * Recalcule le classement (table `Ranking`, dérivée) d'une saison à partir
 * de tous les `Result` enregistrés sur les manches de cette saison.
 *
 * Respecte la configuration de la saison (`RankingConfig`) :
 * - `nbRoundsCounted` : si défini, seuls les N meilleurs résultats comptent.
 * - `tieBreakRule` : "nb_victoires" départage par nombre de 1res places.
 */
export async function recalculateRanking(seasonId: string) {
  const config = await prisma.rankingConfig.findUnique({ where: { seasonId } });

  // Le Sit&Go (RoundFormat.SITNGO) a son propre classement parallèle (voir
  // SitngoRanking / recalculateSitngoRanking ci-dessous) : ses Result sont
  // exclus d'ici pour ne jamais se mélanger au classement général MTT/
  // Deepstack (CFEPA, lui, n'a simplement jamais de Result — voir
  // app/admin/resultats/page.tsx).
  const results = await prisma.result.findMany({
    where: { round: { seasonId, format: { not: "SITNGO" } } },
    include: { round: true },
  });

  const byMember = new Map<string, typeof results>();
  for (const r of results) {
    const list = byMember.get(r.memberId) ?? [];
    list.push(r);
    byMember.set(r.memberId, list);
  }

  const nbRoundsCounted = config?.nbRoundsCounted ?? null;

  for (const [memberId, memberResults] of byMember) {
    const sorted = [...memberResults].sort((a, b) => b.points - a.points);
    const counted = nbRoundsCounted ? sorted.slice(0, nbRoundsCounted) : sorted;

    const totalPoints = counted.reduce((sum, r) => sum + r.points, 0);
    const participations = memberResults.length;
    const wins = memberResults.filter((r) => r.position === 1).length;
    const podiums = memberResults.filter((r) => r.position <= 3).length;
    // Table finale = terminer 10e place ou mieux (convention du club) —
    // même principe cumulatif que wins/podiums, pas limité aux N meilleurs
    // résultats. Voir Ranking.tablesFinales (prisma/schema.prisma).
    const tablesFinales = memberResults.filter((r) => r.position <= 10).length;
    // Cumul de la saison, comme wins/podiums — pas limité aux N meilleurs
    // résultats (les kills sont un total de performance, pas un score).
    const totalKills = memberResults.reduce((sum, r) => sum + r.kills, 0);
    // Idem pour le bonus "chasseur de champion" (voir syncPositionsFromBusts) —
    // déjà inclus dans totalPoints, affiché à part sur le classement.
    const totalBonusPoints = memberResults.reduce((sum, r) => sum + r.bonusPoints, 0);
    const best = memberResults.reduce(
      (best, r) => (best === null || r.position < best ? r.position : best),
      null as number | null
    );

    await prisma.ranking.upsert({
      where: { seasonId_memberId: { seasonId, memberId } },
      update: {
        totalPoints,
        participations,
        wins,
        podiums,
        tablesFinales,
        totalKills,
        totalBonusPoints,
        bestResult: best ? `${best}${best === 1 ? "er" : "e"}` : null,
      },
      create: {
        seasonId,
        memberId,
        totalPoints,
        participations,
        wins,
        podiums,
        tablesFinales,
        totalKills,
        totalBonusPoints,
        bestResult: best ? `${best}${best === 1 ? "er" : "e"}` : null,
      },
    });
  }

  // Tenu à jour dans la foulée à chaque appel de recalculateRanking (lui-
  // même déclenché à chaque bust saisi ou supprimé, voir /api/admin/busts) :
  // ainsi le classement Sit&Go reste synchronisé sans qu'aucun appelant
  // n'ait besoin de connaître son existence ni d'appeler une deuxième
  // fonction séparément.
  await recalculateSitngoRanking(seasonId);
}

/**
 * Recalcule le classement parallèle dédié au Sit&Go (table `SitngoRanking`,
 * dérivée) — même logique que recalculateRanking ci-dessus, mais à partir
 * des seuls `Result` des manches de format SITNGO. Jamais appelée à la
 * place de recalculateRanking : toujours en plus (voir l'appel en fin de
 * cette dernière), pour que les deux classements restent synchronisés
 * ensemble à chaque bust saisi ou supprimé, quel que soit le format de la
 * manche concernée.
 */
export async function recalculateSitngoRanking(seasonId: string) {
  const config = await prisma.rankingConfig.findUnique({ where: { seasonId } });

  const results = await prisma.result.findMany({
    where: { round: { seasonId, format: "SITNGO" } },
    include: { round: true },
  });

  const byMember = new Map<string, typeof results>();
  for (const r of results) {
    const list = byMember.get(r.memberId) ?? [];
    list.push(r);
    byMember.set(r.memberId, list);
  }

  const nbRoundsCounted = config?.nbRoundsCounted ?? null;

  for (const [memberId, memberResults] of byMember) {
    const sorted = [...memberResults].sort((a, b) => b.points - a.points);
    const counted = nbRoundsCounted ? sorted.slice(0, nbRoundsCounted) : sorted;

    const totalPoints = counted.reduce((sum, r) => sum + r.points, 0);
    const participations = memberResults.length;
    const wins = memberResults.filter((r) => r.position === 1).length;
    const podiums = memberResults.filter((r) => r.position <= 3).length;
    const tablesFinales = memberResults.filter((r) => r.position <= 10).length;
    const totalKills = memberResults.reduce((sum, r) => sum + r.kills, 0);
    const totalBonusPoints = memberResults.reduce((sum, r) => sum + r.bonusPoints, 0);
    const best = memberResults.reduce(
      (best, r) => (best === null || r.position < best ? r.position : best),
      null as number | null
    );

    await prisma.sitngoRanking.upsert({
      where: { seasonId_memberId: { seasonId, memberId } },
      update: {
        totalPoints,
        participations,
        wins,
        podiums,
        tablesFinales,
        totalKills,
        totalBonusPoints,
        bestResult: best ? `${best}${best === 1 ? "er" : "e"}` : null,
      },
      create: {
        seasonId,
        memberId,
        totalPoints,
        participations,
        wins,
        podiums,
        tablesFinales,
        totalKills,
        totalBonusPoints,
        bestResult: best ? `${best}${best === 1 ? "er" : "e"}` : null,
      },
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Manches groupées (Round.groupId) : un tournoi joué sur plusieurs soirées
// (ex. un Deepstack en Day 1 / Day 2) ne doit produire qu'UN SEUL classement
// combiné. Convention : au sein d'un groupe, la manche à la date la plus
// récente est la manche "canonique" — c'est la SEULE à porter des `Result`.
// Les busts (RoundBust), eux, restent attachés à la manche où ils ont
// réellement eu lieu (Day 1 pour les busts du Day 1, Day 2 pour ceux du
// Day 2) ; syncPositionsFromBusts / syncKillsFromBusts commencent donc par
// résoudre tout le groupe avant de recalculer, et n'écrivent jamais que sur
// la manche canonique.
type GroupInfo = {
  roundIds: string[];
  canonicalId: string;
};

export async function resolveGroup(round: { id: string; groupId: string | null; seasonId: string }): Promise<GroupInfo> {
  if (!round.groupId) {
    return { roundIds: [round.id], canonicalId: round.id };
  }
  const siblings = await prisma.round.findMany({
    where: { groupId: round.groupId, seasonId: round.seasonId },
    select: { id: true, date: true },
  });
  const roundIds = siblings.map((r) => r.id);
  const canonical = siblings.reduce((latest, r) => (r.date > latest.date ? r : latest), siblings[0]);
  return { roundIds, canonicalId: canonical.id };
}

/**
 * Éligibilité à l'inscription à un Sit&Go (RoundFormat.SITNGO) — voir
 * Round.linkedDeepstackRoundId : un membre n'est éligible QUE s'il n'est
 * pas actuellement engagé dans le Deepstack lié, c'est-à-dire s'il n'y est
 * jamais inscrit, ou s'il en a déjà été éliminé (présent dans RoundBust).
 * Un Deepstack sur Day 1/Day 2 (Round.groupId) ne redemande pas
 * d'inscription pour le Day 2 (les survivants du Day 1 y sont reconduits
 * automatiquement — voir app/calendrier/page.tsx, isContinuationDay) : on
 * regarde donc TOUT le groupe (Day 1 + Day 2 via resolveGroup), pas
 * seulement la manche liée elle-même. Utilisée par
 * /api/admin/round-registrations pour refuser l'inscription d'un joueur
 * encore en lice, et par app/calendrier/manche/[id]/page.tsx pour ne
 * proposer que les membres éligibles dans le panneau d'inscription.
 */
export async function isEligibleForSitngo(memberId: string, linkedDeepstackRoundId: string): Promise<boolean> {
  const deepstackRound = await prisma.round.findUnique({
    where: { id: linkedDeepstackRoundId },
    select: { id: true, groupId: true, seasonId: true },
  });
  if (!deepstackRound) return true;

  const { roundIds } = await resolveGroup(deepstackRound);

  const [registration, bust] = await Promise.all([
    prisma.roundRegistration.findFirst({
      where: { roundId: { in: roundIds }, memberId, status: "INSCRIT" },
      select: { id: true },
    }),
    prisma.roundBust.findFirst({
      where: { roundId: { in: roundIds }, bustedMemberId: memberId },
      select: { id: true },
    }),
  ]);

  // Actuellement engagé dans le Deepstack = inscrit ET pas encore busté.
  return !(registration && !bust);
}

/**
 * Qualification au Day 2 d'un Deepstack groupé (voir Round.groupId) — à
 * l'inverse d'isEligibleForSitngo ci-dessus : un membre n'est qualifié que
 * s'il EST inscrit (statut INSCRIT) à une manche du groupe (en pratique le
 * Day 1, ou déjà le Day 2 lui-même) ET qu'il n'a pas été éliminé (présent
 * dans RoundBust) sur une manche du groupe. Aucune inscription en ligne au
 * Day 2 n'existe (voir app/calendrier/page.tsx, isContinuationDay) : seul
 * le bureau/responsable/admin y ajoute les qualifiés, un par un, depuis
 * components/AdminRegisterPanel.tsx — jamais un joueur quelconque. Pour une
 * manche qui n'est pas un Day 2 (manche seule, ou Day 1 lui-même), retourne
 * toujours true : aucune restriction à l'ajout manuel dans ce cas. Utilisée
 * par /api/admin/round-registrations (POST) pour refuser l'ajout d'un
 * joueur non qualifié, et par app/calendrier/manche/[id]/page.tsx pour ne
 * proposer que les joueurs qualifiés dans le panneau d'ajout.
 */
export async function isQualifiedForDeepstackDay2(memberId: string, roundId: string): Promise<boolean> {
  const round = await prisma.round.findUnique({
    where: { id: roundId },
    select: { id: true, groupId: true, seasonId: true, format: true },
  });
  if (!round || round.format !== "DEEPSTACK" || !round.groupId) return true;

  const siblings = await prisma.round.findMany({
    where: { groupId: round.groupId, seasonId: round.seasonId },
    select: { id: true, date: true },
    orderBy: { date: "asc" },
  });
  // Manche la plus ancienne du groupe (Day 1) : pas de restriction, c'est
  // là que l'ajout libre d'un joueur présent reste possible.
  if (siblings.length === 0 || siblings[0].id === round.id) return true;

  const roundIds = siblings.map((s) => s.id);
  const [registration, bust] = await Promise.all([
    prisma.roundRegistration.findFirst({
      where: { roundId: { in: roundIds }, memberId, status: "INSCRIT" },
      select: { id: true },
    }),
    prisma.roundBust.findFirst({
      where: { roundId: { in: roundIds }, bustedMemberId: memberId },
      select: { id: true },
    }),
  ]);

  return !!registration && !bust;
}

/**
 * Barème réel du club : dépend à la fois du format de la manche (MTT vs
 * Deepstack ont des grilles différentes) et du nombre de participants (plus
 * il y en a, plus les premières places rapportent) — voir
 * RankingConfig.pointsTable dans prisma/schema.prisma pour la forme exacte.
 * Retourne 0 si le format, l'effectif ou la place ne sont pas couverts par
 * le barème (ex. barème pas encore configuré, ou effectif inhabituel).
 */
function pointsForPosition(
  pointsTable: unknown,
  format: string,
  participantCount: number,
  position: number
): number {
  const table = pointsTable as Record<string, Record<string, Record<string, number>>> | null;
  const byParticipants = table?.[format]?.[String(participantCount)];
  return byParticipants?.[String(position)] ?? 0;
}

/**
 * Recalcule Result.kills pour tous les joueurs d'une manche (ou, pour une
 * manche groupée, de tout le groupe) à partir du journal de busts
 * (RoundBust) — voir /api/admin/busts. Dès qu'au moins un bust est
 * enregistré, ce journal fait autorité sur les kills : chaque Result.kills
 * existant (sur la manche canonique du groupe) est remplacé par le nombre de
 * fois où ce membre apparaît comme killer parmi les busts du groupe entier
 * (0 si aucune). Si le groupe n'a aucun bust enregistré, les Result
 * existants ne sont pas touchés.
 */
export async function syncKillsFromBusts(roundId: string) {
  const round = await prisma.round.findUnique({
    where: { id: roundId },
    select: { id: true, groupId: true, seasonId: true },
  });
  if (!round) return;
  const { roundIds, canonicalId } = await resolveGroup(round);

  const busts = await prisma.roundBust.findMany({ where: { roundId: { in: roundIds } } });
  if (busts.length === 0) return;

  const killTally = new Map<string, number>();
  for (const b of busts) {
    if (!b.killerMemberId) continue;
    killTally.set(b.killerMemberId, (killTally.get(b.killerMemberId) ?? 0) + 1);
  }

  const existingResults = await prisma.result.findMany({ where: { roundId: canonicalId } });
  for (const r of existingResults) {
    const kills = killTally.get(r.memberId) ?? 0;
    if (r.kills !== kills) {
      await prisma.result.update({ where: { id: r.id }, data: { kills } });
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Système de bounty "médaillons" du classement général (MTT + Deepstack)
// ─────────────────────────────────────────────────────────────────────────
//
// Règle officielle — document du bureau "Système de points – Bounty
// Champions" (reçu le 28/11/2026, REMPLACE toutes les versions précédentes
// de cette session, y compris le modèle "un seul champion en titre par
// format" codé juste avant celui-ci) :
//
//  - Chaque VICTOIRE en MTT ou en Deepstack crée un NOUVEAU médaillon pour
//    son vainqueur : MTT → médaillon Argent (5 pts), Deepstack → médaillon
//    Or (10 pts) — voir MEDALLION_VALUE.
//  - Les médaillons se CUMULENT sur un même joueur : s'il regagne une
//    manche sans avoir été éliminé entre-temps, il garde ses médaillons
//    précédents ET en reçoit un nouveau. Son bounty actif =
//    (médaillons MTT détenus × 5) + (médaillons Deepstack détenus × 10),
//    sans limite (plusieurs joueurs peuvent détenir des médaillons en même
//    temps, un même joueur peut en cumuler plusieurs).
//  - L'ABSENCE à une ou plusieurs manches suivantes ne retire JAMAIS un
//    médaillon : il reste actif indéfiniment tant que son détenteur n'est
//    pas personnellement éliminé.
//  - Un médaillon est commun aux DEUX formats : un titre gagné en MTT peut
//    être récupéré lors d'un Deepstack, et inversement (seule sa VALEUR
//    dépend du format où il a été gagné).
//  - Quand un joueur détenant un ou plusieurs médaillons est personnellement
//    BUSTÉ (dans une manche MTT ou Deepstack, peu importe laquelle) : le
//    busteur reçoit l'INTÉGRALITÉ des points de bounty du joueur éliminé
//    (somme de TOUS ses médaillons, toutes manches confondues), et le
//    joueur éliminé perd TOUS ses médaillons d'un coup. Le busteur ne
//    reçoit PAS de médaillon en échange — la capture de points ne génère
//    jamais de médaillon, seule une victoire en tournoi en crée un.
//  - Un médaillon fraîchement gagné sur une manche n'est capturable qu'à
//    PARTIR DE LA MANCHE SUIVANTE (son vainqueur ne peut pas se le faire
//    reprendre au sein de la manche où il vient de le gagner, puisqu'il
//    n'y est par définition pas busté).
//  - Le Sit&Go reste un système TOTALEMENT À PART (previousSitngoWinner,
//    plus bas), restreint à la saison en cours — jamais mélangé à ce
//    système de médaillons MTT/Deepstack.
const MEDALLION_VALUE = { MTT: 5, DEEPSTACK: 10 } as const;

// Bonus "chasseur de champion" du Sit&Go — système séparé, voir
// previousSitngoWinner plus bas : +5 pts pour qui élimine le vainqueur du
// Sit&Go précédent de la MÊME saison. Ne se cumule jamais avec le système
// de médaillons MTT/Deepstack ci-dessus (une manche n'a qu'un format).
const SITNGO_BUST_BONUS = 5;

type BountyHoldings = { mtt: number; deepstack: number };

function bountyPointsOf(h: BountyHoldings | undefined): number {
  if (!h) return 0;
  return h.mtt * MEDALLION_VALUE.MTT + h.deepstack * MEDALLION_VALUE.DEEPSTACK;
}

/**
 * Rejoue chronologiquement tout l'historique des manches MTT/Deepstack
 * (jamais Sit&Go, système indépendant — voir previousSitngoWinner) pour
 * reconstituer, juste AVANT la date indiquée, les médaillons actifs de
 * chaque joueur (voir le commentaire au-dessus de MEDALLION_VALUE pour la
 * règle complète : cumul illimité, capture totale à l'élimination,
 * nouveau médaillon capturable seulement à partir de la manche suivante).
 *
 * Fonction PARTAGÉE entre :
 *  - syncPositionsFromBusts (appelée avec la date de la manche en cours,
 *    pour savoir avec quels médaillons actifs chacun aborde cette manche,
 *    AVANT d'appliquer les busts de cette manche elle-même) ;
 *  - getCurrentGeneralBounty (appelée avec la date du jour, pour
 *    l'affichage sur /classement).
 *
 * Retourne une Map memberId → { mtt, deepstack } (nombre de médaillons de
 * chaque type actuellement détenus) ; aucune entrée pour un joueur sans
 * médaillon actif.
 */
async function walkBountyHistory(beforeDate: Date): Promise<Map<string, BountyHoldings>> {
  const rounds = await prisma.round.findMany({
    where: { format: { in: ["MTT", "DEEPSTACK"] }, date: { lt: beforeDate } },
    orderBy: [{ date: "asc" }, { number: "asc" }],
    select: { id: true, format: true },
  });

  const holdings = new Map<string, BountyHoldings>();
  if (rounds.length === 0) return holdings;

  const roundIds = rounds.map((r) => r.id);
  const [winners, busts] = await Promise.all([
    prisma.result.findMany({
      where: { roundId: { in: roundIds }, position: 1 },
      select: { roundId: true, memberId: true },
    }),
    prisma.roundBust.findMany({
      where: { roundId: { in: roundIds } },
      select: { roundId: true, bustedMemberId: true },
    }),
  ]);

  const winnerByRound = new Map(winners.map((w) => [w.roundId, w.memberId]));
  const bustsByRound = new Map<string, { bustedMemberId: string }[]>();
  for (const b of busts) {
    const list = bustsByRound.get(b.roundId) ?? [];
    list.push(b);
    bustsByRound.set(b.roundId, list);
  }

  for (const round of rounds) {
    const roundBusts = bustsByRound.get(round.id) ?? [];

    // 1) Captures : tout joueur busté dans cette manche perd l'intégralité
    //    de ses médaillons existants — état d'AVANT cette manche (un
    //    médaillon gagné ICI même n'est pas encore concerné, voir l'ajout
    //    du vainqueur plus bas, qui a volontairement lieu APRÈS ce bloc).
    for (const b of roundBusts) {
      const h = holdings.get(b.bustedMemberId);
      if (h && (h.mtt > 0 || h.deepstack > 0)) {
        holdings.set(b.bustedMemberId, { mtt: 0, deepstack: 0 });
      }
    }

    // 2) Le vainqueur de CETTE manche reçoit un nouveau médaillon, qui
    //    s'ajoute (cumul) à ceux qu'il détient déjà.
    const winnerId = winnerByRound.get(round.id);
    if (winnerId) {
      const h = holdings.get(winnerId) ?? { mtt: 0, deepstack: 0 };
      const next = { ...h };
      if (round.format === "MTT") next.mtt += 1;
      else next.deepstack += 1;
      holdings.set(winnerId, next);
    }
  }

  return holdings;
}

/**
 * Équivalent, pour le Sit&Go, de la notion de "détenteur en titre" — et
 * restreint à la saison indiquée (seasonId), contrairement au système de
 * médaillons MTT/Deepstack ci-dessus qui transmet le titre toutes saisons
 * confondues. Choix volontaire : le titre de champion Sit&Go en titre ne se
 * transmet PAS d'une saison à l'autre, uniquement entre Sit&Go de la même
 * saison. Retourne null pour le premier Sit&Go d'une saison (aucun champion
 * Sit&Go encore désigné cette saison-là) : personne ne touche alors ce
 * bonus sur cette manche.
 */
async function previousSitngoWinner(seasonId: string, beforeDate: Date): Promise<string | null> {
  const winner = await prisma.result.findFirst({
    where: { position: 1, round: { format: "SITNGO", seasonId, date: { lt: beforeDate } } },
    orderBy: { round: { date: "desc" } },
    select: { memberId: true },
  });
  return winner?.memberId ?? null;
}

/**
 * Recalcule Result.position ET Result.points pour toute une manche (ou, pour
 * une manche groupée — ex. Deepstack Day 1/Day 2 — pour tout le groupe à la
 * fois) à partir du journal de busts (RoundBust) — aucune place ni point ne
 * se saisit plus à la main (voir components/ResultsAdminPanel.tsx) : l'ordre
 * chronologique des busts, tous jours confondus, EST l'ordre d'élimination —
 * le premier bust enregistré prend la dernière place (n-ième), le suivant
 * l'avant-dernière, etc. Le seul participant jamais busté (parmi les
 * inscrits et les joueurs ajoutés manuellement, sur toutes les manches du
 * groupe) est automatiquement 1er dès qu'il ne reste plus que lui.
 *
 * Les points sont dérivés de la place, du format et de l'effectif via le
 * barème de la saison (RankingConfig.pointsTable) — voir pointsForPosition —
 * PLUS, pour MTT/Deepstack, les points de BOUNTY capturés sur les joueurs
 * bustés qui détenaient un ou plusieurs médaillons actifs (voir
 * walkBountyHistory ci-dessus pour la règle complète : cumul illimité,
 * capture totale des médaillons du joueur éliminé au profit du busteur, qui
 * ne reçoit que les points — jamais de médaillon en échange). Ce bonus
 * s'ajoute aux points du BUSTEUR, pas du busté — que le busteur termine
 * ensuite éliminé lui-même ou vainqueur de la manche.
 *
 * Le Sit&Go a sa propre variante de ce bonus, +5 pour qui élimine le
 * vainqueur du Sit&Go précédent — mais UNIQUEMENT parmi les Sit&Go de la
 * même saison (voir previousSitngoWinner) : contrairement au système de
 * médaillons MTT/Deepstack, le titre Sit&Go ne se transmet pas d'une saison
 * à l'autre. Les deux bonus ne se cumulent jamais : une manche SITNGO n'est
 * jamais éligible au bonus MTT/Deepstack (classement général), et vice
 * versa.
 *
 * Tous les Result du groupe sont écrits UNIQUEMENT sur la manche canonique
 * (la plus récente) : si une manche non canonique du groupe portait déjà des
 * Result d'un ancien calcul, ils sont supprimés ici pour éviter tout double
 * comptage dans recalculateRanking.
 *
 * Répercute aussi la place sur RoundBust.position (affichage du journal) —
 * voir /api/admin/busts.
 */
export async function syncPositionsFromBusts(roundId: string) {
  const round = await prisma.round.findUnique({
    where: { id: roundId },
    select: { id: true, seasonId: true, groupId: true, format: true },
  });
  if (!round) return;

  const { roundIds, canonicalId } = await resolveGroup(round);

  const [config, busts, registrations, results, canonicalRound, groupRoundDates] = await Promise.all([
    prisma.rankingConfig.findUnique({ where: { seasonId: round.seasonId } }),
    prisma.roundBust.findMany({ where: { roundId: { in: roundIds } }, orderBy: { createdAt: "asc" } }),
    prisma.roundRegistration.findMany({
      where: { roundId: { in: roundIds }, status: "INSCRIT" },
      select: { memberId: true },
    }),
    prisma.result.findMany({ where: { roundId: canonicalId }, select: { memberId: true } }),
    prisma.round.findUnique({
      where: { id: canonicalId },
      select: { date: true, status: true, number: true, label: true },
    }),
    prisma.round.findMany({ where: { id: { in: roundIds } }, select: { date: true } }),
  ]);

  const participantIds = new Set<string>([
    ...registrations.map((r) => r.memberId),
    ...results.map((r) => r.memberId),
    ...busts.map((b) => b.bustedMemberId),
  ]);
  const n = participantIds.size;
  if (n === 0) return;

  const tournamentDate = canonicalRound?.date ?? new Date();

  // Médaillons actifs de chacun juste AVANT cette manche (voir
  // walkBountyHistory ci-dessus) — jamais calculé pour le Sit&Go, qui a son
  // propre système indépendant (previousSitngoWinner).
  //
  // IMPORTANT (bug corrigé le 28/11/2026, repéré sur TITI/Tortue777 au
  // Deepstack 1) : pour une manche GROUPÉE (ex. Deepstack Day 1/Day 2, voir
  // resolveGroup), il faut calculer les médaillons d'AVANT le DÉBUT du
  // groupe (date du Day 1), jamais avant sa date canonique (Day 2, la plus
  // récente, utilisée ci-dessus pour tournamentDate). Sinon
  // walkBountyHistory(tournamentDate) — puisque la date du Day 1 est
  // antérieure à celle du Day 2 — traiterait le Day 1 comme une manche déjà
  // entièrement passée et en appliquerait la capture en interne (un bust du
  // Day 1 vide alors le compteur de médaillons de sa victime) AVANT même que
  // la boucle de bonus ci-dessous n'ait pu lire ce solde pour créditer le
  // busteur : le bust du Day 1 ne rapportait alors plus aucun point (constaté
  // sur TITI, qui avait busté Tortue777 — détenteur du médaillon MTT — lors
  // du Deepstack 1 Day 1, sans recevoir ses +5 points).
  const groupStartDate = groupRoundDates.reduce(
    (min, r) => (r.date < min ? r.date : min),
    groupRoundDates[0]?.date ?? tournamentDate
  );
  const [preRoundHoldings, previousSitngoWinnerId] = await Promise.all([
    round.format !== "SITNGO" ? walkBountyHistory(groupStartDate) : Promise.resolve(new Map<string, BountyHoldings>()),
    round.format === "SITNGO" ? previousSitngoWinner(round.seasonId, tournamentDate) : Promise.resolve(null),
  ]);

  // Bonus par busteur (killerMemberId), cumulé sur tous les busts de la
  // manche/du groupe — indépendant de la place où le busteur termine
  // lui-même, ajouté à ses points au moment de l'upsert de son propre Result
  // plus bas (que ce soit dans la boucle des éliminés ou dans la branche du
  // vainqueur). Les médaillons burstés eux-mêmes ne vont PAS au busteur
  // (voir walkBountyHistory) — seuls les points sont crédités ici.
  //
  // Sit&Go (RoundFormat.SITNGO) utilise sa propre variante du bonus (voir
  // previousSitngoWinner et le commentaire de fonction ci-dessus) — jamais
  // le bonus MTT/Deepstack, qui est une notion propre au classement général,
  // entièrement séparé du classement Sit&Go (corrigé le 17/10/2026, suite à
  // un bonus MTT/Deepstack erroné constaté sur le 1er Sit&Go de la saison ;
  // le bonus Sit&Go dédié a été ajouté dans la foulée).
  const bonusByMember = new Map<string, number>();
  if (round.format === "SITNGO") {
    for (const b of busts) {
      if (!b.killerMemberId) continue;
      if (previousSitngoWinnerId && b.bustedMemberId === previousSitngoWinnerId) {
        bonusByMember.set(b.killerMemberId, (bonusByMember.get(b.killerMemberId) ?? 0) + SITNGO_BUST_BONUS);
      }
    }
  } else {
    for (const b of busts) {
      if (!b.killerMemberId) continue;
      const bounty = bountyPointsOf(preRoundHoldings.get(b.bustedMemberId));
      if (bounty > 0) {
        bonusByMember.set(b.killerMemberId, (bonusByMember.get(b.killerMemberId) ?? 0) + bounty);
      }
    }
  }

  // Une manche non canonique du groupe ne doit jamais porter de Result —
  // voir le commentaire de fonction ci-dessus.
  const staleRoundIds = roundIds.filter((id) => id !== canonicalId);
  if (staleRoundIds.length > 0) {
    await prisma.result.deleteMany({ where: { roundId: { in: staleRoundIds } } });
  }

  for (let i = 0; i < busts.length; i++) {
    const position = n - i;
    const memberId = busts[i].bustedMemberId;
    const bonusPoints = bonusByMember.get(memberId) ?? 0;
    const points = pointsForPosition(config?.pointsTable, round.format, n, position) + bonusPoints;
    await prisma.roundBust.update({ where: { id: busts[i].id }, data: { position } });
    await prisma.result.upsert({
      where: { roundId_memberId: { roundId: canonicalId, memberId } },
      update: { position, points, bonusPoints },
      create: { roundId: canonicalId, memberId, position, points, bonusPoints, kills: 0 },
    });
  }

  // Un seul participant n'a jamais busté : c'est le vainqueur.
  if (busts.length === n - 1) {
    const bustedIds = new Set(busts.map((b) => b.bustedMemberId));
    const winnerId = [...participantIds].find((id) => !bustedIds.has(id));
    if (winnerId) {
      const bonusPoints = bonusByMember.get(winnerId) ?? 0;
      const points = pointsForPosition(config?.pointsTable, round.format, n, 1) + bonusPoints;
      await prisma.result.upsert({
        where: { roundId_memberId: { roundId: canonicalId, memberId: winnerId } },
        update: { position: 1, points, bonusPoints },
        create: { roundId: canonicalId, memberId: winnerId, position: 1, points, bonusPoints, kills: 0 },
      });

      // Dès que le vainqueur est connu, on considère la manche (et les
      // éventuelles manches sœurs du même groupe — Day 1/Day 2, voir
      // resolveGroup) comme TERMINEE : elle disparaît du calendrier des
      // manches à venir (app/calendrier, filtre notIn TERMINEE/ANNULEE) et
      // cesse d'être proposée comme "prochaine manche" sur l'accueil (voir
      // getNextRound, app/page.tsx, qui ne regarde que A_VENIR/
      // INSCRIPTIONS_OUVERTES) — ce qui réactive de fait l'inscription à la
      // manche suivante, sans autre code à écrire côté inscriptions.
      //
      // Idempotent : on ne le fait qu'une seule fois (jamais si déjà
      // TERMINEE, jamais si ANNULEE) pour ne pas republier l'annonce
      // ci-dessous à chaque correction ultérieure d'un bust sur une manche
      // déjà close.
      if (canonicalRound && canonicalRound.status !== "TERMINEE" && canonicalRound.status !== "ANNULEE") {
        await prisma.round.updateMany({
          where: { id: { in: roundIds } },
          data: { status: "TERMINEE" },
        });

        // Le 2e de la soirée est le dernier joueur busté (voir la boucle
        // ci-dessus : le premier bust enregistré prend la dernière place,
        // le dernier bust enregistré prend la 2e place puisqu'il ne reste
        // alors plus que le vainqueur).
        const runnerUpId = busts.length > 0 ? busts[busts.length - 1].bustedMemberId : null;

        const [winnerMember, runnerUpMember] = await Promise.all([
          prisma.member.findUnique({ where: { id: winnerId }, select: { nickname: true, publicResults: true } }),
          runnerUpId
            ? prisma.member.findUnique({
                where: { id: runnerUpId },
                select: { nickname: true, publicResults: true },
              })
            : Promise.resolve(null),
        ]);

        const roundLabel = canonicalRound.label ?? `Manche ${canonicalRound.number}`;
        const roundDateLabel = new Date(canonicalRound.date).toLocaleDateString("fr-FR", {
          day: "numeric",
          month: "long",
          year: "numeric",
        });

        // Même règle de confidentialité que partout ailleurs sur le site
        // (classement, "Killé par"...) : un pseudo n'est communiqué que si
        // le membre a choisi de rendre ses résultats publics.
        const winnerPublic = winnerMember?.publicResults ?? false;
        const runnerUpPublic = runnerUpMember?.publicResults ?? false;

        const title = winnerPublic
          ? `🏆 ${roundLabel} : victoire de ${winnerMember!.nickname}`
          : `🏆 ${roundLabel} terminée`;

        const bodyLines = [
          winnerPublic
            ? `${winnerMember!.nickname} remporte ${roundLabel} du ${roundDateLabel} !`
            : `${roundLabel} du ${roundDateLabel} est terminée !`,
          runnerUpMember
            ? runnerUpPublic
              ? `${runnerUpMember.nickname} termine 2e de la soirée.`
              : "Le 2e de la soirée a choisi de garder ses résultats privés."
            : null,
          "",
          "Résultats complets et classement à jour sur la page Classement du club.",
        ].filter((l): l is string => l !== null);

        // Best-effort : une actu manquante ne doit jamais faire échouer la
        // saisie du bust elle-même (voir /api/admin/busts).
        try {
          const authorId = await resolveSystemAuthorId();
          if (authorId) {
            const news = await prisma.news.create({
              data: {
                title,
                body: bodyLines.join("\n"),
                category: "RESULTATS",
                status: "PUBLIE",
                publishAt: new Date(),
                authorId,
              },
            });
            // Même mécanique que la publication manuelle d'une actu (voir
            // app/api/news/[id]/route.ts) : e-mail + sujet forum-bureau
            // prêts à relayer sur les réseaux, et purge des vieilles actus.
            after(() => notifyBureauNewsPublished({ id: news.id, title: news.title, body: news.body }));
            after(() => pruneOldPublishedNews());
          }
        } catch (err) {
          console.error("[syncPositionsFromBusts] échec de la publication de l'annonce de fin de manche", err);
        }
      }
    }
  }
}

/**
 * Évolution de la place au classement entre la dernière manche jouée et
 * celle d'avant, pour chaque membre — calculée à la volée à partir des
 * `Result` déjà enregistrés (pas de nouvel état à maintenir) : on recompose
 * le classement tel qu'il était juste avant la dernière manche (en excluant
 * ses résultats) et on le compare au classement actuel, avec la même règle
 * de "N meilleurs résultats" que `recalculateRanking`.
 *
 * Retourne une Map memberId → delta : positif si le membre a gagné des
 * places (flèche verte vers le haut), négatif s'il en a perdu (flèche rouge
 * vers le bas), absent si le membre n'était pas encore classé avant cette
 * dernière manche (ex. tout juste inscrit — pas d'évolution à afficher).
 */
export async function computeRankChanges(seasonId: string): Promise<Map<string, number>> {
  const config = await prisma.rankingConfig.findUnique({ where: { seasonId } });
  const nbRoundsCounted = config?.nbRoundsCounted ?? null;

  const results = await prisma.result.findMany({
    where: { round: { seasonId } },
    include: { round: true },
  });
  if (results.length === 0) return new Map();

  // Manche la plus récente ayant des résultats saisis (pas forcément déjà
  // marquée TERMINEE — on s'aligne sur ce que compte déjà recalculateRanking).
  const lastRound = results.reduce(
    (latest, r) => (!latest || r.round.date > latest.date ? r.round : latest),
    null as (typeof results)[number]["round"] | null
  )!;

  function totalsOf(rows: typeof results): Map<string, number> {
    const byMember = new Map<string, typeof results>();
    for (const r of rows) {
      const list = byMember.get(r.memberId) ?? [];
      list.push(r);
      byMember.set(r.memberId, list);
    }
    const totals = new Map<string, number>();
    for (const [memberId, memberResults] of byMember) {
      const sorted = [...memberResults].sort((a, b) => b.points - a.points);
      const counted = nbRoundsCounted ? sorted.slice(0, nbRoundsCounted) : sorted;
      totals.set(memberId, counted.reduce((sum, r) => sum + r.points, 0));
    }
    return totals;
  }

  function ranksOf(totals: Map<string, number>): Map<string, number> {
    const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    const ranks = new Map<string, number>();
    sorted.forEach(([memberId], idx) => ranks.set(memberId, idx + 1));
    return ranks;
  }

  const currentRanks = ranksOf(totalsOf(results));
  const previousRanks = ranksOf(totalsOf(results.filter((r) => r.roundId !== lastRound.id)));

  const changes = new Map<string, number>();
  for (const [memberId, currentRank] of currentRanks) {
    const previousRank = previousRanks.get(memberId);
    if (previousRank === undefined) continue;
    changes.set(memberId, previousRank - currentRank); // positif = a gagné des places
  }
  return changes;
}

/**
 * Médaillons ACTUELLEMENT actifs sur le classement GÉNÉRAL (MTT + Deepstack,
 * système de bounty cumulatif — voir le commentaire au-dessus de
 * MEDALLION_VALUE pour la règle complète) — jamais le Sit&Go, qui a son
 * propre titre indépendant (getCurrentSitngoBounty ci-dessous).
 *
 * Un joueur peut détenir plusieurs médaillons à la fois (y compris
 * plusieurs du même type, ex. 2 MTT + 1 Deepstack) : chaque type présent
 * donne UN label récapitulatif ("MTT ×2 (10 pts)"), pas un label répété par
 * médaillon — ×N apparaît seulement à partir du 2e médaillon du même type.
 *
 * Retourne une Map memberId → liste de labels, compatible avec le champ
 * `bounty` de RankingTableRow (voir components/RankingTable.tsx), qui
 * affiche déjà plusieurs labels joints par " & ".
 */
export async function getCurrentGeneralBounty(): Promise<Map<string, string[]>> {
  const holdings = await walkBountyHistory(new Date());
  const map = new Map<string, string[]>();
  for (const [memberId, h] of holdings) {
    const labels: string[] = [];
    if (h.mtt > 0) {
      const total = h.mtt * MEDALLION_VALUE.MTT;
      labels.push(h.mtt > 1 ? `MTT ×${h.mtt} (${total} pts)` : `MTT (${total} pts)`);
    }
    if (h.deepstack > 0) {
      const total = h.deepstack * MEDALLION_VALUE.DEEPSTACK;
      labels.push(h.deepstack > 1 ? `Deepstack ×${h.deepstack} (${total} pts)` : `Deepstack (${total} pts)`);
    }
    if (labels.length > 0) map.set(memberId, labels);
  }
  return map;
}

/**
 * Équivalent de getCurrentGeneralBounty ci-dessus, mais pour le Sit&Go —
 * à afficher UNIQUEMENT sur le tableau Sit&Go de /classement, jamais sur le
 * classement général (voir getCurrentGeneralBounty). Le titre Sit&Go ne se
 * transmet jamais au-delà de la saison en cours (voir previousSitngoWinner),
 * d'où le paramètre seasonId — à passer comme la saison ACTIVE, ou null si
 * aucune saison active (retourne alors une Map vide).
 *
 * Retourne une Map memberId → ["Sit&Go"] (au plus une entrée, un seul
 * champion Sit&Go en titre à la fois).
 */
export async function getCurrentSitngoBounty(seasonId: string | null): Promise<Map<string, string[]>> {
  if (!seasonId) return new Map();
  const sitngoWinnerId = await previousSitngoWinner(seasonId, new Date());
  return sitngoWinnerId ? new Map([[sitngoWinnerId, ["Sit&Go"]]]) : new Map();
}

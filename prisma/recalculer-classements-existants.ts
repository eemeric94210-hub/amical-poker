import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Script à usage unique : recalcule position/points/bonusPoints de TOUTES
 * les manches ayant déjà un journal de busts (RoundBust) enregistré, avec la
 * version ACTUELLE de la logique de classement (lib/ranking.ts) — y compris
 * le bonus de bounty MTT/Deepstack (voir walkBountyHistory ci-dessous).
 *
 * Relancé le 28/11/2026 suite à la réception, par le bureau, du document
 * officiel "Système de points – Bounty Champions", qui REMPLACE toutes les
 * versions précédentes de la règle (y compris le modèle "un seul champion
 * en titre par format" codé juste avant dans cette même session) :
 *
 *  - Chaque victoire en MTT ou Deepstack crée un NOUVEAU médaillon (5 ou 10
 *    pts) qui s'AJOUTE à ceux déjà détenus par son vainqueur — cumul
 *    illimité, aucun remplacement.
 *  - Un médaillon reste actif indéfiniment, absence comprise, jusqu'à ce que
 *    son détenteur soit personnellement busté (MTT ou Deepstack, peu
 *    importe lequel).
 *  - À ce moment-là, le busteur récupère l'INTÉGRALITÉ des points de bounty
 *    du joueur éliminé (somme de tous ses médaillons), qui perd tous ses
 *    médaillons d'un coup — mais le busteur ne reçoit PAS de médaillon en
 *    échange (seule une victoire en tournoi en crée un).
 *  - Un médaillon fraîchement gagné n'est capturable qu'à partir de la
 *    manche SUIVANTE.
 *
 * Ce recalcul applique cette règle à tout l'historique déjà joué.
 *
 * Pourquoi ce script est nécessaire : syncPositionsFromBusts ne se relance
 * automatiquement QUE quand un bust est ajouté, modifié ou supprimé pour une
 * manche donnée (voir app/api/admin/busts/route.ts). Toute manche dont les
 * busts ont été saisis AVANT un changement de règle garde donc des Result à
 * jour sur tout SAUF le bonus de bounty, qui reste figé sur l'ancienne règle
 * tant que personne ne re-touche un bust de cette manche.
 *
 * Ce script est sûr à relancer plusieurs fois : il ne fait que redériver
 * position/points/bonusPoints/kills à partir du journal de busts (source de
 * vérité), jamais d'ajout ni de duplication de points. Sert aussi à
 * répercuter toute correction du barème (RankingConfig.pointsTable, voir
 * prisma/ajouter-bareme-sitngo.ts) sur les manches déjà jouées.
 *
 * Logique dupliquée de lib/ranking.ts (comme les autres scripts prisma/*.ts
 * à usage unique, qui n'importent pas le code de l'app pour rester
 * indépendants des alias de chemin "@/") — à tenir à jour avec ce fichier si
 * la formule de points ou de bounty change à nouveau.
 *
 * IMPORTANT (corrigé le 17/10/2026) : le Sit&Go (RoundFormat.SITNGO) a son
 * propre classement parallèle (table SitngoRanking, voir
 * lib/ranking.ts/recalculateSitngoRanking) — ses Result doivent être
 * exclus du classement général (Ranking) et agrégés séparément. Une version
 * antérieure de ce script, écrite avant l'introduction du Sit&Go, mélangeait
 * les deux : la fonction recalculateRanking ci-dessous a été corrigée pour
 * exclure SITNGO, et recalculateSitngoRanking a été ajoutée.
 *
 * Usage : npx tsx prisma/recalculer-classements-existants.ts
 */

// ─────────────────────────────────────────────────────────────────────────
// Logique de classement (copie de lib/ranking.ts, version au 28/11/2026)
// ─────────────────────────────────────────────────────────────────────────

type GroupInfo = { roundIds: string[]; canonicalId: string };

async function resolveGroup(round: { id: string; groupId: string | null; seasonId: string }): Promise<GroupInfo> {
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

// Système de bounty "médaillons" MTT/Deepstack — copie de lib/ranking.ts
// (voir ce fichier pour la doc complète de la règle). Chaque victoire crée
// un nouveau médaillon qui s'ajoute à ceux déjà détenus par le vainqueur
// (cumul illimité) ; un médaillon reste actif tant que son détenteur n'est
// pas personnellement busté (absence sans effet) ; à la capture, le
// busteur reçoit l'intégralité des points de TOUS les médaillons du joueur
// éliminé, qui les perd tous d'un coup — le busteur ne reçoit jamais de
// médaillon en échange.
const MEDALLION_VALUE = { MTT: 5, DEEPSTACK: 10 } as const;

// Bonus Sit&Go — système séparé, voir previousSitngoWinner plus bas.
const SITNGO_BUST_BONUS = 5;

type BountyHoldings = { mtt: number; deepstack: number };

function bountyPointsOf(h: BountyHoldings | undefined): number {
  if (!h) return 0;
  return h.mtt * MEDALLION_VALUE.MTT + h.deepstack * MEDALLION_VALUE.DEEPSTACK;
}

// Copie de lib/ranking.ts/walkBountyHistory (voir ce fichier pour la doc
// complète) : rejoue chronologiquement les manches MTT/Deepstack pour
// reconstituer, juste avant la date indiquée, les médaillons actifs de
// chaque joueur.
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

    // 1) Captures, sur l'état d'AVANT cette manche.
    for (const b of roundBusts) {
      const h = holdings.get(b.bustedMemberId);
      if (h && (h.mtt > 0 || h.deepstack > 0)) {
        holdings.set(b.bustedMemberId, { mtt: 0, deepstack: 0 });
      }
    }

    // 2) Le vainqueur de cette manche reçoit un nouveau médaillon (cumul).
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

// Équivalent pour le Sit&Go, mais restreint à la saison indiquée — voir
// lib/ranking.ts, previousSitngoWinner : le titre Sit&Go ne se transmet pas
// d'une saison à l'autre, contrairement au système de médaillons MTT/
// Deepstack.
async function previousSitngoWinner(seasonId: string, beforeDate: Date): Promise<string | null> {
  const winner = await prisma.result.findFirst({
    where: { position: 1, round: { format: "SITNGO", seasonId, date: { lt: beforeDate } } },
    orderBy: { round: { date: "desc" } },
    select: { memberId: true },
  });
  return winner?.memberId ?? null;
}

async function syncPositionsFromBusts(roundId: string) {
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
    prisma.round.findUnique({ where: { id: canonicalId }, select: { date: true } }),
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

  // IMPORTANT (bug corrigé le 28/11/2026, repéré sur TITI/Tortue777 au
  // Deepstack 1 — voir lib/ranking.ts pour la doc complète) : pour une
  // manche groupée (Day 1/Day 2), les médaillons d'AVANT cette manche
  // doivent être calculés avant le DÉBUT du groupe (date du Day 1), jamais
  // avant sa date canonique (Day 2, la plus récente) — sinon
  // walkBountyHistory traiterait le Day 1 comme déjà entièrement passé et
  // en appliquerait la capture en interne avant que la boucle de bonus
  // ci-dessous ait pu créditer le busteur.
  const groupStartDate = groupRoundDates.reduce(
    (min, r) => (r.date < min ? r.date : min),
    groupRoundDates[0]?.date ?? tournamentDate
  );
  const [preRoundHoldings, previousSitngoWinnerId] = await Promise.all([
    round.format !== "SITNGO" ? walkBountyHistory(groupStartDate) : Promise.resolve(new Map<string, BountyHoldings>()),
    round.format === "SITNGO" ? previousSitngoWinner(round.seasonId, tournamentDate) : Promise.resolve(null),
  ]);

  // Sit&Go a sa propre variante du bonus (previousSitngoWinner, restreinte à
  // la saison en cours) — jamais le bonus MTT/Deepstack, propre au
  // classement général — voir lib/ranking.ts, syncPositionsFromBusts
  // (corrigé le 17/10/2026, suite à un bonus MTT/Deepstack erroné constaté
  // sur le 1er Sit&Go de la saison ; bonus Sit&Go dédié ajouté dans la
  // foulée). Côté MTT/Deepstack, le busteur récupère l'intégralité des
  // points de TOUS les médaillons du joueur éliminé (voir
  // walkBountyHistory ci-dessus — règle reprécisée le 28/11/2026 par le
  // document officiel du bureau, voir lib/ranking.ts).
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
    }
  }
}

async function syncKillsFromBusts(roundId: string) {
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

async function recalculateRanking(seasonId: string) {
  const config = await prisma.rankingConfig.findUnique({ where: { seasonId } });

  // Le Sit&Go a son propre classement parallèle (recalculateSitngoRanking
  // ci-dessous) : ses Result sont exclus d'ici pour ne jamais se mélanger
  // au classement général MTT/Deepstack — voir lib/ranking.ts,
  // recalculateRanking.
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
    // voir lib/ranking.ts, recalculateRanking / Ranking.tablesFinales.
    const tablesFinales = memberResults.filter((r) => r.position <= 10).length;
    const totalKills = memberResults.reduce((sum, r) => sum + r.kills, 0);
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
}

// Classement parallèle dédié au Sit&Go (table SitngoRanking) — même logique
// que recalculateRanking ci-dessus, mais à partir des seuls Result de
// format SITNGO. Voir lib/ranking.ts, recalculateSitngoRanking.
async function recalculateSitngoRanking(seasonId: string) {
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
// main
// ─────────────────────────────────────────────────────────────────────────

async function main() {
  const roundsWithBusts = await prisma.roundBust.findMany({
    distinct: ["roundId"],
    select: { roundId: true },
  });

  if (roundsWithBusts.length === 0) {
    console.log("ℹ️  Aucune manche avec un journal de busts — rien à recalculer.");
    return;
  }

  console.log(`🔄 ${roundsWithBusts.length} manche(s) avec busts trouvée(s) — recalcul en cours…`);

  const touchedSeasonIds = new Set<string>();

  for (const { roundId } of roundsWithBusts) {
    const round = await prisma.round.findUnique({ where: { id: roundId }, select: { seasonId: true, label: true, number: true } });
    if (!round) continue;
    await syncPositionsFromBusts(roundId);
    await syncKillsFromBusts(roundId);
    touchedSeasonIds.add(round.seasonId);
    console.log(`   ✅ Manche ${round.number}${round.label ? ` (${round.label})` : ""} recalculée.`);
  }

  for (const seasonId of touchedSeasonIds) {
    await recalculateRanking(seasonId);
    await recalculateSitngoRanking(seasonId);
  }
  console.log(`✅ Classement général (Ranking) et classement Sit&Go (SitngoRanking) recalculés pour ${touchedSeasonIds.size} saison(s).`);

  console.log("\n🎉 Script terminé — barème à jour, bounty médaillons MTT/Deepstack et classements Sit&Go/général synchronisés partout.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

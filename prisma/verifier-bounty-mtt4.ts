import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Script de VÉRIFICATION (lecture seule, aucune écriture) demandé après un
 * doute sur le médaillon bounty du classement général : pourquoi GULP
 * l'affichait alors que c'est JPL qui a gagné "MTT 4" et n'a pas encore été
 * busté par un autre joueur depuis.
 *
 * Ce script :
 *  1. Retrouve la manche "MTT 4" et son vainqueur (Result.position === 1).
 *  2. Retrouve qui était champion MTT en titre JUSTE AVANT cette manche
 *     (même logique que previousFormatWinner dans lib/ranking.ts) — celui
 *     qui avait donc un bounty sur la tête en arrivant à "MTT 4".
 *  3. Retrouve, dans le journal de busts de "MTT 4", qui a busté ce
 *     champion sortant, et vérifie que ce busteur a bien reçu le bonus
 *     "chasseur de champion" (+5 MTT, voir CHAMPION_BUST_BONUS) sur son
 *     Result de cette manche.
 *  4. Affiche, avec la logique ACTUELLE (après séparation du bounty
 *     Sit&Go du classement général), qui détient AUJOURD'HUI le bounty MTT,
 *     Deepstack et Sit&Go (saison active) — pour confirmer que c'est bien
 *     JPL qui ressort pour MTT, et non GULP.
 *
 * Usage : npx tsx prisma/verifier-bounty-mtt4.ts
 */

async function main() {
  // ── 1. La manche "MTT 4" et son vainqueur ───────────────────────────
  const candidates = await prisma.round.findMany({
    where: { format: "MTT" },
    select: { id: true, number: true, label: true, date: true, seasonId: true },
  });
  const mtt4 = candidates.find((r) => (r.label ?? "").toLowerCase().replace(/\s+/g, "") === "mtt4");

  if (!mtt4) {
    console.log('❌ Aucune manche MTT avec le label "MTT 4" trouvée. Manches MTT existantes :');
    for (const c of candidates) console.log(`   - ${c.label ?? `Manche ${c.number}`} (${c.date.toISOString().slice(0, 10)})`);
    return;
  }

  const winnerResult = await prisma.result.findFirst({
    where: { roundId: mtt4.id, position: 1 },
    include: { member: { select: { nickname: true } } },
  });

  console.log(`📋 Manche "${mtt4.label}" jouée le ${mtt4.date.toISOString().slice(0, 10)}.`);
  console.log(
    winnerResult
      ? `   Vainqueur enregistré : ${winnerResult.member.nickname} (bonusPoints: ${winnerResult.bonusPoints}, points: ${winnerResult.points})`
      : "   ⚠️  Aucun vainqueur (Result position 1) enregistré pour cette manche."
  );

  // ── 2. Champion MTT en titre juste avant "MTT 4" ────────────────────
  const previousChampionResult = await prisma.result.findFirst({
    where: { position: 1, round: { format: "MTT", date: { lt: mtt4.date } } },
    orderBy: { round: { date: "desc" } },
    include: { member: { select: { nickname: true } }, round: { select: { label: true, number: true, date: true } } },
  });

  if (!previousChampionResult) {
    console.log("\nℹ️  Aucun champion MTT en titre avant cette manche (première manche MTT de l'historique) — rien à vérifier côté bonus.");
  } else {
    const previousChampionId = previousChampionResult.memberId;
    console.log(
      `\n👑 Champion MTT en titre juste avant "MTT 4" : ${previousChampionResult.member.nickname} (gagnant de "${previousChampionResult.round.label ?? `Manche ${previousChampionResult.round.number}`}").`
    );

    // ── 3. Qui a busté ce champion sortant dans "MTT 4" ? ─────────────
    const bustOfChampion = await prisma.roundBust.findFirst({
      where: { roundId: mtt4.id, bustedMemberId: previousChampionId },
      include: { killerMember: { select: { nickname: true } } },
    });

    if (!bustOfChampion) {
      console.log(
        `   ⚠️  Aucun bust de ${previousChampionResult.member.nickname} trouvé dans le journal de "MTT 4" — soit il n'y a pas joué, soit il en est resté vainqueur (dans ce cas il serait toujours champion, pas JPL).`
      );
    } else if (!bustOfChampion.killerMemberId || !bustOfChampion.killerMember) {
      console.log(
        `   ⚠️  ${previousChampionResult.member.nickname} a bien été busté dans "MTT 4", mais sans busteur identifié (bust saisi sans killer) — bonus non vérifiable.`
      );
    } else {
      const killerResult = await prisma.result.findUnique({
        where: { roundId_memberId: { roundId: mtt4.id, memberId: bustOfChampion.killerMemberId } },
        include: { member: { select: { nickname: true } } },
      });
      console.log(
        `   Busté par : ${bustOfChampion.killerMember.nickname}.`
      );
      if (!killerResult) {
        console.log(`   ❌ Pas de Result retrouvé pour ${bustOfChampion.killerMember.nickname} sur cette manche — bonus non vérifiable.`);
      } else {
        const gotBonus = killerResult.bonusPoints >= 5;
        console.log(
          `   ${gotBonus ? "✅" : "❌"} bonusPoints de ${killerResult.member.nickname} sur "MTT 4" : ${killerResult.bonusPoints} (points totaux manche : ${killerResult.points}) — ${
            gotBonus
              ? "le bonus chasseur de champion (+5 MTT, éventuellement +10 de plus s'il a aussi busté le champion Deepstack) a bien été crédité."
              : "le bonus chasseur de champion (+5 attendu) NE semble PAS avoir été crédité — à recalculer (voir prisma/recalculer-classements-existants.ts)."
          }`
        );
      }
    }
  }

  // ── 4. Qui détient le bounty aujourd'hui, avec la logique actuelle ──
  const now = new Date();
  const [currentMttChampion, currentDeepstackChampion] = await Promise.all([
    prisma.result.findFirst({
      where: { position: 1, round: { format: "MTT", date: { lt: now } } },
      orderBy: { round: { date: "desc" } },
      include: { member: { select: { nickname: true } } },
    }),
    prisma.result.findFirst({
      where: { position: 1, round: { format: "DEEPSTACK", date: { lt: now } } },
      orderBy: { round: { date: "desc" } },
      include: { member: { select: { nickname: true } } },
    }),
  ]);

  const activeSeason = await prisma.season.findFirst({ where: { isActive: true } });
  const currentSitngoChampion = activeSeason
    ? await prisma.result.findFirst({
        where: { position: 1, round: { format: "SITNGO", seasonId: activeSeason.id, date: { lt: now } } },
        orderBy: { round: { date: "desc" } },
        include: { member: { select: { nickname: true } } },
      })
    : null;

  console.log("\n🎯 Détenteurs actuels du bounty (après correction — chacun UNIQUEMENT sur son propre tableau) :");
  console.log(`   MTT (classement général)      : ${currentMttChampion?.member.nickname ?? "— (aucun)"}`);
  console.log(`   Deepstack (classement général) : ${currentDeepstackChampion?.member.nickname ?? "— (aucun)"}`);
  console.log(`   Sit&Go (classement Sit&Go)    : ${currentSitngoChampion?.member.nickname ?? "— (aucun)"}`);
}

main()
  .catch((e) => {
    console.error("Erreur :", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

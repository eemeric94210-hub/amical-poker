import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Script de DIAGNOSTIC (lecture seule, aucune écriture) pour "MTT 5 — Win
 * the Button" (27 novembre 2026) : le bureau indique que JPL n'a PAS joué
 * cette manche, mais les données actuelles (TITI crédité de +5 pts de bonus
 * "chasseur de champion", ce qui suppose qu'il a busté le champion MTT
 * sortant — JPL, vainqueur de MTT4) suggèrent qu'une saisie erronée dans le
 * journal des busts de MTT5 a enregistré JPL comme présent/busté alors
 * qu'il ne l'était pas.
 *
 * Affiche, pour MTT5 :
 *  - les inscriptions enregistrées (RoundRegistration) ;
 *  - le journal complet des busts (RoundBust), dans l'ordre chronologique
 *    de saisie, avec busté/busteur ;
 *  - si JPL apparaît n'importe où (inscrit, busté, ou busteur) ;
 *  - les Result actuels de la manche (position, points, bonus).
 *
 * Usage : npx tsx prisma/diagnostiquer-mtt5.ts
 */

async function main() {
  const candidates = await prisma.round.findMany({
    where: { format: "MTT" },
    select: { id: true, number: true, label: true, date: true, status: true },
  });
  const mtt5 = candidates.find((r) => (r.label ?? "").toLowerCase().replace(/\s+/g, "").includes("mtt5"));

  if (!mtt5) {
    console.log('❌ Aucune manche MTT avec un label contenant "MTT 5" trouvée. Manches MTT existantes :');
    for (const c of candidates) console.log(`   - ${c.label ?? `Manche ${c.number}`} (${c.date.toISOString().slice(0, 10)})`);
    return;
  }

  console.log(`📋 ${mtt5.label} — ${mtt5.date.toISOString().slice(0, 10)} — statut: ${mtt5.status} (id ${mtt5.id})\n`);

  const jpl = await prisma.member.findFirst({
    where: { nickname: { equals: "JPL", mode: "insensitive" } },
    select: { id: true, nickname: true },
  });
  if (!jpl) {
    console.log('⚠️  Aucun membre "JPL" trouvé en base — vérifier l\'orthographe exacte du pseudo.');
  }

  const [registrations, busts, results] = await Promise.all([
    prisma.roundRegistration.findMany({
      where: { roundId: mtt5.id },
      include: { member: { select: { nickname: true } } },
    }),
    prisma.roundBust.findMany({
      where: { roundId: mtt5.id },
      orderBy: { createdAt: "asc" },
      include: {
        bustedMember: { select: { nickname: true } },
        killerMember: { select: { nickname: true } },
      },
    }),
    prisma.result.findMany({
      where: { roundId: mtt5.id },
      include: { member: { select: { nickname: true } } },
      orderBy: { position: "asc" },
    }),
  ]);

  console.log(`👥 Inscriptions (${registrations.length}) :`);
  for (const r of registrations) {
    const flag = jpl && r.memberId === jpl.id ? "  ⚠️  ← JPL" : "";
    console.log(`   - ${r.member.nickname} (${r.status})${flag}`);
  }

  console.log(`\n💥 Journal des busts (${busts.length}), dans l'ordre de saisie :`);
  for (const b of busts) {
    const flagBusted = jpl && b.bustedMemberId === jpl.id ? "  ⚠️  ← JPL BUSTÉ ICI" : "";
    const flagKiller = jpl && b.killerMemberId === jpl.id ? "  ⚠️  ← JPL BUSTEUR ICI" : "";
    console.log(
      `   - busté: ${b.bustedMember.nickname}${flagBusted} | busteur: ${b.killerMember?.nickname ?? "— (non renseigné)"}${flagKiller} | saisi le ${b.createdAt.toISOString()}`
    );
  }

  console.log(`\n🏆 Result actuels de la manche (${results.length}) :`);
  for (const r of results) {
    console.log(
      `   - #${r.position} ${r.member.nickname} — ${r.points} pts (dont bonus: ${r.bonusPoints}, kills: ${r.kills})`
    );
  }

  if (jpl) {
    const jplInRegistrations = registrations.some((r) => r.memberId === jpl.id);
    const jplInBusts = busts.some((b) => b.bustedMemberId === jpl.id || b.killerMemberId === jpl.id);
    const jplInResults = results.some((r) => r.memberId === jpl.id);
    console.log("\n🔎 Résumé JPL sur cette manche :");
    console.log(`   Inscrit : ${jplInRegistrations ? "OUI" : "non"}`);
    console.log(`   Présent dans le journal de busts (busté ou busteur) : ${jplInBusts ? "OUI" : "non"}`);
    console.log(`   A un Result enregistré : ${jplInResults ? "OUI" : "non"}`);
    if (!jplInRegistrations && (jplInBusts || jplInResults)) {
      console.log(
        "   ⚠️  INCOHÉRENCE : JPL n'est pas inscrit à cette manche mais apparaît dans le journal de busts et/ou les Result — c'est probablement l'erreur de saisie à corriger."
      );
    }
  }
}

main()
  .catch((e) => {
    console.error("Erreur :", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

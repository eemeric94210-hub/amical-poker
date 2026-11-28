import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Déplace la manche "MTT 15" du 15 juin 2027 au 18 juin 2027 (demande
 * ponctuelle du bureau — changement de date, rien d'autre : heure
 * d'ouverture, horaire, lieu, format et statut sont inchangés).
 *
 * Fait suite à prisma/deplacer-mtt15-15-juin-2027.ts, qui avait déjà
 * déplacé cette manche du 25 juin 2027 au 15 juin 2027 — ce script-ci la
 * déplace une deuxième fois, du 15 au 18 juin 2027.
 *
 * Recherche la manche par son label ("MTT 15"/"MTT15", insensible à la
 * casse et aux espaces) ET sa date actuelle (15 juin 2027), pour ne
 * jamais se tromper de manche si le label est absent ou légèrement
 * différent sur une autre manche MTT.
 *
 * Usage : npx tsx prisma/deplacer-mtt15-18-juin-2027.ts
 *
 * Script à usage unique.
 */

const NEW_DATE = new Date("2027-06-18T00:00:00.000Z");

async function main() {
  const candidates = await prisma.round.findMany({
    where: {
      format: "MTT",
      date: { gte: new Date("2027-06-15T00:00:00.000Z"), lt: new Date("2027-06-16T00:00:00.000Z") },
    },
    select: { id: true, number: true, label: true, date: true, seasonId: true },
  });

  const mtt15 = candidates.find((r) => {
    const label = (r.label ?? "").toLowerCase().replace(/\s+/g, "");
    return label === "mtt15" || label === "mtt 15";
  }) ?? (candidates.length === 1 ? candidates[0] : undefined);

  if (!mtt15) {
    if (candidates.length === 0) {
      console.log("❌ Aucune manche MTT trouvée à la date du 15 juin 2027 — rien à déplacer.");
    } else {
      console.log(
        `❌ Plusieurs manches MTT trouvées le 15 juin 2027 sans label "MTT 15" univoque — à traiter à la main :`
      );
      for (const c of candidates) console.log(`   - ${c.label ?? `Manche ${c.number}`} (id ${c.id})`);
    }
    return;
  }

  await prisma.round.update({
    where: { id: mtt15.id },
    data: { date: NEW_DATE },
  });

  console.log(
    `✅ ${mtt15.label ?? `Manche ${mtt15.number}`} déplacée du 15 juin 2027 au 18 juin 2027 (id ${mtt15.id}).`
  );
}

main()
  .catch((e) => {
    console.error("Erreur :", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

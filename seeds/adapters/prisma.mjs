// Example adapter for Prisma. Use it with `adapter: ./seeds/adapters/prisma.mjs` in a seed spec.
// Table names in the spec are Prisma model names in camelCase (users -> prisma.users or prisma.user).
export async function load(tables, { reset }) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  const model = (name) => prisma[name] ?? prisma[name.replace(/s$/, '')];
  try {
    if (reset) for (const name of Object.keys(tables).reverse()) await model(name).deleteMany();
    const done = {};
    for (const [name, rows] of Object.entries(tables)) {
      const m = model(name);
      if (!m) throw new Error(`no Prisma model for "${name}"`);
      done[name] = (await m.createMany({ data: rows, skipDuplicates: true })).count;
    }
    return done;
  } finally {
    await prisma.$disconnect();
  }
}

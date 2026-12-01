import bcrypt from 'bcryptjs'
import { PrismaClient, UserRole, CounterStatus } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Do not run demo seeding in production.')
  if (!process.env.SEED_ADMIN_PASSWORD || !process.env.SEED_STAFF_PASSWORD || /replace-for-local-seeding/.test(process.env.SEED_ADMIN_PASSWORD + process.env.SEED_STAFF_PASSWORD)) throw new Error('Set unique SEED_ADMIN_PASSWORD and SEED_STAFF_PASSWORD before seeding.')
  const passwordAdmin = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD || 'Admin123!', 12)
  const passwordStaff = await bcrypt.hash(process.env.SEED_STAFF_PASSWORD || 'Staff123!', 12)
  const central = await prisma.office.upsert({
    where: { id: 'office-central' },
    update: {},
    create: { id: 'office-central', name: 'Central District Office', address: '14 Civic Plaza', timezone: 'Asia/Kolkata' }
  })
  const department = await prisma.department.upsert({
    where: { officeId_name: { officeId: central.id, name: 'Citizen Services' } },
    update: {},
    create: { officeId: central.id, name: 'Citizen Services', description: 'General citizen documentation services' }
  })
  const service = await prisma.service.upsert({
    where: { departmentId_name: { departmentId: department.id, name: 'Income Certificate' } },
    update: {},
    create: { departmentId: department.id, name: 'Income Certificate', averageDurationMinutes: 15, dailyTokenLimit: 80 }
  })
  const counter = await prisma.counter.upsert({
    where: { officeId_name: { officeId: central.id, name: 'Counter 03' } },
    update: { status: CounterStatus.ACTIVE },
    create: { officeId: central.id, name: 'Counter 03' }
  })
  await prisma.user.upsert({
    where: { email: 'admin@civicflow.test' },
    update: {},
    create: { name: 'Ananya Singh', email: 'admin@civicflow.test', passwordHash: passwordAdmin, role: UserRole.ADMIN, officeId: central.id }
  })
  await prisma.user.upsert({
    where: { email: 'staff@civicflow.test' },
    update: { counterId: counter.id },
    create: { name: 'Ravi Kumar', email: 'staff@civicflow.test', passwordHash: passwordStaff, role: UserRole.STAFF, officeId: central.id, counterId: counter.id }
  })
  console.log(`Seeded ${central.name} with ${department.name} / ${service.name}.`)
}

main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => prisma.$disconnect())

import { PrismaService } from './src/prisma/prisma.service'

async function main() {
  const prisma = new PrismaService()

  try {
    await prisma.$connect()

    const workflows = await prisma.workflows.count()
    const elements = await prisma.workflow_elements.count()
    const transitions = await prisma.workflow_transitions.count()

    console.log('DIAGNOSTICO NEWFLOW')
    console.log('Workflows:', workflows)
    console.log('Elementos BPMN:', elements)
    console.log('Transicoes BPMN:', transitions)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})

// API real + PostgreSQL. Cria duas empresas proprias e nao apaga dados: use um banco descartavel.
import { after, before, test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { INestApplication } from '@nestjs/common'

if (!process.env.TEST_DATABASE_URL) throw new Error('Defina TEST_DATABASE_URL com um banco descartavel e migrado.')
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
process.env.JWT_SECRET ??= `${randomUUID()}${randomUUID()}`
process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'newflow-api-'))
process.env.MAX_UPLOAD_MB = '1'

// O tsx nao gera os metadados de decorators que a injecao do Nest usa: o teste carrega a API compilada.
const load = (path: string): Promise<any> => import(join(process.cwd(), 'dist', `${path}.js`))

const PASSWORD = 'SenhaForte123!'
type Reply = { status: number; body: any; headers: Headers }
type Person = { id: string; token: string }
let app: INestApplication
let base = ''
let prisma: any
let admin: Person, author: Person, lawyer: Person, stranger: Person, otherAdmin: Person
let accountId = '', processId = '', workflowId = '', fieldId = '', lockedFieldId = ''

async function call(who: Person | null, method: string, path: string, body?: unknown): Promise<Reply> {
  const form = body instanceof FormData
  const response = await fetch(base + path, {
    method,
    headers: { ...(who ? { authorization: `Bearer ${who.token}` } : {}), ...(body && !form ? { 'content-type': 'application/json' } : {}) },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let parsed: any = text
  try { parsed = JSON.parse(text) } catch { /* corpo de arquivo */ }
  return { status: response.status, body: parsed, headers: response.headers }
}
async function person(account: string, name: string, role = 'user'): Promise<Person> {
  const bcrypt = await import('bcryptjs')
  const email = `${randomUUID()}@teste.local`
  const user = await prisma.users.create({ data: { account_id: account, name, email, role, password_hash: await bcrypt.hash(PASSWORD, 4) } })
  const login = await call(null, 'POST', '/auth/login', { email, password: PASSWORD })
  assert.equal(login.status, 201)
  return { id: user.id, token: login.body.accessToken }
}
const graph = (reviewName = 'Revisão jurídica') => ({
  elements: [
    { elementId: 'S', elementType: 'bpmn:startEvent', elementKind: 'startEvent', name: 'Solicitação', isStart: true },
    { elementId: 'J', elementType: 'bpmn:userTask', elementKind: 'userTask', name: reviewName },
    { elementId: 'E', elementType: 'bpmn:endEvent', elementKind: 'endEvent', name: 'Concluído', isEnd: true },
  ],
  transitions: [
    { sequenceFlowId: 'f1', sourceElementId: 'S', targetElementId: 'J', isDefault: true },
    { sequenceFlowId: 'f2', sourceElementId: 'J', targetElementId: 'E', outcome: 'approved' },
    { sequenceFlowId: 'f3', sourceElementId: 'J', targetElementId: 'S', outcome: 'changes_requested' },
  ],
  activityConfigs: [
    { elementId: 'S', responsibleUserIds: [author.id] },
    { elementId: 'J', responsibleUserIds: [lawyer.id], deadlineMode: 'hours', deadlineValue: 24 },
  ],
  activityActions: [
    { elementId: 'S', actionKey: 'submit', actionName: 'Enviar', actionLabel: 'Enviar', nextElementId: 'J' },
    { elementId: 'J', actionKey: 'approve', actionName: 'Aprovar', actionLabel: 'Aprovar', outcome: 'approved', nextElementId: 'E' },
    { elementId: 'J', actionKey: 'return', actionName: 'Devolver', actionLabel: 'Devolver', outcome: 'changes_requested', nextElementId: 'S' },
  ],
  activityMetadata: [
    { elementId: 'J', metadataDefinitionId: fieldId, isRequired: true },
    { elementId: 'J', metadataDefinitionId: lockedFieldId, isReadOnly: true },
  ],
})
async function newDocument(title = 'Contrato X'): Promise<string> {
  const created = await call(author, 'POST', '/document-instances', { processId, processName: 'Contratos', workflowId, workflowName: 'Contratos', title })
  assert.equal(created.status, 201, JSON.stringify(created.body))
  return created.body.id
}
const act = (who: Person, id: string, actionId: string) => call(who, 'POST', `/document-instances/${id}/actions`, { actionId })
const fill = (who: Person, id: string, metadataDefinitionId: string, value: unknown) => call(who, 'POST', `/metadata/values/${id}`, { values: [{ metadataDefinitionId, value }] })
function attachment(name: string, content: string | Uint8Array<ArrayBuffer> = 'conteúdo') {
  const form = new FormData()
  form.append('file', new Blob([content], { type: 'text/plain' }), name)
  return form
}

before(async () => {
  const { Test } = await import('@nestjs/testing')
  const { AppModule } = await load('app.module')
  const { HttpErrorFilter } = await load('common/http-exception.filter')
  const { PrismaService } = await load('prisma/prisma.service')
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = module.createNestApplication({ logger: ['error'] })
  app.setGlobalPrefix('api')
  app.useGlobalFilters(new HttpErrorFilter(app.getHttpAdapter()))
  await app.listen(0, '127.0.0.1')
  base = `${await app.getUrl()}/api`
  prisma = app.get(PrismaService)

  accountId = randomUUID()
  const otherAccount = randomUUID()
  await prisma.accounts.createMany({ data: [{ id: accountId, name: 'Empresa A' }, { id: otherAccount, name: 'Empresa B' }] })
  admin = await person(accountId, 'Admin A', 'admin')
  author = await person(accountId, 'Solicitante')
  lawyer = await person(accountId, 'Jurídico')
  stranger = await person(accountId, 'Sem acesso')
  otherAdmin = await person(otherAccount, 'Admin B', 'admin')

  const environment = await call(admin, 'POST', '/configuration/environments', { name: 'Corporativo', code: 'CORP' })
  const process_ = await call(admin, 'POST', '/processes', { name: 'Contratos', code: 'CTR', permissions: { userIds: [author.id, lawyer.id], groupIds: [] }, documentCreation: { userIds: [author.id], groupIds: [] } })
  processId = process_.body.id
  assert.equal((await call(admin, 'POST', `/configuration/environments/${environment.body.id}/processes`, { processId })).status, 201)
  fieldId = (await call(admin, 'POST', '/metadata/definitions', { name: 'valor', label: 'Valor do contrato', fieldType: 'number' })).body.id
  lockedFieldId = (await call(admin, 'POST', '/metadata/definitions', { name: 'orcamento', label: 'Orçamento' })).body.id
  const workflow = await call(admin, 'POST', '/workflows', { name: 'Contratos', processId, processName: 'Contratos', status: 'active', ...graph() })
  assert.equal(workflow.status, 201, JSON.stringify(workflow.body))
  workflowId = workflow.body.id
})
after(async () => { await app?.close() })

test('outra empresa e usuario sem acesso sao barrados, inclusive com a URL em maiusculas', async () => {
  const id = await newDocument()
  for (const path of [`/document-instances/${id}`, `/Document-Instances/${id}`, `/DOCUMENT-INSTANCES/${id}/files`]) {
    assert.equal((await call(otherAdmin, 'GET', path)).status, 404, path)
    assert.equal((await call(stranger, 'GET', path)).status, 403, path)
  }
  assert.equal((await call(stranger, 'DELETE', `/Document-Instances/${id}`)).status, 403)
  assert.equal((await call(otherAdmin, 'GET', `/Workflows/${workflowId}`)).status, 404)
  assert.equal((await call(author, 'POST', '/WORKFLOWS', { name: 'x' })).status, 403)
  assert.equal((await call(author, 'GET', `/document-instances/${id}`)).status, 200)
})

test('painel ignora a conta informada e respeita os processos do usuario', async () => {
  await newDocument()
  const other = await call(otherAdmin, 'GET', `/dashboard/summary?accountId=${accountId}`)
  assert.equal(other.body.total, 0)
  assert.deepEqual(other.body.recentDocuments, [])
  assert.equal((await call(stranger, 'GET', '/dashboard/summary')).body.total, 0)
  assert.ok((await call(author, 'GET', '/dashboard/summary')).body.total > 0)
})

test('metadado so e alterado pela propria conta e nao some se estiver em uso', async () => {
  assert.equal((await call(otherAdmin, 'PUT', `/metadata/definitions/${fieldId}`, { label: 'Invadido' })).status, 404)
  assert.equal((await call(otherAdmin, 'DELETE', `/metadata/definitions/${fieldId}`)).status, 404)
  const shared = await prisma.metadata_definitions.create({ data: { name: 'global', label: 'Global', field_type: 'text' } })
  assert.equal((await call(admin, 'PUT', `/metadata/definitions/${shared.id}`, { label: 'x' })).status, 404)
  assert.equal((await call(admin, 'DELETE', `/metadata/definitions/${fieldId}`)).status, 409)
  assert.equal((await call(admin, 'PUT', `/metadata/definitions/${fieldId}`, { label: 'Valor do contrato' })).status, 200)
})

test('acesso efetivo informa leitura e criacao', async () => {
  const mine = async (who: Person) => (await call(who, 'GET', '/user-process-memberships')).body
  assert.deepEqual((await mine(author)).map((m: any) => [m.processId, m.canRead, m.canCreate]), [[processId, true, true]])
  assert.deepEqual((await mine(lawyer)).map((m: any) => [m.processId, m.canRead, m.canCreate]), [[processId, true, false]])
  assert.deepEqual(await mine(stranger), [])
})

test('tarefas: aparecem para o responsavel da etapa, com prazo, e somem ao concluir', async () => {
  const id = await newDocument('Contrato com tarefa')
  const mine = async (who: Person) => (await call(who, 'GET', '/tasks/my?status=pending')).body.filter((t: any) => t.documentInstanceId === id)
  assert.deepEqual((await mine(author)).map((t: any) => t.stepName), ['Solicitação'])
  assert.equal((await mine(lawyer)).length, 0)
  assert.equal((await act(author, id, 'submit')).status, 201)
  const [task] = await mine(lawyer)
  assert.equal(task.stepName, 'Revisão jurídica')
  assert.equal(new Date(task.dueAt).getTime() - new Date(task.createdAt).getTime(), 86_400_000)
  assert.equal((await mine(author)).length, 0)
  const summary = (await call(lawyer, 'GET', '/dashboard/summary')).body
  assert.ok(summary.pendingTasks >= 1)
  assert.ok(summary.myUrgentTasks.some((t: any) => t.documentInstanceId === id))
  await fill(lawyer, id, fieldId, 10)
  const approved = await act(lawyer, id, 'approve')
  assert.equal(approved.body.status, 'completed')
  assert.equal(approved.body.canExecute, false)
  assert.equal((await mine(lawyer)).length, 0)
  assert.ok((await call(lawyer, 'GET', '/dashboard/summary')).body.approvedToday >= 1)
})

test('campo obrigatorio bloqueia a aprovacao, mas nao a devolucao', async () => {
  const id = await newDocument()
  await act(author, id, 'submit')
  const blocked = await act(lawyer, id, 'approve')
  assert.equal(blocked.status, 422)
  assert.deepEqual(blocked.body.fields.map((f: any) => f.label), ['Valor do contrato'])
  assert.equal((await act(lawyer, id, 'return')).status, 201)
  await act(author, id, 'submit')
  assert.equal((await fill(lawyer, id, fieldId, 0)).status, 201)
  assert.equal((await act(lawyer, id, 'approve')).body.status, 'completed')
})

test('responsavel preenche somente os campos da sua etapa', async () => {
  const id = await newDocument()
  assert.equal((await fill(lawyer, id, fieldId, 1)).status, 403)
  await act(author, id, 'submit')
  assert.equal((await fill(lawyer, id, fieldId, null)).status, 201)
  assert.equal((await act(lawyer, id, 'approve')).status, 422)
  assert.equal((await fill(lawyer, id, fieldId, 1)).status, 201)
  assert.equal((await fill(lawyer, id, lockedFieldId, 'x')).status, 403)
  assert.equal((await fill(stranger, id, fieldId, 1)).status, 403)
  await act(lawyer, id, 'approve')
  assert.equal((await fill(author, id, fieldId, 2)).status, 409)
})

const names = (reply: Reply) => reply.body.map((v: any) => v.name).sort()

test('valores: a API entrega so os campos da etapa atual; administrador ve todos', async () => {
  const id = await newDocument()
  const hidden = (await call(admin, 'POST', '/metadata/definitions', { name: 'margem', label: 'Margem interna' })).body.id
  for (const [field, value] of [[fieldId, 10], [lockedFieldId, 'x'], [hidden, 'sigiloso']] as const) assert.equal((await fill(admin, id, field, value)).status, 201)
  await act(author, id, 'submit')
  for (const who of [lawyer, author]) assert.deepEqual(names(await call(who, 'GET', `/metadata/values/${id}`)), ['orcamento', 'valor'])
  assert.deepEqual(names(await fill(lawyer, id, fieldId, 11)), ['orcamento', 'valor'])
  assert.deepEqual(names(await call(admin, 'GET', `/metadata/values/${id}`)), ['margem', 'orcamento', 'valor'])
  assert.equal((await fill(lawyer, id, hidden, 'y')).status, 403)
})

test('autor nao altera campos enquanto outra pessoa analisa, nem pela edicao do documento', async () => {
  const id = await newDocument()
  await act(author, id, 'submit')
  assert.equal((await fill(lawyer, id, fieldId, 100)).status, 201)
  const patch = (who: Person, values: Record<string, unknown>) => call(who, 'PATCH', `/document-instances/${id}`, { initialMetadataValues: values })
  const stored = async () => (await call(admin, 'GET', `/metadata/values/${id}`)).body.find((v: any) => v.metadataDefinitionId === fieldId).value
  assert.equal((await fill(author, id, fieldId, 999)).status, 403)
  assert.equal((await patch(author, { [fieldId]: 999 })).status, 403)
  assert.equal((await patch(author, { [lockedFieldId]: 'x' })).status, 403)
  assert.equal(await stored(), 100)
  assert.equal((await call(author, 'PATCH', `/document-instances/${id}`, { title: 'Só o título' })).status, 200)
  await act(lawyer, id, 'approve')
  assert.equal((await patch(admin, { [fieldId]: 999 })).status, 409)
  assert.equal(await stored(), 100)
})

test('documento nao aceita metadado de outra empresa', async () => {
  const foreign = (await call(otherAdmin, 'POST', '/metadata/definitions', { name: 'alheio', label: 'Alheio' })).body.id
  const created = await call(author, 'POST', '/document-instances', { processId, processName: 'Contratos', workflowId, workflowName: 'Contratos', title: 'X', initialMetadataValues: { [foreign]: 'x' } })
  assert.equal(created.status, 400)
  const id = await newDocument()
  assert.equal((await fill(admin, id, foreign, 'x')).status, 400)
  assert.equal((await fill(author, id, 'nao-e-uuid', 'x')).status, 400)
})

test('arquivos: envio, download com nome acentuado, limites e exclusao', async () => {
  const id = await newDocument()
  const files = `/document-instances/${id}/files`
  const sent = await call(author, 'POST', files, attachment('Minuta revisão.txt', 'olá'))
  assert.equal(sent.status, 201, JSON.stringify(sent.body))
  assert.equal(sent.body.originalName, 'Minuta revisão.txt')
  assert.equal(sent.body.storageKey, undefined)
  const download = await call(author, 'GET', `${files}/${sent.body.id}/download`)
  assert.equal(download.status, 200)
  assert.equal(download.body, 'olá')
  assert.match(download.headers.get('content-disposition') ?? '', /^attachment;.*Minuta%20revis%C3%A3o\.txt/)
  assert.equal((await call(stranger, 'GET', `${files}/${sent.body.id}/download`)).status, 403)
  assert.equal((await call(author, 'POST', files, attachment('programa.exe'))).status, 400)
  assert.equal((await call(author, 'POST', files, attachment('grande.txt', new Uint8Array(1_100_000)))).status, 413)
  assert.equal((await call(lawyer, 'POST', files, attachment('parecer.txt'))).status, 403)
  await act(author, id, 'submit')
  assert.equal((await call(lawyer, 'POST', files, attachment('parecer.txt'))).status, 201)
  assert.equal((await call(author, 'DELETE', `${files}/${sent.body.id}`)).status, 200)
  assert.equal((await call(author, 'GET', `${files}/${sent.body.id}/download`)).status, 404)
  assert.deepEqual((await call(author, 'GET', files)).body.map((f: any) => f.originalName), ['parecer.txt'])
})

test('anexos do manifesto antigo sao importados para o banco uma unica vez', async () => {
  const { DocumentFilesService } = await load('documents/document-files.service')
  const id = await newDocument()
  const root = process.env.UPLOAD_DIR!
  const manifest = join(root, '.files.json')
  const fileId = randomUUID()
  writeFileSync(join(root, '123-456.txt'), 'legado')
  writeFileSync(manifest, JSON.stringify([
    { id: fileId, documentInstanceId: id, originalName: 'antigo.txt', storedName: '123-456.txt', storageKey: 'C:/app/uploads/123-456.txt', mimeType: 'text/plain', size: 6 },
    { id: randomUUID(), documentInstanceId: randomUUID(), originalName: 'orfao.txt', storedName: 'x.txt' },
  ]))
  await app.get(DocumentFilesService).onModuleInit()
  assert.equal(existsSync(manifest), false)
  assert.equal((await call(author, 'GET', `/document-instances/${id}/files/${fileId}/download`)).body, 'legado')
})

test('alterar workflow em uso preserva a versao dos documentos em andamento', async () => {
  const id = await newDocument()
  await act(author, id, 'submit')
  assert.equal((await call(admin, 'DELETE', `/workflows/${workflowId}`)).status, 409)
  const edited = await call(admin, 'PATCH', `/workflows/${workflowId}`, { ...graph('Parecer jurídico'), elements: graph('Parecer jurídico').elements })
  assert.equal(edited.status, 200, JSON.stringify(edited.body))
  assert.equal(edited.body.id, workflowId)

  const running = (await call(author, 'GET', `/document-instances/${id}`)).body
  assert.notEqual(running.workflowId, workflowId)
  const frozen = await call(author, 'GET', `/workflows/${running.workflowId}`)
  assert.equal(frozen.body.elements.find((e: any) => e.elementId === 'J').name, 'Revisão jurídica')
  assert.equal((await call(admin, 'PATCH', `/workflows/${running.workflowId}`, { name: 'x' })).status, 409)
  assert.deepEqual((await call(admin, 'GET', `/workflows?processId=${processId}`)).body.map((w: any) => w.id), [workflowId])

  await fill(lawyer, id, fieldId, 5)
  assert.equal((await act(lawyer, id, 'approve')).body.status, 'completed')
  assert.equal((await call(admin, 'PATCH', `/document-instances/${id}/publish`, {})).status, 200)
  const revision = await call(admin, 'POST', `/document-instances/${id}/governance/revisions`, { revision: '01' })
  const next = (await call(admin, 'GET', `/document-instances/${revision.body.id}`)).body
  assert.equal(next.workflowId, workflowId)
  assert.equal(next.isCurrentRevision, true)
  assert.equal((await call(admin, 'GET', `/document-instances/${id}`)).body.isCurrentRevision, false)
  const fresh = await newDocument()
  await act(author, fresh, 'submit')
  assert.equal((await call(lawyer, 'GET', '/tasks/my')).body.find((t: any) => t.documentInstanceId === fresh).stepName, 'Parecer jurídico')
})

test('processo do documento nao muda depois do rascunho', async () => {
  const id = await newDocument()
  assert.equal((await call(author, 'PATCH', `/document-instances/${id}`, { processId: randomUUID() })).status, 404)
  await act(author, id, 'submit')
  assert.equal((await call(author, 'PATCH', `/document-instances/${id}`, { processId: randomUUID() })).status, 409)
  assert.equal((await call(author, 'PATCH', `/document-instances/${id}`, { title: 'Novo título', processId })).status, 200)
})

test('sessao renovada substitui a anterior', async () => {
  const user = await person(accountId, 'Sessão')
  const renewed = await call(user, 'POST', '/auth/refresh')
  assert.equal(renewed.status, 201)
  assert.equal(renewed.body.user.accountName, 'Empresa A')
  assert.equal((await call(user, 'GET', '/auth/me')).status, 401)
  assert.equal((await call({ ...user, token: renewed.body.accessToken }, 'GET', '/auth/me')).status, 200)
  assert.equal((await call(null, 'POST', '/auth/refresh')).status, 401)
})

test('saude e publica e erro de identificador nao vira 500', async () => {
  assert.deepEqual((await call(null, 'GET', '/health')).body, { status: 'ok' })
  assert.ok((await call(admin, 'GET', '/document-instances/nao-e-uuid')).status < 500)
})

test('fluxo no formato do Studio: autor envia, gateway roteia por acao e nada avanca sem rota', async () => {
  const process_ = await call(admin, 'POST', '/processes', { name: 'Compras', code: 'CMP', permissions: { userIds: [author.id, lawyer.id], groupIds: [] } })
  const environment = await call(admin, 'GET', '/configuration/environments')
  assert.equal((await call(admin, 'POST', `/configuration/environments/${environment.body[0].id}/processes`, { processId: process_.body.id })).status, 201)
  const el = (elementId: string, elementType: string, elementKind: string, extra = {}) => ({ elementId, elementType, elementKind, name: elementId, ...extra })
  const flow = (sequenceFlowId: string, sourceElementId: string, targetElementId: string) => ({ sequenceFlowId, sourceElementId, targetElementId })
  const action = (elementId: string, actionKey: string, actionLabel: string, outcome: string) => ({ elementId, actionKey, actionName: actionLabel, actionLabel, outcome })
  const workflow = await call(admin, 'POST', '/workflows', {
    name: 'Compras', processId: process_.body.id, processName: 'Compras', status: 'active',
    elements: [
      el('Inicio', 'bpmn:StartEvent', 'start', { isStart: true }), el('Analise', 'bpmn:UserTask', 'activity'),
      el('Decisao', 'bpmn:ExclusiveGateway', 'gateway', { config: { actionRoutes: [
        { actionId: 'a1', actionLabel: 'Aprovar', sequenceFlowId: 'f3' }, { actionId: 'a2', actionLabel: 'Devolver', sequenceFlowId: 'f4' }] } }),
      el('Assinatura', 'bpmn:UserTask', 'activity'), el('Fim', 'bpmn:EndEvent', 'end', { isEnd: true }),
    ],
    transitions: [flow('f1', 'Inicio', 'Analise'), flow('f2', 'Analise', 'Decisao'), flow('f3', 'Decisao', 'Assinatura'), flow('f4', 'Decisao', 'Inicio'), flow('f5', 'Assinatura', 'Fim')],
    activityConfigs: [{ elementId: 'Analise', responsibleUserIds: [lawyer.id] }, { elementId: 'Assinatura', responsibleUserIds: [lawyer.id] }],
    activityActions: [action('Analise', 'a1', 'Aprovar', 'approve'), action('Analise', 'a2', 'Devolver', 'request-changes'),
      action('Assinatura', 'approve', 'Aprovar', 'approve'), action('Assinatura', 'reject', 'Reprovar', 'reject')],
  })
  assert.equal(workflow.status, 201, JSON.stringify(workflow.body))
  const created = await call(author, 'POST', '/document-instances', { processId: process_.body.id, processName: 'Compras', workflowId: workflow.body.id, workflowName: 'Compras', title: 'Pedido' })
  const id = created.body.id
  const run = async (who: Person, actionId: string, outcome?: string) => call(who, 'POST', `/document-instances/${id}/actions`, { actionId, outcome })
  const hasTask = async (who: Person) => (await call(who, 'GET', '/tasks/my')).body.some((t: any) => t.documentInstanceId === id)

  assert.ok(await hasTask(author))
  assert.deepEqual((await call(author, 'GET', `/document-instances/${id}`)).body.responsibleNames, ['Solicitante'])
  assert.equal((await run(lawyer, 'f1')).status, 403)
  assert.equal((await run(author, 'f1')).body.currentElementId, 'Analise')
  assert.equal((await run(author, 'a1')).status, 403)
  assert.equal((await run(lawyer, 'a2')).body.currentElementId, 'Inicio')
  assert.ok(await hasTask(author))
  await run(author, 'f1')
  assert.equal((await run(lawyer, 'a1')).body.currentElementId, 'Assinatura')
  assert.equal((await run(lawyer, 'reject')).status, 409)
  // Workflows ja gravados enviam o id da acao do Studio junto com o resultado.
  assert.equal((await run(lawyer, 'id-do-studio', 'approve')).body.status, 'completed')
})

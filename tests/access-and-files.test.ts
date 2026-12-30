import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { canRenew, MAX_SESSION_AGE_MS } from '../src/auth/session-security'
import { startOfDay } from '../src/dashboard/start-of-day'
import { findBlockedFields } from '../src/metadata/metadata-write-policy'
import { ResourceAccessGuard } from '../src/security/resource-access.guard'
import { allowedExtensions, decodeOriginalName, fileExtension, maxUploadBytes } from '../src/storage/file-policy'
import { FileStorageService } from '../src/storage/file-storage.service'
import { taskDueAt } from '../src/tasks/task-deadline'
import { isEmptyMetadataValue, requiresCompletedStep } from '../src/workflow-runtime/required-metadata'

function guardContext(originalUrl: string, method = 'GET') {
  const request = { user: { id: 'u' }, method, params: { id: 'd1' }, body: {}, originalUrl }
  return { switchToHttp: () => ({ getRequest: () => request }) } as any
}

test('guard aplica a regra de documento mesmo com a URL em maiusculas', async () => {
  const calls: string[] = []
  const guard = new ResourceAccessGuard({ document: async (_u: any, id: string, action: string) => { calls.push(`${id}:${action}`); throw new NotFoundException() } } as any)
  for (const url of ['/api/document-instances/d1', '/api/Document-Instances/d1', '/API/DOCUMENT-INSTANCES/d1/']) {
    await assert.rejects(() => guard.canActivate(guardContext(url)), NotFoundException)
  }
  await assert.rejects(() => guard.canActivate(guardContext('/api/DOCUMENT-instances/d1', 'DELETE')), NotFoundException)
  assert.deepEqual(calls, ['d1:read', 'd1:read', 'd1:read', 'd1:admin'])
})

test('guard nega rota sem regra definida', async () => {
  await assert.rejects(() => new ResourceAccessGuard({} as any).canActivate(guardContext('/api/nova-rota/d1')), ForbiddenException)
})

test('campos: somente leitura e campos de outra etapa sao protegidos; valor repetido e aceito', () => {
  const stepFields = [{ metadata_definition_id: 'a', is_read_only: false }, { metadata_definition_id: 'b', is_read_only: true }]
  const storedValues = [{ metadata_definition_id: 'b', value: { y: 1, x: 2 } }, { metadata_definition_id: 'c', value: 'antigo' }]
  const check = (id: string, value: unknown, isAuthor = false) => findBlockedFields({ submitted: [{ metadataDefinitionId: id, value }], stepFields, storedValues, isAuthor })
  assert.deepEqual(check('a', 'novo'), [])
  assert.deepEqual(check('b', { x: 2, y: 1 }), [])
  assert.deepEqual(check('b', 'novo', true), ['b'])
  assert.deepEqual(check('c', 'novo'), ['c'])
  assert.deepEqual(check('c', 'novo', true), ['c'])
})

test('campos: etapa sem campos configurados libera o autor, mas nao o responsavel', () => {
  const check = (isAuthor: boolean) => findBlockedFields({ submitted: [{ metadataDefinitionId: 'a', value: 1 }], stepFields: [], storedValues: [], isAuthor })
  assert.deepEqual(check(true), [])
  assert.deepEqual(check(false), ['a'])
})

test('campos obrigatorios: zero e falso sao valores; devolver e reprovar nao exigem preenchimento', () => {
  for (const empty of [null, undefined, '', '  ', [], {}]) assert.equal(isEmptyMetadataValue(empty), true)
  for (const filled of [0, false, 'x', ['x'], { a: 1 }]) assert.equal(isEmptyMetadataValue(filled), false)
  assert.equal(requiresCompletedStep('approve', 'approved'), true)
  assert.equal(requiresCompletedStep('submit', null), true)
  assert.equal(requiresCompletedStep('request_changes', 'changes_requested'), false)
  assert.equal(requiresCompletedStep('reject', null), false)
})

test('prazo: elemento BPMN tem prioridade, depois a atividade, depois o documento', () => {
  const entered = new Date('2026-12-22T12:00:00Z')
  const due = new Date('2027-01-10T00:00:00Z')
  const element = { element_kind: 'userTask', config: { deadline: { enabled: true, minutes: 60 } } }
  assert.equal(taskDueAt(element, { deadline_mode: 'days', deadline_value: 2 }, entered)?.toISOString(), '2026-12-22T13:00:00.000Z')
  assert.equal(taskDueAt(undefined, { deadline_mode: 'days', deadline_value: 2 }, entered)?.toISOString(), '2026-12-24T12:00:00.000Z')
  assert.equal(taskDueAt(undefined, { deadline_mode: 'days', deadline_value: null }, entered, due), due)
  assert.equal(taskDueAt({ element_kind: 'userTask', config: { deadline: { enabled: true, minutes: -1 } } }, undefined, entered), null)
})

test('arquivos: extensao, tamanho e nome acentuado', () => {
  assert.equal(fileExtension('Contrato.PDF'), 'pdf')
  assert.equal(allowedExtensions('').has('exe'), false)
  assert.deepEqual([...allowedExtensions('.PDF, dwg')], ['pdf', 'dwg'])
  assert.equal(maxUploadBytes('10'), 10 * 1024 * 1024)
  assert.throws(() => maxUploadBytes('abc'))
  assert.equal(decodeOriginalName(Buffer.from('Revisão jurídica.pdf').toString('latin1')), 'Revisão jurídica.pdf')
  assert.equal(decodeOriginalName('../../etc/passwd'), '.._.._etc_passwd')
})

test('armazenamento local nao sai da pasta de anexos', async () => {
  await assert.rejects(() => new FileStorageService().open('local', '../package.json'), NotFoundException)
})

test('sessao so pode ser renovada dentro do limite desde o login', () => {
  const now = Date.now()
  assert.equal(canRenew(now - 1000, now), true)
  assert.equal(canRenew(now - MAX_SESSION_AGE_MS, now), false)
  assert.equal(canRenew(undefined, now), false)
})

test('inicio do dia segue o fuso da operacao', () => {
  assert.equal(startOfDay(new Date('2026-12-22T02:10:00.123Z'), 'America/Sao_Paulo').toISOString(), '2026-12-21T03:00:00.000Z')
})

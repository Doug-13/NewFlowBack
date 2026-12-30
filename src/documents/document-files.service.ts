import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { PrismaService } from '../prisma/prisma.service'
import { decodeOriginalName, fileExtension } from '../storage/file-policy'
import { FileStorageService, uploadRoot } from '../storage/file-storage.service'
import { CLOSED_DOCUMENT_STATUSES } from '../workflow-runtime/assignment-access'

@Injectable()
export class DocumentFilesService implements OnModuleInit {
  private readonly logger = new Logger(DocumentFilesService.name)

  constructor(private readonly prisma: PrismaService, private readonly storage: FileStorageService) {}

  async onModuleInit() {
    await this.importLegacyManifest()
  }

  private toDto(item: any) {
    return {
      id: item.id,
      documentInstanceId: item.document_instance_id,
      originalName: item.original_name,
      mimeType: item.mime_type,
      size: item.size_bytes,
      attachmentType: item.attachment_type,
      description: item.description,
      uploadedByName: item.uploaded_by_name,
      createdAt: item.created_at,
    }
  }

  async list(documentInstanceId: string) {
    const items = await this.prisma.document_files.findMany({
      where: { document_instance_id: documentInstanceId, deleted_at: null },
      orderBy: { created_at: 'asc' },
    })
    return items.map((item) => this.toDto(item))
  }

  async open(documentInstanceId: string, fileId: string) {
    const file = await this.find(documentInstanceId, fileId)
    return { file, stream: await this.storage.open(file.storage_provider, file.storage_key) }
  }

  async create(documentInstanceId: string, upload: Express.Multer.File | undefined, body: any, user: any) {
    if (!upload) throw new BadRequestException('Nenhum arquivo enviado.')
    try {
      const document = await this.prisma.document_instances.findFirst({
        where: { id: documentInstanceId, account_id: user.accountId },
      })
      if (!document) throw new NotFoundException('Documento não encontrado.')
      this.assertOpen(document.status)

      const id = randomUUID()
      const originalName = decodeOriginalName(upload.originalname)
      const extension = fileExtension(originalName)
      const key = `${user.accountId}/${documentInstanceId}/${id}${extension ? `.${extension}` : ''}`
      await this.storage.save(key, upload.path, upload.mimetype)
      try {
        const saved = await this.prisma.$transaction(async (tx) => {
          const row = await tx.document_files.create({
            data: {
              id,
              account_id: user.accountId,
              document_instance_id: documentInstanceId,
              original_name: originalName,
              storage_provider: this.storage.provider,
              storage_key: key,
              mime_type: upload.mimetype?.slice(0, 150) || null,
              size_bytes: upload.size,
              attachment_type: body?.attachmentType ? String(body.attachmentType).slice(0, 100) : null,
              description: body?.description ? String(body.description).slice(0, 2000) : null,
              uploaded_by_id: user.id,
              uploaded_by_name: user.name,
            },
          })
          await this.audit(tx, documentInstanceId, user, 'file.uploaded', { fileId: id, name: originalName })
          return row
        })
        return this.toDto(saved)
      } catch (error) {
        await this.discard(this.storage.provider, key)
        throw error
      }
    } finally {
      await rm(upload.path, { force: true })
    }
  }

  /** O conteudo e removido, mas o registro permanece para o historico. */
  async remove(documentInstanceId: string, fileId: string, user: any) {
    const file = await this.find(documentInstanceId, fileId)
    const document = await this.prisma.document_instances.findUniqueOrThrow({ where: { id: documentInstanceId }, select: { status: true } })
    this.assertOpen(document.status)
    await this.prisma.$transaction(async (tx) => {
      await tx.document_files.update({ where: { id: file.id }, data: { deleted_at: new Date(), deleted_by_name: user.name } })
      await this.audit(tx, documentInstanceId, user, 'file.deleted', { fileId, name: file.original_name })
    })
    await this.discard(file.storage_provider, file.storage_key)
    return { success: true }
  }

  async storedObjects(documentInstanceId: string) {
    return this.prisma.document_files.findMany({
      where: { document_instance_id: documentInstanceId, deleted_at: null },
      select: { storage_provider: true, storage_key: true },
    })
  }

  /** Falha ao apagar o conteudo nao desfaz a operacao ja confirmada no banco. */
  async discard(provider: string, key: string) {
    try {
      await this.storage.remove(provider, key)
    } catch (error) {
      this.logger.error(`Falha ao remover ${key} do armazenamento: ${(error as Error).message}`)
    }
  }

  private async find(documentInstanceId: string, fileId: string) {
    const file = await this.prisma.document_files.findFirst({
      where: { id: fileId, document_instance_id: documentInstanceId, deleted_at: null },
    })
    if (!file) throw new NotFoundException('Arquivo não encontrado.')
    return file
  }

  private assertOpen(status: string) {
    if (CLOSED_DOCUMENT_STATUSES.includes(status)) {
      throw new ConflictException('Não é permitido alterar anexos de uma revisão encerrada.')
    }
  }

  private audit(tx: any, documentInstanceId: string, user: any, action: string, metadata: Record<string, unknown>) {
    return tx.audit_logs.create({
      data: { document_instance_id: documentInstanceId, action, user_name: user.name, metadata },
    })
  }

  /** Importa uma unica vez os anexos registrados em uploads/.files.json pelas versoes anteriores. */
  private async importLegacyManifest() {
    const manifest = join(uploadRoot(), '.files.json')
    if (!existsSync(manifest)) return
    const entries: any[] = JSON.parse(await readFile(manifest, 'utf8'))
    if (!Array.isArray(entries)) throw new Error('uploads/.files.json invalido: corrija ou mova o arquivo antes de iniciar.')
    const documents = await this.prisma.document_instances.findMany({
      where: { id: { in: [...new Set(entries.map((item) => String(item.documentInstanceId)))] } },
      select: { id: true, account_id: true },
    })
    const accountByDocument = new Map(documents.map((item) => [item.id, item.account_id]))
    const known = entries.filter((item) => accountByDocument.has(item.documentInstanceId))
    const { count } = await this.prisma.document_files.createMany({
      skipDuplicates: true,
      data: known.map((item) => ({
        id: item.id,
        account_id: accountByDocument.get(item.documentInstanceId)!,
        document_instance_id: item.documentInstanceId,
        original_name: decodeOriginalName(String(item.originalName ?? 'arquivo')),
        storage_provider: 'local',
        storage_key: basename(String(item.storedName ?? item.storageKey).replace(/\\/g, '/')),
        mime_type: item.mimeType ?? null,
        size_bytes: Number(item.size) || 0,
        attachment_type: item.attachmentType ?? null,
        description: item.description ?? null,
        created_at: item.createdAt ? new Date(item.createdAt) : new Date(),
      })),
    })
    await rename(manifest, `${manifest}.importado`)
    this.logger.log(`Anexos importados para o banco: ${count}. Ignorados por documento inexistente: ${entries.length - known.length}.`)
  }
}

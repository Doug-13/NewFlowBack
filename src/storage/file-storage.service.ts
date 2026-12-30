import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, rm, stat } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import type { Readable } from 'node:stream'

export type StorageProvider = 'local' | 's3'

/** Pasta dos anexos quando o armazenamento e local. */
export function uploadRoot(): string {
  return resolve(process.env.UPLOAD_DIR || 'uploads')
}

/** STORAGE_DRIVER=local (padrao, disco) ou s3 (AWS S3, Cloudflare R2, MinIO e compativeis). */
@Injectable()
export class FileStorageService {
  private readonly logger = new Logger(FileStorageService.name)
  readonly provider: StorageProvider
  private readonly bucket: string = ''
  private readonly client?: S3Client

  constructor() {
    const driver = process.env.STORAGE_DRIVER || 'local'
    if (driver !== 'local' && driver !== 's3') throw new Error('STORAGE_DRIVER deve ser local ou s3.')
    this.provider = driver
    if (driver === 'local') {
      if (process.env.NODE_ENV === 'production') {
        this.logger.warn('Anexos no disco local: use um volume persistente ou STORAGE_DRIVER=s3.')
      }
      return
    }
    this.bucket = process.env.S3_BUCKET ?? ''
    if (!this.bucket) throw new Error('S3_BUCKET obrigatorio quando STORAGE_DRIVER=s3.')
    const accessKeyId = process.env.S3_ACCESS_KEY_ID
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY
    this.client = new S3Client({
      region: process.env.S3_REGION || 'auto',
      ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT } : {}),
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
      // Provedores compativeis nem sempre aceitam os checksums adicionais da AWS.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      // Sem chaves explicitas, vale a cadeia padrao da AWS (perfil da instancia, por exemplo).
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    })
  }

  async save(key: string, sourcePath: string, mimeType?: string): Promise<void> {
    if (this.client) {
      const { size } = await stat(sourcePath)
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: createReadStream(sourcePath), ContentLength: size, ContentType: mimeType,
      }))
      return
    }
    const target = this.localPath(key)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(sourcePath, target)
  }

  /** O provedor vem do registro: arquivos antigos continuam legiveis depois da troca de STORAGE_DRIVER. */
  async open(provider: string, key: string): Promise<Readable> {
    try {
      if (provider === 's3') {
        const object = await this.requireClient().send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))
        return object.Body as Readable
      }
      const path = this.localPath(key)
      if (!(await stat(path)).isFile()) throw new NotFoundException('Arquivo não encontrado no armazenamento.')
      return createReadStream(path)
    } catch (error: any) {
      if (error?.code === 'ENOENT' || error?.name === 'NoSuchKey') {
        throw new NotFoundException('Arquivo não encontrado no armazenamento.')
      }
      throw error
    }
  }

  async remove(provider: string, key: string): Promise<void> {
    if (provider === 's3') {
      await this.requireClient().send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
      return
    }
    await rm(this.localPath(key), { force: true })
  }

  private requireClient(): S3Client {
    if (!this.client) throw new Error('Arquivo salvo em S3, mas STORAGE_DRIVER nao esta configurado como s3.')
    return this.client
  }

  private localPath(key: string): string {
    const root = uploadRoot()
    const path = resolve(root, key)
    if (!path.startsWith(root + sep)) throw new NotFoundException('Arquivo não encontrado no armazenamento.')
    return path
  }
}

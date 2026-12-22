import { ResourceAccessGuard } from '../security/resource-access.guard'
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import { CurrentUser } from '../auth/current-user.decorator'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { allowedExtensions, fileExtension, maxUploadBytes } from '../storage/file-policy'
import { DocumentFilesService } from './document-files.service'
import { DocumentsService } from './documents.service'
import { DocumentGovernanceService } from './document-governance.service'

const uploadOptions = {
  dest: join(tmpdir(), 'newflow-uploads'),
  limits: { fileSize: maxUploadBytes(), files: 1 },
  fileFilter: (_req: unknown, file: Express.Multer.File, callback: (error: Error | null, accept: boolean) => void) => {
    const extension = fileExtension(file.originalname)
    if (allowedExtensions().has(extension)) callback(null, true)
    else callback(new BadRequestException(`Tipo de arquivo não permitido: ${extension ? `.${extension}` : 'sem extensão'}.`), false)
  },
}

@UseGuards(JwtAuthGuard, ResourceAccessGuard)
@Controller('document-instances')
export class DocumentsController {
  constructor(private readonly service: DocumentsService, private readonly governance: DocumentGovernanceService, private readonly attachments: DocumentFilesService) {}

  @Get('my')
  my(@Query() query: any, @CurrentUser() user: any) {
    return this.service.my(query, user)
  }

  @Get(':id/instances')
  instances(@Param('id') id: string) {
    return this.service.instances(id)
  }

  @Get(':id/references')
  references(@Param('id') id: string, @CurrentUser() user: any) {
    return this.service.references(id, user)
  }

  @Get(':id/audit-logs')
  auditLogs(@Param('id') id: string) {
    return this.service.auditLogs(id)
  }

  @Get(':id/action-history')
  actionHistory(@Param('id') id: string) {
    return this.service.actionHistory(id)
  }

  @Get(':id/files')
  files(@Param('id') id: string) {
    return this.attachments.list(id)
  }

  @Get(':id/files/:fileId/download')
  async download(
    @Param('id') id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Res() res: Response,
  ) {
    const { file, stream } = await this.attachments.open(id, fileId)
    res.attachment(file.original_name)
    res.type(file.mime_type || 'application/octet-stream')
    // Se o navegador desistir no meio, o pipeline fecha a leitura do armazenamento.
    await pipeline(stream, res).catch((error) => {
      if (error?.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error
    })
  }

  @Post(':id/files')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  upload(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: any,
    @CurrentUser() user: any,
  ) {
    return this.attachments.create(id, file, body, user)
  }

  @Delete(':id/files/:fileId')
  deleteFile(
    @Param('id') id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser() user: any,
  ) {
    return this.attachments.remove(id, fileId, user)
  }

  @Post(':id/actions')
  action(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentUser() user: any,
  ) {
    return this.service.executeAction(id, body, user)
  }

  @Patch(':id/cancel')
  cancel(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) {
    return this.service.changeStatus(id, 'cancelled', user, body)
  }

  @Patch(':id/reopen')
  reopen(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) {
    return this.service.changeStatus(id, 'in_progress', user, body)
  }

  @Patch(':id/archive')
  archive(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) {
    return this.service.changeStatus(id, 'archived', user, body)
  }

  @Patch(':id/publish')
  publish(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) {
    return this.governance.publish(id, body, user)
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() user: any) {
    return this.service.get(id, user)
  }

  @Get()
  list(@Query() query: any, @CurrentUser() user: any) {
    return this.service.list(query, user)
  }

  @Post()
  create(@Body() body: any, @CurrentUser() user: any) {
    return this.service.create(body, user)
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) {
    return this.service.update(id, body, user)
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id)
  }
}

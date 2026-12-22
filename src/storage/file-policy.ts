import { extname } from 'node:path'

const DEFAULT_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv', 'xml', 'json', 'md',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic',
  'dwg', 'dxf', 'dwf', 'dgn', 'rvt', 'ifc', 'step', 'stp',
  'zip', '7z', 'rar', 'eml', 'msg', 'p7s', 'mp4', 'mp3',
]

export function maxUploadBytes(raw = process.env.MAX_UPLOAD_MB): number {
  const megabytes = Number(raw || 25)
  if (!Number.isFinite(megabytes) || megabytes <= 0 || megabytes > 2000) {
    throw new Error('MAX_UPLOAD_MB deve ser um numero entre 1 e 2000.')
  }
  return Math.floor(megabytes * 1024 * 1024)
}

export function allowedExtensions(raw = process.env.UPLOAD_ALLOWED_EXTENSIONS): Set<string> {
  const custom = (raw ?? '').split(',').map((item) => item.trim().replace(/^\./, '').toLowerCase()).filter(Boolean)
  return new Set(custom.length ? custom : DEFAULT_EXTENSIONS)
}

export function fileExtension(name: string): string {
  return extname(name).slice(1).toLowerCase()
}

/** O multer entrega o nome em latin1; nomes acentuados chegam em UTF-8. */
export function decodeOriginalName(name: string): string {
  const decoded = Buffer.from(name, 'latin1').toString('utf8')
  const usable = decoded.includes('\uFFFD') || [...name].some((char) => char.charCodeAt(0) > 255) ? name : decoded
  return usable.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(-255) || 'arquivo'
}

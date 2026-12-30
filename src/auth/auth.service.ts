import { Injectable, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { PrismaService } from '../prisma/prisma.service'
import * as bcrypt from 'bcryptjs'
import { AuthSessionsService } from './auth-sessions.service'
import { canRenew, newSessionId } from './session-security'

// Hash de um valor aleatorio descartado; nenhuma senha corresponde a ele.
const UNKNOWN_USER_HASH = bcrypt.hashSync(newSessionId(), 12)

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly sessions: AuthSessionsService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.users.findUnique({
      where: { email: String(email).trim().toLowerCase() },
    })

    // Compara sempre, para o tempo de resposta nao revelar se o e-mail existe.
    const valid = await bcrypt.compare(password, user?.password_hash ?? UNKNOWN_USER_HASH)
    if (!user?.is_active || !valid) {
      throw new UnauthorizedException('E-mail ou senha inválidos.')
    }

    return this.openSession(user, Date.now())
  }

  /** Troca o token ainda valido por outro. A sessao anterior e encerrada. */
  async refresh(userId: string, accountId: string, sessionId: string, startedAt: unknown) {
    if (!canRenew(startedAt)) throw new UnauthorizedException('Sessão expirada. Entre novamente.')
    const user = await this.prisma.users.findUniqueOrThrow({ where: { id: userId } })
    if (!(await this.sessions.revoke(userId, accountId, sessionId))) {
      throw new UnauthorizedException('Sessão já renovada ou encerrada.')
    }
    return this.openSession(user, startedAt)
  }

  private async openSession(user: any, startedAt: number) {
    const sessionId = newSessionId()
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      accountId: user.account_id,
      role: user.role,
      jti: sessionId,
      startedAt,
    })
    await this.sessions.createSession(user.id, user.account_id, sessionId, accessToken)

    return {
      accessToken,
      tokenType: 'Bearer',
      user: await this.publicUser(user),
      enabledModules: [
        'documents',
        'processes',
        'organization',
        'users',
        'dashboard',
      ],
    }
  }

  async me(userId: string) {
    const user = await this.prisma.users.findUniqueOrThrow({
      where: { id: userId },
    })

    return {
      accessToken: '',
      tokenType: 'Bearer',
      user: await this.publicUser(user),
      enabledModules: [
        'documents',
        'processes',
        'organization',
        'users',
        'dashboard',
      ],
    }
  }

  async logout(userId: string, accountId: string, sessionId: string) {
    await this.sessions.revoke(userId, accountId, sessionId)
  }

  async logoutAll(userId: string, accountId: string) {
    return { revokedCount: await this.sessions.revokeAll(userId, accountId) }
  }

  async listSessions(userId: string, accountId: string, currentSessionId: string) {
    return this.sessions.list(userId, accountId, currentSessionId)
  }

  async revokeSession(userId: string, accountId: string, sessionId: string) {
    return { revoked: await this.sessions.revoke(userId, accountId, sessionId) }
  }

  private async publicUser(user: any) {
    const account = await this.prisma.accounts.findUnique({ where: { id: user.account_id }, select: { name: true } })
    return {
      id: user.id,
      accountId: user.account_id,
      accountName: account?.name ?? null,
      name: user.name,
      email: user.email,
      role: user.role,
      cpf: user.cpf,
      phone: user.phone,
      photoUrl: user.photo_url,
      department: user.department,
      jobTitle: user.job_title,
      position: user.position,
      isActive: user.is_active,
      notes: user.notes,
      createdAt: user.created_at,
      updatedAt: user.updated_at,
    }
  }
}

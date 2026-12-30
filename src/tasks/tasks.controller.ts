import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common'
import { CurrentUser } from '../auth/current-user.decorator'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { TasksService } from './tasks.service'

@UseGuards(JwtAuthGuard)
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  /** Somente tarefas pendentes: as concluidas estao no historico de cada documento. */
  @Get('my')
  my(@CurrentUser() user: any, @Query('status') status?: string, @Query('processId') processId?: string) {
    if (status && status.toLowerCase() !== 'pending') throw new BadRequestException('Somente tarefas pendentes podem ser listadas.')
    return this.tasks.my(user, { processId })
  }
}

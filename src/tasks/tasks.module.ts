import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { ResourceAccessService } from '../security/resource-access.service'
import { TasksController } from './tasks.controller'
import { TasksService } from './tasks.service'

@Module({
  imports: [AuthModule],
  controllers: [TasksController],
  providers: [ResourceAccessService, TasksService],
  exports: [TasksService],
})
export class TasksModule {}

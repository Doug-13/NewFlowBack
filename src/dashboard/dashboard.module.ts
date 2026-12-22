import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { ResourceAccessService } from '../security/resource-access.service'
import { TasksModule } from '../tasks/tasks.module'
import { DashboardController } from './dashboard.controller'
import { DashboardService } from './dashboard.service'

@Module({
  imports: [AuthModule, TasksModule],
  controllers: [DashboardController],
  providers: [ResourceAccessService, DashboardService],
})
export class DashboardModule {}

import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { ResourceAccessService } from '../security/resource-access.service'
import { ProcessesController, UserProcessMembershipsController } from './processes.controller'
import { ProcessesService } from './processes.service'

@Module({
  imports: [AuthModule],
  controllers: [ProcessesController, UserProcessMembershipsController],
  providers: [ResourceAccessService, ProcessesService],
})
export class ProcessesModule {}

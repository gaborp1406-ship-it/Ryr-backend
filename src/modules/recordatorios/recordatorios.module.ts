import { Module } from "@nestjs/common";
import { NotificacionesModule } from "../notificaciones/notificaciones.module";
import { RecordatoriosController } from "./recordatorios.controller";
import { RecordatoriosService } from "./recordatorios.service";
import { RecordatoriosRepository } from "./recordatorios.repository";

// recordatorios.module.ts
@Module({
  imports: [NotificacionesModule],
  controllers: [RecordatoriosController],
 exports: [RecordatoriosService],
  providers: [RecordatoriosService, RecordatoriosRepository],
})
export class RecordatoriosModule {}
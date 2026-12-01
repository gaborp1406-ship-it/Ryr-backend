import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RecordatoriosRepository } from './recordatorios.repository';
import { NotificacionesGateway } from '../notificaciones/notificaciones.gateway';
import { IProgramarRecordatorio } from '../notificaciones/notificaciones.interface';

const MINUTOS_ANTES = 10;

@Injectable()
export class RecordatoriosService {
  private readonly logger = new Logger(RecordatoriosService.name);

  constructor(
    private readonly repo: RecordatoriosRepository,
    private readonly gateway: NotificacionesGateway,
  ) { }

  /** Llamar al crear o reprogramar una actividad */
  programar(data: IProgramarRecordatorio) {
    return this.repo.programar(data, MINUTOS_ANTES);
  }

  /** Llamar si la actividad se cancela o el lead desiste */
  cancelar(idActividad: number) {
    return this.repo.cancelar(idActividad);
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async emitirPendientes() {
    try {
      const pendientes = await this.repo.tomarPorEnviar();

      for (const r of pendientes) {
        this.gateway.emitirRecordatorio(r.id_asesor, r);
      }

      if (pendientes.length) {
        this.logger.log(`${pendientes.length} recordatorio(s) emitido(s)`);
      }
    } catch (error) {
      this.logger.error('Error emitiendo recordatorios', error);
    }
  }

  listar(idAsesor: number) {
    return this.repo.listarPorAsesor(idAsesor);
  }

  reprogramar(idVieja: number, idNueva: number, fecha: string, hora: string) {
    return this.repo.reprogramar(idVieja, idNueva, fecha, hora, MINUTOS_ANTES);
  }

  cancelarPorLead(idLead: number) {
    return this.repo.cancelarPorLead(idLead);
  }
  marcarLeido(id: number) {
    return this.repo.marcarLeido(id);
  }

  marcarTodosLeidos(idAsesor: number) {
    return this.repo.marcarTodosLeidos(idAsesor);
  }

  eliminar(id: number) {
    return this.repo.eliminar(id);
  }

  eliminarLeidos(idAsesor: number) {
    return this.repo.eliminarLeidos(idAsesor);
  }
}
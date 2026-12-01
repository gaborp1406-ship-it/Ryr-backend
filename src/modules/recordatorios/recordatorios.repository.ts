import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { IProgramarRecordatorio, IRecordatorio } from '../notificaciones/notificaciones.interface';

const AHORA_LIMA = `timezone('America/Lima', now())`;

// Columnas que se devuelven al front (con textos ya formateados en hora de Lima)
const COLUMNAS = `
  id, id_asesor, id_lead, id_actividad, tipo_actividad,
  nombre_cliente, nombre_proyecto, lugar_plataforma, leido,
  to_char(fecha_actividad, 'DD/MM/YYYY') AS fecha_texto,
  to_char(fecha_actividad, 'HH12:MI AM') AS hora_texto,
  GREATEST(0, CEIL(EXTRACT(EPOCH FROM (fecha_actividad - ${AHORA_LIMA})) / 60))::int AS minutos_restantes
`;

@Injectable()
export class RecordatoriosRepository {
  constructor(private readonly dataSource: DataSource) { }

  /** Crea el recordatorio, o lo actualiza si la actividad fue reprogramada */
  async programar(data: IProgramarRecordatorio, minutosAntes: number): Promise<void> {
    await this.dataSource.query(
      `
    INSERT INTO com_recordatorios
      (id_asesor, id_lead, id_actividad, tipo_actividad,
       nombre_cliente, nombre_proyecto, lugar_plataforma, fecha_actividad, recordar_en)
    VALUES
      ($1, $2, $3, $4, $5, $6, $9, $7::timestamp,
       $7::timestamp - make_interval(mins => $8::int))
    ON CONFLICT (id_actividad) DO UPDATE SET
      tipo_actividad   = EXCLUDED.tipo_actividad,
      lugar_plataforma = EXCLUDED.lugar_plataforma,
      fecha_actividad  = EXCLUDED.fecha_actividad,
      recordar_en      = EXCLUDED.recordar_en,
      enviado          = false,
      leido            = false
    `,
      [
        data.id_asesor,
        data.id_lead ?? null,
        data.id_actividad,
        data.tipo_actividad,
        data.nombre_cliente ?? null,
        data.nombre_proyecto ?? null,
        data.fecha_actividad,
        minutosAntes,
        data.lugar_plataforma ?? null,
      ],
    );
  }

  async cancelar(idActividad: number): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM com_recordatorios WHERE id_actividad = $1`,
      [idActividad],
    );
  }

  /**
   * Marca como enviados y devuelve los que ya toca avisar.
   * Es un solo UPDATE atómico: aunque haya varias instancias del backend,
   * cada recordatorio sale una sola vez.
   */
  async tomarPorEnviar(): Promise<IRecordatorio[]> {
    const [rows] = await this.dataSource.query(
      `
      UPDATE com_recordatorios
      SET enviado = true
      WHERE enviado = false
        AND recordar_en <= ${AHORA_LIMA}
        AND fecha_actividad > ${AHORA_LIMA}
      RETURNING ${COLUMNAS}
      `,
    );
    return rows;
  }

  async listarPorAsesor(idAsesor: number): Promise<IRecordatorio[]> {
    return this.dataSource.query(
      `
      SELECT ${COLUMNAS}
      FROM com_recordatorios
      WHERE id_asesor = $1
        AND enviado = true
        AND fecha_actividad >= ${AHORA_LIMA} - interval '1 hour'
      ORDER BY fecha_actividad ASC
      LIMIT 50
      `,
      [idAsesor],
    );
  }

  async marcarLeido(id: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE com_recordatorios SET leido = TRUE WHERE id = $1`,
      [id],
    );
  }

  async marcarTodosLeidos(idAsesor: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE com_recordatorios SET leido = TRUE WHERE id_asesor = $1 AND leido = FALSE`,
      [idAsesor],
    );


  }
  /** Mueve el recordatorio de la actividad vieja a la nueva (reprogramación) */
  async reprogramar(
    idActividadVieja: number,
    idActividadNueva: number,
    fecha: string,
    hora: string,
    minutosAntes: number,
  ): Promise<void> {
    // A) Si existía recordatorio: se elimina el viejo y se crea uno nuevo con sus mismos datos
    await this.dataSource.query(
      `
    WITH viejo AS (
      DELETE FROM com_recordatorios WHERE id_actividad = $1 RETURNING *
    )
    INSERT INTO com_recordatorios
      (id_asesor, id_lead, id_actividad, tipo_actividad, nombre_cliente,
       nombre_proyecto, lugar_plataforma, fecha_actividad, recordar_en)
    SELECT
      id_asesor, id_lead, $2::bigint, tipo_actividad, nombre_cliente,
      nombre_proyecto, lugar_plataforma,
      ($3::date + $4::time),
      ($3::date + $4::time) - make_interval(mins => $5::int)
    FROM viejo
    ON CONFLICT (id_actividad) DO NOTHING
    `,
      [idActividadVieja, idActividadNueva, fecha, hora, minutosAntes],
    );

    // B) Si NO existía (actividad anterior al sistema de recordatorios): se crea desde la actividad.
    //    Si el paso A ya lo creó, el ON CONFLICT lo ignora.
    await this.dataSource.query(
      `
    INSERT INTO com_recordatorios
      (id_asesor, id_lead, id_actividad, tipo_actividad,
       lugar_plataforma, fecha_actividad, recordar_en)
    SELECT
      a.id_asesor, a.id_lead, a.id,
      'Reunión',
      a.lugar_plataforma,
      ($2::date + $3::time),
      ($2::date + $3::time) - make_interval(mins => $4::int)
    FROM cal_actividades_asesores a
    WHERE a.id = $1
    ON CONFLICT (id_actividad) DO NOTHING
    `,
      [idActividadNueva, fecha, hora, minutosAntes],
    );
  }

  /** Para desistimientos: cancela todos los recordatorios pendientes del lead */
  async cancelarPorLead(idLead: number): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM com_recordatorios WHERE id_lead = $1 AND fecha_actividad > timezone('America/Lima', now())`,
      [idLead],
    );
  }

  async eliminar(id: number): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM com_recordatorios WHERE id = $1`,
      [id],
    );
  }

  async eliminarLeidos(idAsesor: number): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM com_recordatorios WHERE id_asesor = $1 AND leido = TRUE AND enviado = TRUE`,
      [idAsesor],
    );
  }
}
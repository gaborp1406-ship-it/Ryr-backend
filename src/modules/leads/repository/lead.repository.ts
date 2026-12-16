import { Injectable, Query } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { IActualizarLeadDniProyecto, IAsignarLeadsReservados, ICierreFila, IClientePotencial, IClientePotencialRow, ICrearLead, IEtapa, IGuardarDatosCierre, IImportarLeads, IImportarLeadsResultado, ILeadCreado, ILeadDiario, ILeadReservadoResultado, IListarClientesPotenciales, IListarEtapas, IReasignarLead, IReasignarLeadResultado, IReporteCierres } from '../interface/leads.interface';
import { LeadsSemanalRyrQueryDto } from '../dto.ts/leads-semanal-ryr.dto';
import { ILeadsSemanalFila } from '../interface/leads-semanal-ryr.interface';
import { GuardarInteresProyectosDto } from '../dto.ts/InteresProyectoDto';
@Injectable()
export class LeadRepository {
  constructor(private dataSource: DataSource) { }

  async gen_listar_lead_diarios(id_trabajador: number) {
    const result: ILeadDiario[] = await this.dataSource.query(
      `SELECT * FROM com_listar_leads_diarios_v7($1)`,
      [id_trabajador],
    );

    return result;
  }
  async crear_lead(data: ICrearLead): Promise<ILeadCreado> {

    const result: ILeadCreado[] = await this.dataSource.query(
      `
      SELECT *
      FROM fn_crear_lead_v8(
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7
      )
    `,
      [
        data.id_asesor,          // trabajador que registra
        data.id_proyecto,
        data.nombre_cliente,
        data.dni_cliente,
        data.telefono_cliente,
        data.id_fuente,
        data.usuario_creacion,
      ],
    );

    if (!result.length) {
      throw new Error('La función fn_crear_lead no devolvió información');
    }

    return result[0];
  }

  async asignar_leads_reservados(
    data: IAsignarLeadsReservados,
  ): Promise<ILeadReservadoResultado[]> {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_asignar_leads_reservados($1::bigint, $2, $3)
    `,
      [
        data.id_importacion ?? null,
        data.id_asesor,
        data.usuario_creacion,
      ],
    );
  }



  async fn_listar_proyectos_lead(idLead: number) {
    return this.dataSource.query(
      `SELECT * FROM fn_listar_proyectos_lead($1)`,
      [idLead],
    );
  }

  async fn_cambiar_proyecto_principal_lead_v2(
    idLead: number,
    idProyecto: number,
    usuarioModificacion: number,
  ) {
    const result = await this.dataSource.query(
      `SELECT * FROM fn_cambiar_proyecto_principal_lead_v2($1, $2, $3)`,
      [idLead, idProyecto, usuarioModificacion],
    );
    return result[0];
  }

  async leads_semanal_ryr(
    data: LeadsSemanalRyrQueryDto,
  ): Promise<ILeadsSemanalFila[]> {
    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_leads_semanal_ryr(
        $1::date,
        $2::date,
        $3::int,
        $4::jsonb
      )
    `,
      [
        data.fecha_inicio,
        data.fecha_fin,
        data.id_asesor ?? null,
        data.ids_proyecto?.length
          ? data.ids_proyecto
          : null,

      ],
    );
  }



  async registrar_origen_cliente(
    idLead: number,
    respuesta: string,
  ): Promise<boolean> {
    const result = await this.dataSource.query(
      `
    SELECT public.fn_registrar_origen_cliente(
      $1::int8,
      $2::text
    ) AS registrado
  `,
      [idLead, respuesta],
    );
    return result[0].registrado;
  }

 async obtener_origen_cliente(
  idLead: number,
): Promise<{ origen_cliente: boolean; respuesta: string | null; fecha_creacion: string | null }> {
 const result = await this.dataSource.query(
  `
  SELECT
    l.origen_cliente,
    o.respuesta,
    to_char(o.fecha_creacion, 'YYYY-MM-DD"T"HH24:MI:SS') AS fecha_creacion
  FROM public.com_leads l
  LEFT JOIN public.com_leads_origen o ON o.id_lead = l.id
  WHERE l.id = $1::int8
  `,
  [idLead],
);

  return {
    origen_cliente: result[0]?.origen_cliente ?? false,
    respuesta: result[0]?.respuesta ?? null,
    fecha_creacion: result[0]?.fecha_creacion ?? null,
  };
}


  async fn_guardar_interes_proyectos_lead(dto: GuardarInteresProyectosDto) {
    const result = await this.dataSource.query(
      `SELECT * FROM fn_guardar_interes_proyectos_lead($1, $2::jsonb, $3, $4)`,
      [
        dto.id_lead,
        JSON.stringify(dto.intereses),
        dto.id_proyecto_principal ?? null,
        dto.usuario_modificacion,
      ],
    );
    return result[0];
  }
  async importar_leads(
    data: IImportarLeads,
  ): Promise<IImportarLeadsResultado[]> {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_importar_leads_v2($1, $2::jsonb, $3)
    `,
      [
        data.id_asesores,
        JSON.stringify(data.leads),
        data.usuario_creacion,
      ],
    );
  }

  async validarLeadDuplicado(
    dni: string,
    telefono: string
  ) {

    const result = await this.dataSource.query(
      `
      SELECT *
      FROM fn_validar_lead_duplicado(
        $1,
        $2
      )
    `,
      [
        dni,
        telefono
      ]
    );

    return result[0];
  }
  async editarMensajeLeadEtapaContacto(
    id: number,
    mensaje: string
  ) {
    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_editar_mensaje_lead_etapa_contacto(
      $1,
      $2
    )
    `,
      [
        id,
        mensaje
      ]
    );

    return result[0];
  }

  async obtenerLeadsPorEtapaActual(
    idEtapa?: number,
    idAgente?: number,
    fechaInicio?: string,
    fechaFin?: string
  ) {
    const result = await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_obtener_leads_por_etapa_actual(
        $1,
        $2,
        $3,
        $4
      )
    `,
      [
        idEtapa ?? null,
        idAgente ?? null,
        fechaInicio ?? null,
        fechaFin ?? null
      ]
    );

    return result;
  }

  async reabrirLeadEtapa(idLeadEtapa: number) {
    const result = await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_reabrir_lead_etapa($1)
    `,
      [idLeadEtapa]
    );

    return result;
  }

  async embudoCliente(idLead: number) {
    const rows = await this.dataSource.query(
      `SELECT public.com_embudo_cliente($1) AS data`,
      [idLead]
    );
    return rows[0]?.data ?? null;
  }
  async exportarCierres(
    fechaInicio?: string,
    fechaFin?: string,
    idAsesor?: number
  ) {
    const result = await this.dataSource.query(
      `
      SELECT *
      FROM public.com_exportar_cierres(
        $1::date,
        $2::date,
        $3::integer
      )
    `,
      [
        fechaInicio ?? null,
        fechaFin ?? null,
        idAsesor ?? null
      ]
    );

    return result;
  }

  async exportarClientesPotenciales(
    fechaInicio?: string,
    fechaFin?: string,
    idAsesor?: number,
    etapas?: number[]
  ) {
    const result = await this.dataSource.query(
      `
    SELECT *
    FROM public.com_exportar_clientes_potenciales(
      $1::date, $2::date, $3::integer, $4::integer[]
    )
    `,
      [
        fechaInicio ?? null,
        fechaFin ?? null,
        idAsesor ?? null,
        etapas && etapas.length ? etapas : null,
      ]
    );

    return result;
  }


  async listar_clientes_potenciales(data: IListarClientesPotenciales) {

    const result: IClientePotencialRow[] =
      await this.dataSource.query(
        `
      SELECT *
      FROM com_listar_clientes_potenciales_v2(
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        $10
      )
      `,
        [
          data.busqueda ?? null,
          data.fecha_inicio ?? null,
          data.fecha_fin ?? null,
          data.id_asesor ?? null,
          data.id_fuente ?? null,
          data.id_proyecto ?? null,
          data.id_fase ?? null,
          data.id_etapa ?? null,
          data.limit ?? null,    // 👈 p_limit
          data.offset ?? 0,      // 👈 p_offset
        ],
      );

    return result;
  }

  // NUEVO
  async listar_etapas(data: IListarEtapas) {

    const result: IEtapa[] =
      await this.dataSource.query(
        `
      SELECT *
      FROM com_listar_etapas($1)
      `,
        [data.id_fase ?? null],
      );

    return result;
  }


  async guardar_datos_cierre(data: IGuardarDatosCierre) {

    const conEstacionamiento = !!data.incluye_estacionamiento;

    const result: { id: number }[] =
      await this.dataSource.query(
        `
      WITH up AS (
        INSERT INTO com_leads_cierre_datos (
          id_etapa_cierre,
          id_proyecto,
          numero_departamento,
          fecha_cierre,
          monto_departamento,
          separacion_pagada,
          observaciones,
          incluye_estacionamiento,
          numero_estacionamiento,
          monto_estacionamiento,
          moneda
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT (id_etapa_cierre) DO UPDATE SET
          id_proyecto             = EXCLUDED.id_proyecto,
          numero_departamento     = EXCLUDED.numero_departamento,
          fecha_cierre            = EXCLUDED.fecha_cierre,
          monto_departamento      = EXCLUDED.monto_departamento,
          separacion_pagada       = EXCLUDED.separacion_pagada,
          observaciones           = EXCLUDED.observaciones,
          incluye_estacionamiento = EXCLUDED.incluye_estacionamiento,
          numero_estacionamiento  = EXCLUDED.numero_estacionamiento,
          monto_estacionamiento   = EXCLUDED.monto_estacionamiento,
          moneda                  = EXCLUDED.moneda,
          fecha_modificacion      = now()
        RETURNING id
      ),
      flag AS (
        UPDATE com_leads_etapa_cierre
        SET datos_cierre = true
        WHERE id = $1
        RETURNING id
      )
      SELECT id FROM up
      `,
        [
          data.id_etapa_cierre,
          data.id_proyecto,
          data.numero_departamento.trim(),
          data.fecha_cierre,
          data.monto_departamento,
          data.separacion_pagada ?? null,
          data.observaciones?.trim() || null,
          conEstacionamiento,
          conEstacionamiento ? data.numero_estacionamiento?.trim() : null,
          conEstacionamiento ? data.monto_estacionamiento : null,
          data.moneda,
        ],
      );

    return result[0];
  }

  async obtener_datos_cierre(id_etapa_cierre: number) {

    const result =
      await this.dataSource.query(
        `
      SELECT
        c.datos_cierre,
        fp.id     AS forma_pago_id,
        fp.nombre AS forma_pago_nombre,
        d.id,
        d.id_etapa_cierre,
        d.id_proyecto,
        d.numero_departamento,
        to_char(d.fecha_cierre, 'YYYY-MM-DD') AS fecha_cierre,
        d.monto_departamento::float8          AS monto_departamento,
        d.separacion_pagada::float8           AS separacion_pagada,
        d.observaciones,
        d.incluye_estacionamiento,
        d.numero_estacionamiento,
        d.monto_estacionamiento::float8       AS monto_estacionamiento,
        d.moneda
      FROM com_leads_etapa_cierre c
      JOIN com_leads_etapas e ON e.id = c.id_lead_etapa
      LEFT JOIN com_leads_cierre_datos d ON d.id_etapa_cierre = c.id
      -- Forma de pago = tipo_credito de la etapa de Negociación
      LEFT JOIN LATERAL (
        SELECT o.id, o.nombre
        FROM com_leads_etapa_negociacion n
        JOIN com_leads_etapas en ON en.id = n.id_lead_etapa
        JOIN gen_listado_opciones o ON o.id = n.tipo_credito
        WHERE en.id_lead = e.id_lead
        ORDER BY n.id DESC
        LIMIT 1
      ) fp ON true
      -- =========================================================
      WHERE c.id = $1
      `,
        [id_etapa_cierre],
      );

    const row = result[0];
    if (!row) return { datos_cierre: false, datos: null, forma_pago: null };

    return {
      datos_cierre: row.datos_cierre,
      forma_pago: row.forma_pago_id
        ? { id: Number(row.forma_pago_id), nombre: row.forma_pago_nombre }
        : null,
      datos: row.id
        ? {
          id: Number(row.id),
          id_etapa_cierre: Number(row.id_etapa_cierre),
          id_proyecto: Number(row.id_proyecto),
          numero_departamento: row.numero_departamento,
          fecha_cierre: row.fecha_cierre,
          monto_departamento: row.monto_departamento,
          separacion_pagada: row.separacion_pagada,
          observaciones: row.observaciones,
          incluye_estacionamiento: row.incluye_estacionamiento,
          numero_estacionamiento: row.numero_estacionamiento,
          monto_estacionamiento: row.monto_estacionamiento,
          moneda: row.moneda,
        }
        : null,
    };
  }

  async reporte_cierres(data: IReporteCierres) {

    const result: ICierreFila[] =
      await this.dataSource.query(
        `
      SELECT *
      FROM fn_reporte_cierres($1, $2, $3, $4, $5, $6)
      `,
        [
          data.fecha_inicio ?? null,
          data.fecha_fin ?? null,
          data.id_agente ?? null,
          data.tipo_venta ?? null,
          data.limit ?? null,
          data.offset ?? 0,
        ],
      );

    return result;
  }


  async actualizar_lead_dni_proyecto(
    data: IActualizarLeadDniProyecto,
  ) {
    await this.dataSource.query(
      `
    SELECT public.fn_actualizar_lead_dni_proyecto(
      $1, $2, $3, $4, $5, $6
    )
    `,
      [
        data.id_lead,
        data.dni_cliente ?? null,
        data.id_proyecto,
        data.usuario_modificacion,
        data.nombres ?? null,
        data.telefono ?? null,
      ],
    );

    return { mensaje: 'Datos actualizados correctamente.' };
  }


  async reasignar_lead(data: IReasignarLead) {
    const result: IReasignarLeadResultado[] = await this.dataSource.query(
      `SELECT * FROM fn_reasignar_lead($1, $2, $3, $4, $5)`,
      [
        data.id_lead,
        data.id_asesor_nuevo,
        data.usuario_modificacion,
        data.motivo ?? 'SIN_RESPUESTA',
        data.observacion ?? null,
      ],
    );

    return result[0];
  }

  async obtenerEtapaActualLead(id_lead: number) {
    const result = await this.dataSource.query(
      `
      SELECT *
      FROM fn_obtener_etapa_actual_lead($1)
    `,
      [id_lead],
    );

    return result;
  }


  async obtenerDetalleActividad(id_actividad: number) {
    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_detalle_actividad_asesor($1)
    `,
      [id_actividad],
    );

    return result;
  }

  async obtenerDetalleLead(id_lead: number) {
    const result = await this.dataSource.query(
      `
      SELECT *
      FROM fn_obtener_detalle_lead_cliente_v2($1)
    `,
      [id_lead],
    );

    return result[0];
  }

  async finalizarEtapaLeadAsignacion(id_lead_etapa: number) {
    const result = await this.dataSource.query(
      `
    SELECT fn_finalizar_etapa_asignacion($1) AS finalizado
    `,
      [id_lead_etapa],
    );

    return result[0];
  }








  async obtenerInfoEstadoContactoLead(id_lead: number) {
    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_info_estado_contacto_lead($1)
    `,
      [id_lead],
    );

    return result[0];
  }

  async obtenerInfoEstadoReunionLead(id_lead: number) {
    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_info_reunion($1)
    `,
      [id_lead],
    );

    return result[0];
  }
  async obtenerHistorialCorreo(
    id_estado_contacto: number,
    tipo_historial: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_historial_contacto_correo($1, $2)
    `,
      [id_estado_contacto, tipo_historial],
    );
  }

  async obtenerHistorialWhatsapp(
    id_estado_contacto: number,
    tipo_historial: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_historial_contacto_whatsapp($1, $2)
    `,
      [id_estado_contacto, tipo_historial],
    );
  }

  async obtenerHistorialLlamadas(
    id_etapa_lead: number,
    tipo_historial: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_historial_contacto_llamadas($1, $2)
    `,
      [id_etapa_lead, tipo_historial],
    );
  }





  async registrarWhatsapp(data: {
    id_estado_contacto: number;
    url_evidencia: string;
    mensaje?: string;
    tipo_historial: number;
  }) {
    const result = await this.dataSource.query(
      `
      SELECT fn_guardar_whatsapp_evidencia(
        $1,
        $2,
        $3,
        $4
      ) AS id
    `,
      [
        data.id_estado_contacto,
        data.url_evidencia,
        data.mensaje ?? null,
        data.tipo_historial,
      ],
    );

    return result[0];
  }

  async registrarCorreo(data: {
    id_estado_contacto: number;
    url_evidencia: string;
    mensaje?: string;
    tipo_historial: number;
  }) {
    const result = await this.dataSource.query(
      `
      SELECT fn_guardar_correo_evidencia(
        $1,
        $2,
        $3,
        $4
      ) AS id
    `,
      [
        data.id_estado_contacto,
        data.url_evidencia,
        data.mensaje ?? null,
        data.tipo_historial,
      ],
    );

    return result[0];
  }

  async registrarLlamada(data: any) {


    const result = await this.dataSource.query(
      `
 SELECT fn_guardar_llamada_evidencia(
    $1,
    $2,
    $3,
    $4,
    $5
 ) AS id
 `,
      [
        data.id_estado_contacto,
        data.fecha_inicio,
        data.fecha_fin ?? null,
        data.contestada ?? false,
        data.grabacion_url ?? null
      ]
    );


    return result[0];

  }



  async obtenerInfoDesistioLead(
    idLead: number
  ) {

    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_info_desistio_lead($1)
    `,
      [
        idLead
      ]
    );

    return result;

  }

  async obtenerInfoDesistioLeadOpo(
    idLead: number
  ) {

    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_info_desistio_oportunidad_lead($1)
    `,
      [
        idLead
      ]
    );

    return result;

  }




  async agendarReunion(
    data: {
      idAsesor: number;
      idLead: number;
      idTipoActividad: number;
      titulo: string;
      descripcion: string;
      fecha: string;
      hora: string;
      idUsuarioCreacion: number;
      lugar_plataforma: string;
    }
  ) {


    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_agendar_reunion(
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      $9
    )
    `,
      [
        data.idAsesor,
        data.idLead,
        data.idTipoActividad,
        data.titulo,
        data.descripcion,
        data.fecha,
        data.hora,
        data.idUsuarioCreacion,
        data.lugar_plataforma
      ]
    );


    return result[0] ?? null;

  }


  async agendarLlamada(data: {
    idAsesor: number;
    idLead: number;
    idTipoActividad: number;
    titulo: string;
    descripcion: string;
    fecha: string;
    hora: string;
    idUsuarioCreacion: number;
    lugar_plataforma: string;
  }) {
    const result = await this.dataSource.query(
      `SELECT * FROM fn_agendar_llamada($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        data.idAsesor,
        data.idLead,
        data.idTipoActividad,
        data.titulo,
        data.descripcion,
        data.fecha,
        data.hora,
        data.idUsuarioCreacion,
        data.lugar_plataforma,
      ],
    );

    return result[0] ?? null;
  }

  async agendarReunionAtencion(
    data: {
      idAsesor: number;
      idLead: number;
      idTipoActividad: number;
      titulo: string;
      descripcion: string;
      fecha: string;
      hora: string;
      idUsuarioCreacion: number;
      lugar_plataforma: string;
    }
  ) {


    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_agendar_reunion_etapa_atencion(
      $1,
      $2,
      $3,
      $4,
      $5,
      $6,
      $7,
      $8,
      $9
    )
    `,
      [
        data.idAsesor,
        data.idLead,
        data.idTipoActividad,
        data.titulo,
        data.descripcion,
        data.fecha,
        data.hora,
        data.idUsuarioCreacion,
        data.lugar_plataforma
      ]
    );


    return result[0] ?? null;

  }


  async listarActividadesAsesores(
    data: {
      fechaInicio?: string | null;
      fechaFin?: string | null;
      idAsesor?: number | null;
      idTipoActividad?: number | null;
      estado?: number | null;
    }
  ) {

    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_listar_actividades_asesores(
      $1,
      $2,
      $3,
      $4,
      $5
    )
    `,
      [
        data.fechaInicio ?? null,
        data.fechaFin ?? null,
        data.idAsesor ?? null,
        data.idTipoActividad ?? null,
        data.estado ?? null,
      ]
    );

  }

  async obtenerActividadLead(idLead: number) {
    return await this.dataSource.query(
      `
      SELECT *
      FROM fn_obtener_actividad_lead($1)
    `,
      [idLead],
    );
  }
  async registrarFinActividad(idActividad: number, fecha: string, hora: string): Promise<boolean> {
    const result = await this.dataSource.query(
      `SELECT fn_registrar_fin_actividad($1, $2, $3) AS ok`,
      [idActividad, fecha, hora],
    );
    return result[0]?.ok ?? false;
  }
  async actualizarFechaHoraActividad(idActividad: number, fecha: string, hora: string) {
    return await this.dataSource.query(
      `SELECT fn_reprogramar_actividad($1, $2, $3)`,
      [idActividad, fecha, hora],
    );
  }

  async finalizarEtapaContactoAgendarReunion(data: {
    id_lead: number;
  }) {

    const result = await this.dataSource.query(
      `
    SELECT fn_finalizar_etapa_contacto_agendarreunion(
      $1
    ) AS estado
    `,
      [
        data.id_lead
      ]
    );

    return result[0];

  }

  async obtenerInfoAgendarReuLead(idLead: number) {

    const result = await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_info_agendarreu_lead($1)
    `,
      [idLead]
    );

    return result;

  }

  // Repository
  async registrarWhatsappreunion(data: {
    id_estado_reunion: number;
    fecha: string;
    hora: string;
    tipo_historial: number;
  }) {
    const result = await this.dataSource.query(
      `
    SELECT fn_guardar_whatsapp_evidencia_reunion(
      $1,
      $2,
      $3,
      $4
    ) AS id
  `,
      [
        data.id_estado_reunion,
        data.fecha,
        data.hora,
        data.tipo_historial,
      ],
    );

    return result[0];
  }

  async registrarCorreoreunion(data: {
    id_estado_reunion: number;
    url_evidencia: string;
    mensaje?: string;
    tipo_historial: number;
  }) {
    const result = await this.dataSource.query(
      `
      SELECT fn_guardar_correo_evidencia_reunion(
        $1,
        $2,
        $3,
        $4
      ) AS id
    `,
      [
        data.id_estado_reunion,
        data.url_evidencia,
        data.mensaje ?? null,
        data.tipo_historial,
      ],
    );

    return result[0];
  }

  async obtenerHistorialCorreoReunion(
    id_estado_reunion: number,
    tipo_historial: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_historial_contacto_correo_reunion($1, $2)
    `,
      [id_estado_reunion, tipo_historial],
    );
  }

  async obtenerHistorialWhatsappReunion(
    id_estado_reunion: number,
    tipo_historial: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_historial_contacto_whatsapp_reunion($1, $2)
    `,
      [id_estado_reunion, tipo_historial],
    );
  }

  async obtenerTodasActividades(id_lead: number) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM fn_obtener_todas_actividades($1)
    `,
      [id_lead],
    );
  }
  async finalizarEtapaAtencion(id_lead: number) {
    return await this.dataSource.query(
      `
    SELECT fn_finalizar_etapa_atencion($1) AS resultado
    `,
      [id_lead],
    );
  }


  async finalizarEtapaContactoDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    const result = await this.dataSource.query(
      `
      SELECT fn_finalizar_etapa_contacto_desistio(
        $1,
        $2,
        $3
      ) AS resultado
    `,
      [
        id_lead,
        motivo ?? null,
        motivo_otro ?? null,
      ],
    );

    return result[0];
  }

  async finalizarEtapaOportunidadDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    const result = await this.dataSource.query(
      `
      SELECT fn_finalizar_etapa_oportunidad_desistio(
        $1,
        $2,
        $3
      ) AS resultado
    `,
      [
        id_lead,
        motivo ?? null,
        motivo_otro ?? null,
      ],
    );

    return result[0];
  }

  async finalizarEtapaNegociacionDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    const result = await this.dataSource.query(
      `
      SELECT fn_finalizar_etapa_negociacion_desistio(
        $1,
        $2,
        $3
      ) AS resultado
    `,
      [
        id_lead,
        motivo ?? null,
        motivo_otro ?? null,
      ],
    );

    return result[0];
  }

  async finalizarEtapaCierreDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    const result = await this.dataSource.query(
      `
      SELECT fn_finalizar_etapa_cierre_desistio(
        $1,
        $2,
        $3
      ) AS resultado
    `,
      [
        id_lead,
        motivo ?? null,
        motivo_otro ?? null,
      ],
    );

    return result[0];
  }




  async finalizarEtapaNegociacion(id_lead: number) {
    return await this.dataSource.query(
      `
      SELECT fn_finalizar_etapa_negociacion($1) AS resultado
    `,
      [id_lead],
    );
  }


  async finalizarEtapaCierre(id_lead: number) {
    return await this.dataSource.query(
      `
      SELECT fn_finalizar_etapa_cierre($1) AS resultado
    `,
      [id_lead],
    );
  }


  async finalizarActividad(id_actividad: number) {
    return await this.dataSource.query(
      `
      SELECT fn_finalizar_actividad($1) AS resultado
    `,
      [id_actividad],
    );
  }


  async registrarPrimerContacto(id_estado_contacto: number) {
    const result = await this.dataSource.query(
      `
      SELECT fn_registrar_primer_contacto($1);
    `,
      [id_estado_contacto],
    );

    return result[0];
  }
  async actualizarChecklistNegociacion(
    id_lead_etapa: number,
    campo: string,
    valor: boolean | number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_actualizar_checklist_negociacion($1, $2, $3)
    `,
      [
        id_lead_etapa,
        campo,
        String(valor),
      ],
    );
  }

  async obtenerChecklistNegociacion(
    id_lead: number,
  ) {
    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_obtener_checklist_negociacion($1)
    `,
      [id_lead],
    );
  }




  async actualizarChecklistCierre(
    id_lead_etapa: number,
    campo: string,
    valor: boolean,
  ) {
    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_actualizar_checklist_cierre($1, $2, $3)
    `,
      [
        id_lead_etapa,
        campo,
        valor,
      ],
    );
  }

  async obtenerChecklistCierre(
    id_lead: number,
  ) {
    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_obtener_checklist_cierre($1)
    `,
      [id_lead],
    );
  }

  async registrarDocumentoCierre(data: {
    id_etapa_cierre: number;
    nombre_documento: string;
    url_documento: string;
    tipo_documento?: string;
  }) {

    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_registrar_documento_cierre(
        $1,
        $2,
        $3,
        $4
      )
    `,
      [
        data.id_etapa_cierre,
        data.nombre_documento,
        data.url_documento,
        data.tipo_documento ?? null,
      ],
    );
  }


  async actualizarDocumentoNegociacion(data: {
    id: number;
    campo: string;
    url: string;
  }) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_actualizar_documento_negociacion(
      $1,
      $2,
      $3
    )
    `,
      [
        data.id,
        data.campo,
        data.url,
      ],
    );
  }
  async obtenerDocumentosCierre(id_etapa_cierre: number) {

    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_obtener_documentos_cierre($1)
    `,
      [id_etapa_cierre],
    );
  }
  async eliminarDocumentoCierre(
    id: number,
  ) {
    return await this.dataSource.query(
      `
      SELECT *
      FROM public.fn_eliminar_documento_cierre($1)
    `,
      [
        id,
      ],
    );
  }
  async guardarMensajeLeadEtapaContacto(
    id_lead_etapa_contacto: number,
    mensaje: string,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_guardar_mensaje_lead_etapa_contacto($1, $2)
    `,
      [
        id_lead_etapa_contacto,
        mensaje,
      ],
    );
  }

  async obtenerHistorialMensajesLeadEtapaContacto(
    id_lead_etapa_contacto: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_obtener_historial_mensajes_lead_etapa_contacto($1)
    `,
      [
        id_lead_etapa_contacto,
      ],
    );
  }

  async verificarLeadReasignado(id_lead: number) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_verificar_lead_reasignado($1)
    `,
      [id_lead],
    );
  }

  async guardarMensajeLeadEtapaReunion(
    id_lead_etapa_reunion: number,
    mensaje: string,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_guardar_mensaje_lead_etapa_reunion($1, $2)
    `,
      [
        id_lead_etapa_reunion,
        mensaje,
      ],
    );
  }

  async obtenerHistorialMensajesLeadEtapaReunion(
    id_lead_etapa_reunion: number,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_obtener_historial_mensajes_lead_etapa_reunion($1)
    `,
      [
        id_lead_etapa_reunion,
      ],
    );
  }

  async obtenerLeadsDesistidos(
    id_agente: number | null,
    fecha_inicio: string | null,
    fecha_fin: string | null,
    estado_contacto: string | null,
  ) {
    return await this.dataSource.query(
      `
    SELECT *
    FROM public.fn_obtener_leads_desistidos($1::integer, $2::date, $3::date, $4::text)
    `,
      [
        id_agente,
        fecha_inicio,
        fecha_fin,
        estado_contacto,
      ],
    );
  }
}

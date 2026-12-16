import { BadRequestException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { LeadRepository } from './repository/lead.repository';
import { IActualizarLeadDniProyecto, IAsignarLeadsReservados, ICierreFila, IClientePotencial, ICrearLead, IGuardarDatosCierre, IImportarLeads, IListarClientesPotenciales, IListarEtapas, IReasignarLead, IReporteCierres, TMoneda } from './interface/leads.interface';
import { SupabaseClient } from '@supabase/supabase-js';
import { NotificacionesGateway } from '../notificaciones/notificaciones.gateway';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { ICrearNotificacion } from '../notificaciones/notificaciones.interface';
import { RecordatoriosService } from '../recordatorios/recordatorios.service';
import * as ExcelJS from 'exceljs';
import { ILeadsSemana, ILeadsSemanalFila } from './interface/leads-semanal-ryr.interface';
import { LeadsSemanalRyrQueryDto } from './dto.ts/leads-semanal-ryr.dto';
import { CambiarProyectoPrincipalDto } from './dto.ts/CambiarProyectoPrincipalDto';
import { GuardarInteresProyectosDto } from './dto.ts/InteresProyectoDto';
import { RegistrarOrigenClienteDto } from './dto.ts/registrar-origen-cliente.dto';

@Injectable()
export class LeadService {
  constructor(private leadRepository: LeadRepository,
    private readonly notificacionesService: NotificacionesService,
    private readonly RecordatoriosService: RecordatoriosService,
    @Inject("SUPABASE_CLIENT")
    private readonly supabase: SupabaseClient,
  ) { }


  private async subirEvidenciaBase64(base64: string): Promise<string> {

    try {

      // Separar metadata del base64
      const matches = base64.match(/^data:(.+);base64,(.+)$/);

      let contentType = "image/png";
      let dataBase64 = base64;

      if (matches) {
        contentType = matches[1];
        dataBase64 = matches[2];
      }

      // convertir base64 a buffer
      const buffer = Buffer.from(dataBase64, "base64");


      // extensión
      const extension = contentType.split("/")[1] || "png";


      // nombre único
      const fileName = `evidencias/${Date.now()}-${Math.random()
        .toString(36)
        .substring(7)}.${extension}`;


      const { error } = await this.supabase.storage
        .from("leadevidencia")
        .upload(fileName, buffer, {
          contentType,
          upsert: true,
        });


      if (error) {
        throw error;
      }


      const { data } = this.supabase.storage
        .from("leadevidencia")
        .getPublicUrl(fileName);


      return data.publicUrl;


    } catch (error) {

      console.log("Error subiendo evidencia:", error);
      throw error;

    }

  }


  async listarleadsdiarios(id_trabajador: number) {
    try {
      const result =
        await this.leadRepository.gen_listar_lead_diarios(id_trabajador);

      if (!result) {
        throw new Error('Error inesperado al listar leads');
      }

      return result;
    } catch (error) {
      console.log('Error al listar leads:', error);
    }
  }


  async crearLead(data: ICrearLead) {
    try {
      const result = await this.leadRepository.crear_lead(data);

      if (!result) {
        throw new Error('No se pudo procesar el lead');
      }

      // Datos originales para poder reintentar con el botón "Derivar".
      // Se quita es_reintento para no guardarlo en la notificación.
      const { es_reintento, ...datosLead } = data;

      // 1. CLIENTE YA TIENE LEAD ACTIVO EN EL MISMO PROYECTO
      if (result.accion === 'ALERTA') {
        if (
          result.debe_notificar &&
          result.id_asesor_anterior &&
          result.id_lead_anterior
        ) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_asesor_anterior,
            id_lead: result.id_lead_anterior,
            tipo: 'CLIENTE_ACTIVO_MISMO_PROYECTO',
            titulo: 'Cliente preguntando nuevamente',
            mensaje:
              'El cliente está preguntando nuevamente por el proyecto. Contáctalo.',
          });
        }
        return result;
      }

      // 2. NUEVO LEAD - OTRO PROYECTO
      if (result.accion === 'CREADO_NUEVO_PROYECTO') {
        if (result.debe_notificar && result.id_asesor && result.id_lead) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_asesor,
            id_lead: result.id_lead,
            tipo: 'NUEVO_LEAD',
            titulo: 'Cliente preguntando por otro proyecto',
            mensaje:
              result.mensaje ||
              'El cliente está interesado en otro proyecto. Revisa el nuevo lead.',
          });
        }
        return result;
      }

      // 3. ASESOR ANTERIOR NO ACTIVO -> notifica al creador, con botón Derivar
      if (result.accion === 'PENDIENTE_ASESOR_NO_ACTIVO') {
        if (
          !es_reintento &&
          result.debe_notificar &&
          result.id_usuario_notificacion &&
          result.id_lead_anterior
        ) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_usuario_notificacion,
            id_lead: result.id_lead_anterior,
            tipo: 'LEAD_PENDIENTE_ASESOR_NO_ACTIVO',
            titulo: 'Lead pendiente de registro',
            mensaje:
              result.mensaje ||
              'El asesor que atiende actualmente al cliente no se encuentra activo. El nuevo lead queda pendiente de registro.',
            datos: datosLead,
          });
        }
        return result;
      }

      // 4. NO HAY ASESORES ACTIVOS -> notifica al creador, con botón Derivar
      if (result.accion === 'SIN_ASESOR_ACTIVO') {
        if (
          !es_reintento &&
          result.debe_notificar &&
          result.id_usuario_notificacion
        ) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_usuario_notificacion,
            id_lead: null,
            tipo: 'SIN_ASESOR_ACTIVO',
            titulo: 'Lead pendiente: sin asesores activos',
            mensaje:
              result.mensaje ||
              'No había asesores activos. Deriva el lead cuando haya alguno disponible.',
            datos: datosLead,
          });
        }
        return result;
      }

      // 5. NUEVO LEAD NORMAL
      if (result.accion === 'CREADO') {
        if (result.debe_notificar && result.id_asesor && result.id_lead) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_asesor,
            id_lead: result.id_lead,
            tipo: 'NUEVO_LEAD',
            titulo: 'Nuevo lead asignado',
            mensaje:
              result.mensaje ||
              'Tienes un nuevo lead asignado. Revísalo en tu listado.',
          });
        }
        return result;
      }

      // CASO NO CONTEMPLADO
      return result;
    } catch (error) {
      console.log('Error al crear lead:', error);
      throw error;
    }
  }

  async importarLeads(data: IImportarLeads) {
    const resultados = await this.leadRepository.importar_leads(data);

    // La función SQL devuelve un registro por lead, en el mismo orden en que se enviaron
    for (let i = 0; i < resultados.length; i++) {
      const result = resultados[i];
      const leadOriginal = data.leads[i];

      // Una notificación fallida no debe tumbar la respuesta:
      // la importación ya se confirmó en la base de datos.
      try {
        // 1. CLIENTE YA TIENE LEAD ACTIVO EN EL MISMO PROYECTO
        // En el SQL, id_lead / id_asesor son los del lead existente y su dueño.
        if (result.accion === 'ALERTA' && result.id_lead && result.id_asesor) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_asesor,
            id_lead: Number(result.id_lead),
            tipo: 'CLIENTE_ACTIVO_MISMO_PROYECTO',
            titulo: 'Cliente preguntando nuevamente',
            mensaje:
              'El cliente está preguntando nuevamente por el proyecto. Contáctalo.',
          });
          continue;
        }

        // 2. NUEVO LEAD - OTRO PROYECTO
        if (
          result.accion === 'CREADO_NUEVO_PROYECTO' &&
          result.id_lead &&
          result.id_asesor
        ) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_asesor,
            id_lead: Number(result.id_lead),
            tipo: 'NUEVO_LEAD',
            titulo: 'Cliente preguntando por otro proyecto',
            mensaje:
              result.mensaje ||
              'El cliente está interesado en otro proyecto. Revisa el nuevo lead.',
          });
          continue;
        }


        // 4. NUEVO LEAD NORMAL
        if (result.accion === 'CREADO' && result.id_lead && result.id_asesor) {
          await this.notificacionesService.crearYEmitir({
            id_asesor: result.id_asesor,
            id_lead: Number(result.id_lead),
            tipo: 'NUEVO_LEAD',
            titulo: 'Nuevo lead asignado',
            mensaje:
              result.mensaje ||
              'Tienes un nuevo lead asignado. Revísalo en tu listado.',
          });
        }
      } catch (error) {
        console.log(
          `Error al notificar el lead ${i + 1} de la importación:`,
          error,
        );
      }
    }

    return resultados;
  }


  async guardarInteresProyectos(dto: GuardarInteresProyectosDto) {
    try {
      const res = await this.leadRepository.fn_guardar_interes_proyectos_lead(dto);
      if (res.accion !== 'GUARDADO') throw new BadRequestException(res.mensaje);
      return res;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error('Error al guardar el interés por proyecto:', error);
      throw new InternalServerErrorException('Error al guardar el interés por proyecto');
    }
  }
  async registrarOrigenCliente(
    idLead: number,
    data: RegistrarOrigenClienteDto,
  ): Promise<{ registrado: boolean }> {
    try {
      const registrado = await this.leadRepository.registrar_origen_cliente(
        idLead,
        data.respuesta,
      );
      return { registrado };
    } catch (error) {
      console.log('Error al registrar origen del cliente:', error);
      throw error;
    }
  }

async obtenerOrigenCliente(
  idLead: number,
): Promise<{
  origen_cliente: boolean;
  respuesta: string | null;
  fecha_creacion: string | null;
}> {
  return this.leadRepository.obtener_origen_cliente(idLead);
}
  async leadsSemanalRyr(
    data: LeadsSemanalRyrQueryDto,
  ): Promise<ILeadsSemana[]> {
    try {
      if (data.fecha_fin < data.fecha_inicio) {
        throw new BadRequestException(
          'La fecha fin no puede ser menor a la fecha inicio',
        );
      }

      const filas = await this.leadRepository.leads_semanal_ryr(data);

      // Agrupa las filas por semana: 7 días + 1 fila de total
      const semanas = new Map<string, ILeadsSemana>();

      for (const fila of filas) {
        if (!semanas.has(fila.semana_inicio)) {
          semanas.set(fila.semana_inicio, {
            semana_inicio: fila.semana_inicio,
            semana_fin: fila.semana_fin,
            dias: [],
            total: null as unknown as ILeadsSemanalFila,
          });
        }
        const semana = semanas.get(fila.semana_inicio)!;
        if (fila.es_total) semana.total = fila;
        else semana.dias.push(fila);
      }

      return [...semanas.values()];
    } catch (error) {
      console.log('Error al obtener leads semanales RYR:', error);
      throw error;
    }
  }



  async asignarLeadsReservados(data: IAsignarLeadsReservados) {
    try {
      const resultados =
        await this.leadRepository.asignar_leads_reservados(data);

      for (const result of resultados) {
        // Una notificación fallida no debe tumbar la respuesta:
        // la asignación ya se confirmó en la base de datos.
        try {
          if (!result.id_lead || !result.id_asesor) continue;

          // 1. CLIENTE YA TIENE LEAD ACTIVO EN EL MISMO PROYECTO
          // id_lead / id_asesor son los del lead existente y su dueño.
          if (result.accion === 'ALERTA') {
            await this.notificacionesService.crearYEmitir({
              id_asesor: result.id_asesor,
              id_lead: Number(result.id_lead),
              tipo: 'CLIENTE_ACTIVO_MISMO_PROYECTO',
              titulo: 'Cliente preguntando nuevamente',
              mensaje:
                'El cliente está preguntando nuevamente por el proyecto. Contáctalo.',
            });
            continue;
          }

          // 2. NUEVO LEAD - OTRO PROYECTO
          if (result.accion === 'CREADO_NUEVO_PROYECTO') {
            await this.notificacionesService.crearYEmitir({
              id_asesor: result.id_asesor,
              id_lead: Number(result.id_lead),
              tipo: 'NUEVO_LEAD',
              titulo: 'Cliente preguntando por otro proyecto',
              mensaje:
                result.mensaje ||
                'El cliente está interesado en otro proyecto. Revisa el nuevo lead.',
            });
            continue;
          }

          // 3. NUEVO LEAD NORMAL
          if (result.accion === 'CREADO') {
            await this.notificacionesService.crearYEmitir({
              id_asesor: result.id_asesor,
              id_lead: Number(result.id_lead),
              tipo: 'NUEVO_LEAD',
              titulo: 'Nuevo lead asignado',
              mensaje:
                result.mensaje ||
                'Tienes un nuevo lead asignado. Revísalo en tu listado.',
            });
          }
        } catch (error) {
          console.log(
            `Error al notificar el reservado ${result.id_reservado}:`,
            error,
          );
        }
      }

      return resultados;
    } catch (error) {
      console.log('Error al asignar leads reservados:', error);
      throw error;
    }
  }



  async listarProyectosLead(idLead: number) {
    try {
      return await this.leadRepository.fn_listar_proyectos_lead(idLead);
    } catch (error) {
      console.error('Error al listar proyectos del lead:', error);
      throw new InternalServerErrorException('Error al listar proyectos del lead');
    }
  }

  async cambiarProyectoPrincipal(dto: CambiarProyectoPrincipalDto) {
    try {
      const res = await this.leadRepository.fn_cambiar_proyecto_principal_lead_v2(
        dto.id_lead,
        dto.id_proyecto,
        dto.usuario_modificacion,
      );

      if (
        res.accion === 'PROYECTO_NO_PERTENECE' ||
        res.accion === 'LEAD_NO_ENCONTRADO'
      ) {
        throw new BadRequestException(res.mensaje);
      }

      return res;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error('Error al cambiar el proyecto principal:', error);
      throw new InternalServerErrorException('Error al cambiar el proyecto principal');
    }
  }

  async listarClientesPotenciales(data: IListarClientesPotenciales) {

    try {

      // Normalizamos paginación (tope de 200 por seguridad)
      const limit =
        data.limit && data.limit > 0 ? Math.min(Number(data.limit), 200) : null;
      const offset = data.offset && data.offset > 0 ? Number(data.offset) : 0;

      const filas = await this.leadRepository.listar_clientes_potenciales({
        ...data,
        limit,
        offset,
      });

      // total_registros viene repetido en cada fila; lo sacamos de la primera
      const total = filas.length ? Number(filas[0].total_registros) : 0;

      // Quitamos total_registros de cada item para no ensuciar la respuesta
      const items: IClientePotencial[] = filas.map(
        ({ total_registros, ...resto }) => resto as IClientePotencial,
      );

      return {
        items,
        paginacion: {
          total,
          limit,
          offset,
          tiene_mas: limit ? offset + items.length < total : false,
        },
      };

    } catch (error) {

      console.log(error);
      throw error;

    }

  }

  async editarMensajeLeadEtapaContacto(
    id: number,
    mensaje: string
  ) {
    try {
      const result =
        await this.leadRepository.editarMensajeLeadEtapaContacto(
          id,
          mensaje
        );

      return result;
    } catch (error) {
      console.log(
        'Error al editar mensaje del lead etapa contacto:',
        error
      );

      throw error;
    }
  }
  async listarEtapas(data: IListarEtapas) {

    try {

      return await this.leadRepository.listar_etapas(data);

    } catch (error) {

      console.log(error);
      throw error;

    }

  }


  async reporteCierres(data: IReporteCierres) {

    try {

      // Normalizamos paginación
      const limit =
        data.limit && data.limit > 0 ? Math.min(Number(data.limit), 500) : null;
      const offset = data.offset && data.offset > 0 ? Number(data.offset) : 0;

      // Por si node-postgres entrega la fecha como Date
      const aFechaISO = (v: unknown): string => {
        if (v instanceof Date) {
          const y = v.getFullYear();
          const m = String(v.getMonth() + 1).padStart(2, '0');
          const d = String(v.getDate()).padStart(2, '0');
          return `${y}-${m}-${d}`;
        }
        return String(v ?? '').slice(0, 10);
      };

      const normalizar = (lista: ICierreFila[]): ICierreFila[] =>
        lista.map((f) => ({ ...f, fecha_cierre: aFechaISO(f.fecha_cierre) }));

      // 1) Todos los cierres filtrados (para métricas y total)
      // 2) Solo la página del detalle (si piden paginación)
      const [todasRaw, paginaRaw] = await Promise.all([
        this.leadRepository.reporte_cierres({ ...data, limit: null, offset: 0 }),
        limit
          ? this.leadRepository.reporte_cierres({ ...data, limit, offset })
          : Promise.resolve(null),
      ]);

      const filas = normalizar(todasRaw);
      const detalle = paginaRaw ? normalizar(paginaRaw) : filas;

      // Solo los cierres con datos registrados cuentan para las métricas
      const validas = filas.filter((f) => f.tiene_datos && f.moneda);

      const agrupar = (
        lista: ICierreFila[],
        clave: 'nombre_asesor' | 'nombre_proyecto',
      ) => {
        const mapa = new Map<string, number>();
        for (const f of lista) {
          mapa.set(f[clave], (mapa.get(f[clave]) ?? 0) + f.monto_total);
        }
        return [...mapa.entries()]
          .map(([nombre, monto]) => ({ nombre, monto }))
          .sort((a, b) => b.monto - a.monto);
      };

      const porMoneda = (moneda: TMoneda) => {
        const lista = validas.filter((f) => f.moneda === moneda);
        const total = lista.reduce((acc, f) => acc + f.monto_total, 0);

        return {
          cierres: lista.length,
          total,
          ticket_promedio: lista.length ? total / lista.length : 0,
          por_asesor: agrupar(lista, 'nombre_asesor'),
          por_proyecto: agrupar(lista, 'nombre_proyecto'),
        };
      };

      return {
        resumen: {
          cierres: validas.length,
          con_estacionamiento: validas.filter((f) => f.incluye_estacionamiento).length,
          pendientes_datos: filas.length - validas.length, // cierres sin datos
        },
        por_moneda: {
          USD: porMoneda('USD'),
          PEN: porMoneda('PEN'),
        },
        paginacion: {
          total: filas.length,
          limit,
          offset,
          tiene_mas: limit ? offset + detalle.length < filas.length : false,
        },
        detalle,
      };

    } catch (error) {

      console.log(error);
      throw error;

    }

  }

  async guardarDatosCierre(data: IGuardarDatosCierre) {

    try {

      this.validarDatosCierre(data);

      return await this.leadRepository.guardar_datos_cierre(data);

    } catch (error) {

      console.log(error);
      throw error;

    }

  }

  async obtenerDatosCierre(id_etapa_cierre: number) {

    try {

      return await this.leadRepository.obtener_datos_cierre(id_etapa_cierre);

    } catch (error) {

      console.log(error);
      throw error;

    }

  }

  private validarDatosCierre(d: IGuardarDatosCierre) {

    if (!d.id_etapa_cierre) {
      throw new BadRequestException('Falta la etapa de cierre.');
    }
    if (d.moneda !== 'USD' && d.moneda !== 'PEN') {
      throw new BadRequestException('La moneda debe ser USD (dólares) o PEN (soles).');
    }
    if (!d.id_proyecto) {
      throw new BadRequestException('El proyecto es obligatorio.');
    }
    if (!d.numero_departamento?.trim()) {
      throw new BadRequestException('El número de departamento es obligatorio.');
    }
    if (!d.fecha_cierre || isNaN(Date.parse(d.fecha_cierre))) {
      throw new BadRequestException('La fecha de cierre es obligatoria o no es válida.');
    }
    if (!(Number(d.monto_departamento) > 0)) {
      throw new BadRequestException('El monto del departamento debe ser mayor a 0.');
    }
    if (d.separacion_pagada != null && Number(d.separacion_pagada) < 0) {
      throw new BadRequestException('La separación pagada no puede ser negativa.');
    }
    if (d.incluye_estacionamiento) {
      if (!d.numero_estacionamiento?.trim()) {
        throw new BadRequestException('El número de estacionamiento es obligatorio.');
      }
      if (d.monto_estacionamiento == null || Number(d.monto_estacionamiento) < 0) {
        throw new BadRequestException('El monto del estacionamiento es obligatorio.');
      }
    }

  }


  async reasignarLead(data: IReasignarLead) {
    try {
      const result = await this.leadRepository.reasignar_lead(data);

      if (!result.reasignado) {
        throw new BadRequestException(
          'No se reasignó el lead: no existe o ya está asignado a ese asesor.',
        );
      }

      // La reasignación ya se confirmó en BD: si el aviso falla,
      // no debe hacer fallar la respuesta.

      // 1) Asesor NUEVO: le llega el lead
      try {
        await this.notificacionesService.crearYEmitir({
          id_asesor: data.id_asesor_nuevo,
          id_lead: data.id_lead,
          tipo: 'NUEVO_LEAD',
          titulo: 'Nuevo lead asignado',
          mensaje: 'Tienes un nuevo lead asignado. Revísalo en tu listado.',
        });
      } catch (e) {
        console.error('Error al notificar al asesor nuevo:', e);
      }

      // 2) Asesor ANTERIOR: se le quita el lead en silencio
      if (result.id_asesor_anterior) {
        try {
          this.notificacionesService.emitirLeadPerdido(
            result.id_asesor_anterior,
            data.id_lead,
          );
        } catch (e) {
          console.error('Error al emitir lead-perdido:', e);
        }
      }

      return { mensaje: 'Lead reasignado correctamente.' };
    } catch (error) {
      console.log(error);
      throw error;
    }
  }



  async actualizarLeadDniProyecto(
    data: IActualizarLeadDniProyecto,
  ) {
    try {
      return await this.leadRepository.actualizar_lead_dni_proyecto(data);
    } catch (error) {
      console.log(error);
      throw error;
    }
  }
  async reabrirLeadEtapa(idLeadEtapa: number) {
    try {
      const result =
        await this.leadRepository.reabrirLeadEtapa(
          idLeadEtapa
        );

      return result;
    } catch (error) {
      console.log(
        'Error al reabrir lead:',
        error
      );

      throw error;
    }
  }
  async embudoCliente(idLead: number) {
    try {
      const embudo = await this.leadRepository.embudoCliente(idLead);
      if (!embudo) throw new NotFoundException('No se encontró el lead.');
      return embudo;
    } catch (error) {
      console.log('Error al obtener embudo:', error);
      throw error;
    }
  }

  async exportarClientesPotenciales(
    fechaInicio?: string,
    fechaFin?: string,
    idAsesor?: number,
    etapas?: number[]
  ): Promise<Buffer> {
    try {
      const rows = await this.leadRepository.exportarClientesPotenciales(
        fechaInicio,
        fechaFin,
        idAsesor,
        etapas
      );

      // Máximos para columnas dinámicas (mínimos = los de la plantilla)
      const maxReg = Math.max(3, ...rows.map((r) => (r.registros ?? []).length));
      const maxCom = Math.max(2, ...rows.map((r) => (r.comentarios ?? []).length));
      const maxAct = Math.max(2, ...rows.map((r) => (r.actividades ?? []).length));

      type Col = { group: string; header: string; get: (r: any) => any };
      const cols: Col[] = [];

      // ASIGNACIÓN
      cols.push(
        { group: 'ASIGNACIÓN', header: 'FECHA DE INGRESO', get: (r) => r.fecha_ingreso },
        { group: 'ASIGNACIÓN', header: 'FUENTE', get: (r) => r.fuente },
        { group: 'ASIGNACIÓN', header: 'PROYECTO', get: (r) => r.proyecto },
        { group: 'ASIGNACIÓN', header: 'NOMBRES Y APELLIDOS', get: (r) => r.nombres_apellidos },
        { group: 'ASIGNACIÓN', header: 'DNI', get: (r) => r.dni },
        { group: 'ASIGNACIÓN', header: 'TELEFONO', get: (r) => r.telefono }
      );

      // CONTACTO (dinámico)
      for (let i = 0; i < maxReg; i++) {
        cols.push({
          group: 'CONTACTO',
          header: `REGISTRO ${i + 1}`,
          get: (r) => (r.registros ?? [])[i] ?? '',
        });
      }
      for (let i = 0; i < maxCom; i++) {
        cols.push({
          group: 'CONTACTO',
          header: `COMENTARIO ${i + 1}`,
          get: (r) => (r.comentarios ?? [])[i] ?? '',
        });
      }

      // Bloque de una actividad (índice 0 = reunión, 1.. = atención)
      const actCols = (group: string, idx: number, suffix: string) => {
        const a = (r: any) => (r.actividades ?? [])[idx] ?? {};
        cols.push(
          { group, header: `TITULO${suffix}`, get: (r) => a(r).titulo ?? '' },
          { group, header: `DESCRIPCION${suffix}`, get: (r) => a(r).descripcion ?? '' },
          { group, header: `TIPO${suffix}`, get: (r) => a(r).tipo ?? '' },
          { group, header: `ESTADO${suffix}`, get: (r) => a(r).estado ?? '' },
          { group, header: `FECHA Y HORA${suffix}`, get: (r) => a(r).fecha_hora ?? '' }
        );
      };

      // AGENDAR REUNION = actividad 1
      actCols('AGENDAR REUNION', 0, '');
      // ATENCION = actividad 2 en adelante
      for (let i = 1; i < maxAct; i++) {
        actCols('ATENCION', i, i === 1 ? '' : ` ${i}`);
      }

      // NEGOCIACIÓN
      cols.push(
        { group: 'NEGOCIACIÓN', header: 'TIPO DE CRÉDITO', get: (r) => r.tipo_credito },
        { group: 'NEGOCIACIÓN', header: 'PROFORMA ENVIADA', get: (r) => r.proforma_enviada },
        { group: 'NEGOCIACIÓN', header: 'PRECALIFICACIÓN', get: (r) => r.precalificacion },
        { group: 'NEGOCIACIÓN', header: 'CARTA DE APROBACIÓN', get: (r) => r.carta_aprobacion },
        { group: 'NEGOCIACIÓN', header: 'ENVÍO DE DOCS AL BANCO', get: (r) => r.envio_docs_banco },
        { group: 'NEGOCIACIÓN', header: 'RESULTADO BANCARIO', get: (r) => r.resultado_bancario }
      );

      // ---------- Excel ----------
      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('Hoja1');

      const FIRST_COL = 2; // la plantilla empieza en la columna B
      const GROUP_ROW = 4;
      const HEADER_ROW = 5;

      const border: Partial<ExcelJS.Borders> = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };

      // Fila 4: grupos combinados
      let start = 0;
      for (let i = 1; i <= cols.length; i++) {
        if (i === cols.length || cols[i].group !== cols[start].group) {
          const c1 = FIRST_COL + start;
          const c2 = FIRST_COL + i - 1;
          if (c2 > c1) ws.mergeCells(GROUP_ROW, c1, GROUP_ROW, c2);
          const cell = ws.getCell(GROUP_ROW, c1);
          cell.value = cols[start].group;
          cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          for (let c = c1; c <= c2; c++) {
            ws.getCell(GROUP_ROW, c).fill = {
              type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' },
            };
            ws.getCell(GROUP_ROW, c).border = border;
          }
          start = i;
        }
      }

      // Fila 5: cabeceras
      cols.forEach((col, i) => {
        const cell = ws.getCell(HEADER_ROW, FIRST_COL + i);
        cell.value = col.header;
        cell.font = { bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } };
        cell.border = border;
      });

      // Datos desde la fila 6
      rows.forEach((r, rIdx) => {
        cols.forEach((col, cIdx) => {
          const cell = ws.getCell(HEADER_ROW + 1 + rIdx, FIRST_COL + cIdx);
          cell.value = col.get(r) ?? '';
          cell.alignment = { vertical: 'top', wrapText: true };
          cell.border = border;
        });
      });

      // Anchos
      cols.forEach((col, i) => {
        ws.getColumn(FIRST_COL + i).width = Math.min(
          40,
          Math.max(14, col.header.length + 4)
        );
      });
      ws.views = [{ state: 'frozen', xSplit: FIRST_COL + 4, ySplit: HEADER_ROW }];

      return Buffer.from(await workbook.xlsx.writeBuffer());
    } catch (error) {
      console.log('Error al exportar clientes potenciales:', error);
      throw error;
    }
  }




  async obtenerLeadsPorEtapaActual(
    idEtapa?: number,
    idAgente?: number,
    fechaInicio?: string,
    fechaFin?: string
  ) {
    try {
      const result =
        await this.leadRepository.obtenerLeadsPorEtapaActual(
          idEtapa,
          idAgente,
          fechaInicio,
          fechaFin
        );

      return result;
    } catch (error) {
      console.log(
        'Error al obtener leads por etapa actual:',
        error
      );

      throw error;
    }
  }
  async exportarCierres(
    fechaInicio?: string,
    fechaFin?: string,
    idAsesor?: number
  ) {
    try {
      const result =
        await this.leadRepository.exportarCierres(
          fechaInicio,
          fechaFin,
          idAsesor
        );

      return result;
    } catch (error) {
      console.log(
        'Error al exportar cierres:',
        error
      );

      throw error;
    }
  }
  async validarLeadDuplicado(
    dni: string,
    telefono: string
  ) {

    try {

      const result =
        await this.leadRepository.validarLeadDuplicado(
          dni,
          telefono
        );

      return result;

    } catch (error) {

      console.log(
        'Error al validar lead duplicado:',
        error
      );

      throw error;
    }
  }
  async obtenerDetalleLead(id_lead: number) {
    try {
      const result =
        await this.leadRepository.obtenerDetalleLead(id_lead);

      if (!result) {
        throw new Error('No se encontró el lead.');
      }

      return result;
    } catch (error) {
      console.log('Error al obtener el detalle del lead:', error);
      throw error;
    }
  }
  async obtenerEtapaActualLead(id_lead: number) {
    try {
      const result =
        await this.leadRepository.obtenerEtapaActualLead(id_lead);

      if (!result || result.length === 0) {
        throw new Error('No se encontraron etapas para el lead.');
      }

      return result;
    } catch (error) {
      console.log('Error al obtener las etapas del lead:', error);
      throw error;
    }
  }
  async finalizarEtapaLeadAsignacion(id_lead_etapa: number) {
    try {
      const result =
        await this.leadRepository.finalizarEtapaLeadAsignacion(id_lead_etapa);

      if (!result?.finalizado) {
        throw new Error('No se pudo finalizar la etapa.');
      }

      return result;
    } catch (error) {
      console.log('Error al finalizar la etapa del lead:', error);
      throw error;
    }
  }

  async obtenerDetalleActividad(id_actividad: number) {
    try {
      const result =
        await this.leadRepository.obtenerDetalleActividad(id_actividad);

      if (!result || result.length === 0) {
        throw new Error('No se encontró la actividad.');
      }

      return result;
    } catch (error) {
      console.log('Error al obtener el detalle de la actividad:', error);
      throw error;
    }
  }

  async obtenerEstadoContactoLead(id_lead: number) {
    try {
      return await this.leadRepository.obtenerInfoEstadoContactoLead(id_lead);
    } catch (error) {
      console.log('Error al obtener el estado de contacto:', error);
      throw error;
    }
  }

  async registrarPrimerContacto(id_estado_contacto: number) {
    try {
      return await this.leadRepository.registrarPrimerContacto(
        id_estado_contacto,
      );
    } catch (error) {
      console.log('Error al registrar el primer contacto:', error);
      throw error;
    }
  }

  async obtenerInfoEstadoReunionLead(id_lead: number) {
    try {
      return await this.leadRepository.obtenerInfoEstadoReunionLead(id_lead);
    } catch (error) {
      console.log('Error al obtener el estado de contacto:', error);
      throw error;
    }
  }

  async obtenerHistorialCorreo(
    id_estado_contacto: number,
    tipo_historial: number,
  ) {
    return await this.leadRepository.obtenerHistorialCorreo(
      id_estado_contacto,
      tipo_historial,
    );
  }

  async obtenerHistorialWhatsapp(
    id_estado_contacto: number,
    tipo_historial: number,
  ) {
    return await this.leadRepository.obtenerHistorialWhatsapp(
      id_estado_contacto,
      tipo_historial,
    );
  }

  async obtenerHistorialLlamadas(
    id_etapa_lead: number,
    tipo_historial: number,
  ) {
    return await this.leadRepository.obtenerHistorialLlamadas(
      id_etapa_lead,
      tipo_historial,
    );
  }




  async registrarWhatsapp(data: {
    id_estado_contacto: number;
    url_evidencia: string;
    mensaje?: string;
    tipo_historial: number;
  }) {
    try {
      let url = data.url_evidencia;

      if (url && url.startsWith('data:')) {
        url = await this.subirEvidenciaBase64(url);
      }

      return await this.leadRepository.registrarWhatsapp({
        ...data,
        url_evidencia: url,
      });
    } catch (error) {
      console.log('Error al registrar whatsapp:', error);
      throw error;
    }
  }

  async registrarCorreo(data: {
    id_estado_contacto: number;
    url_evidencia: string;
    mensaje?: string;
    tipo_historial: number;
  }) {
    try {
      let url = data.url_evidencia;

      if (url && url.startsWith('data:')) {
        url = await this.subirEvidenciaBase64(url);
      }

      return await this.leadRepository.registrarCorreo({
        ...data,
        url_evidencia: url,
      });
    } catch (error) {
      console.log('Error al registrar correo:', error);
      throw error;
    }
  }

  async registrarLlamada(data: {
    id_estado_contacto: number;
    fecha_inicio: string;
    fecha_fin?: string;
    duracion_segundos?: number;
    contestada?: boolean;
    grabacion_url?: string;
    observacion?: string;
  }) {

    try {

      return await this.leadRepository.registrarLlamada(data);

    } catch (error) {

      console.log(
        'Error al registrar llamada:',
        error
      );

      throw error;
    }

  }



  async obtenerInfoDesistioLead(
    idLead: number
  ) {

    try {

      return await this.leadRepository.obtenerInfoDesistioLead(
        idLead
      );

    } catch (error) {

      console.log(
        'Error al obtener info desistio lead:',
        error
      );

      throw error;
    }

  }


  async obtenerInfoDesistioLeadOpo(
    idLead: number
  ) {

    try {

      return await this.leadRepository.obtenerInfoDesistioLeadOpo(
        idLead
      );

    } catch (error) {

      console.log(
        'Error al obtener info desistio lead:',
        error
      );

      throw error;
    }

  }
  async agendarReunion(data: {
    idAsesor: number;
    idLead: number;
    idTipoActividad: number;
    titulo: string;
    descripcion: string;
    fecha: string;
    hora: string;
    idUsuarioCreacion: number;
    lugar_plataforma: string;
    tipo_actividad_nombre?: string | null;   // 👈 nuevo
    nombre_cliente?: string | null;
    nombre_proyecto?: string | null;
  }) {
    try {
      const { nombre_cliente, nombre_proyecto, tipo_actividad_nombre, ...datosFuncion } = data;

      const resultado = await this.leadRepository.agendarReunion(datosFuncion);

      if (resultado?.estado === 1 && resultado?.id) {
        try {
          await this.RecordatoriosService.programar({
            id_asesor: data.idAsesor,
            id_lead: data.idLead,
            id_actividad: Number(resultado.id),
            tipo_actividad: tipo_actividad_nombre || 'Reunión',   // 👈 Visita / Videollamada
            nombre_cliente: nombre_cliente ?? null,
            nombre_proyecto: nombre_proyecto ?? null,
            lugar_plataforma: data.lugar_plataforma,               // 👈 Meet, Zoom, etc.
            fecha_actividad: `${data.fecha} ${data.hora}`,
          });
        } catch (error) {
          console.log('Error programando recordatorio:', error);
        }
      }

      return resultado;
    } catch (error) {
      console.log('Error al agendar reunion:', error);
      throw error;
    }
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
    nombre_cliente?: string | null;
    nombre_proyecto?: string | null;
  }) {
    try {
      const { nombre_cliente, nombre_proyecto, ...datosFuncion } = data;

      const resultado = await this.leadRepository.agendarLlamada(datosFuncion);

      // El recordatorio no debe hacer fallar el agendado
      if (resultado?.id) {
        try {
          await this.RecordatoriosService.programar({
            id_asesor: data.idAsesor,
            id_lead: data.idLead,
            id_actividad: Number(resultado.id),
            tipo_actividad: 'Llamada',
            nombre_cliente: nombre_cliente ?? null,
            nombre_proyecto: nombre_proyecto ?? null,
            fecha_actividad: `${data.fecha} ${data.hora}`,
          });
        } catch (error) {
          console.log('Error programando recordatorio:', error);
        }
      }

      return resultado;
    } catch (error) {
      console.log('Error al agendar llamada:', error);
      throw error;
    }
  }

  async agendarReunionAtencion(data: {
    idAsesor: number;
    idLead: number;
    idTipoActividad: number;
    titulo: string;
    descripcion: string;
    fecha: string;
    hora: string;
    idUsuarioCreacion: number;
    lugar_plataforma: string;
    tipo_actividad_nombre?: string | null;
    nombre_cliente?: string | null;
    nombre_proyecto?: string | null;
  }) {
    try {
      // Estos tres campos son solo para el recordatorio: la función SQL no los recibe
      const { nombre_cliente, nombre_proyecto, tipo_actividad_nombre, ...datosFuncion } = data;

      const resultado = await this.leadRepository.agendarReunionAtencion(datosFuncion);

      // El recordatorio no debe hacer fallar el agendado
      if (resultado?.id) {
        try {
          await this.RecordatoriosService.programar({
            id_asesor: data.idAsesor,
            id_lead: data.idLead,
            id_actividad: Number(resultado.id),
            tipo_actividad: tipo_actividad_nombre || 'Reunión',
            nombre_cliente: nombre_cliente ?? null,
            nombre_proyecto: nombre_proyecto ?? null,
            lugar_plataforma: data.lugar_plataforma,
            fecha_actividad: `${data.fecha} ${data.hora}`,
          });
        } catch (error) {
          console.log('Error programando recordatorio:', error);
        }
      }

      return resultado;
    } catch (error) {
      console.log('Error al agendar reunion:', error);
      throw error;
    }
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

    try {

      return await this.leadRepository.listarActividadesAsesores(
        data
      );

    } catch (error) {

      console.log(
        'Error al listar actividades de asesores:',
        error
      );

      throw error;

    }

  }
  async obtenerActividadLead(idLead: number) {
    try {
      return await this.leadRepository.obtenerActividadLead(idLead);
    } catch (error) {
      console.log(
        'Error al obtener actividades del lead:',
        error,
      );

      throw error;
    }
  }


  async actualizarFechaHoraActividad(idActividad: number, fecha: string, hora: string) {
    try {
      const resultado = await this.leadRepository.actualizarFechaHoraActividad(idActividad, fecha, hora);

      const idNueva = Number(resultado?.[0]?.fn_reprogramar_actividad);
      console.log('Reprogramar -> id nueva:', idNueva);   // temporal

      if (idNueva) {
        try {
          await this.RecordatoriosService.reprogramar(idActividad, idNueva, fecha, hora);
        } catch (error) {
          console.log('Error reprogramando recordatorio:', error);
        }
      }
      return resultado;
    } catch (error) {
      console.log('Error al actualizar fecha y hora de la actividad:', error);
      throw error;
    }
  }
  async registrarFinActividad(idActividad: number, fecha: string, hora: string) {
    try {
      const ok = await this.leadRepository.registrarFinActividad(idActividad, fecha, hora);
      return { ok, detalle: 'Fecha de fin registrada correctamente' };
    } catch (error: any) {
      console.log('Error al registrar fin de actividad:', error);
      throw new BadRequestException(
        error?.driverError?.message ?? 'No se pudo registrar la fecha de fin',
      );
    }
  }
  async finalizarEtapaContactoAgendarReunion(data: {
    id_lead: number;
  }) {

    try {

      return await this.leadRepository.finalizarEtapaContactoAgendarReunion(data);

    } catch (error) {

      console.log(
        'Error al finalizar etapa contacto agendar reunión:',
        error
      );

      throw error;
    }

  }

  async obtenerInfoAgendarReuLead(idLead: number) {

    try {

      return await this.leadRepository.obtenerInfoAgendarReuLead(idLead);

    } catch (error) {

      console.log(
        'Error al obtener información de agendar reunión:',
        error
      );

      throw error;
    }

  }





  // Service
  async registrarWhatsappreunion(data: {
    id_estado_reunion: number;
    fecha: string;
    hora: string;
    tipo_historial: number;
  }) {
    try {
      return await this.leadRepository.registrarWhatsappreunion(data);
    } catch (error) {
      console.log('Error al registrar whatsapp:', error);
      throw error;
    }
  }

  async registrarCorreoreunion(data: {
    id_estado_reunion: number;
    url_evidencia: string;
    mensaje?: string;
    tipo_historial: number;
  }) {
    try {
      let url = data.url_evidencia;

      if (url && url.startsWith('data:')) {
        url = await this.subirEvidenciaBase64(url);
      }

      return await this.leadRepository.registrarCorreoreunion({
        ...data,
        url_evidencia: url,
      });
    } catch (error) {
      console.log('Error al registrar correo:', error);
      throw error;
    }
  }

  async obtenerHistorialCorreoReunion(
    id_estado_reunion: number,
    tipo_historial: number,
  ) {
    return await this.leadRepository.obtenerHistorialCorreoReunion(
      id_estado_reunion,
      tipo_historial,
    );
  }

  async obtenerHistorialWhatsappReunion(
    id_estado_reunion: number,
    tipo_historial: number,
  ) {
    return await this.leadRepository.obtenerHistorialWhatsappReunion(
      id_estado_reunion,
      tipo_historial,
    );
  }

  async obtenerTodasActividades(id_lead: number) {
    return await this.leadRepository.obtenerTodasActividades(id_lead);
  }
  async finalizarEtapaAtencion(id_lead: number) {
    return await this.leadRepository.finalizarEtapaAtencion(id_lead);
  }








  async finalizarEtapaContactoDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    return await this.leadRepository.finalizarEtapaContactoDesistio(
      id_lead,
      motivo,
      motivo_otro,
    );
  }

  async finalizarEtapaOportunidadDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    return await this.leadRepository.finalizarEtapaOportunidadDesistio(
      id_lead,
      motivo,
      motivo_otro,
    );
  }

  async finalizarEtapaNegociacionDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    return await this.leadRepository.finalizarEtapaNegociacionDesistio(
      id_lead,
      motivo,
      motivo_otro,
    );
  }

  async finalizarEtapaCierreDesistio(
    id_lead: number,
    motivo?: number,
    motivo_otro?: string,
  ) {
    return await this.leadRepository.finalizarEtapaCierreDesistio(
      id_lead,
      motivo,
      motivo_otro,
    );
  }








  async finalizarEtapaNegociacion(id_lead: number) {
    return await this.leadRepository.finalizarEtapaNegociacion(id_lead);
  }
  async finalizarActividad(id_actividad: number) {
    return await this.leadRepository.finalizarActividad(id_actividad);
  }

  async finalizarEtapaCierre(id_lead: number) {
    return await this.leadRepository.finalizarEtapaCierre(id_lead);
  }
  async actualizarChecklistNegociacion(
    id_lead_etapa: number,
    campo: string,
    valor: boolean | number,
  ) {
    return await this.leadRepository.actualizarChecklistNegociacion(
      id_lead_etapa,
      campo,
      valor,
    );
  }

  async obtenerChecklistNegociacion(
    id_lead: number,
  ) {
    return await this.leadRepository.obtenerChecklistNegociacion(
      id_lead,
    );
  }

  async actualizarChecklistCierre(
    id_lead_etapa: number,
    campo: string,
    valor: boolean,
  ) {
    return await this.leadRepository.actualizarChecklistCierre(
      id_lead_etapa,
      campo,
      valor,
    );
  }

  async obtenerChecklistCierre(
    id_lead: number,
  ) {
    return await this.leadRepository.obtenerChecklistCierre(
      id_lead,
    );
  }

  private async subirArchivoBase64(
    base64: string,
    carpeta: string,
  ): Promise<string> {

    try {

      const matches = base64.match(/^data:(.+);base64,(.+)$/);

      let contentType = 'application/octet-stream';
      let dataBase64 = base64;

      if (matches) {
        contentType = matches[1];
        dataBase64 = matches[2];
      }

      const buffer = Buffer.from(dataBase64, 'base64');

      const extension = contentType.split('/')[1] || 'bin';

      const fileName = `${carpeta}/${Date.now()}-${Math.random()
        .toString(36)
        .substring(7)}.${extension}`;

      const { error } = await this.supabase.storage
        .from('leadevidencia')
        .upload(fileName, buffer, {
          contentType,
          upsert: true,
        });

      if (error) {
        throw error;
      }

      const { data } = this.supabase.storage
        .from('leadevidencia')
        .getPublicUrl(fileName);

      return data.publicUrl;

    } catch (error) {

      console.log('Error subiendo archivo:', error);

      throw error;
    }
  }


  async registrarDocumentoCierre(data: {
    id_etapa_cierre: number;
    nombre_documento: string;
    url_documento: string;
    tipo_documento?: string;
  }) {

    try {

      let url = data.url_documento;

      if (url && url.startsWith('data:')) {
        url = await this.subirArchivoBase64(
          url,
          'documentos-cierre',
        );
      }

      return await this.leadRepository.registrarDocumentoCierre({
        ...data,
        url_documento: url,
      });

    } catch (error) {

      console.log('Error al registrar documento de cierre:', error);

      throw error;
    }
  }

  async obtenerDocumentosCierre(
    id_etapa_cierre: number,
  ) {
    try {
      return await this.leadRepository.obtenerDocumentosCierre(
        id_etapa_cierre,
      );
    } catch (error) {
      console.log(
        'Error al obtener documentos de cierre:',
        error,
      );

      throw error;
    }
  }

  async eliminarDocumentoCierre(
    id: number,
  ) {
    try {
      return await this.leadRepository.eliminarDocumentoCierre(
        id,
      );
    } catch (error) {
      console.log(
        'Error al eliminar documento de cierre:',
        error,
      );

      throw error;
    }
  }
  async guardarMensajeLeadEtapaContacto(
    id_lead_etapa_contacto: number,
    mensaje: string,
  ) {
    try {
      return await this.leadRepository.guardarMensajeLeadEtapaContacto(
        id_lead_etapa_contacto,
        mensaje,
      );
    } catch (error) {
      console.log(
        'Error al guardar mensaje del lead etapa contacto:',
        error,
      );

      throw error;
    }
  }

  async obtenerHistorialMensajesLeadEtapaContacto(
    id_lead_etapa_contacto: number,
  ) {
    try {
      return await this.leadRepository.obtenerHistorialMensajesLeadEtapaContacto(
        id_lead_etapa_contacto,
      );
    } catch (error) {
      console.log(
        'Error al obtener historial de mensajes del lead etapa contacto:',
        error,
      );

      throw error;
    }
  }

  async actualizarDocumentoNegociacion(data: {
    id: number;
    campo: 'url_precalificacion' | 'url_carta_aprobacion';
    archivo: string;
  }) {

    try {

      // Validar campo
      if (
        data.campo !== 'url_precalificacion' &&
        data.campo !== 'url_carta_aprobacion'
      ) {
        throw new Error(
          'El campo debe ser url_precalificacion o url_carta_aprobacion',
        );
      }

      // Subir archivo a Supabase
      const url = await this.subirArchivoBase64(
        data.archivo,
        `documentos-negociacion/${data.id}`,
      );

      // Guardar URL en PostgreSQL
      return await this.leadRepository.actualizarDocumentoNegociacion({
        id: data.id,
        campo: data.campo,
        url,
      });

    } catch (error) {

      console.log(
        'Error al actualizar documento de negociación:',
        error,
      );

      throw error;
    }
  }

  async verificarLeadReasignado(id_lead: number) {
    try {
      return await this.leadRepository.verificarLeadReasignado(id_lead);
    } catch (error) {
      console.log('Error al verificar lead reasignado:', error);
      throw error;
    }
  }

  async guardarMensajeLeadEtapaReunion(
    id_lead_etapa_reunion: number,
    mensaje: string,
  ) {
    try {
      return await this.leadRepository.guardarMensajeLeadEtapaReunion(
        id_lead_etapa_reunion,
        mensaje,
      );
    } catch (error) {
      console.log(
        'Error al guardar mensaje del lead etapa reunión:',
        error,
      );
      throw error;
    }
  }

  async obtenerHistorialMensajesLeadEtapaReunion(
    id_lead_etapa_reunion: number,
  ) {
    try {
      return await this.leadRepository.obtenerHistorialMensajesLeadEtapaReunion(
        id_lead_etapa_reunion,
      );
    } catch (error) {
      console.log(
        'Error al obtener historial de mensajes del lead etapa reunión:',
        error,
      );
      throw error;
    }
  }
  async obtenerLeadsDesistidos(
    id_agente?: number,
    fecha_inicio?: string,
    fecha_fin?: string,
    estado_contacto?: string,
  ) {
    try {
      return await this.leadRepository.obtenerLeadsDesistidos(
        id_agente ?? null,
        fecha_inicio ?? null,
        fecha_fin ?? null,
        estado_contacto ?? null,
      );
    } catch (error) {
      console.log('Error al obtener leads desistidos:', error);
      throw error;
    }
  }

}

import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Request,
  ParseIntPipe,
  Param,
  Delete,
  Query,
  Res
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guard/jwt-auth.guard';
import { LeadService } from './leads.service';
import type { Response } from 'express';




import type { IActualizarLeadDniProyecto, IAsignarLeadsReservados, ICrearLead, IGuardarDatosCierre, IImportarLeads, IListarClientesPotenciales, IListarEtapas, IReasignarLead, IReporteCierres } from './interface/leads.interface';
import { LeadsSemanalRyrQueryDto } from './dto.ts/leads-semanal-ryr.dto';
import { CambiarProyectoPrincipalDto } from './dto.ts/CambiarProyectoPrincipalDto';
import { GuardarInteresProyectosDto } from './dto.ts/InteresProyectoDto';
import { RegistrarOrigenClienteDto } from './dto.ts/registrar-origen-cliente.dto';
@Controller('lead')
export class LeadController {
  constructor(private readonly leadService: LeadService) { }
  @Post('crear')
  @UseGuards(JwtAuthGuard)
  crearLead(
    @Body() data: ICrearLead
  ) {

    return this.leadService.crearLead(data);

  }


  @Post('importar')
  @UseGuards(JwtAuthGuard)
  importarLeads(@Body() data: IImportarLeads) {
    return this.leadService.importarLeads(data);
  }
  @Get(':idLead/origen')
  @UseGuards(JwtAuthGuard)
  obtenerOrigenCliente(@Param('idLead', ParseIntPipe) idLead: number) {
    return this.leadService.obtenerOrigenCliente(idLead);
  }

  @Post(':idLead/origen')
  @UseGuards(JwtAuthGuard)
  registrarOrigenCliente(
    @Param('idLead', ParseIntPipe) idLead: number,
    @Body() body: RegistrarOrigenClienteDto,
  ) {
    return this.leadService.registrarOrigenCliente(idLead, body);
  }
  @Get('semanal-ryr')
  @UseGuards(JwtAuthGuard)
  leadsSemanalRyr(@Query() query: LeadsSemanalRyrQueryDto) {
    return this.leadService.leadsSemanalRyr(query);
  }
  @Post('asignar-reservados')
  @UseGuards(JwtAuthGuard)
  asignarLeadsReservados(
    @Body() data: IAsignarLeadsReservados,
  ) {
    return this.leadService.asignarLeadsReservados(data);
  }

  @Post('guardar-interes-proyectos')
  @UseGuards(JwtAuthGuard)
  guardarInteresProyectos(@Body() dto: GuardarInteresProyectosDto) {
    return this.leadService.guardarInteresProyectos(dto);
  }

  @Get('listar-diario/:id_trabajador')
  @UseGuards(JwtAuthGuard)
  listarAsesorDisponible(
    @Param('id_trabajador', ParseIntPipe) id_trabajador: number,
  ) {
    return this.leadService.listarleadsdiarios(id_trabajador);
  }



  @Post('validar-duplicado')
  @UseGuards(JwtAuthGuard)
  validarLeadDuplicado(
    @Body() data: {
      dni: string;
      telefono: string;
    }
  ) {

    return this.leadService.validarLeadDuplicado(
      data.dni,
      data.telefono
    );

  }

  @Post('editar-mensaje-lead-etapa-contacto')
  @UseGuards(JwtAuthGuard)
  editarMensajeLeadEtapaContacto(
    @Body() data: {
      id: number;
      mensaje: string;
    }
  ) {
    return this.leadService.editarMensajeLeadEtapaContacto(
      data.id,
      data.mensaje
    );
  }

  @Get('leads-por-etapa-actual')
  @UseGuards(JwtAuthGuard)
  obtenerLeadsPorEtapaActual(
    @Query('idEtapa') idEtapa?: string,
    @Query('idAgente') idAgente?: string,
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string
  ) {
    return this.leadService.obtenerLeadsPorEtapaActual(
      idEtapa ? parseInt(idEtapa, 10) : undefined,
      idAgente ? parseInt(idAgente, 10) : undefined,
      fechaInicio,
      fechaFin
    );
  }

  @Post('reabrir-lead-etapa')
  @UseGuards(JwtAuthGuard)
  reabrirLeadEtapa(
    @Body('idLeadEtapa') idLeadEtapa: number
  ) {
    return this.leadService.reabrirLeadEtapa(
      idLeadEtapa
    );
  }



  @Get('embudo-cliente/:idLead')
  @UseGuards(JwtAuthGuard)
  embudoCliente(@Param('idLead', ParseIntPipe) idLead: number) {
    return this.leadService.embudoCliente(idLead);
  }
  @Get('exportar-cierres')
  @UseGuards(JwtAuthGuard)
  exportarCierres(
    @Query('fechaInicio') fechaInicio?: string,
    @Query('fechaFin') fechaFin?: string,
    @Query('idAsesor') idAsesor?: string
  ) {
    return this.leadService.exportarCierres(
      fechaInicio,
      fechaFin,
      idAsesor ? parseInt(idAsesor, 10) : undefined
    );
  }
  @Post('listar-etapas')
  @UseGuards(JwtAuthGuard)
  listarEtapas(
    @Body() data: IListarEtapas,
  ) {
    return this.leadService.listarEtapas(data);
  }



  // imports: Get, Param, ParseIntPipe de '@nestjs/common'

  @Post('etapa-cierre/datos')
  @UseGuards(JwtAuthGuard)
  guardarDatosCierre(
    @Body() data: IGuardarDatosCierre,
  ) {
    return this.leadService.guardarDatosCierre(data);
  }

  @Get('etapa-cierre/datos/:id_etapa_cierre')
  @UseGuards(JwtAuthGuard)
  obtenerDatosCierre(
    @Param('id_etapa_cierre', ParseIntPipe) id_etapa_cierre: number,
  ) {
    return this.leadService.obtenerDatosCierre(id_etapa_cierre);
  }

  @Post('reporte-cierres')
  @UseGuards(JwtAuthGuard)
  reporteCierres(
    @Body() data: IReporteCierres,
  ) {
    return this.leadService.reporteCierres(data);
  }


  @Get('exportar-clientes-potenciales')
  @UseGuards(JwtAuthGuard)
  async exportarClientesPotenciales(
    @Query('fechaInicio') fechaInicio: string,
    @Query('fechaFin') fechaFin: string,
    @Query('idAsesor') idAsesor: string,
    @Query('etapas') etapas: string | string[],
    @Res() res: Response
  ) {
    // Acepta "1,2,4,5,6" o ?etapas=1&etapas=2
    const etapasArr = (Array.isArray(etapas) ? etapas : (etapas ?? '').split(','))
      .map((e) => Number(e.trim()))
      .filter((n) => Number.isInteger(n));

    const buffer = await this.leadService.exportarClientesPotenciales(
      fechaInicio || undefined,
      fechaFin || undefined,
      idAsesor ? Number(idAsesor) : undefined,
      etapasArr.length ? etapasArr : undefined
    );

    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="clientes_potenciales.xlsx"',
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Get('detalle/:id_lead')
  @UseGuards(JwtAuthGuard)
  obtenerDetalleLead(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return this.leadService.obtenerDetalleLead(id_lead);
  }
  @Post('listar-clientes-potenciales')
  @UseGuards(JwtAuthGuard)
  listarClientesPotenciales(
    @Body() data: IListarClientesPotenciales,
  ) {
    return this.leadService.listarClientesPotenciales(data);
  }

  @Post('reasignar-lead')
  @UseGuards(JwtAuthGuard)
  reasignarLead(@Body() data: IReasignarLead) {
    return this.leadService.reasignarLead(data);
  }

  @Post('actualizar-dni-proyecto')
  @UseGuards(JwtAuthGuard)
  actualizarLeadDniProyecto(@Body() data: IActualizarLeadDniProyecto) {
    return this.leadService.actualizarLeadDniProyecto(data);
  }


  @Get('proyectos-lead/:idLead')
  @UseGuards(JwtAuthGuard)
  listarProyectosLead(@Param('idLead', ParseIntPipe) idLead: number) {
    return this.leadService.listarProyectosLead(idLead);
  }

  @Post('cambiar-proyecto-principal')
  @UseGuards(JwtAuthGuard)
  cambiarProyectoPrincipal(@Body() dto: CambiarProyectoPrincipalDto) {
    return this.leadService.cambiarProyectoPrincipal(dto);
  }
  @Get('obtener-etapa-actual/:id_lead')
  @UseGuards(JwtAuthGuard)
  obtenerEtapaActualLead(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return this.leadService.obtenerEtapaActualLead(id_lead);
  }


  @Get('obtener-detalle-actividad/:id_actividad')
  @UseGuards(JwtAuthGuard)
  obtenerDetalleActividad(
    @Param('id_actividad', ParseIntPipe) id_actividad: number,
  ) {
    return this.leadService.obtenerDetalleActividad(id_actividad);
  }
  @Post('finalizar-etapa/:id_lead_etapa')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaLead(
    @Param('id_lead_etapa', ParseIntPipe) id_lead_etapa: number,
  ) {
    return this.leadService.finalizarEtapaLeadAsignacion(id_lead_etapa);
  }

  @Get('info-estado-contacto/:id_lead')
  @UseGuards(JwtAuthGuard)
  obtenerEstadoContactoLead(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return this.leadService.obtenerEstadoContactoLead(id_lead);
  }

  @Get('registrar-primer-contacto/:id_estado_contacto')
  @UseGuards(JwtAuthGuard)
  registrarPrimerContacto(
    @Param('id_estado_contacto', ParseIntPipe) id_estado_contacto: number,
  ) {
    return this.leadService.registrarPrimerContacto(id_estado_contacto);
  }

  @Get('info-estado-reunion/:id_lead')
  @UseGuards(JwtAuthGuard)
  obtenerInfoEstadoReunionLead(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return this.leadService.obtenerInfoEstadoReunionLead(id_lead);
  }

  @Get('historial-correo/:id_estado_contacto/:tipo_historial')
  @UseGuards(JwtAuthGuard)
  obtenerHistorialCorreo(
    @Param('id_estado_contacto', ParseIntPipe)
    id_estado_contacto: number,

    @Param('tipo_historial', ParseIntPipe)
    tipo_historial: number,
  ) {
    return this.leadService.obtenerHistorialCorreo(
      id_estado_contacto,
      tipo_historial,
    );
  }

  @Get('historial-whatsapp/:id_estado_contacto/:tipo_historial')
  @UseGuards(JwtAuthGuard)
  obtenerHistorialWhatsapp(
    @Param('id_estado_contacto', ParseIntPipe)
    id_estado_contacto: number,

    @Param('tipo_historial', ParseIntPipe)
    tipo_historial: number,
  ) {
    return this.leadService.obtenerHistorialWhatsapp(
      id_estado_contacto,
      tipo_historial,
    );
  }




  @Get('historial-llamadas/:id_etapa_lead/:tipo_historial')
  @UseGuards(JwtAuthGuard)
  obtenerHistorialLlamadas(
    @Param('id_etapa_lead', ParseIntPipe)
    id_etapa_lead: number,

    @Param('tipo_historial', ParseIntPipe)
    tipo_historial: number,
  ) {
    return this.leadService.obtenerHistorialLlamadas(
      id_etapa_lead,
      tipo_historial,
    );
  }





  @Post('registrar-whatsapp')
  @UseGuards(JwtAuthGuard)
  registrarWhatsapp(
    @Body()
    data: {
      id_estado_contacto: number;
      url_evidencia: string;
      mensaje?: string;
      tipo_historial: number;
    },
  ) {
    return this.leadService.registrarWhatsapp(data);
  }

  @Post('registrar-correo')
  @UseGuards(JwtAuthGuard)
  registrarCorreo(
    @Body()
    data: {
      id_estado_contacto: number;
      url_evidencia: string;
      mensaje?: string;
      tipo_historial: number;
    },
  ) {
    return this.leadService.registrarCorreo(data);
  }

  @Post('registrar-llamada')
  @UseGuards(JwtAuthGuard)
  registrarLlamada(
    @Body() data: {
      id_estado_contacto: number;
      fecha_inicio: string;
      fecha_fin?: string;
      duracion_segundos?: number;
      contestada?: boolean;
      grabacion_url?: string;
      observacion?: string;
    },
  ) {
    return this.leadService.registrarLlamada(data);
  }




  @Post('finalizar-etapa-contacto-desistio')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaContactoDesistio(
    @Body()
    data: {
      id_lead: number;
      motivo?: number;
      motivo_otro?: string;
    },
  ) {
    return this.leadService.finalizarEtapaContactoDesistio(
      data.id_lead,
      data.motivo,
      data.motivo_otro,
    );
  }

  @Post('finalizar-etapa-oportunidad-desistio')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaOportunidadDesistio(
    @Body()
    data: {
      id_lead: number;
      motivo?: number;
      motivo_otro?: string;
    },
  ) {
    return this.leadService.finalizarEtapaOportunidadDesistio(
      data.id_lead,
      data.motivo,
      data.motivo_otro,
    );
  }

  @Post('finalizar-etapa-negociacion-desistio')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaNegociacionDesistio(
    @Body()
    data: {
      id_lead: number;
      motivo?: number;
      motivo_otro?: string;
    },
  ) {
    return this.leadService.finalizarEtapaNegociacionDesistio(
      data.id_lead,
      data.motivo,
      data.motivo_otro,
    );
  }

  @Post('finalizar-etapa-cierre-desistio')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaCierreDesistio(
    @Body()
    data: {
      id_lead: number;
      motivo?: number;
      motivo_otro?: string;
    },
  ) {
    return this.leadService.finalizarEtapaCierreDesistio(
      data.id_lead,
      data.motivo,
      data.motivo_otro,
    );
  }






  @Get('info-desistio-lead/:idLead')
  @UseGuards(JwtAuthGuard)
  obtenerInfoDesistioLead(
    @Param('idLead', ParseIntPipe) idLead: number,
  ) {

    return this.leadService.obtenerInfoDesistioLead(idLead);

  }

  @Get('info-desistio-lead-opo/:idLead')
  @UseGuards(JwtAuthGuard)
  obtenerInfoDesistioLeadOpo(
    @Param('idLead', ParseIntPipe) idLead: number,
  ) {

    return this.leadService.obtenerInfoDesistioLeadOpo(idLead);

  }

  @Post('agendar-reunion')
  @UseGuards(JwtAuthGuard)
  agendarReunion(
    @Body() body: {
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

    },
  ) {

    return this.leadService.agendarReunion(body);

  }



  @Post('agendar-llamada')
  @UseGuards(JwtAuthGuard)
  agendarLlamada(
    @Body() body: {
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
    },
  ) {
    return this.leadService.agendarLlamada(body);
  }

  @Post('agendar-reunion-atencion')
  @UseGuards(JwtAuthGuard)
  agendarReunionAtencion(
    @Body() body: {
      idAsesor: number;
      idLead: number;
      idTipoActividad: number;
      titulo: string;
      descripcion: string;
      fecha: string;
      hora: string;
      idUsuarioCreacion: number;
      lugar_plataforma: string;
      tipo_actividad_nombre?: string | null;   // 👈
      nombre_cliente?: string | null;          // 👈
      nombre_proyecto?: string | null;         // 👈
    },
  ) {

    return this.leadService.agendarReunionAtencion(body);

  }


  @Post('finalizar-etapa-negociacion/:id_lead')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaNegociacion(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return this.leadService.finalizarEtapaNegociacion(id_lead);
  }




  @Post('finalizar-etapa-cierre/:id_lead')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaCierre(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return this.leadService.finalizarEtapaCierre(id_lead);
  }






  @Post('listar-actividades-asesores')
  @UseGuards(JwtAuthGuard)
  listarActividadesAsesores(
    @Body()
    body: {
      fechaInicio?: string;
      fechaFin?: string;
      idAsesor?: number;
      idTipoActividad?: number;
      estado?: number;
    },
  ) {

    return this.leadService.listarActividadesAsesores(body);

  }

  @Post('obtener-actividad-lead')
  @UseGuards(JwtAuthGuard)
  obtenerActividadLead(
    @Body()
    body: {
      idLead: number;
    },
  ) {
    return this.leadService.obtenerActividadLead(body.idLead);
  }
  @Post('registrar-fin-actividad')
  @UseGuards(JwtAuthGuard)
  registrarFinActividad(
    @Body() body: { idActividad: number; fecha: string; hora: string },
  ) {
    return this.leadService.registrarFinActividad(body.idActividad, body.fecha, body.hora);
  }
  @Post('reprogramar-actividad')
  @UseGuards(JwtAuthGuard)
  actualizarFechaHoraActividad(
    @Body()
    body: {
      idActividad: number;
      fecha: string;
      hora: string;
    },
  ) {
    return this.leadService.actualizarFechaHoraActividad(
      body.idActividad,
      body.fecha,
      body.hora,
    );
  }

  @Post('finalizar-etapa-contacto-agendarreunion')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaContactoAgendarReunion(
    @Body() data: {
      id_lead: number;
    },
  ) {

    return this.leadService.finalizarEtapaContactoAgendarReunion(data);

  }
  @Get('obtener-info-agendarreu-lead/:idLead')
  @UseGuards(JwtAuthGuard)
  obtenerInfoAgendarReuLead(
    @Param('idLead', ParseIntPipe) idLead: number,
  ) {

    return this.leadService.obtenerInfoAgendarReuLead(idLead);

  }

  @Post('registrar-whatsapp-reunion')
  @UseGuards(JwtAuthGuard)
  registrarWhatsappReunion(
    @Body()
    data: {
      id_estado_reunion: number;
      fecha: string;
      hora: string;
      tipo_historial: number;
    },
  ) {
    return this.leadService.registrarWhatsappreunion(data);
  }

  @Post('registrar-correo-reunion')
  @UseGuards(JwtAuthGuard)
  registrarCorreoReunion(
    @Body()
    data: {
      id_estado_reunion: number;
      url_evidencia: string;
      mensaje?: string;
      tipo_historial: number;
    },
  ) {
    return this.leadService.registrarCorreoreunion(data);
  }


  @Get('historial-correo/:id_estado_reunion/:tipo_historial/reunion')
  @UseGuards(JwtAuthGuard)
  obtenerHistorialCorreoReunion(
    @Param('id_estado_reunion', ParseIntPipe)
    id_estado_reunion: number,

    @Param('tipo_historial', ParseIntPipe)
    tipo_historial: number,
  ) {
    return this.leadService.obtenerHistorialCorreoReunion(
      id_estado_reunion,
      tipo_historial,
    );
  }

  @Get('historial-whatsapp/:id_estado_reunion/:tipo_historial/reunion')
  @UseGuards(JwtAuthGuard)
  obtenerHistorialWhatsappReunion(
    @Param('id_estado_reunion', ParseIntPipe)
    id_estado_reunion: number,

    @Param('tipo_historial', ParseIntPipe)
    tipo_historial: number,
  ) {
    return this.leadService.obtenerHistorialWhatsappReunion(
      id_estado_reunion,
      tipo_historial,
    );
  }

  @Get('todas-actividades/:id_lead')
  @UseGuards(JwtAuthGuard)
  obtenerTodasActividades(
    @Param('id_lead', ParseIntPipe)
    id_lead: number,
  ) {
    return this.leadService.obtenerTodasActividades(id_lead);
  }
  @Post('finalizar-etapa-atencion/:id_lead')
  @UseGuards(JwtAuthGuard)
  finalizarEtapaAtencion(
    @Param('id_lead', ParseIntPipe)
    id_lead: number,
  ) {
    return this.leadService.finalizarEtapaAtencion(id_lead);
  }
  @Post('etapa-negociacion/checklist')
  actualizarChecklistNegociacion(
    @Body('id_lead_etapa', ParseIntPipe)
    id_lead_etapa: number,

    @Body('campo')
    campo: string,

    @Body('valor')
    valor: boolean | number,
  ) {
    return this.leadService.actualizarChecklistNegociacion(
      id_lead_etapa,
      campo,
      valor,
    );
  }
  @Get('etapa-negociacion/checklist/:id_lead')
  obtenerChecklistNegociacion(
    @Param('id_lead', ParseIntPipe)
    id_lead: number,
  ) {
    return this.leadService.obtenerChecklistNegociacion(
      id_lead,
    );
  }
  @Post('etapa-cierre/checklist')
  actualizarChecklistCierre(
    @Body('id_lead_etapa', ParseIntPipe)
    id_lead_etapa: number,

    @Body('campo')
    campo: string,

    @Body('valor')
    valor: boolean,
  ) {
    return this.leadService.actualizarChecklistCierre(
      id_lead_etapa,
      campo,
      valor,
    );
  }

  @Get('etapa-cierre/checklist/:id_lead')
  obtenerChecklistCierre(
    @Param('id_lead', ParseIntPipe)
    id_lead: number,
  ) {
    return this.leadService.obtenerChecklistCierre(
      id_lead,
    );
  }



  @Post('finalizar-actividad/:id_actividad')
  @UseGuards(JwtAuthGuard)
  finalizarActividad(
    @Param('id_actividad', ParseIntPipe) id_actividad: number,
  ) {
    return this.leadService.finalizarActividad(id_actividad);
  }

  @Post('registrar-documento-cierre')
  async registrarDocumentoCierre(
    @Body()
    data: {
      id_etapa_cierre: number;
      nombre_documento: string;
      url_documento: string;
      tipo_documento?: string;
    },
  ) {
    return await this.leadService.registrarDocumentoCierre(data);
  }

  @Get('obtener-documentos-cierre/:id_etapa_cierre')
  async obtenerDocumentosCierre(
    @Param('id_etapa_cierre', ParseIntPipe)
    id_etapa_cierre: number,
  ) {
    return await this.leadService.obtenerDocumentosCierre(
      id_etapa_cierre,
    );
  }
  @Delete('eliminar-documento-cierre/:id')
  async eliminarDocumentoCierre(
    @Param('id', ParseIntPipe)
    id: number,
  ) {
    return await this.leadService.eliminarDocumentoCierre(id);
  }

  @Post('guardar-mensaje-lead-etapa-contacto')
  async guardarMensajeLeadEtapaContacto(
    @Body() body: {
      id_lead_etapa_contacto: number;
      mensaje: string;
    },
  ) {
    return await this.leadService.guardarMensajeLeadEtapaContacto(
      body.id_lead_etapa_contacto,
      body.mensaje,
    );
  }

  @Get('obtener-historial-mensajes-lead-etapa-contacto/:id')
  async obtenerHistorialMensajesLeadEtapaContacto(
    @Param('id', ParseIntPipe)
    id: number,
  ) {
    return await this.leadService.obtenerHistorialMensajesLeadEtapaContacto(
      id,
    );
  }

  @Post('actualizar-documento-negociacion')
  async actualizarDocumentoNegociacion(
    @Body()
    data: {
      id: number;
      campo: 'url_precalificacion' | 'url_carta_aprobacion';
      archivo: string;
    },
  ) {

    return await this.leadService.actualizarDocumentoNegociacion(data);

  }


  @Get('verificar-lead-reasignado/:id_lead')
  async verificarLeadReasignado(
    @Param('id_lead', ParseIntPipe) id_lead: number,
  ) {
    return await this.leadService.verificarLeadReasignado(id_lead);
  }

  @Post('guardar-mensaje-lead-etapa-reunion')
  async guardarMensajeLeadEtapaReunion(
    @Body()
    body: {
      id_lead_etapa_reunion: number;
      mensaje: string;
    },
  ) {
    return await this.leadService.guardarMensajeLeadEtapaReunion(
      body.id_lead_etapa_reunion,
      body.mensaje,
    );
  }

  @Get('obtener-historial-mensajes-lead-etapa-reunion/:id')
  async obtenerHistorialMensajesLeadEtapaReunion(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return await this.leadService.obtenerHistorialMensajesLeadEtapaReunion(
      id,
    );
  }

  @Get('obtener-leads-desistidos')
  async obtenerLeadsDesistidos(
    @Query('id_agente', new ParseIntPipe({ optional: true }))
    id_agente?: number,
    @Query('fecha_inicio') fecha_inicio?: string,
    @Query('fecha_fin') fecha_fin?: string,
    @Query('estado_contacto') estado_contacto?: string,
  ) {
    return await this.leadService.obtenerLeadsDesistidos(
      id_agente,
      fecha_inicio,
      fecha_fin,
      estado_contacto,
    );
  }
}



export interface ILeadDiario {
  fecha: string;
  asesor: string;
  proyecto: string;
  nombre_cliente: string;
   dni_cliente: string | null;
  telefono_cliente: string;
  fuente: string;
}


export interface IGuardarDatosCierre {
  id_etapa_cierre: number;
  moneda: TMoneda; // moneda de toda la venta (depto, separación y estacionamiento)
  id_proyecto: number;
  numero_departamento: string;
  fecha_cierre: string; // YYYY-MM-DD
  monto_departamento: number;
  separacion_pagada?: number | null;
  observaciones?: string | null;
  incluye_estacionamiento: boolean;
  numero_estacionamiento?: string | null;
  monto_estacionamiento?: number | null;
}


export type TMoneda = 'USD' | 'PEN';

export type TTipoVenta = 'venta_normal' | 'venta_cruzada';

export interface IReporteCierres {
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
  id_agente?: number | null;
  tipo_venta?: TTipoVenta | null; // venta_normal = todos menos 8 y 9 | venta_cruzada = solo 8 y 9
  limit?: number | null;
  offset?: number | null;
}
export interface ICierreFila {
  id_lead: number;
  id_etapa_cierre: number;
  nombre_cliente: string;
  id_proyecto: number;
  nombre_proyecto: string;
  numero_departamento: string | null;
  incluye_estacionamiento: boolean;
  numero_estacionamiento: string | null;
  nombre_fuente: string;
  id_asesor: number;
  nombre_asesor: string;
  fecha_cierre: string; // YYYY-MM-DD
  moneda: TMoneda | null;
  monto_departamento: number | null;
  monto_estacionamiento: number;
  monto_total: number;
  tiene_datos: boolean;
}


export interface ICrearLead {
  id_asesor: number;
  id_proyecto: number;
  nombre_cliente: string;
  dni_cliente?: string | null; // opcional
  telefono_cliente: string;
  id_fuente: number;
  usuario_creacion: number;
  es_reintento?: boolean; // true cuando viene del botón "Derivar"
}


export interface ILeadCreado {
  id_lead: number | null;
  id_cliente: number;
  id_asesor: number | null;
  fecha_creacion: Date | null;
  accion: string;
  debe_notificar: boolean;
  id_lead_anterior: number | null;
  id_asesor_anterior: number | null;
  id_usuario_notificacion: number | null;
  mensaje: string;
}

export interface IListarClientesPotenciales {
  busqueda?: string | null;
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
  id_asesor?: number | null;
  id_fuente?: number | null;
  id_proyecto?: number | null;
  id_fase?: number | null;
  id_etapa?: number | null;
  limit?: number | null;   // 👈 nuevo
  offset?: number | null;  // 👈 nuevo
}

// Fila que devuelve la función SQL (ahora incluye el total)
export interface IClientePotencialRow extends IClientePotencial {
  total_registros: string | number; // bigint llega como string desde node-postgres
}


export interface IListarEtapas {
  id_fase?: number | null;
}


export interface IEtapa {
  id: number;
  nombre: string;
}

export interface IClientePotencial {
  id_lead: number;
  dni_cliente: string | null;
  cliente: string;
  id_fuente: number;
  fuente: string;
  id_proyecto: number;
  proyecto: string;
  id_asesor: number;
  nombre_asesor: string;
  fecha_asignacion: string;
}
export interface IActualizarLeadDniProyecto {
  id_lead: number;
  dni_cliente: string | null;
  id_proyecto: number;
  usuario_modificacion: number;
  nombres: string | null;
  telefono: string | null;
}
export interface IReasignarLead {
  id_lead: number;
  id_asesor_nuevo: number;
  usuario_modificacion: number;
  motivo?: string;        // 'SIN_RESPUESTA', 'CARGA_TRABAJO', 'MANUAL'...
  observacion?: string;
}
export interface IReasignarLeadResultado {
  reasignado: boolean;
  id_asesor_anterior: number | null;
}

export interface IAsignarLeadsReservados {
  id_importacion?: number | null;
  id_asesor: number;
  usuario_creacion: number;
}

export interface ILeadReservadoResultado {
  id_reservado: number;
  id_lead: number | null;
  id_cliente: number | null;
  id_asesor: number;
  accion: string;
  mensaje: string;
}


export interface IImportarLeads {
  id_asesores: number[];
  leads: {
    id_proyecto: number;
    id_fuente: number;
    nombre_cliente: string;
    dni_cliente?: string | null;
    telefono_cliente?: string | null;
  }[];
  usuario_creacion: number;
}

export interface IImportarLeadsResultado {
  id_importacion: number;
  id_lead: number | null;
  id_cliente: number | null;
  id_asesor: number;
  accion: string;
  mensaje: string;
}
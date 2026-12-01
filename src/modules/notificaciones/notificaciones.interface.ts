export interface IDatosLeadPendiente {
  id_asesor: number;
  id_proyecto: number;
  nombre_cliente: string;
   dni_cliente?: string | null;
  telefono_cliente: string;
  id_fuente: number;
  usuario_creacion: number;
}

export interface ICrearNotificacion {
  id_asesor: number;
  id_lead?: number | null;
  tipo: string;
  titulo: string;
  mensaje: string;
  datos?: IDatosLeadPendiente | null;
}

export interface INotificacion {
  id: number;
  id_asesor: number;
  id_lead: number | null;
  tipo: string;
  titulo: string;
  mensaje: string;
  leida: boolean;
  fecha_creacion: Date;
  datos: IDatosLeadPendiente | null;
}
/** Lo que se envía al programar un recordatorio */
export interface IProgramarRecordatorio {
  id_asesor: number;
  id_lead?: number | null;
  id_actividad: number;
  tipo_actividad: string;             // 'Llamada', 'Visita', 'Videollamada', ...
  nombre_cliente?: string | null;
  nombre_proyecto?: string | null;
  lugar_plataforma?: string | null;   // opcional: las llamadas no llevan lugar
  fecha_actividad: string;            // 'YYYY-MM-DD HH:mm' (hora de Lima)
}

/** Lo que devuelve el backend al front */
export interface IRecordatorio {
  id: number;
  id_asesor: number;
  id_lead: number | null;
  id_actividad: number;
  tipo_actividad: string;
  nombre_cliente: string | null;
  nombre_proyecto: string | null;
  lugar_plataforma: string | null;
  leido: boolean;
  fecha_texto: string;                // '27/11/2026'
  hora_texto: string;                 // '03:30 PM'
  minutos_restantes: number;
}
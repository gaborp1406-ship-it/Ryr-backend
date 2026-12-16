// whatsapp.service.ts
import {
    BadGatewayException,
    BadRequestException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import axios from 'axios';
import { randomBytes } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import { basename, extname, join } from 'path';
import { DataSource } from 'typeorm';
import { Inject, InternalServerErrorException } from '@nestjs/common';
import { SupabaseClient } from '@supabase/supabase-js';
import { Readable } from 'stream';
import { NotificacionesService } from '../notificaciones/notificaciones.service';

/** Archivo recibido por multer (memoria) */
export interface ArchivoSubido {
    buffer: Buffer;
    originalname: string;
    mimetype: string;
    size: number;
}

interface MediaGuardada {
    ruta?: string | null;
    url?: string | null;
    mime?: string | null;
    nombre?: string | null;
}

/** Plantilla de Meta ya simplificada para el front */
export interface PlantillaWsp {
    nombre: string;
    idioma: string;
    categoria: string;
    estado: string; // APPROVED | PENDING | REJECTED ...
    cuerpo: string;
    pie: string | null;
    botones: string[];
    num_parametros: number;
    /** false si tiene cabecera con imagen/video/documento/variables (no soportado aún) */
    soportada: boolean;
}

const MB = 1024 * 1024;

/** Las plantillas cuyo nombre empieza así se envían con el botón "Enviar saludo" */
const PREFIJO_SALUDO = 'saludo_asesor';

/** Tipos que WhatsApp permite enviar y cómo se clasifican */
const TIPOS_PERMITIDOS: Record<string, 'image' | 'video' | 'document'> = {
    'image/jpeg': 'image',
    'image/png': 'image',
    'video/mp4': 'video',
    'video/3gpp': 'video',
    'application/pdf': 'document',
    'application/msword': 'document',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
    'application/vnd.ms-excel': 'document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'document',
    'application/vnd.ms-powerpoint': 'document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
    'text/plain': 'document',
};

/** Límites en MB (WhatsApp permite hasta 100 MB en documentos; aquí se limita a lo que acepta el controller) */
const LIMITE_MB = { image: 5, video: 16, document: 25 };

const EXT_POR_MIME: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/3gpp': '.3gp',
    'audio/ogg': '.ogg',
    'audio/mpeg': '.mp3',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/amr': '.amr',
    'application/pdf': '.pdf',
};

interface ContextoLead {
    id_lead: string;
    id_cliente: string;
    /** Trabajador que está enviando (el logueado), NO el asesor dueño del lead */
    id_asesor: string;
    telefono: string;
    nombre_cliente: string | null;
    nombre_asesor: string | null;
    id_numero_salida: string;
    phone_number_id: string;
    waba_id: string | null;
}

@Injectable()
export class WhatsappService {
    private readonly logger = new Logger(WhatsappService.name);

    /** Caché de plantillas por WABA (cada asesor tiene el suyo) */
    private cachePlantillas = new Map<string, { data: PlantillaWsp[]; expira: number }>();
    private readonly CACHE_PLANTILLAS_MS = 60_000;

    constructor(
        @Inject('SUPABASE_CLIENT')
        private readonly supabase: SupabaseClient,
        private readonly dataSource: DataSource,
        private readonly notificaciones: NotificacionesService,
    ) { }

    // ───────────────────────── helpers ─────────────────────────

    private get graphUrl(): string {
        return `https://graph.facebook.com/${process.env.WA_API_VERSION || 'v21.0'}`;
    }

    /** "+51 961 872 715" | "961872715" -> "51961872715" */
    private normalizarTelefono(tel: string): string {
        const digitos = (tel || '').replace(/\D/g, '');
        if (digitos.length === 9 && digitos.startsWith('9')) return `51${digitos}`;
        return digitos;
    }

    /** Meta no acepta saltos de línea, tabs ni más de 3 espacios seguidos en un parámetro */
    private limpiarParametro(valor: string): string {
        return (valor ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
    }

    /**
     * Obtiene lead + cliente + el trabajador que escribe (idTrabajador) y SU número de salida (y WABA).
     * El mensaje siempre sale por el número de quien está logueado, aunque el lead sea de otro asesor.
     */
    private async obtenerContexto(idLead: number, idTrabajador: number): Promise<ContextoLead> {
        const rows = await this.dataSource.query(
            `SELECT l.id AS id_lead, l.id_cliente, t.id AS id_asesor, c.telefono,
                    c.nombres AS nombre_cliente,
                    t.nombre_abrev AS nombre_asesor,
                    n.id AS id_numero_salida, n.phone_number_id, n.waba_id
               FROM com_leads l
               JOIN com_clientes c ON c.id = l.id_cliente
               JOIN per_trabajador t ON t.id = $2
          LEFT JOIN trabajador_numero_salida n
                 ON n.id_trabajador = t.id AND n.activo = true
              WHERE l.id = $1`,
            [idLead, idTrabajador],
        );
        const ctx = rows[0];
        if (!ctx) throw new NotFoundException('Lead o trabajador no encontrado');
        if (!ctx.phone_number_id) {
            throw new BadRequestException('Tu usuario no tiene un número de WhatsApp configurado');
        }
        if (!ctx.telefono) throw new BadRequestException('El cliente no tiene teléfono');
        return ctx;
    }

    /**
     * Guarda el mensaje anclado al CLIENTE (id_cliente) y al NÚMERO por el que salió/entró.
     * id_lead queda como referencia de qué lead lo originó (puede ser null).
     */
    private async guardarMensaje(p: {
        idCliente: number | string;
        idLead: number | string | null;
        idNumeroSalida: number | string | null;
        direccion: 'ENTRANTE' | 'SALIENTE';
        tipo: string;
        contenido: string;
        waMessageId?: string | null;
        estado: string;
        error?: string | null;
        usuario?: number | null;
        media?: MediaGuardada;
    }) {
        const rows = await this.dataSource.query(
            `INSERT INTO com_lead_mensajes
                (id_cliente, id_lead, id_numero_salida, direccion, tipo, contenido,
                 wa_message_id, estado, error, usuario_creacion,
                 media_ruta, media_url, media_mime, media_nombre)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
             ON CONFLICT (wa_message_id) DO NOTHING
             RETURNING id, id_cliente, id_lead, direccion, tipo, contenido, estado, error, fecha_creacion,
                       media_mime, media_nombre, media_url,
                       (media_ruta IS NOT NULL) AS tiene_archivo`,
            [
                p.idCliente, p.idLead, p.idNumeroSalida, p.direccion, p.tipo, p.contenido,
                p.waMessageId ?? null, p.estado, p.error ?? null, p.usuario ?? null,
                p.media?.ruta ?? null, p.media?.url ?? null,
                p.media?.mime ?? null, p.media?.nombre ?? null,
            ],
        );
        return rows[0];
    }

    /** Llama a Meta y devuelve el wamid. Traduce los errores más comunes. */
    private async enviarAMeta(phoneNumberId: string, payload: Record<string, any>): Promise<string> {
        try {
            const { data } = await axios.post(
                `${this.graphUrl}/${phoneNumberId}/messages`,
                { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
                {
                    headers: { Authorization: `Bearer ${process.env.WA_TOKEN}` },
                    timeout: 15000,
                },
            );
            return data?.messages?.[0]?.id;
        } catch (e: any) {
            const err = e?.response?.data?.error;
            this.logger.error(`Error Meta: ${JSON.stringify(err ?? e.message)}`);

            // 131047 = pasaron más de 24h sin que el cliente escriba
            if (err?.code === 131047) {
                throw new BadRequestException(
                    'Pasaron más de 24 horas desde el último mensaje del cliente. Debes enviar una plantilla aprobada.',
                );
            }
            // 131030 = número no está en la lista permitida (modo prueba)
            if (err?.code === 131030) {
                throw new BadRequestException(
                    'El número del cliente no está en la lista de destinatarios permitidos (modo prueba).',
                );
            }
            // 131049 = Meta limitó el envío de plantillas de marketing a este cliente
            if (err?.code === 131049) {
                throw new BadRequestException(
                    'Meta no entregó el mensaje para mantener el engagement del ecosistema (límite de marketing con este cliente). Intenta más tarde.',
                );
            }
            // 132001 = la plantilla no existe en ese idioma / no está aprobada
            if (err?.code === 132001) {
                throw new BadRequestException('La plantilla no existe en ese idioma o no está aprobada en Meta.');
            }
            // 132000 / 132012 = parámetros no coinciden con la plantilla
            if (err?.code === 132000 || err?.code === 132012) {
                throw new BadRequestException('Los parámetros no coinciden con las variables de la plantilla.');
            }
            throw new BadGatewayException(err?.message || 'No se pudo enviar el mensaje por WhatsApp');
        }
    }

    // ───────────────────────── plantillas ─────────────────────────

    /** Cuenta las variables {{1}}, {{2}}... de un texto (devuelve el número más alto) */
    private contarVariables(texto: string): number {
        let max = 0;
        for (const m of (texto ?? '').matchAll(/\{\{(\d+)\}\}/g)) {
            max = Math.max(max, Number(m[1]));
        }
        return max;
    }

    /** Trae TODAS las plantillas de un WABA desde Meta, con caché corta por WABA */
    private async obtenerPlantillasMeta(wabaId: string, forzar = false): Promise<PlantillaWsp[]> {
        if (!wabaId) {
            throw new BadRequestException('El número del asesor no tiene waba_id configurado');
        }

        const cache = this.cachePlantillas.get(wabaId);
        if (!forzar && cache && cache.expira > Date.now()) return cache.data;

        const crudas: any[] = [];
        try {
            let url: string | undefined = `${this.graphUrl}/${wabaId}/message_templates`;
            let params: Record<string, any> | undefined = {
                fields: 'name,language,status,category,components',
                limit: 100,
            };
            while (url) {
                const { data } = await axios.get(url, {
                    headers: { Authorization: `Bearer ${process.env.WA_TOKEN}` },
                    params,
                    timeout: 15000,
                });
                crudas.push(...(data?.data ?? []));
                url = data?.paging?.next; // la URL "next" ya trae sus propios parámetros
                params = undefined;
            }
        } catch (e: any) {
            const err = e?.response?.data?.error;
            this.logger.error(`Error listando plantillas (WABA ${wabaId}): ${JSON.stringify(err ?? e.message)}`);
            throw new BadGatewayException(err?.message || 'No se pudieron obtener las plantillas de WhatsApp');
        }

        const data: PlantillaWsp[] = crudas.map((t) => {
            const comps: any[] = t.components ?? [];
            const body = comps.find((c) => c.type === 'BODY');
            const header = comps.find((c) => c.type === 'HEADER');
            const footer = comps.find((c) => c.type === 'FOOTER');
            const buttons = comps.find((c) => c.type === 'BUTTONS');

            const cabeceraNoSoportada =
                !!header && (header.format !== 'TEXT' || this.contarVariables(header.text) > 0);

            return {
                nombre: t.name,
                idioma: t.language,
                categoria: t.category,
                estado: t.status,
                cuerpo: body?.text ?? '',
                pie: footer?.text ?? null,
                botones: (buttons?.buttons ?? []).map((b: any) => b.text),
                num_parametros: this.contarVariables(body?.text ?? ''),
                soportada: !cabeceraNoSoportada,
            };
        });

        this.cachePlantillas.set(wabaId, { data, expira: Date.now() + this.CACHE_PLANTILLAS_MS });
        return data;
    }

    /**
     * Plantillas que puede escoger el trabajador logueado (las de SU WABA):
     * aprobadas, soportadas y sin los saludos (esos van por "Enviar saludo").
     */
    async listarPlantillas(idLead: number, idTrabajador: number, refrescar = false): Promise<PlantillaWsp[]> {
        const ctx = await this.obtenerContexto(idLead, idTrabajador);
        const todas = await this.obtenerPlantillasMeta(ctx.waba_id as string, refrescar);
        return todas
            .filter((p) => p.estado === 'APPROVED' && p.soportada && !p.nombre.startsWith(PREFIJO_SALUDO))
            .sort((a, b) => a.nombre.localeCompare(b.nombre));
    }

    /** Busca una plantilla en el WABA (refresca la caché una vez si no la encuentra) */
    private async buscarPlantilla(wabaId: string, nombre: string, idioma: string): Promise<PlantillaWsp> {
        const buscar = (lista: PlantillaWsp[]) =>
            lista.find((p) => p.nombre === nombre && p.idioma === idioma);

        let plantilla = buscar(await this.obtenerPlantillasMeta(wabaId));
        if (!plantilla) plantilla = buscar(await this.obtenerPlantillasMeta(wabaId, true));

        if (!plantilla) {
            throw new NotFoundException(
                `La plantilla "${nombre}" (${idioma}) no existe en el WABA de este asesor`,
            );
        }
        if (plantilla.estado !== 'APPROVED') {
            throw new BadRequestException(
                `La plantilla "${nombre}" aún no está aprobada (estado: ${plantilla.estado})`,
            );
        }
        if (!plantilla.soportada) {
            throw new BadRequestException(
                `La plantilla "${nombre}" tiene una cabecera que aún no se puede enviar desde el CRM`,
            );
        }
        return plantilla;
    }

    /**
     * Decide los parámetros: si el front manda la cantidad exacta se respetan;
     * si no, se autocompletan ({{1}} = asesor en los saludos, nombre del cliente en el resto).
     */
    private resolverParametros(
        plantilla: PlantillaWsp,
        ctx: ContextoLead,
        manuales: string[],
    ): string[] {
        const n = plantilla.num_parametros;
        if (n === 0) return [];

        const limpios = (manuales ?? []).map((p) => this.limpiarParametro(p)).filter(Boolean);
        if (limpios.length === n) return limpios;

        let auto: string[];
        if (plantilla.nombre.startsWith(PREFIJO_SALUDO)) {
            const asesor = this.limpiarParametro(ctx.nombre_asesor ?? '');
            if (!asesor) {
                throw new BadRequestException('Tu usuario no tiene nombre abreviado registrado');
            }
            auto = [asesor];
        } else {
            const primerNombre = this.limpiarParametro(ctx.nombre_cliente ?? '').split(' ')[0];
            auto = [primerNombre || 'cliente'];
        }

        if (auto.length < n) {
            throw new BadRequestException(
                `La plantilla "${plantilla.nombre}" necesita ${n} parámetros y no se pueden autocompletar`,
            );
        }
        return auto.slice(0, n);
    }

    /** Texto que se guarda en el chat: el cuerpo ya con las variables reemplazadas + botones */
    private renderizarPlantilla(plantilla: PlantillaWsp, parametros: string[]): string {
        let texto = plantilla.cuerpo.replace(/\{\{(\d+)\}\}/g, (_, i) => parametros[Number(i) - 1] ?? '');
        if (plantilla.botones.length) texto += `\n[Botones: ${plantilla.botones.join(' | ')}]`;
        return texto;
    }

    /** Hora actual (0-23) en Lima, sin depender de la zona del servidor */
    private horaLima(): number {
        const h = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/Lima',
            hour: 'numeric',
            hourCycle: 'h23',
        }).format(new Date());
        return parseInt(h, 10);
    }

    /** 05:00–11:59 → "días"; el resto del día → "tardes" (aún no hay plantilla de noche) */
    private seleccionarPlantillaSaludo(): string {
        const h = this.horaLima();
        return h >= 5 && h < 12
            ? process.env.WA_PLANTILLA_SALUDO_DIAS || 'saludo_asesor_dias'
            : process.env.WA_PLANTILLA_SALUDO_TARDES || 'saludo_asesor_tardes';
    }

    // ───────────────────────── enviar ─────────────────────────

    async enviarTexto(idLead: number, idTrabajador: number, texto: string, usuario?: number) {
        if (!texto?.trim()) throw new BadRequestException('El mensaje está vacío');
        const ctx = await this.obtenerContexto(idLead, idTrabajador);

        let wamid: string;
        try {
            wamid = await this.enviarAMeta(ctx.phone_number_id, {
                to: this.normalizarTelefono(ctx.telefono),
                type: 'text',
                text: { body: texto, preview_url: true },
            });
        } catch (e: any) {
            // Guardamos el intento fallido para que el asesor lo vea en el chat
            await this.guardarMensaje({
                idCliente: ctx.id_cliente,
                idLead, idNumeroSalida: ctx.id_numero_salida, direccion: 'SALIENTE',
                tipo: 'text', contenido: texto, estado: 'FALLIDO',
                error: e?.message, usuario,
            });
            throw e;
        }

        return this.guardarMensaje({
            idCliente: ctx.id_cliente,
            idLead, idNumeroSalida: ctx.id_numero_salida, direccion: 'SALIENTE',
            tipo: 'text', contenido: texto, waMessageId: wamid,
            estado: 'ENVIADO', usuario,
        });
    }

    /** Envía la plantilla elegida por el asesor (los parámetros se autocompletan si no vienen) */
    async enviarPlantilla(
        idLead: number,
        idTrabajador: number,
        nombrePlantilla: string,
        idioma = 'es',
        parametros: string[] = [],
        usuario?: number,
    ) {
        if (!nombrePlantilla) throw new BadRequestException('Falta el nombre de la plantilla');
        const ctx = await this.obtenerContexto(idLead, idTrabajador);
        return this.enviarPlantillaConContexto(ctx, idLead, nombrePlantilla, idioma, parametros, usuario);
    }

    private async enviarPlantillaConContexto(
        ctx: ContextoLead,
        idLead: number,
        nombrePlantilla: string,
        idioma: string,
        parametrosManuales: string[],
        usuario?: number,
    ) {
        const plantilla = await this.buscarPlantilla(ctx.waba_id as string, nombrePlantilla, idioma);
        const parametros = this.resolverParametros(plantilla, ctx, parametrosManuales);
        const contenido = this.renderizarPlantilla(plantilla, parametros);

        const template: Record<string, any> = {
            name: nombrePlantilla,
            language: { code: idioma },
        };
        if (parametros.length) {
            template.components = [{
                type: 'body',
                parameters: parametros.map((p) => ({ type: 'text', text: p })),
            }];
        }

        let wamid: string;
        try {
            wamid = await this.enviarAMeta(ctx.phone_number_id, {
                to: this.normalizarTelefono(ctx.telefono),
                type: 'template',
                template,
            });
        } catch (e: any) {
            await this.guardarMensaje({
                idCliente: ctx.id_cliente,
                idLead, idNumeroSalida: ctx.id_numero_salida, direccion: 'SALIENTE',
                tipo: 'template', contenido, estado: 'FALLIDO',
                error: e?.message, usuario,
            });
            throw e;
        }

        return this.guardarMensaje({
            idCliente: ctx.id_cliente,
            idLead, idNumeroSalida: ctx.id_numero_salida, direccion: 'SALIENTE',
            tipo: 'template', contenido, waMessageId: wamid,
            estado: 'ENVIADO', usuario,
        });
    }

    /**
     * Saludo general: el backend decide si va "días" o "tardes" según la hora de Lima
     * y completa el nombre abreviado del trabajador logueado.
     */
    async enviarSaludo(idLead: number, idTrabajador: number, usuario?: number) {
        const ctx = await this.obtenerContexto(idLead, idTrabajador);
        const nombrePlantilla = this.seleccionarPlantillaSaludo();
        const idioma = process.env.WA_PLANTILLA_IDIOMA || 'es';
        return this.enviarPlantillaConContexto(ctx, idLead, nombrePlantilla, idioma, [], usuario);
    }

    // ───────────────────── archivos (imagen / video / PDF) ─────────────────────

    /** Envía un archivo en medio del chat (solo con la ventana de 24 h abierta) */
    async enviarArchivo(
        idLead: number,
        idTrabajador: number,
        archivo: ArchivoSubido,
        caption?: string,
        usuario?: number,
    ) {
        if (!archivo?.buffer?.length) throw new BadRequestException('No se recibió ningún archivo');

        const tipo = TIPOS_PERMITIDOS[archivo.mimetype];
        if (!tipo) {
            throw new BadRequestException(
                'Tipo de archivo no permitido. Usa JPG, PNG, MP4, PDF, Word, Excel, PowerPoint o TXT.',
            );
        }
        if (archivo.size > LIMITE_MB[tipo] * MB) {
            const nombreTipo = tipo === 'image' ? 'imágenes' : tipo === 'video' ? 'videos' : 'documentos';
            throw new BadRequestException(`El archivo supera el máximo de ${LIMITE_MB[tipo]} MB para ${nombreTipo}`);
        }

        const ctx = await this.obtenerContexto(idLead, idTrabajador);
        const texto = (caption ?? '').trim();
        const ruta = await this.guardarArchivo(
            archivo.buffer,
            archivo.originalname,
            idTrabajador,
            idLead,
            archivo.mimetype,
        );
        const media: MediaGuardada = { ruta, mime: archivo.mimetype, nombre: archivo.originalname };

        let wamid: string;
        try {
            const mediaId = await this.subirAMeta(ctx.phone_number_id, archivo);
            const contenidoMedia: Record<string, any> = { id: mediaId };
            if (texto) contenidoMedia.caption = texto;
            if (tipo === 'document') contenidoMedia.filename = archivo.originalname;

            wamid = await this.enviarAMeta(ctx.phone_number_id, {
                to: this.normalizarTelefono(ctx.telefono),
                type: tipo,
                [tipo]: contenidoMedia,
            });
        } catch (e: any) {
            await this.guardarMensaje({
                idCliente: ctx.id_cliente,
                idLead, idNumeroSalida: ctx.id_numero_salida, direccion: 'SALIENTE',
                tipo, contenido: texto, estado: 'FALLIDO', error: e?.message, usuario, media,
            });
            throw e;
        }

        return this.guardarMensaje({
            idCliente: ctx.id_cliente,
            idLead, idNumeroSalida: ctx.id_numero_salida, direccion: 'SALIENTE',
            tipo, contenido: texto, waMessageId: wamid, estado: 'ENVIADO', usuario, media,
        });
    }

    /** Sube el archivo a Meta y devuelve el media id (requiere Node 18+ por fetch/FormData) */
    private async subirAMeta(phoneNumberId: string, archivo: ArchivoSubido): Promise<string> {
        const form = new FormData();
        form.append('messaging_product', 'whatsapp');
        form.append('type', archivo.mimetype);
        form.append(
            'file',
            new Blob([new Uint8Array(archivo.buffer)], { type: archivo.mimetype }),
            archivo.originalname,
        );

        const res = await fetch(`${this.graphUrl}/${phoneNumberId}/media`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${process.env.WA_TOKEN}` },
            body: form,
        });
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok || !data?.id) {
            this.logger.error(`Error subiendo archivo a Meta: ${JSON.stringify(data)}`);
            throw new BadGatewayException(data?.error?.message || 'No se pudo subir el archivo a WhatsApp');
        }
        return data.id;
    }

    /** Descarga un archivo que mandó el cliente (Meta exige el token también en la descarga) */
    private async descargarMediaEntrante(mediaId: string): Promise<{ buffer: Buffer; mime: string }> {
        const headers = { Authorization: `Bearer ${process.env.WA_TOKEN}` };
        const { data: meta } = await axios.get(`${this.graphUrl}/${mediaId}`, { headers, timeout: 15000 });
        const { data } = await axios.get(meta.url, {
            headers,
            responseType: 'arraybuffer',
            timeout: 60000,
        });
        return { buffer: Buffer.from(data), mime: meta.mime_type };
    }

    private get dirMedia(): string {
        return process.env.WA_MEDIA_DIR || join(process.cwd(), 'storage', 'whatsapp');
    }



    private async guardarArchivo(
        buffer: Buffer,
        nombreOriginal: string,
        idTrabajador: number | string,
        idLead: number | string,
        mime: string,
    ): Promise<string> {
        const extension = extname(nombreOriginal || '')
            .toLowerCase()
            .replace(/[^.a-z0-9]/g, '') || '.bin';

        const nombre = `${Date.now()}-${randomBytes(8).toString('hex')}${extension}`;

        const ruta = `trabajadores/${idTrabajador}/leads/${idLead}/${nombre}`;

        const { error } = await this.supabase.storage
            .from('wsp_archivos')
            .upload(ruta, buffer, {
                contentType: mime,
                upsert: false,
                cacheControl: '3600',
            });

        if (error) {
            this.logger.error(
                `Error subiendo archivo a Supabase: ${error.message}`,
                error.stack,
            );

            throw new InternalServerErrorException(
                `No se pudo almacenar el archivo multimedia: ${error.message}`,
            );
        }

        this.logger.log(`Archivo almacenado en Supabase: ${ruta}`);

        // Guardamos la ruta del objeto, no una URL pública.
        return ruta;
    }

    /**
     * Recupera un archivo privado desde Supabase Storage.
     */
    async obtenerArchivo(idMensaje: number) {
        const rows = await this.dataSource.query(
            `SELECT media_ruta, media_mime, media_nombre
           FROM com_lead_mensajes
          WHERE id = $1`,
            [idMensaje],
        );

        const m = rows[0];

        if (!m?.media_ruta) {
            throw new NotFoundException('Archivo no encontrado');
        }

        const { data, error } = await this.supabase.storage
            .from('wsp_archivos')
            .download(m.media_ruta);

        if (error || !data) {
            this.logger.error(
                `Error descargando archivo de Supabase: ${error?.message}`,
            );

            throw new NotFoundException(
                'No se pudo recuperar el archivo multimedia',
            );
        }

        const buffer = Buffer.from(await data.arrayBuffer());

        return {
            stream: Readable.from([buffer]),
            mime: m.media_mime || data.type || 'application/octet-stream',
            nombre: m.media_nombre || 'archivo',
        };
    }


    // ───────────────────── conversación del trabajador con el CLIENTE ─────────────────────

    async obtenerConversacion(idLead: number, idTrabajador: number, limite = 200) {
        const { idTrabajadorChat, soloLectura, asesor } = await this.resolverChat(idLead, idTrabajador);

        const mensajes = await this.dataSource.query(
            `SELECT * FROM (
            SELECT m.id, m.direccion, m.tipo, m.contenido, m.estado, m.error, m.fecha_creacion,
                   m.media_mime, m.media_nombre, m.media_url,
                   (m.media_ruta IS NOT NULL) AS tiene_archivo
              FROM com_lead_mensajes m
             WHERE m.id_cliente = (SELECT id_cliente FROM com_leads WHERE id = $1)
               AND m.id_numero_salida IN (
                     SELECT n.id FROM trabajador_numero_salida n
                      WHERE n.id_trabajador = $2 AND n.activo = true)
          ORDER BY m.fecha_creacion DESC, m.id DESC
             LIMIT $3
         ) t ORDER BY fecha_creacion ASC, id ASC`,
            [idLead, idTrabajadorChat, limite],
        );

        const ventana = await this.dataSource.query(
            `SELECT COALESCE(
            MAX(m.fecha_creacion) > timezone('America/Lima', now()) - interval '24 hours',
            false) AS abierta
           FROM com_leads l
           JOIN trabajador_numero_salida n
             ON n.id_trabajador = $2 AND n.activo = true
      LEFT JOIN com_lead_mensajes m
             ON m.id_cliente = l.id_cliente
            AND m.direccion = 'ENTRANTE'
            AND m.id_numero_salida = n.id
          WHERE l.id = $1`,
            [idLead, idTrabajadorChat],
        );

        return {
            ventana_abierta: ventana[0]?.abierta ?? false,
            solo_lectura: soloLectura,
            asesor,
            mensajes,
        };
    }

    // ───────────────────── webhook (Meta -> CRM) ─────────────────────

    async procesarWebhook(body: any) {
        for (const entry of body?.entry ?? []) {
            for (const change of entry?.changes ?? []) {
                const value = change?.value;
                if (!value) continue;
                const phoneNumberId = value.metadata?.phone_number_id;
                const nombrePerfil = value.contacts?.[0]?.profile?.name;

                // Mensajes que el asesor escribió desde la app de WhatsApp Business del celular
                if (change.field === 'smb_message_echoes') {
                    for (const echo of value.message_echoes ?? value.messages ?? []) {
                        try {
                            await this.procesarEcho(phoneNumberId, echo);
                        } catch (e: any) {
                            this.logger.error(`Error procesando echo: ${e.message}`, e.stack);
                        }
                    }
                    continue;
                }

                for (const msg of value.messages ?? []) {
                    try {
                        await this.procesarEntrante(phoneNumberId, msg, nombrePerfil);
                    } catch (e: any) {
                        this.logger.error(`Error procesando mensaje entrante: ${e.message}`, e.stack);
                    }
                }
                for (const st of value.statuses ?? []) {
                    try {
                        await this.procesarEstado(st);
                    } catch (e: any) {
                        this.logger.error(`Error procesando estado: ${e.message}`, e.stack);
                    }
                }
            }
        }
    }
    /** Roles que pueden ver las conversaciones de otros asesores:
     *  2 = Administrador, 3 = Supervisor, 5 = Jefe Ventas, 6 = Gerente */
    private readonly ROLES_SUPERVISOR = [2, 3, 5, 6];

    private async esSupervisor(idTrabajador: number): Promise<boolean> {
        const rows = await this.dataSource.query(
            `SELECT 1
           FROM per_trabajador t
           JOIN seg_usuario_rol ur ON ur.idusuario = t."idUsuario" AND ur.estado = 1
           JOIN seg_rol r ON r.id = ur.idrol AND r.estado = 1
          WHERE t.id = $1
            AND ur.idrol = ANY($2::int[])
          LIMIT 1`,
            [idTrabajador, this.ROLES_SUPERVISOR],
        );
        return rows.length > 0;
    }


    private async resolverChat(idLead: number, idTrabajador: number) {
        const rows = await this.dataSource.query(
            `SELECT l.id_asesor, t.nombre_abrev AS asesor
           FROM com_leads l
      LEFT JOIN per_trabajador t ON t.id = l.id_asesor
          WHERE l.id = $1`,
            [idLead],
        );
        const lead = rows[0];
        if (!lead) throw new NotFoundException('Lead no encontrado');

        const idAsesor = Number(lead.id_asesor);
        if (idAsesor && idAsesor !== idTrabajador && (await this.esSupervisor(idTrabajador))) {
            return { idTrabajadorChat: idAsesor, soloLectura: true, asesor: lead.asesor as string | null };
        }
        return { idTrabajadorChat: idTrabajador, soloLectura: false, asesor: null };
    }
    private extraerContenido(msg: any): { tipo: string; contenido: string } {
        const tipo = msg.type;
        switch (tipo) {
            case 'text':
                return { tipo, contenido: msg.text?.body ?? '' };
            case 'button':
                return { tipo, contenido: msg.button?.text ?? '' };
            case 'interactive':
                return {
                    tipo,
                    contenido: msg.interactive?.button_reply?.title
                        ?? msg.interactive?.list_reply?.title ?? '',
                };
            case 'image':
            case 'video':
            case 'document':
                return { tipo, contenido: `[${tipo}] ${msg[tipo]?.caption ?? ''}`.trim() };
            case 'audio':
            case 'sticker':
                return { tipo, contenido: `[${tipo}]` };
            case 'location':
                return { tipo, contenido: `[ubicación] ${msg.location?.latitude},${msg.location?.longitude}` };
            default:
                return { tipo: tipo ?? 'unknown', contenido: `[${tipo ?? 'mensaje no soportado'}]` };
        }
    }

    private async buscarLeadExistente(
        idAsesor: number | string,
        telefonoWa: string,
    ): Promise<{ idLead: string; idCliente: string } | null> {
        const ultimos9 = this.normalizarTelefono(telefonoWa).slice(-9);

        const leads = await this.dataSource.query(
            `SELECT l.id, l.id_cliente
           FROM com_leads l
           JOIN com_clientes c ON c.id = l.id_cliente
          WHERE l.id_asesor = $1
            AND l.estado = 1
            AND RIGHT(regexp_replace(COALESCE(c.telefono,''), '\\D', '', 'g'), 9) = $2
       ORDER BY l.id DESC
          LIMIT 1`,
            [idAsesor, ultimos9],
        );

        return leads[0]
            ? { idLead: leads[0].id, idCliente: leads[0].id_cliente }
            : null;
    }

    private async procesarEntrante(phoneNumberId: string, msg: any, nombrePerfil?: string) {
        // 1) ¿A qué asesor pertenece el número que recibió el mensaje?
        const numeros = await this.dataSource.query(
            `SELECT id, id_trabajador FROM trabajador_numero_salida WHERE phone_number_id = $1`,
            [phoneNumberId],
        );
        const numero = numeros[0];
        if (!numero) {
            // Número que no es de un asesor (bot, campañas, etc.): lo atienden otros servicios
            this.logger.debug(`Entrante: phone_number_id ${phoneNumberId} no está asociado a ningún asesor`);
            return;
        }

        // 2) Solo buscar el lead existente, NUNCA crear cliente ni lead
        const encontrado = await this.buscarLeadExistente(numero.id_trabajador, msg.from);
        if (!encontrado) {
            this.logger.debug(`Entrante de ${msg.from}: no hay lead activo con el asesor, se ignora`);
            return;
        }
        const { idLead, idCliente } = encontrado;

        // 3) Guardar el mensaje (si trae archivo, se descarga de Meta y se guarda en Supabase)
        const { tipo, contenido } = this.extraerContenido(msg);
        let texto = contenido;
        let media: MediaGuardada | undefined;

        if (['image', 'video', 'document', 'audio', 'sticker'].includes(tipo)) {
            const info = msg[tipo];
            texto = info?.caption ?? '';
            try {
                const { buffer, mime } = await this.descargarMediaEntrante(info.id);
                const nombre = info?.filename || `${tipo}${EXT_POR_MIME[mime] ?? ''}`;
                const ruta = await this.guardarArchivo(
                    buffer,
                    nombre,
                    numero.id_trabajador,
                    idLead,
                    mime,
                );

                media = { ruta, mime, nombre };
            } catch (e: any) {
                this.logger.error(`No se pudo descargar el archivo entrante: ${e.message}`);
                texto = texto || `[${tipo}]`;
            }
        }

        const guardado = await this.guardarMensaje({
            idCliente,
            idLead,
            idNumeroSalida: numero.id,
            direccion: 'ENTRANTE',
            tipo,
            contenido: texto,
            waMessageId: msg.id,
            estado: 'RECIBIDO',
            media,
        });

        // Si es un duplicado (ON CONFLICT DO NOTHING) no devuelve fila: no se notifica
        if (guardado) {
            await this.notificarRespuesta(numero.id_trabajador, idLead, idCliente);
        }
    }



    async contarNoLeidos(idLead: number, idTrabajador: number): Promise<number> {
        const r = await this.dataSource.query(
            `SELECT COUNT(*)::int AS no_leidos
           FROM com_lead_mensajes m
           JOIN trabajador_numero_salida n
             ON n.id = m.id_numero_salida
            AND n.id_trabajador = $2 AND n.activo = true
      LEFT JOIN com_lead_chat_lectura r
             ON r.id_lead = $1 AND r.id_trabajador = $2
          WHERE m.id_cliente = (SELECT id_cliente FROM com_leads WHERE id = $1)
            AND m.direccion = 'ENTRANTE'
            AND m.fecha_creacion > COALESCE(r.ultimo_leido, '-infinity'::timestamp)`,
            [idLead, idTrabajador],
        );
        return r[0]?.no_leidos ?? 0;
    }

    async marcarLeido(idLead: number, idTrabajador: number) {
        const { soloLectura } = await this.resolverChat(idLead, idTrabajador);
        if (soloLectura) return;
        await this.dataSource.query(
            `INSERT INTO com_lead_chat_lectura (id_lead, id_trabajador, ultimo_leido)
         VALUES ($1, $2, timezone('America/Lima', now()))
         ON CONFLICT (id_lead, id_trabajador)
         DO UPDATE SET ultimo_leido = EXCLUDED.ultimo_leido`,
            [idLead, idTrabajador],
        );
    }

    /** Evita una notificación por cada mensaje si el cliente escribe varios seguidos */
    private ultimaNotif = new Map<number, number>();
    private readonly NOTIF_COOLDOWN_MS = 2 * 60_000;

    private async notificarRespuesta(
        idAsesor: number | string,
        idLead: number | string,
        idCliente: number | string,

    ) {
        try {
            const lead = Number(idLead);
            const ultima = this.ultimaNotif.get(lead) ?? 0;
            if (Date.now() - ultima < this.NOTIF_COOLDOWN_MS) return;
            this.ultimaNotif.set(lead, Date.now());

            const rows = await this.dataSource.query(
                `SELECT nombres FROM com_clientes WHERE id = $1`,
                [idCliente],
            );
            const nombre = rows[0]?.nombres?.trim() || 'Un cliente';

            await this.notificaciones.crearYEmitir({
                id_asesor: Number(idAsesor),
                id_lead: lead,
                tipo: 'WHATSAPP_RESPUESTA',
                titulo: `${nombre} respondió`,
                mensaje: 'Pulsa para ir al lead del cliente',
            }); // quita el "as any" cuando coincida con ICrearNotificacion
        } catch (e: any) {
            // Una notificación fallida nunca debe romper el webhook
            this.logger.error(`No se pudo notificar la respuesta: ${e.message}`);
        }
    }




    private async buscarOCrearLead(
        idAsesor: number | string,
        telefonoWa: string,
        nombrePerfil?: string,
    ): Promise<{ idLead: string; idCliente: string }> {
        const ultimos9 = this.normalizarTelefono(telefonoWa).slice(-9);

        // Lead activo existente de ese cliente con ese asesor
        const leads = await this.dataSource.query(
            `SELECT l.id, l.id_cliente
               FROM com_leads l
               JOIN com_clientes c ON c.id = l.id_cliente
              WHERE l.id_asesor = $1
                AND l.estado = 1
                AND RIGHT(regexp_replace(COALESCE(c.telefono,''), '\\D', '', 'g'), 9) = $2
           ORDER BY l.id DESC
              LIMIT 1`,
            [idAsesor, ultimos9],
        );
        if (leads[0]) return { idLead: leads[0].id, idCliente: leads[0].id_cliente };

        // Cliente existente (sin lead con este asesor) o nuevo
        const clientes = await this.dataSource.query(
            `SELECT id FROM com_clientes
              WHERE RIGHT(regexp_replace(COALESCE(telefono,''), '\\D', '', 'g'), 9) = $1
              ORDER BY id DESC LIMIT 1`,
            [ultimos9],
        );
        let idCliente = clientes[0]?.id;
        if (!idCliente) {
            const nuevo = await this.dataSource.query(
                `INSERT INTO com_clientes (nombres, telefono) VALUES ($1, $2) RETURNING id`,
                [nombrePerfil ?? null, this.normalizarTelefono(telefonoWa)],
            );
            idCliente = nuevo[0].id;
        }

        const nuevoLead = await this.dataSource.query(
            `INSERT INTO com_leads (id_cliente, id_asesor) VALUES ($1, $2) RETURNING id`,
            [idCliente, idAsesor],
        );
        return { idLead: nuevoLead[0].id, idCliente };
    }

    /**
     * Mensaje que el asesor envió desde la app del celular (Coexistence).
     * Solo se guarda si ya existe un lead de ese cliente con ese asesor:
     * no se crean leads por cada chat personal del celular.
     */
    private async procesarEcho(phoneNumberId: string, echo: any) {
        const numeros = await this.dataSource.query(
            `SELECT id, id_trabajador FROM trabajador_numero_salida WHERE phone_number_id = $1`,
            [phoneNumberId],
        );
        const numero = numeros[0];
        if (!numero) {
            this.logger.warn(`Echo: phone_number_id ${phoneNumberId} no está asociado a ningún asesor`);
            return;
        }

        const ultimos9 = this.normalizarTelefono(echo.to).slice(-9);
        const leads = await this.dataSource.query(
            `SELECT l.id, l.id_cliente
               FROM com_leads l
               JOIN com_clientes c ON c.id = l.id_cliente
              WHERE l.id_asesor = $1
                AND l.estado = 1
                AND RIGHT(regexp_replace(COALESCE(c.telefono,''), '\\D', '', 'g'), 9) = $2
           ORDER BY l.id DESC
              LIMIT 1`,
            [numero.id_trabajador, ultimos9],
        );
        if (!leads[0]) {
            this.logger.debug(`Echo hacia ${echo.to}: no hay lead de ese cliente con el asesor, se ignora`);
            return;
        }

        const { tipo, contenido } = this.extraerContenido(echo);
        await this.guardarMensaje({
            idCliente: leads[0].id_cliente,
            idLead: leads[0].id,
            idNumeroSalida: numero.id,
            direccion: 'SALIENTE',
            tipo,
            contenido,
            waMessageId: echo.id,
            estado: 'ENVIADO',
        });
    }

    /** Actualiza ✓ enviado / ✓✓ entregado / ✓✓ azul leído / fallido */
    private async procesarEstado(st: any) {
        const mapa: Record<string, string> = {
            sent: 'ENVIADO',
            delivered: 'ENTREGADO',
            read: 'LEIDO',
            failed: 'FALLIDO',
        };
        const estado = mapa[st.status];
        if (!estado) return;

        const error = st.errors?.[0]
            ? `${st.errors[0].code}: ${st.errors[0].title ?? st.errors[0].message ?? ''}`
            : null;

        // No retrocede el estado (ej. 'delivered' llegando después de 'read')
        await this.dataSource.query(
            `UPDATE com_lead_mensajes
                SET estado = $1::text,
                    error = $2,
                    fecha_estado = timezone('America/Lima', now())
              WHERE wa_message_id = $3
                AND direccion = 'SALIENTE'
                AND COALESCE(array_position(ARRAY['ENVIADO','ENTREGADO','LEIDO']::text[], estado::text), 0)
                 <= COALESCE(array_position(ARRAY['ENVIADO','ENTREGADO','LEIDO']::text[], $1::text), 99)`,
            [estado, error, st.id],
        );
    }
}
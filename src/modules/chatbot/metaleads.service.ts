import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { createHmac, timingSafeEqual } from 'crypto';
import { DataSource } from 'typeorm';
import { BotService, DatosLead } from './bot.service';
import { BotWaService } from './botwaservice'; // ajusta la ruta si tu archivo se llama distinto
import { mapearCampos } from './formulario.util';

interface EventoLead {
    leadgen_id: string;
    form_id: string;
    page_id: string;
    ad_id: string | null;
}

/**
 * Formularios de anuncios de Meta (Lead Ads) -> ARIA
 *   Meta (webhook leadgen) -> pide los datos del lead a la Graph API -> deja la sesión de ARIA con
 *   lo que el cliente ya llenó -> envía la plantilla de WhatsApp -> el cliente responde -> ARIA continúa
 *   solo con lo que falta.
 *
 * Video: si defines WA_TEMPLATE_FORMULARIO_VIDEO (plantilla aprobada con encabezado de video) y el proyecto
 * del formulario tiene video, el video viaja DENTRO de la plantilla. Si no, el bot lo envía cuando el cliente responde.
 *
 * Variables de entorno relevantes:
 *   FORM_MAX_EDAD_MINUTOS  (def. 30)  leads con más antigüedad que esto NO reciben plantilla (estado EXPIRADO)
 *   FORM_ESPERA_WA_SEGUNDOS (def. 40) espera antes de decidir si se envía la plantilla
 */
@Injectable()
export class MetaLeadsService {
    private readonly logger = new Logger(MetaLeadsService.name);
    private avisoFirma = false;

    constructor(
        private readonly dataSource: DataSource,
        private readonly bot: BotService,
        private readonly botWa: BotWaService,
    ) { }

    private get graphUrl(): string {
        return `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || process.env.WA_API_VERSION || 'v21.0'}`;
    }

    // ───────────────────────── seguridad del webhook ─────────────────────────

    tokenValido(mode?: string, token?: string): boolean {
        const esperado = process.env.META_VERIFY_TOKEN;
        return mode === 'subscribe' && !!esperado && token === esperado;
    }

    /**
     * Verifica X-Hub-Signature-256 con el secreto de la app.
     * (Aunque alguien enviara un aviso falso, los datos del lead siempre se vuelven a pedir a Meta.)
     */
    firmaValida(raw?: Buffer, firma?: string): boolean {
        const secreto = process.env.META_APP_SECRET;
        if (!secreto || !raw) {
            if (!this.avisoFirma) {
                this.logger.warn('No se verifica la firma de Meta: falta META_APP_SECRET o rawBody (usa NestFactory.create(AppModule, { rawBody: true }))');
                this.avisoFirma = true;
            }
            return true;
        }
        if (!firma) return false;
        const esperado = 'sha256=' + createHmac('sha256', secreto).update(raw).digest('hex');
        const a = Buffer.from(firma);
        const b = Buffer.from(esperado);
        return a.length === b.length && timingSafeEqual(a, b);
    }

    // ───────────────────────── entrada ─────────────────────────

    async procesarWebhook(body: any) {
        if (body?.object !== 'page') return;

        for (const entry of body?.entry ?? []) {
            for (const change of entry?.changes ?? []) {
                if (change?.field !== 'leadgen' || !change?.value?.leadgen_id) continue;
                const v = change.value;
                // Sin await: cada lead espera unos segundos a ver si el cliente escribe por WhatsApp
                void this.procesarLead({
                    leadgen_id: String(v.leadgen_id),
                    form_id: String(v.form_id ?? ''),
                    page_id: String(v.page_id ?? entry?.id ?? ''),
                    ad_id: v.ad_id ? String(v.ad_id) : null,
                }).catch((e) => this.logger.error(`Lead ${v.leadgen_id}: ${e?.message}`, e?.stack));
            }
        }
    }


  private async procesarLead(ev: EventoLead) {
    // Solo los formularios que pertenecen a ESTE bot (bot_formulario_proyecto.bot_phone_id)
    if (!(await this.formularioEsDeEsteBot(ev.form_id))) {
        this.logger.log(`Lead ${ev.leadgen_id} (form ${ev.form_id}): no es de este bot, se ignora`);
        return;
    }

    const permitidas = (process.env.META_PAGE_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (permitidas.length && !permitidas.includes(ev.page_id)) {
        this.logger.log(`Lead ${ev.leadgen_id} de la página ${ev.page_id}: fuera de META_PAGE_IDS, se ignora`);
        return;
    }

    const ins = await this.dataSource.query(
        `INSERT INTO meta_leads (leadgen_id, form_id, page_id, ad_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (leadgen_id) DO NOTHING
         RETURNING id`,
        [ev.leadgen_id, ev.form_id, ev.page_id, ev.ad_id],
    );
    if (!ins.length) {
        this.logger.log(`Lead ${ev.leadgen_id} ya procesado: se ignora`);
        return;
    }
    const id = ins[0].id;

    try {
        const lead = await this.obtenerLead(ev.leadgen_id);
        const campos = mapearCampos(lead?.field_data ?? []);

        // Log para ver exactamente qué preguntas trae el formulario y si el nombre se detectó
        this.logger.log(
            `Form ${ev.form_id} campos=[${(lead?.field_data ?? []).map((x: any) => x.name).join(', ')}] -> nombre=${campos.nombres ?? campos.nombreCompleto ?? 'NO'} tel=${campos.telefono ? 'sí' : 'NO'}`,
        );

        const idProyecto = await this.proyectoDelFormulario(ev.form_id);
        const extra = {
            created_time: lead?.created_time,
            ad_name: lead?.ad_name,
            campaign_name: lead?.campaign_name,
            platform: lead?.platform,
            email: campos.email,
        };

        // 0) Aviso tardío: Meta reintenta los webhooks por horas si el servidor no respondió a tiempo.
        //    La plantilla solo sirve para leads recientes; uno viejo se deja registrado para trabajarlo a mano.
        const maxEdadMin = Number(process.env.FORM_MAX_EDAD_MINUTOS ?? 30);
        const edadMin = this.edadEnMinutos(lead?.created_time);
        if (maxEdadMin > 0 && edadMin > maxEdadMin) {
            await this.marcar(
                id,
                'EXPIRADO',
                `Aviso recibido ${Math.round(edadMin)} min después del formulario: no se envió plantilla`,
                lead,
                extra,
                undefined,
                campos.nombres ?? campos.nombreCompleto,
            );
            this.logger.warn(
                `Lead ${ev.leadgen_id}: llegó ${Math.round(edadMin)} min tarde, se ignora (sin plantilla ni tocar sesión)`,
            );
            return;
        }

        // 1) Se deja la sesión lista con lo que llenó el cliente. Si ya había escrito por WhatsApp
        //    (el formulario llegó como mensaje), solo se le suman los datos y el proyecto del formulario.
        const pre = await this.bot.precargarLeadFormulario({
            ...campos,
            telefono: campos.telefono ?? '',
            idProyecto,
            origen: 'formulario',
            conservarSiActiva: true,
        });
        if (!pre) {
            await this.marcar(id, 'SIN_TELEFONO', 'El formulario no trae un teléfono válido', lead, extra);
            return;
        }
        if (!idProyecto) {
            this.logger.warn(`Formulario ${ev.form_id} sin proyecto en bot_formulario_proyecto: ARIA preguntará el proyecto`);
        }

        await this.marcar(id, 'SESION_LISTA', null, lead, extra, pre.telefono, pre.datos.nombres ?? campos.nombreCompleto);

        // 2) Si ya había una conversación activa, el cliente YA escribió: nunca se envía plantilla.
        if (pre.reutilizada) {
            await this.marcar(id, 'ATENDIDO_WSP', null);
            this.logger.log(`Lead ${ev.leadgen_id} (${pre.telefono}): ya tenía conversación activa, no se envía plantilla`);
            return;
        }

        // 3) Espera corta: Meta puede mandar el mensaje del formulario por WhatsApp antes o después de este aviso.
        const espera = Number(process.env.FORM_ESPERA_WA_SEGUNDOS ?? 40);
        if (espera > 0) await new Promise((r) => setTimeout(r, espera * 1000));

        if (await this.yaEscribioPorWhatsapp(id, pre.idSesion, pre.telefono, edadMin)) {
            await this.marcar(id, 'ATENDIDO_WSP', null);
            this.logger.log(`Lead ${ev.leadgen_id} (${pre.telefono}): el cliente ya escribió por WhatsApp, no se envía plantilla`);
            return;
        }

        // 4) No escribió: se le envía la plantilla de bienvenida (con el video del proyecto si la plantilla lo tiene)
        const plantillaVideo = process.env.WA_TEMPLATE_FORMULARIO_VIDEO;
        const videoUrl = idProyecto && plantillaVideo ? await this.bot.videoProyecto(idProyecto) : null;

        // Última verificación justo antes de enviar (resolver el video toma tiempo)
        if (await this.yaEscribioPorWhatsapp(id, pre.idSesion, pre.telefono, edadMin)) {
            await this.marcar(id, 'ATENDIDO_WSP', null);
            this.logger.log(`Lead ${ev.leadgen_id} (${pre.telefono}): el cliente escribió justo antes de enviar, no se envía plantilla`);
            return;
        }

        const plantilla = videoUrl ? plantillaVideo! : (process.env.WA_TEMPLATE_FORMULARIO || 'bienvenida_formulario_v3');
        await this.botWa.enviarPlantilla(
            pre.telefono,
            plantilla,
            process.env.WA_TEMPLATE_IDIOMA || 'es',
            [pre.primerNombre || 'estimado cliente', pre.proyecto ?? 'nuestros proyectos'],
            videoUrl ?? undefined,
        );
        if (videoUrl && pre.proyecto) await this.bot.marcarProyectoEnviado(pre.idSesion, pre.proyecto);

        await this.marcar(id, 'PLANTILLA_ENVIADA', null);
        this.logger.log(`Lead ${ev.leadgen_id} (${pre.telefono}) -> plantilla ${plantilla} enviada${videoUrl ? ' con video' : ''}`);
    } catch (e: any) {
        const msg = e?.response?.data?.error?.message ?? e?.message ?? 'error desconocido';
        this.logger.error(`Lead ${ev.leadgen_id}: ${msg}`);
        await this.marcar(id, 'ERROR', String(msg).slice(0, 500));
    }
}



    /** Minutos desde que el cliente llenó el formulario (0 si Meta no manda la fecha) */
    private edadEnMinutos(createdTime?: string): number {
        if (!createdTime) return 0;
        // Graph devuelve "+0000" sin dos puntos: se normaliza para que Date lo entienda siempre
        const t = new Date(String(createdTime).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).getTime();
        return Number.isFinite(t) ? Math.max(0, (Date.now() - t) / 60000) : 0;
    }

    /**
     * ¿El cliente ya escribió por WhatsApp DESPUÉS de llenar el formulario?
     * Busca la sesión por teléfono (todas sus formas) y también por BSUID: cuando el cliente usa username,
     * su sesión se guarda con el BSUID y el teléfono queda en datos->>'celular'.
     */
    private async yaEscribioPorWhatsapp(
        idMetaLead: number | string,
        idSesion: string,
        telefono: string,
        edadMin: number,
    ): Promise<boolean> {
        const marca = await this.dataSource.query(`SELECT estado FROM meta_leads WHERE id = $1`, [idMetaLead]);
        if (marca[0]?.estado === 'ATENDIDO_WSP') return true;

        const d = String(telefono ?? '').replace(/\D/g, '');
        const claves = new Set<string>([idSesion]);
        if (d) {
            claves.add(d);
            claves.add(d.slice(-9));
            claves.add(`51${d.slice(-9)}`);
        }
        // Desde que se llenó el formulario (mínimo 10 min de margen)
        const minutos = Math.max(10, Math.ceil(edadMin) + 10);

        const rows = await this.dataSource.query(
            `SELECT 1
               FROM bot_sesion s
              WHERE (s.telefono = ANY($1::text[]) OR s.datos->>'celular' = ANY($1::text[]))
                AND COALESCE(jsonb_array_length(s.historial::jsonb), 0) > 0
                AND COALESCE(s.fecha_actualizacion, s.fecha_creacion)
                    >= timezone('America/Lima', now()) - make_interval(mins => $2::int)
              LIMIT 1`,
            [[...claves], minutos],
        );
        return rows.length > 0;
    }

    /** Datos del lead desde la Graph API (con el token de la página) */
    private async obtenerLead(leadgenId: string): Promise<any> {
        const token = process.env.META_PAGE_ACCESS_TOKEN;
        if (!token) throw new Error('Falta META_PAGE_ACCESS_TOKEN en el .env');

        const res = await axios.get(`${this.graphUrl}/${leadgenId}`, {
            params: {
                access_token: token,
                fields: 'id,created_time,field_data,ad_id,ad_name,campaign_name,form_id,platform',
            },
            timeout: 15000,
        });
        return res.data;
    }




    private async formularioEsDeEsteBot(formId: string): Promise<boolean> {
        const rows = await this.dataSource.query(
            `SELECT bot_phone_id FROM bot_formulario_proyecto WHERE form_id = $1`,
            [formId],
        );
        if (!rows.length) {
            this.logger.warn(`Formulario ${formId} no está en bot_formulario_proyecto: se ignora (regístralo si es de este bot)`);
            return false;
        }
        const dueno = String(rows[0].bot_phone_id ?? '').trim();
        if (!dueno) return true;
        return dueno === (process.env.WA_BOT_PHONE_NUMBER_ID ?? '').trim();
    }

    private async proyectoDelFormulario(formId: string): Promise<number | null> {
        const rows = await this.dataSource.query(
            `SELECT id_proyecto FROM bot_formulario_proyecto WHERE form_id = $1`,
            [formId],
        );
        return rows[0]?.id_proyecto ? Number(rows[0].id_proyecto) : null;
    }

    // ───────────────────────── registro ─────────────────────────

    private async marcar(
        id: number | string,
        estado: string,
        error: string | null,
        lead?: any,
        extra?: Record<string, unknown>,
        telefono?: string,
        nombre?: string,
    ) {
        await this.dataSource.query(
            `UPDATE meta_leads
                SET estado = $2,
                    error = $3,
                    telefono = COALESCE($4, telefono),
                    nombre = COALESCE($5, nombre),
                    field_data = COALESCE($6::jsonb, field_data),
                    extra = COALESCE($7::jsonb, extra)
              WHERE id = $1`,
            [
                id,
                estado,
                error,
                telefono ?? null,
                nombre ?? null,
                lead?.field_data ? JSON.stringify(lead.field_data) : null,
                extra ? JSON.stringify(extra) : null,
            ],
        );
    }
}
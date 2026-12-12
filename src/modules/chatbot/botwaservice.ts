import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { DataSource } from 'typeorm';
import { BotService, esOrigenFormulario } from './bot.service';
import { esMensajeFormulario, parsearTextoFormulario } from './formulario.util';
import type { Salida, RespuestaBot, LeadPayload } from './bot.service';

/** Acciones de fn_crear_lead_v8 en las que NO se creó lead: el caso va a bot_reservaciones */
const ACCIONES_SIN_LEAD = ['SIN_ASESOR_ACTIVO', 'PENDIENTE_ASESOR_NO_ACTIVO', 'ASESOR_INVALIDO'];

/** Eventos de WhatsApp que NO son un mensaje del cliente: no se contestan (ni con "solo leo texto") */
const TIPOS_SIN_RESPUESTA = ['reaction', 'request_welcome', 'system', 'ephemeral', 'sticker'];

/** Aviso automático que Meta manda al abrir el chat desde un formulario/anuncio */
const AVISO_AUTOMATICO = /complet[eé]\s+el\s+formulario/i;

interface ResultadoLeadCRM {
    id_lead: string | null;
    id_cliente: string | null;
    id_asesor: number | null;
    accion: string;
    debe_notificar: boolean;
    id_lead_anterior: string | null;
    id_asesor_anterior: number | null;
    id_usuario_notificacion: number | null;
    mensaje: string;
}

/** Resultado de derivar: líneas de log + ids a los que se ancla el resumen */
interface Derivacion {
    lineas: string[];
    leadIds: string[];
    reservaIds: number[];
}

/**
 * Conecta el número de WhatsApp del BOT (el de R&R) con BotService (la IA "ARIA").
 *   cliente -> webhook -> BotService -> respuestas por WhatsApp
 *   al completar -> en horario: fn_crear_lead_v8 (un lead; los demás proyectos se agregan a él); fuera de horario: tabla bot_reservaciones
 *   al derivar -> resumen de la conversación con IA, guardado SOLO en bot_lead_resumen (no se muestra en ningún lado)
 */
@Injectable()
export class BotWaService {
    private readonly logger = new Logger(BotWaService.name);

    /** wamid ya procesados (Meta reintenta webhooks si tardas en responder) */
    private readonly vistos = new Map<string, number>();
    /** Cola por teléfono: si el cliente manda 2 mensajes seguidos, se procesan en orden */
    private readonly colas = new Map<string, Promise<void>>();
    /** Mensajes que llegan seguidos del mismo cliente: se juntan y se responden una sola vez */
    private readonly pendientes = new Map<string, { msgs: any[]; timer: NodeJS.Timeout }>();
    /** Estados de entrega recibidos (wamid -> delivered/read/failed), por si llegan antes de esperarlos */
    private readonly estados = new Map<string, string>();
    /** Envíos que esperan su confirmación de entrega (wamid -> resolver) */
    private readonly esperas = new Map<string, (estado: string) => void>();

    constructor(
        private readonly bot: BotService,
        private readonly dataSource: DataSource,
    ) { }

    private get botPhoneId(): string | undefined {
        return process.env.WA_BOT_PHONE_NUMBER_ID;
    }

    private get graphUrl(): string {
        return `https://graph.facebook.com/${process.env.WA_API_VERSION || 'v21.0'}`;
    }
    private get headers() {
        const token = process.env.WA_BOT_TOKEN || process.env.WA_TOKEN;
        return { Authorization: `Bearer ${token}` };
    }

    /** Espera (ms) para juntar mensajes seguidos del mismo cliente (BOT_ESPERA_MENSAJES_MS, def. 3500) */
    private get esperaMs(): number {
        const v = Number(process.env.BOT_ESPERA_MENSAJES_MS ?? 3500);
        return Number.isFinite(v) && v >= 0 ? v : 3500;
    }

    /**
     * Asesor fijo para los leads del bot (BOT_ID_ASESOR en el .env).
     * Si no está definido o está vacío => null => la función aplica rotación automática.
     */
    private get idAsesorBot(): number | null {
        const raw = (process.env.BOT_ID_ASESOR ?? '').trim();
        if (!raw) return null;
        const v = Number(raw);
        return Number.isInteger(v) && v > 0 ? v : null;
    }

    // ───────────────────────── entrada ─────────────────────────

    /** Procesa SOLO los eventos del número del bot; el resto lo maneja WhatsappService */
    async procesarWebhook(body: any) {
        if (!this.botPhoneId) return;

        for (const entry of body?.entry ?? []) {
            for (const change of entry?.changes ?? []) {
                const value = change?.value;
                if (change?.field !== 'messages') continue; // ignora echoes y otros campos
                if (value?.metadata?.phone_number_id !== this.botPhoneId) continue;

                for (const msg of value.messages ?? []) {
                    // Con username de WhatsApp, Meta puede no mandar el teléfono: se usa el BSUID
                    const id = this.idRemitente(msg, value);
                    if (!id) {
                        this.logger.warn(`Mensaje sin identificador de remitente: ${JSON.stringify(msg).slice(0, 300)}`);
                        continue;
                    }
                    if (!this.esTelefono(id)) {
                        this.logger.log(`Cliente sin teléfono visible (BSUID ${id}); from=${msg?.from ?? '-'} wa_id=${value?.contacts?.[0]?.wa_id ?? '-'}`);
                    }
                    this.acumular(id, msg);
                }

                // Estados del bot (enviado/entregado/leído/fallido): se usan para esperar a que el video llegue
                for (const st of value.statuses ?? []) {
                    if (st?.id && st?.status) this.registrarEstado(String(st.id), String(st.status));
                }
            }
        }
    }

    /** Junta los mensajes seguidos de un cliente: espera unos segundos sin mensajes nuevos y los procesa como uno solo */
    private acumular(id: string, msg: any) {
        const entry = this.pendientes.get(id) ?? { msgs: [], timer: undefined as unknown as NodeJS.Timeout };
        entry.msgs.push(msg);
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
            this.pendientes.delete(id);
            this.encolar(id, () => this.procesarLote(entry.msgs, id));
        }, this.esperaMs);
        this.pendientes.set(id, entry);
    }

    private encolar(clave: string, tarea: () => Promise<void>) {
        const previa = this.colas.get(clave) ?? Promise.resolve();
        const siguiente = previa
            .then(tarea)
            .catch((e) => this.logger.error(`Bot (${clave}): ${e?.message}`, e?.stack));
        this.colas.set(clave, siguiente);
        void siguiente.finally(() => {
            if (this.colas.get(clave) === siguiente) this.colas.delete(clave);
        });
    }

    /**
     * Identificador del cliente: SIEMPRE el teléfono si llega en cualquier campo (from o contacts.wa_id);
     * solo si no hay teléfono visible se usa el BSUID (cliente con username).
     */
    private idRemitente(msg: any, value: any): string {
        const contacto = value?.contacts?.[0];
        const telefono = [msg?.from, contacto?.wa_id]
            .map((x) => String(x ?? '').trim().replace(/^\+/, ''))
            .find((x) => this.esTelefono(x));
        if (telefono) return telefono;

        return String(
            msg?.from_user_id ?? msg?.user_id ?? contacto?.user_id ?? msg?.from ?? contacto?.wa_id ?? '',
        ).trim();
    }

    private registrarEstado(wamid: string, estado: string) {
        if (!['delivered', 'read', 'failed'].includes(estado)) return;
        const espera = this.esperas.get(wamid);
        if (espera) {
            this.esperas.delete(wamid);
            espera(estado);
            return;
        }
        this.estados.set(wamid, estado);
        if (this.estados.size > 1000) {
            const primero = this.estados.keys().next().value;
            if (primero !== undefined) this.estados.delete(primero);
        }
    }

    /** Espera a que Meta confirme la entrega del mensaje (o 'timeout' si tarda demasiado) */
    private esperarEntrega(wamid: string, timeoutMs = 30000): Promise<string> {
        const ya = this.estados.get(wamid);
        if (ya) {
            this.estados.delete(wamid);
            return Promise.resolve(ya);
        }
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.esperas.delete(wamid);
                resolve('timeout');
            }, timeoutMs);
            this.esperas.set(wamid, (estado) => {
                clearTimeout(timer);
                resolve(estado);
            });
        });
    }

    private esTelefono(id: string): boolean {
        return /^\d{9,15}$/.test(id);
    }

    private yaProcesado(id: string): boolean {
        const ahora = Date.now();
        for (const [k, t] of this.vistos) if (ahora - t > 3_600_000) this.vistos.delete(k);
        if (this.vistos.has(id)) return true;
        this.vistos.set(id, ahora);
        return false;
    }

    // ───────────────────────── flujo ─────────────────────────

    /** Procesa uno o varios mensajes seguidos del mismo cliente como una sola consulta */
    private async procesarLote(msgs: any[], to: string) {
        const phoneId = this.botPhoneId!;
        const textos: string[] = [];
        let referral: any;
        let msgSinTexto: any;

        for (const msg of msgs) {
            if (!msg?.id || this.yaProcesado(msg.id)) continue;

            // Reacciones, eventos del sistema, bienvenida del anuncio...: no son un mensaje para contestar
            if (TIPOS_SIN_RESPUESTA.includes(msg.type)) {
                this.logger.log(`Mensaje tipo "${msg.type}" de ${to}: no requiere respuesta`);
                continue;
            }

            this.marcarLeido(phoneId, msg.id); // sin await: no bloquea

            if (msg.referral && !referral) referral = msg.referral;

            const t = this.extraerTexto(msg).trim();
            if (t) {
                if (!textos.includes(t)) textos.push(t);
            } else {
                // Se deja el tipo en el log para saber qué mandó el cliente (audio, imagen, ubicación...)
                msgSinTexto = msg;
                this.logger.warn(`Mensaje tipo "${msg.type}" sin texto de ${to}: ${JSON.stringify(msg).slice(0, 300)}`);
            }
        }

        if (!textos.length) {
            if (msgSinTexto) {
                await this.enviar(phoneId, to, {
                    tipo: 'texto',
                    texto: 'Por ahora solo puedo leer mensajes de texto. ¿Podría escribirlo, por favor?',
                });
            }
            return;
        }

        // Si el cliente llegó desde un anuncio, Meta manda `referral` con el anuncio
        const proyectoReferido = await this.proyectoDelAnuncio(referral);

        // Formulario de Meta enviado como mensaje: "Completé el formulario... DNI: ... Full name: ..."
        const formTexto = textos.find((t) => esMensajeFormulario(t));
        let texto: string;
        if (formTexto) {
            const resto = textos.filter((t) => t !== formTexto && !AVISO_AUTOMATICO.test(t));
            const preparado = await this.prepararFormularioWa(to, formTexto, proyectoReferido);
            if (preparado === null) return; // cliente ya atendido: no se responde ni se reinicia nada
            texto = resto.length ? resto.join('\n') : preparado;
        } else {
            texto = textos.join('\n'); // varios mensajes seguidos = una sola consulta
        }

        const r: RespuestaBot = await this.bot.procesarMensaje(to, texto, proyectoReferido);

        for (const m of r.mensajes as Salida[]) {
            const wamid = await this.enviar(phoneId, to, m);

            // El video tarda más en llegar que un texto: se espera su entrega para que
            // el mensaje siguiente no le gane y se respete el orden
            if (m.tipo === 'video' && wamid) {
                const estado = await this.esperarEntrega(wamid);
                if (estado === 'timeout') {
                    this.logger.warn(`El video a ${to} no confirmó entrega en 30 s; se continúa con el siguiente mensaje`);
                } else if (estado === 'failed' && m.caption) {
                    await this.enviar(phoneId, to, { tipo: 'texto', texto: m.caption });
                }
            }
        }

        if (r.accion === 'derivar' || r.accion === 'derivar_incompleto') {
            // El cliente ya recibió todo: aquí sí se puede esperar. La ficha se genera ANTES de derivar
            // para que quede también en la reservación (fuera de horario) y no se pierda.
            const resumen = await this.generarResumen(r);
            const d = await this.derivar(to, r, resumen);
            await this.guardarResumenBot(to, r, d, resumen);
        }
    }

    /**
     * El formulario llegó como texto: se leen sus datos, se deja la sesión lista y se devuelve el texto
     * con el que el bot debe continuar (así NO vuelve a preguntar nombre, DNI ni teléfono).
     * Devuelve null si el cliente ya fue atendido hace poco: el aviso tardío/duplicado se ignora
     * y NO se toca su sesión.
     */
    private async prepararFormularioWa(to: string, texto: string, proyectoReferido?: string): Promise<string | null> {
        try {
            // Si ya fue atendido hace poco, el aviso tardío/duplicado de Meta se ignora (NO se borra su sesión)
            if (await this.bot.clienteAtendidoReciente(to)) {
                this.logger.log(`Formulario repetido de ${to}: ya fue atendido, se ignora`);
                return null;
            }

            const campos = parsearTextoFormulario(texto);

            let idProyecto: number | null = null;
            if (proyectoReferido) {
                const rows = await this.dataSource.query(
                    `SELECT id FROM gen_proyecto WHERE estado = 1 AND trim(nombre) = $1 LIMIT 1`,
                    [proyectoReferido],
                );
                idProyecto = rows[0]?.id ? Number(rows[0].id) : null;
            }

            // Sin proyecto del anuncio: se busca el del formulario que este mismo cliente acaba de enviar (leadgen)
            const telefonos = this.telefonosPosibles(to, campos.telefono);
            if (!idProyecto) idProyecto = await this.proyectoPorFormularioReciente(telefonos);

            const pre = await this.bot.precargarLeadFormulario({
                ...campos,
                // El teléfono de contacto es el de WhatsApp; el del formulario solo si no se ve el número
                telefono: this.esTelefono(to) ? to : (campos.telefono ?? ''),
                idSesion: to,
                idProyecto,
                origen: 'formulario_wa',
                conservarSiActiva: true,
            });

            this.logger.log(
                `Formulario por WhatsApp (${to}): nombre=${campos.nombres ?? campos.nombreCompleto ?? 'NO'} dni=${campos.dni ? 'sí' : 'NO'} tel=${campos.telefono ? 'sí' : 'NO'} proyecto=${pre?.proyecto ?? proyectoReferido ?? 'NO'}`,
            );
            // Avisa al aviso leadgen (si llega) de que el cliente ya escribió: no se enviará la plantilla
            if (pre) await this.marcarFormularioAtendido(telefonos);
            return pre ? 'Hola, quiero más información' : texto;
        } catch (e: any) {
            this.logger.error(`No se pudo leer el formulario de ${to}: ${e?.message}`, e?.stack);
            return texto;
        }
    }

    /** Formas en que puede estar guardado el teléfono del cliente (WhatsApp y formulario) */
    private telefonosPosibles(...ids: (string | undefined)[]): string[] {
        const out = new Set<string>();
        for (const x of ids) {
            const d = String(x ?? '').replace(/\D/g, '');
            if (!d) continue;
            out.add(d);
            if (/^9\d{8}$/.test(d)) out.add(`51${d}`);
        }
        return [...out];
    }

    /** Proyecto del último formulario (leadgen) de este cliente, vía bot_formulario_proyecto */
    private async proyectoPorFormularioReciente(telefonos: string[]): Promise<number | null> {
        if (!telefonos.length) return null;
        try {
            const rows = await this.dataSource.query(
                `SELECT bfp.id_proyecto
                   FROM meta_leads m
                   JOIN bot_formulario_proyecto bfp ON bfp.form_id::text = m.form_id::text
                  WHERE m.telefono = ANY($1::text[])
                  ORDER BY m.id DESC LIMIT 1`,
                [telefonos],
            );
            return rows[0]?.id_proyecto ? Number(rows[0].id_proyecto) : null;
        } catch (e: any) {
            this.logger.warn(`No se pudo buscar el formulario reciente: ${e?.message}`);
            return null;
        }
    }

    /** El cliente ya escribió: el aviso leadgen que estaba esperando no debe enviar la plantilla */
    private async marcarFormularioAtendido(telefonos: string[]) {
        if (!telefonos.length) return;
        try {
            await this.dataSource.query(
                `UPDATE meta_leads SET estado = 'ATENDIDO_WSP'
                  WHERE telefono = ANY($1::text[]) AND estado = 'SESION_LISTA'`,
                [telefonos],
            );
        } catch (e: any) {
            this.logger.warn(`No se pudo marcar el formulario como atendido: ${e?.message}`);
        }
    }

    private extraerTexto(msg: any): string {
        switch (msg.type) {
            case 'text': return msg.text?.body ?? '';
            case 'button': return msg.button?.text ?? msg.button?.payload ?? '';
            case 'interactive':
                return msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? '';
            // Una foto, video o documento con texto: se atiende el texto
            case 'image':
            case 'video':
            case 'document':
                return msg[msg.type]?.caption ?? '';
            default: return '';
        }
    }

    /**
     * Proyecto del anuncio Click-to-WhatsApp.
     * 1) Por source_id (ID del anuncio) en bot_anuncio_proyecto.
     * 2) Respaldo: nombre del proyecto como palabra completa en el titular/texto del anuncio,
     *    solo si coincide EXACTAMENTE un proyecto (así "arquitectura que eleva" no confunde con "Eleva").
     */
    private async proyectoDelAnuncio(ref: any): Promise<string | undefined> {
        if (!ref) return undefined;
        try {
            if (ref.source_id) {
                const rows = await this.dataSource.query(
                    `SELECT p.nombre
                       FROM bot_anuncio_proyecto a
                       JOIN gen_proyecto p ON p.id = a.id_proyecto
                      WHERE a.source_id = $1`,
                    [String(ref.source_id)],
                );
                if (rows[0]?.nombre) return String(rows[0].nombre).trim();
            }

            const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            const texto = norm(`${ref.headline ?? ''} ${ref.body ?? ''}`);
            const todos = norm(process.env.BOT_PROYECTO_TODOS || 'Todos');
            const proyectos = await this.dataSource.query(`SELECT nombre FROM gen_proyecto WHERE estado = 1`);

            const coinciden = proyectos.filter((p: any) => {
                const n = norm(String(p.nombre).trim());
                if (!n || n === todos) return false;
                const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(texto);
            });

            if (coinciden.length !== 1) {
                this.logger.warn(`Anuncio sin proyecto claro: source_id=${ref.source_id ?? '-'} headline="${ref.headline ?? ''}" (agrégalo a bot_anuncio_proyecto)`);
                return undefined; // ARIA preguntará el proyecto
            }
            return String(coinciden[0].nombre).trim();
        } catch (e: any) {
            this.logger.warn(`proyectoDelAnuncio falló: ${e?.message}`);
            return undefined;
        }
    }

    // ───────────────────────── resumen (solo se guarda, no se muestra) ─────────────────────────

    /** Ficha con IA de la conversación (si la IA falla, BotService devuelve una ficha básica: nunca queda vacía) */
    private async generarResumen(r: RespuestaBot): Promise<string> {
        const resultado = r.accion === 'derivar' ? 'COMPLETO' : 'INCOMPLETO';
        try {
            return await this.bot.resumirConversacion(r.historial ?? [], r.datos, resultado);
        } catch (e: any) {
            this.logger.error(`No se pudo generar el resumen: ${e?.message}`);
            return '';
        }
    }

    /**
     * Guarda la ficha en bot_lead_resumen, anclada a cada lead creado y/o a su reservación
     * (fuera de horario, sin asesor, error del CRM...). Si no hubo ni lead ni reservación, se guarda sin ancla.
     * Cada guardado es independiente: si uno falla, los demás se intentan igual y el error queda en el log.
     */
    private async guardarResumenBot(telefono: string, r: RespuestaBot, d: Derivacion, resumen: string) {
        if (!resumen) return;
        const resultado = r.accion === 'derivar' ? 'COMPLETO' : 'INCOMPLETO';

        const anclas: { idLead?: string; idReservacion?: number }[] = [
            ...d.leadIds.map((idLead) => ({ idLead })),
            ...d.reservaIds.map((idReservacion) => ({ idReservacion })),
        ];
        if (!anclas.length) anclas.push({});

        for (const ancla of anclas) {
            try {
                await this.bot.guardarResumen({ telefono, resultado, resumen, datos: r.datos, ...ancla });
            } catch (e: any) {
                this.logger.error(
                    `No se pudo guardar el resumen (${telefono}, ${JSON.stringify(ancla)}): ${e?.message}`,
                    e?.stack,
                );
            }
        }
    }

    // ───────────────────────── envío a Meta ─────────────────────────

    private marcarLeido(phoneId: string, wamid: string) {
        axios
            .post(
                `${this.graphUrl}/${phoneId}/messages`,
                { messaging_product: 'whatsapp', status: 'read', message_id: wamid },
                { headers: this.headers, timeout: 10000 },
            )
            .catch(() => undefined);
    }

    private async enviar(phoneId: string, to: string, m: Salida): Promise<string | undefined> {
        // Teléfono -> "to"; BSUID (cliente con username) -> "recipient"
        const destino = this.esTelefono(to) ? { to } : { recipient: to };
        const base = { messaging_product: 'whatsapp', recipient_type: 'individual', ...destino };
        const post = (payload: Record<string, any>) =>
            axios.post(`${this.graphUrl}/${phoneId}/messages`, { ...base, ...payload }, {
                headers: this.headers,
                timeout: 20000,
            });

        let wamid: string | undefined;
        try {
            const res = m.tipo === 'texto'
                ? await post({ type: 'text', text: { body: m.texto, preview_url: false } })
                : await post({ type: 'video', video: { link: m.url, caption: m.caption } });
            wamid = res?.data?.messages?.[0]?.id;
        } catch (e: any) {
            const err = e?.response?.data?.error ?? e?.message;
            this.logger.error(`Error enviando ${m.tipo} a ${to}: ${JSON.stringify(err)}`);

            // Si falla el video (link no público, >16 MB, etc.) al menos va el texto
            if (m.tipo === 'video' && m.caption) {
                await post({ type: 'text', text: { body: m.caption } }).catch(() => undefined);
            }
            return undefined;
        }
        return wamid;
    }

    /**
     * Plantilla de WhatsApp para iniciar la conversación con un lead de formulario de Meta
     * (el cliente no escribió primero, así que solo se puede con una plantilla aprobada).
     * Si `videoUrl` viene, se usa como encabezado de video (la plantilla debe tener encabezado de video).
     * Lanza error si Meta la rechaza.
     */
    async enviarPlantilla(
        to: string,
        plantilla: string,
        idioma: string,
        parametros: string[],
        videoUrl?: string,
    ): Promise<void> {
        const phoneId = this.botPhoneId;
        if (!phoneId) throw new Error('Falta WA_BOT_PHONE_NUMBER_ID en el .env');

        const components: any[] = [];
        if (videoUrl) {
            components.push({ type: 'header', parameters: [{ type: 'video', video: { link: videoUrl } }] });
        }
        if (parametros.length) {
            components.push({ type: 'body', parameters: parametros.map((text) => ({ type: 'text', text })) });
        }

        try {
            await axios.post(
                `${this.graphUrl}/${phoneId}/messages`,
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to,
                    type: 'template',
                    template: {
                        name: plantilla,
                        language: { code: idioma },
                        components,
                    },
                },
                { headers: this.headers, timeout: 20000 },
            );
        } catch (e: any) {
            const err = e?.response?.data?.error;
            throw new Error(err ? `${err.message} (code ${err.code})` : e?.message);
        }
    }

    // ───────────────────────── crear lead en el CRM ─────────────────────────

    /**
     * Llama a fn_crear_lead_v8.
     *  - idAsesor != null -> el lead se crea con ese asesor (si es asesor válido y está activo/ocupado)
     *  - idAsesor == null -> rotación automática
     *  - Si el cliente ya tiene un lead activo, v8 NO crea otro: agrega el proyecto al lead existente
     *    (accion CREADO_NUEVO_PROYECTO) o avisa que ya lo tiene (ALERTA), con el asesor de ese lead.
     */
    private async crearLeadCRM(d: {
        idAsesor: number | null;
        idProyecto: number;
        nombre: string;
        dni: string | null;
        telefono: string;
        idFuente: number;
        usuario: number;
    }): Promise<ResultadoLeadCRM | undefined> {
        const rows = await this.dataSource.query(
            `SELECT * FROM public.fn_crear_lead_v8($1::int, $2::int, $3::varchar, $4::varchar, $5::varchar, $6::int, $7::int)`,
            [d.idAsesor, d.idProyecto, d.nombre, d.dni, d.telefono, d.idFuente, d.usuario],
        );
        return rows[0];
    }

    // ───────────────────────── derivar al asesor ─────────────────────────

    /**
     * Dentro del horario de atención (hora de Perú: L-S 9:00-20:00, Dom 9:30-18:30) crea un lead por proyecto.
     * Fuera de horario, o si no hay teléfono / proyecto / asesor disponible / falla el CRM, guarda el caso
     * en bot_reservaciones para derivarlo manualmente después. NO se envía saludo del asesor: él escribe por su cuenta.
     * Devuelve las líneas de log y los ids de leads / reservaciones creados (para anclar el resumen).
     */
    private async derivar(idWhatsapp: string, r: RespuestaBot, resumen = ''): Promise<Derivacion> {
        const payloads: LeadPayload[] = r.lead_payloads ?? [];
        const resultados: string[] = [];
        const leadIds: string[] = [];
        const reservaIds: number[] = [];
        const enHorario = this.bot.enHorarioAtencion();

        // Los leads de formulario de Meta pueden tener su propia fuente en el CRM
        const idFuente = Number(
            esOrigenFormulario(r.datos?.origen)
                ? process.env.BOT_ID_FUENTE_FORMULARIO || process.env.BOT_ID_FUENTE
                : process.env.BOT_ID_FUENTE,
        );
        const usuario = Number(process.env.BOT_USUARIO_CREACION);
        const configurado = !!idFuente && !!usuario;
        if (enHorario && !configurado) {
            this.logger.error('Faltan BOT_ID_FUENTE o BOT_USUARIO_CREACION en el .env: los casos van a bot_reservaciones');
        }

        const guardar = async (p: LeadPayload, motivo: string, etiqueta: string) => {
            try {
                const idRes = await this.bot.guardarReservacion(idWhatsapp, p, r.datos, r.historial ?? [], motivo, r.accion, resumen || null);
                if (idRes) reservaIds.push(idRes);
                this.logger.log(`bot_reservaciones (${etiqueta}) <- ${motivo}`);
                resultados.push(`${etiqueta}: guardado en bot_reservaciones (${motivo})`);
            } catch (e: any) {
                // Que el caso no se pierda: queda completo en el log
                this.logger.error(
                    `No se pudo guardar en bot_reservaciones (${motivo}): ${e?.message} | payload=${JSON.stringify(p)} | datos=${JSON.stringify(r.datos)}`,
                    e?.stack,
                );
                resultados.push(`${etiqueta}: ERROR al guardar en bot_reservaciones`);
            }
        };

        for (const p of payloads) {
            const etiqueta = p.proyecto_nombre ?? 'Sin proyecto';

            if (!enHorario) { await guardar(p, 'FUERA_DE_HORARIO', etiqueta); continue; }
            if (!this.esTelefono(String(p.telefono ?? ''))) { await guardar(p, 'SIN_TELEFONO', etiqueta); continue; }
            if (!p.id_proyecto) { await guardar(p, 'SIN_PROYECTO', etiqueta); continue; }
            if (!configurado) { await guardar(p, 'ERROR_CRM', etiqueta); continue; }

            const nombre =
                [p.nombres, p.apellidos].filter(Boolean).join(' ').trim() || 'Cliente WhatsApp';

            let res: ResultadoLeadCRM | undefined;
            try {
                res = await this.crearLeadCRM({
                    idAsesor: this.idAsesorBot, // null => rotación
                    idProyecto: Number(p.id_proyecto),
                    nombre,
                    dni: p.numero_documento ?? null,
                    telefono: String(p.telefono).replace(/\D/g, '').slice(-9), // 9 dígitos, como en el CRM
                    idFuente,
                    usuario,
                });
            } catch (e: any) {
                this.logger.error(`fn_crear_lead_v8 falló (${etiqueta}): ${e?.message}`, e?.stack);
                await guardar(p, 'ERROR_CRM', etiqueta);
                continue;
            }

            if (!res) {
                await guardar(p, 'ERROR_CRM', etiqueta);
                continue;
            }

            this.logger.log(
                `lead (${etiqueta}) -> accion=${res.accion} id_lead=${res.id_lead ?? '-'} asesor=${res.id_asesor ?? '-'}`,
            );

            // No se creó lead (sin asesor activo, asesor inválido...): que el caso no se pierda
            if (ACCIONES_SIN_LEAD.includes(res.accion) || (!res.id_lead && res.accion !== 'ALERTA')) {
                await guardar(p, res.accion, etiqueta);
                continue;
            }

            // Con v8, varios proyectos del mismo cliente caen en el MISMO lead: sin duplicar para no repetir el resumen
            if (res.id_lead && !leadIds.includes(String(res.id_lead))) leadIds.push(String(res.id_lead));

            // TODO notificación: la función solo DEVUELVE debe_notificar / id_asesor_anterior / mensaje.
            // Si el antiguo LeadService.crearLead enviaba la notificación (websocket, push, etc.),
            // llama aquí a ese mismo código usando `res`.

            resultados.push(
                `${etiqueta}: ${res.accion}${res.id_lead ? ` (lead ${res.id_lead}, asesor ${res.id_asesor ?? '-'})` : ''}`,
            );
        }

        return { lineas: resultados, leadIds, reservaIds };
    }

    // ───────────────────────── derivar las reservaciones (leads de la noche) ─────────────────────────

    private derivandoReservas = false;

    /** Teléfono de 9 dígitos para el CRM: el de la reservación o, si no, el de WhatsApp */
    private telefonoReserva(row: any): string {
        for (const c of [row.telefono, row.id_whatsapp]) {
            const d = String(c ?? '').replace(/\D/g, '');
            if (this.esTelefono(d)) return d.slice(-9);
        }
        return '';
    }

    /**
     * Deriva al CRM las reservaciones PENDIENTES (leads que llegaron fuera de horario, sin asesor, etc.)
     * con fn_crear_lead_v8, en el orden en que llegaron. Estados de bot_reservaciones:
     *   PENDIENTE  -> espera ser derivada            DERIVANDO -> en proceso (evita duplicados)
     *   DERIVADO   -> ya tiene lead en el CRM        REVISAR   -> falta teléfono/proyecto o asesor inválido: corregir a mano
     *   ERROR      -> falló 3 veces                  (para reintentar: estado = 'PENDIENTE', intentos = 0)
     * Si no hay asesores activos se detiene y deja el resto PENDIENTE. Al derivar, el resumen
     * guardado de cada reservación se ancla al lead creado.
     */
    async derivarReservaciones(opts: { ids?: number[]; limite?: number } = {}) {
        if (this.derivandoReservas) throw new Error('Ya hay una derivación de reservaciones en curso');

        const idFuenteBase = Number(process.env.BOT_ID_FUENTE);
        const idFuenteForm = Number(process.env.BOT_ID_FUENTE_FORMULARIO || process.env.BOT_ID_FUENTE);
        const usuario = Number(process.env.BOT_USUARIO_CREACION);
        if (!idFuenteBase || !usuario) throw new Error('Faltan BOT_ID_FUENTE o BOT_USUARIO_CREACION en el .env');

        this.derivandoReservas = true;
        const informe = {
            revisadas: 0,
            derivadas: 0,
            pendientes: 0,
            revisar: 0,
            errores: 0,
            sinAsesores: false,
            detalle: [] as string[],
        };

        try {
            const limite = Math.min(Math.max(Number(opts.limite) || 200, 1), 1000);
            const filtrar = !!opts.ids?.length;
            const candidatas: { id: string }[] = await this.dataSource.query(
                `SELECT id FROM bot_reservaciones
                  WHERE estado = 'PENDIENTE' ${filtrar ? 'AND id = ANY($2::bigint[])' : ''}
                  ORDER BY fecha_creacion, id
                  LIMIT $1`,
                filtrar ? [limite, opts.ids] : [limite],
            );

            for (const { id } of candidatas) {
                // Se "reserva" la fila: si otro proceso ya la tomó, no se devuelve nada
                const tomadas = await this.dataSource.query(
                    `WITH t AS (
                        UPDATE bot_reservaciones SET estado = 'DERIVANDO'
                         WHERE id = $1 AND estado = 'PENDIENTE' RETURNING *
                     ) SELECT * FROM t`,
                    [id],
                );
                const row = tomadas[0];
                if (!row) continue;
                informe.revisadas++;

                const etiqueta = `#${row.id} ${row.proyecto_nombre ?? 'sin proyecto'} - ${[row.nombres, row.apellidos].filter(Boolean).join(' ') || row.id_whatsapp}`;

                const fijar = (
                    estado: string,
                    error: string | null,
                    extra: { idLead?: string; accionCrm?: string; sumarIntento?: boolean } = {},
                ) =>
                    this.dataSource.query(
                        `UPDATE bot_reservaciones
                            SET estado = $2::varchar,
                                error = $3::text,
                                id_lead = COALESCE($4::bigint, id_lead),
                                accion_crm = COALESCE($5::varchar, accion_crm),
                                intentos = intentos + $6::int,
                                fecha_derivacion = CASE WHEN $7::boolean THEN timezone('America/Lima', now()) ELSE fecha_derivacion END
                          WHERE id = $1`,
                        [row.id, estado, error, extra.idLead ?? null, extra.accionCrm ?? null, extra.sumarIntento ? 1 : 0, estado === 'DERIVADO'],
                    );

                const telefono = this.telefonoReserva(row);
                if (!telefono) {
                    await fijar('REVISAR', 'SIN_TELEFONO');
                    informe.revisar++;
                    informe.detalle.push(`${etiqueta}: REVISAR (sin teléfono)`);
                    continue;
                }
                if (!row.id_proyecto) {
                    await fijar('REVISAR', 'SIN_PROYECTO');
                    informe.revisar++;
                    informe.detalle.push(`${etiqueta}: REVISAR (sin proyecto)`);
                    continue;
                }

                try {
                    const res = await this.crearLeadCRM({
                        idAsesor: this.idAsesorBot,
                        idProyecto: Number(row.id_proyecto),
                        nombre: [row.nombres, row.apellidos].filter(Boolean).join(' ').trim() || 'Cliente WhatsApp',
                        dni: row.numero_documento ?? null,
                        telefono,
                        idFuente: esOrigenFormulario(row.datos?.origen) ? idFuenteForm : idFuenteBase,
                        usuario,
                    });
                    if (!res) throw new Error('fn_crear_lead_v8 no devolvió resultado');

                    if (res.accion === 'SIN_ASESOR_ACTIVO') {
                        await fijar('PENDIENTE', res.accion);
                        informe.pendientes++;
                        informe.sinAsesores = true;
                        informe.detalle.push(`${etiqueta}: sin asesores activos, se detiene la derivación`);
                        break;
                    }

                    if (ACCIONES_SIN_LEAD.includes(res.accion) || (!res.id_lead && res.accion !== 'ALERTA')) {
                        const revisar = res.accion === 'ASESOR_INVALIDO';
                        await fijar(revisar ? 'REVISAR' : 'PENDIENTE', res.accion);
                        if (revisar) informe.revisar++; else informe.pendientes++;
                        informe.detalle.push(`${etiqueta}: ${res.accion}`);
                        continue;
                    }

                    const idLead = String(res.id_lead);
                    await fijar('DERIVADO', null, { idLead, accionCrm: res.accion });
                    await this.anclarResumenReserva(row, idLead);
                    informe.derivadas++;
                    informe.detalle.push(`${etiqueta}: ${res.accion} (lead ${idLead}, asesor ${res.id_asesor ?? '-'})`);
                } catch (e: any) {
                    const intentos = Number(row.intentos ?? 0) + 1;
                    const agotada = intentos >= 3;
                    await fijar(agotada ? 'ERROR' : 'PENDIENTE', String(e?.message ?? e).slice(0, 500), { sumarIntento: true });
                    if (agotada) informe.errores++; else informe.pendientes++;
                    informe.detalle.push(`${etiqueta}: ${agotada ? 'ERROR' : 'falló, se reintentará'} (${e?.message})`);
                    this.logger.error(`derivarReservaciones ${etiqueta}: ${e?.message}`, e?.stack);
                }
            }
        } finally {
            this.derivandoReservas = false;
        }

        this.logger.log(
            `Reservaciones: ${informe.derivadas} derivadas, ${informe.pendientes} pendientes, ${informe.revisar} por revisar, ${informe.errores} con error`,
        );
        return informe;
    }

    /** Ancla al lead creado el resumen que ya tenía la reservación (o lo crea si solo estaba en bot_reservaciones.resumen) */
    private async anclarResumenReserva(row: any, idLead: string) {
        try {
            const existentes = await this.dataSource.query(
                `SELECT count(*)::int AS n FROM bot_lead_resumen WHERE id_reservacion = $1`,
                [row.id],
            );
            if (Number(existentes[0]?.n) > 0) {
                await this.dataSource.query(
                    `UPDATE bot_lead_resumen SET id_lead = $1 WHERE id_reservacion = $2 AND id_lead IS NULL`,
                    [idLead, row.id],
                );
            } else if (row.resumen) {
                await this.bot.guardarResumen({
                    telefono: String(row.id_whatsapp),
                    resultado: row.accion === 'derivar' ? 'COMPLETO' : 'INCOMPLETO',
                    resumen: row.resumen,
                    datos: row.datos ?? {},
                    idLead,
                    idReservacion: Number(row.id),
                });
            }
        } catch (e: any) {
            this.logger.error(`No se pudo anclar el resumen de la reservación ${row.id} al lead ${idLead}: ${e?.message}`);
        }
    }

    /** Lista reservaciones por estado (PENDIENTE | DERIVADO | REVISAR | ERROR | DERIVANDO) */
    async listarReservaciones(estado = 'PENDIENTE', limite = 100) {
        const n = Math.min(Math.max(Number(limite) || 100, 1), 500);
        return this.dataSource.query(
            `SELECT id, id_whatsapp, telefono, nombres, apellidos, numero_documento, id_proyecto, proyecto_nombre,
                    motivo, estado, id_lead, accion_crm, intentos, error, resumen, fecha_creacion, fecha_derivacion
               FROM bot_reservaciones
              WHERE estado = $1
              ORDER BY fecha_creacion, id
              LIMIT $2`,
            [String(estado).toUpperCase(), n],
        );
    }

    /** Devuelve una reservación REVISAR / ERROR a PENDIENTE (después de corregirla) */
    async reabrirReservacion(id: number): Promise<boolean> {
        const rows = await this.dataSource.query(
            `WITH t AS (
                UPDATE bot_reservaciones SET estado = 'PENDIENTE', intentos = 0, error = NULL
                 WHERE id = $1 AND estado IN ('REVISAR', 'ERROR') RETURNING id
             ) SELECT id FROM t`,
            [id],
        );
        return rows.length > 0;
    }
}
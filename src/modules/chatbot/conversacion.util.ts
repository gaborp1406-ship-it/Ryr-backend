/**
 * Redacción de ARIA: respuestas variadas y sin inventar datos.
 * La IA solo CLASIFICA el mensaje y extrae datos; las frases salen de aquí.
 */
export type TipoConsulta = 'ninguna' | 'detalle' | 'que_venden' | 'identidad' | 'fuera_de_tema';

/** Proyecto genérico del CRM para leads sin proyecto */
export const idProyectoTodos = (): number => Number(process.env.BOT_ID_PROYECTO_TODOS) || 7;

/** Días que se retoma una conversación que quedó con una pregunta pendiente */
export const diasRetomar = (): number => Number(process.env.BOT_DIAS_RETOMAR) || 15;

/** Con una conversación pausada, solo estas frases la hacen empezar de nuevo */
export const PATRON_REINICIA_CONSULTA = /\b(otro|otra|otros|otras)\s+(proyectos?|departamentos?|zonas?)\b/;

/** Únicos tipos de mensaje ante los que se responde "solo puedo leer texto" */
export const TIPOS_SOLO_TEXTO = ['audio', 'image', 'video', 'document', 'location', 'contacts'];

const ciudad = () => process.env.BOT_CIUDAD || 'Trujillo';
const empresa = () => process.env.BOT_EMPRESA || 'R&R Inmobiliaria';
const bot = () => process.env.BOT_NOMBRE || 'ARIA';

import { esConsultaOficina, textoAtencion } from './horario.util';

interface Msg { role: string; content: string }

/** "Información por favor": pide informes en general, no un detalle para el asesor */
function esPedidoGeneral(texto: string): boolean {
    const palabras = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
    const genericas = new Set(('hola buenos buenas buen dia dias tardes noches informacion info informes por favor porfavor porfa para ' +
        'quiero quisiera necesito deseo solicito pido me podria puede pueden brindar brindarme dar darme dan mas una un la de sobre ' +
        'los sus departamento departamentos proyecto proyectos pedir saber').split(' '));
    return palabras.some((p) => /^info(rmacion|rmes)?$/.test(p)) && palabras.every((p) => genericas.has(p));
}

/** Primera opción que aún no se haya dicho; si ya se dijeron todas, una distinta de la última */
function elegir(opciones: string[], historial: Msg[]): string {
    const dichas = historial.filter((m) => m.role === 'assistant').map((m) => m.content);
    const nueva = opciones.find((o) => !dichas.some((d) => d.includes(o)));
    if (nueva !== undefined) return nueva;
    const ultima = dichas[dichas.length - 1] ?? '';
    const resto = opciones.filter((o) => !ultima.includes(o));
    const lista = resto.length ? resto : opciones;
    return lista[Math.floor(Math.random() * lista.length)];
}

function preguntas(campo: string, zonas: string[]): string[] {
    const hay = zonas.length
        ? ` Contamos con proyectos en ${zonas.length > 1 ? `${zonas.slice(0, -1).join(', ')} y ${zonas[zonas.length - 1]}` : zonas[0]}.`
        : '';
    const banco: Record<string, string[]> = {
        proyectos: [
            `¿Qué proyecto le interesa o en qué zona de ${ciudad()} busca su departamento?${hay}`,
            '¿Tiene alguna zona de preferencia o algún proyecto en mente?',
        ],
        nombres: ['¿Me indica sus nombres y apellidos, por favor?', '¿A nombre de quién registro su consulta? Nombres y apellidos, por favor.'],
        apellidos: ['¿Me indica sus apellidos, por favor?', '¿Me completa sus apellidos, por favor?'],
        celular: [
            '¿Me comparte su número de celular, por favor? Por una actualización de WhatsApp no puedo ver su número de teléfono.',
            '¿A qué número de celular puede contactarle el asesor?',
        ],
        dni: ['¿Me indica su número de DNI o carnet de extranjería, por favor?', '¿Me comparte su documento de identidad para el registro?'],
        dormitorios: ['¿Cuántos dormitorios está buscando?', '¿De cuántos dormitorios le gustaría su departamento?'],
        cochera: ['¿Lo desea con cochera o sin cochera?', '¿Va a necesitar cochera?'],
        compra_inmediata: ['¿Planea comprar pronto o más adelante?', '¿Para cuándo tiene pensado realizar su compra?'],
        presupuesto: ['¿Con qué presupuesto aproximado cuenta?', '¿Qué presupuesto aproximado tiene previsto?'],
    };
    return banco[campo] ?? [];
}

/** Invitación sin presionar: se usa cuando el cliente encadena varias consultas */
const SUAVES: Record<string, string> = {
    proyectos: 'Cuando guste, me comenta qué zona prefiere.',
    nombres: 'Cuando guste, me deja sus nombres y apellidos para que el asesor le contacte.',
    apellidos: 'Cuando guste, me completa sus apellidos.',
    celular: 'Cuando guste, me deja su celular para que el asesor le contacte.',
    dni: 'Cuando guste, me comparte su documento para completar el registro.',
    dormitorios: 'Cuando guste, me cuenta cuántos dormitorios necesita.',
    cochera: 'Cuando guste, me confirma si necesita cochera.',
    compra_inmediata: 'Cuando guste, me cuenta para cuándo piensa comprar.',
    presupuesto: 'Cuando guste, me indica su presupuesto aproximado.',
};

function respuestasConsulta(tipo: TipoConsulta, n: string): string[] {
    switch (tipo) {
        case 'detalle':
            return [
                `Con gusto${n}. Esa información más detallada se la brindará el asesor.`,
                `Buena consulta${n}. El asesor se la explicará con todo el detalle.`,
                `Entiendo${n}. Ese punto lo resolverá directamente el asesor que le contacte.`,
                `Claro${n}. El asesor le dará la información precisa sobre ello.`,
            ];
        case 'que_venden':
            return [
                `Somos ${empresa()}, nos dedicamos a la venta de departamentos en las mejores zonas de ${ciudad()}.`,
                `En ${empresa()} vendemos departamentos en ${ciudad()}; no alquilamos habitaciones.`,
            ];
        case 'identidad':
            return [`Está conversando con ${bot()}, la asistente virtual de ${empresa()}.`];
        case 'fuera_de_tema':
            return [
                `Le comento que está conversando con ${empresa()}, dedicada a la venta de departamentos en ${ciudad()}, por lo que no puedo ayudarle con ese tema.`,
                `Disculpe${n}, ese tema no lo atendemos: en ${empresa()} nos dedicamos a la venta de departamentos.`,
            ];
        default:
            return [];
    }
}

export function redactarTurno(p: {
    tipo?: TipoConsulta;
    campo: string;
    nombre?: string;
    datosNuevos?: Record<string, unknown>;
    zonas: string[];
    historial: Msg[];
    /** Después de enviar el video de un proyecto */
    trasVideo?: boolean;
}): string {
    const { campo, historial, zonas } = p;
    const dicho = [...historial].reverse().find((m) => m.role === 'user')?.content ?? '';
    const tipo = esPedidoGeneral(dicho) ? 'ninguna' : p.tipo ?? 'ninguna';
    const primer = (p.nombre ?? '').trim().split(/\s+/)[0];
    const n = primer ? `, ${primer}` : '';
    const opciones = preguntas(campo, zonas);

    // Horario de oficina: responde según la hora y los feriados
    if (esConsultaOficina(dicho)) {
        const anterior = [...historial].reverse().find((m) => m.role === 'assistant')?.content ?? '';
        const yaPreguntado = preguntas(campo, zonas).some((q) => anterior.includes(q));
        return `${textoAtencion(dicho)}\n\n${yaPreguntado ? SUAVES[campo] ?? '' : elegir(opciones, historial)}`.trim();
    }

    if (tipo !== 'ninguna') {
        const respuesta = elegir(respuestasConsulta(tipo, n), historial);
        // Tema ajeno (Fonavi, línea telefónica...): se aclara y NO se pregunta nada
        if (tipo === 'fuera_de_tema') {
            return `${respuesta} Si necesita información sobre nuestros proyectos, no dude en escribirnos.`;
        }
        // ¿El turno anterior ya fue respuesta a una consulta? Entonces no se insiste con la pregunta
        const ultima = [...historial].reverse().find((m) => m.role === 'assistant')?.content ?? '';
        const veniaConsultando = (['detalle', 'que_venden', 'identidad', 'fuera_de_tema'] as const)
            .some((t) => respuestasConsulta(t, n).some((r) => ultima.includes(r)));
        if (veniaConsultando) return `${respuesta} ${SUAVES[campo] ?? ''}`.trim();

        const puente = elegir(
            ['Para que un asesor pueda comunicarse con usted, coménteme:', 'Para continuar con su atención:', 'Mientras tanto, ayúdeme con un dato:'],
            historial,
        );
        return `${respuesta}\n\n${puente} ${elegir(opciones, historial)}`;
    }

    const pregunta = elegir(opciones, historial);
    const dorm = String(p.datosNuevos?.dormitorios ?? '').replace(/\s*(dormitorios?|habitaci[oó]n(es)?|cuartos?)/gi, '').trim();
    if (dorm && /^[1-4](\s*(o|y|a|,)\s*[1-4])*$/.test(dorm)) {
        return `Perfecto${n}, busca un departamento de ${dorm} ${dorm === '1' ? 'dormitorio' : 'dormitorios'}. ${pregunta}`;
    }
    if (p.trasVideo) return `${elegir(['Para continuar con su atención:', 'Para que el asesor le oriente mejor:'], historial)} ${pregunta}`;

    const huboDatos = Object.keys(p.datosNuevos ?? {}).length > 0;
    if (!huboDatos) return pregunta;
    return `${elegir([`Gracias${n}.`, 'Muy bien.', 'Perfecto.', 'Excelente.', ''], historial)} ${pregunta}`.trim();
}

/** Texto de un mensaje de WhatsApp, incluidos formularios que no llegan como "text" */
export function extraerTextoMensaje(msg: any): string {
    const directo =
        msg?.text?.body ??
        msg?.button?.text ?? msg?.button?.payload ??
        msg?.interactive?.button_reply?.title ?? msg?.interactive?.list_reply?.title ??
        msg?.[msg?.type]?.caption;
    if (directo) return String(directo);

    const json = msg?.interactive?.nfm_reply?.response_json;
    if (json) {
        try {
            const lineas = Object.entries(JSON.parse(json)).map(([k, v]) => `${k}: ${v}`);
            return ['Completé el formulario', ...lineas].join('\n');
        } catch { /* se intenta la búsqueda general */ }
    }

    // Último recurso: buscar el texto del formulario en cualquier campo (menos el anuncio y la cita)
    const buscar = (v: unknown): string => {
        if (typeof v === 'string') return /complet[eé]\s+el\s+formulario|full[ _]?name\s*:/i.test(v) ? v : '';
        if (v && typeof v === 'object') {
            for (const [k, x] of Object.entries(v)) {
                if (k === 'referral' || k === 'context') continue;
                const r = buscar(x);
                if (r) return r;
            }
        }
        return '';
    };
    return buscar(msg);
}
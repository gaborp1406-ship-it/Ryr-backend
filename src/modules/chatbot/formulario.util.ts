// formulario.util.ts
// Mapeo ÚNICO de formularios de Meta, venga como webhook leadgen (field_data) o como
// MENSAJE de WhatsApp ("¡Hola! Completé el formulario... DNI: ... Full name: ...").

export interface CamposFormulario {
    nombreCompleto?: string;
    nombres?: string;
    apellidos?: string;
    telefono?: string;
    email?: string;
    dni?: string;
    dormitorios?: string;
    presupuesto?: string;
}

const clave = (nombre: string): string =>
    String(nombre ?? '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

/**
 * Convierte pares nombre/valor del formulario (preguntas estándar y personalizadas) a los datos de ARIA.
 * Reconoce variantes: "Full name", "Nombre completo", "Nombres y apellidos", "¿Cuál es tu nombre?", etc.
 */
export function mapearCampos(fieldData: { name?: string; values?: string[] }[]): CamposFormulario {
    const out: CamposFormulario = {};
    let nombreGenerico: string | undefined;

    for (const f of fieldData ?? []) {
        const k = clave(f?.name ?? '');
        const v = String(f?.values?.[0] ?? '').replace(/_/g, ' ').trim();
        if (!k || !v) continue;

        if (/email|e_mail|correo/.test(k)) out.email = v;
        else if (k === 'phone_number' || (!out.telefono && /phone|telefono|celular|whatsapp|movil/.test(k))) out.telefono = v;
        else if (/(^|_)dni(_|$)|documento/.test(k)) out.dni = v;
        else if (/dormitorio|habitacion|cuarto/.test(k)) out.dormitorios = v;
        else if (/presupuesto/.test(k)) out.presupuesto = v;
        else if (/full_name|nombres?_y_apellidos?|nombre.*(completo|apellido)/.test(k)) out.nombreCompleto = v;
        else if (/last_name|apellido/.test(k)) out.apellidos = v;
        else if (/first_name|primer_nombre|^nombres?$/.test(k)) out.nombres = v;
        else if (/nombre|name/.test(k)) nombreGenerico = nombreGenerico ?? v;
    }
    if (!out.nombres && !out.nombreCompleto && nombreGenerico) out.nombreCompleto = nombreGenerico;
    return out;
}

/** Extrae las líneas "Clave: valor" de un texto y las mapea con las mismas reglas del formulario */
export function parsearTextoFormulario(texto: string): CamposFormulario {
    const pares = [...String(texto ?? '').matchAll(/^\s*[-•*]?\s*([^:\n]{2,60}):\s*(.+?)\s*$/gm)]
        .map((m) => ({ name: m[1], values: [m[2]] }));
    return mapearCampos(pares);
}

/**
 * ¿El mensaje del cliente es un formulario de Meta enviado como texto?
 * Ej: "¡Hola! Completé el formulario y me gustaría obtener más información...\n\nDNI: 72885604\nPhone number: +51...\nFull name: ..."
 */
export function esMensajeFormulario(texto: string): boolean {
    const t = String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const menciona = /(complet|llen|rellen)\w*\s+(el\s+)?formulario/i.test(t);
    const c = parsearTextoFormulario(texto);
    const datos = [c.nombres || c.nombreCompleto, c.telefono, c.dni, c.email].filter(Boolean).length;
    return (menciona && datos >= 1) || datos >= 3;
}
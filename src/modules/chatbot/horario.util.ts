/** Horario de atención y feriados (hora de Perú) */
interface Feriado { fecha: string; descripcion: string; anual: boolean }

export const HORARIO_TEXTO =
    'de lunes a sábado de 9:00 a. m. a 8:00 p. m., y los domingos de 9:30 a. m. a 6:30 p. m.';

/** Respaldo si la tabla no se puede leer */
let feriados: Feriado[] = [
    { fecha: '2026-12-25', descripcion: 'Navidad', anual: true },
    { fecha: '2027-01-01', descripcion: 'Año Nuevo', anual: true },
];
let cargadoEn = 0;

/** Lee bot_feriado como máximo una vez cada 10 minutos */
export async function cargarFeriados(db: { query(sql: string): Promise<any> }): Promise<void> {
    if (Date.now() - cargadoEn < 10 * 60_000) return;
    try {
        feriados = await db.query(`SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha, descripcion, anual FROM bot_feriado`);
        cargadoEn = Date.now();
    } catch (e: any) {
        console.warn(`No se pudo leer bot_feriado: ${e?.message}`);
    }
}

const fechaLima = (d: Date): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

export function feriadoDe(d: Date = new Date()): Feriado | undefined {
    const hoy = fechaLima(d);
    return feriados.find((f) => (f.anual ? f.fecha.slice(5) === hoy.slice(5) : f.fecha === hoy));
}

function dentroDeHorario(ahora: Date): boolean {
    const p = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Lima', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(ahora);
    const v = (t: string) => p.find((x) => x.type === t)?.value ?? '';
    const min = (Number(v('hour')) % 24) * 60 + Number(v('minute'));
    return v('weekday') === 'Sun' ? min >= 570 && min < 1110 : min >= 540 && min < 1200;
}

/** ¿Pregunta si están atendiendo / por el horario? */
export function esConsultaOficina(texto: string): boolean {
    const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return /\b(atienden|atendiendo|atiende|atenderan|abierto|abiertos|abren|horarios?)\b|\batencion\b.*\b(hoy|oficina|domingo|sabado|feriado)\b|\btrabaja(n|ran)\b.*\b(hoy|manana|feriado|domingo|sabado|enero|navidad|ano nuevo)\b/.test(t);
}

/** Fecha distinta de hoy por la que pregunta ("el 1 de enero", "mañana", "navidad"), si la hay */
function fechaPreguntada(texto: string, ahora: Date): Date | undefined {
    const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/\b(en|por|de) la manana\b/g, ' ').replace(/\bprimero\b/g, '1');
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    let dia = 0;
    let mes = 0;
    const conMes = t.match(new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?(${meses.join('|')})\\b`));
    if (conMes) { dia = Number(conMes[1]); mes = meses.indexOf(conMes[2]) + 1; }
    else if (/\bano nuevo\b/.test(t)) { dia = 1; mes = 1; }
    else if (/\bnavidad\b/.test(t)) { dia = 25; mes = 12; }
    else if (/\bmanana\b/.test(t)) return new Date(ahora.getTime() + 86_400_000);
    else dia = Number(t.match(/\b(?:el|este)\s+(\d{1,2})\b/)?.[1] ?? 0);
    if (!dia) return undefined;
    for (let i = 0; i <= 366; i++) {
        const d = new Date(ahora.getTime() + i * 86_400_000);
        const [, m, dd] = fechaLima(d).split('-').map(Number);
        if (dd === dia && (!mes || m === mes)) return i ? d : undefined;
    }
    return undefined;
}

/** Responde por la fecha preguntada o, si es hoy, según la hora exacta y los feriados */
export function textoAtencion(consulta = '', ahora: Date = new Date()): string {
    const otra = fechaPreguntada(consulta, ahora);
    if (otra) {
        const cuando = new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', weekday: 'long', day: 'numeric', month: 'long' })
            .format(otra).replace(',', '');
        const f = feriadoDe(otra);
        return f
            ? `El ${cuando} es feriado (${f.descripcion}) y no atenderemos. Nuestro horario habitual es ${HORARIO_TEXTO}`
            : `El ${cuando} sí atenderemos, en nuestro horario ${HORARIO_TEXTO}`;
    }
    const hoy = feriadoDe(ahora);
    let texto: string;
    if (hoy) {
        texto = `Hoy es feriado (${hoy.descripcion}) y no estamos atendiendo. Nuestro horario es ${HORARIO_TEXTO} Un asesor se comunicará con usted cuando retomemos la atención.`;
    } else if (dentroDeHorario(ahora)) {
        texto = `Sí, en este momento estamos atendiendo. Nuestro horario es ${HORARIO_TEXTO}`;
    } else {
        texto = `En este momento no estamos atendiendo. Nuestro horario es ${HORARIO_TEXTO} Un asesor se comunicará con usted dentro de ese horario.`;
    }
    return texto;
}
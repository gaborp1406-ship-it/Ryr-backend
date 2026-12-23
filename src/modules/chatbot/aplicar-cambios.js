/**
 * Uso:  node aplicar-cambios.js <carpeta donde están bot.service.ts y bot-wa.service.ts>
 * Es todo o nada: si un fragmento no se encuentra, no modifica nada. Deja copias .bak
 */
const fs = require('fs');
const path = require('path');
const dir = process.argv[2] || '.';
const fallos = [];

function abrir(nombre) {
  const ruta = path.join(dir, nombre);
  const original = fs.readFileSync(ruta, 'utf8');
  if (original.includes('./conversacion.util')) {
    console.error(`${nombre} ya tiene los cambios aplicados.`);
    process.exit(1);
  }
  return { nombre, ruta, original, texto: original.replace(/\r\n/g, '\n') };
}

// Busca ignorando diferencias de espacios e indentación
const patron = (s) => s.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');

/** Reemplaza desde `desde` (hasta `hasta` inclusive, si se indica) */
function cambiar(f, desde, hasta, nuevo) {
  const m = new RegExp(patron(desde)).exec(f.texto);
  if (!m) return fallos.push(`${f.nombre}: ${desde.trim().slice(0, 70)}`);
  let fin = m.index + m[0].length;
  if (hasta) {
    const re = new RegExp(patron(hasta), 'g');
    re.lastIndex = fin;
    const h = re.exec(f.texto);
    if (!h) return fallos.push(`${f.nombre}: (fin) ${hasta.trim().slice(0, 70)}`);
    fin = h.index + h[0].length;
  }
  f.texto = f.texto.slice(0, m.index) + nuevo.trim() + f.texto.slice(fin);
}

const s = abrir('bot.service.ts');
const w = abrir('botwaservice.ts');

// ───── bot.service.ts ─────
cambiar(s, `import { DataSource } from 'typeorm';`, null, `
import { DataSource } from 'typeorm';
import {
    TipoConsulta, redactarTurno, idProyectoTodos, diasRetomar, PATRON_REINICIA_CONSULTA,
} from './conversacion.util';`);

cambiar(s, `en_ventana: boolean;\n}`, null, `
en_ventana: boolean;
    /** La última actividad está dentro de los días en que se retoma una conversación pendiente */
    retomable: boolean;
}`);

cambiar(s, `proyectos: '¿Qué proyecto le interesa?',`, null,
  `proyectos: '¿En qué zona de Trujillo le gustaría su departamento?',`);

// "." o solo emojis en plena conversación: no avanza ni insiste
cambiar(s, `// Aviso automático de Meta ("Completé el formulario...") con una conversación`, null, `
if (previa?.estado === 'recopilando' && previa.retomable && previa.historial?.length && !/[\\p{L}\\p{N}]/u.test(texto)) {
            return { ...this.respuestaFija(previa, ''), mensajes: [] };
        }

        // Aviso automático de Meta ("Completé el formulario...") con una conversación`);

cambiar(s, `const enCurso = previa.estado === 'recopilando' && !previa.expirada && hist.length > 0;`, null,
  `const enCurso = previa.estado === 'recopilando' && previa.retomable && hist.length > 0;`);

// Anuncio de otro proyecto: se suma al que ya tenía
cambiar(s, `if (proyectoReferido && !sesion.datos.proyectos?.length) {`, null, `if (proyectoReferido) {`);
cambiar(s, `sesion.datos.proyectos = [p.nombre];`, null,
  `sesion.datos.proyectos = [...new Set([...(sesion.datos.proyectos ?? []), p.nombre])];`);

// Saludo al volver después de una pausa
cambiar(s, `: this.conPrefijoContinuar(pregunta);`, null, `
: \`\${previa?.expirada ? 'Qué gusto saludarle de nuevo. ' : ''}\${this.conPrefijoContinuar(pregunta)}\`;`);

// El proyecto/zona también deja de preguntarse tras 2 intentos (irá como "Todos")
cambiar(s, `if ((CAMPOS_OMITIBLES as readonly string[]).includes(f) && (preguntado[f] ?? 0) >= MAX_INTENTOS) {`, null,
  `if ((preguntado[f] ?? 0) >= MAX_INTENTOS) {`);

cambiar(s, `// Una sola pregunta, siempre la del dato que realmente falta`,
  `respuesta = this.unaSolaPregunta(respuesta, faltantes[0]);\n }`, `
// Respuesta a la consulta (si la hubo) + la pregunta del dato que falta, con frases variadas
        const tipoConsulta: TipoConsulta = entrada.tipo_consulta ?? 'ninguna';
        const redactar = (trasVideo = false) => redactarTurno({
            tipo: tipoConsulta,
            campo: faltantes[0],
            nombre: datos.nombres,
            datosNuevos: entrada.datos,
            zonas: zonasDisponibles,
            historial: sesion.historial,
            trasVideo,
        });
        if (accion === 'continuar' && faltantes.length && !errores.length && !preguntaZona && !respuestaRechazo) {
            respuesta = redactar();
        }`);

cambiar(s, `respuesta = this.conPrefijoContinuar(PREGUNTA[faltantes[0]]);`, null, `respuesta = redactar(true);`);

cambiar(s, `primerMensaje &&
            sesion.datos.origen === 'formulario' &&`, null, `
tipoConsulta === 'ninguna' &&
            primerMensaje &&
            sesion.datos.origen === 'formulario' &&`);

// Una consulta del cliente no cuenta como "no quiso responder"
cambiar(s, `if (!preguntaZona) {
                const f = faltantes[0];`, null, `
if (!preguntaZona && tipoConsulta === 'ninguna') {
                const f = faltantes[0];`);

cambiar(s, `pide_humano: {
                        type: 'boolean',`, null, `
tipo_consulta: {
                        type: 'string',
                        enum: ['ninguna', 'detalle', 'que_venden', 'identidad', 'fuera_de_tema'],
                        description: 'Qué pregunta el cliente en su último mensaje. "detalle": precio, área, ubicación exacta, entrega, financiamiento, trámites de compra u otra duda sobre los departamentos. "que_venden": si son habitaciones, mini departamentos, alquiler o a qué se dedican. "identidad": con quién habla o si es una persona. "fuera_de_tema": algo ajeno a comprar un departamento (Fonavi, activar una línea telefónica, etc.). "ninguna": solo da datos, comenta o saluda.',
                    },
                    pide_humano: {
                        type: 'boolean',`);

cambiar(s, `consulta_proyectos?: 'proyectos' | 'zonas';`, null, `
consulta_proyectos?: 'proyectos' | 'zonas';
                    tipo_consulta?: TipoConsulta;`);

cambiar(s, `- No pidas ningún otro dato (ni correo, ni dirección).`, null, `
- Marca siempre "tipo_consulta" según el último mensaje. El sistema redacta la respuesta. Aunque el mensaje traiga una pregunta, registra también los datos que incluya (por ejemplo "quiero información de 1 o 2 habitaciones" da dormitorios "1 o 2").
- No pidas ningún otro dato (ni correo, ni dirección).`);

// Lead sin proyecto -> proyecto "Todos" (id 7)
cambiar(s, `if (!nombres.length) {
            return [{ ...base, id_proyecto: null,`, `notas: this.armarNotas(datos) }];\n }`, `
if (!nombres.length) {
            const id = idProyectoTodos();
            const todos = proyectos.find((x) => x.id === id);
            return [{ ...base, id_proyecto: id, proyecto_nombre: todos?.nombre ?? 'Todos', notas: this.armarNotas(datos) }];
        }`);

// Sesión: se retoma si quedó una pregunta pendiente
cambiar(s, `>= timezone('America/Lima', now()) - make_interval(secs => $2::double precision) AS en_ventana`, null, `
>= timezone('America/Lima', now()) - make_interval(secs => $2::double precision) AS en_ventana,
                    COALESCE(fecha_actualizacion, fecha_creacion)
                        >= timezone('America/Lima', now()) - make_interval(days => $3::int) AS retomable`);
cambiar(s, `[telefono, this.horasPostDerivacion * 3600],`, null, `[telefono, this.horasPostDerivacion * 3600, diasRetomar()],`);

cambiar(s, `private async abrirSesion(telefono: string, previa?: FilaSesion): Promise<Sesion> {
        if (previa && previa.estado === 'recopilando' && !previa.expirada) {`, null, `
private async abrirSesion(telefono: string, previa?: FilaSesion, texto = ''): Promise<Sesion> {
        // Pausada (más de 1 h) y ahora pide otro proyecto/zona: se empieza de nuevo
        const pideOtro = !!previa?.expirada && PATRON_REINICIA_CONSULTA.test(this.limpiarParaPatrones(texto));
        if (previa && previa.estado === 'recopilando' && previa.retomable && !pideOtro) {`);
cambiar(s, `const sesion = await this.abrirSesion(telefono, previa);`, null,
  `const sesion = await this.abrirSesion(telefono, previa, texto);`);

// Formulario nuevo de otro proyecto: sesión nueva
cambiar(s, `if (p && p.estado === 'recopilando' && !p.expirada) previa = p;`, null, `
if (p && p.estado === 'recopilando' && p.retomable) {
                const ya = this.normalizarDatos(p.datos).proyectos ?? [];
                if (!proyecto || !ya.length || ya.includes(proyecto.nombre)) previa = p;
            }`);

cambiar(s, `async reiniciar(telefonoRaw: string) {`, null, `
/** ¿Es el mismo formulario de un cliente recién atendido? Uno de otro proyecto sí se procesa */
    async esFormularioRepetido(idRaw: string, idProyecto: number | null): Promise<boolean> {
        if (!(await this.clienteAtendidoReciente(idRaw))) return false;
        if (!idProyecto) return true;
        const previa = await this.obtenerSesionPrevia(this.normalizarTelefono(idRaw));
        const nombre = (await this.obtenerProyectos()).find((p) => p.id === idProyecto)?.nombre;
        return !nombre || (this.normalizarDatos(previa?.datos).proyectos ?? []).includes(nombre);
    }

    async reiniciar(telefonoRaw: string) {`);

// ───── bot-wa.service.ts ─────
cambiar(w, `import { DataSource } from 'typeorm';`, null, `
import { DataSource } from 'typeorm';
import { extraerTextoMensaje, idProyectoTodos, TIPOS_SOLO_TEXTO } from './conversacion.util';`);

cambiar(w, `let msgSinTexto: any;`, null, `
let msgSinTexto: any;
        let sinContenido = false;`);

cambiar(w, `const t = this.extraerTexto(msg).trim();`, null, `const t = extraerTextoMensaje(msg).trim();`);

cambiar(w, `msgSinTexto = msg;
                this.logger.warn(`, `.slice(0, 300)}\`);`, `
// Solo audios, fotos, etc. piden "escríbalo"; un formulario o anuncio ilegible inicia la conversación
                if (TIPOS_SOLO_TEXTO.includes(msg.type) && !msg.referral) msgSinTexto = msg;
                else sinContenido = true;
                this.logger.warn(\`Mensaje tipo "\${msg.type}" sin texto de \${to}: \${JSON.stringify(msg).slice(0, 3000)}\`);`);

cambiar(w, `if (!textos.length) {
            if (msgSinTexto) {`, null, `
if (!textos.length && sinContenido) textos.push('Hola, quiero más información');

        if (!textos.length) {
            if (msgSinTexto) {`);

cambiar(w, `// Si ya fue atendido hace poco, el aviso tardío`, `return null;\n }`, ``);
cambiar(w, `if (!idProyecto) idProyecto = await this.proyectoPorFormularioReciente(telefonos);`, null, `
if (!idProyecto) idProyecto = await this.proyectoPorFormularioReciente(telefonos);

            if (await this.bot.esFormularioRepetido(to, idProyecto)) {
                this.logger.log(\`Formulario repetido de \${to}: ya fue atendido, se ignora\`);
                return null;
            }`);

// Reservaciones antiguas sin proyecto -> "Todos"
cambiar(w, `if (!row.id_proyecto) {
                await fijar('REVISAR', 'SIN_PROYECTO');`, `continue;\n }`, `
row.id_proyecto = row.id_proyecto || idProyectoTodos();`);

if (fallos.length) {
  console.error('NO se modificó nada. Fragmentos no encontrados:\n- ' + fallos.join('\n- '));
  process.exit(1);
}
for (const f of [s, w]) {
  fs.writeFileSync(f.ruta + '.bak', f.original);
  fs.writeFileSync(f.ruta, f.original.includes('\r\n') ? f.texto.replace(/\n/g, '\r\n') : f.texto);
  console.log('Actualizado: ' + f.ruta);
}

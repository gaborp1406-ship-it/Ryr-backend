/** Uso: node aplicar-feriados.js .   (todo o nada, solo modifica bot.service.ts) */
const fs = require('fs');
const ruta = require('path').join(process.argv[2] || '.', 'bot.service.ts');
const original = fs.readFileSync(ruta, 'utf8');
if (original.includes('./horario.util')) { console.error('Ya está aplicado.'); process.exit(1); }
let texto = original.replace(/\r\n/g, '\n');
const fallos = [];

function insertar(ancla, codigo, antes = false) {
  const re = new RegExp(ancla.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'));
  const m = re.exec(texto);
  if (!m) return fallos.push(ancla);
  const i = antes ? m.index : m.index + m[0].length;
  texto = texto.slice(0, i) + (antes ? codigo + '\n\n        ' : '\n' + codigo) + texto.slice(i);
}

insertar(`} from './conversacion.util';`,
  `import { cargarFeriados, feriadoDe, esConsultaOficina, textoAtencion } from './horario.util';`);

insertar(`const previa = await this.obtenerSesionPrevia(telefono);`,
  `        await cargarFeriados(this.dataSource);`);

insertar(`enHorarioAtencion(ahora: Date = new Date()): boolean {`,
  `        if (feriadoDe(ahora)) return false;`);

insertar(`if (PATRON_MOLESTIA.test(t)) return 'MOLESTIA';`,
  `        if (esConsultaOficina(texto) && !/\\bme\\b/.test(t)) return null; // pregunta de horario, no reclamo`);

insertar(`// Cliente derivado hace menos de la ventana (5 h): si no pide algo nuevo`,
  `if (previa && derivadaPrevia && previa.en_ventana && esConsultaOficina(texto)) {
            const respuesta = textoAtencion(texto);
            await this.anotarHistorial(previa, texto, respuesta);
            return this.respuestaFija(previa, respuesta);
        }`, true);

if (fallos.length) { console.error('NO se modificó nada. No encontrado:\n- ' + fallos.join('\n- ')); process.exit(1); }
fs.writeFileSync(ruta + '.antes-feriados.bak', original);
fs.writeFileSync(ruta, original.includes('\r\n') ? texto.replace(/\n/g, '\r\n') : texto);
console.log('Actualizado: ' + ruta);